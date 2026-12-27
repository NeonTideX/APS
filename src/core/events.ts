import type { Transition } from './model.ts';
import type { MediaInstance } from './model.ts';
import { LIMITS } from './config.ts';
import { APS_EVENTS, CONST } from './primitives.ts';
import { Logger, Utils } from './runtime.ts';
import { Telemetry } from './telemetry.ts';

export const Assert = {
    _enabled: false,
    enable() {
        this._enabled = true;
    },
    disable() {
        this._enabled = false;
    },
    invariant(cond: boolean, msg: string) {
        if (!this._enabled || cond) return;
        try {
            Logger.error('[ASSERT]', msg);
        } catch (_) {
            console.error('[APS23 ASSERT]', msg);
        }
        try {
            Telemetry.push({ type: 'assertion-failure', msg });
        } catch (_) {}
    },
};

interface Signals {
    [APS_EVENTS.INSTANCE_ADDED]: { instance: MediaInstance; id: number };
    [APS_EVENTS.INSTANCE_REMOVED]: { instance: MediaInstance; id: number };
    [APS_EVENTS.ACTIVE_CHANGED]: { old: number | null; current: number | null };
    [APS_EVENTS.STATE_CHANGE]: Transition & { media: HTMLMediaElement; instance: MediaInstance };
    [APS_EVENTS.RECOVERY_SUCCESS]: MediaInstance;
    [APS_EVENTS.RECOVERY_FAILED]: MediaInstance;
    [APS_EVENTS.RECOVERY_ESCALATE]: { instance: MediaInstance; from: number; to: number };
    [APS_EVENTS.LIFECYCLE_CHANGED]: { to: import('./primitives.ts').LifecycleState };
    [APS_EVENTS.CONFIG_CHANGED]: unknown;
}
type SignalMap = Signals &
    Record<Exclude<(typeof APS_EVENTS)[keyof typeof APS_EVENTS], keyof Signals>, Record<string, never>>;

// Nested emissions are serialized. Dispatch snapshots subscribers at emit time.
class SignalBus<Events> {
    private listeners: { [K in keyof Events]?: Array<(payload: Events[K]) => void> } = {};
    private queue: Array<() => void> = [];
    on<K extends keyof Events>(type: K, fn: (payload: Events[K]) => void) {
        const previous = this.listeners[type] ?? [];
        this.listeners[type] = [...previous, fn];
        return () => {
            this.listeners[type] = this.listeners[type]?.filter((listener) => listener !== fn);
        };
    }
    emit<K extends keyof Events>(type: K, payload: Events[K]) {
        const subscribers = this.listeners[type];
        if (!subscribers?.length) return;
        if (this.queue.length >= LIMITS.EVENTBUS_QUEUE_MAX) {
            Telemetry.push({ type: 'eventbus-overflow', dropped: String(type) });
            return;
        }
        this.queue.push(() => {
            for (const listener of subscribers) {
                try {
                    listener(payload);
                } catch (error) {
                    Logger.warn('event ' + String(type), error);
                }
            }
        });
        if (this.queue.length > 1) return;
        try {
            for (const dispatch of this.queue) dispatch();
        } finally {
            this.queue.length = 0;
        }
    }
    clear() {
        this.listeners = {};
        this.queue.length = 0;
    }
}

export const EventBus = new SignalBus<SignalMap>();

export const MediaStore = {
    _instances: new Map<number, MediaInstance>(),
    _mediaMap: new WeakMap<HTMLMediaElement, number>(),
    _activeId: null as number | null,
    _idCounter: 0,
    _listCache: null as MediaInstance[] | null,
    _insert(media: HTMLMediaElement, instance: MediaInstance) {
        const id = ++this._idCounter;
        instance.id = id;
        this._instances.set(id, instance);
        this._mediaMap.set(media, id);
        return id;
    },
    add(media: HTMLMediaElement, instance: MediaInstance) {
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
    remove(media: HTMLMediaElement) {
        const id = this._mediaMap.get(media);
        if (id === undefined) return;
        const instance = this._instances.get(id)!;
        this._instances.delete(id);
        this._mediaMap.delete(media);
        this._listCache = null;
        if (this._activeId === id) this.setActive(null);
        EventBus.emit(APS_EVENTS.INSTANCE_REMOVED, { instance, id });
    },
    setActive(id: number | null) {
        if (this._activeId === id) return;
        const old = this._activeId;
        this._activeId = id;
        EventBus.emit(APS_EVENTS.ACTIVE_CHANGED, { old, current: id });
    },
    get(media: HTMLMediaElement) {
        const id = this._mediaMap.get(media);
        return id !== undefined ? this._instances.get(id) : undefined;
    },
    getById(id: number | null) {
        return id === null ? undefined : this._instances.get(id);
    },
    getActive() {
        return this._activeId !== null ? (this._instances.get(this._activeId) ?? null) : null;
    },
    list() {
        if (!this._listCache) this._listCache = [...this._instances.values()];
        return this._listCache;
    },
    forEach(fn: (ins: MediaInstance) => void) {
        for (const ins of this._instances.values()) fn(ins);
    },
    get size() {
        return this._instances.size;
    },
    clear() {
        this._instances.clear();
        this._mediaMap = new WeakMap();
        this._activeId = null;
        this._listCache = null;
    },
};
