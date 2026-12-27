import { DEFAULTS, getConfig } from './config.js';
import { APS, APSError, APS_EVENTS, APS_LIFECYCLE, CONST, Clock, LRUCache, MEDIA_STATE, RingHistory, TIMING } from './core.js';

export const ServiceContainer = {
    // Modules own their lifetimes. This map exposes the initialized services
    // to diagnostics and to the error handlers used during startup.
    _services: new Map(),
    register(name, service) { this._services.set(name, service); },
    get(name) { return this._services.get(name); },
    dispose() { this._services.clear(); },
    get names() { return [...this._services.keys()]; }
};

function createLogger(prefix) {
    const debug = (method, args) => {
        if (getConfig().debug) console[method](prefix, ...args);
    };
    return {
        trace(...args) { debug('debug', args); },
        debug(...args) { debug('debug', args); },
        log(...args) { debug('log', args); },
        info(...args) { debug('info', args); },
        warn(...args) { console.warn(prefix, ...args); },
        error(...args) { console.error(prefix, ...args); }
    };
}

export const Logger = createLogger('[APS23]');

export const CacheManager = {
    _caches: new LRUCache(DEFAULTS.limits.cacheMaxSize),
    set(k,v,t){ this._caches.set(k,v,t); }, get(k){ return this._caches.get(k); },
    invalidate(k){ this._caches.invalidate(k); }, invalidateAll(){ this._caches.clear(); },
    pruneExpired(){ this._caches.pruneExpired(); }, get size(){ return this._caches.size; }
};
export const PerfState = { fps: 60, cpuLoad: 0, cpu: 'normal' };
export const RuntimeState = {
    visible:true, started:false, errors:0, circuitOpen:false,
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    get lifecycle(){ return APS.lifecycle; }, set lifecycle(v){ APS.lifecycle = v; },
    invalidateAll() { CacheManager.invalidateAll(); },
    pruneCaches(){ CacheManager.pruneExpired(); }, get cacheSize(){ return CacheManager.size; }
};

// Startup is synchronous. The declared order is also the order in which
// prerequisites become available. Compute diagnostic layers only once.
export const ModuleRegistry = {
    _entries: new Map(),
    _layers: [],

    start(name, init, deps = []) {
        if (APS.destroyed) return;
        const entry = { started: false, skipped: false, error: null, startedAt: null,
            deps, dependents: [], depth: 0 };
        this._entries.set(name, entry);
        for (const dep of deps) {
            const parent = this._entries.get(dep);
            parent?.dependents.push(name);
            entry.depth = Math.max(entry.depth, (parent?.depth ?? 0) + 1);
            if (!parent?.started) {
                entry.skipped = true;
                entry.error = 'Unavailable dependency ' + dep;
            }
        }
        (this._layers[entry.depth] ??= []).push(name);
        if (!entry.skipped) {
            const result = Utils.safe(init, 'start ' + name);
            entry.started = result.ok;
            entry.error = result.error?.message ?? null;
            if (entry.started) entry.startedAt = Clock.wall();
        }
        if (!entry.started && APS.lifecycle === APS_LIFECYCLE.BOOTING) {
            APS.lifecycle = APS_LIFECYCLE.DEGRADED;
            ServiceContainer.get('eventBus')?.emit(APS_EVENTS.LIFECYCLE_CHANGED, { to: APS.lifecycle });
        }
    },

    topoLayers() { return { layers: this._layers.map(layer => [...layer]), cyclic: [] }; },
    verifyAll() {
        return Object.fromEntries([...this._entries].map(([key, entry]) =>
            [key, entry.started ? 'ok' : 'not-started']));
    },
    get status() {
        return Object.fromEntries([...this._entries].map(([key, { depth, deps, dependents, ...entry }]) =>
            [key, { ...entry, deps: [...deps], dependents: [...dependents] }]));
    },
    disposeAll() {
        this._entries.clear();
        this._layers.length = 0;
    }
};

export const CircuitBreaker = {
    _errors: new RingHistory(CONST.CB_ERROR_RING_SIZE),
    _beforeOpen: APS_LIFECYCLE.READY, _openUntil: 0, _resetTimer: null,
    _state: 'closed', _halfOpenAttempts: 0,

    record() {
        if (APS.destroyed) return;
        if (this._state === 'half-open') {
            this._open();
            return;
        }
        if (this._state === 'open') return;
        const now = Clock.wall();
        const cfg = getConfig().circuitBreaker;
        this._errors.push(now);

        const recentCount = this._errors.aggregate(
            (acc, t) => (now - t < cfg.windowMs) ? acc + 1 : acc, 0);
        if (recentCount >= cfg.maxErrors) {
            this._open();
        }
    },
    _open() {
        const cfg = getConfig().circuitBreaker;
        if (this._resetTimer !== null) clearTimeout(this._resetTimer);
        RuntimeState.circuitOpen = true;
        this._state = 'open';
        this._openUntil = Clock.wall() + cfg.cooldownMs;
        this._beforeOpen = APS.lifecycle === APS_LIFECYCLE.DEGRADED
            ? APS_LIFECYCLE.DEGRADED : APS_LIFECYCLE.READY;
        APS.lifecycle = APS_LIFECYCLE.RECOVERING;
        Logger.error('Circuit breaker OPEN – lifecycle → RECOVERING');
        const sched = ServiceContainer.get('scheduler');
        if (sched) sched.pause();
        this._resetTimer = setTimeout(() => {
            this._resetTimer = null;
            this._state = 'half-open';
            this._halfOpenAttempts = 0;
            RuntimeState.circuitOpen = false;
            this._errors.clear();
            const s2 = ServiceContainer.get('scheduler');
            if (s2) s2.resume();
            if (APS.lifecycle === APS_LIFECYCLE.RECOVERING) APS.lifecycle = this._beforeOpen;
            ServiceContainer.get('recoveryDispatcher')?.flush();
            Logger.log('Circuit breaker → HALF_OPEN');
        }, cfg.cooldownMs);
    },
    isOpen() { return this._state === 'open'; },
    canRequest() {
        return !this.isOpen() && (this._state !== 'half-open' || this._halfOpenAttempts < CONST.HALF_OPEN_MAX_PROBES);
    },
    allowRequest() {
        if (!this.canRequest()) return false;
        if (this._state === 'half-open') {
            this._halfOpenAttempts++;
            return this._halfOpenAttempts <= CONST.HALF_OPEN_MAX_PROBES;
        }
        return true;
    },
    recordSuccess() {
        if (this._state === 'half-open') { this._state = 'closed'; Logger.log('CircuitBreaker: half-open → CLOSED'); }
    },
    releaseProbe() {
        if (this._state === 'half-open' && this._halfOpenAttempts > 0) this._halfOpenAttempts--;
    },
    recordFailure() {
        if (this._state === 'half-open') this._open();
    },
    reset() {
        const wasOpen = this.isOpen();
        this._errors.clear(); this._openUntil = 0; this._state = 'closed';
        this._halfOpenAttempts = 0;
        RuntimeState.circuitOpen = false;
        if (this._resetTimer) { clearTimeout(this._resetTimer); this._resetTimer = null; }
        if (wasOpen && !APS.destroyed) {
            ServiceContainer.get('scheduler')?.resume();
            ServiceContainer.get('recoveryDispatcher')?.flush();
            if (APS.lifecycle === APS_LIFECYCLE.RECOVERING) APS.lifecycle = this._beforeOpen;
        }
    }
};

export const Native = {
    media: { play:null, pause:null, load:null, _initialized:false },
    doc: { visibilityStateGetter:null, hiddenGetter:null, hasFocus:null },
    obj: { defineProperty: Object.defineProperty, getOwnPropertyDescriptor: Object.getOwnPropertyDescriptor },
    safePlay(m){ try{ return this.media.play.call(m); }catch(e){ return Promise.reject(e); } },
    playWithCancellation(media, token = null) {
        return token ? token.run(() => this.safePlay(media)) : this.safePlay(media);
    },
    safePause(m){ try{ this.media.pause.call(m); }catch(e){ Logger.trace('safePause',e); } },
    safeLoad(m){ try{ this.media.load.call(m); }catch(e){ Logger.trace('safeLoad',e); } },
    restoreMute(ins) {
        clearTimeout(ins._muteRestoreTimer);
        ins._muteRestoreTimer = null;
        if (ins.restoreMute === undefined) return;
        try { ins.media.muted = ins.restoreMute; }
        catch (error) { Logger.trace('mute restore', error); }
        ins.restoreMute = undefined;
    },
    deferMuteRestore(ins, previous, delay) {
        clearTimeout(ins._muteRestoreTimer);
        ins.restoreMute = previous;
        ins._muteRestoreTimer = setTimeout(() => this.restoreMute(ins), delay);
    },
    async safePlayWithFallback(media, restoreAfter = TIMING.MUTED_RESTORE_DEFAULT, instance = null, token = null) {

        if (!navigator.onLine) Logger.debug('safePlayWithFallback: navigator.onLine false, attempting anyway');
        const play = () => {
            token?.throwIfCancel();
            if (instance?.userPaused || instance?.state === MEDIA_STATE.DESTROYED)
                throw new APSError('Playback cancelled', { code: 'E_CANCELLED' });
            return this.safePlay(media);
        };
        try { await (token ? token.run(play) : play()); }
        catch (err) {
            if (token?.cancelled || err?.code === 'E_CANCELLED' || !getConfig().recovery.mutedFallback) throw err;
            const wasMuted = media.muted;
            if (!wasMuted) {
                try { media.muted = true; }
                catch (e) { Logger.trace('safePlayWithFallback:mute', e); throw err; }
                try {
                    await (token ? token.run(play) : play());
                    this.deferMuteRestore(instance || { media }, wasMuted, restoreAfter);
                } catch (e2) {
                    try { media.muted = false; } catch (e3) { Logger.trace('mute-unrestore', e3); }
                    throw e2;
                }
            } else { throw err; }
        }
    },
    init() {
        const r = Utils.safe(() => {
            this.media.play = HTMLMediaElement.prototype.play;
            this.media.pause = HTMLMediaElement.prototype.pause;
            this.media.load = HTMLMediaElement.prototype.load;
            this.doc.visibilityStateGetter = this.obj.getOwnPropertyDescriptor(Document.prototype,'visibilityState')?.get ?? null;
            this.doc.hiddenGetter = this.obj.getOwnPropertyDescriptor(Document.prototype,'hidden')?.get ?? null;
            this.doc.hasFocus = Document.prototype.hasFocus;
            this.media._initialized = true;
        }, 'native-init');
        if (!r.ok) return false;
        if (!this.media.play || !this.media.pause) {
            console.error('[APS23] Critical: native media methods unavailable – aborting');
            return false;
        }
        return true;
    }
};

export const Utils = {
    now(){ return Clock.wall(); },
    sleep(ms, token = null) {
        return new Promise((resolve) => {
            if (token?.cancelled) { resolve(); return; }
            let cancelFn = null;
            const id = setTimeout(() => {
                if (cancelFn && token) token.removeCancelListener(cancelFn);
                resolve();
            }, ms);
            if (token) { cancelFn = () => { clearTimeout(id); resolve(); }; token.onCancel(cancelFn); }
        });
    },
    isMedia(el) {
        if (!el || el.nodeType !== 1) return false;
        // Each same-origin frame owns a different HTMLMediaElement prototype.
        try {
            if (el instanceof HTMLMediaElement) return true;
            const ctor = el.ownerDocument?.defaultView?.HTMLMediaElement;
            if (ctor) return el instanceof ctor;
        } catch (_) {}
        return typeof el.play === 'function' && typeof el.pause === 'function' &&
               'currentTime' in el && 'paused' in el && 'readyState' in el;
    },
    /** @returns {import('./core.js').SafeResult} */
    safe(fn, label) {
        try { return { ok:true, value: fn() }; }
        catch (e) {
            RuntimeState.errors++; Logger.warn(label||'safe', e);
            const rm = ServiceContainer.get('runtimeMonitor'); if(rm?.stats) rm.stats.errors++;
            CircuitBreaker.record();
            return { ok:false, value:undefined, error:e };
        }
    },
    async safeAsync(fn, label) {
        try { return { ok:true, value: await fn() }; }
        catch (e) {
            if (e?.code === 'E_CANCELLED') return { ok:false, value:undefined, error:e };
            RuntimeState.errors++; Logger.warn(label||'safeAsync', e);
            const rm = ServiceContainer.get('runtimeMonitor'); if(rm?.stats) rm.stats.errors++;
            CircuitBreaker.record();
            return { ok:false, value:undefined, error:e };
        }
    },
    safeSilent(fn){ try{ return {ok:true,value:fn()}; }catch(_){ return {ok:false,value:undefined}; } },
    visible() {
        const cfg = getConfig();
        const cached = CacheManager.get('docVisible');
        if (cached !== undefined) return cached;
        let val = true;
        try {
            const vs = Native.doc.visibilityStateGetter ? Native.doc.visibilityStateGetter.call(document) : document.visibilityState;
            val = vs === 'visible';
            if (Native.doc.hiddenGetter && Native.doc.hiddenGetter.call(document)) val = false;
        } catch (e) { Logger.trace('Utils.visible', e); }
        CacheManager.set('docVisible', val, cfg.limits.visibilityCacheTtl);
        return val;
    },
    invalidateVisibility(){ CacheManager.invalidate('docVisible'); },
    randomId(){ return getConfig().antiDetect.randomIds ? '_aps23_'+Math.random().toString(36).slice(2,10) : '_aps23'; }
};
