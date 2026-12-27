import { SitePluginRegistry } from '../platform/adapters.ts';
import { PageBridge } from '../platform/bridge.ts';
import { APS, APS_EVENTS, CONST, Clock, MEDIA_STATE, RingHistory, THRESHOLDS } from '../core/primitives.ts';
import { RecoveryDispatcher } from '../recovery/dispatch.ts';
import { EventBus, MediaStore } from '../core/events.ts';
import { LearningEngine } from '../recovery/learning.ts';
import {
    CircuitBreaker,
    ModuleRegistry,
    PerfState,
    RuntimeState,
    ServiceContainer,
} from '../core/runtime.ts';
import { Scheduler } from '../core/scheduler.ts';
import { Telemetry } from '../core/telemetry.ts';

export const PerformanceMonitor = {
    samples: new RingHistory<number>(CONST.PERF_SAMPLE_SIZE),
    measure() {
        Scheduler.sampleFPS();
        this.samples.push(PerfState.fps);
        const fps = this.samples.reduce((sum, value) => sum + value, 0) / this.samples.length;
        const high = fps < THRESHOLDS.FPS_HIGH_LOAD;
        const medium = fps < THRESHOLDS.FPS_MEDIUM_LOAD;
        PerfState.cpu = high ? 'high' : medium ? 'medium' : 'normal';
        Scheduler.scale = high
            ? THRESHOLDS.SCHEDULER_SCALE_HIGH
            : medium
              ? THRESHOLDS.SCHEDULER_SCALE_MEDIUM
              : THRESHOLDS.SCHEDULER_SCALE_NORMAL;
    },
};

export const RuntimeMonitor = {
    stats: { registered: 0, recoveries: 0, success: 0, failed: 0, errors: 0, escalations: 0 },

    init() {
        EventBus.on(APS_EVENTS.INSTANCE_ADDED, () => {
            this.stats.registered++;
        });
        EventBus.on(APS_EVENTS.RECOVERY_SUCCESS, () => {
            this.stats.success++;
        });
        EventBus.on(APS_EVENTS.RECOVERY_FAILED, () => {
            this.stats.failed++;
        });
        EventBus.on(APS_EVENTS.STATE_CHANGE, ({ to }) => {
            if (to === MEDIA_STATE.RECOVERING) this.stats.recoveries++;
        });
        EventBus.on(APS_EVENTS.RECOVERY_ESCALATE, () => {
            this.stats.escalations++;
        });
    },

    sampleHealth() {
        if (!Telemetry.enabled) return;
        Telemetry.push({
            type: 'health',
            fps: PerfState.fps,
            cpu: PerfState.cpu,
            mediaCount: MediaStore.size,
            errors: RuntimeState.errors,
            lifecycle: APS.lifecycle,
        });
    },

    report() {
        const active = MediaStore.getActive();
        let mem = 0;
        try {
            mem = performance.memory ? performance.memory.usedJSHeapSize : 0;
        } catch (_) {}
        return {
            ...this.stats,
            version: APS.version,
            lifecycle: APS.lifecycle,
            modules: ModuleRegistry.status,
            services: ServiceContainer.names,
            mediaCount: MediaStore.size,
            active: active?.media.currentSrc || null,
            visible: RuntimeState.visible,
            online: RuntimeState.online,
            fps: PerfState.fps,
            cpu: PerfState.cpu,
            cpuLoad: PerfState.cpuLoad,
            adapter: active ? SitePluginRegistry.detectAdapter(active).name : null,
            strategy: SitePluginRegistry.activeName,
            bridge: PageBridge.injected,
            bridgeDegraded: PageBridge.degraded,
            circuitOpen: RuntimeState.circuitOpen,
            circuitState: CircuitBreaker._state,
            dispatchQueue: RecoveryDispatcher.size,
            dispatchPending: RecoveryDispatcher.pending,
            telemetryBuffer: Telemetry.buffer.length,
            perfMetrics: Telemetry.metrics(),
            schedulerScale: Scheduler.scale,
            scheduler: Scheduler.snapshot(),
            clockDrift: Clock.drift(),
            memory: mem,
            learningDirty: LearningEngine.dirtyCount,
        };
    },
};
