import { LIMITS, getConfig } from './config.js';
import { APS_EVENTS, Clock, MEDIA_STATE, REASONS, RingHistory, THRESHOLDS, TIMING } from './core.js';
import { RecoveryReason, enqueueRecovery } from './dispatch.js';
import { EventBus } from './events.js';
import { Logger, Utils } from './runtime.js';
import { patchProperty } from './scope.js';
import { StateMachine } from './state.js';

export const StreamState = Object.freeze({
    UNKNOWN: 'unknown', NORMAL: 'normal', LOW_BUFFER: 'low_buffer',
    MSE_ERROR: 'mse_error', DRM_WAIT: 'drm_wait', NETWORK_ERROR: 'network_error'
});

export const StreamEngine = {
    _streams: new WeakMap(),
    register(ins) {
        if (this._streams.has(ins.media)) return this._streams.get(ins.media);
        const stream = {
            type: 'native', state: StreamState.UNKNOWN,
            bufferAhead: 0, mse: false, hls: false, eme: false
        };
        this._streams.set(ins.media, stream);
        this.detect(ins);
        return stream;
    },
    get(media) { return this._streams.get(media) || null; },
    detect(ins) {
        const media = ins.media;
        const stream = this._streams.get(media);
        if (!stream) return;
        try {
            const src = media.currentSrc || media.src || '';
            if (src.includes('.m3u8')) stream.hls = true;
            if (src.startsWith('blob:')) stream.mse = true;
            if (typeof MediaSource !== 'undefined' && media.srcObject instanceof MediaSource)
                stream.mse = true;
        } catch (e) { Logger.trace('StreamEngine.detect', e); }
    },
    bufferAhead(media) {
        try {
            const b = media.buffered;
            for (let i = 0; i < b.length; i++) {
                if (media.currentTime >= b.start(i) && media.currentTime <= b.end(i))
                    return b.end(i) - media.currentTime;
            }
        } catch (e) { Logger.trace('bufferAhead', e); }
        return 0;
    },

    analyze(ins) {
        let stream = this._streams.get(ins.media);
        if (!stream) stream = this.register(ins);
        const buffer = this.bufferAhead(ins.media);
        stream.bufferAhead = buffer;
        if (buffer < THRESHOLDS.MIN_BUFFER_AHEAD && !ins.media.paused) {
            stream.state = StreamState.LOW_BUFFER;
            return { ok: false, buffer };
        }
        stream.state = StreamState.NORMAL;
        return { ok: true, buffer };
    },
    isMSE(media) {
        try { if (media.srcObject instanceof MediaSource) return true; } catch (_) {}
        try { if (media.srcObject && typeof media.srcObject.addSourceBuffer === 'function') return true; } catch (_) {}
        try { return (media.currentSrc || '').startsWith('blob:'); } catch (_) {}
        return false;
    }
};

export const BufferPredictor = {
    _history: new WeakMap(),
    sample(ins, buffer = StreamEngine.bufferAhead(ins.media)) {
        let ring = this._history.get(ins.media);
        if (!ring) {
            ring = new RingHistory(LIMITS.BUFFER_PREDICTOR_SAMPLES);
            this._history.set(ins.media, ring);
        }
        ring.push({ buffer, time: Clock.wall() });
    },
    velocity(ins) {
        const ring = this._history.get(ins.media);
        if (!ring || ring.length < 2) return 0;
        const first = ring.first(), last = ring.last();
        const dt = (last.time - first.time) / TIMING.BUFFER_VELOCITY_WINDOW;
        if (dt === 0) return 0;
        return (last.buffer - first.buffer) / dt;
    },

    predict(ins, bufferOverride) {
        const buffer = bufferOverride ?? StreamEngine.bufferAhead(ins.media);
        this.sample(ins, buffer);
        const speed = this.velocity(ins);
        return speed < 0 && buffer < LIMITS.BUFFER_PREDICTOR_LOW;
    }
};

export const HLSShield = {
    isMSE(media) { return StreamEngine.isMSE(media); },

    attach(instance) {
        const cfg = getConfig();
        const media = instance.media;
        if (!cfg.hls.enabled || !this.isMSE(media) || instance._hlsActive) return;
        instance._hlsActive = true;
        instance._hlsNoProgress = 0;
        instance._hlsLastTime = media.currentTime;
        this._schedule(instance);
    },
    detach(instance) {
        instance._hlsActive = false;
        if (instance._hlsTimer) { clearTimeout(instance._hlsTimer); instance._hlsTimer = null; }
    },
    resetProgress(instance) {
        instance._hlsNoProgress = 0;
        instance._hlsLastTime = instance.media.currentTime;
    },

    buffer(media) { return StreamEngine.bufferAhead(media); },

    _schedule(instance) {
        const cfg = getConfig();
        const media = instance.media;
        const run = () => {
            if (!instance._hlsActive || instance.state === MEDIA_STATE.DESTROYED) return;
            if (instance._hlsNoProgress >= LIMITS.HLS_MAX_SCHEDULE_COUNT) {
                Logger.warn('HLS shield: no-progress limit reached, detaching');
                this.detach(instance);
                return;
            }
            if (!media.isConnected || media.ended) { this.detach(instance); return; }
            try {
                this.check(instance);
            } catch (e) {
                Logger.trace('HLS shield check error', e);
            }
            if (!instance._hlsActive) return;
            const cfg = getConfig();
            let delay = cfg.hls.checkInterval;
            if (!Utils.visible() && cfg.perf.adaptive)
                delay *= cfg.perf.backgroundMultiplier;
            instance._hlsTimer = setTimeout(run, delay);
        };
        instance._hlsTimer = setTimeout(run, cfg.hls.checkInterval);
    },

    check(instance) {
        const cfg = getConfig();
        const media = instance.media;
        if (media.paused || media.ended || !media.isConnected) { this.detach(instance); return; }
        if (instance.userPaused) return;

        const prevTime = instance._hlsLastTime ?? 0;
        const advanced = media.currentTime > prevTime + TIMING.TIMEUPDATE_EPSILON;
        instance._hlsLastTime = media.currentTime;

        if (!media.paused && advanced) {
            instance._hlsNoProgress = 0;
        } else {
            instance._hlsNoProgress++;
        }

        if (this.buffer(media) < cfg.hls.bufferThreshold &&
            media.readyState < THRESHOLDS.READY_STATE_HAVE_FUTURE) {
            enqueueRecovery(instance, RecoveryReason.BUFFER);
        }
        try {
            if (media.srcObject instanceof MediaSource &&
                media.srcObject.readyState === 'ended') {
                media.currentTime += cfg.hls.nudge;
            }
        } catch (e) { Logger.trace('HLS nudge', e); }
    }
};

export const EMEGuard = {
    _restore: null,

    bind(instance) {
        const cfg = getConfig();
        const media = instance.media;
        if (!cfg.eme.enabled) return;
        const opts = { capture: true, signal: instance.ac.signal };
        media.addEventListener('encrypted', () => {
            if (instance.state === MEDIA_STATE.DESTROYED) return;
            const stream = StreamEngine.get(media);
            if (stream) { stream.state = StreamState.DRM_WAIT; stream.eme = true; }
            StateMachine.transition(instance, MEDIA_STATE.DRM, REASONS.ENCRYPTED);
        }, opts);
        media.addEventListener('waitingforkey', () => {
            if (instance.state === MEDIA_STATE.DESTROYED) return;
            StateMachine.transition(instance, MEDIA_STATE.DRM, REASONS.WAITING_KEY);
        }, opts);
        media.addEventListener('keyadded', () => {
            if (instance.state === MEDIA_STATE.DESTROYED) return;
            if (media.paused && !instance.userPaused)
                enqueueRecovery(instance, RecoveryReason.DRM);
        }, opts);
        this._patchMediaKeySession();
    },

    _patchMediaKeySession() {
        if (this._restore || typeof MediaKeySession === 'undefined') return;
        const update = MediaKeySession.prototype.update;
        try {
            this._restore = patchProperty(MediaKeySession.prototype, 'update', {
                writable: true,
                async value(...args) {
                    const result = await update.apply(this, args);
                    EventBus.emit(APS_EVENTS.DRM_UPDATE, this);
                    return result;
                }
            });
        } catch (error) { Logger.trace('EME patch', error); }
    },

    unpatch() {
        this._restore?.();
        this._restore = null;
    },

    canRecover(instance) {
        if (instance.state !== MEDIA_STATE.DRM) return true;
        return instance.media.readyState >= THRESHOLDS.READY_STATE_MIN;
    }
};

export const MSEMonitor = {
    _restore: null,

    install() {
        if (this._restore || !getConfig().stream.mse || typeof MediaSource === 'undefined') return;
        const addSourceBuffer = MediaSource.prototype.addSourceBuffer;
        this._restore = patchProperty(MediaSource.prototype, 'addSourceBuffer', {
            writable: true,
            value(...args) {
                const buffer = addSourceBuffer.apply(this, args);
                EventBus.emit(APS_EVENTS.MSE_BUFFER_CREATED, { mediaSource: this, buffer });
                return buffer;
            }
        });
    },

    uninstall() {
        this._restore?.();
        this._restore = null;
    }
};
