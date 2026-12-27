import { LIMITS } from './config.js';
import { APS_EVENTS, CONST } from './core.js';
import { Logger, Utils } from './runtime.js';
import { Telemetry } from './telemetry.js';

export const Assert = {
    _enabled: false,
    enable() { this._enabled = true; },
    disable() { this._enabled = false; },
    invariant(cond, msg) {
        if (!this._enabled || cond) return;
        try { Logger.error('[ASSERT]', msg); } catch (_) { console.error('[APS23 ASSERT]', msg); }
        try { Telemetry.push({ type: 'assertion-failure', msg }); } catch (_) {}
    }
};

const EVENT_PRIORITY = Object.freeze({
    [APS_EVENTS.RECOVERY_ESCALATE]:10,[APS_EVENTS.RECOVERY_SUCCESS]:9,[APS_EVENTS.RECOVERY_FAILED]:9,
    [APS_EVENTS.BUFFER_WARNING]:8,[APS_EVENTS.CONFIG_CHANGED]:7,
    [APS_EVENTS.STATE_CHANGE]:6,[APS_EVENTS.ACTIVE_CHANGED]:6,
    [APS_EVENTS.INSTANCE_ADDED]:5,[APS_EVENTS.INSTANCE_REMOVED]:5,
    [APS_EVENTS.PERFORMANCE]:2,[APS_EVENTS.HEALTH]:2
});

export const EventBus = {
    events: new Map(), _emitting: false, _queue: [],
    on(type, fn) {
        if (!this.events.has(type)) this.events.set(type, new Set());
        const listeners = this.events.get(type);
        listeners.add(fn);
        return () => listeners.delete(fn);
    },
    emit(type, data) {
        const list = this.events.get(type);
        if (!list || list.size === 0) return;
        if (this._emitting) {
            if (this._queue.length >= LIMITS.EVENTBUS_QUEUE_MAX) {
                const prio = EVENT_PRIORITY[type] ?? 0;
                const minIdx = this._queue.findIndex(q => (q[2] ?? 0) < prio);
                if (minIdx >= 0) {
                    try { Telemetry.push({type:'eventbus-overflow',dropped:this._queue[minIdx][0]}); } catch(_){}
                    this._queue.splice(minIdx, 1);
                } else {
                    try { Telemetry.push({type:'eventbus-overflow',dropped:type}); } catch(_){}
                    Logger.warn('EventBus queue overflow, dropping:', type);
                    return;
                }
            }
            this._queue.push([type, data, EVENT_PRIORITY[type] ?? 0]);
            return;
        }
        this._emitting = true;
        try {
            this._dispatch(type, data);
            let head = 0;
            while (head < this._queue.length) { const [n,d] = this._queue[head++]; this._dispatch(n,d); }
        } finally {
            this._queue.length = 0;
            this._emitting = false;
        }
    },
    _dispatch(type, data) {
        const list = this.events.get(type);
        if (!list || list.size === 0) return;
        const snapshot = [...list];
        for (const fn of snapshot) { try { fn(data); } catch (e) { Logger.warn('event:'+type, e); } }
    },
    clear() {
        this.events.clear();
        this._queue.length = 0;
    }
};

export const MediaStore = {
    _instances: new Map(), _mediaMap: new WeakMap(), _activeId: null,
    _idCounter: 0, _subs: new Map(), _subsSorted: new Map(),
    _listCache: null,
    subscribe(event, fn, { scope='external', priority=0 } = {}) {
        if (!this._subs.has(event)) this._subs.set(event, new Map());
        this._subs.get(event).set(fn, { scope, priority });
        this._subsSorted.delete(event);
        return () => {
            this._subs.get(event)?.delete(fn);
            this._subsSorted.delete(event);
        };
    },
    _emit(event, data) {
        let sorted = this._subsSorted.get(event);
        if (!sorted) {
            const subscribers = this._subs.get(event);
            if (!subscribers?.size) return;
            sorted = [...subscribers].sort((a, b) => b[1].priority - a[1].priority);
            this._subsSorted.set(event, sorted);
        }
        for (const [fn] of sorted) { try { fn(data); } catch(e){ Logger.warn('MediaStore:'+event,e); } }
    },
    emitPageEvent(event, data) {
        const allowed = [APS_EVENTS.PAGE_VISIBLE,APS_EVENTS.PAGE_HIDDEN,APS_EVENTS.PAGE_FOCUS,APS_EVENTS.PAGE_BLUR];
        if (!allowed.includes(event)) return;
        this._emit(event, data);
    },
    notifyStateChange(record){ this._emit(APS_EVENTS.STATE_CHANGE, record); },
    _insert(media, instance) {
        const id = ++this._idCounter;
        instance.id = id;
        this._instances.set(id, instance);
        this._mediaMap.set(media, id);
        return id;
    },
    add(media, instance) {
        if (this._mediaMap.has(media)) return this._mediaMap.get(media);
        if (this._instances.size >= CONST.MEDIA_STORE_HARD_CAP) {
            Logger.warn('MediaStore: hard cap reached, rejecting add');
            return null;
        }
        Assert.invariant(Utils.isMedia(media), 'MediaStore.add: not a media element');
        const id = this._insert(media, instance);
        this._listCache = null;
        this._emit(APS_EVENTS.INSTANCE_ADDED, { instance, id });
        return id;
    },
    remove(media) {
        const id = this._mediaMap.get(media);
        if (id === undefined) return;
        const instance = this._instances.get(id);
        this._instances.delete(id); this._mediaMap.delete(media);
        this._listCache = null;
        if (this._activeId === id) this.setActive(null);
        this._emit(APS_EVENTS.INSTANCE_REMOVED, { instance, id });
    },
    setActive(id) {
        if (this._activeId === id) return;
        const old = this._activeId; this._activeId = id;
        this._emit(APS_EVENTS.ACTIVE_CHANGED, { old, current: id });
    },
    get(media){ const id = this._mediaMap.get(media); return id !== undefined ? this._instances.get(id) : undefined; },
    getById(id){ return this._instances.get(id); },
    getActive(){ return this._activeId !== null ? this._instances.get(this._activeId) ?? null : null; },
    list() {
        if (!this._listCache) this._listCache = [...this._instances.values()];
        return this._listCache;
    },
    forEach(fn){ for(const ins of this._instances.values()) fn(ins); },
    get size(){ return this._instances.size; },
    clear() {
        this._instances.clear(); this._mediaMap = new WeakMap();
        this._activeId = null; this._subs.clear(); this._subsSorted.clear();
        this._listCache = null;
    },
};

export const MEDIA_EVENTS = Object.freeze({
    PLAY_STARTED:'media:play-started', PLAYING:'media:playing', PAUSED:'media:paused',
    BUFFERING:'media:buffering', STALLED:'media:stalled', ENDED:'media:ended',
    PROGRESS:'media:progress', VOLUME_CHANGED:'media:volume-changed',
    EMPTIED:'media:emptied', ERROR_OCCURRED:'media:error', INTERACTION:'media:interaction'
});
