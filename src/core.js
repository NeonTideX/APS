/**
 * @typedef {Object} MediaInstance
 * @property {HTMLMediaElement} media
 * @property {string} state
 * @property {boolean} userPaused
 * @property {number} created
 * @property {number} lastTime
 * @property {number} lastProgress
 * @property {number} lastPlay
 * @property {number} lastPause
 * @property {number} lastInteraction
 * @property {number} score
 * @property {number} id
 * @property {AbortController} ac
 * @property {RingHistory} historyRing
 * @property {boolean} recovering
 * @property {number} recoveryLevel
 * @property {number} escalateCount
 * @property {string|null} _recoveryReason
 * @property {number|null} _hlsTimer
 * @property {boolean} _hlsActive
 * @property {number} _hlsNoProgress
 * @property {number} _hlsLastTime
 * @property {boolean} _transitioning
 * @property {boolean|undefined} restoreMute
 * @property {number|null} _muteRestoreTimer
 * @property {boolean} _reloading
 * @property {number|null} _emptiedTimer
 * @property {{playCount:number,pauseCount:number,errorCount:number,recoverCount:number,escalateCount:number}} metrics
 */

/**
 * @typedef {Object} SafeResult
 * @property {boolean} ok
 * @property {*} value
 * @property {Error} [error]
 */

export const APS_LIFECYCLE = Object.freeze({
    CREATED:    'created',
    BOOTING:    'booting',
    READY:      'ready',
    DEGRADED:   'degraded',
    RECOVERING: 'recovering',
    STOPPED:    'stopped'
});

export const APS = {
    name: 'APS',
    version: __APS_VERSION__,
    started: false,
    destroyed: false,
    bootTime: Date.now(),
    lifecycle: APS_LIFECYCLE.CREATED
};

export const APS_EVENTS = Object.freeze({
    RECOVERY_ESCALATE:   'recovery:escalate',
    RECOVERY_SUCCESS:    'recovery-success',
    RECOVERY_FAILED:     'recovery-failed',
    BUFFER_WARNING:      'buffer-warning',
    PERFORMANCE:         'performance',
    HEALTH:              'health',
    CONFIG_CHANGED:      'config:changed',
    FRAME_MEDIA:         'frame:media',
    DRM_UPDATE:          'drm-update',
    MSE_BUFFER_CREATED:  'mse-buffer-created',
    PAGE_VISIBLE:        'page:visible',
    PAGE_HIDDEN:         'page:hidden',
    PAGE_FOCUS:          'page:focus',
    PAGE_BLUR:           'page:blur',
    INSTANCE_ADDED:      'instance:added',
    INSTANCE_REMOVED:    'instance:removed',
    ACTIVE_CHANGED:      'active:changed',
    STATE_CHANGE:        'state:change',
    ONLINE_CHANGED:      'network:online',
    OFFLINE_CHANGED:     'network:offline',
    LIFECYCLE_CHANGED:   'lifecycle:changed'
});

export class APSError extends Error {
    constructor(msg, { code = 'E_UNKNOWN', severity = 'warn', recoverable = true, cause = null } = {}) {
        super(msg, cause ? { cause } : undefined);
        this.name = 'APSError';
        this.code = code;
        this.severity = severity;
        this.recoverable = recoverable;
    }
    toJSON() {
        return {
            name: this.name, message: this.message, code: this.code,
            severity: this.severity, recoverable: this.recoverable,
            stack: this.stack ? this.stack.substring(0, CONST.STACK_TRACE_MAX) : null
        };
    }
}

export const REASONS = Object.freeze({
    REGISTER:              'register',
    NATIVE_PLAY:           'native-play',
    PLAYING:               'playing',
    USER:                  'user',
    MULTI_PAUSE_GUARD:     'multi-pause-guard',
    AUTO:                  'auto',
    BUFFERING:             'buffering',
    STALLED:               'stalled',
    ENDED:                 'ended',
    MEDIA_ERROR:           'media-error',
    WATCHDOG:              'watchdog',
    STATE_TIMEOUT_PREFIX:  'state-timeout:',
    RECOVERY_PREFIX:       'recovery:',
    BRIDGE_PREFIX:         'bridge:',
    RECOVER_ENDED:         'recover-ended',
    BLOCKED_BY_LEARNING:   'blocked-by-learning',
    RECOVERY_SUCCESS:      'recovery-success',
    RECOVERY_FAILED:       'recovery-failed',
    RECOVERY_TIMEOUT:      'recovery-timeout',
    ESCALATED_PREFIX:      'escalated:L',
    MAX_LEVEL_REACHED:     'max-level-reached',
    NO_ESCALATION_STRATEGY:'no-escalation-strategy',
    MISSING_ESCALATION_DEF:'missing-escalation-def',
    ESCALATION_COND_BLOCKED:'escalation-condition-blocked:',
    ALL_LEVELS_EXHAUSTED:  'all-levels-exhausted',
    CLEAR_USER_PAUSE:      'clear-user-pause',
    ENCRYPTED:             'encrypted',
    WAITING_KEY:           'waiting-key'
});

export const PAUSE_CAUSES = Object.freeze([
    'visibility', 'focus', 'idle_timer', 'ad', 'site_logic', 'autoplay_policy'
]);

export const CONST = deepFreeze({
    /* Timing (ms) */
    MS_PER_DAY:                  86_400_000,
    LEARNING_FAIL_EXPIRY_DAYS:   7,
    BOOT_TIMEOUT_MS:             10_000,
    BOOT_MAX_POLL_DELAY:         2_000,
    BOOT_INITIAL_DELAY:          50,
    BOOT_DELAY_MULTIPLIER:       1.5,
    RULE_FETCH_TIMEOUT_MS:       10_000,
    LOCK_CHECK_INTERVAL:         5_000,
    PERF_MONITOR_INTERVAL:       2_000,
    PERF_SAMPLE_SIZE:            20,
    SCORE_FULL_INTERVAL:         30_000,
    SCORE_INCREMENTAL_INTERVAL:  2_000,
    WAKE_MONITOR_INTERVAL:       15_000,
    STREAM_MONITOR_INTERVAL:     3_000,
    BG_BUFFER_SAMPLE_INTERVAL:   5_000,
    STRATEGY_REWEIGHT_INTERVAL:  60_000,
    MEMORY_GUARD_INTERVAL:       30_000,
    UTILITY_CLEAN_INTERVAL:      5_000,

    /* Scoring */
    SCORE_CHANGE_EPSILON:        0.01,
    NEUTRAL_CONFIDENCE:          0.5,
    PROGRESS_GAUSS_SIGMA:        0.35,
    MOMENTUM_DECAY_MS:           10_000,
    DURATION_SCORE_MAX_MS:       300_000,
    CONTAINER_BASE_SCORE:        0.2,
    CONTAINER_PLAYER_CLASS_SCORE:0.6,
    CONTAINER_Z_DIVISOR:         200,
    CONTAINER_Z_WEIGHT:          0.4,
    CONTAINER_DEPTH_DIVISOR:     8,
    CONTAINER_DEPTH_WEIGHT:      0.2,

    /* Scheduler */
    TASK_MAX_CONSECUTIVE_ERRORS: 5,

    /* CircuitBreaker */
    HALF_OPEN_MAX_PROBES:        3,
    CB_ERROR_RING_SIZE:          500,

    /* Recovery Budget */
    RECOVERY_BUDGET_MAX:         30,
    RECOVERY_BUDGET_WINDOW_MS:   10_000,

    /* MediaSession */
    MEDIA_SESSION_SEEK_STEP:     10,

    /* SafeRegex */
    REGEX_MAX_PATTERN_LEN:       200,
    REGEX_MAX_TEST_LEN:          10_000,
    REGEX_CACHE_SIZE:            200,

    /* Clock */
    CLOCK_SYNC_INTERVAL:         30_000,

    /* LRU */
    LRU_DEFAULT_SIZE:            300,

    /* MediaStore */
    MEDIA_STORE_HARD_CAP:        50,

    /* FrameBridge */
    TARGET_ORIGIN_MAX_LEN:       256,

    /* ConfigValidator string limits */
    CONFIG_STR_MAX_LEN:          50,
    CONFIG_ARRAY_STR_MAX_LEN:    500,

    /* Misc */
    STACK_TRACE_MAX:             500,
    SCHEDULER_JITTER_FACTOR:     0.1
});

export function deepFreeze(obj) {
    if (obj === null || typeof obj !== 'object') return obj;
    Object.freeze(obj);
    for (const key of Object.getOwnPropertyNames(obj)) {
        const val = obj[key];
        if (val !== null && typeof val === 'object' && !Object.isFrozen(val)) deepFreeze(val);
    }
    return obj;
}

export function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
export function clamp01(v) { return clamp(v, 0, 1); }

export const Clock = {
    _offset: Date.now() - performance.now(),
    _lastSyncMono: 0,
    wall() { return Date.now(); },
    mono() { return performance.now(); },
    now() {
        const mono = performance.now();
        if (mono - this._lastSyncMono > CONST.CLOCK_SYNC_INTERVAL) this.resync();
        return mono + this._offset;
    },
    resync() {
        this._offset = Date.now() - performance.now();
        this._lastSyncMono = performance.now();
    },
    drift() { return Math.abs(Date.now() - (performance.now() + this._offset)); },
};

export class CancellationToken {
    #controller = new AbortController();
    #listeners = new Set();
    cancel() {
        if (this.#controller.signal.aborted) return;
        this.#controller.abort();
        for (const fn of this.#listeners) { try { fn(); } catch (_) {} }
        this.#listeners.clear();
    }
    get cancelled() { return this.#controller.signal.aborted; }
    get signal() { return this.#controller.signal; }
    onCancel(fn) {
        if (this.cancelled) { try { fn(); } catch (_) {} return; }
        this.#listeners.add(fn);
    }
    removeCancelListener(fn) { this.#listeners.delete(fn); }
    throwIfCancel() {
        if (this.cancelled) throw new APSError('Operation cancelled', { code: 'E_CANCELLED', recoverable: false });
    }
    static timeout(ms) {
        const token = new CancellationToken();
        const id = setTimeout(() => token.cancel(), ms);
        token.onCancel(() => clearTimeout(id));
        token.dispose = () => { clearTimeout(id); token.cancel(); };
        return token;
    }
    static linked(...tokens) {
        const combined = new CancellationToken();
        const cleanups = [];
        combined.onCancel(() => { for (const c of cleanups) c(); cleanups.length = 0; });
        for (const t of tokens) {
            if (t.cancelled) { combined.cancel(); return combined; }
            const fn = () => combined.cancel();
            t.onCancel(fn);
            cleanups.push(() => t.removeCancelListener(fn));
        }
        return combined;
    }

    // Settle the caller on cancellation even when an external promise hangs.
    run(task) {
        return new Promise((resolve, reject) => {
            const cancelled = () => reject(new APSError('Operation cancelled', {
                code: 'E_CANCELLED', recoverable: false
            }));
            this.onCancel(cancelled);
            Promise.resolve().then(() => {
                this.throwIfCancel();
                return task();
            }).then(resolve, reject).finally(() => this.removeCancelListener(cancelled));
        });
    }
}

export const SafeRegex = {
    _cache: null,
    _DANGEROUS_PATTERNS: [
        /(\+|\*)\s*\)\s*(\+|\*)/, /\([^)]*\|[^)]*\)\s*(\+|\*)/,
        /\([^)]*\)\s*\{[^}]*\}\s*(\+|\*)/, /(\+|\*)\s*\)\s*\{/,
        /\[.*\][+*]\)[+*]/, /\(\?:[^)]*[+*]\)[+*]/,
        /\{[^}]*\}\s*\)\s*(\+|\*)/, /\{[^}]*\}\s*\)\s*\{/
    ],
    _ensureCache() { if (!this._cache) this._cache = new LRUCache(CONST.REGEX_CACHE_SIZE); },
    _isDangerous(pattern) {
        for (const re of this._DANGEROUS_PATTERNS) {
            try { if (re.test(pattern)) return true; } catch (_) {}
        }
        return false;
    },
    create(pattern, flags = '') {
        if (!pattern || typeof pattern !== 'string') return null;
        if (pattern.length > CONST.REGEX_MAX_PATTERN_LEN) return null;
        if (this._isDangerous(pattern)) return null;
        this._ensureCache();
        const cacheKey = pattern + '|' + flags;
        const cached = this._cache.get(cacheKey);
        if (cached) return cached;
        try { const re = new RegExp(pattern, flags); this._cache.set(cacheKey, re); return re; }
        catch (_) { return null; }
    },
    test(pattern, str) {
        const re = this.create(pattern);
        if (!re) return false;
        try {
            const safeStr = str.length > CONST.REGEX_MAX_TEST_LEN ? str.slice(0, CONST.REGEX_MAX_TEST_LEN) : str;
            return re.test(safeStr);
        } catch (_) { return false; }
    }
};

export const LOG_LEVEL = Object.freeze({ ERROR:1, WARN:2, INFO:3, LOG:4, DEBUG:5, TRACE:6 });

export const TIMING = deepFreeze({
    TIMEUPDATE_EPSILON:0.1, SEEK_NUDGE:0.05, DRM_RETRY_DELAY:200,
    USER_EVENT_WINDOW:150, HARD_RELOAD_CLEAR_WAIT:300, HARD_RELOAD_LOAD_WAIT:500,
    MUTED_RESTORE_DEFAULT:2000,
    GLOBAL_RECOVER_DELAY:500, VISIBILITY_RECOVER_DELAY:500, AUDIO_RESUME_TIMEOUT:60000,
    LONG_HIDDEN_THRESHOLD:300_000, PLAYER_DELEGATE_WAIT:500,
    RECOVER_ENDED_SEEK:0.2, BUFFER_VELOCITY_WINDOW:1000, PRIORITY_AGE_INTERVAL:5000,
    LOCK_MAX_HOLD:300_000, WAKELOCK_DEBOUNCE:2000, WORKER_FLUSH_THROTTLE:3000,
    FPS_EMA_ALPHA:0.9, FRAME_BUDGET_MS:16.67, MIN_SCHEDULER_DELAY:50,
    RETRY_BASE_MS:300, RETRY_MAX_DELAY:5000, DOM_OBSERVER_QUEUE_MAX:500,
    DOM_OBSERVER_BG_DELAY:100, VISIBILITY_COMPENSATE_MS:200, VISIBILITY_COMPENSATE_MAX:3
});

export const THRESHOLDS = deepFreeze({
    FPS_HIGH_LOAD:20, FPS_MEDIUM_LOAD:40,
    SCHEDULER_SCALE_HIGH:2, SCHEDULER_SCALE_MEDIUM:1.5, SCHEDULER_SCALE_NORMAL:1,
    RECOVERY_THROTTLE_BASE:1000, RECOVERY_THROTTLE_MAX:60000,
    LOW_CONFIDENCE_BLOCK:0.3, VERY_LOW_CONFIDENCE:0.4,
    MIN_BUFFER_AHEAD:1, READY_STATE_MIN:2, READY_STATE_HAVE_FUTURE:3,
    WATCHDOG_BUFFER_SAFE:2, STACK_SUBSTRING_MAX:400,
    RULE_MAX_LENGTH:10000, RULE_NAME_MAX:100, RULE_MATCH_MAX:500, RULE_FN_BODY_MAX:5000,
    STRATEGY_FALLBACK_PRIORITY_PENALTY:50, MEMORY_PRESSURE_RATIO:0.85,
    MAX_AGED_PRIORITY:14,
    WORKER_PING_MIN:500, WORKER_PING_MAX:60000, LEARNING_PRUNE_TRIGGER:1.2
});

export class LRUCache {
    constructor(maxSize = CONST.LRU_DEFAULT_SIZE) {
        this._map = new Map(); this._maxSize = maxSize; this._earliestExpiry = Infinity;
    }
    set(key, value, ttl = Infinity) {
        if (this._map.has(key)) this._map.delete(key);
        else if (this._map.size >= this._maxSize) this._map.delete(this._map.keys().next().value);
        const expireAt = (ttl === Infinity || !isFinite(ttl) || ttl <= 0) ? Infinity : Clock.wall() + ttl;
        this._map.set(key, { value, expireAt });
        if (expireAt < this._earliestExpiry) this._earliestExpiry = expireAt;
    }
    _liveEntry(key) {
        const entry = this._map.get(key);
        if (entry && entry.expireAt !== Infinity && Clock.wall() > entry.expireAt) {
            this._map.delete(key);
            return undefined;
        }
        return entry;
    }
    get(key) {
        const entry = this._liveEntry(key);
        if (!entry) return undefined;
        this._map.delete(key); this._map.set(key, entry);
        return entry.value;
    }
    has(key) { return this._liveEntry(key) !== undefined; }
    invalidate(key) { this._map.delete(key); }
    clear() { this._map.clear(); this._earliestExpiry = Infinity; }
    get size() { return this._map.size; }
    pruneExpired() {
        const now = Clock.wall();
        if (now < this._earliestExpiry) return;
        let newEarliest = Infinity;
        for (const [key, entry] of this._map) {
            if (entry.expireAt !== Infinity && now > entry.expireAt) this._map.delete(key);
            else if (entry.expireAt < newEarliest) newEarliest = entry.expireAt;
        }
        this._earliestExpiry = newEarliest;
    }
}

export class RingHistory {
    constructor(capacity) {
        this._cap = Math.max(1, capacity | 0);
        this._buf = new Array(this._cap); this._idx = 0; this._count = 0;
    }
    push(item) {
        this._buf[this._idx] = item;
        this._idx = (this._idx + 1) % this._cap;
        if (this._count < this._cap) this._count++;
    }
    pushAll(items) { for (let i = 0; i < items.length; i++) this.push(items[i]); }
    _at(index) {
        const start = this._count === this._cap ? this._idx : 0;
        return this._buf[(start + index) % this._cap];
    }
    toArray() { return this.writeTo([]); }
    writeTo(target) {
        target.length = this._count;
        for (let i = 0; i < this._count; i++) target[i] = this._at(i);
        return target;
    }
    last() { return this._at(this._count - 1); }
    first() { return this._at(0); }
    get length() { return this._count; }
    get capacity() { return this._cap; }
    clear() { this._buf.fill(undefined); this._idx = 0; this._count = 0; }
    *[Symbol.iterator]() {
        for (let i = 0; i < this._count; i++) yield this._at(i);
    }
    forEach(fn) {
        for (let i = 0; i < this._count; i++) fn(this._at(i), i);
    }
    filter(fn) {
        const result = [];
        this.forEach((value, i) => { if (fn(value, i)) result.push(value); });
        return result;
    }
    some(fn) {
        for (let i = 0; i < this._count; i++) if (fn(this._at(i), i)) return true;
        return false;
    }
    every(fn) {
        for (let i = 0; i < this._count; i++) if (!fn(this._at(i), i)) return false;
        return true;
    }
    reduce(fn, ...args) {
        const hasInitial = args.length > 0;
        if (!hasInitial && !this._count) throw new TypeError('Reduce of empty RingHistory');
        let acc = hasInitial ? args[0] : this.first();
        for (let i = hasInitial ? 0 : 1; i < this._count; i++) acc = fn(acc, this._at(i), i);
        return acc;
    }
    find(fn) {
        for (let i = 0; i < this._count; i++) {
            const value = this._at(i);
            if (fn(value, i)) return value;
        }
        return undefined;
    }
    aggregate(fn, initial) { return this.reduce(fn, initial); }
    slice(start = 0, end) {
        const result = [];
        const limit = Math.min(this._count, end ?? this._count);
        for (let i = Math.max(0, start); i < limit; i++) result.push(this._at(i));
        return result;
    }
}

export const MEDIA_STATE = Object.freeze({
    UNKNOWN: 'unknown', IDLE: 'idle', PLAYING: 'playing',
    PAUSED_USER: 'paused_user', PAUSED_AUTO: 'paused_auto',
    BUFFERING: 'buffering', STALLED: 'stalled', ENDED: 'ended',
    RECOVERING: 'recovering', VERIFIED: 'verified',
    ERROR: 'error', DRM: 'drm', FAILED: 'failed', DESTROYED: 'destroyed'
});
