import { DEFAULTS, LIMITS, getConfig } from './config.js';
import { Clock, MEDIA_STATE, PAUSE_CAUSES, REASONS, RingHistory, deepFreeze } from './core.js';
import { RecoveryDispatcher } from './dispatch.js';
import { MediaStore } from './events.js';
import { Logger, Native, Utils } from './runtime.js';
import { Telemetry } from './telemetry.js';

const STATE_CONFIG = deepFreeze({
    [MEDIA_STATE.UNKNOWN]:     { transitions: [MEDIA_STATE.IDLE, MEDIA_STATE.ERROR], timeout: null },
    [MEDIA_STATE.IDLE]:       { transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.BUFFERING, MEDIA_STATE.ERROR, MEDIA_STATE.ENDED], timeout: null },
    [MEDIA_STATE.PLAYING]:    { transitions: [MEDIA_STATE.PAUSED_USER, MEDIA_STATE.PAUSED_AUTO, MEDIA_STATE.BUFFERING, MEDIA_STATE.STALLED, MEDIA_STATE.ENDED, MEDIA_STATE.DRM, MEDIA_STATE.ERROR, MEDIA_STATE.RECOVERING], timeout: null },
    [MEDIA_STATE.PAUSED_USER]:{ transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.IDLE, MEDIA_STATE.ENDED, MEDIA_STATE.ERROR], timeout: null },
    [MEDIA_STATE.PAUSED_AUTO]:{ transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.RECOVERING, MEDIA_STATE.IDLE, MEDIA_STATE.ERROR, MEDIA_STATE.ENDED], timeout: null },
    [MEDIA_STATE.BUFFERING]:  { transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.STALLED, MEDIA_STATE.PAUSED_AUTO, MEDIA_STATE.ERROR, MEDIA_STATE.RECOVERING], timeout: { ms: 20000, target: MEDIA_STATE.PAUSED_AUTO } },
    [MEDIA_STATE.STALLED]:    { transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.BUFFERING, MEDIA_STATE.RECOVERING, MEDIA_STATE.ERROR, MEDIA_STATE.PAUSED_AUTO], timeout: { ms: 15000, target: MEDIA_STATE.PAUSED_AUTO } },
    [MEDIA_STATE.ENDED]:      { transitions: [MEDIA_STATE.IDLE, MEDIA_STATE.PLAYING, MEDIA_STATE.ERROR], timeout: null },
    [MEDIA_STATE.RECOVERING]: { transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.PAUSED_AUTO, MEDIA_STATE.ERROR, MEDIA_STATE.IDLE, MEDIA_STATE.VERIFIED, MEDIA_STATE.FAILED], timeout: null },
    [MEDIA_STATE.VERIFIED]:   { transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.PAUSED_AUTO, MEDIA_STATE.IDLE, MEDIA_STATE.ERROR], timeout: null },
    [MEDIA_STATE.ERROR]:      { transitions: [MEDIA_STATE.IDLE, MEDIA_STATE.RECOVERING], timeout: null },
    [MEDIA_STATE.DRM]:        { transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.PAUSED_AUTO, MEDIA_STATE.RECOVERING, MEDIA_STATE.ERROR], timeout: { ms: 60000, target: MEDIA_STATE.PAUSED_AUTO } },
    [MEDIA_STATE.FAILED]:     { transitions: [MEDIA_STATE.RECOVERING, MEDIA_STATE.IDLE], timeout: null },
    [MEDIA_STATE.DESTROYED]:  { transitions: [], timeout: null }
});

const VALID_TRANSITIONS = Object.freeze(
    Object.fromEntries(
        Object.entries(STATE_CONFIG).map(([state, cfg]) => [state, new Set(cfg.transitions)])
    )
);

const LOOSE_ALLOWED_SOURCES = new Set([MEDIA_STATE.ERROR, MEDIA_STATE.STALLED, MEDIA_STATE.BUFFERING]);
const LOOSE_ALLOWED_TARGETS = new Set([MEDIA_STATE.RECOVERING, MEDIA_STATE.PLAYING, MEDIA_STATE.PAUSED_AUTO, MEDIA_STATE.IDLE]);

export const StateMachine = {
    _guards: new Map(),
    _hooks: new Map(),
    _stateTimers: new WeakMap(),
    _activeTimerIds: new Set(),

    registerGuard(from, to, guard) {
        const key = from + '→' + to;
        if (!this._guards.has(key)) this._guards.set(key, []);
        this._guards.get(key).push(guard);
    },
    registerHook(state, hook) {
        if (!this._hooks.has(state)) this._hooks.set(state, []);
        this._hooks.get(state).push(hook);
    },
    _isAllowed(old, next, reason) {
        // User input always supersedes retries, buffering and verification.
        if (next === MEDIA_STATE.PAUSED_USER) return true;
        const allowed = VALID_TRANSITIONS[old];
        if (allowed && allowed.has(next)) return true;
        if (LOOSE_ALLOWED_SOURCES.has(old) && LOOSE_ALLOWED_TARGETS.has(next)) {
            Logger.warn('loose transition ' + old + ' → ' + next + ' (' + reason + ')');
            Telemetry.push({ type: 'loose-transition', from: old, to: next, reason });
            return true;
        }
        Logger.warn('blocked transition ' + old + ' → ' + next + ' (' + reason + ')');
        Telemetry.push({ type: 'blocked-transition', from: old, to: next, reason });
        return false;
    },

    _clearStateTimer(instance) {
        const timer = this._stateTimers.get(instance);
        if (timer) {
            clearTimeout(timer);
            this._activeTimerIds.delete(timer);
            this._stateTimers.delete(instance);
        }
    },

    _setStateTimer(instance, state) {
        this._clearStateTimer(instance);
        const cfg = STATE_CONFIG[state];
        if (!cfg || !cfg.timeout) return;
        const { ms, target } = cfg.timeout;
        const recoveryTimeout = getConfig().recovery.timeout;
        const scaledMs = Math.max(ms, recoveryTimeout * 1.5);
        const timer = setTimeout(() => {
            this._activeTimerIds.delete(timer);
            this._stateTimers.delete(instance);
            if (!instance || !instance.media) return;
            if (instance.state === MEDIA_STATE.DESTROYED) return;
            if (!instance.media.isConnected) return;
            if (instance.state === state) {
                Logger.warn('state timeout: ' + state + ' → ' + target);
                this.transition(instance, target, REASONS.STATE_TIMEOUT_PREFIX + state);
            }
        }, scaledMs);
        this._activeTimerIds.add(timer);
        this._stateTimers.set(instance, timer);
    },

    transition(instance, next, reason = 'unknown') {
        if (!instance || !instance.media) return false;
        if (instance.state === MEDIA_STATE.DESTROYED) return false;
        if (instance._transitioning) return false;
        const old = instance.state;
        if (old === next) return false;
        if (!this._isAllowed(old, next, reason)) return false;
        const guards = this._guards.get(old + '→' + next);
        if (guards) {
            for (const g of guards) {
                try { if (!g(instance, reason)) return false; }
                catch (e) { Logger.trace('guard-error', e); return false; }
            }
        }
        instance._transitioning = true;
        try {
            this._clearStateTimer(instance);
            instance.state = next;
            if (next === MEDIA_STATE.PAUSED_USER) {
                instance.userPaused = true;
                RecoveryDispatcher.cancel(instance.media);
            } else if (next !== MEDIA_STATE.PAUSED_AUTO) {
                RecoveryDispatcher.clearPause(instance.media);
            }
            const record = { from: old, to: next, reason, time: Clock.wall() };
            if (!instance.historyRing)
                instance.historyRing = new RingHistory(getConfig().limits.historyLength);
            instance.historyRing.push(record);
            this._setStateTimer(instance, next);
            const hooks = this._hooks.get(next);
            if (hooks) {
                for (const h of hooks) Utils.safe(() => h(instance, record), 'state-hook');
            }
            MediaStore.notifyStateChange({ media: instance.media, instance, ...record });
            Telemetry.push({ type: 'state', from: old, to: next, reason });
            Logger.trace('state', old, '=>', next, reason);
        } finally { instance._transitioning = false; }
        return true;
    },

    cleanupInstance(instance) {
        if (instance) this._clearStateTimer(instance);
    },

    cleanupAll() {
        for (const timerId of this._activeTimerIds) clearTimeout(timerId);
        this._activeTimerIds.clear();
        this._guards.clear();
        this._hooks.clear();
    }
};

export const PauseAnalyzer = {
    _ring: new RingHistory(DEFAULTS.limits.pauseLogLimit),
    get limit() { return getConfig().limits.pauseLogLimit; },
    record(d) { this._ring.push({ ...d, ts: Utils.now() }); },
    isAuto(cause) { return PAUSE_CAUSES.includes(cause); },
    stats() {
        return this._ring.aggregate((r, e) => {
            r[e.cause] = (r[e.cause] || 0) + 1;
            return r;
        }, {});
    },
    get log() { return this._ring.toArray(); },
    clear() { this._ring.clear(); }
};

export const UserIntent = {
    lastAction: 0, lastMedia: null,
    lastPauseSource: null,
    _pauseIndex: new WeakMap(),

    mark(media) { this.lastAction = Clock.wall(); this.lastMedia = media; },
    recent() { return Clock.wall() - this.lastAction < getConfig().intent.timeout; },

    recordPause(media) {
        const now = Clock.wall();
        if (!this._pauseIndex.has(media)) this._pauseIndex.set(media, []);
        const arr = this._pauseIndex.get(media);
        arr.push(now);
        if (arr.length > LIMITS.PAUSE_HISTORY_MAX) arr.shift();
        this._pruneArray(arr, now - getConfig().intent.multiPauseWindow);
    },

    _pruneArray(arr, cutoff) {
        if (arr.length === 0) return;
        let lo = 0, hi = arr.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (arr[mid] < cutoff) lo = mid + 1;
            else hi = mid;
        }
        if (lo > 0) arr.splice(0, lo);
    },

    isIntentionalPause(media) {
        const cfg = getConfig().intent;
        const arr = this._pauseIndex.get(media);
        if (!arr || arr.length === 0) return false;
        const now = Clock.wall();
        this._pruneArray(arr, now - cfg.multiPauseWindow);
        return arr.length >= cfg.multiPauseCount;
    },

    extractSource(stack) {
        if (!stack) return;
        const lines = stack.split('\n');
        for (const line of lines) {
            const m = line.match(/https?:\/\/[^\s)]+/);
            if (m && !m[0].includes('aps23') && !m[0].includes('userscript') &&
                !m[0].includes('moz-extension') && !m[0].includes('chrome-extension')) {
                this.lastPauseSource = m[0];
                return;
            }
        }
    }
};

export function observeUserIntent(doc, signal) {
    const options = { capture: true, signal };
    doc.addEventListener('pointerdown', event => {
        const target = event.composedPath?.()[0] || event.target;
        const media = Utils.isMedia(target) ? target : target?.closest?.('video, audio');
        UserIntent.mark(media || null);
        for (const ins of MediaStore.list()) {
            if (ins.restoreMute !== undefined && !ins.media.paused) Native.restoreMute(ins);
        }
    }, options);
    doc.addEventListener('keydown', event => {
        const target = event.composedPath?.()[0] || event.target;
        if (target?.isContentEditable || target?.matches?.('input,textarea,select')) return;
        if (!['Space', 'KeyK', 'MediaPlayPause', 'MediaPause', 'Enter'].includes(event.code)) return;
        UserIntent.mark(Utils.isMedia(target) ? target : MediaStore.getActive()?.media || null);
    }, options);
}
