export class LRUCache<Key, Value> {
    private readonly _map = new Map<Key, { value: Value; expireAt: number }>();
    private _earliestExpiry = Infinity;
    constructor(private readonly _maxSize: number) {}
    set(key: Key, value: Value, ttl = Infinity) {
        if (this._map.has(key)) this._map.delete(key);
        else if (this._map.size >= this._maxSize) this._map.delete(this._map.keys().next().value!);
        const expireAt = ttl === Infinity || !isFinite(ttl) || ttl <= 0 ? Infinity : performance.now() + ttl;
        this._map.set(key, { value, expireAt });
        if (expireAt < this._earliestExpiry) this._earliestExpiry = expireAt;
    }
    _liveEntry(key: Key) {
        const entry = this._map.get(key);
        if (entry && entry.expireAt !== Infinity && performance.now() > entry.expireAt) {
            this._map.delete(key);
            return undefined;
        }
        return entry;
    }
    get(key: Key) {
        const entry = this._liveEntry(key);
        if (!entry) return undefined;
        this._map.delete(key);
        this._map.set(key, entry);
        return entry.value;
    }
    has(key: Key) {
        return this._liveEntry(key) !== undefined;
    }
    invalidate(key: Key) {
        this._map.delete(key);
    }
    clear() {
        this._map.clear();
        this._earliestExpiry = Infinity;
    }
    get size() {
        return this._map.size;
    }
    pruneExpired() {
        const now = performance.now();
        if (now < this._earliestExpiry) return;
        let newEarliest = Infinity;
        for (const [key, entry] of this._map) {
            if (entry.expireAt !== Infinity && now > entry.expireAt) this._map.delete(key);
            else if (entry.expireAt < newEarliest) newEarliest = entry.expireAt;
        }
        this._earliestExpiry = newEarliest;
    }
}

export class RingHistory<T> {
    private readonly _cap: number;
    private readonly _buf: (T | undefined)[];
    private _idx = 0;
    private _count = 0;
    constructor(capacity: number) {
        this._cap = Math.max(1, capacity | 0);
        this._buf = new Array(this._cap);
        this._idx = 0;
        this._count = 0;
    }
    push(item: T) {
        this._buf[this._idx] = item;
        this._idx = (this._idx + 1) % this._cap;
        if (this._count < this._cap) this._count++;
    }
    resize(capacity: number) {
        if (capacity === this._cap) return this;
        const next = new RingHistory<T>(capacity);
        for (const item of this) next.push(item);
        return next;
    }
    pushAll(items: readonly T[]) {
        for (let i = 0; i < items.length; i++) this.push(items[i]);
    }
    private _at(index: number): T {
        const start = this._count === this._cap ? this._idx : 0;
        return this._buf[(start + index) % this._cap]!;
    }
    toArray() {
        return this.writeTo([]);
    }
    writeTo(target: T[]) {
        target.length = this._count;
        for (let i = 0; i < this._count; i++) target[i] = this._at(i);
        return target;
    }
    last() {
        return this._at(this._count - 1);
    }
    first() {
        return this._at(0);
    }
    get length() {
        return this._count;
    }
    get capacity() {
        return this._cap;
    }
    clear() {
        this._buf.fill(undefined);
        this._idx = 0;
        this._count = 0;
    }
    *[Symbol.iterator]() {
        for (let i = 0; i < this._count; i++) yield this._at(i);
    }
    forEach(fn: (item: T, index: number) => void) {
        for (let i = 0; i < this._count; i++) fn(this._at(i), i);
    }
    filter(fn: (item: T, index: number) => boolean) {
        const result: T[] = [];
        this.forEach((value, i) => {
            if (fn(value, i)) result.push(value);
        });
        return result;
    }
    some(fn: (item: T, index: number) => boolean) {
        for (let i = 0; i < this._count; i++) if (fn(this._at(i), i)) return true;
        return false;
    }
    every(fn: (item: T, index: number) => boolean) {
        for (let i = 0; i < this._count; i++) if (!fn(this._at(i), i)) return false;
        return true;
    }
    reduce(fn: (acc: T, item: T, index: number) => T, ...args: [] | [T]) {
        if (!args.length && !this._count) throw new TypeError('Reduce of empty RingHistory');
        let acc = args.length ? args[0] : this.first();
        for (let i = args.length ? 0 : 1; i < this._count; i++) acc = fn(acc, this._at(i), i);
        return acc;
    }
    find(fn: (item: T, index: number) => boolean) {
        for (let i = 0; i < this._count; i++) {
            const value = this._at(i);
            if (fn(value, i)) return value;
        }
        return undefined;
    }
    aggregate<A>(fn: (acc: A, item: T, index: number) => A, initial: A) {
        let acc = initial;
        for (let i = 0; i < this._count; i++) acc = fn(acc, this._at(i), i);
        return acc;
    }
    slice(start = 0, end?: number) {
        const result: T[] = [];
        const limit = Math.min(this._count, end ?? this._count);
        for (let i = Math.max(0, start); i < limit; i++) result.push(this._at(i));
        return result;
    }
}
