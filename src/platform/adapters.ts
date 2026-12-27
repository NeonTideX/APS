import type { Adapter, MediaInstance } from '../core/model.ts';
import { LIMITS, getConfig } from '../core/config.ts';
import { SafeRegex } from '../core/primitives.ts';
import { Logger, Utils } from '../core/runtime.ts';
import { builtins } from './builtins.ts';
import { RuleBook } from './rules.ts';

const fallback = builtins[builtins.length - 1];
class AdapterRegistry {
    private cache = new WeakMap<HTMLMediaElement, Adapter>();
    private locationKey = '';
    private active: Adapter = fallback;
    private plugins: Adapter[] = [];
    readonly rules = new RuleBook(
        () => this.detect(),
        () => this.plugins.map((p) => p.name)
    );

    detect() {
        const host = location.hostname.toLowerCase();
        this.locationKey = host + location.pathname;
        const registry = new Map(builtins.map((plugin) => [plugin.name, plugin]));
        for (const rule of this.rules.values()) {
            const previous = registry.get(rule.name);
            if (!previous || (rule.version ?? 0) >= (previous.version ?? 0)) registry.set(rule.name, rule);
        }
        this.plugins = [...registry.values()];
        this.active = getConfig().strategy.enabled
            ? (this.plugins.find((plugin) =>
                  plugin.hosts
                      ? plugin.hosts.some((domain) => host === domain || host.endsWith('.' + domain))
                      : !!plugin.match &&
                        this.rules.has(plugin.name) &&
                        SafeRegex.test(plugin.match, this.locationKey)
              ) ?? fallback)
            : fallback;
        this.cache = new WeakMap();
    }

    private sync() {
        if (this.locationKey !== location.hostname + location.pathname) this.detect();
    }
    get config() {
        this.sync();
        return this.active.config ?? {};
    }
    get activeName() {
        this.sync();
        return this.active.name;
    }
    forget(media: HTMLMediaElement) {
        this.cache.delete(media);
    }

    detectAdapter(ins: MediaInstance): Adapter {
        this.sync();
        if (!getConfig().strategy.enabled) return fallback;
        const cached = this.cache.get(ins.media);
        if (cached) return cached;
        let best = this.active;
        let score =
            !best.hosts && this.rules.has(best.name) && best !== fallback ? Infinity : best.hosts ? 1 : 0;
        for (const plugin of this.plugins) {
            if (plugin !== this.active && (plugin.hosts || this.rules.has(plugin.name))) continue;
            if (!plugin.detect) continue;
            const candidate = Utils.safeSilent(() => plugin.detect?.()).value ?? 0;
            if (candidate > score) {
                best = plugin;
                score = candidate;
            }
        }
        this.cache.set(ins.media, best);
        if (best.init) Utils.safe(() => best.init?.(ins), 'init ' + best.name);
        return best;
    }
    recover(ins: MediaInstance) {
        const adapter = this.detectAdapter(ins);
        return Utils.safe(() => adapter.recover?.(ins), 'recover ' + adapter.name);
    }
    dispose() {
        for (const plugin of this.plugins)
            if (plugin.dispose) Utils.safe(plugin.dispose.bind(plugin), 'dispose ' + plugin.name);
        this.cache = new WeakMap();
    }
}

export const SitePluginRegistry = new AdapterRegistry();
export const PluginHotReload = SitePluginRegistry.rules.api;

export const PluginLifecycle = {
    notifyPause(ins: MediaInstance, cause: string) {
        const adapter = SitePluginRegistry.detectAdapter(ins);
        if (typeof adapter.onPause === 'function') {
            try {
                return adapter.onPause(ins, cause);
            } catch (e) {
                Logger.trace('onPause', e);
                return 'veto';
            }
        }
        return 'veto';
    },
    notifyResume(ins: MediaInstance) {
        const adapter = SitePluginRegistry.detectAdapter(ins);
        Utils.safe(() => adapter.onResume?.(ins), 'plugin-resume:' + adapter.name);
    },
    disposeAll() {
        SitePluginRegistry.dispose();
    },
};

export const PlayerDOMUtils = {
    getContainer(media: HTMLMediaElement) {
        if (!media) return null;
        try {
            let el = media.parentElement;
            for (let i = 0; i < LIMITS.PLAYER_CLASS_DEPTH && el; i++) {
                const cls = (el.className || '').toString().toLowerCase();
                const id = (el.id || '').toLowerCase();
                if (cls.match(/player|video-wrap|player-container|video-player/) || id.match(/player|video/))
                    return el;
                el = el.parentElement;
            }
        } catch (e) {
            Logger.trace('getContainer', e);
        }
        return null;
    },
    hasCustomControls(media: HTMLMediaElement) {
        const container = this.getContainer(media);
        if (!container) return false;
        try {
            return !!container.querySelector('[class*="control"],[class*="toolbar"],[data-control]');
        } catch (_) {
            return false;
        }
    },
};
