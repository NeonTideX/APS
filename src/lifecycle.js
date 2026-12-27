import { MediaSessionAdapter, PluginLifecycle } from './adapters.js';
import { BackgroundShield, WakeLockManager } from './background.js';
import { PageBridge } from './bridge.js';
import { getConfig } from './config.js';
import { APS, APSError, APS_LIFECYCLE } from './core.js';
import { DOMObserver } from './discovery.js';
import { RecoveryDispatcher } from './dispatch.js';
import { EventBus, MediaStore } from './events.js';
import { LearningEngine } from './learning.js';
import { MediaRegistry } from './playback.js';
import { CircuitBreaker, Logger, ModuleRegistry, RuntimeState, ServiceContainer } from './runtime.js';
import { Scheduler } from './scheduler.js';
import { PageScope } from './scope.js';
import { IntentEngine, ScoringPipeline } from './scoring.js';
import { PauseAnalyzer, StateMachine } from './state.js';
import { EMEGuard, MSEMonitor } from './streams.js';
import { Telemetry } from './telemetry.js';

export const Lifecycle = {
    destroy() {
        if (APS.destroyed) return;
        APS.destroyed = true;
        APS.lifecycle = APS_LIFECYCLE.STOPPED;
        RuntimeState.started = false;

        // Isolate failures per resource. A denied browser API must not prevent
        // subsequent cancellation, restoration or storage cleanup.
        const release = (label, fn) => {
            try { fn(); } catch (error) { Logger.warn('Cleanup failed', label, error); }
        };
        release('page listeners', () => PageScope.close());
        release('scheduler', () => Scheduler.stop());
        release('circuit breaker', () => CircuitBreaker.reset());
        release('discovery', () => DOMObserver.stop());
        release('scoring', () => ScoringPipeline.cancelScheduled());
        release('recoveries', () => RecoveryDispatcher.stop());
        release('background', () => BackgroundShield.stop());
        release('wake lock', () => WakeLockManager.stop());
        release('media session', () => MediaSessionAdapter.update(null));
        release('learning', () => LearningEngine.flush());
        release('plugins', () => PluginLifecycle.disposeAll());
        release('modules', () => ModuleRegistry.disposeAll());
        release('EME', () => EMEGuard.unpatch());
        release('MSE', () => MSEMonitor.uninstall());
        release('bridge', () => PageBridge.destroy());

        for (const { media } of MediaStore.list()) {
            release('media', () => MediaRegistry.remove(media));
        }
        release('intent', () => IntentEngine.stop());
        release('state timers', () => StateMachine.cleanupAll());
        release('pause log', () => PauseAnalyzer.clear());
        release('telemetry', () => Telemetry.clear());
        release('cache', () => RuntimeState.invalidateAll());
        release('media store', () => MediaStore.clear());
        release('event bus', () => EventBus.clear());
        release('services', () => ServiceContainer.dispose());
        release('console', () => this.restoreConsole?.());
        Logger.info('APS stopped');
    }
};

export function setupErrorIsolate() {
    function listen(type, label, detail) {
        PageScope.listen(window, type, event => {
            // Third-party page errors must not suspend APS scheduling.
            if (!((event.error || event.reason) instanceof APSError)) return;
            RuntimeState.errors++;
            const monitor = ServiceContainer.get('runtimeMonitor');
            if (monitor?.stats) monitor.stats.errors++;
            CircuitBreaker.record();
            if (getConfig().debug) Logger.error(label, event[detail]);
        });
    }
    listen('error', 'error', 'message');
    listen('unhandledrejection', 'promise', 'reason');
}
