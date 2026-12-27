import type { Timer } from '../core/model.ts';
import type { MediaInstance, PauseRecord } from '../core/model.ts';
import { DEFAULTS, LIMITS, getConfig } from '../core/config.ts';
import {
    type MediaState,
    APS_EVENTS,
    Clock,
    MEDIA_STATE,
    PAUSE_CAUSES,
    REASONS,
    RingHistory,
} from '../core/primitives.ts';
import { RecoveryDispatcher } from '../recovery/dispatch.ts';
import { EventBus, MediaStore } from '../core/events.ts';
import { Logger, Native, Utils } from '../core/runtime.ts';
import { Telemetry } from '../core/telemetry.ts';

const S = MEDIA_STATE;
const TIMEOUTS = new Map<MediaState, number>([
    [S.BUFFERING, 20000],
    [S.STALLED, 15000],
    [S.DRM, 60000],
]);

// Global terminal and user-driven transitions are handled in transition().
// These edges describe the remaining automatic transitions.
const NEXT: Partial<Record<MediaState, MediaState[]>> = {
    [S.UNKNOWN]: [S.IDLE],
    [S.IDLE]: [S.BUFFERING, S.DRM, S.RECOVERING],
    [S.PLAYING]: [S.FAILED, S.PAUSED_AUTO, S.BUFFERING, S.STALLED, S.DRM, S.RECOVERING],
    [S.PAUSED_USER]: [],
    [S.PAUSED_AUTO]: [S.RECOVERING, S.BUFFERING],
    [S.BUFFERING]: [S.FAILED, S.STALLED, S.PAUSED_AUTO, S.RECOVERING, S.DRM],
    [S.STALLED]: [S.FAILED, S.BUFFERING, S.PAUSED_AUTO, S.RECOVERING, S.DRM],
    [S.RECOVERING]: [S.STALLED, S.VERIFIED, S.PAUSED_AUTO, S.FAILED, S.DRM],
    [S.VERIFIED]: [S.PAUSED_AUTO, S.BUFFERING, S.STALLED, S.RECOVERING, S.DRM],
    [S.ERROR]: [S.PAUSED_AUTO, S.RECOVERING],
    [S.DRM]: [S.PAUSED_AUTO, S.RECOVERING],
    [S.FAILED]: [S.RECOVERING, S.PAUSED_AUTO],
    [S.ENDED]: [],
};
const GLOBAL = new Set<MediaState>([S.IDLE, S.PLAYING, S.PAUSED_USER, S.ENDED, S.ERROR]);

export const StateMachine = {
    _timers: new Map<MediaInstance, Timer>(),
    get timerCount() {
        return this._timers.size;
    },

    _setStateTimer(ins: MediaInstance, state: MediaState) {
        this.cleanupInstance(ins);
        const timeout = TIMEOUTS.get(state);
        if (!timeout) return;
        const delay = Math.max(timeout, getConfig().recovery.timeout * 1.5);
        this._timers.set(
            ins,
            setTimeout(() => {
                this._timers.delete(ins);
                if (ins.state !== state || !ins.media.isConnected || ins.userPaused) return;
                if (ins.media.paused) {
                    this.transition(ins, S.PAUSED_AUTO, REASONS.STATE_TIMEOUT_PREFIX + state);
                    RecoveryDispatcher.schedulePause(ins);
                } else if (ins.media.readyState >= 3) {
                    this.transition(ins, S.PLAYING, REASONS.PLAYING);
                }
            }, delay)
        );
    },

    transition(instance: MediaInstance, next: MediaState, reason = 'unknown') {
        if (!instance || !instance.media) return false;
        if (instance.state === MEDIA_STATE.DESTROYED) return false;
        if (instance._transitioning) return false;
        const old = instance.state;
        if (old === next) return false;
        if (instance.userPaused && !GLOBAL.has(next)) return false;
        if (!GLOBAL.has(next) && !NEXT[old]?.includes(next)) {
            Telemetry.push({ type: 'blocked-transition', from: old, to: next, reason });
            return false;
        }
        instance._transitioning = true;
        try {
            instance.state = next;
            if (next === MEDIA_STATE.PAUSED_USER) {
                instance.userPaused = true;
                RecoveryDispatcher.cancel(instance.media);
            } else if (
                next === S.ENDED ||
                next === S.ERROR ||
                (next === S.IDLE && reason !== REASONS.RECOVER_ENDED)
            ) {
                if (!instance._reloading) RecoveryDispatcher.cancel(instance.media);
            } else if (next !== MEDIA_STATE.PAUSED_AUTO) {
                RecoveryDispatcher.clearPause(instance.media);
            }
            const record = { from: old, to: next, reason, time: Clock.wall() };
            if (!instance.historyRing)
                instance.historyRing = new RingHistory(getConfig().limits.historyLength);
            instance.historyRing.push(record);
            this._setStateTimer(instance, next);
            EventBus.emit(APS_EVENTS.STATE_CHANGE, { media: instance.media, instance, ...record });
            Telemetry.push({ type: 'state', from: old, to: next, reason });
            Logger.trace('state', old, '=>', next, reason);
        } finally {
            instance._transitioning = false;
        }
        return true;
    },

    cleanupInstance(instance: MediaInstance) {
        const timer = this._timers.get(instance);
        if (timer !== undefined) clearTimeout(timer);
        this._timers.delete(instance);
    },

    cleanupAll() {
        for (const timer of this._timers.values()) clearTimeout(timer);
        this._timers.clear();
    },
};

export const PauseAnalyzer = {
    _ring: new RingHistory<PauseRecord>(DEFAULTS.limits.pauseLogLimit),
    get limit() {
        return getConfig().limits.pauseLogLimit;
    },
    record(d: Omit<PauseRecord, 'ts'>) {
        this._ring.push({ ...d, ts: Utils.now() });
    },
    isAuto(cause: string) {
        return PAUSE_CAUSES.includes(cause);
    },
    stats() {
        return this._ring.aggregate<Record<string, number>>((r, e) => {
            r[e.cause] = (r[e.cause] || 0) + 1;
            return r;
        }, {});
    },
    get log() {
        return this._ring.toArray();
    },
    clear() {
        this._ring.clear();
    },
};

export const UserIntent = {
    lastAction: 0,
    lastMedia: null as HTMLMediaElement | null,
    lastPauseSource: null as string | null,
    _pauseIndex: new WeakMap<HTMLMediaElement, number[]>(),

    forget(media: HTMLMediaElement) {
        this._pauseIndex.delete(media);
        if (this.lastMedia === media) this.lastMedia = null;
    },
    mark(media: HTMLMediaElement | null) {
        this.lastAction = Clock.wall();
        this.lastMedia = media;
    },
    recent() {
        return Clock.wall() - this.lastAction < getConfig().intent.timeout;
    },

    recordPause(media: HTMLMediaElement) {
        const now = Clock.wall();
        if (!this._pauseIndex.has(media)) this._pauseIndex.set(media, []);
        const arr = this._pauseIndex.get(media)!;
        arr.push(now);
        if (arr.length > LIMITS.PAUSE_HISTORY_MAX) arr.shift();
        this._pruneArray(arr, now - getConfig().intent.multiPauseWindow);
    },

    _pruneArray(arr: number[], cutoff: number) {
        if (arr.length === 0) return;
        let lo = 0,
            hi = arr.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (arr[mid] < cutoff) lo = mid + 1;
            else hi = mid;
        }
        if (lo > 0) arr.splice(0, lo);
    },

    isIntentionalPause(media: HTMLMediaElement) {
        const cfg = getConfig().intent;
        const arr = this._pauseIndex.get(media);
        if (!arr || arr.length === 0) return false;
        const now = Clock.wall();
        this._pruneArray(arr, now - cfg.multiPauseWindow);
        return arr.length >= cfg.multiPauseCount;
    },

    extractSource(stack: string) {
        if (!stack) return;
        const lines = stack.split('\n');
        for (const line of lines) {
            const m = line.match(/https?:\/\/[^\s)]+/);
            if (
                m &&
                !m[0].includes('aps23') &&
                !m[0].includes('userscript') &&
                !m[0].includes('moz-extension') &&
                !m[0].includes('chrome-extension')
            ) {
                this.lastPauseSource = m[0];
                return;
            }
        }
    },
};

export function observeUserIntent(doc: Document, signal: AbortSignal) {
    const options = { capture: true, signal };
    doc.addEventListener(
        'pointerdown',
        (event) => {
            const target = event.composedPath?.()[0] || event.target;
            const media = Utils.isMedia(target)
                ? target
                : (target as Element | null)?.closest?.<HTMLMediaElement>('video, audio');
            UserIntent.mark(media || null);
            for (const ins of MediaStore.list()) {
                if (ins.restoreMute !== undefined && !ins.media.paused) Native.restoreMute(ins);
            }
        },
        options
    );
    doc.addEventListener(
        'keydown',
        (event) => {
            const target = event.composedPath?.()[0] || event.target;
            if (
                target instanceof HTMLElement &&
                (target.isContentEditable || target.matches('input,textarea,select'))
            )
                return;
            if (!['Space', 'KeyK', 'MediaPlayPause', 'MediaPause', 'Enter'].includes(event.code)) return;
            UserIntent.mark(Utils.isMedia(target) ? target : MediaStore.getActive()?.media || null);
        },
        options
    );
}
