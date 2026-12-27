import { LIMITS, getConfig } from './config.js';
import { APS, Clock, MEDIA_STATE, REASONS, RingHistory, SafeRegex, TIMING } from './core.js';
import { RecoveryDispatcher, RecoveryThrottle } from './dispatch.js';
import { EventBus, MEDIA_EVENTS, MediaStore } from './events.js';
import { Logger, Native, Utils } from './runtime.js';
import { StateMachine, UserIntent } from './state.js';
import { HLSShield, StreamEngine } from './streams.js';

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
        created: Clock.wall(), lastTime: media.currentTime || 0,
        lastProgress: Clock.wall(), lastPlay: 0, lastPause: 0,
        lastInteraction: 0, score: 0,
        historyRing: new RingHistory(getConfig().limits.historyLength),
        recovering: false, restoreMute: undefined,
        _recoveryReason: null, _hlsTimer: null, _hlsActive: false,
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
    _passesFilter(media) {
        const cfg = getConfig();
        const { blacklist, whitelist, maxManaged } = cfg.filters;
        if (MediaStore.size >= maxManaged) return false;
        const src = media.currentSrc || media.src || '';
        const matches = pattern => SafeRegex.test(pattern, src) ||
            Utils.safeSilent(() => media.matches(pattern)).value;
        return (!whitelist.length || whitelist.some(matches)) && !blacklist.some(matches);
    },

    add(media) {
        if (APS.destroyed || !Utils.isMedia(media) || !isAttached(media) || MediaStore.get(media)) return;
        if (!this._passesFilter(media)) return;
        const instance = createMediaInstance(media);
        const id = MediaStore.add(media, instance);
        if (id === null) return;
        StateMachine.transition(instance, MEDIA_STATE.IDLE, REASONS.REGISTER);
        this._bind(media, instance);
        if (!media.paused && !media.ended) this._onMediaEvent({ type: 'play' }, media, instance);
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
        if (UserIntent.lastMedia === media) UserIntent.lastMedia = null;
        StateMachine.cleanupInstance(ins);
        RecoveryThrottle.reset(media);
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
        const handler = (e) => this._onMediaEvent(e, media, instance);
        const events = ['play', 'playing', 'pause', 'waiting', 'stalled',
                        'ended', 'timeupdate', 'volumechange', 'emptied',
                        'error', 'pointerdown'];
        for (const evt of events) {
            media.addEventListener(evt, handler, opts);
        }
    },

    _onMediaEvent(e, media, instance) {
        if (instance.state === MEDIA_STATE.DESTROYED) return;

        switch (e.type) {
            case 'play':
                instance.lastPlay = Clock.wall();
                instance.userPaused = false;
                instance.lastProgress = Clock.wall();
                instance.metrics.playCount++;
                EventBus.emit(MEDIA_EVENTS.PLAY_STARTED, { media, instance });
                break;

            case 'playing':
                instance.lastProgress = Clock.wall();
                EventBus.emit(MEDIA_EVENTS.PLAYING, { media, instance });
                break;

            case 'pause':
                instance.lastPause = Clock.wall();
                instance.metrics.pauseCount++;
                EventBus.emit(MEDIA_EVENTS.PAUSED, { media, instance });
                break;

            case 'waiting':
                EventBus.emit(MEDIA_EVENTS.BUFFERING, { media, instance });
                break;

            case 'stalled':
                EventBus.emit(MEDIA_EVENTS.STALLED, { media, instance });
                break;

            case 'ended':
                EventBus.emit(MEDIA_EVENTS.ENDED, { media, instance });
                break;

            case 'timeupdate':
                if (Math.abs(media.currentTime - instance.lastTime) > TIMING.TIMEUPDATE_EPSILON) {
                    instance.lastTime = media.currentTime;
                    instance.lastProgress = Clock.wall();
                    EventBus.emit(MEDIA_EVENTS.PROGRESS, { media, instance });
                }
                break;

            case 'volumechange':
                EventBus.emit(MEDIA_EVENTS.VOLUME_CHANGED, { media, instance });
                break;

            case 'emptied': {
                if (instance._reloading) return;
                const isMSE = StreamEngine.isMSE(media);
                const grace = isMSE
                    ? getConfig().timing.emptiedGrace * LIMITS.MSE_EMPTIED_GRACE_MULT
                    : getConfig().timing.emptiedGrace;

                if (instance._emptiedTimer) clearTimeout(instance._emptiedTimer);
                instance._emptiedTimer = setTimeout(() => {
                    instance._emptiedTimer = null;
                    if (instance.ac.signal.aborted) return;
                    if (instance.state === MEDIA_STATE.DESTROYED) return;
                    if (isMSE && (!media.paused || media.readyState >= 2)) return;
                    if (!instance._reloading && !media.error && !media.src && !media.currentSrc && !media.srcObject) {
                        MediaRegistry.remove(media);
                    }
                }, grace);
                break;
            }

            case 'error':
                instance.metrics.errorCount++;
                EventBus.emit(MEDIA_EVENTS.ERROR_OCCURRED, { media, instance });
                break;

            case 'pointerdown':
                UserIntent.mark(media);
                instance.lastInteraction = Clock.wall();
                EventBus.emit(MEDIA_EVENTS.INTERACTION, { media, instance });
                break;
        }
    }
};
