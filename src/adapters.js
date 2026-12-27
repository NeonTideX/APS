import { LIMITS, getConfig } from './config.js';
import { CONST, SafeRegex, THRESHOLDS } from './core.js';
import { Logger, Native, Utils } from './runtime.js';

const PLUGIN_BEHAVIORS = {
    hidePauseOverlay(selector) {
        const o = document.querySelector(selector);
        if (o) o.style.display = 'none';
    },
    clickSelector(selector) {
        document.querySelector(selector)?.click();
    }
};

export const SitePluginRegistry = {
    _plugins: [],
    _active: null,
    _cache: new WeakMap(),
    _storageKey: null,
    _pluginsDirty: true,
    _custom: null,
    _builtins: [
        {
            name: 'YouTube', version: 3, hosts: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
            config: { interval: 2000, retry: 5, protectRate: true },
            detect() {
                let s = 0;
                if (window.yt) s += 50;
                if (document.querySelector('.ytp-player-content,#movie_player')) s += 50;
                return s;
            },
            onPause(ins, cause) { return cause === 'ad' ? 'allow' : 'veto'; },
            onResume() { PLUGIN_BEHAVIORS.hidePauseOverlay('.ytp-pause-overlay'); },
            recover(ins) {
                Utils.safe(() => {
                    if (ins.media.playbackRate === 0) ins.media.playbackRate = 1;
                    PLUGIN_BEHAVIORS.hidePauseOverlay('.ytp-pause-overlay');
                }, 'yt-recover');
                return Native.media.play.call(ins.media);
            },
        },
        {
            name: 'Bilibili', version: 2, hosts: ['bilibili.com', 'b23.tv'],
            config: { interval: 2500, retry: 3, protectRate: true },
            detect() {
                let s = 0;
                if (document.querySelector('.bpx-player-container')) s += 80;
                if (window.player) s += 20;
                return s;
            },
            recover(ins) {
                Utils.safe(() => { PLUGIN_BEHAVIORS.clickSelector('.bilibili-player-dialog button'); }, 'bili-recover');
                return Native.media.play.call(ins.media);
            }
        },
        {
            name: 'Netflix', version: 2, hosts: ['netflix.com'],
            config: { interval: 5000, retry: 2, protectRate: false },
            detect() { return document.querySelector('[data-uia="video-container"]') ? 100 : 0; },
            onPause(ins, cause) { return cause === 'idle_timer' ? 'recover' : 'veto'; },
            recover(ins) {
                Utils.safe(() => { PLUGIN_BEHAVIORS.clickSelector('[data-uia="play-button"]'); }, 'nfx-recover');
                return Native.media.play.call(ins.media);
            }
        },
        {
            name: 'Twitch', version: 1, hosts: ['twitch.tv'],
            config: { interval: 2000, retry: 3, protectRate: true },
            detect() { return document.querySelector('[data-a-target="player"]') ? 100 : 0; },
            recover(ins) {
                Utils.safe(() => { PLUGIN_BEHAVIORS.clickSelector('[data-a-target="player-play-pause-button"]'); }, 'tw-recover');
                return Native.media.play.call(ins.media);
            }
        },
        {
            name: 'Coursera', version: 1, hosts: ['coursera.org'],
            config: { interval: 3000, retry: 3, protectRate: true },
            detect() { return document.querySelector('[data-testid="still-watching-modal"]') ? 100 : 50; },
            onPause(ins, cause) { return cause === 'idle_timer' ? 'recover' : 'veto'; },
            recover(ins) {
                Utils.safe(() => {
                    const d = document.querySelector('[data-testid="still-watching-modal"]');
                    if (d) d.querySelector('button')?.click();
                }, 'csr-recover');
                return Native.media.play.call(ins.media);
            }
        },
        ...[
            ['VideoJS', 'videojs', 90], ['JWPlayer', 'jwplayer', 90],
            ['Plyr', 'Plyr', 85, '.plyr'], ['HLS.js', 'Hls', 70],
            ['Shaka', 'shaka', 80], ['DASH.js', 'dashjs', 70]
        ].map(([name, global, score, selector]) => ({
            name, version: 1, match: '.',
            detect: () => (window[global] || (selector && document.querySelector(selector))) ? score : 0,
            recover: ins => Native.safePlay(ins.media)
        })),
        { name: 'Default',  version: 1, match: '.', config: { protectRate: true }, detect() { return 1; }, recover(ins) { return Native.media.play.call(ins.media); } }
    ],

    _loadCustom() {
        try {
            const parsed = JSON.parse(localStorage.getItem(this._storageKey));
            const rules = Array.isArray(parsed) ? parsed : parsed?.rules;
            if (Array.isArray(rules)) return rules.filter(rule => PluginHotReload._validateRuleShape(rule));
        } catch (error) { Logger.trace('Rules unavailable', error); }
        return [];
    },

    _buildPlugins() {
        const { storageKey } = getConfig().strategy;
        if (storageKey !== this._storageKey) {
            this._storageKey = storageKey;
            this._custom = null;
            this.invalidate();
        }
        if (!this._pluginsDirty) return;
        const map = new Map();
        for (const p of this._builtins) map.set(p.name, p);
        if (!this._custom) this._custom = new Map(this._loadCustom().map(rule => [rule.name, rule]));
        for (const p of this._custom.values()) {
            const ex = map.get(p.name);
            if (!ex || (p.version || 0) >= (ex.version || 0)) map.set(p.name, p);
        }
        this._plugins = [...map.values()];
        this._pluginsDirty = false;
    },

    invalidate() { this._pluginsDirty = true; this._cache = new WeakMap(); },
    forget(media) { this._cache.delete(media); },

    detect() {
        this._buildPlugins();
        const host = location.hostname.toLowerCase();
        const target = host + location.pathname;
        const previous = this._active;
        this._active = getConfig().strategy.enabled && this._plugins.find(plugin =>
            plugin.hosts ? plugin.hosts.some(domain => host === domain || host.endsWith('.' + domain)) :
                this._custom.get(plugin.name) === plugin && SafeRegex.test(plugin.match, target));
        if (!this._active) this._active = this._builtins.at(-1);
        if (this._active !== previous) this._cache = new WeakMap();
        this._location = target;
    },

    get config() {
        if (!this._active || (this._location && this._location !== location.hostname + location.pathname)) this.detect();
        return this._active.config || {};
    },
    get activeName() { return this._active?.name || 'unknown'; },

    detectAdapter(ins) {
        if (this._location !== location.hostname + location.pathname) this.detect();
        if (!getConfig().strategy.enabled) return this._builtins.at(-1);
        const cached = this._cache.get(ins.media);
        if (cached) return cached;
        let best = this._active;
        let bestScore = this._custom?.get(best?.name) === best ? Infinity : best.hosts ? 1 : -1;
        for (const plugin of this._plugins) {
            try {
                if (plugin.match !== '.' && plugin !== this._active) continue;
                if (typeof plugin.detect !== 'function') continue;
                const s = plugin.detect();
                if (s > bestScore && s > 0) { bestScore = s; best = plugin; }
            } catch (e) { Logger.trace('detectAdapter', e); }
        }
        this._cache.set(ins.media, best);
        Utils.safe(() => best.init?.(ins), 'plugin-init:' + best.name);
        Logger.log('adapter →', best.name);
        return best;
    },

    recover(ins) {
        const adapter = this.detectAdapter(ins);
        return Utils.safe(() => adapter.recover?.(ins), 'plugin-recover:' + adapter.name);
    }
};

export const PluginLifecycle = {
    notifyPause(ins, cause) {
        const adapter = SitePluginRegistry.detectAdapter(ins);
        if (typeof adapter.onPause === 'function') {
            try { return adapter.onPause(ins, cause); }
            catch (e) { Logger.trace('onPause', e); return 'veto'; }
        }
        return 'veto';
    },
    notifyResume(ins) {
        const adapter = SitePluginRegistry.detectAdapter(ins);
        Utils.safe(() => adapter.onResume?.(ins), 'plugin-resume:' + adapter.name);
    },
    disposeAll() {
        for (const p of SitePluginRegistry._plugins) {
            Utils.safe(() => p.dispose?.(), 'plugin-dispose:' + p.name);
        }
    }
};

export const PlayerDOMUtils = {
    getContainer(media) {
        if (!media) return null;
        try {
            let el = media.parentElement;
            for (let i = 0; i < LIMITS.PLAYER_CLASS_DEPTH && el; i++) {
                const cls = (el.className || '').toString().toLowerCase();
                const id = (el.id || '').toLowerCase();
                if (cls.match(/player|video-wrap|player-container|video-player/) ||
                    id.match(/player|video/)) return el;
                el = el.parentElement;
            }
        } catch (e) { Logger.trace('getContainer', e); }
        return null;
    },
    hasCustomControls(media) {
        const container = this.getContainer(media);
        if (!container) return false;
        try {
            return !!container.querySelector('[class*="control"],[class*="toolbar"],[data-control]');
        } catch (_) { return false; }
    }
};

const _RULE_DANGEROUS_PATTERNS = [
    /eval\s*\(/, /new\s+Function/, /__proto__/, /constructor\s*\[/,
    /Reflect\.construct/, /globalThis\s*\[/, /window\s*\[/,
    /\[\s*['"](?:eval|Function|constructor|__proto__|prototype)['"]\s*\]/,
    /`[^`]*\$\{/, /['"][^'"]*['"]\s*\+\s*['"]/, /String\.fromCharCode/,
    /atob\s*\(/, /Array\.prototype\.join/, /\.call\s*\(\s*this/,
    /\.apply\s*\(\s*this/, /import\s*\(/, /require\s*\(/,
    /Function\s*\(\s*['"]return/, /self\s*\[/,
    /\(\s*0\s*,\s*(?:eval|Function)/
];

export const PluginHotReload = {
    _SCHEMA_VERSION: 2,
    _ALLOWED_KEYS: new Set(['name', 'match', 'version', 'config', 'detect', 'recover', 'onPause', 'onResume', 'init', 'dispose']),
    _FN_KEYS: ['detect', 'recover', 'onPause', 'onResume', 'init', 'dispose'],

    upsert(rule, options) { return this._apply([rule], options); },

    _apply(input, { dryRun = false, persist = false } = {}) {
        if (!input.length || input.length > 256) return { ok: false, reason: 'invalid batch size' };
        const rules = [];
        for (const original of input) {
            const rule = { ...original };
            if (rule.config && typeof rule.config === 'object' && !Array.isArray(rule.config))
                rule.config = { ...rule.config };
            if (!this._validateRuleShape(rule)) return { ok: false, reason: 'invalid rule', index: rules.length };
            rules.push(rule);
        }
        if (dryRun) return { ok: true, reason: 'dry-run passed', count: rules.length };
        SitePluginRegistry._buildPlugins();
        const next = new Map(SitePluginRegistry._custom);
        for (const rule of rules) next.set(rule.name, rule);
        if (persist && !this._write(next)) return { ok: false, reason: 'storage unavailable' };
        SitePluginRegistry._custom = next;
        SitePluginRegistry.invalidate();
        SitePluginRegistry.detect();
        return { ok: true, count: rules.length };
    },

    _validateRuleShape(rule) {
        if (!rule || typeof rule !== 'object') return false;
        if (typeof rule.name !== 'string' || !rule.name.trim() || rule.name.length > THRESHOLDS.RULE_NAME_MAX) return false;
        if (typeof rule.match !== 'string' || !SafeRegex.create(rule.match) || rule.match.length > THRESHOLDS.RULE_MATCH_MAX) return false;
        for (const key of Object.keys(rule)) {
            if (!this._ALLOWED_KEYS.has(key)) return false;
        }
        if (rule.config !== undefined) {
            if (!rule.config || typeof rule.config !== 'object' || Array.isArray(rule.config)) return false;
            if (Object.keys(rule.config).some(key => !['interval', 'retry', 'protectRate'].includes(key))) return false;
            if (rule.config.protectRate !== undefined && typeof rule.config.protectRate !== 'boolean') return false;
            if (rule.config.interval !== undefined &&
                (!Number.isFinite(rule.config.interval) || rule.config.interval < 500 || rule.config.interval > 60000)) return false;
            if (rule.config.retry !== undefined &&
                (!Number.isInteger(rule.config.retry) || rule.config.retry < 1 || rule.config.retry > 20)) return false;
        }
        for (const key of this._FN_KEYS) {
            if (rule[key] !== undefined && typeof rule[key] !== 'function') return false;
            if (typeof rule[key] === 'function') {
                let body;
                try { body = Function.prototype.toString.call(rule[key]); }
                catch (_) { Logger.warn('Cannot inspect fn body:', key); return false; }

                if (body.includes('[native code]')) return false;
                if (body.length > THRESHOLDS.RULE_FN_BODY_MAX) return false;
                for (const pattern of _RULE_DANGEROUS_PATTERNS) {
                    if (pattern.test(body)) return false;
                }
            }
        }
        const src = JSON.stringify(rule);
        for (const pattern of _RULE_DANGEROUS_PATTERNS) {
            if (pattern.test(src)) return false;
        }
        if (src.length > THRESHOLDS.RULE_MAX_LENGTH) return false;
        return true;
    },

    remove(name) {
        SitePluginRegistry._buildPlugins();
        SitePluginRegistry._custom.delete(name);
        SitePluginRegistry.invalidate();
        SitePluginRegistry.detect();
    },
    list() { return SitePluginRegistry._plugins.map(r => r.name); },
    persist() {
        SitePluginRegistry._buildPlugins();
        return this._write(SitePluginRegistry._custom);
    },
    _write(custom) {
        try {
            localStorage.setItem(getConfig().strategy.storageKey,
                JSON.stringify({ _schemaVersion: this._SCHEMA_VERSION, rules: [...custom.values()] }));
            return true;
        } catch { return false; }
    },

    async import(source, { expectedHash = null, dryRun = false } = {}) {
        let rules;
        try {
            if (source.startsWith('http://') || source.startsWith('https://')) {
                const url = new URL(source);
                if (url.protocol !== 'https:') return { ok: false, reason: 'HTTPS required' };
                const trusted = LIMITS.TRUSTED_RULE_DOMAINS.some(
                    d => url.hostname === d || url.hostname.endsWith('.' + d));
                if (!trusted) return { ok: false, reason: 'untrusted source' };
                const ac = new AbortController();
                const tid = setTimeout(() => ac.abort(), CONST.RULE_FETCH_TIMEOUT_MS);
                let text;
                try {
                    const res = await fetch(source, { signal: ac.signal, redirect: 'error', credentials: 'omit' });
                    if (!res.ok) throw new Error('HTTP ' + res.status);
                    text = await res.text();
                } finally { clearTimeout(tid); }
                if (expectedHash) {
                    try {
                        const data = new TextEncoder().encode(text);
                        const hashBuf = await crypto.subtle.digest('SHA-256', data);
                        const hex = [...new Uint8Array(hashBuf)]
                            .map(b => b.toString(16).padStart(2, '0')).join('');
                        if (hex !== expectedHash.toLowerCase()) {
                            return { ok: false, reason: 'hash mismatch' };
                        }
                    } catch { return { ok: false, reason: 'hash unavailable' }; }
                }
                rules = JSON.parse(text);
            } else { rules = JSON.parse(source); }
        } catch { return { ok: false, reason: 'invalid or unavailable rule data' }; }
        if (rules && rules._schemaVersion && Array.isArray(rules.rules)) rules = rules.rules;
        if (!Array.isArray(rules)) rules = [rules];
        return this._apply(rules, { dryRun, persist: true });
    }
};
