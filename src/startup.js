import { SitePluginRegistry } from './adapters.js';
import { MediaSessionAdapter, PlaybackRateGuard } from './controls.js';
import { VisibilityShield, WakeLockManager } from './background.js';
import { PageBridge } from './bridge.js';
import { ConfigStore, getConfig } from './config.js';
import { mountDebugAPI } from './console.js';
import { APS, APS_EVENTS, APS_LIFECYCLE, Clock, MEDIA_STATE, TIMING } from './core.js';
import { DOMObserver, MediaScanner } from './discovery.js';
import { RecoveryDispatcher, recoverAll } from './dispatch.js';
import { Assert, EventBus, MediaStore } from './events.js';
import { LearningEngine } from './learning.js';
import { Lifecycle, setupErrorIsolate } from './lifecycle.js';
import { RuntimeMonitor } from './monitoring.js';
import { MediaRegistry } from './playback.js';
import { RecoveryEngine } from './recovery.js';
import { CacheManager, Logger, ModuleRegistry, Native, RuntimeState, ServiceContainer, Utils } from './runtime.js';
import { Scheduler } from './scheduler.js';
import { PageScope } from './scope.js';
import { IntentEngine, ScoringPipeline } from './scoring.js';
import { PauseAnalyzer, StateMachine, observeUserIntent } from './state.js';
import { RecoveryStrategyRegistry } from './strategies.js';
import { BufferPredictor, EMEGuard, HLSShield, StreamEngine } from './streams.js';
import { Telemetry } from './telemetry.js';
import { Watchdog } from './watchdog.js';
import { configureRuntime, resetConfigPath, restoreSettings } from './settings.js';
import { registerTasks, syncActivity } from './tasks.js';

function registerServices() {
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
}

function connectPlayers() {
    EventBus.on(APS_EVENTS.INSTANCE_ADDED, ({ instance }) => {
        Utils.safe(() => SitePluginRegistry.detectAdapter(instance), 'adapter');
        Utils.safe(() => IntentEngine.observeMedia(instance.media), 'observe');
        Utils.safe(() => PlaybackRateGuard.bind(instance), 'rate');
        Utils.safe(() => EMEGuard.bind(instance), 'eme');
        StreamEngine.register(instance);
        ScoringPipeline.scheduleFullEval(getConfig().timing.evaluateDelayAdd);
    });
    EventBus.on(APS_EVENTS.INSTANCE_REMOVED, ({ instance }) => {
        PageBridge.unveto(instance.media);
        SitePluginRegistry.forget(instance.media);
        if (APS.destroyed) return;
        IntentEngine.unobserveMedia(instance);
        syncActivity();
        ScoringPipeline.scheduleFullEval(getConfig().timing.evaluateDelayRemove);
    });
    EventBus.on(APS_EVENTS.ACTIVE_CHANGED, ({ old }) => {
        if (APS.destroyed) return;
        const previous = MediaStore.getById(old);
        const active = MediaStore.getActive();
        if (previous) PageBridge.unveto(previous.media);
        if (active) PageBridge.veto(active.media);
        MediaSessionAdapter.update(active);
    });
    EventBus.on(APS_EVENTS.STATE_CHANGE, ({ instance, to }) => {
        if (to === MEDIA_STATE.PLAYING || to === MEDIA_STATE.VERIFIED) {
            SitePluginRegistry.detectAdapter(instance);
            HLSShield.attach(instance);
        } else if (instance.media.paused) HLSShield.detach(instance);
        if (instance === MediaStore.getActive()) MediaSessionAdapter.update(instance);
        syncActivity();
    });
}

function connectPage() {
    const resume = () => {
        if (!MediaStore.size) return;
        PageScope.defer('resume', () => {
            recoverAll();
            RecoveryDispatcher.flush();
        }, TIMING.GLOBAL_RECOVER_DELAY);
    };
    const syncVisibility = () => {
        Utils.invalidateVisibility();
        RuntimeState.visible = Utils.visible();
        if (RuntimeState.visible) Clock.resync();
        Scheduler.onVisibilityChange(RuntimeState.visible);
        if (!RuntimeState.visible) WakeLockManager.release();
        else if (MediaStore.size) WakeLockManager.monitor();
    };
    PageScope.listen(document, 'visibilitychange', syncVisibility);
    syncVisibility();
    VisibilityShield.init();
    EventBus.on(APS_EVENTS.PAGE_VISIBLE, resume);
    PageScope.listen(window, 'pageshow', () => { syncVisibility(); resume(); });
    PageScope.listen(window, 'focus', resume);
    PageScope.listen(document, 'resume', resume);
    PageScope.listen(window, 'online', () => {
        RuntimeState.online = true;
        EventBus.emit(APS_EVENTS.ONLINE_CHANGED, {});
        resume();
    });
    PageScope.listen(window, 'offline', () => {
        RuntimeState.online = false;
        RecoveryDispatcher.cancelAll();
        EventBus.emit(APS_EVENTS.OFFLINE_CHANGED, {});
    });
    observeUserIntent(document, PageScope.signal);
    setupErrorIsolate();
}

function start() {
    if (APS.started || APS.destroyed || window.__APS23?.version) return;
    APS.started = RuntimeState.started = true;
    APS.lifecycle = APS_LIFECYCLE.BOOTING;
    if (!Native.init()) return Lifecycle.destroy();
    restoreSettings();
    if (getConfig().debug) Assert.enable();
    Telemetry.resize();
    registerServices();
    RecoveryDispatcher._executor = (instance, reason) => RecoveryEngine.recover(instance, reason);
    RecoveryDispatcher._admit = (instance, reason) => RecoveryEngine.eligible(instance, reason);
    const run = ModuleRegistry.start.bind(ModuleRegistry);
    run('page', connectPage);
    run('bridge', () => PageBridge.install());
    run('plugins', () => SitePluginRegistry.detect());
    run('learning', () => { LearningEngine.load(); IntentEngine.restoreWeights(); });
    run('strategies', () => RecoveryStrategyRegistry.rebuild());
    run('monitor', () => RuntimeMonitor.init());
    run('players', connectPlayers);
    run('scheduler', registerTasks, ['players', 'strategies']);
    run('intent', () => IntentEngine.initObserver());
    run('dom', () => DOMObserver.start(), ['players']);
    run('scan', () => MediaScanner.scan(), ['players']);
    run('console', () => mountDebugAPI(configureRuntime, resetConfigPath));
    if (APS.lifecycle === APS_LIFECYCLE.BOOTING) APS.lifecycle = APS_LIFECYCLE.READY;
    Telemetry.push({ type: 'boot', version: APS.version });
    Logger.info('APS ready', SitePluginRegistry.activeName, APS.lifecycle);
}

export function boot() {
    if (window !== window.top) return;
    PageScope.listen(window, 'pagehide', event => {
        if (!event.persisted) Lifecycle.destroy();
    });
    if (document.documentElement) return start();
    // At document_start the root may not exist yet. No polling is necessary.
    const observer = new MutationObserver(() => {
        if (!document.documentElement) return;
        observer.disconnect();
        start();
    });
    PageScope.signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    observer.observe(document, { childList: true });
}
