import { MediaSessionAdapter, OverlayCleaner, PlaybackRateGuard, SitePluginRegistry } from './adapters.js';
import { BackgroundShield, VisibilityShield, WakeLockManager } from './background.js';
import { PageBridge } from './bridge.js';
import { CONFIG_PERSIST_KEY, ConfigStore, ConfigValidator, LIMITS, getConfig } from './config.js';
import { mountDebugAPI } from './console.js';
import { APS, APS_EVENTS, APS_LIFECYCLE, CONST, Clock, MEDIA_STATE, REASONS, THRESHOLDS, TIMING } from './core.js';
import { DOMObserver, FrameBridge, MediaScanner } from './discovery.js';
import { RecoveryDispatcher, RecoveryReason, enqueueRecovery, recoverAll } from './dispatch.js';
import { Assert, EventBus, MEDIA_EVENTS, MediaStore } from './events.js';
import { LearningEngine } from './learning.js';
import { Lifecycle, setupErrorIsolate } from './lifecycle.js';
import { HealthMonitor, PerformanceMonitor, ResourceController, RuntimeMonitor } from './monitoring.js';
import { MediaRegistry } from './playback.js';
import { RecoveryEngine } from './recovery.js';
import { CacheManager, Logger, ModuleRegistry, Native, RuntimeState, ServiceContainer, Utils } from './runtime.js';
import { Scheduler } from './scheduler.js';
import { PageScope } from './scope.js';
import { ActiveMedia, IntentEngine, ScoringPipeline } from './scoring.js';
import { PauseAnalyzer, StateMachine, UserIntent, observeUserIntent } from './state.js';
import { RecoveryStrategyRegistry, STRATEGY_DEFINITIONS } from './strategies.js';
import { BufferPredictor, EMEGuard, HLSShield, MSEMonitor, StreamEngine } from './streams.js';
import { Telemetry } from './telemetry.js';
import { Watchdog } from './watchdog.js';

export function configureRuntime(patch, { persist = false } = {}) {
    if (APS.destroyed) return { ok: false, errors: ['Runtime stopped'] };
    const result = ConfigValidator.validate(patch);
    if (!result.ok) {
        Logger.error('Config validation failing:', result.errors);
        return { ok: false, errors: result.errors };
    }
    const reloadLearning = patch.learning && ('storage' in patch.learning || 'enabled' in patch.learning);
    if (reloadLearning) LearningEngine.flush();
    ConfigStore.patch(result.value);
    if (reloadLearning) {
        LearningEngine.load();
        IntentEngine.resetWeights();
        CompositionRoot._loadLearnedWeights();
    }
    if (!getConfig().recovery.enabled) RecoveryDispatcher.cancelAll();
    if (patch.debug !== undefined) {
        if (patch.debug) Assert.enable();
        else Assert.disable();
    }
    Telemetry.resize();
    Scheduler.rescheduleAll();
    ScoringPipeline.scheduleFullEval(0);
    EventBus.emit(APS_EVENTS.CONFIG_CHANGED, result.value);
    Logger.log('config patched', result.value);

    if (persist) {
        const saved = Utils.safe(() => {
            localStorage.setItem(CONFIG_PERSIST_KEY, JSON.stringify({
                _schemaVersion: ConfigStore._schemaVersion,
                overrides: ConfigStore._overrides
            }));
        }, 'config-persist');
        if (!saved.ok) return { ok: false, errors: ['Applied in memory, storage unavailable'] };
    }
    return { ok: true };
}

const CompositionRoot = {
    async init() {
        if (APS.started || APS.destroyed) return;
        APS.started = true;
        RuntimeState.started = true;
        APS.lifecycle = APS_LIFECYCLE.BOOTING;
        Logger.info('APS23 starting');

        if (!Native.init()) {
            Lifecycle.destroy();
            return;
        }

        RecoveryDispatcher._executor = (ins, reason) => RecoveryEngine.recover(ins, reason);

        this._restoreSavedConfig();
        LearningEngine.load();
        observeUserIntent(document, PageScope.signal);
        const syncVisibility = () => {
            Utils.invalidateVisibility();
            RuntimeState.visible = Utils.visible();
            if (RuntimeState.visible) Clock.resync();
            Scheduler.onVisibilityChange(RuntimeState.visible);
            if (!RuntimeState.visible) WakeLockManager.release();
        };
        PageScope.listen(document, 'visibilitychange', syncVisibility);
        syncVisibility();
        this._registerServices();
        this._registerModules();
        await this._bootModules();
    },

    _restoreSavedConfig() {
        Utils.safe(() => {
            const raw = localStorage.getItem(CONFIG_PERSIST_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                const overrides = parsed?.overrides ?? parsed;
                const result = ConfigValidator.validate(overrides);
                if (result.ok) {
                    ConfigStore.patch(result.value);
                    Logger.log('Saved config restored');
                } else {
                    Logger.warn('Saved config invalid, discarding:', result.errors);
                    localStorage.removeItem(CONFIG_PERSIST_KEY);
                }
            }
        }, 'config-restore');
    },

    _registerServices() {
        const services = {
            mediaStore: MediaStore,
            eventBus: EventBus,
            scheduler: Scheduler,
            stateMachine: StateMachine,
            intentEngine: IntentEngine,
            recoveryDispatcher: RecoveryDispatcher,
            recoveryEngine: RecoveryEngine,
            learningEngine: LearningEngine,
            telemetry: Telemetry,
            runtimeMonitor: RuntimeMonitor,
            mediaRegistry: MediaRegistry,
            streamEngine: StreamEngine,
            pluginRegistry: SitePluginRegistry,
            strategyRegistry: RecoveryStrategyRegistry,
            emeGuard: EMEGuard,
            pauseAnalyzer: PauseAnalyzer,
            configStore: ConfigStore,
            scoringPipeline: ScoringPipeline,
            cacheManager: CacheManager,
            watchdog: Watchdog,
            hlsShield: HLSShield,
            bufferPredictor: BufferPredictor
        };
        for (const [name, service] of Object.entries(services)) ServiceContainer.register(name, service);
    },

    _registerModules() {
        ModuleRegistry.register('state-machine',    { init: () => this._registerStateMachineExtensions() }, []);
        ModuleRegistry.register('bridge',           { init: () => PageBridge.install() },                []);
        ModuleRegistry.register('plugins',          { init: () => this._initPlugins() },                  []);
        ModuleRegistry.register('learned-weights',  { init: () => this._loadLearnedWeights() },           ['plugins']);
        ModuleRegistry.register('shields',          { init: () => this._startShields() },                 ['bridge']);
        ModuleRegistry.register('strategies',       { init: () => this._registerStrategies() },           ['plugins']);
        ModuleRegistry.register('store-wiring',     { init: () => this._wireStore() },                    ['state-machine', 'bridge', 'plugins']);
        ModuleRegistry.register('media-events',     { init: () => this._wireMediaEvents() },              ['state-machine', 'store-wiring']);
        ModuleRegistry.register('scanners',         { init: () => MediaScanner.scan() },                ['media-events', 'shields']);
        ModuleRegistry.register('scheduler-tasks',  { init: () => this._registerSchedulerTasks() },       ['strategies', 'scanners', 'shields']);
        ModuleRegistry.register('global-events',    { init: () => this._bindGlobalEvents() },             ['scheduler-tasks']);
    },

    async _bootModules() {
        const allOk = await ModuleRegistry.startInLayers();
        if (APS.destroyed) return;
        if (allOk && APS.lifecycle === APS_LIFECYCLE.BOOTING) {
            APS.lifecycle = APS_LIFECYCLE.READY;
        }
        this._finalize();
    },

    _registerStateMachineExtensions() {
        StateMachine.registerGuard(MEDIA_STATE.PLAYING, MEDIA_STATE.RECOVERING,
            (ins) => !ins.userPaused);
        StateMachine.registerGuard(MEDIA_STATE.PAUSED_AUTO, MEDIA_STATE.RECOVERING,
            (ins) => !ins.userPaused);
        StateMachine.registerHook(MEDIA_STATE.PLAYING, (ins) => {
            SitePluginRegistry.detectAdapter(ins);
            WakeLockManager.request();
            HLSShield.resetProgress(ins);
            HLSShield.attach(ins);
            if (ActiveMedia.isActive(ins.media)) MediaSessionAdapter.syncPosition(ins);
        });
        StateMachine.registerHook(MEDIA_STATE.VERIFIED, (ins) => {
            if (ActiveMedia.isActive(ins.media)) MediaSessionAdapter.syncPosition(ins);
        });
    },

    _initPlugins() { Utils.safe(() => SitePluginRegistry.detect(), 'init-strategy'); },

    _loadLearnedWeights() {
        if (!getConfig().intent.adaptiveWeight) return;
        const saved = LearningEngine.getWeights(location.hostname);
        if (saved) {
            IntentEngine.setAdaptiveWeights(saved);
            Logger.log('Adaptive weights loaded');
        }
    },

    _startShields() {
        Utils.safe(() => VisibilityShield.init(),          'shield-visibility');
        Utils.safe(() => BackgroundShield.start(),         'shield-background');
        Utils.safe(() => DOMObserver.start(),              'shield-dom-observer');
        Utils.safe(() => FrameBridge.init(),               'shield-frame-bridge');
        Utils.safe(() => RuntimeMonitor.init(),            'shield-runtime-monitor');
        Utils.safe(() => IntentEngine.initObserver(),      'shield-intent-observer');
        Utils.safe(setupErrorIsolate,                      'shield-error-isolate');
        Utils.safe(() => MSEMonitor.install(),             'shield-mse');
        Utils.safe(() => ResourceController.init(),        'shield-resource-ctrl');
        Utils.safe(() => PerformanceMonitor.start(),       'shield-perf');
        Utils.safe(() => HealthMonitor.start(),            'shield-health');
        Utils.safe(() => WakeLockManager.initVisibilityListener(), 'shield-wakelock');
        if (getConfig().debug) Assert.enable();
    },

    _wireStore() {
        this._wireInstanceEvents();
        this._wirePageEvents();
    },

    _wireInstanceEvents() {
        MediaStore.subscribe(APS_EVENTS.INSTANCE_ADDED, ({ instance }) => {
            Utils.safe(() => SitePluginRegistry.detectAdapter(instance), 'wire-adapter');
            Utils.safe(() => IntentEngine.observeMedia(instance.media),  'wire-observe');
            Utils.safe(() => PlaybackRateGuard.bind(instance),           'wire-rate');
            Utils.safe(() => HLSShield.attach(instance),                 'wire-hls');
            Utils.safe(() => EMEGuard.bind(instance),                    'wire-eme');
            Utils.safe(() => StreamEngine.register(instance),            'wire-stream');
            Utils.safe(() => {
                if (!MediaStore.getActive()) MediaSessionAdapter.update(instance);
            }, 'wire-session');
            ScoringPipeline.scheduleFullEval(getConfig().timing.evaluateDelayAdd);
        }, { scope: 'internal', priority: 10 });

        MediaStore.subscribe(APS_EVENTS.INSTANCE_REMOVED, ({ instance }) => {
            PageBridge.unveto(instance.media);
            SitePluginRegistry.forget(instance.media);
            if (APS.destroyed) return;
            if (MediaSessionAdapter._current === instance) MediaSessionAdapter.update(MediaStore.getActive());
            Utils.safe(() => IntentEngine.unobserveMedia(instance), 'wire-unobserve');
            Utils.safe(() => WakeLockManager.monitor(),                   'wire-wake');
            ScoringPipeline.scheduleFullEval(getConfig().timing.evaluateDelayRemove);
        }, { scope: 'internal', priority: 10 });

        MediaStore.subscribe(APS_EVENTS.ACTIVE_CHANGED, ({ old, current }) => {
            if (APS.destroyed) return;
            Utils.safe(() => {
                const oldIns = old != null ? MediaStore.getById(old) : null;
                const curIns = current != null ? MediaStore.getById(current) : null;
                if (oldIns?.media) PageBridge.unveto(oldIns.media);
                if (curIns?.media) PageBridge.veto(curIns.media);
                MediaSessionAdapter.update(curIns);
            }, 'wire-active');
        }, { scope: 'internal', priority: 10 });
    },

    _wirePageEvents() {
        MediaStore.subscribe(APS_EVENTS.PAGE_VISIBLE, () => {
            for (const ins of MediaStore.list()) {
                if (ins.state === MEDIA_STATE.PAUSED_AUTO && ins.media.paused &&
                    !RecoveryDispatcher.isInflight(ins.media)) {
                    enqueueRecovery(ins, RecoveryReason.BACKGROUND);
                }
            }
            RecoveryDispatcher.flush();
            WakeLockManager.monitor();
        }, { scope: 'internal', priority: 5 });
    },

    _wireMediaEvents() {
        EventBus.on(MEDIA_EVENTS.PLAY_STARTED, ({ media, instance }) => {
            StateMachine.transition(instance, MEDIA_STATE.PLAYING, REASONS.NATIVE_PLAY);
            IntentEngine.recordPlay(instance);
            ScoringPipeline.scheduleFullEval(0);
        });

        EventBus.on(MEDIA_EVENTS.PLAYING, ({ instance }) => {
            StateMachine.transition(instance, MEDIA_STATE.PLAYING, REASONS.PLAYING);
            IntentEngine.markDirty(instance);
        });

        EventBus.on(MEDIA_EVENTS.PAUSED, ({ media, instance }) => {
            const recentUser = UserIntent.lastMedia === media && UserIntent.recent();
            if (instance.userPaused || recentUser) {
                instance.userPaused = true;
                UserIntent.recordPause(media);
                StateMachine.transition(instance, MEDIA_STATE.PAUSED_USER, REASONS.USER);
            } else if (UserIntent.isIntentionalPause(media)) {
                instance.userPaused = true;
                StateMachine.transition(instance, MEDIA_STATE.PAUSED_USER, REASONS.MULTI_PAUSE_GUARD);
            } else {
                StateMachine.transition(instance, MEDIA_STATE.PAUSED_AUTO, REASONS.AUTO);
            }
            IntentEngine.markDirty(instance);
            if (instance.state === MEDIA_STATE.PAUSED_AUTO) {
                RecoveryDispatcher.schedulePause(instance);
            }
        });

        EventBus.on(MEDIA_EVENTS.BUFFERING, ({ instance }) => {
            StateMachine.transition(instance, MEDIA_STATE.BUFFERING, REASONS.BUFFERING);
            IntentEngine.markDirty(instance);
        });

        EventBus.on(MEDIA_EVENTS.STALLED, ({ instance }) => {
            StateMachine.transition(instance, MEDIA_STATE.STALLED, REASONS.STALLED);
            IntentEngine.markDirty(instance);
        });

        EventBus.on(MEDIA_EVENTS.ENDED, ({ instance }) => {
            StateMachine.transition(instance, MEDIA_STATE.ENDED, REASONS.ENDED);
            IntentEngine.markDirty(instance);
        });

        EventBus.on(MEDIA_EVENTS.PROGRESS, ({ instance }) => {
            IntentEngine.markDirty(instance);
        });

        EventBus.on(MEDIA_EVENTS.VOLUME_CHANGED, ({ instance }) => {
            IntentEngine.markDirty(instance);
            ScoringPipeline.evaluateIncremental();
        });

        EventBus.on(MEDIA_EVENTS.ERROR_OCCURRED, ({ media, instance }) => {
            if (media.error && !instance.userPaused) {
                StateMachine.transition(instance, MEDIA_STATE.ERROR, REASONS.MEDIA_ERROR);
                IntentEngine.markDirty(instance);
                enqueueRecovery(instance, RecoveryReason.ERROR);
            }
        });

        EventBus.on(MEDIA_EVENTS.INTERACTION, ({ instance }) => {
            IntentEngine.markDirty(instance);
        });
    },

    _registerStrategies() {
        RecoveryStrategyRegistry.clearAll();
        const cfg = getConfig();
        const chain = cfg.recovery.strategyChain;
        const known = Object.keys(STRATEGY_DEFINITIONS);

        for (const name of chain) {
            const def = Object.hasOwn(STRATEGY_DEFINITIONS, name) ? STRATEGY_DEFINITIONS[name] : null;
            if (!def) { Logger.warn('Unknown strategy in chain, skipping:', name); continue; }
            RecoveryStrategyRegistry.register(name, def.fn, def.opts);
        }

        for (const name of known) {
            if (!chain.includes(name)) {
                const def = STRATEGY_DEFINITIONS[name];
                RecoveryStrategyRegistry.register(name, def.fn, {
                    ...def.opts,
                    priority: Math.max(1, (def.opts.priority || 0) - THRESHOLDS.STRATEGY_FALLBACK_PRIORITY_PENALTY)
                });
                Logger.log('Fallback strategy appended:', name);
            }
        }

        Logger.log('Strategy chain registered:', RecoveryStrategyRegistry.chain().map(s => s.name));
    },

    _registerSchedulerTasks() {
        this._registerCoreTasks();
        this._registerOptionalTasks();
    },

    _registerCoreTasks() {
        Scheduler.register('recovery-flush', () => RecoveryDispatcher.flush(),
            () => getConfig().scheduler.foreground, 20);

        Scheduler.register('scan', () => {
            MediaScanner.scan();
        }, () => MediaStore.size > 0 ? getConfig().scanner.interval : getConfig().scanner.idleInterval,
           1, { backgroundSkip: true });

        Scheduler.register('watchdog', () => {
            Watchdog.sweepAll();
        }, () => getConfig().watchdog.interval, 10);

        Scheduler.register('score-incremental', () => {
            ScoringPipeline.evaluateIncremental();
        }, CONST.SCORE_INCREMENTAL_INTERVAL, 6, { backgroundSkip: true });

        Scheduler.register('score-full', () => {
            if (MediaStore.size) ScoringPipeline.evaluateFull();
        }, CONST.SCORE_FULL_INTERVAL, 3, { backgroundSkip: true });

        Scheduler.register('recovery-sweep', () => {
            MediaStore.forEach(ins => {
                if (ins.state === MEDIA_STATE.PAUSED_AUTO &&
                    !RecoveryDispatcher.isInflight(ins.media)) {
                    enqueueRecovery(ins, RecoveryReason.AUTO_PAUSE);
                }
            });
        }, () => SitePluginRegistry.config.interval || getConfig().recovery.interval, 8);

        Scheduler.register('strategy-reweight', () => RecoveryStrategyRegistry.reweight(),
            CONST.STRATEGY_REWEIGHT_INTERVAL, 1, { backgroundSkip: true });
        Scheduler.register('cleanup', () => DOMObserver.prune(),
            () => getConfig().scanner.gcInterval, 2);
        Scheduler.register('wake-monitor', () => WakeLockManager.monitor(), CONST.WAKE_MONITOR_INTERVAL, 3);

        Scheduler.register('stream-monitor', () => {
            MediaStore.forEach(ins => {
                if (ins.state === MEDIA_STATE.DESTROYED) return;
                StreamEngine.analyze(ins);
            });
        }, CONST.STREAM_MONITOR_INTERVAL, 5, { backgroundSkip: true });

        Scheduler.register('bg-buffer-sample', () => {
            MediaStore.forEach(ins => {
                if (ins.state === MEDIA_STATE.DESTROYED) return;
                BufferPredictor.sample(ins);
            });
        }, CONST.BG_BUFFER_SAMPLE_INTERVAL, 2, { foregroundSkip: true });

        Scheduler.register('cache-prune', () => {
            RuntimeState.pruneCaches();
        }, LIMITS.CACHE_PRUNE_INTERVAL, 0, { backgroundSkip: false });

        Scheduler.register('memory-guard', () => {
            if (!performance.memory) return;
            const { usedJSHeapSize, jsHeapSizeLimit } = performance.memory;
            if (jsHeapSizeLimit <= 0) return;
            const ratio = usedJSHeapSize / jsHeapSizeLimit;
            if (ratio > THRESHOLDS.MEMORY_PRESSURE_RATIO) {
                Logger.warn('Memory pressure: graduated cleanup');
                CacheManager.pruneExpired();
                if (performance.memory.usedJSHeapSize / jsHeapSizeLimit > THRESHOLDS.MEMORY_PRESSURE_RATIO) {
                    CacheManager.invalidateAll();
                }
            }
        }, CONST.MEMORY_GUARD_INTERVAL, 0, { backgroundSkip: false });
    },

    _registerOptionalTasks() {
        const cfg = getConfig();
        if (cfg.utility.unlockScroll) {
            Scheduler.register('scroll-unlock', () => OverlayCleaner.unlockScroll(),
                CONST.UTILITY_CLEAN_INTERVAL, 1, { backgroundSkip: true });
        }
        if (cfg.utility.hideOverlay) {
            Scheduler.register('overlay-clean', () => OverlayCleaner.clean(),
                CONST.UTILITY_CLEAN_INTERVAL, 1, { backgroundSkip: true });
        }
    },

    _bindGlobalEvents() {
        const scheduleRecovery = () => PageScope.defer('resume', () => {
            recoverAll();
            RecoveryDispatcher.flush();
        }, TIMING.GLOBAL_RECOVER_DELAY);
        PageScope.listen(window, 'pageshow', scheduleRecovery);
        PageScope.listen(window, 'focus', scheduleRecovery);
        PageScope.listen(window, 'online', () => {
            RuntimeState.online = true;
            EventBus.emit(APS_EVENTS.ONLINE_CHANGED, {});
            scheduleRecovery();
        });
        PageScope.listen(window, 'offline', () => {
            RuntimeState.online = false;
            EventBus.emit(APS_EVENTS.OFFLINE_CHANGED, {});
            Logger.log('Network offline – recovery paused until reconnect');
        });
        PageScope.listen(document, 'resume', scheduleRecovery);

        EventBus.on(APS_EVENTS.BUFFER_WARNING, (ins) => {
            if (!ins.recovering && !ins.media.paused && !ins.userPaused) {
                enqueueRecovery(ins, RecoveryReason.BUFFER_LOW);
            }
        });
    },

    _finalize() {
        Telemetry.resize();
        Utils.safe(() => mountDebugAPI(configureRuntime, () => this._registerStrategies()), 'console');
        Telemetry.push({ type: 'boot', version: APS.version });
        Logger.info('APS23 ready ·', SitePluginRegistry.activeName,
                     '· lifecycle:', APS.lifecycle);
    }
};

export function boot() {
    try {
        if (window !== window.top) return;
    } catch (_) { return; }

    PageScope.listen(window, 'pagehide', event => {
        if (!event.persisted) Lifecycle.destroy();
    });

    if (document.documentElement) {
        CompositionRoot.init();
        return;
    }

    let pollTimer = null;
    let mo = null;

    const cleanup = () => {
        document.removeEventListener('DOMContentLoaded', onReady);
        if (mo) { mo.disconnect(); mo = null; }
        if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    };

    const onReady = () => {
        cleanup();
        if (!APS.started) CompositionRoot.init();
    };

    PageScope.signal.addEventListener('abort', cleanup, { once: true });
    document.addEventListener('DOMContentLoaded', onReady);

    if (typeof MutationObserver !== 'undefined') {
        mo = new MutationObserver((_, obs) => {
            if (document.documentElement) {
                cleanup();
                if (!APS.started) CompositionRoot.init();
            }
        });
        mo.observe(document, { childList: true });
    }

    let delay = CONST.BOOT_INITIAL_DELAY;
    const start = Date.now();

    const poll = () => {
        if (APS.started) return;
        if (Date.now() - start > CONST.BOOT_TIMEOUT_MS) {
            cleanup();
            Logger.error('Boot timeout: documentElement never appeared');
            return;
        }
        if (document.documentElement) {
            cleanup();
            CompositionRoot.init();
            return;
        }
        delay = Math.min(delay * CONST.BOOT_DELAY_MULTIPLIER, CONST.BOOT_MAX_POLL_DELAY);
        pollTimer = setTimeout(poll, delay);
    };
    pollTimer = setTimeout(poll, delay);
}
