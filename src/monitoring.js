import { SitePluginRegistry } from './adapters.js';
import { PageBridge } from './bridge.js';
import { getConfig } from './config.js';
import { APS, APS_EVENTS, CONST, Clock, MEDIA_STATE, RingHistory, THRESHOLDS } from './core.js';
import { RecoveryDispatcher } from './dispatch.js';
import { EventBus, MediaStore } from './events.js';
import { LearningEngine } from './learning.js';
import { CircuitBreaker, ModuleRegistry, PerfState, RuntimeState, ServiceContainer } from './runtime.js';
import { Scheduler } from './scheduler.js';
import { Telemetry } from './telemetry.js';

export const PerformanceMonitor = {
    samples: new RingHistory(CONST.PERF_SAMPLE_SIZE),
    start() {
        Scheduler.register('perf-monitor', () => this.measure(), CONST.PERF_MONITOR_INTERVAL, 1, { backgroundSkip: true });
    },
    measure() {
        Scheduler.sampleFPS();
        const fps = PerfState.fps;
        this.samples.push(fps);
        const sum = this.samples.reduce((total, sample) => total + sample, 0);
        const avg = sum / this.samples.length;
        if (avg < THRESHOLDS.FPS_HIGH_LOAD) PerfState.cpu = 'high';
        else if (avg < THRESHOLDS.FPS_MEDIUM_LOAD) PerfState.cpu = 'medium';
        else PerfState.cpu = 'normal';
        EventBus.emit(APS_EVENTS.PERFORMANCE, { fps: avg, cpu: PerfState.cpu });
    }
};

export const ResourceController = {
    init() {
        EventBus.on(APS_EVENTS.PERFORMANCE, data => {
            if (data.cpu === 'high') Scheduler.scale = THRESHOLDS.SCHEDULER_SCALE_HIGH;
            else if (data.cpu === 'medium') Scheduler.scale = THRESHOLDS.SCHEDULER_SCALE_MEDIUM;
            else Scheduler.scale = THRESHOLDS.SCHEDULER_SCALE_NORMAL;
        });
    }
};

export const HealthMonitor = {
    check() { return RuntimeMonitor.report(); },
    start() {
        Scheduler.register('health', () => {
            if (!Telemetry.enabled) return;
            const stats = this.check();
            EventBus.emit(APS_EVENTS.HEALTH, stats);
        }, () => getConfig().health.interval, 1, { backgroundSkip: true });

        EventBus.on(APS_EVENTS.HEALTH, stats => {
            Telemetry.push({
                type: 'health',
                fps: stats.fps, cpu: stats.cpu,
                mediaCount: stats.mediaCount,
                errors: stats.errors, lifecycle: stats.lifecycle
            });
        });
    }
};

export const RuntimeMonitor = {
    stats: { registered: 0, recoveries: 0, success: 0, failed: 0, errors: 0, escalations: 0 },

    init() {
        MediaStore.subscribe(APS_EVENTS.INSTANCE_ADDED, () => {
            this.stats.registered++;
        }, { scope: 'internal', priority: 10 });
        EventBus.on(APS_EVENTS.RECOVERY_SUCCESS, () => { this.stats.success++; });
        EventBus.on(APS_EVENTS.RECOVERY_FAILED, () => { this.stats.failed++; });
        MediaStore.subscribe(APS_EVENTS.STATE_CHANGE, ({ to }) => {
            if (to === MEDIA_STATE.RECOVERING) this.stats.recoveries++;
        }, { scope: 'internal', priority: 10 });
        EventBus.on(APS_EVENTS.RECOVERY_ESCALATE, () => { this.stats.escalations++; });
    },

    report() {
        const active = MediaStore.getActive();
        let mem = 0;
        try { mem = performance.memory ? performance.memory.usedJSHeapSize : 0; } catch (_) {}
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
            clockDrift: Clock.drift(),
            memory: mem,
            learningDirty: LearningEngine.dirtyCount
        };
    }
};
