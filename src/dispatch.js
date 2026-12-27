import { LIMITS, getConfig } from './config.js';
import { APS, CONST, Clock, MEDIA_STATE, THRESHOLDS, TIMING } from './core.js';
import { MediaStore } from './events.js';
import { CircuitBreaker, Logger, Utils } from './runtime.js';

export const RecoveryThrottle = {
    _state: new WeakMap(),
    canAttempt(media) {
        const s = this._state.get(media);
        if (!s) return true;
        const backoff = Math.min(
            THRESHOLDS.RECOVERY_THROTTLE_MAX,
            THRESHOLDS.RECOVERY_THROTTLE_BASE * Math.pow(2, s.count));
        return Clock.wall() - s.lastAttempt >= backoff;
    },
    recordAttempt(media) {
        const s = this._state.get(media) || { count: 0, lastAttempt: 0 };
        s.count++;
        s.lastAttempt = Clock.wall();
        this._state.set(media, s);
    },
    recordSuccess(media) {
        this._state.set(media, { count: 0, lastAttempt: Clock.wall() });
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
        const now = Clock.wall();
        if (now - this._windowStart >= CONST.RECOVERY_BUDGET_WINDOW_MS) {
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
    if (!RecoveryThrottle.canAttempt(ins.media)) return;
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
    _stopped: false,
    _executor: null,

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
        if (this._queue.get(media)?.reason === RecoveryReason.AUTO_PAUSE) this._queue.delete(media);
    },

    cancel(media) {
        this.clearPause(media);
        this._queue.delete(media);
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
        if (instance.userPaused) return;
        if (this._inflight.has(instance.media)) return;
        const existing = this._queue.get(instance.media);
        if (existing && existing.priority >= priority) return;
        const now = Clock.wall();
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

    _orderedRequests() {
        const now = Clock.wall();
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
        if (!this._executor || !this._queue.size ||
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
                    this._inflight.has(media) || !RecoveryThrottle.canAttempt(media)) {
                    this._queue.delete(media);
                    continue;
                }
                if (this._inflight.size >= LIMITS.RECOVERY_MAX_CONCURRENT ||
                    !CircuitBreaker.canRequest() || !RecoveryBudget.take()) break;
                if (!CircuitBreaker.allowRequest()) break;
                this._start(instance, reason);
            }
        } finally {
            this._flushing = false;
        }
    },

    flush() { this._flush(); },
    clear() {
        this._queue.clear();
        for (const timer of this._delays.values()) clearTimeout(timer);
        this._delays.clear();
    },
    stop() { this._stopped = true; this.cancelAll(); this._executor = null; },
    get size() { return this._queue.size; },
    get pending() { return this._inflight.size; }
};

export function recoverActive() {
    const ins = MediaStore.getActive();
    if (ins?.state === MEDIA_STATE.PAUSED_AUTO && !ins.userPaused && ins.media.paused) {
        enqueueRecovery(ins, RecoveryReason.BACKGROUND);
    }
}

export function recoverAll() {
    for (const ins of MediaStore.list()) {
        if (ins.state === MEDIA_STATE.PAUSED_AUTO && !ins.userPaused &&
            !RecoveryDispatcher.isInflight(ins.media)) {
            enqueueRecovery(ins, RecoveryReason.BACKGROUND);
        }
    }
}
