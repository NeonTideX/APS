import { getConfig } from '../core/config.ts';
import { Clock, CONST, THRESHOLDS } from '../core/primitives.ts';

export const RecoveryThrottle = {
    _state: new WeakMap<HTMLMediaElement, { count: number; lastAttempt: number }>(),
    canAttempt(media: HTMLMediaElement) {
        return this.remaining(media) <= 0;
    },
    remaining(media: HTMLMediaElement) {
        const s = this._state.get(media);
        if (!s) return 0;
        const backoff = Math.min(
            getConfig().recovery.maxBackoff,
            THRESHOLDS.RECOVERY_THROTTLE_BASE * Math.pow(2, s.count)
        );
        return Math.max(0, s.lastAttempt + backoff - Clock.mono());
    },
    recordAttempt(media: HTMLMediaElement) {
        const s = this._state.get(media) || { count: 0, lastAttempt: 0 };
        s.count++;
        s.lastAttempt = Clock.mono();
        this._state.set(media, s);
    },
    recordSuccess(media: HTMLMediaElement) {
        this._state.set(media, { count: 0, lastAttempt: Clock.mono() });
    },
    reset(media: HTMLMediaElement) {
        this._state.delete(media);
    },

    getState(media: HTMLMediaElement) {
        return this._state.get(media) || null;
    },
};

export const RecoveryBudget = {
    _windowStart: 0,
    _totalAttempts: 0,

    refresh() {
        const now = Clock.mono();
        if (!this._totalAttempts || now - this._windowStart >= CONST.RECOVERY_BUDGET_WINDOW_MS) {
            this._windowStart = now;
            this._totalAttempts = 0;
        }
    },
    snapshot() {
        this.refresh();
        const { RECOVERY_BUDGET_MAX: maxPerWindow, RECOVERY_BUDGET_WINDOW_MS: windowMs } = CONST;
        const totalAttempts = this._totalAttempts;
        return {
            totalAttempts,
            windowMs,
            maxPerWindow,
            windowStart: this._windowStart,
            remaining: maxPerWindow - totalAttempts,
        };
    },
    take() {
        this.refresh();
        if (this._totalAttempts >= CONST.RECOVERY_BUDGET_MAX) return false;
        this._totalAttempts++;
        return true;
    },
    reset() {
        this._windowStart = 0;
        this._totalAttempts = 0;
    },
};
