import type { Timer, Cleanup } from '../core/model.ts';
import { LIMITS, getConfig } from '../core/config.ts';
import { APS, APS_EVENTS, Clock, MEDIA_STATE, THRESHOLDS, TIMING } from '../core/primitives.ts';
import { RecoveryDispatcher, RecoveryReason, enqueueRecovery } from '../recovery/dispatch.ts';
import { EventBus, MediaStore } from '../core/events.ts';
import { Logger, RuntimeState, Utils } from '../core/runtime.ts';
import { PageScope } from '../core/scope.ts';

export const VisibilityShield = {
    _hiddenSince: 0,

    init() {
        const intercept = (event: Event) => {
            if (
                RuntimeState.playbackActive &&
                getConfig().shield.visibility &&
                getConfig().shield.stopPropagation === 'aggressive'
            )
                event.stopImmediatePropagation();
        };
        PageScope.listen(document, 'visibilitychange', (event) => {
            if (Utils.visible()) {
                if (this._hiddenSince && Clock.wall() - this._hiddenSince > TIMING.LONG_HIDDEN_THRESHOLD)
                    BackgroundShield.onLongHiddenReturn();
                this._hiddenSince = 0;
                EventBus.emit(APS_EVENTS.PAGE_VISIBLE, {});
            } else {
                this._hiddenSince = Clock.wall();
                intercept(event);
                EventBus.emit(APS_EVENTS.PAGE_HIDDEN, {});
            }
        });
        for (const type of ['freeze', 'pagehide']) PageScope.listen(document, type, intercept);

        PageScope.listen(window, 'focus', () => {
            Utils.invalidateVisibility();
            RuntimeState.visible = Utils.visible();
            EventBus.emit(APS_EVENTS.PAGE_FOCUS, {});
        });
        PageScope.listen(window, 'blur', (event) => {
            Utils.invalidateVisibility();
            RuntimeState.visible = Utils.visible();
            if (!RuntimeState.visible && getConfig().shield.focus) intercept(event);
            EventBus.emit(APS_EVENTS.PAGE_BLUR, {});
        });
    },
};

export const BackgroundShield = {
    worker: null as Worker | null,
    audioCtx: null as AudioContext | null,
    osc: null as OscillatorNode | null,
    lockResolve: null as Cleanup | null,
    active: false,
    _workerUrl: null as string | null,
    _session: null as AbortController | null,
    _lockSafetyTimer: null as Timer | null,
    _resumeHandler: null as Cleanup | null,
    _resumeEvents: ['click', 'touchstart', 'pointerdown'],
    _audioTimeout: null as Timer | null,
    _audioTimedOut: false,
    _lastWorkerFlush: 0,
    _fallbackTimer: null as Timer | null,

    start() {
        const cfg = getConfig();
        if (APS.destroyed || !cfg.background.enabled || this.active) return;
        this.active = true;
        this._session = new AbortController();
        this.syncWorker();
        if (cfg.background.silentAudio) this._startSilentAudio();
        if (cfg.background.navigatorLock) this._acquireLock();
        Logger.log('Background shield active');
    },

    stop() {
        this.active = false;
        this._session?.abort();
        this._session = null;
        this._stopWorker();
        this._audioTimedOut = false;
        if (this.osc) {
            Utils.safe(() => this.osc?.stop(), 'osc-stop');
            this.osc = null;
        }
        if (this.audioCtx) {
            Utils.safeAsync(() => this.audioCtx?.close(), 'ctx-close');
            this.audioCtx = null;
        }
        this._removeResumeListeners();
        this.lockResolve?.();
        this.lockResolve = null;
        if (this._lockSafetyTimer) {
            clearTimeout(this._lockSafetyTimer);
            this._lockSafetyTimer = null;
        }
        if (this._audioTimeout) {
            clearTimeout(this._audioTimeout);
            this._audioTimeout = null;
        }
    },

    onLongHiddenReturn() {
        if (!this.active) return;
        if (this._audioTimedOut || this.audioCtx?.state === 'closed') {
            this._audioTimedOut = false;
            this.audioCtx = this.osc = null;
            this._startSilentAudio();
        }
    },

    _removeResumeListeners() {
        if (this._resumeHandler) {
            for (const t of this._resumeEvents) document.removeEventListener(t, this._resumeHandler, true);
            this._resumeHandler = null;
        }
    },

    syncWorker() {
        const needed = this.active && !RuntimeState.visible && getConfig().background.worker;
        if (!needed) this._stopWorker();
        else if (!this.worker && !this._fallbackTimer) this._startWorker();
    },

    _workerTick() {
        if (!this.active || APS.destroyed || RuntimeState.visible) return;
        const now = Clock.wall();
        if (now - this._lastWorkerFlush < TIMING.WORKER_FLUSH_THROTTLE) return;
        this._lastWorkerFlush = now;
        for (const ins of MediaStore.list()) {
            if (ins.state === MEDIA_STATE.DESTROYED) continue;
            if (
                (ins.state === MEDIA_STATE.PAUSED_AUTO ||
                    (ins.media.ended && getConfig().recovery.recoverEnded)) &&
                ins.media.paused &&
                !ins.userPaused &&
                ins.media.readyState >= THRESHOLDS.READY_STATE_MIN &&
                !RecoveryDispatcher.isInflight(ins.media)
            ) {
                enqueueRecovery(ins, RecoveryReason.BACKGROUND);
            }
        }
        RecoveryDispatcher.flush();
    },

    _stopWorker() {
        if (this._fallbackTimer) {
            clearInterval(this._fallbackTimer);
            this._fallbackTimer = null;
        }
        if (this.worker) {
            this.worker.onmessage = this.worker.onerror = null;
            this.worker.terminate();
            this.worker = null;
        }
        if (this._workerUrl) URL.revokeObjectURL(this._workerUrl);
        this._workerUrl = null;
    },

    _startWorker() {
        const ping = Math.max(
            THRESHOLDS.WORKER_PING_MIN,
            Math.min(THRESHOLDS.WORKER_PING_MAX, getConfig().background.workerPing)
        );
        const { signal } = this._session!;
        const fallback = () => {
            if (signal.aborted || RuntimeState.visible || this._fallbackTimer) return;
            this._stopWorker();
            this._fallbackTimer = setInterval(() => this._workerTick(), ping);
        };
        try {
            const blob = new Blob(['setInterval(() => postMessage(0), ' + ping + ')'], {
                type: 'application/javascript',
            });
            this._workerUrl = URL.createObjectURL(blob);
            this.worker = new Worker(this._workerUrl);
            this.worker.onmessage = () => {
                if (!signal.aborted) this._workerTick();
            };
            this.worker.onerror = fallback;
        } catch {
            fallback();
        }
    },

    _startSilentAudio() {
        Utils.safe(() => {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) {
                Logger.trace('AudioContext API unavailable');
                return;
            }
            let ctx;
            try {
                ctx = new AC();
            } catch (e) {
                Logger.trace('AudioContext creation failed', e);
                return;
            }
            this.audioCtx = ctx;
            if (ctx.state !== 'suspended') {
                this._initAudioOsc(ctx);
                return;
            }
            const resume = () => {
                ctx.resume()
                    .then(() => this._initAudioOsc(ctx))
                    .catch(() => {});
                this._removeResumeListeners();
                if (this._audioTimeout) {
                    clearTimeout(this._audioTimeout);
                    this._audioTimeout = null;
                }
            };
            this._resumeHandler = resume;
            for (const t of this._resumeEvents)
                document.addEventListener(t, resume, { once: true, capture: true });
            this._audioTimeout = setTimeout(() => {
                this._removeResumeListeners();
                this._audioTimeout = null;
                Utils.safeAsync(() => ctx.close(), 'audio-timeout-close');
                this.audioCtx = null;
                this._audioTimedOut = true;
                Logger.log('Silent audio: timeout, AudioContext closed');
            }, TIMING.AUDIO_RESUME_TIMEOUT);
        }, 'bg-audio');
    },

    _initAudioOsc(ctx: AudioContext) {
        if (!this.active || ctx !== this.audioCtx || ctx.state === 'closed') return;
        this.osc = ctx.createOscillator();
        const gain = ctx.createGain();
        gain.gain.value = LIMITS.SILENT_AUDIO_GAIN;
        this.osc.connect(gain);
        gain.connect(ctx.destination);
        this.osc.start();
    },

    _acquireLock() {
        const { signal } = this._session!;
        Utils.safeAsync(async () => {
            if (!navigator.locks) return;
            await navigator.locks
                .request(Utils.randomId() + '_keepalive', { mode: 'shared', signal }, () => {
                    if (signal.aborted) return;
                    return new Promise<void>((resolve) => {
                        this.lockResolve = resolve;
                        this._lockSafetyTimer = setTimeout(resolve, TIMING.LOCK_MAX_HOLD);
                    });
                })
                .catch((error) => {
                    if (!signal.aborted) throw error;
                });
        }, 'bg-lock');
    },
};

export const WakeLockManager = {
    lock: null as WakeLockSentinel | null,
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
            lock.addEventListener(
                'release',
                () => {
                    if (lock !== this.lock) return;
                    this.lock = null;
                    if (this._wanted) this.monitor();
                },
                { once: true }
            );
        } catch (error) {
            Logger.trace('wake lock', error);
        } finally {
            this._pending = false;
        }
    },

    release() {
        this._wanted = false;
        const lock = this.lock;
        this.lock = null;
        if (lock) Utils.safeAsync(() => lock.release(), 'wake-release');
    },

    stop() {
        this.release();
    },

    monitor() {
        PageScope.defer(
            'wake-lock',
            () => {
                const playing = MediaStore.list().some(
                    ({ media }) => !media.paused && !media.ended && !media.error
                );
                if (playing && Utils.visible() && getConfig().background.lock) this.request();
                else this.release();
            },
            TIMING.WAKELOCK_DEBOUNCE
        );
    },
};
