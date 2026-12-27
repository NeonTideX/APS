import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRuntime } from '../scripts/runtime-fixture.ts';

test('history reads preserve insertion order before and after wrapping', () => {
    const { RingHistory } = createRuntime();
    const ring = new RingHistory<number>(3);
    for (const [value, expected] of [
        [1, [1]],
        [2, [1, 2]],
        [3, [1, 2, 3]],
        [4, [2, 3, 4]],
    ] as [number, number[]][]) {
        ring.push(value);
        const sum = expected.reduce((a, b) => a + b, 0);
        assert.deepEqual([...ring], expected);
        assert.deepEqual(Array.from(ring.slice()), expected);
        const target: number[] = [];
        ring.writeTo(target);
        assert.deepEqual(target, expected);
        const visited: number[] = [];
        ring.forEach((v) => visited.push(v));
        assert.deepEqual(visited, expected);
        assert.equal(
            ring.aggregate((a, b) => a + b, 0),
            sum
        );
        assert.equal(
            ring.reduce((a, b) => a + b),
            sum
        );
        assert.equal(
            ring.reduce((a, b) => a + b, 10),
            sum + 10
        );
        assert.equal(ring.every(Number.isFinite), true);
        assert.equal(
            ring.some((v) => v === value),
            true
        );
        assert.equal(
            ring.find((v) => v === value),
            value
        );
        assert.deepEqual(Array.from(ring.filter((v) => v > 0)), expected);
    }
    ring.clear();
    assert.deepEqual([...ring], []);
    ring.push(8);
    assert.deepEqual([...ring], [8]);
});

function loadBreaker() {
    const timers = new Map<number, () => void>();
    let id = 0,
        paused = false;
    const scheduler = {
        pause() {
            paused = true;
        },
        resume() {
            paused = false;
        },
    };
    const context = createRuntime({
        setTimeout(fn: () => void) {
            timers.set(++id, fn);
            return id;
        },
        clearTimeout(key: number) {
            timers.delete(key);
        },
    });
    context.Clock.wall = () => 1000;
    context.ServiceContainer.register('scheduler', scheduler);
    context.ConfigStore.patch({ circuitBreaker: { maxErrors: 2, windowMs: 1000, cooldownMs: 100 } });
    context.APS.lifecycle = 'ready';
    const breaker = context.CircuitBreaker;
    return {
        breaker,
        context,
        get paused() {
            return paused;
        },
        tick() {
            const pending = [...timers.values()];
            timers.clear();
            pending.forEach((fn) => fn());
        },
        get pending() {
            return timers.size;
        },
    };
}

test('breaker opens at the error threshold and rejects requests until cooldown', () => {
    const h = loadBreaker();
    h.breaker.record();
    assert.equal(h.breaker.isOpen(), false);
    h.breaker.record();
    assert.equal(h.breaker.isOpen(), true);
    assert.equal(h.breaker.allowRequest(), false);
    assert.equal(h.paused, true);
    h.tick();
    assert.equal(h.paused, false);
    assert.equal(h.breaker.allowRequest(), true);
    h.breaker.record();
    assert.equal(h.breaker.isOpen(), true);
    assert.equal(h.pending, 1);
    h.tick();
    h.breaker.recordSuccess();
    assert.equal(h.breaker._state, 'closed');
});

test('manual breaker reset resumes the scheduler and cancels cooldown', () => {
    const h = loadBreaker();
    h.breaker.record();
    h.breaker.record();
    assert.equal(h.paused, true);
    assert.equal(h.pending, 1);
    h.breaker.reset();
    assert.equal(h.paused, false);
    assert.equal(h.pending, 0);
    assert.equal(h.context.APS.lifecycle, 'ready');
    assert.equal(h.breaker.allowRequest(), true);
});

test('breaker cleanup never resumes a destroyed runtime', () => {
    const h = loadBreaker();
    h.breaker.record();
    h.breaker.record();
    h.context.APS.destroyed = true;
    h.context.APS.lifecycle = 'stopped';
    h.breaker.reset();
    h.tick();
    assert.equal(h.pending, 0);
    assert.equal(h.paused, true);
    assert.equal(h.context.APS.lifecycle, 'stopped');
});

test('shadow observers disconnect once and can be registered again after reset', () => {
    const disconnected: ShadowRoot[] = [];
    class MutationObserver {
        root!: ShadowRoot;
        observe(root: ShadowRoot) {
            this.root = root;
        }
        disconnect() {
            disconnected.push(this.root);
        }
    }
    const { ShadowObserver: observer } = createRuntime({ MutationObserver });
    const first = {} as ShadowRoot,
        second = {} as ShadowRoot;
    observer.observe(first);
    observer.observe(second);
    observer.invalidateAll();
    observer.observe(second);
    observer.disconnect(first);
    observer.reset();
    assert.deepEqual(disconnected, [first, second]);
    assert.equal(observer.isVisited(second), false);
    observer.observe(second);
    observer.reset();
    assert.deepEqual(disconnected, [first, second, second]);
});

test('cached navigation preserves runtime and later permanent navigation destroys it', () => {
    type Handler = (event: { persisted: boolean }) => void;
    const listeners = new Map<string, { fn: Handler; options: AddEventListenerOptions }>();
    let destroyed = 0;
    const window = {
        get top() {
            return this;
        },
        addEventListener(type: string, fn: Handler, options: AddEventListenerOptions) {
            listeners.set(type, { fn, options });
        },
    };
    const runtime = createRuntime({ window, document: { documentElement: {}, addEventListener() {} } });
    runtime.APS.started = true;
    runtime.Lifecycle.destroy = () => {
        destroyed++;
    };
    runtime.boot();
    const emit = (persisted: boolean) => {
        const listener = listeners.get('pagehide');
        if (listener) {
            listener.fn({ persisted });
            if (listener.options?.once) listeners.delete('pagehide');
        }
    };
    emit(true);
    emit(true);
    assert.equal(destroyed, 0);
    emit(false);
    assert.equal(destroyed, 1);
});

test('recovery safely ignores missing instances', async () => {
    const { RecoveryEngine: engine } = createRuntime();
    assert.equal(await engine.recover(null), false);
    assert.equal(await engine.recover(undefined), false);
});

test('one failure does not lock out later recovery and stale records expire on load', () => {
    const h = createRuntime({
        setTimeout,
        clearTimeout,
        localStorage: {
            getItem: () => JSON.stringify({ _meta: { version: 7 }, old: { _lastAccess: 1 } }),
            setItem() {},
        },
    });
    h.LearningEngine.load();
    assert.equal(h.LearningEngine.data.old, undefined);
    h.LearningEngine.record('example.test', 'stall', false);
    assert.equal(h.LearningEngine.shouldRecover('example.test', 'stall'), true);
    h.LearningEngine.flush();
});

test('site rules match host boundaries and an invalid batch leaves previous rules intact', async () => {
    const h = createRuntime({ location: { hostname: 'notyoutube.com', pathname: '/youtube.com' } });
    h.SitePluginRegistry.detect();
    assert.equal(h.SitePluginRegistry.activeName, 'Default');
    const before = h.PluginHotReload.list();
    const result = await h.PluginHotReload.import(
        JSON.stringify([
            { name: 'Good', match: 'example' },
            { name: 'Bad', match: '[' },
        ])
    );
    assert.equal(result.ok, false);
    assert.deepEqual(h.PluginHotReload.list(), before);
});
