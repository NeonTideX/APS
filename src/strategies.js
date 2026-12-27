import { SitePluginRegistry } from './adapters.js';
import { getConfig } from './config.js';
import { APSError, THRESHOLDS, TIMING } from './core.js';
import { RecoveryLevel, RecoveryReason } from './dispatch.js';
import { LearningEngine } from './learning.js';
import { Logger, Native, Utils } from './runtime.js';
import { StreamEngine } from './streams.js';

export const RecoveryStrategyRegistry = {
    _strategies: [],
    _chainCache: null,
    register(name, fn, { priority = 0, condition = null } = {}) {
        this._strategies.push({ name, fn, priority, effectivePriority: priority, condition });
        this._sort();
    },
    unregister(name) { this._strategies = this._strategies.filter(s => s.name !== name); this._chainCache = null; },

    chain() {
        if (!this._chainCache) this._chainCache = [...this._strategies];
        return this._chainCache;
    },
    _sort() { this._strategies.sort((a, b) => b.effectivePriority - a.effectivePriority); this._chainCache = null; },
    reweight() {
        if (!getConfig().learning.enabled) return;
        const site = location.hostname;
        for (const s of this._strategies) {
            const rate = LearningEngine.strategySuccessRate(site, s.name);
            s.effectivePriority = s.priority * (0.5 + rate);
        }
        this._sort();
        Logger.log('strategy chain reweighted', this.chain().map(s => s.name));
    },
    clearAll() { this._strategies = []; this._chainCache = null; }
};

export const ESCALATION_MAP = Object.freeze({
    [RecoveryLevel.BUFFER]: 'buffer-recover',
    [RecoveryLevel.STREAM]: 'stream-rebuild',
    [RecoveryLevel.PLAYER]: 'player-delegate',
    [RecoveryLevel.HARD]:   'hard-reload'
});

async function playThroughAdapter(ins, token, settleDelay = 0) {
    token?.throwIfCancel();
    const invoke = async () => {
        const result = SitePluginRegistry.recover(ins);
        if (result.ok) await result.value;
    };
    try {
        await (token ? token.run(invoke) : invoke());
    } catch (error) {
        token?.throwIfCancel();
        Logger.trace('adapter play rejected', error);
    }
    if (settleDelay && ins.media.paused) await Utils.sleep(settleDelay, token);
    token?.throwIfCancel();
    return !ins.media.paused || tryPlay(ins, token);
}

async function tryPlay(ins, token = null) {
    token?.throwIfCancel();
    await Native.safePlayWithFallback(ins.media, TIMING.MUTED_RESTORE_DEFAULT, ins, token);
    return !ins.media.paused;
}

export const STRATEGY_DEFINITIONS = {
    adapter: {
        fn: (ins, _reason, token) => playThroughAdapter(ins, token),
        opts: { priority: 100 }
    },
    drm: {
        fn: async (ins, _reason, token) => {
            try {
                await Native.playWithCancellation(ins.media, token);
                if (!ins.media.paused) return true;
                await Utils.sleep(TIMING.DRM_RETRY_DELAY, token);
                token?.throwIfCancel();
                await Native.playWithCancellation(ins.media, token);
                return !ins.media.paused;
            } catch (_) { return false; }
        },
        opts: { priority: 90, condition: (ins, reason) => reason === RecoveryReason.DRM }
    },
    seek: {
        fn: async (ins, _reason, token) => {
            const m = ins.media;
            if (m.seekable.length > 0) {
                const end = m.seekable.end(m.seekable.length - 1);
                m.currentTime = Math.min(m.currentTime + TIMING.SEEK_NUDGE, end);
            }
            await Native.playWithCancellation(m, token);
            return !m.paused;
        },
        opts: { priority: 80 }
    },
    muted: {
        fn: async (ins, _reason, token) => {
            if (!getConfig().recovery.mutedFallback || ins.media.muted) return false;
            const old = ins.media.muted;
            try {
                ins.media.muted = true;
                await Native.playWithCancellation(ins.media, token);
                if (!ins.media.paused) {
                    Native.deferMuteRestore(ins, old, getConfig().timing.muteRestore);
                    return true;
                }
            } catch (e) { Logger.trace('muted-strategy', e); }
            finally { if (token?.cancelled || ins.media.paused) { try { ins.media.muted = old; } catch (_) {} } }
            return false;
        },
        opts: { priority: 70 }
    },
    native: {
        fn: async (ins, _reason, token) => {
            await Native.playWithCancellation(ins.media, token);
            return !ins.media.paused;
        },
        opts: { priority: 60 }
    },
    'soft-resume': {
        fn: async (ins, _reason, token) => tryPlay(ins, token),
        opts: { priority: 50 }
    },
    'buffer-recover': {
        fn: async (ins, _reason, token) => {
            try {
                const m = ins.media;
                if (m.seekable.length > 0) {
                    const end = m.seekable.end(m.seekable.length - 1);
                    m.currentTime = Math.min(m.currentTime + TIMING.SEEK_NUDGE, end);
                }
            } catch (e) { Logger.trace('buffer-recover-seek', e); }
            return tryPlay(ins, token);
        },
        opts: { priority: 55 }
    },
    'stream-rebuild': {
        fn: async (ins, _reason, token) => {
            StreamEngine.register(ins);
            StreamEngine.detect(ins);
            return tryPlay(ins, token);
        },
        opts: { priority: 45 }
    },
    'player-delegate': {
        fn: (ins, _reason, token) => playThroughAdapter(ins, token, TIMING.PLAYER_DELEGATE_WAIT),
        opts: { priority: 40 }
    },
    'hard-reload': {
        fn: async (ins, _reason, token) => {
            const media = ins.media;
            const src = media.currentSrc || media.src;
            if (!src) return false;
            token?.throwIfCancel();
            ins._reloading = true;
            try {
                media.removeAttribute('src');
                await Utils.sleep(TIMING.HARD_RELOAD_CLEAR_WAIT, token);
                // The player may have switched tracks while we were waiting.
                if (media.getAttribute('src') || media.srcObject) return false;
                media.src = src;
                token?.throwIfCancel();
            } finally { ins._reloading = false; }
            Native.safeLoad(media);
            await Utils.sleep(TIMING.HARD_RELOAD_LOAD_WAIT, token);
            token?.throwIfCancel();
            return tryPlay(ins, token);
        },
        opts: {
            priority: 30,
            condition: (ins) => !StreamEngine.isMSE(ins.media)
        }
    }
};

export const RecoveryPlanner = {
    plan(ins, reason) {
        const cfg = getConfig();
        let base = cfg.recovery.delay;
        if (reason === RecoveryReason.BUFFER_LOW || reason === RecoveryReason.BUFFER) base = 800;
        if (reason === RecoveryReason.NETWORK || reason === RecoveryReason.ERROR) base = 1200;
        if (reason === RecoveryReason.DRM) base = 2000;
        if (reason === RecoveryReason.MSE_ERROR) base = 1000;
        if (reason === RecoveryReason.STALL) base = 600;
        const conf = LearningEngine.confidence(location.hostname, reason);
        if (conf < THRESHOLDS.VERY_LOW_CONFIDENCE) base *= 2;
        return { reason, delay: base, muteFallback: !ins.media.muted };
    }
};

export const RetryStrategy = {
    async execute(task, policy = {}, token = null) {
        const maxRetry = policy.retry || getConfig().recovery.retry;
        let lastError;
        for (let i = 0; i < maxRetry; i++) {
            if (token?.cancelled) throw new APSError('cancelled', { code: 'E_CANCELLED' });
            try { return await task(i); }
            catch (e) {
                lastError = e;
                if (token?.cancelled) throw new APSError('cancelled', { code: 'E_CANCELLED' });
                if (i < maxRetry - 1) {
                    const delay = Math.min(TIMING.RETRY_MAX_DELAY, TIMING.RETRY_BASE_MS * Math.pow(2, i));
                    await Utils.sleep(delay, token);
                }
            }
        }
        throw lastError;
    }
};
