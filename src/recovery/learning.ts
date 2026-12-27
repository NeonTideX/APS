import { isObject, type Timer, type Weights } from '../core/model.ts';
import { DEFAULTS, getConfig } from '../core/config.ts';
import { APS, CONST, Clock, THRESHOLDS } from '../core/primitives.ts';
import { Logger } from '../core/runtime.ts';

const VERSION = 7;
interface Outcome {
    success: number;
    failed: number;
    lastFail: number;
}
interface LearnedSite {
    lastAccess: number;
    weights: Record<string, number> | null;
    outcomes: Map<string, Outcome>;
}
const count = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : 0);
const empty = (): LearnedSite => ({ lastAccess: 0, weights: null, outcomes: new Map() });

function readSite(raw: Record<string, unknown>): LearnedSite {
    const site = empty();
    site.lastAccess = count(raw._lastAccess);
    for (const [key, value] of Object.entries(raw)) {
        if (!isObject(value)) continue;
        if (key === '_weights') {
            const entries = Object.entries(value).filter(
                (entry): entry is [string, number] =>
                    typeof entry[1] === 'number' && Number.isFinite(entry[1])
            );
            site.weights = Object.fromEntries(entries);
        } else if (!key.startsWith('_') && key.length <= 160) {
            site.outcomes.set(key, {
                success: count(value.success),
                failed: count(value.failed),
                lastFail: count(value.lastFail),
            });
        }
    }
    return site;
}

export const LearningEngine = {
    storage: DEFAULTS.learning.storage,
    sites: new Map<string, LearnedSite>(),
    get data(): Record<string, unknown> {
        // Keep the existing v7 wire format independent of the runtime model.
        return Object.fromEntries(
            [...this.sites].map(([key, row]) => [
                key,
                {
                    _lastAccess: row.lastAccess,
                    _weights: row.weights,
                    ...Object.fromEntries(row.outcomes),
                },
            ])
        );
    },
    _saveTimer: undefined as Timer | undefined,
    _dirtySites: new Set<string>(),

    load() {
        clearTimeout(this._saveTimer);
        this._saveTimer = undefined;
        const cfg = getConfig().learning;
        this.storage = cfg.storage;
        this.sites.clear();
        this._dirtySites.clear();
        if (!cfg.enabled) return;
        try {
            const raw: unknown = JSON.parse(localStorage.getItem(this.storage) ?? 'null');
            if (
                !isObject(raw) ||
                !isObject(raw._meta) ||
                count(raw._meta.version) < 5 ||
                count(raw._meta.version) > VERSION
            )
                return;
            for (const [site, record] of Object.entries(raw)) {
                if (site !== '_meta' && isObject(record)) this.sites.set(site, readSite(record));
            }
            this._prune();
        } catch (error) {
            Logger.trace('Learning unavailable', error);
        }
    },

    _prune() {
        const { ttlDays, maxSites } = getConfig().learning;
        const cutoff = Clock.wall() - ttlDays * CONST.MS_PER_DAY;
        const newest = [...this.sites].sort((a, b) => b[1].lastAccess - a[1].lastAccess);
        newest.forEach(([site, record], index) => {
            if (index >= maxSites || record.lastAccess < cutoff) this.sites.delete(site);
        });
    },
    _touch(site: string) {
        const record = this.sites.get(site) ?? empty();
        this.sites.set(site, record);
        record.lastAccess = Clock.wall();
        this._dirtySites.add(site);
        if (this._saveTimer === undefined)
            this._saveTimer = setTimeout(() => this.flush(), getConfig().learning.writeDebounce);
        return record;
    },

    flush() {
        clearTimeout(this._saveTimer);
        this._saveTimer = undefined;
        if (!this._dirtySites.size) return;
        try {
            this._prune();
            const _meta = { version: VERSION, updated: Clock.wall() };
            localStorage.setItem(this.storage, JSON.stringify({ ...this.data, _meta }));
            this._dirtySites.clear();
        } catch (error) {
            Logger.trace('Learning storage unavailable', error);
        }
    },

    record(site: string, key: string, success: boolean) {
        if (APS.destroyed || !getConfig().learning.enabled) return;
        const rows = this._touch(site).outcomes;
        const item = rows.get(key) ?? { success: 0, failed: 0, lastFail: 0 };
        rows.set(key, item);
        if (success) item.success++;
        else {
            item.failed++;
            item.lastFail = Clock.wall();
        }
    },
    recordStrategy(site: string, name: string, success: boolean) {
        this.record(site, 'strat:' + name, success);
    },

    shouldRecover(site: string, reason: string) {
        if (!getConfig().learning.enabled) return true;
        const item = this.sites.get(site)?.outcomes.get(reason);
        if (!item || item.failed < 3 || !item.lastFail) return true;
        // Allow a new probe after backoff. A skipped probe never moves lastFail.
        return (
            this.confidence(site, reason) >= THRESHOLDS.LOW_CONFIDENCE_BLOCK ||
            Clock.wall() - item.lastFail >= getConfig().recovery.maxBackoff
        );
    },

    confidence(site: string, key: string) {
        const item = this.sites.get(site)?.outcomes.get(key);
        if (!item || !getConfig().learning.enabled) return CONST.NEUTRAL_CONFIDENCE;
        if (
            item.lastFail &&
            Clock.wall() - item.lastFail > CONST.LEARNING_FAIL_EXPIRY_DAYS * CONST.MS_PER_DAY
        ) {
            this._touch(site).outcomes.delete(key);
            return CONST.NEUTRAL_CONFIDENCE;
        }
        return (item.success + 1) / (item.success + item.failed + 2);
    },
    strategySuccessRate(site: string, name: string) {
        return this.confidence(site, 'strat:' + name);
    },
    getWeights(site: string) {
        return this.sites.get(site)?.weights || null;
    },
    setWeights(site: string, weights: Weights | null) {
        if (!APS.destroyed && getConfig().learning.enabled)
            this._touch(site).weights = weights ? { ...weights } : null;
    },
    get dirtyCount() {
        return this._dirtySites.size;
    },
};
