import { DEFAULTS, getConfig } from './config.js';
import { APS, CONST, Clock, THRESHOLDS } from './core.js';
import { Logger } from './runtime.js';

export const LearningEngine = {
    _CURRENT_VERSION: 7,
    storage: DEFAULTS.learning.storage,
    data: {},
    _saveTimer: null,
    _lastSaved: '',
    _dirtySites: new Set(),
    load() {
        this.storage = getConfig().learning.storage;
        this.data = {};
        this._dirtySites.clear();
        this._lastSaved = '';
        if (!getConfig().learning.enabled) return;
        try {
            this.data = JSON.parse(localStorage.getItem(this.storage)) || {};
            this._migrate();
        } catch (error) { Logger.trace('LearningEngine.load', error); this.data = {}; }
    },

    save() {
        if (APS.destroyed || !getConfig().learning.enabled) return;
        clearTimeout(this._saveTimer);
        this._saveTimer = setTimeout(() => this.flush(), getConfig().learning.writeDebounce);
    },

    flush() {
        clearTimeout(this._saveTimer);
        this._saveTimer = null;
        if (!this._dirtySites.size) return;
        try {
            this._prune();
            const json = JSON.stringify(this.data);
            if (json !== this._lastSaved) localStorage.setItem(this.storage, json);
            this._lastSaved = json;
            this._dirtySites.clear();
        } catch (error) { Logger.trace('LearningEngine.save', error); }
    },

    _migrate() {
        if (!this.data._meta) {
            this.data = { _meta: { version: this._CURRENT_VERSION, updated: Clock.wall() } };
            return;
        }
        const ver = this.data._meta.version || 0;
        if (ver < this._CURRENT_VERSION) {
            if (ver < 5) {
                this.data = { _meta: { version: this._CURRENT_VERSION, updated: Clock.wall() } };
                Logger.log('LearningEngine: migrated from v' + ver + ' (data reset)');
            } else {
                this.data._meta.version = this._CURRENT_VERSION;
                this.data._meta.updated = Clock.wall();
            }
        }
    },

    _prune() {
        const cfg = getConfig().learning;
        const sites = Object.keys(this.data).filter(k => k !== '_meta');
        const triggerCount = Math.ceil(cfg.maxSites * THRESHOLDS.LEARNING_PRUNE_TRIGGER);
        if (sites.length <= triggerCount) return;
        const cutoff = Clock.wall() - cfg.ttlDays * CONST.MS_PER_DAY;
        for (const s of sites) {
            if ((this.data[s]._lastAccess ?? 0) < cutoff) delete this.data[s];
        }
        const remaining = Object.keys(this.data).filter(k => k !== '_meta');
        if (remaining.length > cfg.maxSites) {
            remaining.sort((a, b) =>
                (this.data[a]._lastAccess ?? 0) - (this.data[b]._lastAccess ?? 0));
            remaining.slice(0, remaining.length - cfg.maxSites)
                .forEach(s => delete this.data[s]);
        }
    },

    record(site, reason, result) {
        if (!getConfig().learning.enabled) return;
        if (!this.data[site]) this.data[site] = { _lastAccess: Clock.wall() };
        if (!this.data[site][reason])
            this.data[site][reason] = { success: 0, failed: 0, lastFail: 0 };
        if (result) this.data[site][reason].success++;
        else {
            this.data[site][reason].failed++;
            this.data[site][reason].lastFail = Clock.wall();
        }
        this.data[site]._lastAccess = Clock.wall();
        this._dirtySites.add(site);
        this.save();
    },

    shouldRecover(site, reason) {
        const item = this.data?.[site]?.[reason];
        if (!item) return true;
        if (item.lastFail && Clock.wall() - item.lastFail > CONST.LEARNING_FAIL_EXPIRY_DAYS * CONST.MS_PER_DAY) {
            delete this.data[site][reason]; this._dirtySites.add(site); this.save(); return true;
        }
        return item.success >= item.failed;
    },

    recordStrategy(site, name, success) {
        if (!getConfig().learning.enabled) return;
        const key = 'strat:' + name;
        if (!this.data[site]) this.data[site] = { _lastAccess: Clock.wall() };
        if (!this.data[site][key]) this.data[site][key] = { success: 0, failed: 0 };
        if (success) this.data[site][key].success++;
        else this.data[site][key].failed++;
        this.data[site]._lastAccess = Clock.wall();
        this._dirtySites.add(site);
        this.save();
    },

    strategySuccessRate(site, name) {
        const item = this.data?.[site]?.['strat:' + name];
        if (!item) return CONST.NEUTRAL_CONFIDENCE;
        const total = item.success + item.failed;
        return total === 0 ? CONST.NEUTRAL_CONFIDENCE : item.success / total;
    },

    confidence(site, reason) {
        const item = this.data?.[site]?.[reason];
        if (!item) return CONST.NEUTRAL_CONFIDENCE;
        return (item.success + 1) / (item.success + item.failed + 2);
    },

    getWeights(site) { return this.data?.[site]?._weights || null; },
    setWeights(site, weights) {
        if (!getConfig().learning.enabled) return;
        if (!this.data[site]) this.data[site] = { _lastAccess: Clock.wall() };
        this.data[site]._weights = weights;
        this.data[site]._lastAccess = Clock.wall();
        this._dirtySites.add(site);
        this.save();
    },

    get dirtyCount() { return this._dirtySites.size; }
};
