import { SitePluginRegistry } from './adapters.js';
import { BackgroundShield } from './background.js';
import { PageBridge } from './bridge.js';
import { CONFIG_PERSIST_KEY, ConfigStore, ConfigValidator, getConfig } from './config.js';
import { MediaSessionAdapter, OverlayCleaner } from './controls.js';
import { APS, APS_EVENTS } from './core.js';
import { DOMObserver, MediaScanner } from './discovery.js';
import { RecoveryDispatcher, recoverAll } from './dispatch.js';
import { Assert, EventBus, MediaStore } from './events.js';
import { LearningEngine } from './learning.js';
import { MediaRegistry } from './playback.js';
import { Logger, Utils } from './runtime.js';
import { Scheduler } from './scheduler.js';
import { ActiveMedia, IntentEngine, ScoringPipeline } from './scoring.js';
import { PauseAnalyzer } from './state.js';
import { RecoveryStrategyRegistry } from './strategies.js';
import { HLSShield, StreamEngine } from './streams.js';
import { syncActivity } from './tasks.js';
import { Telemetry } from './telemetry.js';

function resizeHistories() {
    const { limits, intent } = getConfig();
    ActiveMedia.history = ActiveMedia.history.resize(intent.history);
    PauseAnalyzer._ring = PauseAnalyzer._ring.resize(limits.pauseLogLimit);
    MediaStore.forEach(ins => { ins.historyRing = ins.historyRing.resize(limits.historyLength); });
}

export function restoreSettings() {
    try {
        const saved = JSON.parse(localStorage.getItem(CONFIG_PERSIST_KEY));
        if (!saved) return;
        const result = ConfigValidator.validate(saved.overrides ?? saved);
        if (!result.ok) return Logger.warn('Ignored invalid settings', result.errors);
        ConfigStore.patch(result.value);
        resizeHistories();
    } catch (error) { Logger.trace('Settings unavailable', error); }
}

const intervals = {
    recovery: ['recovery-sweep'], watchdog: ['watchdog'],
    scanner: ['scan', 'cleanup'], hls: ['stream-monitor'], health: ['health']
};

function applyChange(previous, patch) {
    const next = getConfig();
    const changed = key => previous[key] !== next[key];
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
    if (previous.bridge.enabled !== next.bridge.enabled ||
        previous.shield.fakeVisibility !== next.shield.fakeVisibility ||
        previous.shield.fakeFocus !== next.shield.fakeFocus) {
        PageBridge.destroy();
        PageBridge.install();
        Utils.invalidateVisibility();
    }
    if (changed('stream') || changed('hls')) {
        MediaStore.forEach(ins => {
            StreamEngine.detect(ins);
            HLSShield.attach(ins);
        });
    }
    if (changed('mediaSession')) MediaSessionAdapter.update(MediaStore.getActive());
    if (changed('background')) BackgroundShield.stop();
    if (changed('utility')) OverlayCleaner.restore();
    if (changed('filters')) {
        const players = MediaStore.list().slice().sort((a, b) => b.score - a.score);
        let kept = 0;
        for (const { media } of players)
            if (!MediaRegistry.matches(media) || ++kept > next.filters.maxManaged) MediaRegistry.remove(media);
    }
    if (changed('scanner') || changed('shadow')) DOMObserver.reconfigure();
    if (changed('filters') || changed('scanner') || changed('shadow')) MediaScanner.scan(document, true);
    if (!next.recovery.enabled) RecoveryDispatcher.cancelAll();
    else if (!previous.recovery.enabled) recoverAll();
    for (const [section, ids] of Object.entries(intervals))
        if (changed(section)) for (const id of ids) Scheduler.reschedule(id);
    syncActivity();
    if (MediaStore.size && (changed('intent') || changed('learning') || changed('filters')))
        ScoringPipeline.scheduleFullEval();
    EventBus.emit(APS_EVENTS.CONFIG_CHANGED, patch);
}

export function resetConfigPath(path) {
    if (APS.destroyed || typeof path !== 'string') return;
    const previous = getConfig();
    if (ConfigStore.resetPath(path) !== previous) applyChange(previous, { reset: path });
}

export function configureRuntime(patch, { persist = false } = {}) {
    if (APS.destroyed) return { ok: false, errors: ['Runtime stopped'] };
    const result = ConfigValidator.validate(patch);
    if (!result.ok) return { ok: false, errors: result.errors };
    const previous = getConfig();
    ConfigStore.patch(result.value);
    applyChange(previous, result.value);
    if (persist) {
        try {
            localStorage.setItem(CONFIG_PERSIST_KEY, JSON.stringify({
                _schemaVersion: ConfigStore._schemaVersion, overrides: ConfigStore._overrides
            }));
        } catch { return { ok: false, errors: ['Applied in memory, storage unavailable'] }; }
    }
    return { ok: true };
}
