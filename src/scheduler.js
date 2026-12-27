import { LIMITS, getConfig } from './config.js';
import { APS, CONST, Clock, TIMING, clamp01 } from './core.js';
import { CircuitBreaker, Logger, PerfState, Utils } from './runtime.js';
import { Telemetry } from './telemetry.js';

export const Scheduler = {
    _heap: [], _taskMap: new Map(),
    _rafId: null, _timerId: null,
    _ticking: false, _paused: false, _wakeAt: Infinity,
    lastTick: 0, scale: 1,
    _frameDelta: TIMING.FRAME_BUDGET_MS, _sampleId: null,
    _hiddenSince: 0,

    _siftUp(i) {
        const heap = this._heap;
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (heap[p].nextRun <= heap[i].nextRun) break;
            const tmp = heap[p]; heap[p] = heap[i]; heap[i] = tmp;
            i = p;
        }
    },

    _siftDown(i) {
        const heap = this._heap;
        const n = heap.length;
        while (true) {
            let smallest = i;
            const l = 2 * i + 1, r = 2 * i + 2;
            if (l < n && heap[l].nextRun < heap[smallest].nextRun) smallest = l;
            if (r < n && heap[r].nextRun < heap[smallest].nextRun) smallest = r;
            if (smallest === i) break;
            const tmp = heap[smallest]; heap[smallest] = heap[i]; heap[i] = tmp;
            i = smallest;
        }
    },

    _heapPush(task) { this._heap.push(task); this._siftUp(this._heap.length - 1); },

    _isCurrent(task) { return !task.cancelled && this._taskMap.get(task.id) === task; },

    _rebuildHeap() {
        this._heap = [...this._taskMap.values()].filter(task => !task.paused && task !== this._current);
        for (let i = (this._heap.length >> 1) - 1; i >= 0; i--) this._siftDown(i);
    },

    _heapPop() {
        while (this._heap.length > 0) {
            const top = this._heap[0];
            const last = this._heap.pop();
            if (this._heap.length) {
                this._heap[0] = last;
                this._siftDown(0);
            }
            if (this._isCurrent(top)) return top;
        }
        return null;
    },

    _interval(task) {
        const value = typeof task.interval === 'function' ? task.interval() : task.interval;
        return Number.isFinite(value) && value > 0 ? value : TIMING.MIN_SCHEDULER_DELAY;
    },

    register(id, fn, interval, priority = 0, opts = {}) {
        if (this._taskMap.has(id)) this.unregister(id);
        const task = {
            id, fn, interval, priority,
            nextRun: 0,
            backgroundSkip: opts.backgroundSkip === true,
            foregroundSkip: opts.foregroundSkip === true,
            critical: priority >= 10,
            cancelled: false, errorCount: 0,
            paused: false,
            _compensateCount: 0
        };
        task.nextRun = Clock.mono() + this._interval(task);
        this._taskMap.set(id, task);
        this._heapPush(task);
        this._ensureRunning();
    },

    unregister(id) {
        const task = this._taskMap.get(id);
        if (!task) return;
        task.cancelled = true;
        this._taskMap.delete(id);
        this._rebuildHeap();
        this._ensureRunning();
    },

    pauseTask(id) {
        const task = this._taskMap.get(id);
        if (!task || task.paused) return;
        task.paused = true;
        this._rebuildHeap();
        this._ensureRunning();
    },

    resumeTask(id) {
        const task = this._taskMap.get(id);
        if (!task) return;
        task.paused = false;
        this.reschedule(id);
    },

    reschedule(id) {
        const task = this._taskMap.get(id);
        if (!task) return;
        task.nextRun = 0;
        this._rebuildHeap();
        this._ensureRunning();
    },

    rescheduleAll() {
        for (const task of this._taskMap.values()) task.nextRun = 0;
        this._rebuildHeap();
        this._ensureRunning();
    },

    pause() { this._paused = true; this._stopLoop(); },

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

    onVisibilityReturn() {
        const now = Clock.mono();
        if (this._hiddenSince <= 0) return;
        const hiddenMs = now - this._hiddenSince;
        this._hiddenSince = 0;
        if (hiddenMs <= TIMING.VISIBILITY_COMPENSATE_MS) return;
        for (const [, t] of this._taskMap) {
            if (t.cancelled) continue;
            if (t.nextRun < now) {
                t.nextRun = now;
                if (t.critical && hiddenMs > this._interval(t) * 2) {
                    t._compensateCount = Math.min(
                        Math.floor(hiddenMs / this._interval(t)),
                        TIMING.VISIBILITY_COMPENSATE_MAX
                    );
                }
            }
        }
        this._rebuildHeap();
    },

    onVisibilityChange(visible) {
        this._stopLoop();
        if (visible) this.onVisibilityReturn();
        else this._hiddenSince = Clock.mono();
        this._ensureRunning();
    },

    // Measure two adjacent animation frames occasionally. Sleeping between
    // deadlines must never be interpreted as a slow frame.
    sampleFPS() {
        if (this._sampleId !== null || !getConfig().scheduler.fps || !Utils.visible()) return;
        this._sampleId = requestAnimationFrame(start => {
            this._sampleId = requestAnimationFrame(end => {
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

    _runTask(task, now, telemetryEnabled) {
        const runs = task._compensateCount > 0 ? 1 + task._compensateCount : 1;
        for (let i = 0; i < runs; i++) {
            if (this._paused || task.paused || !this._isCurrent(task)) break;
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
                    this.unregister(task.id);
                    break;
                }
            }
        }
        task._compensateCount = 0;
    },

    _tick(now) {
        if (this._taskMap.size === 0) return;

        const cfg = getConfig();
        const t0 = Clock.mono();
        const telemetryEnabled = cfg.telemetry.enabled;
        const vis = Utils.visible();
        const bgMult = cfg.perf.adaptive ? (vis ? cfg.perf.foregroundMultiplier : cfg.perf.backgroundMultiplier) : 1;
        const cpuMult = (cfg.scheduler.fps && PerfState.cpuLoad > cfg.scheduler.highLoadThreshold) ? 2 : 1;
        const budgetMs = vis ? LIMITS.SCHEDULER_TICK_BUDGET_MS : LIMITS.SCHEDULER_TICK_BUDGET_MS * 2;

        while (!this._paused && this._heap.length > 0 && this._heap[0].nextRun <= now) {
            const task = this._heapPop();
            if (!task) break;

            const skipForVisibility = vis ? task.foregroundSkip : task.backgroundSkip;
            if (skipForVisibility && !task.critical) {
                task.nextRun = now + this._interval(task) * bgMult * this.scale;
                this._heapPush(task);
                continue;
            }

            this._current = task;
            try { this._runTask(task, now, telemetryEnabled); }
            finally { this._current = null; }
            if (task.paused || !this._isCurrent(task)) continue;

            const effectiveMult = (task.critical && cfg.scheduler.priorityBoost) ? 1 : bgMult;
            task.nextRun = now + this._interval(task) * effectiveMult * cpuMult * this.scale;
            this._heapPush(task);

            if (!task.critical && Clock.mono() - t0 > budgetMs) break;
        }
        this.lastTick = now;
        if (telemetryEnabled)
            Telemetry.perfMetrics.schedulerTickMs = Clock.mono() - t0;
    },

    _ensureRunning() {
        if (this._paused || this._ticking || APS.destroyed) return;
        if (!this._heap.length) { this._stopLoop(); return; }
        const now = Clock.mono();
        const visible = Utils.visible();
        const due = this._heap[0].nextRun;
        const wakeAt = visible ? due : Math.min(due, now + getConfig().scheduler.background);
        if (this._rafId !== null || this._wakeAt === wakeAt) return;
        clearTimeout(this._timerId);
        this._timerId = null;
        this._wakeAt = wakeAt;
        if (visible && wakeAt <= now) {
            this._rafId = requestAnimationFrame(() => this._wake());
        } else {
            const delay = Math.max(visible ? 1 : TIMING.MIN_SCHEDULER_DELAY, wakeAt - now);
            this._timerId = setTimeout(() => {
                this._timerId = null;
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
        try { this._tick(Clock.mono()); }
        finally {
            this._ticking = false;
            this._ensureRunning();
        }
    },

    _stopLoop() {
        if (this._rafId !== null) cancelAnimationFrame(this._rafId);
        if (this._sampleId !== null) cancelAnimationFrame(this._sampleId);
        clearTimeout(this._timerId);
        this._sampleId = this._rafId = this._timerId = null;
        this._wakeAt = Infinity;
    },

    stop() {
        this._paused = false;
        this._stopLoop();
        this._heap.length = 0;
        this._taskMap.clear();
    },

    destroy() { this.stop(); },
    get tasks() { return this._taskMap; }
};
