import { CONST, deepFreeze } from './core.js';

export const LIMITS = deepFreeze({
    OVERLAY_AREA_MIN:0.3, OVERLAY_AREA_MAX:0.95, SILENT_AUDIO_GAIN:0.0001,
    PAUSE_HISTORY_MAX:30, TELEMETRY_RECOVERY_SAMPLES:50,
    CONTAINER_DEPTH_MAX:6, PLAYER_CLASS_DEPTH:5,
    TRUSTED_RULE_DOMAINS:['github.com','greasyfork.org','raw.githubusercontent.com'],
    BUFFER_PREDICTOR_SAMPLES:20, BUFFER_PREDICTOR_LOW:3,
    EVENTBUS_QUEUE_MAX:200,
    SCHEDULER_TICK_BUDGET_MS:4,
    HLS_MAX_SCHEDULE_COUNT:500, BRIDGE_PROTOCOL_VERSION:3,
    RECOVERY_MAX_CONCURRENT:3, CACHE_PRUNE_INTERVAL:60000,
    MSE_EMPTIED_GRACE_MULT:10
});

export const DEFAULTS = deepFreeze({
    debug: false,
    recovery: {
        enabled:true, retry:3, interval:5000, timeout:15000,
        mutedFallback:true, recoverEnded:false,
        strategyChain:['adapter','drm','seek','muted','native'],
        maxBackoff:60000, recoveringTimeout:35000, maxLevel:5, confidence:0.72, verifyDelay:800, delay:300
    },
    watchdog: { enabled:true, interval:5000, timeout:12000, epsilon:0.01, stall:10000 },
    scheduler: { foreground:1000, background:3000, priorityBoost:true, adaptive:true, fps:true, idleMultiplier:3, highLoadThreshold:0.85 },
    scanner: { interval:30000, idleInterval:180000, shadow:true, iframe:true, chunk:100, delay:20, maxNodes:1000, throttle:15000, gcInterval:30000 },
    intent: { threshold:0.35, history:120, timeout:1500, decay:5000, adaptiveWeight:true, adaptLearningRate:0.05, adaptMinWeight:0.05, adaptMaxWeight:0.5, adaptCooldown:30000, multiPauseWindow:30000, multiPauseCount:2, minThreshold:0.2 },
    shield: { visibility:true, focus:true, rate:true, stopPropagation:'passive', fakeVisibility:true, fakeFocus:true },
    background: { enabled:true, worker:true, workerPing:3000, silentAudio:true, navigatorLock:true, lock:true },
    learning: { enabled:true, storage:'APS23_LEARNING', maxSites:50, ttlDays:30, writeDebounce:500 },
    strategy: { enabled:true, storageKey:'APS23_RULES' },
    mediaSession: true,
    utility: { unlockScroll:true, hideOverlay:false },
    bridge: { enabled:true, veto:true, cspFallback:true },
    hls: { enabled:true, bufferThreshold:2, checkInterval:3000, nudge:0.5 },
    eme: { enabled:true },
    stream: { mse:true, hls:true, eme:true },
    antiDetect: { enabled:true, randomIds:true, stealth:'basic', stealthReapply:60000 },
    perf: { adaptive:true, foregroundMultiplier:1, backgroundMultiplier:2 },
    circuitBreaker: { maxErrors:50, windowMs:60000, cooldownMs:30000 },
    telemetry: { enabled:false, bufferSize:500 },
    filters: { blacklist:[], whitelist:[], maxManaged:15 },
    limits: { historyLength:50, pauseLogLimit:100, containerCacheTtl:30000, visibilityCacheTtl:500, cacheMaxSize:300 },
    timing: { evaluateDelayAdd:300, evaluateDelayRemove:50, recoverDelay:200, recoverDelayBridge:100, muteRestore:1000, paranoidDelete:5000, emptiedGrace:200 },
    shadow: { maxDepth:6 },
    health: { interval:10000 }
});

// Configuration has two levels. Copy only the sections touched by a patch.
// Arrays belong to the snapshot and can never alias a caller's mutable values.
export const ConfigStore = {
    _schemaVersion: 1,
    _overrides: {},
    _snapshot: DEFAULTS,
    _dirtyPaths: new Set(),
    _version: 0,

    get() { return this._snapshot; },
    get version() { return this._version; },
    get dirtyPaths() { return [...this._dirtyPaths]; },

    patch(patch) {
        const next = { ...this._snapshot };
        for (const [section, values] of Object.entries(patch)) {
            this._dirtyPaths.add(section);
            if (typeof DEFAULTS[section] !== 'object') {
                next[section] = this._overrides[section] = values;
                continue;
            }

            const changes = {};
            for (const [key, value] of Object.entries(values)) {
                changes[key] = Array.isArray(value) ? [...value] : value;
                this._dirtyPaths.add(section + '.' + key);
            }
            this._overrides[section] = { ...this._overrides[section], ...changes };
            next[section] = { ...next[section], ...changes };
        }
        this._version++;
        return this._snapshot = deepFreeze(next);
    },

    resetPath(path) {
        const [section, key, ...extra] = path.split('.');
        if (extra.length || !Object.hasOwn(this._overrides, section)) return this.get();
        let value = DEFAULTS[section];
        if (key === undefined) {
            delete this._overrides[section];
        } else {
            const overrides = this._overrides[section];
            if (typeof overrides !== 'object' || !Object.hasOwn(overrides, key)) return this.get();
            delete overrides[key];
            value = { ...value, ...overrides };
        }
        this._dirtyPaths.add(path);
        this._version++;
        return this._snapshot = deepFreeze({ ...this._snapshot, [section]: value });
    },

    reset() {
        this._overrides = {};
        this._dirtyPaths.clear();
        this._version++;
        return this._snapshot = DEFAULTS;
    }
};

export function getConfig() { return ConfigStore.get(); }

export const ConfigValidator = {
    _rules: {
        'learning.maxSites':          { min: 1, max: 1000, integer: true },
        'learning.ttlDays':           { min: 1, max: 3650 },
        'limits.pauseLogLimit':       { min: 1, max: 10000, integer: true },
        'limits.cacheMaxSize':        { min: 1, max: 10000, integer: true },
        'intent.minThreshold':        { max: 1 },
        'intent.decay':               { min: 1 },
        'intent.adaptLearningRate':   { max: 1 },
        'intent.adaptMaxWeight':      { min: 0.01, max: 1 },
        'intent.adaptMinWeight':      { max: 1 },
        'scheduler.highLoadThreshold':{ max: 1 },
        'recovery.retry':              { min: 1, max: 20, integer: true },
        'recovery.interval':           { min: 1000, max: 120000 },
        'recovery.timeout':            { min: 1000, max: 60000 },
        'recovery.maxBackoff':         { min: 5000, max: 300000 },
        'recovery.recoveringTimeout':  { min: 5000, max: 120000 },
        'recovery.maxLevel':           { min: 1, max: 10, integer: true },
        'recovery.confidence':         { min: 0, max: 1 },
        'recovery.verifyDelay':        { min: 0, max: 10000 },
        'watchdog.interval':           { min: 1000, max: 60000 },
        'watchdog.timeout':            { min: 2000, max: 60000 },
        'scheduler.foreground':        { min: 100, max: 10000 },
        'scheduler.background':        { min: 500, max: 30000 },
        'scanner.interval':            { min: 2000, max: 300000 },
        'scanner.chunk':               { min: 1, max: 5000, integer: true },
        'scanner.delay':               { min: 0 },
        'scanner.idleInterval':        { min: 100 },
        'scanner.gcInterval':          { min: 100 },
        'hls.checkInterval':           { min: 100 },
        'perf.backgroundMultiplier':   { min: 0.1 },
        'perf.foregroundMultiplier':   { min: 0.1 },
        'limits.historyLength':        { min: 1, max: 10000, integer: true },
        'scanner.maxNodes':            { min: 50, max: 5000, integer: true },
        'intent.threshold':            { min: 0.05, max: 0.95 },
        'intent.history':              { min: 10, max: 500, integer: true },
        'intent.multiPauseCount':      { min: 1, max: 10, integer: true },
        'circuitBreaker.maxErrors':    { min: 5, max: 500, integer: true },
        'circuitBreaker.windowMs':     { min: 5000, max: 300000 },
        'circuitBreaker.cooldownMs':   { min: 5000, max: 300000 },
        'telemetry.bufferSize':        { min: 50, max: 5000, integer: true },
        'filters.maxManaged':          { min: 1, max: 50, integer: true },
        'shadow.maxDepth':             { min: 1, max: 12, integer: true },
        'health.interval':             { min: 2000, max: 120000 },
        'antiDetect.stealth':          { enum: ['none', 'basic', 'paranoid'] },
        'shield.stopPropagation':      { enum: ['passive', 'aggressive'] },
        'recovery.strategyChain':      { maxItemLength: CONST.CONFIG_STR_MAX_LEN },
        'filters.blacklist':           { maxItemLength: CONST.CONFIG_ARRAY_STR_MAX_LEN },
        'filters.whitelist':           { maxItemLength: CONST.CONFIG_ARRAY_STR_MAX_LEN }
    },

    validate(patch) {
        const errors = [];
        try {
            const value = this._read(patch, DEFAULTS, '', errors, new WeakSet());
            return { ok: !errors.length, errors, value };
        } catch {
            return { ok: false, errors: ['Unreadable configuration'] };
        }
    },

    _read(input, schema, path, errors, seen) {
        const rule = this._rules[path] || {};
        const invalid = message => errors.push((path || 'config') + ': ' + message);
        if (Array.isArray(schema)) {
            if (!Array.isArray(input) || input.length > 1000) return invalid('expected a bounded list');
            const items = Array.from(input);
            if (items.some(item => typeof item !== 'string' || item.length >= rule.maxItemLength))
                return invalid('expected short strings');
            return items;
        }
        if (typeof schema === 'object') {
            if (!input || Object.prototype.toString.call(input) !== '[object Object]' || seen.has(input))
                return invalid('expected a configuration object');
            seen.add(input);
            const copy = {};
            for (const key of Object.keys(input)) {
                if (!Object.hasOwn(schema, key)) { invalid('unknown key ' + key); continue; }
                const child = path ? path + '.' + key : key;
                copy[key] = this._read(input[key], schema[key], child, errors, seen);
            }
            seen.delete(input);
            return copy;
        }
        if (typeof input !== typeof schema) return invalid('expected ' + typeof schema);
        if (typeof input === 'number') {
            if (!Number.isFinite(input) || input < (rule.min ?? 0) || input > (rule.max ?? 2147483647))
                return invalid('number out of range');
            if (rule.integer && !Number.isInteger(input)) return invalid('expected integer');
        }
        if (typeof input === 'string' && (!input.trim() || input.length > CONST.CONFIG_STR_MAX_LEN ||
            (rule.enum && !rule.enum.includes(input)))) return invalid('unsupported value');
        return input;
    }
};

export const CONFIG_PERSIST_KEY = 'APS23_CONFIG';
