import { LIMITS, getConfig } from './config.js';
import { APS, Clock, MEDIA_STATE, REASONS, RingHistory, SafeRegex, TIMING } from './core.js';
import { RecoveryDispatcher, RecoveryThrottle } from './dispatch.js';
import { MediaStore } from './events.js';
import { Logger, Native, Utils } from './runtime.js';
import { StateMachine, UserIntent } from './state.js';
import { IntentEngine, ScoringPipeline } from './scoring.js';
import { BufferPredictor, HLSShield, StreamEngine } from './streams.js';

// isConnected remains true inside a document that a frame has navigated away from.
export function isAttached(node) {
    if (!node.isConnected) return false;
    let doc = node.ownerDocument;
    try {
        while (doc && doc !== document) {
            const frame = doc.defaultView?.frameElement;
            if (!frame?.isConnected || frame.contentDocument !== doc) return false;
            doc = frame.ownerDocument;
        }
    } catch { return false; }
    return true;
}

export function createMediaInstance(media) {
    return {
        media, state: MEDIA_STATE.UNKNOWN, userPaused: false,
        source: media.srcObject || media.currentSrc || media.src || '',
        attempts: 0, played: false,
        created: Clock.wall(), lastTime: media.currentTime || 0,
        lastProgress: Clock.wall(), lastPlay: 0, lastPause: 0,
        lastInteraction: 0, score: 0,
        historyRing: new RingHistory(getConfig().limits.historyLength),
        recovering: false, restoreMute: undefined,
        _recoveryReason: null, _hlsActive: false,
        _hlsNoProgress: 0, _hlsLastTime: 0,
        _transitioning: false,
        _muteRestoreTimer: null,
        _emptiedTimer: null, _reloading: false,
        recoveryLevel: 0, escalateCount: 0,
        metrics: { playCount: 0, pauseCount: 0, errorCount: 0, recoverCount: 0, escalateCount: 0 },
        id: 0, ac: new AbortController()
    };
}

export const MediaRegistry = {
    matches(media) {
        const { blacklist, whitelist } = getConfig().filters;
        const src = media.currentSrc || media.src || '';
        const matches = pattern => SafeRegex.test(pattern, src) ||
            Utils.safeSilent(() => media.matches(pattern)).value;
        return (!whitelist.length || whitelist.some(matches)) && !blacklist.some(matches);
    },

    add(media) {
        if (APS.destroyed || !Utils.isMedia(media) || !isAttached(media) || MediaStore.get(media)) return;
        if (MediaStore.size >= getConfig().filters.maxManaged || !this.matches(media)) return;
        const instance = createMediaInstance(media);
        const id = MediaStore.add(media, instance);
        if (id === null) return;
        StateMachine.transition(instance, MEDIA_STATE.IDLE, REASONS.REGISTER);
        this._bind(media, instance);
        if (!media.paused && !media.ended) this._play(instance);
        Logger.log('media add', media.currentSrc);
    },

    remove(media) {
        const ins = MediaStore.get(media);
        if (!ins) return;
        ins.state = MEDIA_STATE.DESTROYED;
        RecoveryDispatcher.cancel(media);
        HLSShield.detach(ins);
        Native.restoreMute(ins);
        clearTimeout(ins._emptiedTimer);
        UserIntent.forget(media);
        StateMachine.cleanupInstance(ins);
        RecoveryThrottle.reset(media);
        StreamEngine.forget(media);
        ins.ac.abort();
        MediaStore.remove(media);
    },

    get(media) { return MediaStore.get(media); },
    list() { return MediaStore.list(); },
    cleanup() {
        for (const ins of MediaStore.list()) {
            if (ins.state === MEDIA_STATE.DESTROYED) continue;
            if (!isAttached(ins.media)) this.remove(ins.media);
        }
    },

    _bind(media, instance) {
        const opts = { capture: true, signal: instance.ac.signal };
        const handler = event => {
            if (instance.state === MEDIA_STATE.DESTROYED) return;
            const fn = this._handlers[event.type];
            if (fn) fn(instance);
        };
        for (const type of Object.keys(this._handlers)) media.addEventListener(type, handler, opts);
    },

    _play(ins) {
        if (ins.state === MEDIA_STATE.PLAYING && ins.played && !ins.userPaused) return;
        ins.lastPlay = ins.lastProgress = Clock.wall();
        ins._watchTime = ins.lastTime = ins.media.currentTime || 0;
        ins.userPaused = ins._allowPause = false;
        ins.played = true;
        ins.metrics.playCount++;
        clearTimeout(ins._emptiedTimer);
        if (!ins.recovering) {
            ins.attempts = ins.recoveryLevel = ins.escalateCount = 0;
            RecoveryThrottle.reset(ins.media);
        }
        StateMachine.transition(ins, MEDIA_STATE.PLAYING, REASONS.NATIVE_PLAY);
        IntentEngine.recordPlay(ins);
        ScoringPipeline.scheduleFullEval();
    },

    _pause(ins) {
        const { media } = ins;
        if (ins._reloading || media.ended || !media.paused) return;
        if (ins._allowPause) {
            ins._allowPause = false;
            StateMachine.transition(ins, MEDIA_STATE.IDLE, 'site-pause');
            IntentEngine.markDirty(ins);
            return;
        }
        ins.lastPause = Clock.wall();
        ins.metrics.pauseCount++;
        const deliberate = ins.userPaused || (UserIntent.lastMedia === media && UserIntent.recent());
        if (deliberate || UserIntent.isIntentionalPause(media)) {
            if (deliberate) UserIntent.recordPause(media);
            StateMachine.transition(ins, MEDIA_STATE.PAUSED_USER,
                deliberate ? REASONS.USER : REASONS.MULTI_PAUSE_GUARD);
        } else if (ins.played) {
            StateMachine.transition(ins, MEDIA_STATE.PAUSED_AUTO, REASONS.AUTO);
            if (ins.state === MEDIA_STATE.PAUSED_AUTO) RecoveryDispatcher.schedulePause(ins);
        }
        IntentEngine.markDirty(ins);
    },

    _source(ins, emptied = false) {
        const { media } = ins;
        if (ins._reloading) return;
        const source = media.srcObject || media.currentSrc || media.src || '';
        if (!emptied && source === ins.source) return;
        clearTimeout(ins._emptiedTimer);
        // Initial metadata resolution may follow play() on the same resource.
        const replacing = emptied || (ins.source && source !== ins.source);
        ins.source = source;
        if (replacing) {
            RecoveryDispatcher.cancel(media);
            RecoveryThrottle.reset(media);
            HLSShield.detach(ins);
            Native.restoreMute(ins);
            ins.attempts = ins.recoveryLevel = ins.escalateCount = 0;
            ins.userPaused = ins._allowPause = false;
            ins.created = ins.lastProgress = Clock.wall();
            ins.lastInteraction = 0;
            UserIntent.forget(media);
            ins.lastPause = ins.lastPlay = 0;
            ins._watchTime = ins.lastTime = media.currentTime || 0;
            ins.played = !media.paused && !media.ended;
            IntentEngine.resetMedia(ins);
            StateMachine.transition(ins, ins.played ? MEDIA_STATE.PLAYING : MEDIA_STATE.IDLE, 'source-changed');
            ScoringPipeline.scheduleFullEval();
        }
        StreamEngine.forget(media);
        StreamEngine.register(ins);
        if (ins.played) HLSShield.attach(ins);
        if (!emptied && !MediaRegistry.matches(media)) MediaRegistry.remove(media);
    },

    _handlers: {
        loadstart(ins) { MediaRegistry._source(ins); },
        loadedmetadata(ins) { MediaRegistry._source(ins); },
        play(ins) { MediaRegistry._play(ins); },
        playing(ins) {
            if (ins.media.paused || ins.userPaused) return;
            ins.lastProgress = Clock.wall();
            ins.played = true;
            StateMachine.transition(ins, MEDIA_STATE.PLAYING, REASONS.PLAYING);
            IntentEngine.markDirty(ins);
        },
        pause(ins) { MediaRegistry._pause(ins); },
        waiting(ins) {
            if (!ins.media.paused) StateMachine.transition(ins, MEDIA_STATE.BUFFERING, REASONS.BUFFERING);
        },
        stalled(ins) {
            if (!ins.media.paused) StateMachine.transition(ins, MEDIA_STATE.STALLED, REASONS.STALLED);
        },
        ended(ins) {
            StateMachine.transition(ins, MEDIA_STATE.ENDED, REASONS.ENDED);
            ScoringPipeline.scheduleFullEval();
        },
        timeupdate(ins) {
            const time = ins.media.currentTime;
            if (Math.abs(time - ins.lastTime) <= TIMING.TIMEUPDATE_EPSILON) return;
            ins.lastTime = time;
            ins.lastProgress = Clock.wall();
            IntentEngine.markDirty(ins);
        },
        seeked(ins) {
            ins.lastProgress = Clock.wall();
            BufferPredictor.clear(ins.media);
            IntentEngine.markDirty(ins);
        },
        volumechange(ins) {
            IntentEngine.markDirty(ins);
            ScoringPipeline.evaluateIncremental();
        },
        emptied(ins) {
            if (ins._reloading) return;
            const { media } = ins;
            const grace = getConfig().timing.emptiedGrace *
                (StreamEngine.get(media)?.mse ? LIMITS.MSE_EMPTIED_GRACE_MULT : 1);
            MediaRegistry._source(ins, true);
            if (ins.ac.signal.aborted) return;
            ins._emptiedTimer = setTimeout(() => {
                ins._emptiedTimer = null;
                if (!ins._reloading && !media.error && !media.src && !media.currentSrc && !media.srcObject)
                    MediaRegistry.remove(media);
            }, grace);
        },
        error(ins) {
            if (ins._reloading || !ins.media.error) return;
            ins.metrics.errorCount++;
            StateMachine.transition(ins, MEDIA_STATE.ERROR, REASONS.MEDIA_ERROR);
        },
        pointerdown(ins) {
            UserIntent.mark(ins.media);
            ins.lastInteraction = Clock.wall();
            IntentEngine.markDirty(ins);
        }
    }
};
