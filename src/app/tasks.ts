import { OverlayCleaner } from '../platform/controls.ts';
import { SitePluginRegistry } from '../platform/adapters.ts';
import { BackgroundShield, WakeLockManager } from '../platform/background.ts';
import { LIMITS, getConfig } from '../core/config.ts';
import { APS, CONST, MEDIA_STATE } from '../core/primitives.ts';
import { DOMObserver, MediaScanner } from '../media/discovery.ts';
import { RecoveryDispatcher, RecoveryReason, enqueueRecovery } from '../recovery/dispatch.ts';
import { MediaStore } from '../core/events.ts';
import { PerformanceMonitor, RuntimeMonitor } from './monitoring.ts';
import { RuntimeState } from '../core/runtime.ts';
import { Scheduler } from '../core/scheduler.ts';
import { ScoringPipeline } from '../media/scoring.ts';
import { RecoveryStrategyRegistry } from '../recovery/strategies.ts';
import { HLSShield } from '../media/streams.ts';
import { Watchdog } from '../media/watchdog.ts';

export function syncActivity() {
    if (APS.destroyed) return;
    const cfg = getConfig();
    const active = MediaStore.list().some(
        (ins) =>
            !ins.userPaused &&
            !ins.media.error &&
            ins.played &&
            (ins.media.ended
                ? cfg.recovery.recoverEnded
                : !ins.media.paused ||
                  ins.state === MEDIA_STATE.RECOVERING ||
                  ins.state === MEDIA_STATE.PAUSED_AUTO)
    );
    RuntimeState.playbackActive = active && cfg.recovery.enabled;
    Scheduler.setActivity(MediaStore.size > 0, active);
    if (active && cfg.background.enabled && cfg.recovery.enabled) BackgroundShield.start();
    else if (BackgroundShield.active) BackgroundShield.stop();
    if (active) WakeLockManager.monitor();
    else {
        WakeLockManager.release();
        OverlayCleaner.restore();
    }
}

function sweep() {
    if (!getConfig().recovery.enabled) return;
    MediaStore.forEach((ins) => {
        const ended = ins.media.ended && getConfig().recovery.recoverEnded;
        if ((ended || ins.state === MEDIA_STATE.PAUSED_AUTO) && !RecoveryDispatcher.isInflight(ins.media))
            enqueueRecovery(ins, RecoveryReason.AUTO_PAUSE);
    });
}

export function registerTasks() {
    const active = { activeOnly: true };
    const foreground = { activeOnly: true, backgroundSkip: true };
    const media = { mediaOnly: true, backgroundSkip: true };
    Scheduler.register(
        'scan',
        () => MediaScanner.scan(),
        () => (MediaStore.size ? getConfig().scanner.interval : getConfig().scanner.idleInterval),
        1,
        { backgroundSkip: true }
    );
    Scheduler.register(
        'cleanup',
        () => DOMObserver.prune(),
        () => getConfig().scanner.gcInterval,
        2
    );
    Scheduler.register(
        'watchdog',
        () => Watchdog.sweepAll(),
        () => getConfig().watchdog.interval,
        10,
        { ...active, enabled: () => getConfig().watchdog.enabled }
    );
    Scheduler.register(
        'score-incremental',
        () => ScoringPipeline.evaluateIncremental(),
        CONST.SCORE_INCREMENTAL_INTERVAL,
        6,
        media
    );
    Scheduler.register(
        'score-full',
        () => ScoringPipeline.evaluateFull(),
        CONST.SCORE_FULL_INTERVAL,
        3,
        media
    );
    Scheduler.register(
        'recovery-sweep',
        sweep,
        () => SitePluginRegistry.config.interval || getConfig().recovery.interval,
        8,
        { ...active, enabled: () => getConfig().recovery.enabled }
    );
    Scheduler.register(
        'strategy-reweight',
        () => RecoveryStrategyRegistry.reweight(),
        CONST.STRATEGY_REWEIGHT_INTERVAL,
        1,
        { ...foreground, enabled: () => getConfig().learning.enabled }
    );
    Scheduler.register('wake-monitor', () => WakeLockManager.monitor(), CONST.WAKE_MONITOR_INTERVAL, 3, {
        ...foreground,
        enabled: () => getConfig().background.lock && !!navigator.wakeLock,
    });
    Scheduler.register(
        'stream-monitor',
        () => {
            if (getConfig().recovery.enabled)
                MediaStore.forEach((ins) => {
                    if (ins._hlsActive) HLSShield.check(ins);
                });
        },
        () => getConfig().hls.checkInterval,
        5,
        {
            ...active,
            enabled: () =>
                getConfig().recovery.enabled &&
                getConfig().hls.enabled &&
                getConfig().stream.mse &&
                getConfig().stream.hls,
        }
    );
    Scheduler.register(
        'cache-prune',
        () => RuntimeState.pruneCaches(),
        LIMITS.CACHE_PRUNE_INTERVAL,
        0,
        media
    );
    Scheduler.register('performance', () => PerformanceMonitor.measure(), CONST.PERF_MONITOR_INTERVAL, 2, {
        ...foreground,
        enabled: () => getConfig().scheduler.fps,
    });
    Scheduler.register(
        'health',
        () => RuntimeMonitor.sampleHealth(),
        () => getConfig().health.interval,
        0,
        { ...active, enabled: () => getConfig().telemetry.enabled }
    );
    Scheduler.register(
        'utilities',
        () => {
            const { unlockScroll, hideOverlay } = getConfig().utility;
            if (unlockScroll) OverlayCleaner.unlockScroll();
            if (hideOverlay) OverlayCleaner.clean();
        },
        CONST.UTILITY_CLEAN_INTERVAL,
        1,
        { ...foreground, enabled: () => getConfig().utility.hideOverlay || getConfig().utility.unlockScroll }
    );
}
