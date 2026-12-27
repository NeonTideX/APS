import type { Timer } from '../core/model.ts';
import type { MediaInstance, Reason } from '../core/model.ts';
import { LIMITS, getConfig } from '../core/config.ts';
import {
    type CancellationToken,
    APS,
    CONST,
    Clock,
    MEDIA_STATE,
    THRESHOLDS,
    TIMING,
} from '../core/primitives.ts';
import { MediaStore } from '../core/events.ts';
import { CircuitBreaker, Logger, RuntimeState, Utils } from '../core/runtime.ts';

import { RecoveryBudget, RecoveryThrottle } from './admission.ts';
export { RecoveryBudget, RecoveryThrottle } from './admission.ts';

import { RecoveryReason } from '../core/model.ts';
export { RecoveryReason, RecoveryLevel } from '../core/model.ts';

const RecoveryPriorityMap = Object.freeze({
    [RecoveryReason.STALL]: 10,
    [RecoveryReason.DRM]: 9,
    [RecoveryReason.ERROR]: 8,
    [RecoveryReason.NETWORK]: 7,
    [RecoveryReason.MSE_ERROR]: 7,
    [RecoveryReason.BUFFER]: 6,
    [RecoveryReason.BUFFER_LOW]: 6,
    [RecoveryReason.AUTO_PAUSE]: 5,
    [RecoveryReason.BACKGROUND]: 3,
    [RecoveryReason.UNKNOWN]: 2,
    [RecoveryReason.DETACHED]: 0,
});

const RECOVERY_REASONS = new Set(Object.values(RecoveryReason));

// Admission budgets are charged by the dispatcher only when execution starts.
export function enqueueRecovery(ins: MediaInstance, reason: Reason, priorityOverride?: number) {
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

type Request = {
    instance: MediaInstance;
    reason: Reason;
    priority: number;
    ts: number;
    source: MediaInstance['source'];
    position: number;
};
const progressReasons = new Set<Reason>([
    RecoveryReason.STALL,
    RecoveryReason.BUFFER,
    RecoveryReason.BUFFER_LOW,
]);
function obsolete({ instance, reason, source, position }: Request) {
    const { media } = instance;
    if (
        instance.userPaused ||
        instance.source !== source ||
        instance.state === MEDIA_STATE.DESTROYED ||
        instance.ac?.signal.aborted ||
        !media.isConnected ||
        media.error ||
        media.seeking
    )
        return true;
    if (media.ended && !getConfig().recovery.recoverEnded) return true;
    if (reason === RecoveryReason.AUTO_PAUSE || reason === RecoveryReason.BACKGROUND) return !media.paused;
    return (
        progressReasons.has(reason) &&
        (media.paused || Math.abs(media.currentTime - position) > getConfig().watchdog.epsilon)
    );
}
function priorityAt(item: Request, now: number) {
    return Math.min(
        THRESHOLDS.MAX_AGED_PRIORITY,
        item.priority + Math.floor((now - item.ts) / TIMING.PRIORITY_AGE_INTERVAL)
    );
}

export const RecoveryDispatcher = {
    _queue: new Map<HTMLMediaElement, Request>(),
    _delays: new Map<HTMLMediaElement, Timer>(),
    _tokens: new Map<HTMLMediaElement, CancellationToken>(),
    _inflight: new Map<HTMLMediaElement, MediaInstance>(),
    _flushScheduled: false,
    _flushing: false,
    _retryTimer: undefined as Timer | undefined,
    _retryAt: Infinity,
    _stopped: false,
    _executor: null as ((ins: MediaInstance, reason: Reason) => boolean | Promise<boolean>) | null,
    _admit: null as ((ins: MediaInstance, reason: Reason) => boolean) | null,

    hasAttempt(media: HTMLMediaElement) {
        return this._tokens.has(media);
    },
    track(media: HTMLMediaElement, token: CancellationToken) {
        this._tokens.set(media, token);
    },
    release(media: HTMLMediaElement, token: CancellationToken) {
        return this._tokens.get(media) === token && this._tokens.delete(media);
    },

    schedulePause(instance: MediaInstance) {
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

    clearPause(media: HTMLMediaElement) {
        clearTimeout(this._delays.get(media));
        this._delays.delete(media);
        const reason = this._queue.get(media)?.reason;
        if (reason === RecoveryReason.AUTO_PAUSE || reason === RecoveryReason.BACKGROUND)
            this._queue.delete(media);
        if (!this._queue.size) this._clearRetry();
    },

    progress(media: HTMLMediaElement) {
        const request = this._queue.get(media);
        if (request && progressReasons.has(request.reason)) {
            this._queue.delete(media);
            if (!this._queue.size) this._clearRetry();
        }
    },

    cancel(media: HTMLMediaElement) {
        this.clearPause(media);
        this._queue.delete(media);
        if (!this._queue.size) this._clearRetry();
        this._tokens.get(media)?.cancel();
    },

    cancelAll() {
        this.clear();
        for (const token of this._tokens.values()) token.cancel();
    },

    isInflight(media: HTMLMediaElement) {
        return this._inflight.has(media);
    },

    enqueue(instance: MediaInstance, reason: Reason, priority = 0) {
        if (this._stopped || APS.destroyed || !instance?.media) return;
        if (instance.state === MEDIA_STATE.DESTROYED) return;
        if (instance.userPaused || !RuntimeState.online) return;
        if (this._inflight.has(instance.media)) return;
        const existing = this._queue.get(instance.media);
        if (existing && existing.priority >= priority) return;
        const now = Clock.mono();
        this._queue.set(instance.media, {
            instance,
            reason,
            priority,
            ts: existing?.ts ?? now,
            source: instance.source,
            position: instance.media.currentTime,
        });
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
    _defer(ms: number) {
        const floor = Utils.visible() ? getConfig().scheduler.foreground : getConfig().scheduler.background;
        const delay = Math.max(floor, Math.ceil(ms));
        const deadline = Clock.mono() + delay;
        if (deadline >= this._retryAt) return;
        this._clearRetry();
        this._retryAt = deadline;
        this._retryTimer = setTimeout(() => {
            this._retryTimer = undefined;
            this._retryAt = Infinity;
            this._flush();
        }, delay);
    },
    _clearRetry() {
        clearTimeout(this._retryTimer);
        this._retryTimer = undefined;
        this._retryAt = Infinity;
    },

    _orderedRequests() {
        const now = Clock.mono();
        const items = [...this._queue.values()];
        return items.sort((a, b) => priorityAt(b, now) - priorityAt(a, now) || a.ts - b.ts);
    },

    async _start(instance: MediaInstance, reason: Reason) {
        const { media, source } = instance;
        this._queue.delete(media);
        this.clearPause(media);
        // Reserve the slot before calling a player, which can fire events synchronously.
        this._inflight.set(media, instance);
        try {
            const result = await Utils.safeAsync(
                () => this._executor!(instance, reason),
                'dispatch:' + reason
            );
            if (this._stopped || APS.destroyed) return;
            if (
                source !== instance.source ||
                !RuntimeState.online ||
                instance.ac?.signal.aborted ||
                instance.userPaused ||
                !getConfig().recovery.enabled
            ) {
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
        if (!getConfig().recovery.enabled) {
            this.clear();
            return;
        }
        if (
            !RuntimeState.online ||
            !this._executor ||
            !this._queue.size ||
            this._inflight.size >= LIMITS.RECOVERY_MAX_CONCURRENT ||
            !CircuitBreaker.canRequest()
        )
            return;
        this._flushing = true;
        try {
            for (const item of this._orderedRequests()) {
                if (this._stopped || APS.destroyed || !getConfig().recovery.enabled) break;
                const { instance, reason } = item;
                if (this._queue.get(instance.media) !== item) continue;
                const media = instance.media;
                if (obsolete(item) || this._inflight.has(media) || this.hasAttempt(media)) {
                    this._queue.delete(media);
                    continue;
                }
                const delay = RecoveryThrottle.remaining(media);
                if (delay > 0) {
                    this._defer(delay);
                    continue;
                }
                if (this._admit && !this._admit(instance, reason)) {
                    this._queue.delete(media);
                    continue;
                }
                if (this._inflight.size >= LIMITS.RECOVERY_MAX_CONCURRENT || !CircuitBreaker.canRequest())
                    break;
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

    flush() {
        this._flush();
    },
    clear() {
        this._queue.clear();
        this._clearRetry();
        for (const timer of this._delays.values()) clearTimeout(timer);
        this._delays.clear();
    },
    stop() {
        this._stopped = true;
        this.cancelAll();
        this._executor = null;
        this._admit = null;
    },
    get size() {
        return this._queue.size;
    },
    get pending() {
        return this._inflight.size;
    },
};

export function recoverAll() {
    for (const ins of MediaStore.list()) {
        if (
            ins.state === MEDIA_STATE.PAUSED_AUTO &&
            ins.media.paused &&
            !ins.userPaused &&
            !RecoveryDispatcher.isInflight(ins.media)
        ) {
            enqueueRecovery(ins, RecoveryReason.BACKGROUND);
        }
    }
}
