import { LIMITS, getConfig } from './config.js';
import { CONST, LRUCache, MEDIA_STATE, SafeRegex, THRESHOLDS } from './core.js';
import { RecoveryDispatcher, RecoveryReason, enqueueRecovery } from './dispatch.js';
import { Logger, Native, Utils } from './runtime.js';

const PLUGIN_BEHAVIORS = {
    protectRate(ins) {
        ins.media.addEventListener('ratechange', () => {
            if (ins.media.playbackRate === 0) ins.media.playbackRate = 1;
        }, { capture: true, signal: ins.ac.signal });
    },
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
    _regexCache: new LRUCache(CONST.REGEX_CACHE_SIZE),
    _pluginsDirty: true,
    _custom: null,
    _builtins: [
        {
            name: 'YouTube', version: 3, match: 'youtube\\.com|youtu\\.be',
            config: { interval: 2000, retry: 5, protectRate: true },
            detect() {
                let s = 0;
                if (window.yt) s += 50;
                if (document.querySelector('.ytp-player-content,#movie_player')) s += 50;
                return s;
            },
            init(ins) { PLUGIN_BEHAVIORS.protectRate(ins); },
            onPause(ins, cause) { return cause === 'ad' ? 'allow' : 'veto'; },
            onResume() { PLUGIN_BEHAVIORS.hidePauseOverlay('.ytp-pause-overlay'); },
            recover(ins) {
                Utils.safe(() => {
                    if (ins.media.playbackRate === 0) ins.media.playbackRate = 1;
                    PLUGIN_BEHAVIORS.hidePauseOverlay('.ytp-pause-overlay');
                }, 'yt-recover');
                return Native.media.play.call(ins.media);
            },
            dispose() {}
        },
        {
            name: 'Bilibili', version: 2, match: 'bilibili\\.com|b23\\.tv',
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
            name: 'Netflix', version: 2, match: 'netflix\\.com',
            config: { interval: 5000, retry: 2, protectRate: false },
            detect() { return document.querySelector('[data-uia="video-container"]') ? 100 : 0; },
            onPause(ins, cause) { return cause === 'idle_timer' ? 'recover' : 'veto'; },
            recover(ins) {
                Utils.safe(() => { PLUGIN_BEHAVIORS.clickSelector('[data-uia="play-button"]'); }, 'nfx-recover');
                return Native.media.play.call(ins.media);
            }
        },
        {
            name: 'Twitch', version: 1, match: 'twitch\\.tv',
            config: { interval: 2000, retry: 3, protectRate: true },
            detect() { return document.querySelector('[data-a-target="player"]') ? 100 : 0; },
            recover(ins) {
                Utils.safe(() => { PLUGIN_BEHAVIORS.clickSelector('[data-a-target="player-play-pause-button"]'); }, 'tw-recover');
                return Native.media.play.call(ins.media);
            }
        },
        {
            name: 'Coursera', version: 1, match: 'coursera\\.org',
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
        { name: 'VideoJS',  version: 1, match: '.', config: { interval: 5000, retry: 3, protectRate: true }, detect() { return window.videojs ? 90 : 0; }, recover(ins) { return Native.media.play.call(ins.media); } },
        { name: 'JWPlayer', version: 1, match: '.', config: { interval: 5000, retry: 3, protectRate: true }, detect() { return window.jwplayer ? 90 : 0; }, recover(ins) { return Native.media.play.call(ins.media); } },
        { name: 'Plyr',     version: 1, match: '.', config: { interval: 5000, retry: 3, protectRate: true }, detect() { return (window.Plyr || document.querySelector('.plyr')) ? 85 : 0; }, recover(ins) { return Native.media.play.call(ins.media); } },
        { name: 'HLS.js',   version: 1, match: '.', config: { interval: 5000, retry: 3, protectRate: true }, detect() { return window.Hls ? 70 : 0; }, recover(ins) { return Native.media.play.call(ins.media); } },
        { name: 'Shaka',    version: 1, match: '.', config: { interval: 5000, retry: 3, protectRate: true }, detect() { return window.shaka ? 80 : 0; }, recover(ins) { return Native.media.play.call(ins.media); } },
        { name: 'DASH.js',  version: 1, match: '.', config: { interval: 5000, retry: 3, protectRate: true }, detect() { return window.dashjs ? 70 : 0; }, recover(ins) { return Native.media.play.call(ins.media); } },
        { name: 'Default',  version: 1, match: '.', config: { protectRate: true }, detect() { return 1; }, recover(ins) { return Native.media.play.call(ins.media); } }
    ],

    _loadCustom() {
        let custom = [];
        Utils.safe(() => {
            const raw = localStorage.getItem(getConfig().strategy.storageKey);
            if (raw) {
                let parsed = JSON.parse(raw);
                if (parsed && parsed._schemaVersion !== PluginHotReload._SCHEMA_VERSION) {
                    Logger.warn('rules-load: schema version mismatch, migrating');
                    const migrated = PluginHotReload._migrate(parsed);
                    if (migrated) localStorage.setItem(getConfig().strategy.storageKey, JSON.stringify(migrated));
                    parsed = migrated;
                }
                const rules = Array.isArray(parsed) ? parsed : (parsed?.rules || []);
                custom = rules.filter(r => PluginHotReload._validateRuleShape(r));
                if (custom.length < rules.length)
                    Logger.warn('rules-load: dropped', rules.length - custom.length, 'invalid rules');
            }
        }, 'rules-load');
        return custom;
    },

    _buildPlugins() {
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

    _getRegex(pattern) {
        const cached = this._regexCache.get(pattern);
        if (cached !== undefined) return cached;
        const re = SafeRegex.create(pattern);
        this._regexCache.set(pattern, re);
        return re;
    },

    detect() {
        this._buildPlugins();
        const target = location.hostname + location.pathname;
        this._active = null;
        for (const plugin of this._plugins) {
            if (plugin.match === '.' && !this._custom.has(plugin.name)) continue;
            try {
                const re = this._getRegex(plugin.match);
                if (re && re.test(target)) { this._active = plugin; break; }
            } catch (e) { Logger.trace('plugin detect', e); }
        }
        if (!this._active) this._active = this._builtins.at(-1);
        Logger.log('plugin →', this._active?.name);
    },

    get config() {
        if (!this._active) this.detect();
        return this._active.config || {};
    },
    get activeName() { return this._active?.name || 'unknown'; },

    detectAdapter(ins) {
        let cached = this._cache.get(ins.media);
        if (cached) return cached;
        let best = this._active, bestScore = this._custom?.has(best?.name) ? Infinity : -1;
        for (const plugin of this._plugins) {
            try {
                if (plugin.match !== '.' && plugin !== this._active) continue;
                if (typeof plugin.detect !== 'function') continue;
                const s = plugin.detect();
                if (s > bestScore) { bestScore = s; best = plugin; }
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

    _migrate(parsed) {
        try {
            if (Array.isArray(parsed)) return { _schemaVersion: this._SCHEMA_VERSION, rules: parsed };
            if (parsed && typeof parsed === 'object') {
                parsed._schemaVersion = this._SCHEMA_VERSION;
                return parsed;
            }
        } catch (e) { Logger.trace('rules migrate', e); }
        return null;
    },

    upsert(rule, { dryRun = false } = {}) {
        if (!rule?.name || !rule.match) return { ok: false, reason: 'missing name/match' };
        if (!this._validateRuleShape(rule)) return { ok: false, reason: 'validation failed' };
        if (dryRun) return { ok: true, reason: 'dry-run passed' };
        SitePluginRegistry._buildPlugins();
        SitePluginRegistry._custom.set(rule.name, rule);
        SitePluginRegistry.invalidate();
        SitePluginRegistry.detect();
        return { ok: true };
    },

    _validateRuleShape(rule) {
        if (!rule || typeof rule !== 'object') return false;
        if (typeof rule.name !== 'string' || rule.name.length > THRESHOLDS.RULE_NAME_MAX) return false;
        if (typeof rule.match !== 'string' || rule.match.length > THRESHOLDS.RULE_MATCH_MAX) return false;
        for (const key of Object.keys(rule)) {
            if (!this._ALLOWED_KEYS.has(key)) return false;
        }
        if (rule.config !== undefined) {
            if (!rule.config || typeof rule.config !== 'object' || Array.isArray(rule.config)) return false;
            if (rule.config.interval !== undefined &&
                (!Number.isFinite(rule.config.interval) || rule.config.interval < 500 || rule.config.interval > 60000)) return false;
            if (rule.config.retry !== undefined &&
                (!Number.isInteger(rule.config.retry) || rule.config.retry < 1 || rule.config.retry > 20)) return false;
        }
        for (const key of this._FN_KEYS) {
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
        const custom = [...SitePluginRegistry._custom.values()];
        Utils.safe(() =>
            localStorage.setItem(getConfig().strategy.storageKey,
                JSON.stringify({ _schemaVersion: this._SCHEMA_VERSION, rules: custom })),
            'rules-save');
    },

    async import(source, { expectedHash = null, dryRun = false } = {}) {
        let rules;
        try {
            if (source.startsWith('http://') || source.startsWith('https://')) {
                const url = new URL(source);
                if (!['https:', 'http:'].includes(url.protocol)) { Logger.warn('blocked protocol'); return; }
                const trusted = LIMITS.TRUSTED_RULE_DOMAINS.some(
                    d => url.hostname === d || url.hostname.endsWith('.' + d));
                if (!trusted) { Logger.warn('Blocked untrusted rule source:', url.hostname); return; }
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
                            Logger.error('Rule import: hash mismatch', hex, '≠', expectedHash);
                            return;
                        }
                    } catch (he) { Logger.warn('Hash verification unavailable', he); return; }
                }
                rules = JSON.parse(text);
            } else { rules = JSON.parse(source); }
        } catch (e) { Logger.warn('rules import failed', e); return; }
        if (rules && rules._schemaVersion && Array.isArray(rules.rules)) rules = rules.rules;
        if (!Array.isArray(rules)) rules = [rules];
        for (const r of rules) this.upsert(r, { dryRun });
        if (!dryRun) this.persist();
    }
};

export const MediaSessionAdapter = {
    _current: null,
    _resolveTitle(media) {
        try {
            return media.closest('[class*="player"]')?.getAttribute('aria-label') ||
                document.querySelector('h1')?.textContent?.trim() || document.title || 'Media';
        } catch (_) { return document.title || 'Media'; }
    },
    update(instance) {
        if (!navigator.mediaSession || (instance && !getConfig().mediaSession)) return;
        if (instance === this._current) return;
        this._current = instance;
        if (!instance || !instance.media) {
            Utils.safe(() => {
                navigator.mediaSession.metadata = null;
                navigator.mediaSession.playbackState = 'none';
                ['play', 'pause', 'seekbackward', 'seekforward', 'seekto'].forEach(a =>
                    navigator.mediaSession.setActionHandler(a, null));
            }, 'session-clear');
            return;
        }
        const media = instance.media;
        Utils.safe(() => {
            if ('MediaMetadata' in window) {
                navigator.mediaSession.metadata = new MediaMetadata({
                    title: this._resolveTitle(media), artist: location.hostname,
                    artwork: media.poster ? [{ src: media.poster }] : []
                });
            }
            navigator.mediaSession.playbackState = media.paused ? 'paused' : 'playing';
            navigator.mediaSession.setActionHandler('play', () => {
                instance.userPaused = false;
                enqueueRecovery(instance, RecoveryReason.BACKGROUND);
                RecoveryDispatcher.flush();
            });
            navigator.mediaSession.setActionHandler('pause', () => {
                instance.userPaused = true;
                RecoveryDispatcher.cancel(media);
                Native.media.pause.call(media);
            });
            navigator.mediaSession.setActionHandler('seekbackward', () => {
                if (media.duration && isFinite(media.duration))
                    media.currentTime = Math.max(0, media.currentTime - CONST.MEDIA_SESSION_SEEK_STEP);
            });
            navigator.mediaSession.setActionHandler('seekforward', () => {
                if (media.duration && isFinite(media.duration))
                    media.currentTime = Math.min(media.duration, media.currentTime + CONST.MEDIA_SESSION_SEEK_STEP);
            });
            navigator.mediaSession.setActionHandler('seekto', d => {
                if (d.seekTime != null && media.duration && isFinite(media.duration))
                    media.currentTime = Math.min(media.duration, d.seekTime);
            });
        }, 'session-update');
    },
    syncPosition(instance) {
        if (!getConfig().mediaSession || !navigator.mediaSession) return;
        const media = instance.media;
        Utils.safe(() => {
            if (media.duration && isFinite(media.duration)) {
                navigator.mediaSession.setPositionState({
                    duration: media.duration, playbackRate: media.playbackRate,
                    position: Math.min(media.currentTime, media.duration)
                });
            }
        }, 'pos-state');
    }
};

export const PlaybackRateGuard = {
    bind(instance) {
        instance.media.addEventListener('ratechange', () => {
            if (instance.state === MEDIA_STATE.DESTROYED) return;
            if (getConfig().shield.rate && SitePluginRegistry.config.protectRate !== false) {
                if (instance.media.playbackRate <= 0) instance.media.playbackRate = 1;
            }
        }, { capture: true, signal: instance.ac.signal });
    }
};

export const OverlayCleaner = {
    clean() {
        if (!getConfig().utility.hideOverlay) return;
        Utils.safe(() => {
            const sel = '[class="popup"],[class*="modal"],[class*="overlay"],[class*="mask"],[id*="popup"],[id*="modal"]';
            const wl = ['.player', '.video-player', '.controls', '.subtitle', '[data-control]'];
            document.querySelectorAll(sel).forEach(el => {
                if (wl.some(s => { try { return el.closest(s); } catch (_) { return false; } })) return;
                const r = el.getBoundingClientRect();
                if (!r.width || !r.height) return;
                const a = (r.width * r.height) / (innerWidth * innerHeight);
                if (a > LIMITS.OVERLAY_AREA_MIN && a < LIMITS.OVERLAY_AREA_MAX)
                    el.style.setProperty('visibility', 'hidden', 'important');
            });
        }, 'overlay');
    },
    unlockScroll() {
        if (!getConfig().utility.unlockScroll || !document.body) return;
        [document.body, document.documentElement].forEach(el => {
            if (el.style.overflow === 'hidden') el.style.removeProperty('overflow');
        });
    }
};
