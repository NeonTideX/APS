import { LIMITS, getConfig } from './config.js';
import { APS, CONST, Clock, MEDIA_STATE, THRESHOLDS, TIMING } from './core.js';
import { MediaStore } from './events.js';
import { CircuitBreaker, Logger, RuntimeState, Utils } from './runtime.js';

export const RecoveryThrottle = {
    _state: new WeakMap(),
    canAttempt(media) { return this.remaining(media) <= 0; },
    remaining(media) {
        const s = this._state.get(media);
        if (!s) return 0;
        const backoff = Math.min(
            getConfig().recovery.maxBackoff,
            THRESHOLDS.RECOVERY_THROTTLE_BASE * Math.pow(2, s.count));
        return Math.max(0, s.lastAttempt + backoff - Clock.mono());
    },
    recordAttempt(media) {
        const s = this._state.get(media) || { count: 0, lastAttempt: 0 };
        s.count++;
        s.lastAttempt = Clock.mono();
        this._state.set(media, s);
    },
    recordSuccess(media) {
        this._state.set(media, { count: 0, lastAttempt: Clock.mono() });
    },
    reset(media) { this._state.delete(media); },

    getState(media) { return this._state.get(media) || null; }
};

export const RecoveryReason = Object.freeze({
    AUTO_PAUSE: 'auto_pause', STALL: 'stall', BUFFER: 'buffer',
    BACKGROUND: 'background', ERROR: 'error', DRM: 'drm',
    BUFFER_LOW: 'buffer_low', NETWORK: 'network', MSE_ERROR: 'mse_error',
    DETACHED: 'detached', UNKNOWN: 'unknown'
});

export const RecoveryLevel = Object.freeze({
    SOFT: 1, BUFFER: 2, STREAM: 3, PLAYER: 4, HARD: 5
});

const RecoveryPriorityMap = Object.freeze({
    [RecoveryReason.STALL]:       10,
    [RecoveryReason.DRM]:          9,
    [RecoveryReason.ERROR]:        8,
    [RecoveryReason.NETWORK]:      7,
    [RecoveryReason.MSE_ERROR]:    7,
    [RecoveryReason.BUFFER]:       6,
    [RecoveryReason.BUFFER_LOW]:   6,
    [RecoveryReason.AUTO_PAUSE]:   5,
    [RecoveryReason.BACKGROUND]:   3,
    [RecoveryReason.UNKNOWN]:      2,
    [RecoveryReason.DETACHED]:     0
});

export const RecoveryBudget = {
    _windowStart: 0,
    _totalAttempts: 0,

    take() {
        const now = Clock.mono();
        if (!this._totalAttempts || now - this._windowStart >= CONST.RECOVERY_BUDGET_WINDOW_MS) {
            this._windowStart = now;
            this._totalAttempts = 0;
        }
        if (this._totalAttempts >= CONST.RECOVERY_BUDGET_MAX) return false;
        this._totalAttempts++;
        return true;
    },
    reset() { this._windowStart = 0; this._totalAttempts = 0; }
};

const RECOVERY_REASONS = new Set(Object.values(RecoveryReason));

// Admission budgets are charged by the dispatcher only when execution starts.
export function enqueueRecovery(ins, reason, priorityOverride) {
    if (!ins || !ins.media) return;
    if (ins.state === MEDIA_STATE.DESTROYED) return;
    if (ins.userPaused) return;
    if (APS.destroyed || !getConfig().recovery.enabled) return;
    if (!RECOVERY_REASONS.has(reason)) {
        Logger.warn('Unknown recovery reason, remapping:', reason);
        reason = RecoveryReason.UNKNOWN;
    }
    let priority = priorityOverride ?? RecoveryPriorityMap[reason] ?? 0;

    if (MediaStore.getActive()?.media === ins.media) priority += 2;
    RecoveryDispatcher.enqueue(ins, reason, priority);
}

export const RecoveryDispatcher = {
    _queue: new Map(),
    _delays: new Map(),
    _tokens: new Map(),
    _inflight: new Map(),
    _flushScheduled: false,
    _flushing: false,
    _retryTimer: null, _retryAt: Infinity,
    _stopped: false,
    _executor: null,
    _admit: null,

    hasAttempt(media) { return this._tokens.has(media); },
    track(media, token) { this._tokens.set(media, token); },
    release(media, token) {
        return this._tokens.get(media) === token && this._tokens.delete(media);
    },

    schedulePause(instance) {
        const { media } = instance;
        this.clearPause(media);
        if (this._stopped || APS.destroyed || instance.userPaused || !getConfig().recovery.enabled) return;
        const timer = setTimeout(() => {
            this._delays.delete(media);
            if (instance.state === MEDIA_STATE.PAUSED_AUTO && media.paused)
                enqueueRecovery(instance, RecoveryReason.AUTO_PAUSE);
        }, getConfig().timing.recoverDelay);
        this._delays.set(media, timer);
    },

    clearPause(media) {
        clearTimeout(this._delays.get(media));
        this._delays.delete(media);
        const reason = this._queue.get(media)?.reason;
        if (reason === RecoveryReason.AUTO_PAUSE || reason === RecoveryReason.BACKGROUND)
            this._queue.delete(media);
        if (!this._queue.size) this._clearRetry();
    },

    cancel(media) {
        this.clearPause(media);
        this._queue.delete(media);
        if (!this._queue.size) this._clearRetry();
        this._tokens.get(media)?.cancel();
    },

    cancelAll() {
        this.clear();
        for (const token of this._tokens.values()) token.cancel();
    },

    isInflight(media) { return this._inflight.has(media); },

    enqueue(instance, reason, priority = 0) {
        if (this._stopped || APS.destroyed || !instance?.media) return;
        if (instance.state === MEDIA_STATE.DESTROYED) return;
        if (instance.userPaused || !RuntimeState.online) return;
        if (this._inflight.has(instance.media)) return;
        const existing = this._queue.get(instance.media);
        if (existing && existing.priority >= priority) return;
        const now = Clock.mono();
        this._queue.set(instance.media, { instance, reason, priority,
            ts: existing?.ts ?? now, agedAt: existing?.agedAt ?? now });
        this._scheduleFlush();
    },

    _scheduleFlush() {
        if (this._flushScheduled || this._stopped || APS.destroyed) return;
        this._flushScheduled = true;
        queueMicrotask(() => {
            this._flushScheduled = false;
            this._flush();
        });
    },

    // One wake-up covers all players delayed by per-player or global limits.
    _defer(ms) {
        const floor = Utils.visible() ? getConfig().scheduler.foreground : getConfig().scheduler.background;
        const delay = Math.max(floor, Math.ceil(ms));
        const deadline = Clock.mono() + delay;
        if (deadline >= this._retryAt) return;
        this._clearRetry();
        this._retryAt = deadline;
        this._retryTimer = setTimeout(() => {
            this._retryTimer = null;
            this._retryAt = Infinity;
            this._flush();
        }, delay);
    },
    _clearRetry() {
        clearTimeout(this._retryTimer);
        this._retryTimer = null;
        this._retryAt = Infinity;
    },

    _orderedRequests() {
        const now = Clock.mono();
        const items = [...this._queue.values()];
        for (const item of items) {
            if (now - item.agedAt >= TIMING.PRIORITY_AGE_INTERVAL &&
                item.priority < THRESHOLDS.MAX_AGED_PRIORITY) {
                item.priority++;
                item.agedAt = now;
            }
        }
        return items.sort((a, b) => b.priority - a.priority || a.ts - b.ts);
    },

    async _start(instance, reason) {
        const { media } = instance;
        this._queue.delete(media);
        this.clearPause(media);
        // Reserve the slot before calling a player, which can fire events synchronously.
        this._inflight.set(media, instance);
        try {
            const result = await Utils.safeAsync(() => this._executor(instance, reason), 'dispatch:' + reason);
            if (this._stopped || APS.destroyed) return;
            if (instance.ac?.signal.aborted || instance.userPaused || !getConfig().recovery.enabled) {
                CircuitBreaker.releaseProbe();
            } else if (result.ok && result.value === true) {
                CircuitBreaker.recordSuccess();
            } else {
                CircuitBreaker.recordFailure();
            }
        } finally {
            this._inflight.delete(media);
            if (this._queue.size) this._scheduleFlush();
        }
    },

    _flush() {
        if (this._flushing || this._stopped || APS.destroyed) return;
        if (!getConfig().recovery.enabled) { this.clear(); return; }
        if (!RuntimeState.online || !this._executor || !this._queue.size ||
            this._inflight.size >= LIMITS.RECOVERY_MAX_CONCURRENT || !CircuitBreaker.canRequest()) return;
        this._flushing = true;
        try {
            for (const item of this._orderedRequests()) {
                if (this._stopped || APS.destroyed || !getConfig().recovery.enabled) break;
                const { instance, reason } = item;
                if (this._queue.get(instance.media) !== item) continue;
                const media = instance.media;
                if (instance.userPaused || instance.state === MEDIA_STATE.DESTROYED ||
                    instance.ac?.signal.aborted || !media.isConnected || media.error ||
                    (media.ended && !getConfig().recovery.recoverEnded) ||
                    (reason === RecoveryReason.AUTO_PAUSE && !media.paused) ||
                    (reason === RecoveryReason.BACKGROUND && !media.paused) ||
                    this._inflight.has(media) || this.hasAttempt(media) ||
                    (this._admit && !this._admit(instance, reason))) {
                    this._queue.delete(media);
                    continue;
                }
                const delay = RecoveryThrottle.remaining(media);
                if (delay > 0) { this._defer(delay); continue; }
                if (this._inflight.size >= LIMITS.RECOVERY_MAX_CONCURRENT || !CircuitBreaker.canRequest()) break;
                if (!RecoveryBudget.take()) {
                    this._defer(RecoveryBudget._windowStart + CONST.RECOVERY_BUDGET_WINDOW_MS - Clock.mono());
                    break;
                }
                if (!CircuitBreaker.allowRequest()) break;
                this._start(instance, reason);
            }
        } finally {
            this._flushing = false;
            if (!this._queue.size) this._clearRetry();
        }
    },

    flush() { this._flush(); },
    clear() {
        this._queue.clear();
        this._clearRetry();
        for (const timer of this._delays.values()) clearTimeout(timer);
        this._delays.clear();
    },
    stop() { this._stopped = true; this.cancelAll(); this._executor = this._admit = null; },
    get size() { return this._queue.size; },
    get pending() { return this._inflight.size; }
};

export function recoverAll() {
    for (const ins of MediaStore.list()) {
        if (ins.state === MEDIA_STATE.PAUSED_AUTO && ins.media.paused && !ins.userPaused &&
            !RecoveryDispatcher.isInflight(ins.media)) {
            enqueueRecovery(ins, RecoveryReason.BACKGROUND);
        }
    }
}
