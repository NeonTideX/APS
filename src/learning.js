import { DEFAULTS, getConfig } from './config.js';
import { APS, CONST, Clock, THRESHOLDS } from './core.js';
import { Logger } from './runtime.js';

const VERSION = 7;
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : 0;

function readSite(raw) {
    const site = Object.create(null);
    site._lastAccess = count(raw._lastAccess);
    for (const [key, value] of Object.entries(raw)) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
        if (key === '_weights') {
            site._weights = Object.fromEntries(Object.entries(value).filter(([, n]) => Number.isFinite(n)));
        } else if (!key.startsWith('_') && key.length <= 160) {
            site[key] = { success: count(value.success), failed: count(value.failed), lastFail: count(value.lastFail) };
        }
    }
    return site;
}

export const LearningEngine = {
    storage: DEFAULTS.learning.storage,
    data: Object.create(null),
    _saveTimer: null,
    _dirtySites: new Set(),

    load() {
        clearTimeout(this._saveTimer);
        this._saveTimer = null;
        const cfg = getConfig().learning;
        this.storage = cfg.storage;
        this.data = Object.create(null);
        this._dirtySites.clear();
        if (!cfg.enabled) return;
        try {
            const raw = JSON.parse(localStorage.getItem(this.storage));
            if (!raw || !(raw._meta?.version >= 5 && raw._meta.version <= VERSION)) return;
            for (const [site, record] of Object.entries(raw)) {
                if (site !== '_meta' && record && typeof record === 'object')
                    this.data[site] = readSite(record);
            }
            this._prune();
        } catch (error) { Logger.trace('Learning unavailable', error); }
    },

    _prune() {
        const { ttlDays, maxSites } = getConfig().learning;
        const cutoff = Clock.wall() - ttlDays * CONST.MS_PER_DAY;
        const names = Object.keys(this.data).sort((a, b) => this.data[b]._lastAccess - this.data[a]._lastAccess);
        names.forEach((site, index) => {
            if (index >= maxSites || this.data[site]._lastAccess < cutoff) delete this.data[site];
        });
    },

    _touch(site) {
        const record = this.data[site] ??= Object.create(null);
        record._lastAccess = Clock.wall();
        this._dirtySites.add(site);
        if (this._saveTimer === null)
            this._saveTimer = setTimeout(() => this.flush(), getConfig().learning.writeDebounce);
        return record;
    },

    flush() {
        clearTimeout(this._saveTimer);
        this._saveTimer = null;
        if (!this._dirtySites.size) return;
        try {
            this._prune();
            const _meta = { version: VERSION, updated: Clock.wall() };
            localStorage.setItem(this.storage, JSON.stringify({ ...this.data, _meta }));
            this._dirtySites.clear();
        } catch (error) { Logger.trace('Learning storage unavailable', error); }
    },

    record(site, key, success) {
        if (APS.destroyed || !getConfig().learning.enabled) return;
        const item = this._touch(site)[key] ??= { success: 0, failed: 0, lastFail: 0 };
        if (success) item.success++;
        else { item.failed++; item.lastFail = Clock.wall(); }
    },
    recordStrategy(site, name, success) { this.record(site, 'strat:' + name, success); },

    shouldRecover(site, reason) {
        if (!getConfig().learning.enabled) return true;
        const item = this.data[site]?.[reason];
        if (!item || item.failed < 3 || !item.lastFail) return true;
        // Allow a new probe after backoff. A skipped probe never moves lastFail.
        return this.confidence(site, reason) >= THRESHOLDS.LOW_CONFIDENCE_BLOCK ||
            Clock.wall() - item.lastFail >= getConfig().recovery.maxBackoff;
    },

    confidence(site, key) {
        const item = this.data[site]?.[key];
        if (!item || !getConfig().learning.enabled) return CONST.NEUTRAL_CONFIDENCE;
        if (item.lastFail && Clock.wall() - item.lastFail > CONST.LEARNING_FAIL_EXPIRY_DAYS * CONST.MS_PER_DAY) {
            delete this._touch(site)[key];
            return CONST.NEUTRAL_CONFIDENCE;
        }
        return (item.success + 1) / (item.success + item.failed + 2);
    },
    strategySuccessRate(site, name) { return this.confidence(site, 'strat:' + name); },
    getWeights(site) { return this.data[site]?._weights || null; },
    setWeights(site, weights) {
        if (!APS.destroyed && getConfig().learning.enabled)
            this._touch(site)._weights = weights ? { ...weights } : null;
    },
    get dirtyCount() { return this._dirtySites.size; }
};
