import { LIMITS, getConfig } from './config.js';
import { Clock, MEDIA_STATE, REASONS, RingHistory, THRESHOLDS, TIMING } from './core.js';
import { RecoveryReason, enqueueRecovery } from './dispatch.js';
import { Logger } from './runtime.js';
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
    forget(media) {
        this._streams.delete(media);
        BufferPredictor.clear(media);
    },
    get(media) { return this._streams.get(media) || null; },
    detect(ins) {
        const media = ins.media;
        const stream = this._streams.get(media);
        if (!stream) return;
        try {
            const src = media.currentSrc || media.src || '';
            stream.hls = getConfig().stream.hls && /\.m3u8(?:[?#]|$)/i.test(src);
            stream.mse = getConfig().stream.mse && this.isMSE(media);
            stream.type = stream.hls ? 'hls' : stream.mse ? 'mse' : 'native';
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
        if (ins.state === MEDIA_STATE.DRM && !EMEGuard.canRecover(ins)) {
            stream.state = StreamState.DRM_WAIT;
            return { ok: false, buffer };
        }
        stream.bufferAhead = buffer;
        if (buffer < THRESHOLDS.MIN_BUFFER_AHEAD && !ins.media.paused) {
            stream.state = StreamState.LOW_BUFFER;
            return { ok: false, buffer };
        }
        stream.state = StreamState.NORMAL;
        return { ok: true, buffer };
    },
    isMSE(media) {
        return typeof media.srcObject?.addSourceBuffer === 'function' ||
            (media.currentSrc || media.src || '').startsWith('blob:');
    }
};

export const BufferPredictor = {
    _history: new WeakMap(),
    clear(media) { this._history.delete(media); },
    sample(ins, buffer = StreamEngine.bufferAhead(ins.media)) {
        let ring = this._history.get(ins.media);
        if (!ring) {
            ring = new RingHistory(LIMITS.BUFFER_PREDICTOR_SAMPLES);
            this._history.set(ins.media, ring);
        }
        ring.push({ buffer, time: Clock.mono() });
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
        return this.low(ins, buffer);
    },
    low(ins, buffer) {
        return buffer < LIMITS.BUFFER_PREDICTOR_LOW && this.velocity(ins) < 0;
    }
};

export const HLSShield = {
    isMSE(media) { return StreamEngine.isMSE(media); },

    attach(instance) {
        const cfg = getConfig();
        instance._hlsActive = cfg.hls.enabled && cfg.stream.hls && cfg.stream.mse && this.isMSE(instance.media);
        if (instance._hlsActive) this.resetProgress(instance);
    },
    detach(instance) { instance._hlsActive = false; },
    resetProgress(instance) {
        instance._hlsNoProgress = 0;
        instance._hlsLastTime = instance.media.currentTime;
    },
    buffer(media) { return StreamEngine.bufferAhead(media); },

    check(instance) {
        const cfg = getConfig();
        const media = instance.media;
        if (media.paused || media.ended || !media.isConnected) { this.detach(instance); return; }
        if (instance.userPaused || !instance._hlsActive || instance.recovering || media.seeking) return;
        if (instance._hlsNoProgress >= LIMITS.HLS_MAX_SCHEDULE_COUNT) {
            this.detach(instance);
            return;
        }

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
            if (typeof MediaSource !== 'undefined' && media.srcObject instanceof MediaSource &&
                media.srcObject.readyState === 'ended') {
                media.currentTime += cfg.hls.nudge;
            }
        } catch (e) { Logger.trace('HLS nudge', e); }
    }
};

export const EMEGuard = {
    bind(instance) {
        const enabled = () => getConfig().eme.enabled && getConfig().stream.eme;
        const media = instance.media;
        const opts = { capture: true, signal: instance.ac.signal };
        media.addEventListener('encrypted', () => {
            if (!enabled() || instance.state === MEDIA_STATE.DESTROYED) return;
            const stream = StreamEngine.get(media);
            if (stream) { stream.state = StreamState.DRM_WAIT; stream.eme = true; }
            StateMachine.transition(instance, MEDIA_STATE.DRM, REASONS.ENCRYPTED);
        }, opts);
        media.addEventListener('waitingforkey', () => {
            if (!enabled() || instance.state === MEDIA_STATE.DESTROYED) return;
            StateMachine.transition(instance, MEDIA_STATE.DRM, REASONS.WAITING_KEY);
        }, opts);
        media.addEventListener('keyadded', () => {
            if (!enabled() || instance.state === MEDIA_STATE.DESTROYED) return;
            if (media.paused && !instance.userPaused)
                enqueueRecovery(instance, RecoveryReason.DRM);
        }, opts);
    },

    canRecover(instance) {
        if (!getConfig().eme.enabled || !getConfig().stream.eme || instance.state !== MEDIA_STATE.DRM) return true;
        return instance.media.readyState >= THRESHOLDS.READY_STATE_MIN;
    }
};
