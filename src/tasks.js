import { OverlayCleaner } from './controls.js';
import { SitePluginRegistry } from './adapters.js';
import { BackgroundShield, WakeLockManager } from './background.js';
import { LIMITS, getConfig } from './config.js';
import { APS, CONST, MEDIA_STATE } from './core.js';
import { DOMObserver, MediaScanner } from './discovery.js';
import { RecoveryDispatcher, RecoveryReason, enqueueRecovery } from './dispatch.js';
import { MediaStore } from './events.js';
import { PerformanceMonitor, RuntimeMonitor } from './monitoring.js';
import { RuntimeState } from './runtime.js';
import { Scheduler } from './scheduler.js';
import { ScoringPipeline } from './scoring.js';
import { RecoveryStrategyRegistry } from './strategies.js';
import { HLSShield } from './streams.js';
import { Watchdog } from './watchdog.js';

export function syncActivity() {
    if (APS.destroyed) return;
    const cfg = getConfig();
    const active = MediaStore.list().some(ins => !ins.userPaused && !ins.media.error &&
        ins.played && (ins.media.ended ? cfg.recovery.recoverEnded :
            !ins.media.paused || ins.state === MEDIA_STATE.RECOVERING || ins.state === MEDIA_STATE.PAUSED_AUTO));
    Scheduler.setActivity(MediaStore.size > 0, active);
    if (active && cfg.background.enabled && cfg.recovery.enabled) BackgroundShield.start();
    else if (BackgroundShield.active) BackgroundShield.stop();
    if (active) WakeLockManager.monitor();
    else { WakeLockManager.release(); OverlayCleaner.restore(); }
}

function sweep() {
    if (!getConfig().recovery.enabled) return;
    MediaStore.forEach(ins => {
        const ended = ins.media.ended && getConfig().recovery.recoverEnded;
        if ((ended || ins.state === MEDIA_STATE.PAUSED_AUTO) && !RecoveryDispatcher.isInflight(ins.media))
            enqueueRecovery(ins, RecoveryReason.AUTO_PAUSE);
    });
}

export function registerTasks() {
    const active = { activeOnly: true };
    const foreground = { activeOnly: true, backgroundSkip: true };
    const media = { mediaOnly: true, backgroundSkip: true };
    Scheduler.register('scan', () => MediaScanner.scan(),
        () => MediaStore.size ? getConfig().scanner.interval : getConfig().scanner.idleInterval,
        1, { backgroundSkip: true });
    Scheduler.register('cleanup', () => DOMObserver.prune(), () => getConfig().scanner.gcInterval, 2);
    Scheduler.register('watchdog', () => Watchdog.sweepAll(), () => getConfig().watchdog.interval, 10, active);
    Scheduler.register('score-incremental', () => ScoringPipeline.evaluateIncremental(),
        CONST.SCORE_INCREMENTAL_INTERVAL, 6, media);
    Scheduler.register('score-full', () => ScoringPipeline.evaluateFull(), CONST.SCORE_FULL_INTERVAL, 3, media);
    Scheduler.register('recovery-sweep', sweep,
        () => SitePluginRegistry.config.interval || getConfig().recovery.interval, 8, active);
    Scheduler.register('strategy-reweight', () => RecoveryStrategyRegistry.reweight(),
        CONST.STRATEGY_REWEIGHT_INTERVAL, 1, foreground);
    Scheduler.register('wake-monitor', () => WakeLockManager.monitor(), CONST.WAKE_MONITOR_INTERVAL, 3, foreground);
    Scheduler.register('stream-monitor', () => {
        if (getConfig().recovery.enabled)
            MediaStore.forEach(ins => { if (ins._hlsActive) HLSShield.check(ins); });
    }, () => getConfig().hls.checkInterval, 5, active);
    Scheduler.register('cache-prune', () => RuntimeState.pruneCaches(), LIMITS.CACHE_PRUNE_INTERVAL, 0, media);
    Scheduler.register('performance', () => PerformanceMonitor.measure(), CONST.PERF_MONITOR_INTERVAL, 2, foreground);
    Scheduler.register('health', () => RuntimeMonitor.sampleHealth(), () => getConfig().health.interval, 0, active);
    Scheduler.register('utilities', () => {
        const { unlockScroll, hideOverlay } = getConfig().utility;
        if (unlockScroll) OverlayCleaner.unlockScroll();
        if (hideOverlay) OverlayCleaner.clean();
    }, CONST.UTILITY_CLEAN_INTERVAL, 1, foreground);
}
