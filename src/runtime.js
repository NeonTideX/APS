import { DEFAULTS, getConfig } from './config.js';
import { APS, APSError, APS_EVENTS, APS_LIFECYCLE, CONST, Clock, LOG_LEVEL, LRUCache, MEDIA_STATE, RingHistory, TIMING } from './core.js';

export const ServiceContainer = {
    // Modules own their lifetimes. This map exposes the initialized services
    // to diagnostics and to the error handlers used during startup.
    _services: new Map(),
    register(name, service) { this._services.set(name, service); },
    get(name) { return this._services.get(name); },
    dispose() { this._services.clear(); },
    get names() { return [...this._services.keys()]; }
};

class ScopedLogger {
    constructor(tag, getLevel) { this._tag = tag; this._getLevel = getLevel; }
    trace(...a){ if(this._getLevel()>=LOG_LEVEL.TRACE) console.debug(this._tag,...a); }
    debug(...a){ if(this._getLevel()>=LOG_LEVEL.DEBUG) console.debug(this._tag,...a); }
    log(...a)  { if(this._getLevel()>=LOG_LEVEL.LOG)   console.log(this._tag,...a); }
    info(...a) { if(this._getLevel()>=LOG_LEVEL.INFO)  console.info(this._tag,...a); }
    warn(...a) { if(this._getLevel()>=LOG_LEVEL.WARN)  console.warn(this._tag,...a); }
    error(...a){ if(this._getLevel()>=LOG_LEVEL.ERROR) console.error(this._tag,...a); }
}

export const Logger = {
    prefix: '[APS23]', _scopeId: 0,
    get _level() {
        const d = getConfig().debug;
        if (d === false || d === 'none') return LOG_LEVEL.WARN;
        if (d === true || d === 'trace') return LOG_LEVEL.TRACE;
        if (d === 'debug') return LOG_LEVEL.DEBUG;
        if (d === 'info') return LOG_LEVEL.INFO;
        if (d === 'log') return LOG_LEVEL.LOG;
        return LOG_LEVEL.WARN;
    },
    scope(label) {
        const id = ++this._scopeId;
        const tag = this.prefix + ' [' + id + ':' + label + ']';
        const self = this;
        return new ScopedLogger(tag, () => self._level);
    },
    trace(...a){ if(this._level>=LOG_LEVEL.TRACE) console.debug(this.prefix,'[TRC]',...a); },
    debug(...a){ if(this._level>=LOG_LEVEL.DEBUG) console.debug(this.prefix,'[DBG]',...a); },
    log(...a)  { if(this._level>=LOG_LEVEL.LOG)   console.log(this.prefix,...a); },
    info(...a) { if(this._level>=LOG_LEVEL.INFO)  console.info(this.prefix,...a); },
    warn(...a) { if(this._level>=LOG_LEVEL.WARN)  console.warn(this.prefix,...a); },
    error(...a){ if(this._level>=LOG_LEVEL.ERROR) console.error(this.prefix,...a); }
};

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
    setCache(k,v,t){ CacheManager.set(k,v,t); }, getCache(k){ return CacheManager.get(k); },
    invalidate(k){ CacheManager.invalidate(k); }, invalidateAll(){ CacheManager.invalidateAll(); },
    pruneCaches(){ CacheManager.pruneExpired(); }, get cacheSize(){ return CacheManager.size; }
};

export const ModuleRegistry = {
    _modules: new Map(), _order: [], _dependents: new Map(),
    register(name, module, deps = []) {
        if (this._modules.has(name)) { Logger.warn('ModuleRegistry: duplicate registration', name); return; }
        this._modules.set(name, { module, deps:[...deps], started:false, skipped:false, error:null, ts:0 });
        this._order.push(name);
        for (const dep of deps) {
            if (!this._dependents.has(dep)) this._dependents.set(dep, []);
            this._dependents.get(dep).push(name);
        }
    },
    dependentsOf(name){ return this._dependents.get(name)||[]; },
    _missingDeps(name){ return this._modules.get(name).deps.filter(d=>!this._modules.has(d)); },
    topoOrder() {
        const indeg = new Map();
        for (const [name, entry] of this._modules) {
            let d = 0; for (const dep of entry.deps) if (this._modules.has(dep)) d++;
            indeg.set(name, d);
        }
        const ready = this._order.filter(n => indeg.get(n) === 0);
        const out = []; const outSet = new Set(); let head = 0;
        while (head < ready.length) {
            const n = ready[head++]; out.push(n); outSet.add(n);
            for (const m of this.dependentsOf(n)) {
                indeg.set(m, indeg.get(m) - 1);
                if (indeg.get(m) === 0) ready.push(m);
            }
        }
        if (out.length !== this._modules.size) {
            const cycle = this._order.filter(n => !outSet.has(n));
            Logger.error('ModuleRegistry: dependency cycle detected:', cycle);
            for (const n of cycle) {
                const e = this._modules.get(n);
                e.error = new APSError('dependency cycle',{code:'E_CYCLE',severity:'fatal',recoverable:false});
                e.skipped = true;
            }
            return { order: out, cyclic: cycle };
        }
        return { order: out, cyclic: [] };
    },
    topoLayers() {
        const { order, cyclic } = this.topoOrder();
        const layerOf = new Map(); const layers = [];
        for (const name of order) {
            const entry = this._modules.get(name); let lvl = 0;
            for (const dep of entry.deps) if (layerOf.has(dep)) lvl = Math.max(lvl, layerOf.get(dep) + 1);
            layerOf.set(name, lvl);
            if (!layers[lvl]) layers[lvl] = [];
            layers[lvl].push(name);
        }
        return { layers: layers.filter(Boolean), cyclic };
    },
    async start(name) {
        const entry = this._modules.get(name);
        if (!entry) { Logger.warn('ModuleRegistry: unknown module', name); return false; }
        if (entry.started) return true;
        if (entry.skipped) return false;
        const missing = this._missingDeps(name);
        if (missing.length) {
            entry.skipped = true;
            entry.error = new APSError('missing deps: '+missing.join(','),{code:'E_DEPS'});
            Logger.error('module skipped (missing deps):', name, missing);
            this._degrade(); return false;
        }
        for (const dep of entry.deps) {
            const d = this._modules.get(dep);
            if (!d.started || d.skipped) {
                entry.skipped = true;
                entry.error = new APSError('dependency failed: '+dep,{code:'E_DEP_FAIL'});
                Logger.error('module skipped (dependency failed):', name, '←', dep);
                this._degrade(); return false;
            }
        }
        try {
            if (typeof entry.module.init === 'function') {
                const result = entry.module.init();
                if (result && typeof result.then === 'function') await result;
            }
            entry.started = true; entry.ts = Clock.wall();
            Logger.log('module online:', name);
            return true;
        } catch (e) {
            entry.error = e; Logger.error('module failed:', name, e);
            RuntimeState.errors++; CircuitBreaker.record();
            this._degrade(); return false;
        }
    },

    _degrade() {
        if (APS.lifecycle === APS_LIFECYCLE.BOOTING || APS.lifecycle === APS_LIFECYCLE.READY) {
            APS.lifecycle = APS_LIFECYCLE.DEGRADED;
            ServiceContainer.get('eventBus')?.emit(APS_EVENTS.LIFECYCLE_CHANGED, { to: APS_LIFECYCLE.DEGRADED });
        }
    },
    async startInLayers() {
        const { layers, cyclic } = this.topoLayers();
        let allOk = cyclic.length === 0;
        for (const layer of layers) {
            if (APS.destroyed) return false;
            const results = await Promise.allSettled(layer.map(name => this.start(name)));
            for (let i = 0; i < results.length; i++) {
                const r = results[i];
                if (r.status === 'rejected' || r.value === false) {
                    allOk = false;
                    const entry = this._modules.get(layer[i]);
                    if (entry && !entry.error) {
                        entry.error = r.status === 'rejected' ? r.reason : new APSError('init returned false',{code:'E_INIT'});
                        entry.skipped = true;
                    }
                }
            }
        }
        return allOk;
    },
    disposeAll() {
        const order = this.topoOrder().order.reverse();
        const outSet = new Set(order);
        const rest = this._order.filter(n => !outSet.has(n)).reverse();
        for (const name of [...order, ...rest]) {
            const entry = this._modules.get(name);
            try { if (entry && typeof entry.module.dispose === 'function') entry.module.dispose(); }
            catch (e) { Logger.trace('ModuleRegistry.disposeAll:'+name, e); }
        }
        this._modules.clear(); this._order.length = 0; this._dependents.clear();
    },

    verifyAll() {
        const results = {};
        for (const [name, entry] of this._modules) {
            if (!entry.started) { results[name] = 'not-started'; continue; }
            if (typeof entry.module.healthCheck === 'function') {
                try { results[name] = entry.module.healthCheck() ? 'healthy' : 'unhealthy'; }
                catch (_) { results[name] = 'error'; }
            } else { results[name] = 'ok'; }
        }
        return results;
    },
    get status() {
        const result = {};
        for (const [name, entry] of this._modules) {
            result[name] = {
                started: entry.started, skipped: entry.skipped,
                deps: entry.deps, dependents: this.dependentsOf(name),
                error: entry.error ? (entry.error.message || String(entry.error)) : null,
                startedAt: entry.ts || null
            };
        }
        return result;
    },
    get names(){ return [...this._order]; },
    get size(){ return this._modules.size; }
};

export const CircuitBreaker = {
    _errors: new RingHistory(CONST.CB_ERROR_RING_SIZE),
    _openUntil: 0, _resetTimer: null,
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
            if (APS.lifecycle === APS_LIFECYCLE.RECOVERING) APS.lifecycle = APS_LIFECYCLE.READY;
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
            if (APS.lifecycle === APS_LIFECYCLE.RECOVERING) APS.lifecycle = APS_LIFECYCLE.READY;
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
    throttle(fn, time){ let last=0; return(...args)=>{ const n=Clock.wall(); if(n-last>=time){last=n;return fn(...args);} }; },
    debounce(fn, time){ let t; return(...args)=>{ clearTimeout(t); t=setTimeout(()=>fn(...args),time); }; },
    randomId(){ return getConfig().antiDetect.randomIds ? '_aps23_'+Math.random().toString(36).slice(2,10) : '_aps23'; }
};
