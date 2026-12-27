import { DeadlineQueue } from './deadlines.ts';
import type { Timer } from './model.ts';
import { LIMITS, getConfig } from './config.ts';
import { APS, CONST, Clock, TIMING, clamp01 } from './primitives.ts';
import { CircuitBreaker, Logger, PerfState, Utils } from './runtime.ts';
import { Telemetry } from './telemetry.ts';

type Interval = number | (() => number);
interface TaskOptions {
    enabled?: () => boolean;
    backgroundSkip?: boolean;
    foregroundSkip?: boolean;
    mediaOnly?: boolean;
    activeOnly?: boolean;
}
interface Task extends TaskOptions {
    id: string;
    fn: (now: number) => void;
    interval: Interval;
    priority: number;
    nextRun: number;
    critical: boolean;
    cancelled: boolean;
    errorCount: number;
    paused: boolean;
}
export const Scheduler = {
    _current: null as Task | null,
    _heap: new DeadlineQueue<Task>(),
    _taskMap: new Map<string, Task>(),
    _rafId: null as number | null,
    _timerId: undefined as Timer | undefined,
    _ticking: false,
    _paused: false,
    _wakeAt: Infinity,
    lastTick: 0,
    scale: 1,
    _frameDelta: TIMING.FRAME_BUDGET_MS,
    _sampleId: null as number | null,
    _visible: true,
    _hasMedia: false,
    _active: false,

    _isCurrent(task: Task) {
        return !task.cancelled && this._taskMap.get(task.id) === task;
    },

    _eligible(task: Task) {
        return (
            !task.paused &&
            (task.enabled?.() ?? true) &&
            (!task.mediaOnly || this._hasMedia) &&
            (!task.activeOnly || this._active) &&
            !(this._visible ? task.foregroundSkip : task.backgroundSkip)
        );
    },

    setActivity(hasMedia: boolean, active: boolean) {
        if (hasMedia === this._hasMedia && active === this._active) return;
        const scan = this._taskMap.get('scan');
        if (scan && hasMedia !== this._hasMedia) scan.nextRun = Clock.mono() + this._interval(scan);
        this._hasMedia = hasMedia;
        this._active = active;
        this._rebuildHeap();
        this._ensureRunning();
    },

    _rebuildHeap() {
        this._heap.rebuild(this._taskMap.values(), (task) => task !== this._current && this._eligible(task));
    },

    // Reconcile configuration changes without advancing every task to "now".
    refresh() {
        const now = Clock.mono();
        for (const task of this._taskMap.values()) {
            if (typeof task.interval === 'function')
                task.nextRun = Math.min(task.nextRun, now + this._interval(task));
        }
        this._rebuildHeap();
        this._ensureRunning();
    },

    _interval(task: Task) {
        const value = typeof task.interval === 'function' ? task.interval() : task.interval;
        return Number.isFinite(value) && value > 0 ? value : TIMING.MIN_SCHEDULER_DELAY;
    },

    register(
        id: string,
        fn: (now: number) => void,
        interval: Interval,
        priority = 0,
        opts: TaskOptions = {}
    ) {
        if (this._taskMap.has(id)) this.unregister(id);
        const task = {
            id,
            fn,
            interval,
            priority,
            enabled: opts.enabled,
            nextRun: 0,
            backgroundSkip: opts.backgroundSkip === true,
            foregroundSkip: opts.foregroundSkip === true,
            critical: priority >= 10,
            cancelled: false,
            errorCount: 0,
            paused: false,
            mediaOnly: !!opts.mediaOnly,
            activeOnly: !!opts.activeOnly,
        };
        task.nextRun = Clock.mono() + this._interval(task);
        this._taskMap.set(id, task);
        if (this._eligible(task)) this._heap.push(task);
        this._ensureRunning();
    },

    unregister(id: string) {
        const task = this._taskMap.get(id);
        if (!task) return;
        task.cancelled = true;
        this._taskMap.delete(id);
        this._rebuildHeap();
        this._ensureRunning();
    },

    pauseTask(id: string) {
        const task = this._taskMap.get(id);
        if (!task || task.paused) return;
        task.paused = true;
        this._rebuildHeap();
        this._ensureRunning();
    },

    resumeTask(id: string) {
        const task = this._taskMap.get(id);
        if (!task) return;
        task.paused = false;
        this.reschedule(id);
    },

    reschedule(id: string) {
        const task = this._taskMap.get(id);
        if (!task) return;
        task.nextRun = 0;
        this._rebuildHeap();
        this._ensureRunning();
    },

    pause() {
        this._paused = true;
        this._stopLoop();
    },

    resume() {
        if (this._paused) {
            this._paused = false;
            const n = Clock.mono();
            let offset = 0;
            for (const [, t] of this._taskMap) {
                t.nextRun = n + offset + Math.random() * this._interval(t) * CONST.SCHEDULER_JITTER_FACTOR;
                offset += TIMING.MIN_SCHEDULER_DELAY;
            }
            this._rebuildHeap();
            this._ensureRunning();
        }
    },

    onVisibilityChange(visible: boolean) {
        if (this._visible === visible) return;
        this._visible = visible;
        this._stopLoop();
        // One overdue execution per task, even after a long suspension.
        this._rebuildHeap();
        this._ensureRunning();
    },

    // Measure two adjacent animation frames occasionally. Sleeping between
    // deadlines must never be interpreted as a slow frame.
    sampleFPS() {
        if (this._sampleId !== null || !getConfig().scheduler.fps || !Utils.visible()) return;
        this._sampleId = requestAnimationFrame((start) => {
            this._sampleId = requestAnimationFrame((end) => {
                this._sampleId = null;
                const delta = end - start;
                if (delta <= 0 || delta >= 500) return;
                const alpha = TIMING.FPS_EMA_ALPHA;
                this._frameDelta = this._frameDelta * alpha + delta * (1 - alpha);
                PerfState.fps = Math.round(1000 / this._frameDelta);
                PerfState.cpuLoad = clamp01((this._frameDelta - TIMING.FRAME_BUDGET_MS) / 100);
            });
        });
    },

    _runTask(task: Task, now: number, telemetryEnabled: boolean) {
        try {
            const start = telemetryEnabled ? Clock.mono() : 0;
            task.fn(now);
            task.errorCount = 0;
            if (telemetryEnabled) {
                const elapsed = Clock.mono() - start;
                Telemetry.perfMetrics.taskStats.totalExecutions++;
                if (elapsed > LIMITS.SCHEDULER_TICK_BUDGET_MS) {
                    Telemetry.push({ type: 'slow-task', id: task.id, ms: Math.round(elapsed * 10) / 10 });
                    Telemetry.perfMetrics.taskStats.slowTasks++;
                }
            }
        } catch (e) {
            task.errorCount++;
            Logger.warn('sched:' + task.id, e);
            CircuitBreaker.record();
            if (task.errorCount > CONST.TASK_MAX_CONSECUTIVE_ERRORS) {
                if (this._isCurrent(task)) this.unregister(task.id);
            }
        }
    },

    _tick(now: number) {
        if (this._taskMap.size === 0) return;

        const cfg = getConfig();
        const t0 = Clock.mono();
        const telemetryEnabled = cfg.telemetry.enabled;
        const vis = Utils.visible();
        const bgMult = cfg.perf.adaptive
            ? vis
                ? cfg.perf.foregroundMultiplier
                : cfg.perf.backgroundMultiplier
            : 1;
        const cpuMult =
            cfg.scheduler.adaptive && cfg.scheduler.fps && PerfState.cpuLoad > cfg.scheduler.highLoadThreshold
                ? 2
                : 1;
        const budgetMs = vis ? LIMITS.SCHEDULER_TICK_BUDGET_MS : LIMITS.SCHEDULER_TICK_BUDGET_MS * 2;

        while (!this._paused) {
            const task = this._heap.takeDue(now);
            if (!task) break;

            this._current = task;
            try {
                this._runTask(task, now, telemetryEnabled);
            } finally {
                this._current = null;
            }
            if (!this._eligible(task) || !this._isCurrent(task)) continue;

            const boosted = task.critical && cfg.scheduler.priorityBoost;
            const scale = cfg.scheduler.adaptive ? this.scale : 1;
            const multiplier = boosted ? 1 : bgMult * cpuMult * scale;
            task.nextRun = now + Math.min(2147483647, this._interval(task) * multiplier);
            this._heap.push(task);

            if (!task.critical && Clock.mono() - t0 > budgetMs) break;
        }
        this.lastTick = now;
        if (telemetryEnabled) Telemetry.perfMetrics.schedulerTickMs = Clock.mono() - t0;
    },

    _ensureRunning() {
        if (this._paused || this._ticking || APS.destroyed) return;
        if (!this._heap.length) {
            this._stopLoop();
            return;
        }
        const now = Clock.mono();
        const visible = Utils.visible();
        const due = this._heap.peek()!.nextRun;
        const wakeAt = due;
        if (this._rafId !== null || this._wakeAt === wakeAt) return;
        clearTimeout(this._timerId);
        this._timerId = undefined;
        this._wakeAt = wakeAt;
        if (visible && wakeAt <= now) {
            this._rafId = requestAnimationFrame(() => this._wake());
        } else {
            const delay = Math.max(visible ? 1 : TIMING.MIN_SCHEDULER_DELAY, wakeAt - now);
            this._timerId = setTimeout(() => {
                this._timerId = undefined;
                if (Utils.visible()) this._rafId = requestAnimationFrame(() => this._wake());
                else this._wake();
            }, delay);
        }
    },

    _wake() {
        this._rafId = null;
        this._wakeAt = Infinity;
        if (this._paused || APS.destroyed) return;
        this._ticking = true;
        try {
            this._tick(Clock.mono());
        } finally {
            this._ticking = false;
            this._ensureRunning();
        }
    },

    _stopLoop() {
        if (this._rafId !== null) cancelAnimationFrame(this._rafId);
        if (this._sampleId !== null) cancelAnimationFrame(this._sampleId);
        clearTimeout(this._timerId);
        this._sampleId = this._rafId = null;
        this._timerId = undefined;
        this._wakeAt = Infinity;
    },

    stop() {
        this._paused = false;
        this._stopLoop();
        this._heap.clear();
        this._taskMap.clear();
        this._active = this._hasMedia = false;
    },

    snapshot() {
        const next = this._heap.peek();
        return {
            paused: this._paused,
            visible: this._visible,
            active: this._active,
            queued: this._heap.length,
            registered: this._taskMap.size,
            nextTask: next?.id ?? null,
            delay: next ? Math.max(0, Math.round(next.nextRun - Clock.mono())) : null,
        };
    },
    get tasks() {
        return this._taskMap;
    },
};
