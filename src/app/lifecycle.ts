import { MediaSessionAdapter, OverlayCleaner } from '../platform/controls.ts';
import { PluginLifecycle } from '../platform/adapters.ts';
import { BackgroundShield, WakeLockManager } from '../platform/background.ts';
import { PageBridge } from '../platform/bridge.ts';
import { getConfig } from '../core/config.ts';
import { APS, APSError, APS_LIFECYCLE } from '../core/primitives.ts';
import { DOMObserver } from '../media/discovery.ts';
import { RecoveryDispatcher } from '../recovery/dispatch.ts';
import { EventBus, MediaStore } from '../core/events.ts';
import { LearningEngine } from '../recovery/learning.ts';
import { MediaRegistry } from '../media/playback.ts';
import { CircuitBreaker, Logger, ModuleRegistry, RuntimeState, ServiceContainer } from '../core/runtime.ts';
import { Scheduler } from '../core/scheduler.ts';
import { PageScope } from '../core/scope.ts';
import { IntentEngine, ScoringPipeline } from '../media/scoring.ts';
import { PauseAnalyzer, StateMachine } from '../media/state.ts';
import { Telemetry } from '../core/telemetry.ts';

export const Lifecycle = {
    restoreConsole: undefined as (() => void) | undefined,
    destroy() {
        if (APS.destroyed) return;
        APS.destroyed = true;
        APS.lifecycle = APS_LIFECYCLE.STOPPED;
        RuntimeState.started = RuntimeState.playbackActive = false;

        // Isolate failures per resource. A denied browser API must not prevent
        // subsequent cancellation, restoration or storage cleanup.
        const release = (label: string, fn: () => void) => {
            try {
                fn();
            } catch (error) {
                Logger.warn('Cleanup failed', label, error);
            }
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
        release('overlays', () => OverlayCleaner.restore());
        release('learning', () => LearningEngine.flush());
        release('plugins', () => PluginLifecycle.disposeAll());
        release('modules', () => ModuleRegistry.disposeAll());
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
    },
};

export function setupErrorIsolate() {
    function record(error: unknown) {
        if (!(error instanceof APSError)) return;
        RuntimeState.errors++;
        const monitor = ServiceContainer.get('runtimeMonitor');
        if (monitor) monitor.stats.errors++;
        CircuitBreaker.record();
        if (getConfig().debug) Logger.error(error);
    }
    PageScope.listen(window, 'error', (event) => record(event.error));
    PageScope.listen(window, 'unhandledrejection', (event) => record(event.reason));
}
