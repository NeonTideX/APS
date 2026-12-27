import { PlayerDOMUtils, PluginHotReload, SitePluginRegistry } from '../platform/adapters.ts';
import { WakeLockManager } from '../platform/background.ts';
import { PageBridge } from '../platform/bridge.ts';
import { type ConfigPatch, ConfigStore, LIMITS, getConfig } from '../core/config.ts';
import { APS, Clock, MEDIA_STATE, REASONS } from '../core/primitives.ts';
import { MediaScanner, ShadowObserver } from '../media/discovery.ts';
import { RecoveryBudget, RecoveryDispatcher, RecoveryThrottle, recoverAll } from '../recovery/dispatch.ts';
import { Assert, MediaStore } from '../core/events.ts';
import { LearningEngine } from '../recovery/learning.ts';
import { Lifecycle } from './lifecycle.ts';
import { RuntimeMonitor } from './monitoring.ts';
import { RecoveryEngine } from '../recovery/engine.ts';
import {
    CacheManager,
    CircuitBreaker,
    ModuleRegistry,
    RuntimeState,
    ServiceContainer,
} from '../core/runtime.ts';
import { Scheduler } from '../core/scheduler.ts';
import { PageScope, patchProperty } from '../core/scope.ts';
import { IntentEngine } from '../media/scoring.ts';
import { PauseAnalyzer, StateMachine, UserIntent } from '../media/state.ts';
import { RecoveryStrategyRegistry } from '../recovery/strategies.ts';
import { BufferPredictor, HLSShield, StreamEngine } from '../media/streams.ts';
import { Telemetry } from '../core/telemetry.ts';

export type PageApi = ReturnType<typeof mountDebugAPI>;

function snapshots<T extends Record<string, (...args: never[]) => unknown>>(queries: T): T {
    const entries = Object.entries(queries).map(([name, query]) => [
        name,
        (...args: never[]) => structuredClone(query(...args)),
    ]);
    return Object.fromEntries(entries) as T;
}

export function mountDebugAPI(
    configureRuntime: typeof import('./settings.ts').configureRuntime,
    resetConfigPath: typeof import('./settings.ts').resetConfigPath
) {
    function resolveMedia(media: string | HTMLMediaElement) {
        if (typeof media !== 'string') return media;
        return MediaStore.list().find((instance) => instance.media.currentSrc === media)?.media;
    }

    const debugQueries = {
        lifecycle() {
            return APS.lifecycle;
        },
        modules() {
            return ModuleRegistry.status;
        },
        services() {
            return ServiceContainer.names;
        },
        media() {
            return MediaStore.list().map((i) => ({
                src: i.media.currentSrc,
                state: i.state,
                score: i.score,
                time: i.media.currentTime,
                duration: i.media.duration,
                history: i.historyRing ? i.historyRing.toArray() : [],
                metrics: i.metrics,
                recoveryLevel: i.recoveryLevel,
                escalateCount: i.escalateCount,
                stream: StreamEngine.get(i.media),
            }));
        },
        active() {
            const a = MediaStore.getActive();
            return a ? { src: a.media.currentSrc, state: a.state, score: a.score, metrics: a.metrics } : null;
        },
        adapter() {
            const a = MediaStore.getActive();
            return a ? SitePluginRegistry.detectAdapter(a).name : null;
        },
        strategy() {
            return SitePluginRegistry.activeName;
        },
        stats() {
            return RuntimeMonitor.report();
        },
        scheduler() {
            return Scheduler.snapshot();
        },
        learning() {
            return LearningEngine.data;
        },
        pauseLog() {
            return PauseAnalyzer.log;
        },
        pauseStats() {
            return PauseAnalyzer.stats();
        },
        bridge() {
            return {
                injected: PageBridge.injected,
                degraded: PageBridge.degraded,
                protocol: LIMITS.BRIDGE_PROTOCOL_VERSION,
            };
        },
        visible() {
            return RuntimeState.visible;
        },
        online() {
            return RuntimeState.online;
        },
        wakeLock() {
            return !!WakeLockManager.lock;
        },
        telemetry() {
            return Telemetry.dump();
        },
        telemetryExport(format: string) {
            return Telemetry.export(format);
        },
        perfMetrics() {
            return Telemetry.metrics();
        },
        adaptiveWeights() {
            return IntentEngine.weights;
        },
        dispatchQueue() {
            return RecoveryDispatcher.size;
        },
        dispatchPending() {
            return RecoveryDispatcher.pending;
        },
        hlsInfo() {
            return MediaStore.list()
                .filter((i) => HLSShield.isMSE(i.media))
                .map((i) => ({
                    src: i.media.currentSrc,
                    bufferAhead: HLSShield.buffer(i.media).toFixed(2) + 's',
                    noProgress: i._hlsNoProgress,
                }));
        },
        strategyChain() {
            return RecoveryStrategyRegistry.chain().map((s) => ({
                name: s.name,
                priority: s.priority,
                effectivePriority: s.effectivePriority,
            }));
        },
        clockDrift() {
            return { drift: Clock.drift(), offset: Clock._offset };
        },
        cacheSize() {
            return CacheManager.size;
        },
        circuitState() {
            return CircuitBreaker._state;
        },

        /* ── Extended diagnostics ────────────────────────────── */
        bootLayers() {
            const { layers, cyclic } = ModuleRegistry.topoLayers();
            return { layers, cyclic };
        },
        lastPauseSource() {
            return UserIntent.lastPauseSource;
        },
        dirtyCount() {
            return IntentEngine.dirtyCount;
        },
        priorityBoostedTasks() {
            const result = [];
            for (const [, t] of Scheduler.tasks) {
                if (t.critical) result.push({ id: t.id, priority: t.priority, nextRun: t.nextRun });
            }
            return result;
        },
        idleTasks() {
            const result = [];
            for (const [, t] of Scheduler.tasks) {
                if (!Scheduler._eligible(t)) result.push({ id: t.id, interval: Scheduler._interval(t) });
            }
            return result;
        },
        containerScoreDetail(media: string | HTMLMediaElement) {
            const m = resolveMedia(media);
            if (!m) return null;
            const cached = IntentEngine._containerCache.get(m);
            const styleResult = IntentEngine._styleResults.get(m);
            return {
                cached: cached ? { score: cached.score, pending: cached.pending, ts: cached._ts } : null,
                styleResult: styleResult || null,
                hasPlayerClass: styleResult?.hasPlayerClass ?? false,
                bestZ: styleResult?.bestZ ?? 0,
                depth: styleResult?.depth ?? 0,
            };
        },
        playerContainer(media: string | HTMLMediaElement) {
            const m = resolveMedia(media);
            if (!m) return null;
            const container = PlayerDOMUtils.getContainer(m);
            if (!container) return null;
            return {
                tagName: container.tagName,
                id: container.id || null,
                className: container.className || null,
                zIndex: getComputedStyle(container).zIndex,
            };
        },
        hasCustomControls(media: string | HTMLMediaElement) {
            const m = resolveMedia(media);
            if (!m) return false;
            return PlayerDOMUtils.hasCustomControls(m);
        },
        bufferPrediction(media: string | HTMLMediaElement) {
            const m = resolveMedia(media);
            if (!m) return null;
            const ins = MediaStore.get(m);
            if (!ins) return null;
            const buffer = StreamEngine.bufferAhead(m);
            const velocity = BufferPredictor.velocity(ins);
            const willStall = BufferPredictor.low(ins, buffer);
            return { buffer: buffer.toFixed(2) + 's', velocity: velocity.toFixed(3) + ' s/s', willStall };
        },
        configDirtyPaths() {
            return ConfigStore.dirtyPaths;
        },
        recoveryThrottle(media: string | HTMLMediaElement) {
            const m = resolveMedia(media);
            if (!m) return null;
            return RecoveryThrottle.getState(m);
        },
        activeStateTimers() {
            return StateMachine.timerCount;
        },

        /* ── Recovery diagnostics ───────────────────────────────────── */
        recoveryBudget() {
            return RecoveryBudget.snapshot();
        },
        moduleHealth() {
            return ModuleRegistry.verifyAll();
        },
        taskStats() {
            return Telemetry.perfMetrics.taskStats;
        },
        assertEnabled() {
            return Assert._enabled;
        },
    };

    const debugControls = {
        recover() {
            recoverAll();
            RecoveryDispatcher.flush();
        },
        scan() {
            MediaScanner.scan();
        },
        forceScan() {
            MediaScanner.scan(document, true);
            return 'Forced full rescan';
        },
        reweightStrategies() {
            RecoveryStrategyRegistry.reweight();
            return 'Strategy chain reweighted';
        },
        resetAdaptiveWeights() {
            IntentEngine.resetWeights();
            LearningEngine.setWeights(location.hostname, null);
            return 'Adaptive weights reset';
        },
        clearUserPause() {
            for (const i of MediaStore.list()) {
                i.userPaused = false;
                if (i.state === MEDIA_STATE.PAUSED_USER)
                    StateMachine.transition(i, MEDIA_STATE.IDLE, REASONS.CLEAR_USER_PAUSE);
            }
        },
        clearTelemetry() {
            Telemetry.clear();
        },
        rebuildStrategyChain() {
            RecoveryStrategyRegistry.rebuild();
            return 'Strategy chain rebuilt';
        },
        resyncClock() {
            Clock.resync();
            return 'Clock resynced, drift: ' + Clock.drift().toFixed(1) + 'ms';
        },
        cancelRecovery(src?: string) {
            let count = 0;
            for (const ins of MediaStore.list()) {
                if (!src || ins.media.currentSrc === src) {
                    RecoveryEngine.cancelRecovery(ins.media);
                    count++;
                }
            }
            return count + ' recoveries cancelled';
        },
        pruneCache() {
            RuntimeState.pruneCaches();
            return 'Cache pruned, size: ' + RuntimeState.cacheSize;
        },
        resetConfigPath(path: string) {
            resetConfigPath(path);
            return 'Config path "' + path + '" reset to default';
        },
        resetCircuitBreaker() {
            CircuitBreaker.reset();
            return 'Circuit breaker reset';
        },
        destroy() {
            Lifecycle.destroy();
        },

        /* ── Extended diagnostics ────────────────────────────── */
        resetShadowCache() {
            ShadowObserver.reset();
            return 'Shadow DOM cache reset';
        },
        flushDirty() {
            const changed = IntentEngine.evaluateDirty(getConfig());
            return (
                'Dirty eval: ' +
                (changed ? 'score changed' : 'no change') +
                ', dirty=' +
                IntentEngine.dirtyCount
            );
        },

        /* ── Recovery diagnostics ───────────────────────────────────── */
        resetRecoveryBudget() {
            RecoveryBudget.reset();
            return 'Recovery budget reset';
        },
        pauseTask(id: string) {
            Scheduler.pauseTask(id);
            return 'Task "' + id + '" paused';
        },
        resumeTask(id: string) {
            Scheduler.resumeTask(id);
            return 'Task "' + id + '" resumed';
        },
        enableAssert() {
            Assert.enable();
            return 'Assertions enabled';
        },
        disableAssert() {
            Assert.disable();
            return 'Assertions disabled';
        },
    };

    const api = {
        version: APS.version,
        get config() {
            return getConfig();
        },
        configure(patch: ConfigPatch, opts?: { persist?: boolean }) {
            return configureRuntime(patch, opts);
        },
        debug: snapshots(debugQueries),
        control: debugControls,
        rules: PluginHotReload,
        strategies: {
            list() {
                return RecoveryStrategyRegistry.chain().map((s) => s.name);
            },
            register: RecoveryStrategyRegistry.register.bind(RecoveryStrategyRegistry),
            unregister: RecoveryStrategyRegistry.unregister.bind(RecoveryStrategyRegistry),
        },
    };

    Lifecycle.restoreConsole = patchProperty(window, '__APS23', {
        value: api,
        writable: true,
        enumerable: false,
    });
    if (getConfig().antiDetect.stealth === 'paranoid') {
        PageScope.defer('console', () => Lifecycle.restoreConsole?.(), getConfig().timing.paranoidDelete);
    }
    return api;
}
