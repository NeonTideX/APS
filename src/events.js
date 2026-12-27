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

// Synchronous by design. Nested emissions run after the current subscribers.
// A fixed per-dispatch limit also bounds cycles between listener groups.
export const EventBus = {
    _listeners: new Map(),
    _queue: [],
    on(type, fn) {
        const previous = this._listeners.get(type) ?? [];
        this._listeners.set(type, [...previous, fn]);
        return () => {
            const current = this._listeners.get(type);
            if (current) this._listeners.set(type, current.filter(listener => listener !== fn));
        };
    },
    emit(type, payload) {
        if (!this._listeners.has(type)) return;
        if (this._queue.length >= LIMITS.EVENTBUS_QUEUE_MAX) {
            Telemetry.push({ type: 'eventbus-overflow', dropped: type });
            return;
        }
        this._queue.push({ type, payload });
        if (this._queue.length > 1) return;
        try {
            for (const event of this._queue) {
                for (const listener of this._listeners.get(event.type) ?? []) {
                    try { listener(event.payload); }
                    catch (error) { Logger.warn('event ' + event.type, error); }
                }
            }
        } finally { this._queue.length = 0; }
    },
    clear() {
        this._listeners.clear();
        this._queue.length = 0;
    }
};

export const MediaStore = {
    _instances: new Map(), _mediaMap: new WeakMap(), _activeId: null,
    _idCounter: 0, _listCache: null,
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
        EventBus.emit(APS_EVENTS.INSTANCE_ADDED, { instance, id });
        return id;
    },
    remove(media) {
        const id = this._mediaMap.get(media);
        if (id === undefined) return;
        const instance = this._instances.get(id);
        this._instances.delete(id); this._mediaMap.delete(media);
        this._listCache = null;
        if (this._activeId === id) this.setActive(null);
        EventBus.emit(APS_EVENTS.INSTANCE_REMOVED, { instance, id });
    },
    setActive(id) {
        if (this._activeId === id) return;
        const old = this._activeId; this._activeId = id;
        EventBus.emit(APS_EVENTS.ACTIVE_CHANGED, { old, current: id });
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
        this._activeId = null;
        this._listCache = null;
    },
};
