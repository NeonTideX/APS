import { LIMITS, getConfig } from './config.js';
import { APS, APS_EVENTS, CONST, Clock, MEDIA_STATE, THRESHOLDS, TIMING } from './core.js';
import { RecoveryDispatcher, RecoveryReason, enqueueRecovery, recoverActive } from './dispatch.js';
import { MediaStore } from './events.js';
import { Logger, RuntimeState, Utils } from './runtime.js';
import { PageScope } from './scope.js';

export const VisibilityShield = {
    _hiddenSince: 0,

    init() {
        const { shield } = getConfig();
        if (!shield.visibility) return;
        const intercept = event => {
            if (getConfig().shield.stopPropagation === 'aggressive') event.stopImmediatePropagation();
        };
        PageScope.listen(document, 'visibilitychange', event => {
            if (Utils.visible()) {
                if (this._hiddenSince && Clock.wall() - this._hiddenSince > TIMING.LONG_HIDDEN_THRESHOLD)
                    BackgroundShield.onLongHiddenReturn();
                this._hiddenSince = 0;
                MediaStore.emitPageEvent(APS_EVENTS.PAGE_VISIBLE, {});
                PageScope.defer('visibility', recoverActive, TIMING.VISIBILITY_RECOVER_DELAY);
            } else {
                this._hiddenSince = Clock.wall();
                intercept(event);
                MediaStore.emitPageEvent(APS_EVENTS.PAGE_HIDDEN, {});
            }
        });
        for (const type of ['freeze', 'pagehide']) PageScope.listen(document, type, intercept);
        if (!shield.focus) return;
        PageScope.listen(window, 'focus', () => {
            Utils.invalidateVisibility();
            RuntimeState.visible = Utils.visible();
            MediaStore.emitPageEvent(APS_EVENTS.PAGE_FOCUS, {});
        });
        PageScope.listen(window, 'blur', event => {
            Utils.invalidateVisibility();
            RuntimeState.visible = Utils.visible();
            if (!RuntimeState.visible) intercept(event);
            MediaStore.emitPageEvent(APS_EVENTS.PAGE_BLUR, {});
        });
    }
};

export const BackgroundShield = {
    worker: null, audioCtx: null, osc: null, lockResolve: null, active: false,
    _workerUrl: null,
    _lockInterval: null,
    _lockSafetyTimer: null,
    _resumeHandler: null,
    _resumeEvents: ['click', 'touchstart', 'pointerdown'],
    _audioTimeout: null,
    _audioTimedOut: false,
    _lastWorkerFlush: 0,
    _fallbackTimer: null,
    _lockResolved: false,

    start() {
        const cfg = getConfig();
        if (!cfg.background.enabled || this.active) return;
        this.active = true;
        if (cfg.background.worker) this._startWorker();
        if (cfg.background.silentAudio) this._startSilentAudio();
        if (cfg.background.navigatorLock) this._acquireLock();
        Logger.log('Background shield active');
    },

    stop() {
        this.active = false;
        if (this.worker) {
            this.worker.onmessage = null;
            this.worker.terminate();
            this.worker = null;
            if (this._workerUrl) { URL.revokeObjectURL(this._workerUrl); this._workerUrl = null; }
        }
        if (this._fallbackTimer) { clearInterval(this._fallbackTimer); this._fallbackTimer = null; }
        if (this.osc) { Utils.safe(() => this.osc.stop(), 'osc-stop'); this.osc = null; }
        if (this.audioCtx) { Utils.safe(() => this.audioCtx.close(), 'ctx-close'); this.audioCtx = null; }
        this._removeResumeListeners();
        if (this._lockInterval) { clearInterval(this._lockInterval); this._lockInterval = null; }
        if (this.lockResolve && !this._lockResolved) {
            this._lockResolved = true;
            this.lockResolve();
            this.lockResolve = null;
        }
        if (this._lockSafetyTimer) { clearTimeout(this._lockSafetyTimer); this._lockSafetyTimer = null; }
        if (this._audioTimeout) { clearTimeout(this._audioTimeout); this._audioTimeout = null; }
    },

    onLongHiddenReturn() {
        if (!this.active) return;
        if (this._audioTimedOut) {
            Logger.log('BackgroundShield: rebuilding AudioContext after timeout');
            this._audioTimedOut = false;
            this.audioCtx = null;
            this.osc = null;
            this._startSilentAudio();
        } else if (this.audioCtx && this.audioCtx.state === 'closed') {
            this.audioCtx = null;
            this.osc = null;
            this._startSilentAudio();
        }
    },

    _removeResumeListeners() {
        if (this._resumeHandler) {
            for (const t of this._resumeEvents)
                document.removeEventListener(t, this._resumeHandler, true);
            this._resumeHandler = null;
        }
    },

    _workerTick() {
        if (!this.active || APS.destroyed) return;
        const now = Clock.wall();
        if (now - this._lastWorkerFlush < TIMING.WORKER_FLUSH_THROTTLE) return;
        this._lastWorkerFlush = now;
        for (const ins of MediaStore.list()) {
            if (ins.state === MEDIA_STATE.DESTROYED) continue;
            if ((ins.state === MEDIA_STATE.PAUSED_AUTO || (ins.media.ended && getConfig().recovery.recoverEnded)) &&
                ins.media.paused && !ins.userPaused &&
                ins.media.readyState >= THRESHOLDS.READY_STATE_MIN &&
                !RecoveryDispatcher.isInflight(ins.media)) {
                enqueueRecovery(ins, RecoveryReason.BACKGROUND);
            }
        }
        RecoveryDispatcher.flush();
    },

    _startWorker() {
        const cfg = getConfig();
        Utils.safe(() => {
            const ping = Math.max(THRESHOLDS.WORKER_PING_MIN,
                Math.min(THRESHOLDS.WORKER_PING_MAX, cfg.background.workerPing | 0));
            const code = 'let timer=null;self.onmessage=e=>{if(e.data==="start")timer=setInterval(()=>postMessage("tick"),' +
                ping + ');if(e.data==="stop")clearInterval(timer);};';
            const blob = new Blob([code], { type: 'application/javascript' });
            const url = URL.createObjectURL(blob);
            this._workerUrl = url;
            try {
                this.worker = new Worker(url);
            } catch (e) {
                Logger.warn('Worker blocked (CSP?), falling back to setInterval');
                URL.revokeObjectURL(url);
                this._workerUrl = null;
                this._fallbackTimer = setInterval(() => this._workerTick(), ping);
                return;
            }
            this.worker.onmessage = () => this._workerTick();
            this.worker.postMessage('start');
        }, 'bg-worker');
    },

    _startSilentAudio() {
        Utils.safe(() => {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) { Logger.trace('AudioContext API unavailable'); return; }
            let ctx;
            try { ctx = new AC(); }
            catch (e) { Logger.trace('AudioContext creation failed', e); return; }
            this.audioCtx = ctx;
            if (ctx.state !== 'suspended') { this._initAudioOsc(ctx); return; }
            const resume = () => {
                ctx.resume().then(() => this._initAudioOsc(ctx)).catch(() => {});
                this._removeResumeListeners();
                if (this._audioTimeout) { clearTimeout(this._audioTimeout); this._audioTimeout = null; }
            };
            this._resumeHandler = resume;
            for (const t of this._resumeEvents)
                document.addEventListener(t, resume, { once: true, capture: true });
            this._audioTimeout = setTimeout(() => {
                this._removeResumeListeners();
                this._audioTimeout = null;
                Utils.safe(() => ctx.close(), 'audio-timeout-close');
                this.audioCtx = null;
                this._audioTimedOut = true;
                Logger.log('Silent audio: timeout, AudioContext closed');
            }, TIMING.AUDIO_RESUME_TIMEOUT);
        }, 'bg-audio');
    },

    _initAudioOsc(ctx) {
        if (!this.active) return;
        this.osc = ctx.createOscillator();
        const gain = ctx.createGain();
        gain.gain.value = LIMITS.SILENT_AUDIO_GAIN;
        this.osc.connect(gain);
        gain.connect(ctx.destination);
        this.osc.start();
    },

    _acquireLock() {
        this._lockResolved = false;
        Utils.safeAsync(async () => {
            if (!navigator.locks) return;
            const hasRecoverable = () => MediaStore.list().some(i =>
                i.state !== MEDIA_STATE.DESTROYED && !i.media.ended && !i.media.error);
            await navigator.locks.request(Utils.randomId() + '_keepalive', { mode: 'shared' }, () =>
                new Promise(resolve => {
                    if (!this.active) { resolve(); return; }
                    this.lockResolve = resolve;
                    const safeResolve = () => {
                        if (this._lockResolved) return;
                        this._lockResolved = true;
                        resolve();
                        this.lockResolve = null;
                    };
                    const check = () => {
                        if (!this.active || !hasRecoverable()) {
                            clearInterval(this._lockInterval);
                            this._lockInterval = null;
                            if (this._lockSafetyTimer) {
                                clearTimeout(this._lockSafetyTimer);
                                this._lockSafetyTimer = null;
                            }
                            safeResolve();
                        }
                    };
                    this._lockInterval = setInterval(check, CONST.LOCK_CHECK_INTERVAL);
                    this._lockSafetyTimer = setTimeout(() => {
                        clearInterval(this._lockInterval);
                        this._lockInterval = null;
                        safeResolve();
                    }, TIMING.LOCK_MAX_HOLD);
                }));
        }, 'bg-lock');
    }
};

export const WakeLockManager = {
    lock: null,
    _pending: false,
    _wanted: false,

    async request() {
        if (APS.destroyed || !getConfig().background.lock || !navigator.wakeLock || !Utils.visible()) return;
        this._wanted = true;
        if (this._pending || this.lock) return;
        this._pending = true;
        try {
            const lock = await navigator.wakeLock.request('screen');
            if (!this._wanted || APS.destroyed || !Utils.visible()) {
                await lock.release();
                return;
            }
            this.lock = lock;
            lock.addEventListener('release', () => {
                if (lock !== this.lock) return;
                this.lock = null;
                if (this._wanted) this.monitor();
            }, { once: true });
        } catch (error) { Logger.trace('wake lock', error); }
        finally { this._pending = false; }
    },

    release() {
        this._wanted = false;
        const lock = this.lock;
        this.lock = null;
        if (lock) Utils.safeAsync(() => lock.release(), 'wake-release');
    },

    initVisibilityListener() {
        PageScope.listen(document, 'visibilitychange', () => {
            if (Utils.visible()) this.monitor();
            else this.release();
        });
    },

    stop() { this.release(); },

    monitor() {
        PageScope.defer('wake-lock', () => {
            const playing = MediaStore.list().some(({ media }) => !media.paused && !media.ended && !media.error);
            if (playing && Utils.visible() && getConfig().background.lock) this.request();
            else this.release();
        }, TIMING.WAKELOCK_DEBOUNCE);
    }
};
