import { SitePluginRegistry } from '../platform/adapters.ts';
import { BackgroundShield } from '../platform/background.ts';
import { PageBridge } from '../platform/bridge.ts';
import { type Config, CONFIG_PERSIST_KEY, ConfigStore, ConfigValidator, getConfig } from '../core/config.ts';
import { MediaSessionAdapter, OverlayCleaner } from '../platform/controls.ts';
import { APS, APS_EVENTS } from '../core/primitives.ts';
import { DOMObserver, MediaScanner } from '../media/discovery.ts';
import { RecoveryDispatcher, recoverAll } from '../recovery/dispatch.ts';
import { Assert, EventBus, MediaStore } from '../core/events.ts';
import { LearningEngine } from '../recovery/learning.ts';
import { MediaRegistry } from '../media/playback.ts';
import { Logger, Utils } from '../core/runtime.ts';
import { Scheduler } from '../core/scheduler.ts';
import { ActiveMedia, IntentEngine, ScoringPipeline } from '../media/scoring.ts';
import { PauseAnalyzer } from '../media/state.ts';
import { RecoveryStrategyRegistry } from '../recovery/strategies.ts';
import { HLSShield, StreamEngine } from '../media/streams.ts';
import { syncActivity } from './tasks.ts';
import { Telemetry } from '../core/telemetry.ts';

function resizeHistories() {
    const { limits, intent } = getConfig();
    ActiveMedia.history = ActiveMedia.history.resize(intent.history);
    PauseAnalyzer._ring = PauseAnalyzer._ring.resize(limits.pauseLogLimit);
    MediaStore.forEach((ins) => {
        ins.historyRing = ins.historyRing.resize(limits.historyLength);
    });
}

export function restoreSettings() {
    try {
        const saved = JSON.parse(localStorage.getItem(CONFIG_PERSIST_KEY) ?? 'null');
        if (!saved) return;
        const result = ConfigValidator.validate(saved.overrides ?? saved);
        if (!result.ok) return Logger.warn('Ignored invalid settings', result.errors);
        ConfigStore.patch(result.value);
        resizeHistories();
    } catch (error) {
        Logger.trace('Settings unavailable', error);
    }
}

function applyChange(previous: Config, patch: unknown) {
    const next = getConfig();
    const changed = (key: keyof Config) => previous[key] !== next[key];
    if (changed('learning')) {
        LearningEngine.flush();
        LearningEngine.load();
    }
    if (changed('debug')) next.debug ? Assert.enable() : Assert.disable();
    if (changed('learning') || changed('intent')) IntentEngine.restoreWeights();
    if (changed('intent') || changed('limits')) resizeHistories();
    if (changed('telemetry')) Telemetry.resize();
    if (changed('strategy')) SitePluginRegistry.detect();
    if (previous.recovery.strategyChain !== next.recovery.strategyChain || changed('learning'))
        RecoveryStrategyRegistry.rebuild();
    if (
        previous.bridge.enabled !== next.bridge.enabled ||
        previous.shield.fakeVisibility !== next.shield.fakeVisibility ||
        previous.shield.fakeFocus !== next.shield.fakeFocus
    ) {
        PageBridge.destroy();
        PageBridge.install();
        Utils.invalidateVisibility();
    }
    if (changed('stream') || changed('hls')) {
        MediaStore.forEach((ins) => {
            StreamEngine.detect(ins);
            HLSShield.attach(ins);
        });
    }
    if (changed('mediaSession')) MediaSessionAdapter.update(MediaStore.getActive());
    if (changed('background')) BackgroundShield.stop();
    if (changed('utility')) OverlayCleaner.restore();
    if (changed('filters')) {
        const players = MediaStore.list()
            .slice()
            .sort((a, b) => b.score - a.score);
        let kept = 0;
        for (const { media } of players)
            if (!MediaRegistry.matches(media) || ++kept > next.filters.maxManaged)
                MediaRegistry.remove(media);
    }
    if (changed('scanner') || changed('shadow')) DOMObserver.reconfigure();
    if (changed('filters') || changed('scanner') || changed('shadow')) MediaScanner.scan(document, true);
    if (!next.recovery.enabled) RecoveryDispatcher.cancelAll();
    else if (!previous.recovery.enabled) recoverAll();
    Scheduler.refresh();
    syncActivity();
    if (MediaStore.size && (changed('intent') || changed('learning') || changed('filters')))
        ScoringPipeline.scheduleFullEval();
    EventBus.emit(APS_EVENTS.CONFIG_CHANGED, patch);
}

export function resetConfigPath(path: string) {
    if (APS.destroyed || typeof path !== 'string') return;
    const previous = getConfig();
    if (ConfigStore.resetPath(path) !== previous) applyChange(previous, { reset: path });
}

export function configureRuntime(patch: unknown, { persist = false } = {}) {
    if (APS.destroyed) return { ok: false, errors: ['Runtime stopped'] };
    const result = ConfigValidator.validate(patch);
    if (!result.ok) return { ok: false, errors: result.errors };
    const previous = getConfig();
    ConfigStore.patch(result.value);
    if (previous !== getConfig()) applyChange(previous, result.value);
    if (persist) {
        try {
            localStorage.setItem(
                CONFIG_PERSIST_KEY,
                JSON.stringify({
                    _schemaVersion: ConfigStore._schemaVersion,
                    overrides: ConfigStore.overridesForStorage,
                })
            );
        } catch {
            return { ok: false, errors: ['Applied in memory, storage unavailable'] };
        }
    }
    return { ok: true };
}
