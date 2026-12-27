// ==UserScript==
// @name         AntiPause Suite V1
// @namespace    aps-v23
// @version      1.1.0
// @description  Recover unexpected media pauses with user-intent detection, playback monitoring, and background support.
// @homepageURL  https://github.com/NeonTideX/APS
// @supportURL   https://github.com/NeonTideX/APS/issues
// @match        *://*/*
// @run-at       document-start
// @grant        none
// @noframes
// @license      GPL-3.0-or-later
// ==/UserScript==

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (c) 2026 AntiPause Suite contributors
// This program is free software: you can redistribute it and/or modify it
// under the terms of the GNU General Public License as published by the
// Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
// This program is distributed without any warranty. See LICENSE for details.

// Generated from src/ with npm run build. Edit the source modules.
'use strict';
(() => {
  // src/core.js
  var APS_LIFECYCLE = Object.freeze({
    CREATED: "created",
    BOOTING: "booting",
    READY: "ready",
    DEGRADED: "degraded",
    RECOVERING: "recovering",
    STOPPED: "stopped"
  });
  var APS = {
    name: "APS",
    version: "1.1.0",
    started: false,
    destroyed: false,
    bootTime: Date.now(),
    lifecycle: APS_LIFECYCLE.CREATED
  };
  var APS_EVENTS = Object.freeze({
    RECOVERY_ESCALATE: "recovery:escalate",
    RECOVERY_SUCCESS: "recovery-success",
    RECOVERY_FAILED: "recovery-failed",
    BUFFER_WARNING: "buffer-warning",
    PERFORMANCE: "performance",
    HEALTH: "health",
    CONFIG_CHANGED: "config:changed",
    FRAME_MEDIA: "frame:media",
    DRM_UPDATE: "drm-update",
    MSE_BUFFER_CREATED: "mse-buffer-created",
    PAGE_VISIBLE: "page:visible",
    PAGE_HIDDEN: "page:hidden",
    PAGE_FOCUS: "page:focus",
    PAGE_BLUR: "page:blur",
    INSTANCE_ADDED: "instance:added",
    INSTANCE_REMOVED: "instance:removed",
    ACTIVE_CHANGED: "active:changed",
    STATE_CHANGE: "state:change",
    ONLINE_CHANGED: "network:online",
    OFFLINE_CHANGED: "network:offline",
    LIFECYCLE_CHANGED: "lifecycle:changed"
  });
  var APSError = class extends Error {
    constructor(msg, { code = "E_UNKNOWN", severity = "warn", recoverable = true, cause = null } = {}) {
      super(msg, cause ? { cause } : void 0);
      this.name = "APSError";
      this.code = code;
      this.severity = severity;
      this.recoverable = recoverable;
    }
    toJSON() {
      return {
        name: this.name,
        message: this.message,
        code: this.code,
        severity: this.severity,
        recoverable: this.recoverable,
        stack: this.stack ? this.stack.substring(0, CONST.STACK_TRACE_MAX) : null
      };
    }
  };
  var REASONS = Object.freeze({
    REGISTER: "register",
    NATIVE_PLAY: "native-play",
    PLAYING: "playing",
    USER: "user",
    MULTI_PAUSE_GUARD: "multi-pause-guard",
    AUTO: "auto",
    BUFFERING: "buffering",
    STALLED: "stalled",
    ENDED: "ended",
    MEDIA_ERROR: "media-error",
    WATCHDOG: "watchdog",
    STATE_TIMEOUT_PREFIX: "state-timeout:",
    RECOVERY_PREFIX: "recovery:",
    BRIDGE_PREFIX: "bridge:",
    RECOVER_ENDED: "recover-ended",
    BLOCKED_BY_LEARNING: "blocked-by-learning",
    RECOVERY_SUCCESS: "recovery-success",
    RECOVERY_FAILED: "recovery-failed",
    RECOVERY_TIMEOUT: "recovery-timeout",
    ESCALATED_PREFIX: "escalated:L",
    MAX_LEVEL_REACHED: "max-level-reached",
    NO_ESCALATION_STRATEGY: "no-escalation-strategy",
    MISSING_ESCALATION_DEF: "missing-escalation-def",
    ESCALATION_COND_BLOCKED: "escalation-condition-blocked:",
    ALL_LEVELS_EXHAUSTED: "all-levels-exhausted",
    CLEAR_USER_PAUSE: "clear-user-pause",
    ENCRYPTED: "encrypted",
    WAITING_KEY: "waiting-key"
  });
  var PAUSE_CAUSES = Object.freeze([
    "visibility",
    "focus",
    "idle_timer",
    "ad",
    "site_logic",
    "autoplay_policy"
  ]);
  var CONST = deepFreeze({
    /* Timing (ms) */
    MS_PER_DAY: 864e5,
    LEARNING_FAIL_EXPIRY_DAYS: 7,
    BOOT_TIMEOUT_MS: 1e4,
    BOOT_MAX_POLL_DELAY: 2e3,
    BOOT_INITIAL_DELAY: 50,
    BOOT_DELAY_MULTIPLIER: 1.5,
    RULE_FETCH_TIMEOUT_MS: 1e4,
    LOCK_CHECK_INTERVAL: 5e3,
    PERF_MONITOR_INTERVAL: 2e3,
    PERF_SAMPLE_SIZE: 20,
    SCORE_FULL_INTERVAL: 3e4,
    SCORE_INCREMENTAL_INTERVAL: 2e3,
    WAKE_MONITOR_INTERVAL: 15e3,
    STREAM_MONITOR_INTERVAL: 3e3,
    BG_BUFFER_SAMPLE_INTERVAL: 5e3,
    STRATEGY_REWEIGHT_INTERVAL: 6e4,
    MEMORY_GUARD_INTERVAL: 3e4,
    UTILITY_CLEAN_INTERVAL: 5e3,
    /* Scoring */
    SCORE_CHANGE_EPSILON: 0.01,
    NEUTRAL_CONFIDENCE: 0.5,
    PROGRESS_GAUSS_SIGMA: 0.35,
    MOMENTUM_DECAY_MS: 1e4,
    DURATION_SCORE_MAX_MS: 3e5,
    CONTAINER_BASE_SCORE: 0.2,
    CONTAINER_PLAYER_CLASS_SCORE: 0.6,
    CONTAINER_Z_DIVISOR: 200,
    CONTAINER_Z_WEIGHT: 0.4,
    CONTAINER_DEPTH_DIVISOR: 8,
    CONTAINER_DEPTH_WEIGHT: 0.2,
    /* Scheduler */
    TASK_MAX_CONSECUTIVE_ERRORS: 5,
    /* CircuitBreaker */
    HALF_OPEN_MAX_PROBES: 3,
    CB_ERROR_RING_SIZE: 500,
    /* Recovery Budget */
    RECOVERY_BUDGET_MAX: 30,
    RECOVERY_BUDGET_WINDOW_MS: 1e4,
    /* MediaSession */
    MEDIA_SESSION_SEEK_STEP: 10,
    /* SafeRegex */
    REGEX_MAX_PATTERN_LEN: 200,
    REGEX_MAX_TEST_LEN: 1e4,
    REGEX_CACHE_SIZE: 200,
    /* Clock */
    CLOCK_SYNC_INTERVAL: 3e4,
    /* LRU */
    LRU_DEFAULT_SIZE: 300,
    /* MediaStore */
    MEDIA_STORE_HARD_CAP: 50,
    /* FrameBridge */
    TARGET_ORIGIN_MAX_LEN: 256,
    /* ConfigValidator string limits */
    CONFIG_STR_MAX_LEN: 50,
    CONFIG_ARRAY_STR_MAX_LEN: 500,
    /* Misc */
    STACK_TRACE_MAX: 500,
    SCHEDULER_JITTER_FACTOR: 0.1
  });
  function deepFreeze(obj) {
    if (obj === null || typeof obj !== "object") return obj;
    Object.freeze(obj);
    for (const key of Object.getOwnPropertyNames(obj)) {
      const val = obj[key];
      if (val !== null && typeof val === "object" && !Object.isFrozen(val)) deepFreeze(val);
    }
    return obj;
  }
  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }
  function clamp01(v) {
    return clamp(v, 0, 1);
  }
  var Clock = {
    _offset: Date.now() - performance.now(),
    _lastSyncMono: 0,
    wall() {
      return Date.now();
    },
    mono() {
      return performance.now();
    },
    now() {
      const mono = performance.now();
      if (mono - this._lastSyncMono > CONST.CLOCK_SYNC_INTERVAL) this.resync();
      return mono + this._offset;
    },
    resync() {
      this._offset = Date.now() - performance.now();
      this._lastSyncMono = performance.now();
    },
    drift() {
      return Math.abs(Date.now() - (performance.now() + this._offset));
    }
  };
  var CancellationToken = class _CancellationToken {
    #controller = new AbortController();
    #listeners = /* @__PURE__ */ new Set();
    cancel() {
      if (this.#controller.signal.aborted) return;
      this.#controller.abort();
      for (const fn of this.#listeners) {
        try {
          fn();
        } catch (_) {
        }
      }
      this.#listeners.clear();
    }
    get cancelled() {
      return this.#controller.signal.aborted;
    }
    get signal() {
      return this.#controller.signal;
    }
    onCancel(fn) {
      if (this.cancelled) {
        try {
          fn();
        } catch (_) {
        }
        return;
      }
      this.#listeners.add(fn);
    }
    removeCancelListener(fn) {
      this.#listeners.delete(fn);
    }
    throwIfCancel() {
      if (this.cancelled) throw new APSError("Operation cancelled", { code: "E_CANCELLED", recoverable: false });
    }
    static timeout(ms) {
      const token = new _CancellationToken();
      const id = setTimeout(() => token.cancel(), ms);
      token.onCancel(() => clearTimeout(id));
      token.dispose = () => {
        clearTimeout(id);
        token.cancel();
      };
      return token;
    }
    static linked(...tokens) {
      const combined = new _CancellationToken();
      const cleanups = [];
      combined.onCancel(() => {
        for (const c of cleanups) c();
        cleanups.length = 0;
      });
      for (const t of tokens) {
        if (t.cancelled) {
          combined.cancel();
          return combined;
        }
        const fn = () => combined.cancel();
        t.onCancel(fn);
        cleanups.push(() => t.removeCancelListener(fn));
      }
      return combined;
    }
    // Settle the caller on cancellation even when an external promise hangs.
    run(task) {
      return new Promise((resolve, reject) => {
        const cancelled = () => reject(new APSError("Operation cancelled", {
          code: "E_CANCELLED",
          recoverable: false
        }));
        this.onCancel(cancelled);
        Promise.resolve().then(() => {
          this.throwIfCancel();
          return task();
        }).then(resolve, reject).finally(() => this.removeCancelListener(cancelled));
      });
    }
  };
  var SafeRegex = {
    _cache: null,
    _DANGEROUS_PATTERNS: [
      /(\+|\*)\s*\)\s*(\+|\*)/,
      /\([^)]*\|[^)]*\)\s*(\+|\*)/,
      /\([^)]*\)\s*\{[^}]*\}\s*(\+|\*)/,
      /(\+|\*)\s*\)\s*\{/,
      /\[.*\][+*]\)[+*]/,
      /\(\?:[^)]*[+*]\)[+*]/,
      /\{[^}]*\}\s*\)\s*(\+|\*)/,
      /\{[^}]*\}\s*\)\s*\{/
    ],
    _ensureCache() {
      if (!this._cache) this._cache = new LRUCache(CONST.REGEX_CACHE_SIZE);
    },
    _isDangerous(pattern) {
      for (const re of this._DANGEROUS_PATTERNS) {
        try {
          if (re.test(pattern)) return true;
        } catch (_) {
        }
      }
      return false;
    },
    create(pattern, flags = "") {
      if (!pattern || typeof pattern !== "string") return null;
      if (pattern.length > CONST.REGEX_MAX_PATTERN_LEN) return null;
      if (this._isDangerous(pattern)) return null;
      this._ensureCache();
      const cacheKey = pattern + "|" + flags;
      const cached = this._cache.get(cacheKey);
      if (cached) return cached;
      try {
        const re = new RegExp(pattern, flags);
        this._cache.set(cacheKey, re);
        return re;
      } catch (_) {
        return null;
      }
    },
    test(pattern, str) {
      const re = this.create(pattern);
      if (!re) return false;
      try {
        const safeStr = str.length > CONST.REGEX_MAX_TEST_LEN ? str.slice(0, CONST.REGEX_MAX_TEST_LEN) : str;
        return re.test(safeStr);
      } catch (_) {
        return false;
      }
    }
  };
  var LOG_LEVEL = Object.freeze({ ERROR: 1, WARN: 2, INFO: 3, LOG: 4, DEBUG: 5, TRACE: 6 });
  var TIMING = deepFreeze({
    TIMEUPDATE_EPSILON: 0.1,
    SEEK_NUDGE: 0.05,
    DRM_RETRY_DELAY: 200,
    USER_EVENT_WINDOW: 150,
    HARD_RELOAD_CLEAR_WAIT: 300,
    HARD_RELOAD_LOAD_WAIT: 500,
    MUTED_RESTORE_DEFAULT: 2e3,
    GLOBAL_RECOVER_DELAY: 500,
    VISIBILITY_RECOVER_DELAY: 500,
    AUDIO_RESUME_TIMEOUT: 6e4,
    LONG_HIDDEN_THRESHOLD: 3e5,
    PLAYER_DELEGATE_WAIT: 500,
    RECOVER_ENDED_SEEK: 0.2,
    BUFFER_VELOCITY_WINDOW: 1e3,
    PRIORITY_AGE_INTERVAL: 5e3,
    LOCK_MAX_HOLD: 3e5,
    WAKELOCK_DEBOUNCE: 2e3,
    WORKER_FLUSH_THROTTLE: 3e3,
    FPS_EMA_ALPHA: 0.9,
    FRAME_BUDGET_MS: 16.67,
    MIN_SCHEDULER_DELAY: 50,
    RETRY_BASE_MS: 300,
    RETRY_MAX_DELAY: 5e3,
    DOM_OBSERVER_QUEUE_MAX: 500,
    DOM_OBSERVER_BG_DELAY: 100,
    VISIBILITY_COMPENSATE_MS: 200,
    VISIBILITY_COMPENSATE_MAX: 3
  });
  var THRESHOLDS = deepFreeze({
    FPS_HIGH_LOAD: 20,
    FPS_MEDIUM_LOAD: 40,
    SCHEDULER_SCALE_HIGH: 2,
    SCHEDULER_SCALE_MEDIUM: 1.5,
    SCHEDULER_SCALE_NORMAL: 1,
    RECOVERY_THROTTLE_BASE: 1e3,
    RECOVERY_THROTTLE_MAX: 6e4,
    LOW_CONFIDENCE_BLOCK: 0.3,
    VERY_LOW_CONFIDENCE: 0.4,
    MIN_BUFFER_AHEAD: 1,
    READY_STATE_MIN: 2,
    READY_STATE_HAVE_FUTURE: 3,
    WATCHDOG_BUFFER_SAFE: 2,
    STACK_SUBSTRING_MAX: 400,
    RULE_MAX_LENGTH: 1e4,
    RULE_NAME_MAX: 100,
    RULE_MATCH_MAX: 500,
    RULE_FN_BODY_MAX: 5e3,
    STRATEGY_FALLBACK_PRIORITY_PENALTY: 50,
    MEMORY_PRESSURE_RATIO: 0.85,
    MAX_AGED_PRIORITY: 14,
    WORKER_PING_MIN: 500,
    WORKER_PING_MAX: 6e4,
    LEARNING_PRUNE_TRIGGER: 1.2
  });
  var LRUCache = class {
    constructor(maxSize = CONST.LRU_DEFAULT_SIZE) {
      this._map = /* @__PURE__ */ new Map();
      this._maxSize = maxSize;
      this._earliestExpiry = Infinity;
    }
    set(key, value, ttl = Infinity) {
      if (this._map.has(key)) this._map.delete(key);
      else if (this._map.size >= this._maxSize) this._map.delete(this._map.keys().next().value);
      const expireAt = ttl === Infinity || !isFinite(ttl) || ttl <= 0 ? Infinity : Clock.wall() + ttl;
      this._map.set(key, { value, expireAt });
      if (expireAt < this._earliestExpiry) this._earliestExpiry = expireAt;
    }
    _liveEntry(key) {
      const entry = this._map.get(key);
      if (entry && entry.expireAt !== Infinity && Clock.wall() > entry.expireAt) {
        this._map.delete(key);
        return void 0;
      }
      return entry;
    }
    get(key) {
      const entry = this._liveEntry(key);
      if (!entry) return void 0;
      this._map.delete(key);
      this._map.set(key, entry);
      return entry.value;
    }
    has(key) {
      return this._liveEntry(key) !== void 0;
    }
    invalidate(key) {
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
      const now = Clock.wall();
      if (now < this._earliestExpiry) return;
      let newEarliest = Infinity;
      for (const [key, entry] of this._map) {
        if (entry.expireAt !== Infinity && now > entry.expireAt) this._map.delete(key);
        else if (entry.expireAt < newEarliest) newEarliest = entry.expireAt;
      }
      this._earliestExpiry = newEarliest;
    }
  };
  var RingHistory = class {
    constructor(capacity) {
      this._cap = Math.max(1, capacity | 0);
      this._buf = new Array(this._cap);
      this._idx = 0;
      this._count = 0;
    }
    push(item) {
      this._buf[this._idx] = item;
      this._idx = (this._idx + 1) % this._cap;
      if (this._count < this._cap) this._count++;
    }
    pushAll(items) {
      for (let i = 0; i < items.length; i++) this.push(items[i]);
    }
    _at(index) {
      const start = this._count === this._cap ? this._idx : 0;
      return this._buf[(start + index) % this._cap];
    }
    toArray() {
      return this.writeTo([]);
    }
    writeTo(target) {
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
      this._buf.fill(void 0);
      this._idx = 0;
      this._count = 0;
    }
    *[Symbol.iterator]() {
      for (let i = 0; i < this._count; i++) yield this._at(i);
    }
    forEach(fn) {
      for (let i = 0; i < this._count; i++) fn(this._at(i), i);
    }
    filter(fn) {
      const result = [];
      this.forEach((value, i) => {
        if (fn(value, i)) result.push(value);
      });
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
      if (!hasInitial && !this._count) throw new TypeError("Reduce of empty RingHistory");
      let acc = hasInitial ? args[0] : this.first();
      for (let i = hasInitial ? 0 : 1; i < this._count; i++) acc = fn(acc, this._at(i), i);
      return acc;
    }
    find(fn) {
      for (let i = 0; i < this._count; i++) {
        const value = this._at(i);
        if (fn(value, i)) return value;
      }
      return void 0;
    }
    aggregate(fn, initial) {
      return this.reduce(fn, initial);
    }
    slice(start = 0, end) {
      const result = [];
      const limit = Math.min(this._count, end ?? this._count);
      for (let i = Math.max(0, start); i < limit; i++) result.push(this._at(i));
      return result;
    }
  };
  var MEDIA_STATE = Object.freeze({
    UNKNOWN: "unknown",
    IDLE: "idle",
    PLAYING: "playing",
    PAUSED_USER: "paused_user",
    PAUSED_AUTO: "paused_auto",
    BUFFERING: "buffering",
    STALLED: "stalled",
    ENDED: "ended",
    RECOVERING: "recovering",
    VERIFIED: "verified",
    ERROR: "error",
    DRM: "drm",
    FAILED: "failed",
    DESTROYED: "destroyed"
  });

  // src/config.js
  var LIMITS = deepFreeze({
    OVERLAY_AREA_MIN: 0.3,
    OVERLAY_AREA_MAX: 0.95,
    SILENT_AUDIO_GAIN: 1e-4,
    PAUSE_HISTORY_MAX: 30,
    TELEMETRY_RECOVERY_SAMPLES: 50,
    CONTAINER_DEPTH_MAX: 6,
    PLAYER_CLASS_DEPTH: 5,
    TRUSTED_RULE_DOMAINS: ["github.com", "greasyfork.org", "raw.githubusercontent.com"],
    BUFFER_PREDICTOR_SAMPLES: 20,
    BUFFER_PREDICTOR_LOW: 3,
    EVENTBUS_QUEUE_MAX: 200,
    SCHEDULER_TICK_BUDGET_MS: 4,
    ESCALATION_MAX_DEPTH: 10,
    HLS_MAX_SCHEDULE_COUNT: 500,
    BRIDGE_PROTOCOL_VERSION: 3,
    RECOVERY_MAX_CONCURRENT: 3,
    CACHE_PRUNE_INTERVAL: 6e4,
    MSE_EMPTIED_GRACE_MULT: 10
  });
  var DEFAULTS = deepFreeze({
    debug: false,
    recovery: {
      enabled: true,
      retry: 3,
      interval: 5e3,
      timeout: 15e3,
      mutedFallback: true,
      recoverEnded: false,
      strategyChain: ["adapter", "drm", "seek", "muted", "native"],
      maxBackoff: 6e4,
      recoveringTimeout: 35e3,
      maxLevel: 5,
      confidence: 0.72,
      verifyDelay: 800,
      delay: 300
    },
    watchdog: { enabled: true, interval: 5e3, timeout: 12e3, epsilon: 0.01, stall: 1e4 },
    scheduler: { foreground: 1e3, background: 3e3, priorityBoost: true, adaptive: true, fps: true, idleMultiplier: 3, highLoadThreshold: 0.85 },
    scanner: { interval: 3e4, idleInterval: 18e4, shadow: true, iframe: true, chunk: 100, delay: 20, maxNodes: 1e3, throttle: 15e3, gcInterval: 3e4 },
    intent: { threshold: 0.35, history: 120, timeout: 1500, decay: 5e3, adaptiveWeight: true, adaptLearningRate: 0.05, adaptMinWeight: 0.05, adaptMaxWeight: 0.5, adaptCooldown: 3e4, multiPauseWindow: 3e4, multiPauseCount: 2, minThreshold: 0.2 },
    shield: { visibility: true, focus: true, rate: true, stopPropagation: "passive", fakeVisibility: true, fakeFocus: true },
    background: { enabled: true, worker: true, workerPing: 3e3, silentAudio: true, navigatorLock: true, lock: true },
    learning: { enabled: true, storage: "APS23_LEARNING", maxSites: 50, ttlDays: 30, writeDebounce: 500 },
    strategy: { enabled: true, storageKey: "APS23_RULES" },
    mediaSession: true,
    utility: { unlockScroll: true, hideOverlay: false },
    bridge: { enabled: true, veto: true, cspFallback: true },
    hls: { enabled: true, bufferThreshold: 2, checkInterval: 3e3, nudge: 0.5 },
    eme: { enabled: true },
    stream: { mse: true, hls: true, eme: true },
    antiDetect: { enabled: true, randomIds: true, stealth: "basic", stealthReapply: 6e4 },
    perf: { adaptive: true, foregroundMultiplier: 1, backgroundMultiplier: 2 },
    circuitBreaker: { maxErrors: 50, windowMs: 6e4, cooldownMs: 3e4 },
    telemetry: { enabled: false, bufferSize: 500 },
    filters: { blacklist: [], whitelist: [], maxManaged: 15 },
    limits: { historyLength: 50, pauseLogLimit: 100, containerCacheTtl: 3e4, visibilityCacheTtl: 500, cacheMaxSize: 300 },
    timing: { evaluateDelayAdd: 300, evaluateDelayRemove: 50, recoverDelay: 200, recoverDelayBridge: 100, muteRestore: 1e3, paranoidDelete: 5e3, emptiedGrace: 200 },
    shadow: { maxDepth: 6 },
    health: { interval: 1e4 }
  });
  var ConfigStore = {
    _schemaVersion: 1,
    _overrides: {},
    _snapshot: DEFAULTS,
    _dirtyPaths: /* @__PURE__ */ new Set(),
    _version: 0,
    get() {
      return this._snapshot;
    },
    get version() {
      return this._version;
    },
    get dirtyPaths() {
      return [...this._dirtyPaths];
    },
    patch(patch) {
      const next = { ...this._snapshot };
      for (const [section, values] of Object.entries(patch)) {
        this._dirtyPaths.add(section);
        if (typeof DEFAULTS[section] !== "object") {
          next[section] = this._overrides[section] = values;
          continue;
        }
        const changes = {};
        for (const [key, value] of Object.entries(values)) {
          changes[key] = Array.isArray(value) ? [...value] : value;
          this._dirtyPaths.add(section + "." + key);
        }
        this._overrides[section] = { ...this._overrides[section], ...changes };
        next[section] = { ...next[section], ...changes };
      }
      this._version++;
      return this._snapshot = deepFreeze(next);
    },
    resetPath(path) {
      const [section, key, ...extra] = path.split(".");
      if (extra.length || !Object.hasOwn(this._overrides, section)) return this.get();
      let value = DEFAULTS[section];
      if (key === void 0) {
        delete this._overrides[section];
      } else {
        const overrides = this._overrides[section];
        if (typeof overrides !== "object" || !Object.hasOwn(overrides, key)) return this.get();
        delete overrides[key];
        value = { ...value, ...overrides };
      }
      this._dirtyPaths.add(path);
      this._version++;
      return this._snapshot = deepFreeze({ ...this._snapshot, [section]: value });
    },
    reset() {
      this._overrides = {};
      this._dirtyPaths.clear();
      this._version++;
      return this._snapshot = DEFAULTS;
    }
  };
  function getConfig() {
    return ConfigStore.get();
  }
  var ConfigValidator = {
    _rules: {
      "recovery.retry": { min: 1, max: 20 },
      "recovery.interval": { min: 1e3, max: 12e4 },
      "recovery.timeout": { min: 1e3, max: 6e4 },
      "recovery.maxBackoff": { min: 5e3, max: 3e5 },
      "recovery.recoveringTimeout": { min: 5e3, max: 12e4 },
      "recovery.maxLevel": { min: 1, max: 10 },
      "recovery.confidence": { min: 0, max: 1 },
      "recovery.verifyDelay": { min: 0, max: 1e4 },
      "watchdog.interval": { min: 1e3, max: 6e4 },
      "watchdog.timeout": { min: 2e3, max: 6e4 },
      "scheduler.foreground": { min: 100, max: 1e4 },
      "scheduler.background": { min: 500, max: 3e4 },
      "scanner.interval": { min: 2e3, max: 3e5 },
      "scanner.chunk": { min: 1, integer: true },
      "scanner.delay": { min: 0 },
      "scanner.idleInterval": { min: 100 },
      "scanner.gcInterval": { min: 100 },
      "hls.checkInterval": { min: 100 },
      "perf.backgroundMultiplier": { min: 0.1 },
      "perf.foregroundMultiplier": { min: 0.1 },
      "limits.historyLength": { min: 1, max: 1e4, integer: true },
      "scanner.maxNodes": { min: 50, max: 5e3 },
      "intent.threshold": { min: 0.05, max: 0.95 },
      "intent.history": { min: 10, max: 500 },
      "intent.multiPauseCount": { min: 1, max: 10 },
      "circuitBreaker.maxErrors": { min: 5, max: 500 },
      "circuitBreaker.windowMs": { min: 5e3, max: 3e5 },
      "circuitBreaker.cooldownMs": { min: 5e3, max: 3e5 },
      "telemetry.bufferSize": { min: 50, max: 5e3, integer: true },
      "filters.maxManaged": { min: 1, max: 50 },
      "shadow.maxDepth": { min: 1, max: 12 },
      "health.interval": { min: 2e3, max: 12e4 },
      "antiDetect.stealth": { enum: ["none", "basic", "paranoid"] },
      "shield.stopPropagation": { enum: ["passive", "aggressive"] },
      "recovery.strategyChain": { maxItemLength: CONST.CONFIG_STR_MAX_LEN },
      "filters.blacklist": { maxItemLength: CONST.CONFIG_ARRAY_STR_MAX_LEN },
      "filters.whitelist": { maxItemLength: CONST.CONFIG_ARRAY_STR_MAX_LEN }
    },
    validate(patch) {
      const errors = [];
      const settings = /* @__PURE__ */ new Map();
      this._collectSettings(patch, DEFAULTS, "", settings, errors, /* @__PURE__ */ new WeakSet());
      if (errors.length) return { ok: false, errors, value: patch };
      for (const [path, rule] of Object.entries(this._rules)) {
        if (!settings.has(path)) continue;
        const val = settings.get(path);
        if (rule.integer && !Number.isInteger(val))
          errors.push(path + ": expected integer");
        if (rule.enum && !rule.enum.includes(val)) {
          errors.push(path + ': value "' + val + '" not in [' + rule.enum.join(", ") + "]");
          continue;
        }
        if (rule.maxItemLength && ![...val].every((item) => typeof item === "string" && item.length < rule.maxItemLength)) {
          errors.push(path + ": custom validation failed");
          continue;
        }
        if (rule.min !== void 0 && val < rule.min)
          errors.push(path + ": " + val + " < min " + rule.min);
        if (rule.max !== void 0 && val > rule.max)
          errors.push(path + ": " + val + " > max " + rule.max);
      }
      return { ok: errors.length === 0, errors, value: patch };
    },
    _collectSettings(value, schema, path, settings, errors, ancestors) {
      const label = path || "config";
      if (Array.isArray(schema)) {
        if (!Array.isArray(value)) errors.push(label + ": expected array");
        else settings.set(path, value);
        return;
      }
      if (schema && typeof schema === "object") {
        if (!value || Object.prototype.toString.call(value) !== "[object Object]") {
          errors.push(label + ": expected configuration object");
          return;
        }
        if (ancestors.has(value)) {
          errors.push(label + ": circular configuration reference");
          return;
        }
        ancestors.add(value);
        for (const key of Object.keys(value)) {
          const childPath = path ? path + "." + key : key;
          if (!Object.prototype.hasOwnProperty.call(schema, key)) {
            errors.push(childPath + ": unknown config key");
            continue;
          }
          this._collectSettings(value[key], schema[key], childPath, settings, errors, ancestors);
        }
        ancestors.delete(value);
        return;
      }
      if (typeof value !== typeof schema || value === null) {
        errors.push(label + ": expected " + typeof schema);
      } else if (typeof value === "number" && !Number.isFinite(value)) {
        errors.push(label + ": expected finite number");
      } else {
        settings.set(path, value);
      }
    }
  };
  var CONFIG_PERSIST_KEY = "APS23_CONFIG";

  // src/runtime.js
  var ServiceContainer = {
    // Modules own their lifetimes. This map exposes the initialized services
    // to diagnostics and to the error handlers used during startup.
    _services: /* @__PURE__ */ new Map(),
    register(name, service) {
      this._services.set(name, service);
    },
    get(name) {
      return this._services.get(name);
    },
    dispose() {
      this._services.clear();
    },
    get names() {
      return [...this._services.keys()];
    }
  };
  var ScopedLogger = class {
    constructor(tag, getLevel) {
      this._tag = tag;
      this._getLevel = getLevel;
    }
    trace(...a) {
      if (this._getLevel() >= LOG_LEVEL.TRACE) console.debug(this._tag, ...a);
    }
    debug(...a) {
      if (this._getLevel() >= LOG_LEVEL.DEBUG) console.debug(this._tag, ...a);
    }
    log(...a) {
      if (this._getLevel() >= LOG_LEVEL.LOG) console.log(this._tag, ...a);
    }
    info(...a) {
      if (this._getLevel() >= LOG_LEVEL.INFO) console.info(this._tag, ...a);
    }
    warn(...a) {
      if (this._getLevel() >= LOG_LEVEL.WARN) console.warn(this._tag, ...a);
    }
    error(...a) {
      if (this._getLevel() >= LOG_LEVEL.ERROR) console.error(this._tag, ...a);
    }
  };
  var Logger = {
    prefix: "[APS23]",
    _scopeId: 0,
    get _level() {
      const d = getConfig().debug;
      if (d === false || d === "none") return LOG_LEVEL.WARN;
      if (d === true || d === "trace") return LOG_LEVEL.TRACE;
      if (d === "debug") return LOG_LEVEL.DEBUG;
      if (d === "info") return LOG_LEVEL.INFO;
      if (d === "log") return LOG_LEVEL.LOG;
      return LOG_LEVEL.WARN;
    },
    scope(label) {
      const id = ++this._scopeId;
      const tag = this.prefix + " [" + id + ":" + label + "]";
      const self = this;
      return new ScopedLogger(tag, () => self._level);
    },
    trace(...a) {
      if (this._level >= LOG_LEVEL.TRACE) console.debug(this.prefix, "[TRC]", ...a);
    },
    debug(...a) {
      if (this._level >= LOG_LEVEL.DEBUG) console.debug(this.prefix, "[DBG]", ...a);
    },
    log(...a) {
      if (this._level >= LOG_LEVEL.LOG) console.log(this.prefix, ...a);
    },
    info(...a) {
      if (this._level >= LOG_LEVEL.INFO) console.info(this.prefix, ...a);
    },
    warn(...a) {
      if (this._level >= LOG_LEVEL.WARN) console.warn(this.prefix, ...a);
    },
    error(...a) {
      if (this._level >= LOG_LEVEL.ERROR) console.error(this.prefix, ...a);
    }
  };
  var CacheManager = {
    _caches: new LRUCache(DEFAULTS.limits.cacheMaxSize),
    set(k, v, t) {
      this._caches.set(k, v, t);
    },
    get(k) {
      return this._caches.get(k);
    },
    invalidate(k) {
      this._caches.invalidate(k);
    },
    invalidateAll() {
      this._caches.clear();
    },
    pruneExpired() {
      this._caches.pruneExpired();
    },
    get size() {
      return this._caches.size;
    }
  };
  var PerfState = { fps: 60, cpuLoad: 0, cpu: "normal" };
  var RuntimeState = {
    visible: true,
    started: false,
    errors: 0,
    circuitOpen: false,
    online: typeof navigator !== "undefined" ? navigator.onLine : true,
    get lifecycle() {
      return APS.lifecycle;
    },
    set lifecycle(v) {
      APS.lifecycle = v;
    },
    setCache(k, v, t) {
      CacheManager.set(k, v, t);
    },
    getCache(k) {
      return CacheManager.get(k);
    },
    invalidate(k) {
      CacheManager.invalidate(k);
    },
    invalidateAll() {
      CacheManager.invalidateAll();
    },
    pruneCaches() {
      CacheManager.pruneExpired();
    },
    get cacheSize() {
      return CacheManager.size;
    }
  };
  var ModuleRegistry = {
    _modules: /* @__PURE__ */ new Map(),
    _order: [],
    _dependents: /* @__PURE__ */ new Map(),
    register(name, module, deps = []) {
      if (this._modules.has(name)) {
        Logger.warn("ModuleRegistry: duplicate registration", name);
        return;
      }
      this._modules.set(name, { module, deps: [...deps], started: false, skipped: false, error: null, ts: 0 });
      this._order.push(name);
      for (const dep of deps) {
        if (!this._dependents.has(dep)) this._dependents.set(dep, []);
        this._dependents.get(dep).push(name);
      }
    },
    dependentsOf(name) {
      return this._dependents.get(name) || [];
    },
    _missingDeps(name) {
      return this._modules.get(name).deps.filter((d) => !this._modules.has(d));
    },
    topoOrder() {
      const indeg = /* @__PURE__ */ new Map();
      for (const [name, entry] of this._modules) {
        let d = 0;
        for (const dep of entry.deps) if (this._modules.has(dep)) d++;
        indeg.set(name, d);
      }
      const ready = this._order.filter((n) => indeg.get(n) === 0);
      const out = [];
      const outSet = /* @__PURE__ */ new Set();
      let head = 0;
      while (head < ready.length) {
        const n = ready[head++];
        out.push(n);
        outSet.add(n);
        for (const m of this.dependentsOf(n)) {
          indeg.set(m, indeg.get(m) - 1);
          if (indeg.get(m) === 0) ready.push(m);
        }
      }
      if (out.length !== this._modules.size) {
        const cycle = this._order.filter((n) => !outSet.has(n));
        Logger.error("ModuleRegistry: dependency cycle detected:", cycle);
        for (const n of cycle) {
          const e = this._modules.get(n);
          e.error = new APSError("dependency cycle", { code: "E_CYCLE", severity: "fatal", recoverable: false });
          e.skipped = true;
        }
        return { order: out, cyclic: cycle };
      }
      return { order: out, cyclic: [] };
    },
    topoLayers() {
      const { order, cyclic } = this.topoOrder();
      const layerOf = /* @__PURE__ */ new Map();
      const layers = [];
      for (const name of order) {
        const entry = this._modules.get(name);
        let lvl = 0;
        for (const dep of entry.deps) if (layerOf.has(dep)) lvl = Math.max(lvl, layerOf.get(dep) + 1);
        layerOf.set(name, lvl);
        if (!layers[lvl]) layers[lvl] = [];
        layers[lvl].push(name);
      }
      return { layers: layers.filter(Boolean), cyclic };
    },
    async start(name) {
      const entry = this._modules.get(name);
      if (!entry) {
        Logger.warn("ModuleRegistry: unknown module", name);
        return false;
      }
      if (entry.started) return true;
      if (entry.skipped) return false;
      const missing = this._missingDeps(name);
      if (missing.length) {
        entry.skipped = true;
        entry.error = new APSError("missing deps: " + missing.join(","), { code: "E_DEPS" });
        Logger.error("module skipped (missing deps):", name, missing);
        this._degrade();
        return false;
      }
      for (const dep of entry.deps) {
        const d = this._modules.get(dep);
        if (!d.started || d.skipped) {
          entry.skipped = true;
          entry.error = new APSError("dependency failed: " + dep, { code: "E_DEP_FAIL" });
          Logger.error("module skipped (dependency failed):", name, "←", dep);
          this._degrade();
          return false;
        }
      }
      try {
        if (typeof entry.module.init === "function") {
          const result = entry.module.init();
          if (result && typeof result.then === "function") await result;
        }
        entry.started = true;
        entry.ts = Clock.wall();
        Logger.log("module online:", name);
        return true;
      } catch (e) {
        entry.error = e;
        Logger.error("module failed:", name, e);
        RuntimeState.errors++;
        CircuitBreaker.record();
        this._degrade();
        return false;
      }
    },
    _degrade() {
      if (APS.lifecycle === APS_LIFECYCLE.BOOTING || APS.lifecycle === APS_LIFECYCLE.READY) {
        APS.lifecycle = APS_LIFECYCLE.DEGRADED;
        ServiceContainer.get("eventBus")?.emit(APS_EVENTS.LIFECYCLE_CHANGED, { to: APS_LIFECYCLE.DEGRADED });
      }
    },
    async startInLayers() {
      const { layers, cyclic } = this.topoLayers();
      let allOk = cyclic.length === 0;
      for (const layer of layers) {
        if (APS.destroyed) return false;
        const results = await Promise.allSettled(layer.map((name) => this.start(name)));
        for (let i = 0; i < results.length; i++) {
          const r = results[i];
          if (r.status === "rejected" || r.value === false) {
            allOk = false;
            const entry = this._modules.get(layer[i]);
            if (entry && !entry.error) {
              entry.error = r.status === "rejected" ? r.reason : new APSError("init returned false", { code: "E_INIT" });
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
      const rest = this._order.filter((n) => !outSet.has(n)).reverse();
      for (const name of [...order, ...rest]) {
        const entry = this._modules.get(name);
        try {
          if (entry && typeof entry.module.dispose === "function") entry.module.dispose();
        } catch (e) {
          Logger.trace("ModuleRegistry.disposeAll:" + name, e);
        }
      }
      this._modules.clear();
      this._order.length = 0;
      this._dependents.clear();
    },
    verifyAll() {
      const results = {};
      for (const [name, entry] of this._modules) {
        if (!entry.started) {
          results[name] = "not-started";
          continue;
        }
        if (typeof entry.module.healthCheck === "function") {
          try {
            results[name] = entry.module.healthCheck() ? "healthy" : "unhealthy";
          } catch (_) {
            results[name] = "error";
          }
        } else {
          results[name] = "ok";
        }
      }
      return results;
    },
    get status() {
      const result = {};
      for (const [name, entry] of this._modules) {
        result[name] = {
          started: entry.started,
          skipped: entry.skipped,
          deps: entry.deps,
          dependents: this.dependentsOf(name),
          error: entry.error ? entry.error.message || String(entry.error) : null,
          startedAt: entry.ts || null
        };
      }
      return result;
    },
    get names() {
      return [...this._order];
    },
    get size() {
      return this._modules.size;
    }
  };
  var CircuitBreaker = {
    _errors: new RingHistory(CONST.CB_ERROR_RING_SIZE),
    _openUntil: 0,
    _resetTimer: null,
    _state: "closed",
    _halfOpenAttempts: 0,
    record() {
      if (APS.destroyed) return;
      if (this._state === "half-open") {
        this._open();
        return;
      }
      if (this._state === "open") return;
      const now = Clock.wall();
      const cfg = getConfig().circuitBreaker;
      this._errors.push(now);
      const recentCount = this._errors.aggregate(
        (acc, t) => now - t < cfg.windowMs ? acc + 1 : acc,
        0
      );
      if (recentCount >= cfg.maxErrors) {
        this._open();
      }
    },
    _open() {
      const cfg = getConfig().circuitBreaker;
      if (this._resetTimer !== null) clearTimeout(this._resetTimer);
      RuntimeState.circuitOpen = true;
      this._state = "open";
      this._openUntil = Clock.wall() + cfg.cooldownMs;
      APS.lifecycle = APS_LIFECYCLE.RECOVERING;
      Logger.error("Circuit breaker OPEN – lifecycle → RECOVERING");
      const sched = ServiceContainer.get("scheduler");
      if (sched) sched.pause();
      this._resetTimer = setTimeout(() => {
        this._resetTimer = null;
        this._state = "half-open";
        this._halfOpenAttempts = 0;
        RuntimeState.circuitOpen = false;
        this._errors.clear();
        const s2 = ServiceContainer.get("scheduler");
        if (s2) s2.resume();
        if (APS.lifecycle === APS_LIFECYCLE.RECOVERING) APS.lifecycle = APS_LIFECYCLE.READY;
        Logger.log("Circuit breaker → HALF_OPEN");
      }, cfg.cooldownMs);
    },
    isOpen() {
      return this._state === "open";
    },
    canRequest() {
      return !this.isOpen() && (this._state !== "half-open" || this._halfOpenAttempts < CONST.HALF_OPEN_MAX_PROBES);
    },
    allowRequest() {
      if (!this.canRequest()) return false;
      if (this._state === "half-open") {
        this._halfOpenAttempts++;
        return this._halfOpenAttempts <= CONST.HALF_OPEN_MAX_PROBES;
      }
      return true;
    },
    recordSuccess() {
      if (this._state === "half-open") {
        this._state = "closed";
        Logger.log("CircuitBreaker: half-open → CLOSED");
      }
    },
    releaseProbe() {
      if (this._state === "half-open" && this._halfOpenAttempts > 0) this._halfOpenAttempts--;
    },
    recordFailure() {
      if (this._state === "half-open") this._open();
    },
    reset() {
      const wasOpen = this.isOpen();
      this._errors.clear();
      this._openUntil = 0;
      this._state = "closed";
      this._halfOpenAttempts = 0;
      RuntimeState.circuitOpen = false;
      if (this._resetTimer) {
        clearTimeout(this._resetTimer);
        this._resetTimer = null;
      }
      if (wasOpen && !APS.destroyed) {
        ServiceContainer.get("scheduler")?.resume();
        if (APS.lifecycle === APS_LIFECYCLE.RECOVERING) APS.lifecycle = APS_LIFECYCLE.READY;
      }
    }
  };
  var Native = {
    media: { play: null, pause: null, load: null, _initialized: false },
    doc: { visibilityStateGetter: null, hiddenGetter: null, hasFocus: null },
    obj: { defineProperty: Object.defineProperty, getOwnPropertyDescriptor: Object.getOwnPropertyDescriptor },
    safePlay(m) {
      try {
        return this.media.play.call(m);
      } catch (e) {
        return Promise.reject(e);
      }
    },
    playWithCancellation(media, token = null) {
      return token ? token.run(() => this.safePlay(media)) : this.safePlay(media);
    },
    safePause(m) {
      try {
        this.media.pause.call(m);
      } catch (e) {
        Logger.trace("safePause", e);
      }
    },
    safeLoad(m) {
      try {
        this.media.load.call(m);
      } catch (e) {
        Logger.trace("safeLoad", e);
      }
    },
    restoreMute(ins) {
      clearTimeout(ins._muteRestoreTimer);
      ins._muteRestoreTimer = null;
      if (ins.restoreMute === void 0) return;
      try {
        ins.media.muted = ins.restoreMute;
      } catch (error) {
        Logger.trace("mute restore", error);
      }
      ins.restoreMute = void 0;
    },
    deferMuteRestore(ins, previous, delay) {
      clearTimeout(ins._muteRestoreTimer);
      ins.restoreMute = previous;
      ins._muteRestoreTimer = setTimeout(() => this.restoreMute(ins), delay);
    },
    async safePlayWithFallback(media, restoreAfter = TIMING.MUTED_RESTORE_DEFAULT, instance = null, token = null) {
      if (!navigator.onLine) Logger.debug("safePlayWithFallback: navigator.onLine false, attempting anyway");
      const play = () => {
        token?.throwIfCancel();
        if (instance?.userPaused || instance?.state === MEDIA_STATE.DESTROYED)
          throw new APSError("Playback cancelled", { code: "E_CANCELLED" });
        return this.safePlay(media);
      };
      try {
        await (token ? token.run(play) : play());
      } catch (err) {
        if (token?.cancelled || err?.code === "E_CANCELLED" || !getConfig().recovery.mutedFallback) throw err;
        const wasMuted = media.muted;
        if (!wasMuted) {
          try {
            media.muted = true;
          } catch (e) {
            Logger.trace("safePlayWithFallback:mute", e);
            throw err;
          }
          try {
            await (token ? token.run(play) : play());
            this.deferMuteRestore(instance || { media }, wasMuted, restoreAfter);
          } catch (e2) {
            try {
              media.muted = false;
            } catch (e3) {
              Logger.trace("mute-unrestore", e3);
            }
            throw e2;
          }
        } else {
          throw err;
        }
      }
    },
    init() {
      const r = Utils.safe(() => {
        this.media.play = HTMLMediaElement.prototype.play;
        this.media.pause = HTMLMediaElement.prototype.pause;
        this.media.load = HTMLMediaElement.prototype.load;
        this.doc.visibilityStateGetter = this.obj.getOwnPropertyDescriptor(Document.prototype, "visibilityState")?.get ?? null;
        this.doc.hiddenGetter = this.obj.getOwnPropertyDescriptor(Document.prototype, "hidden")?.get ?? null;
        this.doc.hasFocus = Document.prototype.hasFocus;
        this.media._initialized = true;
      }, "native-init");
      if (!r.ok) return false;
      if (!this.media.play || !this.media.pause) {
        console.error("[APS23] Critical: native media methods unavailable – aborting");
        return false;
      }
      return true;
    }
  };
  var Utils = {
    now() {
      return Clock.wall();
    },
    sleep(ms, token = null) {
      return new Promise((resolve) => {
        if (token?.cancelled) {
          resolve();
          return;
        }
        let cancelFn = null;
        const id = setTimeout(() => {
          if (cancelFn && token) token.removeCancelListener(cancelFn);
          resolve();
        }, ms);
        if (token) {
          cancelFn = () => {
            clearTimeout(id);
            resolve();
          };
          token.onCancel(cancelFn);
        }
      });
    },
    isMedia(el) {
      if (!el || el.nodeType !== 1) return false;
      try {
        if (el instanceof HTMLMediaElement) return true;
        const ctor = el.ownerDocument?.defaultView?.HTMLMediaElement;
        if (ctor) return el instanceof ctor;
      } catch (_) {
      }
      return typeof el.play === "function" && typeof el.pause === "function" && "currentTime" in el && "paused" in el && "readyState" in el;
    },
    /** @returns {import('./core.js').SafeResult} */
    safe(fn, label) {
      try {
        return { ok: true, value: fn() };
      } catch (e) {
        RuntimeState.errors++;
        Logger.warn(label || "safe", e);
        const rm = ServiceContainer.get("runtimeMonitor");
        if (rm?.stats) rm.stats.errors++;
        CircuitBreaker.record();
        return { ok: false, value: void 0, error: e };
      }
    },
    async safeAsync(fn, label) {
      try {
        return { ok: true, value: await fn() };
      } catch (e) {
        if (e?.code === "E_CANCELLED") return { ok: false, value: void 0, error: e };
        RuntimeState.errors++;
        Logger.warn(label || "safeAsync", e);
        const rm = ServiceContainer.get("runtimeMonitor");
        if (rm?.stats) rm.stats.errors++;
        CircuitBreaker.record();
        return { ok: false, value: void 0, error: e };
      }
    },
    safeSilent(fn) {
      try {
        return { ok: true, value: fn() };
      } catch (_) {
        return { ok: false, value: void 0 };
      }
    },
    visible() {
      const cfg = getConfig();
      const cached = CacheManager.get("docVisible");
      if (cached !== void 0) return cached;
      let val = true;
      try {
        const vs = Native.doc.visibilityStateGetter ? Native.doc.visibilityStateGetter.call(document) : document.visibilityState;
        val = vs === "visible";
        if (Native.doc.hiddenGetter && Native.doc.hiddenGetter.call(document)) val = false;
      } catch (e) {
        Logger.trace("Utils.visible", e);
      }
      CacheManager.set("docVisible", val, cfg.limits.visibilityCacheTtl);
      return val;
    },
    invalidateVisibility() {
      CacheManager.invalidate("docVisible");
    },
    throttle(fn, time) {
      let last = 0;
      return (...args) => {
        const n = Clock.wall();
        if (n - last >= time) {
          last = n;
          return fn(...args);
        }
      };
    },
    debounce(fn, time) {
      let t;
      return (...args) => {
        clearTimeout(t);
        t = setTimeout(() => fn(...args), time);
      };
    },
    randomId() {
      return getConfig().antiDetect.randomIds ? "_aps23_" + Math.random().toString(36).slice(2, 10) : "_aps23";
    }
  };

  // src/telemetry.js
  var Telemetry = {
    buffer: new RingHistory(DEFAULTS.telemetry.bufferSize),
    get enabled() {
      return getConfig().telemetry.enabled;
    },
    perfMetrics: {
      schedulerTickMs: 0,
      recoveryAvgMs: 0,
      _recoveryTimes: null,
      _recoverySum: 0,
      scanCount: 0,
      lastScanDuration: 0,
      scanNodeHits: 0,
      taskStats: { totalExecutions: 0, slowTasks: 0 }
    },
    _getRecoveryTimes() {
      if (!this.perfMetrics._recoveryTimes)
        this.perfMetrics._recoveryTimes = new RingHistory(LIMITS.TELEMETRY_RECOVERY_SAMPLES);
      return this.perfMetrics._recoveryTimes;
    },
    resize() {
      const size = getConfig().telemetry.bufferSize;
      if (size === this.buffer.capacity) return;
      const old = this.buffer;
      this.buffer = new RingHistory(size);
      for (const entry of old) this.buffer.push(entry);
    },
    push(entry) {
      if (!this.enabled) return;
      if (entry?.error instanceof APSError) entry.error = entry.error.toJSON();
      this.buffer.push({ ts: Clock.wall(), ...entry });
    },
    recordRecoveryTime(ms) {
      if (!isFinite(ms) || ms < 0) return;
      const ring = this._getRecoveryTimes();
      if (ring.length === ring.capacity) this.perfMetrics._recoverySum -= ring.first();
      ring.push(ms);
      this.perfMetrics._recoverySum += ms;
      this.perfMetrics.recoveryAvgMs = ring.length > 0 ? this.perfMetrics._recoverySum / ring.length : 0;
    },
    dump() {
      return this.buffer.toArray();
    },
    metrics() {
      const { _recoveryTimes, _recoverySum, ...rest } = this.perfMetrics;
      return rest;
    },
    export(format = "json") {
      const data = {
        version: APS.version,
        exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
        entries: this.buffer.toArray(),
        metrics: this.metrics(),
        config: { debug: getConfig().debug, telemetryEnabled: this.enabled }
      };
      if (format === "json") return JSON.stringify(data, null, 2);
      if (format === "session") {
        try {
          sessionStorage.setItem("APS23_TELEMETRY", JSON.stringify(data));
        } catch (_) {
        }
        return "saved-to-session";
      }
      if (format === "csv") {
        const entries = data.entries;
        if (!entries.length) return "ts,type,detail\n";
        const csvEscape = (v) => {
          const s = typeof v === "object" ? JSON.stringify(v) : String(v ?? "");
          return s.includes(",") || s.includes('"') || s.includes("\n") ? '"' + s.replace(/"/g, '""') + '"' : s;
        };
        const keys = [...new Set(entries.flatMap(Object.keys))];
        return [keys.map(csvEscape).join(","), ...entries.map((entry) => keys.map((key) => csvEscape(entry[key])).join(","))].join("\n");
      }
      return data;
    },
    clear() {
      this.buffer.clear();
      if (this.perfMetrics._recoveryTimes) this.perfMetrics._recoveryTimes.clear();
      this.perfMetrics._recoverySum = 0;
      this.perfMetrics.recoveryAvgMs = 0;
      this.perfMetrics.taskStats.totalExecutions = 0;
      this.perfMetrics.taskStats.slowTasks = 0;
    }
  };

  // src/events.js
  var Assert = {
    _enabled: false,
    enable() {
      this._enabled = true;
    },
    disable() {
      this._enabled = false;
    },
    invariant(cond, msg) {
      if (!this._enabled || cond) return;
      try {
        Logger.error("[ASSERT]", msg);
      } catch (_) {
        console.error("[APS23 ASSERT]", msg);
      }
      try {
        Telemetry.push({ type: "assertion-failure", msg });
      } catch (_) {
      }
    }
  };
  var EVENT_PRIORITY = Object.freeze({
    [APS_EVENTS.RECOVERY_ESCALATE]: 10,
    [APS_EVENTS.RECOVERY_SUCCESS]: 9,
    [APS_EVENTS.RECOVERY_FAILED]: 9,
    [APS_EVENTS.BUFFER_WARNING]: 8,
    [APS_EVENTS.CONFIG_CHANGED]: 7,
    [APS_EVENTS.STATE_CHANGE]: 6,
    [APS_EVENTS.ACTIVE_CHANGED]: 6,
    [APS_EVENTS.INSTANCE_ADDED]: 5,
    [APS_EVENTS.INSTANCE_REMOVED]: 5,
    [APS_EVENTS.PERFORMANCE]: 2,
    [APS_EVENTS.HEALTH]: 2
  });
  var EventBus = {
    events: /* @__PURE__ */ new Map(),
    _emitting: false,
    _queue: [],
    on(type, fn) {
      if (!this.events.has(type)) this.events.set(type, /* @__PURE__ */ new Set());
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
          const minIdx = this._queue.findIndex((q) => (q[2] ?? 0) < prio);
          if (minIdx >= 0) {
            try {
              Telemetry.push({ type: "eventbus-overflow", dropped: this._queue[minIdx][0] });
            } catch (_) {
            }
            this._queue.splice(minIdx, 1);
          } else {
            try {
              Telemetry.push({ type: "eventbus-overflow", dropped: type });
            } catch (_) {
            }
            Logger.warn("EventBus queue overflow, dropping:", type);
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
        while (head < this._queue.length) {
          const [n, d] = this._queue[head++];
          this._dispatch(n, d);
        }
      } finally {
        this._queue.length = 0;
        this._emitting = false;
      }
    },
    _dispatch(type, data) {
      const list = this.events.get(type);
      if (!list || list.size === 0) return;
      const snapshot = [...list];
      for (const fn of snapshot) {
        try {
          fn(data);
        } catch (e) {
          Logger.warn("event:" + type, e);
        }
      }
    },
    clear() {
      this.events.clear();
      this._queue.length = 0;
    }
  };
  var MediaStore = {
    _instances: /* @__PURE__ */ new Map(),
    _mediaMap: /* @__PURE__ */ new WeakMap(),
    _activeId: null,
    _idCounter: 0,
    _subs: /* @__PURE__ */ new Map(),
    _subsSorted: /* @__PURE__ */ new Map(),
    _listCache: null,
    subscribe(event, fn, { scope = "external", priority = 0 } = {}) {
      if (!this._subs.has(event)) this._subs.set(event, /* @__PURE__ */ new Map());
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
      for (const [fn] of sorted) {
        try {
          fn(data);
        } catch (e) {
          Logger.warn("MediaStore:" + event, e);
        }
      }
    },
    emitPageEvent(event, data) {
      const allowed = [APS_EVENTS.PAGE_VISIBLE, APS_EVENTS.PAGE_HIDDEN, APS_EVENTS.PAGE_FOCUS, APS_EVENTS.PAGE_BLUR];
      if (!allowed.includes(event)) return;
      this._emit(event, data);
    },
    notifyStateChange(record) {
      this._emit(APS_EVENTS.STATE_CHANGE, record);
    },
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
        Logger.warn("MediaStore: hard cap reached, rejecting add");
        return null;
      }
      Assert.invariant(Utils.isMedia(media), "MediaStore.add: not a media element");
      const id = this._insert(media, instance);
      this._listCache = null;
      this._emit(APS_EVENTS.INSTANCE_ADDED, { instance, id });
      return id;
    },
    remove(media) {
      const id = this._mediaMap.get(media);
      if (id === void 0) return;
      const instance = this._instances.get(id);
      this._instances.delete(id);
      this._mediaMap.delete(media);
      this._listCache = null;
      if (this._activeId === id) this.setActive(null);
      this._emit(APS_EVENTS.INSTANCE_REMOVED, { instance, id });
    },
    setActive(id) {
      if (this._activeId === id) return;
      const old = this._activeId;
      this._activeId = id;
      this._emit(APS_EVENTS.ACTIVE_CHANGED, { old, current: id });
    },
    get(media) {
      const id = this._mediaMap.get(media);
      return id !== void 0 ? this._instances.get(id) : void 0;
    },
    getById(id) {
      return this._instances.get(id);
    },
    getActive() {
      return this._activeId !== null ? this._instances.get(this._activeId) ?? null : null;
    },
    list() {
      if (!this._listCache) this._listCache = [...this._instances.values()];
      return this._listCache;
    },
    forEach(fn) {
      for (const ins of this._instances.values()) fn(ins);
    },
    get size() {
      return this._instances.size;
    },
    clear() {
      this._instances.clear();
      this._mediaMap = /* @__PURE__ */ new WeakMap();
      this._activeId = null;
      this._subs.clear();
      this._subsSorted.clear();
      this._listCache = null;
    }
  };
  var MEDIA_EVENTS = Object.freeze({
    PLAY_STARTED: "media:play-started",
    PLAYING: "media:playing",
    PAUSED: "media:paused",
    BUFFERING: "media:buffering",
    STALLED: "media:stalled",
    ENDED: "media:ended",
    PROGRESS: "media:progress",
    VOLUME_CHANGED: "media:volume-changed",
    EMPTIED: "media:emptied",
    ERROR_OCCURRED: "media:error",
    INTERACTION: "media:interaction"
  });

  // src/dispatch.js
  var RecoveryThrottle = {
    _state: /* @__PURE__ */ new WeakMap(),
    canAttempt(media) {
      const s = this._state.get(media);
      if (!s) return true;
      const backoff = Math.min(
        THRESHOLDS.RECOVERY_THROTTLE_MAX,
        THRESHOLDS.RECOVERY_THROTTLE_BASE * Math.pow(2, s.count)
      );
      return Clock.wall() - s.lastAttempt >= backoff;
    },
    recordAttempt(media) {
      const s = this._state.get(media) || { count: 0, lastAttempt: 0 };
      s.count++;
      s.lastAttempt = Clock.wall();
      this._state.set(media, s);
    },
    recordSuccess(media) {
      this._state.set(media, { count: 0, lastAttempt: Clock.wall() });
    },
    reset(media) {
      this._state.delete(media);
    },
    getState(media) {
      return this._state.get(media) || null;
    }
  };
  var RecoveryReason = Object.freeze({
    AUTO_PAUSE: "auto_pause",
    STALL: "stall",
    BUFFER: "buffer",
    BACKGROUND: "background",
    ERROR: "error",
    DRM: "drm",
    BUFFER_LOW: "buffer_low",
    NETWORK: "network",
    MSE_ERROR: "mse_error",
    DETACHED: "detached",
    UNKNOWN: "unknown"
  });
  var RecoveryLevel = Object.freeze({
    SOFT: 1,
    BUFFER: 2,
    STREAM: 3,
    PLAYER: 4,
    HARD: 5
  });
  var RecoveryPriorityMap = Object.freeze({
    [RecoveryReason.STALL]: 10,
    [RecoveryReason.DRM]: 9,
    [RecoveryReason.ERROR]: 8,
    [RecoveryReason.NETWORK]: 7,
    [RecoveryReason.MSE_ERROR]: 7,
    [RecoveryReason.BUFFER]: 6,
    [RecoveryReason.BUFFER_LOW]: 6,
    [RecoveryReason.AUTO_PAUSE]: 5,
    [RecoveryReason.BACKGROUND]: 3,
    [RecoveryReason.UNKNOWN]: 2,
    [RecoveryReason.DETACHED]: 0
  });
  var RecoveryBudget = {
    _windowStart: 0,
    _totalAttempts: 0,
    take() {
      const now = Clock.wall();
      if (now - this._windowStart >= CONST.RECOVERY_BUDGET_WINDOW_MS) {
        this._windowStart = now;
        this._totalAttempts = 0;
      }
      if (this._totalAttempts >= CONST.RECOVERY_BUDGET_MAX) return false;
      this._totalAttempts++;
      return true;
    },
    reset() {
      this._windowStart = 0;
      this._totalAttempts = 0;
    }
  };
  var RECOVERY_REASONS = new Set(Object.values(RecoveryReason));
  function enqueueRecovery(ins, reason, priorityOverride) {
    if (!ins || !ins.media) return;
    if (ins.state === MEDIA_STATE.DESTROYED) return;
    if (ins.userPaused) return;
    if (!RecoveryThrottle.canAttempt(ins.media)) return;
    if (APS.destroyed || !getConfig().recovery.enabled) return;
    if (!RECOVERY_REASONS.has(reason)) {
      Logger.warn("Unknown recovery reason, remapping:", reason);
      reason = RecoveryReason.UNKNOWN;
    }
    let priority = priorityOverride ?? RecoveryPriorityMap[reason] ?? 0;
    if (MediaStore.getActive()?.media === ins.media) priority += 2;
    RecoveryDispatcher.enqueue(ins, reason, priority);
  }
  var RecoveryDispatcher = {
    _queue: /* @__PURE__ */ new Map(),
    _delays: /* @__PURE__ */ new Map(),
    _tokens: /* @__PURE__ */ new Map(),
    _inflight: /* @__PURE__ */ new Map(),
    _flushScheduled: false,
    _flushing: false,
    _stopped: false,
    _executor: null,
    hasAttempt(media) {
      return this._tokens.has(media);
    },
    track(media, token) {
      this._tokens.set(media, token);
    },
    release(media, token) {
      return this._tokens.get(media) === token && this._tokens.delete(media);
    },
    schedulePause(instance) {
      const { media } = instance;
      this.clearPause(media);
      if (this._stopped || APS.destroyed || instance.userPaused || !getConfig().recovery.enabled) return;
      const timer = setTimeout(() => {
        this._delays.delete(media);
        if (instance.state === MEDIA_STATE.PAUSED_AUTO && media.paused)
          enqueueRecovery(instance, RecoveryReason.AUTO_PAUSE);
      }, getConfig().timing.recoverDelay);
      this._delays.set(media, timer);
    },
    clearPause(media) {
      clearTimeout(this._delays.get(media));
      this._delays.delete(media);
      if (this._queue.get(media)?.reason === RecoveryReason.AUTO_PAUSE) this._queue.delete(media);
    },
    cancel(media) {
      this.clearPause(media);
      this._queue.delete(media);
      this._tokens.get(media)?.cancel();
    },
    cancelAll() {
      this.clear();
      for (const token of this._tokens.values()) token.cancel();
    },
    isInflight(media) {
      return this._inflight.has(media);
    },
    enqueue(instance, reason, priority = 0) {
      if (this._stopped || APS.destroyed || !instance?.media) return;
      if (instance.state === MEDIA_STATE.DESTROYED) return;
      if (instance.userPaused) return;
      if (this._inflight.has(instance.media)) return;
      const existing = this._queue.get(instance.media);
      if (existing && existing.priority >= priority) return;
      const now = Clock.wall();
      this._queue.set(instance.media, {
        instance,
        reason,
        priority,
        ts: existing?.ts ?? now,
        agedAt: existing?.agedAt ?? now
      });
      this._scheduleFlush();
    },
    _scheduleFlush() {
      if (this._flushScheduled || this._stopped || APS.destroyed) return;
      this._flushScheduled = true;
      queueMicrotask(() => {
        this._flushScheduled = false;
        this._flush();
      });
    },
    _orderedRequests() {
      const now = Clock.wall();
      const items = [...this._queue.values()];
      for (const item of items) {
        if (now - item.agedAt >= TIMING.PRIORITY_AGE_INTERVAL && item.priority < THRESHOLDS.MAX_AGED_PRIORITY) {
          item.priority++;
          item.agedAt = now;
        }
      }
      return items.sort((a, b) => b.priority - a.priority || a.ts - b.ts);
    },
    async _start(instance, reason) {
      const { media } = instance;
      this._queue.delete(media);
      this.clearPause(media);
      this._inflight.set(media, instance);
      try {
        const result = await Utils.safeAsync(() => this._executor(instance, reason), "dispatch:" + reason);
        if (this._stopped || APS.destroyed) return;
        if (instance.ac?.signal.aborted || instance.userPaused || !getConfig().recovery.enabled) {
          CircuitBreaker.releaseProbe();
        } else if (result.ok && result.value === true) {
          CircuitBreaker.recordSuccess();
        } else {
          CircuitBreaker.recordFailure();
        }
      } finally {
        this._inflight.delete(media);
        if (this._queue.size) this._scheduleFlush();
      }
    },
    _flush() {
      if (this._flushing || this._stopped || APS.destroyed) return;
      if (!getConfig().recovery.enabled) {
        this.clear();
        return;
      }
      if (!this._executor || !this._queue.size || this._inflight.size >= LIMITS.RECOVERY_MAX_CONCURRENT || !CircuitBreaker.canRequest()) return;
      this._flushing = true;
      try {
        for (const item of this._orderedRequests()) {
          if (this._stopped || APS.destroyed || !getConfig().recovery.enabled) break;
          const { instance, reason } = item;
          if (this._queue.get(instance.media) !== item) continue;
          const media = instance.media;
          if (instance.userPaused || instance.state === MEDIA_STATE.DESTROYED || instance.ac?.signal.aborted || !media.isConnected || media.error || media.ended && !getConfig().recovery.recoverEnded || reason === RecoveryReason.AUTO_PAUSE && !media.paused || this._inflight.has(media) || !RecoveryThrottle.canAttempt(media)) {
            this._queue.delete(media);
            continue;
          }
          if (this._inflight.size >= LIMITS.RECOVERY_MAX_CONCURRENT || !CircuitBreaker.canRequest() || !RecoveryBudget.take()) break;
          if (!CircuitBreaker.allowRequest()) break;
          this._start(instance, reason);
        }
      } finally {
        this._flushing = false;
      }
    },
    flush() {
      this._flush();
    },
    clear() {
      this._queue.clear();
      for (const timer of this._delays.values()) clearTimeout(timer);
      this._delays.clear();
    },
    stop() {
      this._stopped = true;
      this.cancelAll();
      this._executor = null;
    },
    get size() {
      return this._queue.size;
    },
    get pending() {
      return this._inflight.size;
    }
  };
  function recoverActive() {
    const ins = MediaStore.getActive();
    if (ins?.state === MEDIA_STATE.PAUSED_AUTO && !ins.userPaused && ins.media.paused) {
      enqueueRecovery(ins, RecoveryReason.BACKGROUND);
    }
  }
  function recoverAll() {
    for (const ins of MediaStore.list()) {
      if (ins.state === MEDIA_STATE.PAUSED_AUTO && !ins.userPaused && !RecoveryDispatcher.isInflight(ins.media)) {
        enqueueRecovery(ins, RecoveryReason.BACKGROUND);
      }
    }
  }

  // src/adapters.js
  var PLUGIN_BEHAVIORS = {
    protectRate(ins) {
      ins.media.addEventListener("ratechange", () => {
        if (ins.media.playbackRate === 0) ins.media.playbackRate = 1;
      }, { capture: true, signal: ins.ac.signal });
    },
    hidePauseOverlay(selector) {
      const o = document.querySelector(selector);
      if (o) o.style.display = "none";
    },
    clickSelector(selector) {
      document.querySelector(selector)?.click();
    }
  };
  var SitePluginRegistry = {
    _plugins: [],
    _active: null,
    _cache: /* @__PURE__ */ new WeakMap(),
    _regexCache: new LRUCache(CONST.REGEX_CACHE_SIZE),
    _pluginsDirty: true,
    _custom: null,
    _builtins: [
      {
        name: "YouTube",
        version: 3,
        match: "youtube\\.com|youtu\\.be",
        config: { interval: 2e3, retry: 5, protectRate: true },
        detect() {
          let s = 0;
          if (window.yt) s += 50;
          if (document.querySelector(".ytp-player-content,#movie_player")) s += 50;
          return s;
        },
        init(ins) {
          PLUGIN_BEHAVIORS.protectRate(ins);
        },
        onPause(ins, cause) {
          return cause === "ad" ? "allow" : "veto";
        },
        onResume() {
          PLUGIN_BEHAVIORS.hidePauseOverlay(".ytp-pause-overlay");
        },
        recover(ins) {
          Utils.safe(() => {
            if (ins.media.playbackRate === 0) ins.media.playbackRate = 1;
            PLUGIN_BEHAVIORS.hidePauseOverlay(".ytp-pause-overlay");
          }, "yt-recover");
          return Native.media.play.call(ins.media);
        },
        dispose() {
        }
      },
      {
        name: "Bilibili",
        version: 2,
        match: "bilibili\\.com|b23\\.tv",
        config: { interval: 2500, retry: 3, protectRate: true },
        detect() {
          let s = 0;
          if (document.querySelector(".bpx-player-container")) s += 80;
          if (window.player) s += 20;
          return s;
        },
        recover(ins) {
          Utils.safe(() => {
            PLUGIN_BEHAVIORS.clickSelector(".bilibili-player-dialog button");
          }, "bili-recover");
          return Native.media.play.call(ins.media);
        }
      },
      {
        name: "Netflix",
        version: 2,
        match: "netflix\\.com",
        config: { interval: 5e3, retry: 2, protectRate: false },
        detect() {
          return document.querySelector('[data-uia="video-container"]') ? 100 : 0;
        },
        onPause(ins, cause) {
          return cause === "idle_timer" ? "recover" : "veto";
        },
        recover(ins) {
          Utils.safe(() => {
            PLUGIN_BEHAVIORS.clickSelector('[data-uia="play-button"]');
          }, "nfx-recover");
          return Native.media.play.call(ins.media);
        }
      },
      {
        name: "Twitch",
        version: 1,
        match: "twitch\\.tv",
        config: { interval: 2e3, retry: 3, protectRate: true },
        detect() {
          return document.querySelector('[data-a-target="player"]') ? 100 : 0;
        },
        recover(ins) {
          Utils.safe(() => {
            PLUGIN_BEHAVIORS.clickSelector('[data-a-target="player-play-pause-button"]');
          }, "tw-recover");
          return Native.media.play.call(ins.media);
        }
      },
      {
        name: "Coursera",
        version: 1,
        match: "coursera\\.org",
        config: { interval: 3e3, retry: 3, protectRate: true },
        detect() {
          return document.querySelector('[data-testid="still-watching-modal"]') ? 100 : 50;
        },
        onPause(ins, cause) {
          return cause === "idle_timer" ? "recover" : "veto";
        },
        recover(ins) {
          Utils.safe(() => {
            const d = document.querySelector('[data-testid="still-watching-modal"]');
            if (d) d.querySelector("button")?.click();
          }, "csr-recover");
          return Native.media.play.call(ins.media);
        }
      },
      { name: "VideoJS", version: 1, match: ".", config: { interval: 5e3, retry: 3, protectRate: true }, detect() {
        return window.videojs ? 90 : 0;
      }, recover(ins) {
        return Native.media.play.call(ins.media);
      } },
      { name: "JWPlayer", version: 1, match: ".", config: { interval: 5e3, retry: 3, protectRate: true }, detect() {
        return window.jwplayer ? 90 : 0;
      }, recover(ins) {
        return Native.media.play.call(ins.media);
      } },
      { name: "Plyr", version: 1, match: ".", config: { interval: 5e3, retry: 3, protectRate: true }, detect() {
        return window.Plyr || document.querySelector(".plyr") ? 85 : 0;
      }, recover(ins) {
        return Native.media.play.call(ins.media);
      } },
      { name: "HLS.js", version: 1, match: ".", config: { interval: 5e3, retry: 3, protectRate: true }, detect() {
        return window.Hls ? 70 : 0;
      }, recover(ins) {
        return Native.media.play.call(ins.media);
      } },
      { name: "Shaka", version: 1, match: ".", config: { interval: 5e3, retry: 3, protectRate: true }, detect() {
        return window.shaka ? 80 : 0;
      }, recover(ins) {
        return Native.media.play.call(ins.media);
      } },
      { name: "DASH.js", version: 1, match: ".", config: { interval: 5e3, retry: 3, protectRate: true }, detect() {
        return window.dashjs ? 70 : 0;
      }, recover(ins) {
        return Native.media.play.call(ins.media);
      } },
      { name: "Default", version: 1, match: ".", config: { protectRate: true }, detect() {
        return 1;
      }, recover(ins) {
        return Native.media.play.call(ins.media);
      } }
    ],
    _loadCustom() {
      let custom = [];
      Utils.safe(() => {
        const raw = localStorage.getItem(getConfig().strategy.storageKey);
        if (raw) {
          let parsed = JSON.parse(raw);
          if (parsed && parsed._schemaVersion !== PluginHotReload._SCHEMA_VERSION) {
            Logger.warn("rules-load: schema version mismatch, migrating");
            const migrated = PluginHotReload._migrate(parsed);
            if (migrated) localStorage.setItem(getConfig().strategy.storageKey, JSON.stringify(migrated));
            parsed = migrated;
          }
          const rules = Array.isArray(parsed) ? parsed : parsed?.rules || [];
          custom = rules.filter((r) => PluginHotReload._validateRuleShape(r));
          if (custom.length < rules.length)
            Logger.warn("rules-load: dropped", rules.length - custom.length, "invalid rules");
        }
      }, "rules-load");
      return custom;
    },
    _buildPlugins() {
      if (!this._pluginsDirty) return;
      const map = /* @__PURE__ */ new Map();
      for (const p of this._builtins) map.set(p.name, p);
      if (!this._custom) this._custom = new Map(this._loadCustom().map((rule) => [rule.name, rule]));
      for (const p of this._custom.values()) {
        const ex = map.get(p.name);
        if (!ex || (p.version || 0) >= (ex.version || 0)) map.set(p.name, p);
      }
      this._plugins = [...map.values()];
      this._pluginsDirty = false;
    },
    invalidate() {
      this._pluginsDirty = true;
      this._cache = /* @__PURE__ */ new WeakMap();
    },
    forget(media) {
      this._cache.delete(media);
    },
    _getRegex(pattern) {
      const cached = this._regexCache.get(pattern);
      if (cached !== void 0) return cached;
      const re = SafeRegex.create(pattern);
      this._regexCache.set(pattern, re);
      return re;
    },
    detect() {
      this._buildPlugins();
      const target = location.hostname + location.pathname;
      this._active = null;
      for (const plugin of this._plugins) {
        if (plugin.match === "." && !this._custom.has(plugin.name)) continue;
        try {
          const re = this._getRegex(plugin.match);
          if (re && re.test(target)) {
            this._active = plugin;
            break;
          }
        } catch (e) {
          Logger.trace("plugin detect", e);
        }
      }
      if (!this._active) this._active = this._builtins.at(-1);
      Logger.log("plugin →", this._active?.name);
    },
    get config() {
      if (!this._active) this.detect();
      return this._active.config || {};
    },
    get activeName() {
      return this._active?.name || "unknown";
    },
    detectAdapter(ins) {
      let cached = this._cache.get(ins.media);
      if (cached) return cached;
      let best = this._active, bestScore = this._custom?.has(best?.name) ? Infinity : -1;
      for (const plugin of this._plugins) {
        try {
          if (plugin.match !== "." && plugin !== this._active) continue;
          if (typeof plugin.detect !== "function") continue;
          const s = plugin.detect();
          if (s > bestScore) {
            bestScore = s;
            best = plugin;
          }
        } catch (e) {
          Logger.trace("detectAdapter", e);
        }
      }
      this._cache.set(ins.media, best);
      Utils.safe(() => best.init?.(ins), "plugin-init:" + best.name);
      Logger.log("adapter →", best.name);
      return best;
    },
    recover(ins) {
      const adapter = this.detectAdapter(ins);
      return Utils.safe(() => adapter.recover?.(ins), "plugin-recover:" + adapter.name);
    }
  };
  var PluginLifecycle = {
    notifyPause(ins, cause) {
      const adapter = SitePluginRegistry.detectAdapter(ins);
      if (typeof adapter.onPause === "function") {
        try {
          return adapter.onPause(ins, cause);
        } catch (e) {
          Logger.trace("onPause", e);
          return "veto";
        }
      }
      return "veto";
    },
    notifyResume(ins) {
      const adapter = SitePluginRegistry.detectAdapter(ins);
      Utils.safe(() => adapter.onResume?.(ins), "plugin-resume:" + adapter.name);
    },
    disposeAll() {
      for (const p of SitePluginRegistry._plugins) {
        Utils.safe(() => p.dispose?.(), "plugin-dispose:" + p.name);
      }
    }
  };
  var PlayerDOMUtils = {
    getContainer(media) {
      if (!media) return null;
      try {
        let el = media.parentElement;
        for (let i = 0; i < LIMITS.PLAYER_CLASS_DEPTH && el; i++) {
          const cls = (el.className || "").toString().toLowerCase();
          const id = (el.id || "").toLowerCase();
          if (cls.match(/player|video-wrap|player-container|video-player/) || id.match(/player|video/)) return el;
          el = el.parentElement;
        }
      } catch (e) {
        Logger.trace("getContainer", e);
      }
      return null;
    },
    hasCustomControls(media) {
      const container = this.getContainer(media);
      if (!container) return false;
      try {
        return !!container.querySelector('[class*="control"],[class*="toolbar"],[data-control]');
      } catch (_) {
        return false;
      }
    }
  };
  var _RULE_DANGEROUS_PATTERNS = [
    /eval\s*\(/,
    /new\s+Function/,
    /__proto__/,
    /constructor\s*\[/,
    /Reflect\.construct/,
    /globalThis\s*\[/,
    /window\s*\[/,
    /\[\s*['"](?:eval|Function|constructor|__proto__|prototype)['"]\s*\]/,
    /`[^`]*\$\{/,
    /['"][^'"]*['"]\s*\+\s*['"]/,
    /String\.fromCharCode/,
    /atob\s*\(/,
    /Array\.prototype\.join/,
    /\.call\s*\(\s*this/,
    /\.apply\s*\(\s*this/,
    /import\s*\(/,
    /require\s*\(/,
    /Function\s*\(\s*['"]return/,
    /self\s*\[/,
    /\(\s*0\s*,\s*(?:eval|Function)/
  ];
  var PluginHotReload = {
    _SCHEMA_VERSION: 2,
    _ALLOWED_KEYS: /* @__PURE__ */ new Set(["name", "match", "version", "config", "detect", "recover", "onPause", "onResume", "init", "dispose"]),
    _FN_KEYS: ["detect", "recover", "onPause", "onResume", "init", "dispose"],
    _migrate(parsed) {
      try {
        if (Array.isArray(parsed)) return { _schemaVersion: this._SCHEMA_VERSION, rules: parsed };
        if (parsed && typeof parsed === "object") {
          parsed._schemaVersion = this._SCHEMA_VERSION;
          return parsed;
        }
      } catch (e) {
        Logger.trace("rules migrate", e);
      }
      return null;
    },
    upsert(rule, { dryRun = false } = {}) {
      if (!rule?.name || !rule.match) return { ok: false, reason: "missing name/match" };
      if (!this._validateRuleShape(rule)) return { ok: false, reason: "validation failed" };
      if (dryRun) return { ok: true, reason: "dry-run passed" };
      SitePluginRegistry._buildPlugins();
      SitePluginRegistry._custom.set(rule.name, rule);
      SitePluginRegistry.invalidate();
      SitePluginRegistry.detect();
      return { ok: true };
    },
    _validateRuleShape(rule) {
      if (!rule || typeof rule !== "object") return false;
      if (typeof rule.name !== "string" || rule.name.length > THRESHOLDS.RULE_NAME_MAX) return false;
      if (typeof rule.match !== "string" || rule.match.length > THRESHOLDS.RULE_MATCH_MAX) return false;
      for (const key of Object.keys(rule)) {
        if (!this._ALLOWED_KEYS.has(key)) return false;
      }
      if (rule.config !== void 0) {
        if (!rule.config || typeof rule.config !== "object" || Array.isArray(rule.config)) return false;
        if (rule.config.interval !== void 0 && (!Number.isFinite(rule.config.interval) || rule.config.interval < 500 || rule.config.interval > 6e4)) return false;
        if (rule.config.retry !== void 0 && (!Number.isInteger(rule.config.retry) || rule.config.retry < 1 || rule.config.retry > 20)) return false;
      }
      for (const key of this._FN_KEYS) {
        if (typeof rule[key] === "function") {
          let body;
          try {
            body = Function.prototype.toString.call(rule[key]);
          } catch (_) {
            Logger.warn("Cannot inspect fn body:", key);
            return false;
          }
          if (body.includes("[native code]")) return false;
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
    list() {
      return SitePluginRegistry._plugins.map((r) => r.name);
    },
    persist() {
      SitePluginRegistry._buildPlugins();
      const custom = [...SitePluginRegistry._custom.values()];
      Utils.safe(
        () => localStorage.setItem(
          getConfig().strategy.storageKey,
          JSON.stringify({ _schemaVersion: this._SCHEMA_VERSION, rules: custom })
        ),
        "rules-save"
      );
    },
    async import(source, { expectedHash = null, dryRun = false } = {}) {
      let rules;
      try {
        if (source.startsWith("http://") || source.startsWith("https://")) {
          const url = new URL(source);
          if (!["https:", "http:"].includes(url.protocol)) {
            Logger.warn("blocked protocol");
            return;
          }
          const trusted = LIMITS.TRUSTED_RULE_DOMAINS.some(
            (d) => url.hostname === d || url.hostname.endsWith("." + d)
          );
          if (!trusted) {
            Logger.warn("Blocked untrusted rule source:", url.hostname);
            return;
          }
          const ac = new AbortController();
          const tid = setTimeout(() => ac.abort(), CONST.RULE_FETCH_TIMEOUT_MS);
          let text;
          try {
            const res = await fetch(source, { signal: ac.signal, redirect: "error", credentials: "omit" });
            if (!res.ok) throw new Error("HTTP " + res.status);
            text = await res.text();
          } finally {
            clearTimeout(tid);
          }
          if (expectedHash) {
            try {
              const data = new TextEncoder().encode(text);
              const hashBuf = await crypto.subtle.digest("SHA-256", data);
              const hex = [...new Uint8Array(hashBuf)].map((b) => b.toString(16).padStart(2, "0")).join("");
              if (hex !== expectedHash.toLowerCase()) {
                Logger.error("Rule import: hash mismatch", hex, "≠", expectedHash);
                return;
              }
            } catch (he) {
              Logger.warn("Hash verification unavailable", he);
              return;
            }
          }
          rules = JSON.parse(text);
        } else {
          rules = JSON.parse(source);
        }
      } catch (e) {
        Logger.warn("rules import failed", e);
        return;
      }
      if (rules && rules._schemaVersion && Array.isArray(rules.rules)) rules = rules.rules;
      if (!Array.isArray(rules)) rules = [rules];
      for (const r of rules) this.upsert(r, { dryRun });
      if (!dryRun) this.persist();
    }
  };
  var MediaSessionAdapter = {
    _current: null,
    _resolveTitle(media) {
      try {
        return media.closest('[class*="player"]')?.getAttribute("aria-label") || document.querySelector("h1")?.textContent?.trim() || document.title || "Media";
      } catch (_) {
        return document.title || "Media";
      }
    },
    update(instance) {
      if (!navigator.mediaSession || instance && !getConfig().mediaSession) return;
      if (instance === this._current) return;
      this._current = instance;
      if (!instance || !instance.media) {
        Utils.safe(() => {
          navigator.mediaSession.metadata = null;
          navigator.mediaSession.playbackState = "none";
          ["play", "pause", "seekbackward", "seekforward", "seekto"].forEach((a) => navigator.mediaSession.setActionHandler(a, null));
        }, "session-clear");
        return;
      }
      const media = instance.media;
      Utils.safe(() => {
        if ("MediaMetadata" in window) {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: this._resolveTitle(media),
            artist: location.hostname,
            artwork: media.poster ? [{ src: media.poster }] : []
          });
        }
        navigator.mediaSession.playbackState = media.paused ? "paused" : "playing";
        navigator.mediaSession.setActionHandler("play", () => {
          instance.userPaused = false;
          enqueueRecovery(instance, RecoveryReason.BACKGROUND);
          RecoveryDispatcher.flush();
        });
        navigator.mediaSession.setActionHandler("pause", () => {
          instance.userPaused = true;
          RecoveryDispatcher.cancel(media);
          Native.media.pause.call(media);
        });
        navigator.mediaSession.setActionHandler("seekbackward", () => {
          if (media.duration && isFinite(media.duration))
            media.currentTime = Math.max(0, media.currentTime - CONST.MEDIA_SESSION_SEEK_STEP);
        });
        navigator.mediaSession.setActionHandler("seekforward", () => {
          if (media.duration && isFinite(media.duration))
            media.currentTime = Math.min(media.duration, media.currentTime + CONST.MEDIA_SESSION_SEEK_STEP);
        });
        navigator.mediaSession.setActionHandler("seekto", (d) => {
          if (d.seekTime != null && media.duration && isFinite(media.duration))
            media.currentTime = Math.min(media.duration, d.seekTime);
        });
      }, "session-update");
    },
    syncPosition(instance) {
      if (!getConfig().mediaSession || !navigator.mediaSession) return;
      const media = instance.media;
      Utils.safe(() => {
        if (media.duration && isFinite(media.duration)) {
          navigator.mediaSession.setPositionState({
            duration: media.duration,
            playbackRate: media.playbackRate,
            position: Math.min(media.currentTime, media.duration)
          });
        }
      }, "pos-state");
    }
  };
  var PlaybackRateGuard = {
    bind(instance) {
      instance.media.addEventListener("ratechange", () => {
        if (instance.state === MEDIA_STATE.DESTROYED) return;
        if (getConfig().shield.rate && SitePluginRegistry.config.protectRate !== false) {
          if (instance.media.playbackRate <= 0) instance.media.playbackRate = 1;
        }
      }, { capture: true, signal: instance.ac.signal });
    }
  };
  var OverlayCleaner = {
    clean() {
      if (!getConfig().utility.hideOverlay) return;
      Utils.safe(() => {
        const sel = '[class="popup"],[class*="modal"],[class*="overlay"],[class*="mask"],[id*="popup"],[id*="modal"]';
        const wl = [".player", ".video-player", ".controls", ".subtitle", "[data-control]"];
        document.querySelectorAll(sel).forEach((el) => {
          if (wl.some((s) => {
            try {
              return el.closest(s);
            } catch (_) {
              return false;
            }
          })) return;
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) return;
          const a = r.width * r.height / (innerWidth * innerHeight);
          if (a > LIMITS.OVERLAY_AREA_MIN && a < LIMITS.OVERLAY_AREA_MAX)
            el.style.setProperty("visibility", "hidden", "important");
        });
      }, "overlay");
    },
    unlockScroll() {
      if (!getConfig().utility.unlockScroll || !document.body) return;
      [document.body, document.documentElement].forEach((el) => {
        if (el.style.overflow === "hidden") el.style.removeProperty("overflow");
      });
    }
  };

  // src/scope.js
  var PageScope = {
    controller: new AbortController(),
    timers: /* @__PURE__ */ new Map(),
    get signal() {
      return this.controller.signal;
    },
    listen(target, type, fn) {
      target.addEventListener(type, fn, { capture: true, signal: this.signal });
    },
    defer(key, fn, delay) {
      if (this.signal.aborted) return;
      clearTimeout(this.timers.get(key));
      this.timers.set(key, setTimeout(() => {
        this.timers.delete(key);
        if (!this.signal.aborted) fn();
      }, delay));
    },
    close() {
      this.controller.abort();
      for (const id of this.timers.values()) clearTimeout(id);
      this.timers.clear();
    }
  };
  function patchProperty(target, key, descriptor) {
    const original = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, {
      configurable: true,
      enumerable: original?.enumerable ?? false,
      ...descriptor
    });
    return () => {
      const current = Object.getOwnPropertyDescriptor(target, key);
      if (!current || current.value !== descriptor.value || current.get !== descriptor.get) return;
      if (original) Object.defineProperty(target, key, original);
      else delete target[key];
    };
  }

  // src/background.js
  var VisibilityShield = {
    _hiddenSince: 0,
    init() {
      const { shield } = getConfig();
      if (!shield.visibility) return;
      const intercept = (event) => {
        if (getConfig().shield.stopPropagation === "aggressive") event.stopImmediatePropagation();
      };
      PageScope.listen(document, "visibilitychange", (event) => {
        if (Utils.visible()) {
          if (this._hiddenSince && Clock.wall() - this._hiddenSince > TIMING.LONG_HIDDEN_THRESHOLD)
            BackgroundShield.onLongHiddenReturn();
          this._hiddenSince = 0;
          MediaStore.emitPageEvent(APS_EVENTS.PAGE_VISIBLE, {});
          PageScope.defer("visibility", recoverActive, TIMING.VISIBILITY_RECOVER_DELAY);
        } else {
          this._hiddenSince = Clock.wall();
          intercept(event);
          MediaStore.emitPageEvent(APS_EVENTS.PAGE_HIDDEN, {});
        }
      });
      for (const type of ["freeze", "pagehide"]) PageScope.listen(document, type, intercept);
      if (!shield.focus) return;
      PageScope.listen(window, "focus", () => {
        Utils.invalidateVisibility();
        RuntimeState.visible = Utils.visible();
        MediaStore.emitPageEvent(APS_EVENTS.PAGE_FOCUS, {});
      });
      PageScope.listen(window, "blur", (event) => {
        Utils.invalidateVisibility();
        RuntimeState.visible = Utils.visible();
        if (!RuntimeState.visible) intercept(event);
        MediaStore.emitPageEvent(APS_EVENTS.PAGE_BLUR, {});
      });
    }
  };
  var BackgroundShield = {
    worker: null,
    audioCtx: null,
    osc: null,
    lockResolve: null,
    active: false,
    _workerUrl: null,
    _lockInterval: null,
    _lockSafetyTimer: null,
    _resumeHandler: null,
    _resumeEvents: ["click", "touchstart", "pointerdown"],
    _audioTimeout: null,
    _audioTimedOut: false,
    _lastWorkerFlush: 0,
    _fallbackTimer: null,
    _lockResolved: false,
    start() {
      const cfg = getConfig();
      if (!cfg.background.enabled || this.active) return;
      this.active = true;
      if (cfg.background.worker) this._startWorker();
      if (cfg.background.silentAudio) this._startSilentAudio();
      if (cfg.background.navigatorLock) this._acquireLock();
      Logger.log("Background shield active");
    },
    stop() {
      this.active = false;
      if (this.worker) {
        this.worker.onmessage = null;
        this.worker.terminate();
        this.worker = null;
        if (this._workerUrl) {
          URL.revokeObjectURL(this._workerUrl);
          this._workerUrl = null;
        }
      }
      if (this._fallbackTimer) {
        clearInterval(this._fallbackTimer);
        this._fallbackTimer = null;
      }
      if (this.osc) {
        Utils.safe(() => this.osc.stop(), "osc-stop");
        this.osc = null;
      }
      if (this.audioCtx) {
        Utils.safe(() => this.audioCtx.close(), "ctx-close");
        this.audioCtx = null;
      }
      this._removeResumeListeners();
      if (this._lockInterval) {
        clearInterval(this._lockInterval);
        this._lockInterval = null;
      }
      if (this.lockResolve && !this._lockResolved) {
        this._lockResolved = true;
        this.lockResolve();
        this.lockResolve = null;
      }
      if (this._lockSafetyTimer) {
        clearTimeout(this._lockSafetyTimer);
        this._lockSafetyTimer = null;
      }
      if (this._audioTimeout) {
        clearTimeout(this._audioTimeout);
        this._audioTimeout = null;
      }
    },
    onLongHiddenReturn() {
      if (!this.active) return;
      if (this._audioTimedOut) {
        Logger.log("BackgroundShield: rebuilding AudioContext after timeout");
        this._audioTimedOut = false;
        this.audioCtx = null;
        this.osc = null;
        this._startSilentAudio();
      } else if (this.audioCtx && this.audioCtx.state === "closed") {
        this.audioCtx = null;
        this.osc = null;
        this._startSilentAudio();
      }
    },
    _removeResumeListeners() {
      if (this._resumeHandler) {
        for (const t of this._resumeEvents)
          document.removeEventListener(t, this._resumeHandler, true);
        this._resumeHandler = null;
      }
    },
    _workerTick() {
      if (!this.active || APS.destroyed) return;
      const now = Clock.wall();
      if (now - this._lastWorkerFlush < TIMING.WORKER_FLUSH_THROTTLE) return;
      this._lastWorkerFlush = now;
      for (const ins of MediaStore.list()) {
        if (ins.state === MEDIA_STATE.DESTROYED) continue;
        if ((ins.state === MEDIA_STATE.PAUSED_AUTO || ins.media.ended && getConfig().recovery.recoverEnded) && ins.media.paused && !ins.userPaused && ins.media.readyState >= THRESHOLDS.READY_STATE_MIN && !RecoveryDispatcher.isInflight(ins.media)) {
          enqueueRecovery(ins, RecoveryReason.BACKGROUND);
        }
      }
      RecoveryDispatcher.flush();
    },
    _startWorker() {
      const cfg = getConfig();
      Utils.safe(() => {
        const ping = Math.max(
          THRESHOLDS.WORKER_PING_MIN,
          Math.min(THRESHOLDS.WORKER_PING_MAX, cfg.background.workerPing | 0)
        );
        const code = 'let timer=null;self.onmessage=e=>{if(e.data==="start")timer=setInterval(()=>postMessage("tick"),' + ping + ');if(e.data==="stop")clearInterval(timer);};';
        const blob = new Blob([code], { type: "application/javascript" });
        const url = URL.createObjectURL(blob);
        this._workerUrl = url;
        try {
          this.worker = new Worker(url);
        } catch (e) {
          Logger.warn("Worker blocked (CSP?), falling back to setInterval");
          URL.revokeObjectURL(url);
          this._workerUrl = null;
          this._fallbackTimer = setInterval(() => this._workerTick(), ping);
          return;
        }
        this.worker.onmessage = () => this._workerTick();
        this.worker.postMessage("start");
      }, "bg-worker");
    },
    _startSilentAudio() {
      Utils.safe(() => {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) {
          Logger.trace("AudioContext API unavailable");
          return;
        }
        let ctx;
        try {
          ctx = new AC();
        } catch (e) {
          Logger.trace("AudioContext creation failed", e);
          return;
        }
        this.audioCtx = ctx;
        if (ctx.state !== "suspended") {
          this._initAudioOsc(ctx);
          return;
        }
        const resume = () => {
          ctx.resume().then(() => this._initAudioOsc(ctx)).catch(() => {
          });
          this._removeResumeListeners();
          if (this._audioTimeout) {
            clearTimeout(this._audioTimeout);
            this._audioTimeout = null;
          }
        };
        this._resumeHandler = resume;
        for (const t of this._resumeEvents)
          document.addEventListener(t, resume, { once: true, capture: true });
        this._audioTimeout = setTimeout(() => {
          this._removeResumeListeners();
          this._audioTimeout = null;
          Utils.safe(() => ctx.close(), "audio-timeout-close");
          this.audioCtx = null;
          this._audioTimedOut = true;
          Logger.log("Silent audio: timeout, AudioContext closed");
        }, TIMING.AUDIO_RESUME_TIMEOUT);
      }, "bg-audio");
    },
    _initAudioOsc(ctx) {
      if (!this.active) return;
      this.osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = LIMITS.SILENT_AUDIO_GAIN;
      this.osc.connect(gain);
      gain.connect(ctx.destination);
      this.osc.start();
    },
    _acquireLock() {
      this._lockResolved = false;
      Utils.safeAsync(async () => {
        if (!navigator.locks) return;
        const hasRecoverable = () => MediaStore.list().some((i) => i.state !== MEDIA_STATE.DESTROYED && !i.media.ended && !i.media.error);
        await navigator.locks.request(Utils.randomId() + "_keepalive", { mode: "shared" }, () => new Promise((resolve) => {
          if (!this.active) {
            resolve();
            return;
          }
          this.lockResolve = resolve;
          const safeResolve = () => {
            if (this._lockResolved) return;
            this._lockResolved = true;
            resolve();
            this.lockResolve = null;
          };
          const check = () => {
            if (!this.active || !hasRecoverable()) {
              clearInterval(this._lockInterval);
              this._lockInterval = null;
              if (this._lockSafetyTimer) {
                clearTimeout(this._lockSafetyTimer);
                this._lockSafetyTimer = null;
              }
              safeResolve();
            }
          };
          this._lockInterval = setInterval(check, CONST.LOCK_CHECK_INTERVAL);
          this._lockSafetyTimer = setTimeout(() => {
            clearInterval(this._lockInterval);
            this._lockInterval = null;
            safeResolve();
          }, TIMING.LOCK_MAX_HOLD);
        }));
      }, "bg-lock");
    }
  };
  var WakeLockManager = {
    lock: null,
    _pending: false,
    _wanted: false,
    async request() {
      if (APS.destroyed || !getConfig().background.lock || !navigator.wakeLock || !Utils.visible()) return;
      this._wanted = true;
      if (this._pending || this.lock) return;
      this._pending = true;
      try {
        const lock = await navigator.wakeLock.request("screen");
        if (!this._wanted || APS.destroyed || !Utils.visible()) {
          await lock.release();
          return;
        }
        this.lock = lock;
        lock.addEventListener("release", () => {
          if (lock !== this.lock) return;
          this.lock = null;
          if (this._wanted) this.monitor();
        }, { once: true });
      } catch (error) {
        Logger.trace("wake lock", error);
      } finally {
        this._pending = false;
      }
    },
    release() {
      this._wanted = false;
      const lock = this.lock;
      this.lock = null;
      if (lock) Utils.safeAsync(() => lock.release(), "wake-release");
    },
    initVisibilityListener() {
      PageScope.listen(document, "visibilitychange", () => {
        if (Utils.visible()) this.monitor();
        else this.release();
      });
    },
    stop() {
      this.release();
    },
    monitor() {
      PageScope.defer("wake-lock", () => {
        const playing = MediaStore.list().some(({ media }) => !media.paused && !media.ended && !media.error);
        if (playing && Utils.visible() && getConfig().background.lock) this.request();
        else this.release();
      }, TIMING.WAKELOCK_DEBOUNCE);
    }
  };

  // src/state.js
  var STATE_CONFIG = deepFreeze({
    [MEDIA_STATE.UNKNOWN]: { transitions: [MEDIA_STATE.IDLE, MEDIA_STATE.ERROR], timeout: null },
    [MEDIA_STATE.IDLE]: { transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.BUFFERING, MEDIA_STATE.ERROR, MEDIA_STATE.ENDED], timeout: null },
    [MEDIA_STATE.PLAYING]: { transitions: [MEDIA_STATE.PAUSED_USER, MEDIA_STATE.PAUSED_AUTO, MEDIA_STATE.BUFFERING, MEDIA_STATE.STALLED, MEDIA_STATE.ENDED, MEDIA_STATE.DRM, MEDIA_STATE.ERROR, MEDIA_STATE.RECOVERING], timeout: null },
    [MEDIA_STATE.PAUSED_USER]: { transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.IDLE, MEDIA_STATE.ENDED, MEDIA_STATE.ERROR], timeout: null },
    [MEDIA_STATE.PAUSED_AUTO]: { transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.RECOVERING, MEDIA_STATE.IDLE, MEDIA_STATE.ERROR, MEDIA_STATE.ENDED], timeout: null },
    [MEDIA_STATE.BUFFERING]: { transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.STALLED, MEDIA_STATE.PAUSED_AUTO, MEDIA_STATE.ERROR, MEDIA_STATE.RECOVERING], timeout: { ms: 2e4, target: MEDIA_STATE.PAUSED_AUTO } },
    [MEDIA_STATE.STALLED]: { transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.BUFFERING, MEDIA_STATE.RECOVERING, MEDIA_STATE.ERROR, MEDIA_STATE.PAUSED_AUTO], timeout: { ms: 15e3, target: MEDIA_STATE.PAUSED_AUTO } },
    [MEDIA_STATE.ENDED]: { transitions: [MEDIA_STATE.IDLE, MEDIA_STATE.PLAYING, MEDIA_STATE.ERROR], timeout: null },
    [MEDIA_STATE.RECOVERING]: { transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.PAUSED_AUTO, MEDIA_STATE.ERROR, MEDIA_STATE.IDLE, MEDIA_STATE.VERIFIED, MEDIA_STATE.FAILED], timeout: null },
    [MEDIA_STATE.VERIFIED]: { transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.PAUSED_AUTO, MEDIA_STATE.IDLE, MEDIA_STATE.ERROR], timeout: null },
    [MEDIA_STATE.ERROR]: { transitions: [MEDIA_STATE.IDLE, MEDIA_STATE.RECOVERING], timeout: null },
    [MEDIA_STATE.DRM]: { transitions: [MEDIA_STATE.PLAYING, MEDIA_STATE.PAUSED_AUTO, MEDIA_STATE.RECOVERING, MEDIA_STATE.ERROR], timeout: { ms: 6e4, target: MEDIA_STATE.PAUSED_AUTO } },
    [MEDIA_STATE.FAILED]: { transitions: [MEDIA_STATE.RECOVERING, MEDIA_STATE.IDLE], timeout: null },
    [MEDIA_STATE.DESTROYED]: { transitions: [], timeout: null }
  });
  var VALID_TRANSITIONS = Object.freeze(
    Object.fromEntries(
      Object.entries(STATE_CONFIG).map(([state, cfg]) => [state, new Set(cfg.transitions)])
    )
  );
  var LOOSE_ALLOWED_SOURCES = /* @__PURE__ */ new Set([MEDIA_STATE.ERROR, MEDIA_STATE.STALLED, MEDIA_STATE.BUFFERING]);
  var LOOSE_ALLOWED_TARGETS = /* @__PURE__ */ new Set([MEDIA_STATE.RECOVERING, MEDIA_STATE.PLAYING, MEDIA_STATE.PAUSED_AUTO, MEDIA_STATE.IDLE]);
  var StateMachine = {
    _guards: /* @__PURE__ */ new Map(),
    _hooks: /* @__PURE__ */ new Map(),
    _stateTimers: /* @__PURE__ */ new WeakMap(),
    _activeTimerIds: /* @__PURE__ */ new Set(),
    registerGuard(from, to, guard) {
      const key = from + "→" + to;
      if (!this._guards.has(key)) this._guards.set(key, []);
      this._guards.get(key).push(guard);
    },
    registerHook(state, hook) {
      if (!this._hooks.has(state)) this._hooks.set(state, []);
      this._hooks.get(state).push(hook);
    },
    _isAllowed(old, next, reason) {
      if (next === MEDIA_STATE.PAUSED_USER) return true;
      const allowed = VALID_TRANSITIONS[old];
      if (allowed && allowed.has(next)) return true;
      if (LOOSE_ALLOWED_SOURCES.has(old) && LOOSE_ALLOWED_TARGETS.has(next)) {
        Logger.warn("loose transition " + old + " → " + next + " (" + reason + ")");
        Telemetry.push({ type: "loose-transition", from: old, to: next, reason });
        return true;
      }
      Logger.warn("blocked transition " + old + " → " + next + " (" + reason + ")");
      Telemetry.push({ type: "blocked-transition", from: old, to: next, reason });
      return false;
    },
    _clearStateTimer(instance) {
      const timer = this._stateTimers.get(instance);
      if (timer) {
        clearTimeout(timer);
        this._activeTimerIds.delete(timer);
        this._stateTimers.delete(instance);
      }
    },
    _setStateTimer(instance, state) {
      this._clearStateTimer(instance);
      const cfg = STATE_CONFIG[state];
      if (!cfg || !cfg.timeout) return;
      const { ms, target } = cfg.timeout;
      const recoveryTimeout = getConfig().recovery.timeout;
      const scaledMs = Math.max(ms, recoveryTimeout * 1.5);
      const timer = setTimeout(() => {
        this._activeTimerIds.delete(timer);
        this._stateTimers.delete(instance);
        if (!instance || !instance.media) return;
        if (instance.state === MEDIA_STATE.DESTROYED) return;
        if (!instance.media.isConnected) return;
        if (instance.state === state) {
          Logger.warn("state timeout: " + state + " → " + target);
          this.transition(instance, target, REASONS.STATE_TIMEOUT_PREFIX + state);
        }
      }, scaledMs);
      this._activeTimerIds.add(timer);
      this._stateTimers.set(instance, timer);
    },
    transition(instance, next, reason = "unknown") {
      if (!instance || !instance.media) return false;
      if (instance.state === MEDIA_STATE.DESTROYED) return false;
      if (instance._transitioning) return false;
      const old = instance.state;
      if (old === next) return false;
      if (!this._isAllowed(old, next, reason)) return false;
      const guards = this._guards.get(old + "→" + next);
      if (guards) {
        for (const g of guards) {
          try {
            if (!g(instance, reason)) return false;
          } catch (e) {
            Logger.trace("guard-error", e);
            return false;
          }
        }
      }
      instance._transitioning = true;
      try {
        this._clearStateTimer(instance);
        instance.state = next;
        if (next === MEDIA_STATE.PAUSED_USER) {
          instance.userPaused = true;
          RecoveryDispatcher.cancel(instance.media);
        } else if (next !== MEDIA_STATE.PAUSED_AUTO) {
          RecoveryDispatcher.clearPause(instance.media);
        }
        const record = { from: old, to: next, reason, time: Clock.wall() };
        if (!instance.historyRing)
          instance.historyRing = new RingHistory(getConfig().limits.historyLength);
        instance.historyRing.push(record);
        this._setStateTimer(instance, next);
        const hooks = this._hooks.get(next);
        if (hooks) {
          for (const h of hooks) Utils.safe(() => h(instance, record), "state-hook");
        }
        MediaStore.notifyStateChange({ media: instance.media, instance, ...record });
        Telemetry.push({ type: "state", from: old, to: next, reason });
        Logger.trace("state", old, "=>", next, reason);
      } finally {
        instance._transitioning = false;
      }
      return true;
    },
    cleanupInstance(instance) {
      if (instance) this._clearStateTimer(instance);
    },
    cleanupAll() {
      for (const timerId of this._activeTimerIds) clearTimeout(timerId);
      this._activeTimerIds.clear();
      this._guards.clear();
      this._hooks.clear();
    }
  };
  var PauseAnalyzer = {
    _ring: new RingHistory(DEFAULTS.limits.pauseLogLimit),
    get limit() {
      return getConfig().limits.pauseLogLimit;
    },
    record(d) {
      this._ring.push({ ...d, ts: Utils.now() });
    },
    isAuto(cause) {
      return PAUSE_CAUSES.includes(cause);
    },
    stats() {
      return this._ring.aggregate((r, e) => {
        r[e.cause] = (r[e.cause] || 0) + 1;
        return r;
      }, {});
    },
    get log() {
      return this._ring.toArray();
    },
    clear() {
      this._ring.clear();
    }
  };
  var UserIntent = {
    lastAction: 0,
    lastMedia: null,
    lastPauseSource: null,
    _pauseIndex: /* @__PURE__ */ new WeakMap(),
    mark(media) {
      this.lastAction = Clock.wall();
      this.lastMedia = media;
    },
    recent() {
      return Clock.wall() - this.lastAction < getConfig().intent.timeout;
    },
    recordPause(media) {
      const now = Clock.wall();
      if (!this._pauseIndex.has(media)) this._pauseIndex.set(media, []);
      const arr = this._pauseIndex.get(media);
      arr.push(now);
      if (arr.length > LIMITS.PAUSE_HISTORY_MAX) arr.shift();
      this._pruneArray(arr, now - getConfig().intent.multiPauseWindow);
    },
    _pruneArray(arr, cutoff) {
      if (arr.length === 0) return;
      let lo = 0, hi = arr.length;
      while (lo < hi) {
        const mid = lo + hi >> 1;
        if (arr[mid] < cutoff) lo = mid + 1;
        else hi = mid;
      }
      if (lo > 0) arr.splice(0, lo);
    },
    isIntentionalPause(media) {
      const cfg = getConfig().intent;
      const arr = this._pauseIndex.get(media);
      if (!arr || arr.length === 0) return false;
      const now = Clock.wall();
      this._pruneArray(arr, now - cfg.multiPauseWindow);
      return arr.length >= cfg.multiPauseCount;
    },
    extractSource(stack) {
      if (!stack) return;
      const lines = stack.split("\n");
      for (const line of lines) {
        const m = line.match(/https?:\/\/[^\s)]+/);
        if (m && !m[0].includes("aps23") && !m[0].includes("userscript") && !m[0].includes("moz-extension") && !m[0].includes("chrome-extension")) {
          this.lastPauseSource = m[0];
          return;
        }
      }
    }
  };
  function observeUserIntent(doc, signal) {
    const options = { capture: true, signal };
    doc.addEventListener("pointerdown", (event) => {
      const target = event.composedPath?.()[0] || event.target;
      const media = Utils.isMedia(target) ? target : target?.closest?.("video, audio");
      UserIntent.mark(media || null);
      for (const ins of MediaStore.list()) {
        if (ins.restoreMute !== void 0 && !ins.media.paused) Native.restoreMute(ins);
      }
    }, options);
    doc.addEventListener("keydown", (event) => {
      const target = event.composedPath?.()[0] || event.target;
      if (target?.isContentEditable || target?.matches?.("input,textarea,select")) return;
      if (!["Space", "KeyK", "MediaPlayPause", "MediaPause", "Enter"].includes(event.code)) return;
      UserIntent.mark(Utils.isMedia(target) ? target : MediaStore.getActive()?.media || null);
    }, options);
  }

  // src/bridge.js
  var PageBridge = {
    injected: false,
    degraded: false,
    _protected: /* @__PURE__ */ new WeakSet(),
    _restore: [],
    _recent: { cause: "", time: -Infinity },
    install() {
      const { bridge, shield } = getConfig();
      if (!bridge.enabled || this.injected) return;
      const track = (type, cause) => PageScope.listen(document, type, () => {
        this._recent = { cause, time: Clock.mono() };
      });
      for (const type of ["visibilitychange", "pagehide", "freeze"]) track(type, "visibility");
      for (const type of ["blur", "focusout"]) track(type, "focus");
      for (const type of ["pointerdown", "mousedown", "touchstart", "click", "keydown"]) track(type, "user");
      const patch = (target, key, descriptor) => {
        try {
          this._restore.push(patchProperty(target, key, descriptor));
          return true;
        } catch (error) {
          this.degraded = true;
          Logger.warn("Page hook unavailable", key, error);
          return false;
        }
      };
      const bridgeState = this;
      this.injected = patch(HTMLMediaElement.prototype, "pause", {
        writable: true,
        value: function pause() {
          const instance = MediaStore.get(this);
          if (instance && !this.paused && !APS.destroyed) {
            try {
              if (bridgeState.shouldBlock(instance)) return;
            } catch (error) {
              Logger.trace("pause classification", error);
            }
          }
          return Native.media.pause.call(this);
        }
      });
      if (shield.fakeVisibility) {
        patch(document, "hidden", { get: () => false });
        patch(document, "visibilityState", { get: () => "visible" });
      }
      if (shield.fakeFocus) patch(document, "hasFocus", { value: () => true, writable: true });
    },
    classify(stack) {
      if (Clock.mono() - this._recent.time < TIMING.USER_EVENT_WINDOW) return this._recent.cause;
      if (/visibilitychange|document\.hidden|visibilitystate/i.test(stack)) return "visibility";
      if (/blur|focusout|hasfocus/i.test(stack)) return "focus";
      if (/click|pointerdown|mousedown|keydown|touchstart/i.test(stack)) return "user";
      if (/ads|advert|ima|vast/i.test(stack)) return "ad";
      if (/autoplay|policy/i.test(stack)) return "autoplay_policy";
      if (/timer|timeout|interval|idle|inactivity|still.watching/i.test(stack)) return "idle_timer";
      return "site_logic";
    },
    shouldBlock(instance) {
      const { media } = instance;
      const stack = (new Error().stack || "").slice(0, THRESHOLDS.STACK_SUBSTRING_MAX);
      const cause = this.classify(stack);
      const src = media.currentSrc || media.src || "";
      const deliberate = cause === "user" || UserIntent.lastMedia === media && UserIntent.recent();
      if (deliberate) {
        UserIntent.mark(media);
        RecoveryDispatcher.cancel(media);
      } else if (getConfig().recovery.enabled && getConfig().bridge.veto && this._protected.has(media) && !instance.userPaused) {
        return true;
      }
      PauseAnalyzer.record({ src, time: media.currentTime, cause, stack });
      UserIntent.extractSource(stack);
      Telemetry.push({ type: "pause", cause, src });
      if (!deliberate && PauseAnalyzer.isAuto(cause) && !instance.userPaused) {
        const decision = PluginLifecycle.notifyPause(instance, cause);
        if (decision !== "allow" && decision !== "veto-only") {
          StateMachine.transition(instance, MEDIA_STATE.PAUSED_AUTO, REASONS.BRIDGE_PREFIX + cause);
          enqueueRecovery(instance, RecoveryReason.AUTO_PAUSE);
        }
      }
      return false;
    },
    veto(media) {
      this._protected.add(media);
    },
    unveto(media) {
      this._protected.delete(media);
    },
    destroy() {
      for (const restore of this._restore.reverse()) {
        try {
          restore();
        } catch (error) {
          Logger.trace("restore page hook", error);
        }
      }
      this._restore.length = 0;
      this.injected = false;
    }
  };

  // src/streams.js
  var StreamState = Object.freeze({
    UNKNOWN: "unknown",
    NORMAL: "normal",
    LOW_BUFFER: "low_buffer",
    MSE_ERROR: "mse_error",
    DRM_WAIT: "drm_wait",
    NETWORK_ERROR: "network_error"
  });
  var StreamEngine = {
    _streams: /* @__PURE__ */ new WeakMap(),
    register(ins) {
      if (this._streams.has(ins.media)) return this._streams.get(ins.media);
      const stream = {
        type: "native",
        state: StreamState.UNKNOWN,
        bufferAhead: 0,
        mse: false,
        hls: false,
        eme: false
      };
      this._streams.set(ins.media, stream);
      this.detect(ins);
      return stream;
    },
    get(media) {
      return this._streams.get(media) || null;
    },
    detect(ins) {
      const media = ins.media;
      const stream = this._streams.get(media);
      if (!stream) return;
      try {
        const src = media.currentSrc || media.src || "";
        if (src.includes(".m3u8")) stream.hls = true;
        if (src.startsWith("blob:")) stream.mse = true;
        if (typeof MediaSource !== "undefined" && media.srcObject instanceof MediaSource)
          stream.mse = true;
      } catch (e) {
        Logger.trace("StreamEngine.detect", e);
      }
    },
    bufferAhead(media) {
      try {
        const b = media.buffered;
        for (let i = 0; i < b.length; i++) {
          if (media.currentTime >= b.start(i) && media.currentTime <= b.end(i))
            return b.end(i) - media.currentTime;
        }
      } catch (e) {
        Logger.trace("bufferAhead", e);
      }
      return 0;
    },
    analyze(ins) {
      let stream = this._streams.get(ins.media);
      if (!stream) stream = this.register(ins);
      const buffer = this.bufferAhead(ins.media);
      stream.bufferAhead = buffer;
      if (buffer < THRESHOLDS.MIN_BUFFER_AHEAD && !ins.media.paused) {
        stream.state = StreamState.LOW_BUFFER;
        return { ok: false, buffer };
      }
      stream.state = StreamState.NORMAL;
      return { ok: true, buffer };
    },
    isMSE(media) {
      try {
        if (media.srcObject instanceof MediaSource) return true;
      } catch (_) {
      }
      try {
        if (media.srcObject && typeof media.srcObject.addSourceBuffer === "function") return true;
      } catch (_) {
      }
      try {
        return (media.currentSrc || "").startsWith("blob:");
      } catch (_) {
      }
      return false;
    }
  };
  var BufferPredictor = {
    _history: /* @__PURE__ */ new WeakMap(),
    sample(ins, buffer = StreamEngine.bufferAhead(ins.media)) {
      let ring = this._history.get(ins.media);
      if (!ring) {
        ring = new RingHistory(LIMITS.BUFFER_PREDICTOR_SAMPLES);
        this._history.set(ins.media, ring);
      }
      ring.push({ buffer, time: Clock.wall() });
    },
    velocity(ins) {
      const ring = this._history.get(ins.media);
      if (!ring || ring.length < 2) return 0;
      const first = ring.first(), last = ring.last();
      const dt = (last.time - first.time) / TIMING.BUFFER_VELOCITY_WINDOW;
      if (dt === 0) return 0;
      return (last.buffer - first.buffer) / dt;
    },
    predict(ins, bufferOverride) {
      const buffer = bufferOverride ?? StreamEngine.bufferAhead(ins.media);
      this.sample(ins, buffer);
      const speed = this.velocity(ins);
      return speed < 0 && buffer < LIMITS.BUFFER_PREDICTOR_LOW;
    }
  };
  var HLSShield = {
    isMSE(media) {
      return StreamEngine.isMSE(media);
    },
    attach(instance) {
      const cfg = getConfig();
      const media = instance.media;
      if (!cfg.hls.enabled || !this.isMSE(media) || instance._hlsActive) return;
      instance._hlsActive = true;
      instance._hlsNoProgress = 0;
      instance._hlsLastTime = media.currentTime;
      this._schedule(instance);
    },
    detach(instance) {
      instance._hlsActive = false;
      if (instance._hlsTimer) {
        clearTimeout(instance._hlsTimer);
        instance._hlsTimer = null;
      }
    },
    resetProgress(instance) {
      instance._hlsNoProgress = 0;
      instance._hlsLastTime = instance.media.currentTime;
    },
    buffer(media) {
      return StreamEngine.bufferAhead(media);
    },
    _schedule(instance) {
      const cfg = getConfig();
      const media = instance.media;
      const run = () => {
        if (!instance._hlsActive || instance.state === MEDIA_STATE.DESTROYED) return;
        if (instance._hlsNoProgress >= LIMITS.HLS_MAX_SCHEDULE_COUNT) {
          Logger.warn("HLS shield: no-progress limit reached, detaching");
          this.detach(instance);
          return;
        }
        if (!media.isConnected || media.ended) {
          this.detach(instance);
          return;
        }
        try {
          this.check(instance);
        } catch (e) {
          Logger.trace("HLS shield check error", e);
        }
        if (!instance._hlsActive) return;
        const cfg2 = getConfig();
        let delay = cfg2.hls.checkInterval;
        if (!Utils.visible() && cfg2.perf.adaptive)
          delay *= cfg2.perf.backgroundMultiplier;
        instance._hlsTimer = setTimeout(run, delay);
      };
      instance._hlsTimer = setTimeout(run, cfg.hls.checkInterval);
    },
    check(instance) {
      const cfg = getConfig();
      const media = instance.media;
      if (media.paused || media.ended || !media.isConnected) {
        this.detach(instance);
        return;
      }
      if (instance.userPaused) return;
      const prevTime = instance._hlsLastTime ?? 0;
      const advanced = media.currentTime > prevTime + TIMING.TIMEUPDATE_EPSILON;
      instance._hlsLastTime = media.currentTime;
      if (!media.paused && advanced) {
        instance._hlsNoProgress = 0;
      } else {
        instance._hlsNoProgress++;
      }
      if (this.buffer(media) < cfg.hls.bufferThreshold && media.readyState < THRESHOLDS.READY_STATE_HAVE_FUTURE) {
        enqueueRecovery(instance, RecoveryReason.BUFFER);
      }
      try {
        if (media.srcObject instanceof MediaSource && media.srcObject.readyState === "ended") {
          media.currentTime += cfg.hls.nudge;
        }
      } catch (e) {
        Logger.trace("HLS nudge", e);
      }
    }
  };
  var EMEGuard = {
    _restore: null,
    bind(instance) {
      const cfg = getConfig();
      const media = instance.media;
      if (!cfg.eme.enabled) return;
      const opts = { capture: true, signal: instance.ac.signal };
      media.addEventListener("encrypted", () => {
        if (instance.state === MEDIA_STATE.DESTROYED) return;
        const stream = StreamEngine.get(media);
        if (stream) {
          stream.state = StreamState.DRM_WAIT;
          stream.eme = true;
        }
        StateMachine.transition(instance, MEDIA_STATE.DRM, REASONS.ENCRYPTED);
      }, opts);
      media.addEventListener("waitingforkey", () => {
        if (instance.state === MEDIA_STATE.DESTROYED) return;
        StateMachine.transition(instance, MEDIA_STATE.DRM, REASONS.WAITING_KEY);
      }, opts);
      media.addEventListener("keyadded", () => {
        if (instance.state === MEDIA_STATE.DESTROYED) return;
        if (media.paused && !instance.userPaused)
          enqueueRecovery(instance, RecoveryReason.DRM);
      }, opts);
      this._patchMediaKeySession();
    },
    _patchMediaKeySession() {
      if (this._restore || typeof MediaKeySession === "undefined") return;
      const update = MediaKeySession.prototype.update;
      try {
        this._restore = patchProperty(MediaKeySession.prototype, "update", {
          writable: true,
          async value(...args) {
            const result = await update.apply(this, args);
            EventBus.emit(APS_EVENTS.DRM_UPDATE, this);
            return result;
          }
        });
      } catch (error) {
        Logger.trace("EME patch", error);
      }
    },
    unpatch() {
      this._restore?.();
      this._restore = null;
    },
    canRecover(instance) {
      if (instance.state !== MEDIA_STATE.DRM) return true;
      return instance.media.readyState >= THRESHOLDS.READY_STATE_MIN;
    }
  };
  var MSEMonitor = {
    _restore: null,
    install() {
      if (this._restore || !getConfig().stream.mse || typeof MediaSource === "undefined") return;
      const addSourceBuffer = MediaSource.prototype.addSourceBuffer;
      this._restore = patchProperty(MediaSource.prototype, "addSourceBuffer", {
        writable: true,
        value(...args) {
          const buffer = addSourceBuffer.apply(this, args);
          EventBus.emit(APS_EVENTS.MSE_BUFFER_CREATED, { mediaSource: this, buffer });
          return buffer;
        }
      });
    },
    uninstall() {
      this._restore?.();
      this._restore = null;
    }
  };

  // src/playback.js
  function isAttached(node) {
    if (!node.isConnected) return false;
    let doc = node.ownerDocument;
    try {
      while (doc && doc !== document) {
        const frame = doc.defaultView?.frameElement;
        if (!frame?.isConnected || frame.contentDocument !== doc) return false;
        doc = frame.ownerDocument;
      }
    } catch {
      return false;
    }
    return true;
  }
  function createMediaInstance(media) {
    return {
      media,
      state: MEDIA_STATE.UNKNOWN,
      userPaused: false,
      created: Clock.wall(),
      lastTime: media.currentTime || 0,
      lastProgress: Clock.wall(),
      lastPlay: 0,
      lastPause: 0,
      lastInteraction: 0,
      score: 0,
      historyRing: new RingHistory(getConfig().limits.historyLength),
      recovering: false,
      restoreMute: void 0,
      _recoveryReason: null,
      _hlsTimer: null,
      _hlsActive: false,
      _hlsNoProgress: 0,
      _hlsLastTime: 0,
      _transitioning: false,
      _muteRestoreTimer: null,
      _emptiedTimer: null,
      _reloading: false,
      recoveryLevel: 0,
      escalateCount: 0,
      metrics: { playCount: 0, pauseCount: 0, errorCount: 0, recoverCount: 0, escalateCount: 0 },
      id: 0,
      ac: new AbortController()
    };
  }
  var MediaRegistry = {
    _passesFilter(media) {
      const cfg = getConfig();
      const { blacklist, whitelist, maxManaged } = cfg.filters;
      if (MediaStore.size >= maxManaged) return false;
      const src = media.currentSrc || media.src || "";
      const matches = (pattern) => SafeRegex.test(pattern, src) || Utils.safeSilent(() => media.matches(pattern)).value;
      return (!whitelist.length || whitelist.some(matches)) && !blacklist.some(matches);
    },
    add(media) {
      if (APS.destroyed || !Utils.isMedia(media) || !isAttached(media) || MediaStore.get(media)) return;
      if (!this._passesFilter(media)) return;
      const instance = createMediaInstance(media);
      const id = MediaStore.add(media, instance);
      if (id === null) return;
      StateMachine.transition(instance, MEDIA_STATE.IDLE, REASONS.REGISTER);
      this._bind(media, instance);
      if (!media.paused && !media.ended) this._onMediaEvent({ type: "play" }, media, instance);
      Logger.log("media add", media.currentSrc);
    },
    remove(media) {
      const ins = MediaStore.get(media);
      if (!ins) return;
      ins.state = MEDIA_STATE.DESTROYED;
      RecoveryDispatcher.cancel(media);
      HLSShield.detach(ins);
      Native.restoreMute(ins);
      clearTimeout(ins._emptiedTimer);
      if (UserIntent.lastMedia === media) UserIntent.lastMedia = null;
      StateMachine.cleanupInstance(ins);
      RecoveryThrottle.reset(media);
      ins.ac.abort();
      MediaStore.remove(media);
    },
    get(media) {
      return MediaStore.get(media);
    },
    list() {
      return MediaStore.list();
    },
    cleanup() {
      for (const ins of MediaStore.list()) {
        if (ins.state === MEDIA_STATE.DESTROYED) continue;
        if (!isAttached(ins.media)) this.remove(ins.media);
      }
    },
    _bind(media, instance) {
      const opts = { capture: true, signal: instance.ac.signal };
      const handler = (e) => this._onMediaEvent(e, media, instance);
      const events = [
        "play",
        "playing",
        "pause",
        "waiting",
        "stalled",
        "ended",
        "timeupdate",
        "volumechange",
        "emptied",
        "error",
        "pointerdown"
      ];
      for (const evt of events) {
        media.addEventListener(evt, handler, opts);
      }
    },
    _onMediaEvent(e, media, instance) {
      if (instance.state === MEDIA_STATE.DESTROYED) return;
      switch (e.type) {
        case "play":
          instance.lastPlay = Clock.wall();
          instance.userPaused = false;
          instance.lastProgress = Clock.wall();
          instance.metrics.playCount++;
          EventBus.emit(MEDIA_EVENTS.PLAY_STARTED, { media, instance });
          break;
        case "playing":
          instance.lastProgress = Clock.wall();
          EventBus.emit(MEDIA_EVENTS.PLAYING, { media, instance });
          break;
        case "pause":
          instance.lastPause = Clock.wall();
          instance.metrics.pauseCount++;
          EventBus.emit(MEDIA_EVENTS.PAUSED, { media, instance });
          break;
        case "waiting":
          EventBus.emit(MEDIA_EVENTS.BUFFERING, { media, instance });
          break;
        case "stalled":
          EventBus.emit(MEDIA_EVENTS.STALLED, { media, instance });
          break;
        case "ended":
          EventBus.emit(MEDIA_EVENTS.ENDED, { media, instance });
          break;
        case "timeupdate":
          if (Math.abs(media.currentTime - instance.lastTime) > TIMING.TIMEUPDATE_EPSILON) {
            instance.lastTime = media.currentTime;
            instance.lastProgress = Clock.wall();
            EventBus.emit(MEDIA_EVENTS.PROGRESS, { media, instance });
          }
          break;
        case "volumechange":
          EventBus.emit(MEDIA_EVENTS.VOLUME_CHANGED, { media, instance });
          break;
        case "emptied": {
          if (instance._reloading) return;
          const isMSE = StreamEngine.isMSE(media);
          const grace = isMSE ? getConfig().timing.emptiedGrace * LIMITS.MSE_EMPTIED_GRACE_MULT : getConfig().timing.emptiedGrace;
          if (instance._emptiedTimer) clearTimeout(instance._emptiedTimer);
          instance._emptiedTimer = setTimeout(() => {
            instance._emptiedTimer = null;
            if (instance.ac.signal.aborted) return;
            if (instance.state === MEDIA_STATE.DESTROYED) return;
            if (isMSE && (!media.paused || media.readyState >= 2)) return;
            if (!instance._reloading && !media.error && !media.src && !media.currentSrc && !media.srcObject) {
              MediaRegistry.remove(media);
            }
          }, grace);
          break;
        }
        case "error":
          instance.metrics.errorCount++;
          EventBus.emit(MEDIA_EVENTS.ERROR_OCCURRED, { media, instance });
          break;
        case "pointerdown":
          UserIntent.mark(media);
          instance.lastInteraction = Clock.wall();
          EventBus.emit(MEDIA_EVENTS.INTERACTION, { media, instance });
          break;
      }
    }
  };

  // src/discovery.js
  var ShadowObserver = {
    _roots: /* @__PURE__ */ new Map(),
    _visited: /* @__PURE__ */ new WeakSet(),
    isVisited(root) {
      return this._visited.has(root);
    },
    invalidateAll() {
      this._visited = /* @__PURE__ */ new WeakSet();
    },
    observe(root, depth = 1) {
      this._visited.add(root);
      if (this._roots.has(root)) return;
      const observer = new MutationObserver((records) => DOMObserver.collect(records, depth));
      observer.observe(root, { childList: true, subtree: true });
      this._roots.set(root, observer);
    },
    disconnect(root) {
      this._roots.get(root)?.disconnect();
      this._roots.delete(root);
      this._visited.delete(root);
    },
    prune() {
      for (const root of this._roots.keys()) {
        if (!isAttached(root.host)) this.disconnect(root);
      }
    },
    reset() {
      for (const observer of this._roots.values()) observer.disconnect();
      this._roots.clear();
      this.invalidateAll();
    }
  };
  var FrameBridge = {
    _frames: /* @__PURE__ */ new Map(),
    init() {
      PageScope.listen(window, "message", (event) => {
        if (event.data?.__APS23 !== true || event.data.type !== "media") return;
        for (const [frame, entry] of this._frames) {
          if (entry.origin === event.origin && frame.contentWindow === event.source) {
            EventBus.emit(APS_EVENTS.FRAME_MEDIA, event.data);
            break;
          }
        }
      });
    },
    observe(frame, force = false) {
      if (!getConfig().scanner.iframe || !isAttached(frame)) return;
      let entry = this._frames.get(frame);
      if (entry && !force) return;
      if (!entry) {
        const onLoad = () => this.inspect(frame);
        entry = { onLoad };
        this._frames.set(frame, entry);
        frame.addEventListener("load", onLoad);
      }
      this.inspect(frame, force);
    },
    inspect(frame, force = false) {
      const entry = this._frames.get(frame);
      if (!entry || APS.destroyed) return;
      const doc = Utils.safeSilent(() => frame.contentDocument).value;
      const previous = entry.doc;
      if (previous !== doc) {
        this._disconnectDocument(entry);
        if (previous) DOMObserver.prune();
      }
      if (doc) {
        if (doc !== previous) {
          entry.doc = doc;
          entry.controller = new AbortController();
          observeUserIntent(doc, entry.controller.signal);
          entry.observer = new MutationObserver((records) => DOMObserver.collect(records, 0));
          entry.observer.observe(doc, { childList: true, subtree: true });
        }
        MediaScanner.scan(doc, force);
        return;
      }
      try {
        const url = new URL(frame.src, location.href);
        if (!frame.src || !["https:", "http:"].includes(url.protocol) || url.origin.length > CONST.TARGET_ORIGIN_MAX_LEN) return;
        entry.origin = url.origin;
        frame.contentWindow?.postMessage({ __APS23: true, type: "hello" }, entry.origin);
      } catch (error) {
        Logger.trace("frame hello", error);
      }
    },
    _disconnectDocument(entry) {
      entry.controller?.abort();
      entry.observer?.disconnect();
      entry.doc = entry.controller = entry.observer = entry.origin = null;
    },
    prune(all = false) {
      for (const [frame, entry] of this._frames) {
        if (!all && isAttached(frame)) continue;
        this._disconnectDocument(entry);
        frame.removeEventListener("load", entry.onLoad);
        this._frames.delete(frame);
      }
    }
  };
  var MediaScanner = {
    _lastFullScan: -Infinity,
    _roots: /* @__PURE__ */ new Map(),
    _walks: [],
    _media: /* @__PURE__ */ new Set(),
    _timer: null,
    _running: false,
    scan(root = document, force = false, depth = 0) {
      if (!root || APS.destroyed) return;
      const cfg = getConfig();
      if (root === document) {
        const now = Clock.wall();
        if (!force && now - this._lastFullScan < cfg.scanner.throttle) return;
        this._lastFullScan = now;
        if (force) ShadowObserver.invalidateAll();
      }
      this._roots.set(root, { depth, force });
      if (!this._running && this._timer === null) this._drain();
    },
    _visit(node, force) {
      if (Utils.isMedia(node)) {
        if (!MediaStore.get(node)) this._media.add(node);
      } else if (node.localName === "iframe") {
        FrameBridge.observe(node, force);
      }
    },
    _shadow(host, depth, force) {
      const root = host.shadowRoot;
      if (!root || !force && ShadowObserver.isVisited(root)) return;
      ShadowObserver.observe(root, depth + 1);
      this._roots.set(root, { depth: depth + 1, force });
    },
    _start(root, { depth, force }, cfg) {
      if (root.nodeType === 1) {
        if (!isAttached(root)) return;
        this._visit(root, force);
      } else if (root.host && !isAttached(root.host)) return;
      const shadow = cfg.scanner.shadow && depth < cfg.shadow.maxDepth;
      if (shadow) this._shadow(root, depth, force);
      if (!root.childElementCount) return;
      const selector = cfg.scanner.iframe ? "video,audio,iframe" : "video,audio";
      for (const match of root.querySelectorAll(selector)) this._visit(match, force);
      if (shadow) {
        const doc = root.ownerDocument || root;
        const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
        this._walks.push({ walker, depth, force });
      }
    },
    _drain() {
      if (APS.destroyed) return;
      this._running = true;
      this._timer = null;
      const cfg = getConfig();
      const started = Clock.mono();
      let nodes = 0;
      try {
        while (nodes < cfg.scanner.maxNodes && (this._roots.size || this._walks.length)) {
          if (this._roots.size) {
            const [root, options] = this._roots.entries().next().value;
            this._roots.delete(root);
            Utils.safe(() => this._start(root, options, cfg), "scan root");
          } else {
            const { walker, depth, force } = this._walks.at(-1);
            const node = walker.nextNode();
            if (node) this._shadow(node, depth, force);
            else this._walks.pop();
          }
          nodes++;
        }
        let remaining = cfg.scanner.chunk;
        for (const media of this._media) {
          this._media.delete(media);
          if (MediaStore.size >= cfg.filters.maxManaged) {
            this._media.clear();
            break;
          }
          Utils.safe(() => MediaRegistry.add(media), "register media");
          if (--remaining <= 0) break;
        }
      } finally {
        this._running = false;
        if (cfg.telemetry.enabled) {
          const metrics = Telemetry.perfMetrics;
          metrics.scanCount++;
          if (nodes >= cfg.scanner.maxNodes) metrics.scanNodeHits++;
          metrics.lastScanDuration = Clock.mono() - started;
        }
        if (!APS.destroyed && (this._media.size || this._roots.size || this._walks.length))
          this._timer = setTimeout(() => this._drain(), cfg.scanner.delay);
      }
    },
    stop() {
      clearTimeout(this._timer);
      this._timer = null;
      this._roots.clear();
      this._walks.length = 0;
      this._media.clear();
    }
  };
  var DOMObserver = {
    _observer: null,
    _added: /* @__PURE__ */ new Map(),
    _removed: false,
    _overflow: false,
    _timer: null,
    start() {
      if (this._observer) return;
      this._observer = new MutationObserver((records) => this.collect(records, 0));
      this._observer.observe(document, { childList: true, subtree: true });
    },
    collect(records, depth) {
      if (APS.destroyed || this._overflow) return;
      for (const record of records) {
        if (record.removedNodes.length) this._removed = true;
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          this._added.set(node, depth);
          if (this._added.size >= TIMING.DOM_OBSERVER_QUEUE_MAX) {
            this._added.clear();
            this._overflow = true;
            break;
          }
        }
        if (this._overflow) break;
      }
      if (this._timer !== null || !(this._removed || this._added.size || this._overflow)) return;
      this._timer = setTimeout(() => this.flush(), Utils.visible() ? 0 : TIMING.DOM_OBSERVER_BG_DELAY);
    },
    prune() {
      MediaRegistry.cleanup();
      ShadowObserver.prune();
      FrameBridge.prune();
    },
    flush() {
      this._timer = null;
      if (APS.destroyed) return;
      if (this._removed || this._overflow) this.prune();
      if (this._overflow) MediaScanner.scan(document, true);
      else for (const [node, depth] of this._added) {
        if (!isAttached(node)) continue;
        let parent = node.parentElement;
        while (parent && !this._added.has(parent)) parent = parent.parentElement;
        if (!parent) MediaScanner.scan(node, false, depth);
      }
      this._added.clear();
      this._removed = this._overflow = false;
    },
    stop() {
      clearTimeout(this._timer);
      this._timer = null;
      this._observer?.disconnect();
      this._observer = null;
      this._added.clear();
      this._removed = this._overflow = false;
      MediaScanner.stop();
      ShadowObserver.reset();
      FrameBridge.prune(true);
    }
  };

  // src/learning.js
  var LearningEngine = {
    _CURRENT_VERSION: 7,
    storage: DEFAULTS.learning.storage,
    data: {},
    _saveTimer: null,
    _lastSaved: "",
    _dirtySites: /* @__PURE__ */ new Set(),
    load() {
      this.storage = getConfig().learning.storage;
      this.data = {};
      this._dirtySites.clear();
      this._lastSaved = "";
      if (!getConfig().learning.enabled) return;
      try {
        this.data = JSON.parse(localStorage.getItem(this.storage)) || {};
        this._migrate();
      } catch (error) {
        Logger.trace("LearningEngine.load", error);
        this.data = {};
      }
    },
    save() {
      if (APS.destroyed || !getConfig().learning.enabled) return;
      clearTimeout(this._saveTimer);
      this._saveTimer = setTimeout(() => this.flush(), getConfig().learning.writeDebounce);
    },
    flush() {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
      if (!this._dirtySites.size) return;
      try {
        this._prune();
        const json = JSON.stringify(this.data);
        if (json !== this._lastSaved) localStorage.setItem(this.storage, json);
        this._lastSaved = json;
        this._dirtySites.clear();
      } catch (error) {
        Logger.trace("LearningEngine.save", error);
      }
    },
    _migrate() {
      if (!this.data._meta) {
        this.data = { _meta: { version: this._CURRENT_VERSION, updated: Clock.wall() } };
        return;
      }
      const ver = this.data._meta.version || 0;
      if (ver < this._CURRENT_VERSION) {
        if (ver < 5) {
          this.data = { _meta: { version: this._CURRENT_VERSION, updated: Clock.wall() } };
          Logger.log("LearningEngine: migrated from v" + ver + " (data reset)");
        } else {
          this.data._meta.version = this._CURRENT_VERSION;
          this.data._meta.updated = Clock.wall();
        }
      }
    },
    _prune() {
      const cfg = getConfig().learning;
      const sites = Object.keys(this.data).filter((k) => k !== "_meta");
      const triggerCount = Math.ceil(cfg.maxSites * THRESHOLDS.LEARNING_PRUNE_TRIGGER);
      if (sites.length <= triggerCount) return;
      const cutoff = Clock.wall() - cfg.ttlDays * CONST.MS_PER_DAY;
      for (const s of sites) {
        if ((this.data[s]._lastAccess ?? 0) < cutoff) delete this.data[s];
      }
      const remaining = Object.keys(this.data).filter((k) => k !== "_meta");
      if (remaining.length > cfg.maxSites) {
        remaining.sort((a, b) => (this.data[a]._lastAccess ?? 0) - (this.data[b]._lastAccess ?? 0));
        remaining.slice(0, remaining.length - cfg.maxSites).forEach((s) => delete this.data[s]);
      }
    },
    record(site, reason, result) {
      if (!getConfig().learning.enabled) return;
      if (!this.data[site]) this.data[site] = { _lastAccess: Clock.wall() };
      if (!this.data[site][reason])
        this.data[site][reason] = { success: 0, failed: 0, lastFail: 0 };
      if (result) this.data[site][reason].success++;
      else {
        this.data[site][reason].failed++;
        this.data[site][reason].lastFail = Clock.wall();
      }
      this.data[site]._lastAccess = Clock.wall();
      this._dirtySites.add(site);
      this.save();
    },
    shouldRecover(site, reason) {
      const item = this.data?.[site]?.[reason];
      if (!item) return true;
      if (item.lastFail && Clock.wall() - item.lastFail > CONST.LEARNING_FAIL_EXPIRY_DAYS * CONST.MS_PER_DAY) {
        delete this.data[site][reason];
        this._dirtySites.add(site);
        this.save();
        return true;
      }
      return item.success >= item.failed;
    },
    recordStrategy(site, name, success) {
      if (!getConfig().learning.enabled) return;
      const key = "strat:" + name;
      if (!this.data[site]) this.data[site] = { _lastAccess: Clock.wall() };
      if (!this.data[site][key]) this.data[site][key] = { success: 0, failed: 0 };
      if (success) this.data[site][key].success++;
      else this.data[site][key].failed++;
      this.data[site]._lastAccess = Clock.wall();
      this._dirtySites.add(site);
      this.save();
    },
    strategySuccessRate(site, name) {
      const item = this.data?.[site]?.["strat:" + name];
      if (!item) return CONST.NEUTRAL_CONFIDENCE;
      const total = item.success + item.failed;
      return total === 0 ? CONST.NEUTRAL_CONFIDENCE : item.success / total;
    },
    confidence(site, reason) {
      const item = this.data?.[site]?.[reason];
      if (!item) return CONST.NEUTRAL_CONFIDENCE;
      return (item.success + 1) / (item.success + item.failed + 2);
    },
    getWeights(site) {
      return this.data?.[site]?._weights || null;
    },
    setWeights(site, weights) {
      if (!getConfig().learning.enabled) return;
      if (!this.data[site]) this.data[site] = { _lastAccess: Clock.wall() };
      this.data[site]._weights = weights;
      this.data[site]._lastAccess = Clock.wall();
      this._dirtySites.add(site);
      this.save();
    },
    get dirtyCount() {
      return this._dirtySites.size;
    }
  };

  // src/scheduler.js
  var Scheduler = {
    _heap: [],
    _taskMap: /* @__PURE__ */ new Map(),
    _rafId: null,
    _timerId: null,
    _ticking: false,
    _paused: false,
    _wakeAt: Infinity,
    lastTick: 0,
    scale: 1,
    _frameDelta: TIMING.FRAME_BUDGET_MS,
    _sampleId: null,
    _hiddenSince: 0,
    _siftUp(i) {
      const heap = this._heap;
      while (i > 0) {
        const p = i - 1 >> 1;
        if (heap[p].nextRun <= heap[i].nextRun) break;
        const tmp = heap[p];
        heap[p] = heap[i];
        heap[i] = tmp;
        i = p;
      }
    },
    _siftDown(i) {
      const heap = this._heap;
      const n = heap.length;
      while (true) {
        let smallest = i;
        const l = 2 * i + 1, r = 2 * i + 2;
        if (l < n && heap[l].nextRun < heap[smallest].nextRun) smallest = l;
        if (r < n && heap[r].nextRun < heap[smallest].nextRun) smallest = r;
        if (smallest === i) break;
        const tmp = heap[smallest];
        heap[smallest] = heap[i];
        heap[i] = tmp;
        i = smallest;
      }
    },
    _heapPush(task) {
      this._heap.push(task);
      this._siftUp(this._heap.length - 1);
    },
    _isCurrent(task) {
      return !task.cancelled && this._taskMap.get(task.id) === task;
    },
    _rebuildHeap() {
      this._heap = [...this._taskMap.values()].filter((task) => !task.paused && task !== this._current);
      for (let i = (this._heap.length >> 1) - 1; i >= 0; i--) this._siftDown(i);
    },
    _heapPop() {
      while (this._heap.length > 0) {
        const top = this._heap[0];
        const last = this._heap.pop();
        if (this._heap.length) {
          this._heap[0] = last;
          this._siftDown(0);
        }
        if (this._isCurrent(top)) return top;
      }
      return null;
    },
    _interval(task) {
      const value = typeof task.interval === "function" ? task.interval() : task.interval;
      return Number.isFinite(value) && value > 0 ? value : TIMING.MIN_SCHEDULER_DELAY;
    },
    register(id, fn, interval, priority = 0, opts = {}) {
      if (this._taskMap.has(id)) this.unregister(id);
      const task = {
        id,
        fn,
        interval,
        priority,
        nextRun: 0,
        backgroundSkip: opts.backgroundSkip === true,
        foregroundSkip: opts.foregroundSkip === true,
        critical: priority >= 10,
        cancelled: false,
        errorCount: 0,
        paused: false,
        _compensateCount: 0
      };
      task.nextRun = Clock.mono() + this._interval(task);
      this._taskMap.set(id, task);
      this._heapPush(task);
      this._ensureRunning();
    },
    unregister(id) {
      const task = this._taskMap.get(id);
      if (!task) return;
      task.cancelled = true;
      this._taskMap.delete(id);
      this._rebuildHeap();
      this._ensureRunning();
    },
    pauseTask(id) {
      const task = this._taskMap.get(id);
      if (!task || task.paused) return;
      task.paused = true;
      this._rebuildHeap();
      this._ensureRunning();
    },
    resumeTask(id) {
      const task = this._taskMap.get(id);
      if (!task) return;
      task.paused = false;
      this.reschedule(id);
    },
    reschedule(id) {
      const task = this._taskMap.get(id);
      if (!task) return;
      task.nextRun = 0;
      this._rebuildHeap();
      this._ensureRunning();
    },
    rescheduleAll() {
      for (const task of this._taskMap.values()) task.nextRun = 0;
      this._rebuildHeap();
      this._ensureRunning();
    },
    pause() {
      this._paused = true;
      this._stopLoop();
    },
    resume() {
      if (this._paused) {
        this._paused = false;
        const n = Clock.mono();
        let offset = 0;
        for (const [, t] of this._taskMap) {
          t.nextRun = n + offset + Math.random() * this._interval(t) * CONST.SCHEDULER_JITTER_FACTOR;
          offset += TIMING.MIN_SCHEDULER_DELAY;
        }
        this._rebuildHeap();
        this._ensureRunning();
      }
    },
    onVisibilityReturn() {
      const now = Clock.mono();
      if (this._hiddenSince <= 0) return;
      const hiddenMs = now - this._hiddenSince;
      this._hiddenSince = 0;
      if (hiddenMs <= TIMING.VISIBILITY_COMPENSATE_MS) return;
      for (const [, t] of this._taskMap) {
        if (t.cancelled) continue;
        if (t.nextRun < now) {
          t.nextRun = now;
          if (t.critical && hiddenMs > this._interval(t) * 2) {
            t._compensateCount = Math.min(
              Math.floor(hiddenMs / this._interval(t)),
              TIMING.VISIBILITY_COMPENSATE_MAX
            );
          }
        }
      }
      this._rebuildHeap();
    },
    onVisibilityChange(visible) {
      this._stopLoop();
      if (visible) this.onVisibilityReturn();
      else this._hiddenSince = Clock.mono();
      this._ensureRunning();
    },
    // Measure two adjacent animation frames occasionally. Sleeping between
    // deadlines must never be interpreted as a slow frame.
    sampleFPS() {
      if (this._sampleId !== null || !getConfig().scheduler.fps || !Utils.visible()) return;
      this._sampleId = requestAnimationFrame((start) => {
        this._sampleId = requestAnimationFrame((end) => {
          this._sampleId = null;
          const delta = end - start;
          if (delta <= 0 || delta >= 500) return;
          const alpha = TIMING.FPS_EMA_ALPHA;
          this._frameDelta = this._frameDelta * alpha + delta * (1 - alpha);
          PerfState.fps = Math.round(1e3 / this._frameDelta);
          PerfState.cpuLoad = clamp01((this._frameDelta - TIMING.FRAME_BUDGET_MS) / 100);
        });
      });
    },
    _runTask(task, now, telemetryEnabled) {
      const runs = task._compensateCount > 0 ? 1 + task._compensateCount : 1;
      for (let i = 0; i < runs; i++) {
        if (this._paused || task.paused || !this._isCurrent(task)) break;
        try {
          const start = telemetryEnabled ? Clock.mono() : 0;
          task.fn(now);
          task.errorCount = 0;
          if (telemetryEnabled) {
            const elapsed = Clock.mono() - start;
            Telemetry.perfMetrics.taskStats.totalExecutions++;
            if (elapsed > LIMITS.SCHEDULER_TICK_BUDGET_MS) {
              Telemetry.push({ type: "slow-task", id: task.id, ms: Math.round(elapsed * 10) / 10 });
              Telemetry.perfMetrics.taskStats.slowTasks++;
            }
          }
        } catch (e) {
          task.errorCount++;
          Logger.warn("sched:" + task.id, e);
          CircuitBreaker.record();
          if (task.errorCount > CONST.TASK_MAX_CONSECUTIVE_ERRORS) {
            this.unregister(task.id);
            break;
          }
        }
      }
      task._compensateCount = 0;
    },
    _tick(now) {
      if (this._taskMap.size === 0) return;
      const cfg = getConfig();
      const t0 = Clock.mono();
      const telemetryEnabled = cfg.telemetry.enabled;
      const vis = Utils.visible();
      const bgMult = cfg.perf.adaptive ? vis ? cfg.perf.foregroundMultiplier : cfg.perf.backgroundMultiplier : 1;
      const cpuMult = cfg.scheduler.fps && PerfState.cpuLoad > cfg.scheduler.highLoadThreshold ? 2 : 1;
      const budgetMs = vis ? LIMITS.SCHEDULER_TICK_BUDGET_MS : LIMITS.SCHEDULER_TICK_BUDGET_MS * 2;
      while (!this._paused && this._heap.length > 0 && this._heap[0].nextRun <= now) {
        const task = this._heapPop();
        if (!task) break;
        const skipForVisibility = vis ? task.foregroundSkip : task.backgroundSkip;
        if (skipForVisibility && !task.critical) {
          task.nextRun = now + this._interval(task) * bgMult * this.scale;
          this._heapPush(task);
          continue;
        }
        this._current = task;
        try {
          this._runTask(task, now, telemetryEnabled);
        } finally {
          this._current = null;
        }
        if (task.paused || !this._isCurrent(task)) continue;
        const effectiveMult = task.critical && cfg.scheduler.priorityBoost ? 1 : bgMult;
        task.nextRun = now + this._interval(task) * effectiveMult * cpuMult * this.scale;
        this._heapPush(task);
        if (!task.critical && Clock.mono() - t0 > budgetMs) break;
      }
      this.lastTick = now;
      if (telemetryEnabled)
        Telemetry.perfMetrics.schedulerTickMs = Clock.mono() - t0;
    },
    _ensureRunning() {
      if (this._paused || this._ticking || APS.destroyed) return;
      if (!this._heap.length) {
        this._stopLoop();
        return;
      }
      const now = Clock.mono();
      const visible = Utils.visible();
      const due = this._heap[0].nextRun;
      const wakeAt = visible ? due : Math.min(due, now + getConfig().scheduler.background);
      if (this._rafId !== null || this._wakeAt === wakeAt) return;
      clearTimeout(this._timerId);
      this._timerId = null;
      this._wakeAt = wakeAt;
      if (visible && wakeAt <= now) {
        this._rafId = requestAnimationFrame(() => this._wake());
      } else {
        const delay = Math.max(visible ? 1 : TIMING.MIN_SCHEDULER_DELAY, wakeAt - now);
        this._timerId = setTimeout(() => {
          this._timerId = null;
          if (Utils.visible()) this._rafId = requestAnimationFrame(() => this._wake());
          else this._wake();
        }, delay);
      }
    },
    _wake() {
      this._rafId = null;
      this._wakeAt = Infinity;
      if (this._paused || APS.destroyed) return;
      this._ticking = true;
      try {
        this._tick(Clock.mono());
      } finally {
        this._ticking = false;
        this._ensureRunning();
      }
    },
    _stopLoop() {
      if (this._rafId !== null) cancelAnimationFrame(this._rafId);
      if (this._sampleId !== null) cancelAnimationFrame(this._sampleId);
      clearTimeout(this._timerId);
      this._sampleId = this._rafId = this._timerId = null;
      this._wakeAt = Infinity;
    },
    stop() {
      this._paused = false;
      this._stopLoop();
      this._heap.length = 0;
      this._taskMap.clear();
    },
    destroy() {
      this.stop();
    },
    get tasks() {
      return this._taskMap;
    }
  };

  // src/scoring.js
  var ScoreFunctions = {
    interaction(lastActionTs, lastInteractionTs, isLastMedia, now, decay) {
      let s = 0;
      if (isLastMedia && lastActionTs) s = Math.max(s, clamp01((decay - (now - lastActionTs)) / decay));
      if (lastInteractionTs && now - lastInteractionTs < decay) s = Math.max(s, clamp01((decay - (now - lastInteractionTs)) / decay));
      return s;
    },
    audio(muted, volume) {
      return muted || volume === 0 ? 0 : clamp01(volume);
    },
    progress(currentTime, duration) {
      if (!duration || !isFinite(duration)) return CONST.NEUTRAL_CONFIDENCE;
      return Math.exp(-Math.pow((currentTime / duration - 0.5) / CONST.PROGRESS_GAUSS_SIGMA, 2));
    },
    duration(createdTs, now, maxMs = CONST.DURATION_SCORE_MAX_MS) {
      return clamp01((now - createdTs) / maxMs);
    },
    momentum(playTs, now) {
      return playTs ? Math.exp(-(now - playTs) / CONST.MOMENTUM_DECAY_MS) : 0;
    },
    visibility(ratio) {
      return clamp01(ratio);
    },
    container(hasPlayerClass, bestZ, depth) {
      let s = CONST.CONTAINER_BASE_SCORE;
      if (hasPlayerClass) s = Math.max(s, CONST.CONTAINER_PLAYER_CLASS_SCORE);
      s += clamp01(bestZ / CONST.CONTAINER_Z_DIVISOR) * CONST.CONTAINER_Z_WEIGHT;
      s += clamp01(depth / CONST.CONTAINER_DEPTH_DIVISOR) * CONST.CONTAINER_DEPTH_WEIGHT;
      return clamp01(s);
    },
    composite(w, factors) {
      let sum = 0;
      for (const k of Object.keys(w)) if (factors[k] !== void 0) sum += w[k] * factors[k];
      return sum;
    }
  };
  var IntentEngine = {
    momentum: /* @__PURE__ */ new WeakMap(),
    _containerCache: /* @__PURE__ */ new WeakMap(),
    _intersectionRatios: /* @__PURE__ */ new WeakMap(),
    _observer: null,
    _dirty: /* @__PURE__ */ new Set(),
    _styleQueue: /* @__PURE__ */ new Map(),
    _styleFrame: null,
    _rects: /* @__PURE__ */ new WeakMap(),
    _styleResults: /* @__PURE__ */ new WeakMap(),
    _factorScratch: { interaction: 0, visibility: 0, audio: 0, progress: 0, duration: 0, momentum: 0, container: 0 },
    defaultWeights: {
      interaction: 0.3,
      visibility: 0.18,
      audio: 0.12,
      progress: 0.12,
      duration: 0.1,
      momentum: 0.1,
      container: 0.08
    },
    _weights: null,
    _lastAdjust: 0,
    get weights() {
      return this._weights || this.defaultWeights;
    },
    get dirtyCount() {
      return this._dirty.size;
    },
    setAdaptiveWeights(w) {
      this._weights = w;
    },
    resetWeights() {
      this._weights = null;
    },
    markDirty(ins) {
      if (ins && ins.state !== MEDIA_STATE.DESTROYED) this._dirty.add(ins);
    },
    evaluateDirty(cfg) {
      if (this._dirty.size === 0) return false;
      const resolvedCfg = cfg || getConfig();
      let changed = false;
      for (const ins of this._dirty) {
        if (ins.state === MEDIA_STATE.DESTROYED) continue;
        if (!ins.media.isConnected) continue;
        const oldScore = ins.score;
        ins.score = this.score(ins, resolvedCfg);
        if (Math.abs(ins.score - oldScore) > CONST.SCORE_CHANGE_EPSILON) changed = true;
      }
      this._dirty.clear();
      return changed;
    },
    initObserver() {
      if (this._observer || typeof IntersectionObserver === "undefined") return;
      this._observer = new IntersectionObserver((entries) => {
        for (const e of entries) {
          this._intersectionRatios.set(e.target, e.intersectionRatio);
          const ins = MediaStore.get(e.target);
          if (ins) this.markDirty(ins);
        }
      }, { threshold: [0, 0.25, 0.5, 0.75, 1] });
    },
    observeMedia(media) {
      this.initObserver();
      if (this._observer && !this._intersectionRatios.has(media)) {
        this._intersectionRatios.set(media, 0);
        this._observer.observe(media);
      }
    },
    unobserveMedia(ins) {
      const { media } = ins;
      this._observer?.unobserve(media);
      this._intersectionRatios.delete(media);
      this._rects.delete(media);
      this._containerCache.delete(media);
      this._styleResults.delete(media);
      this._styleQueue.delete(media);
      this.momentum.delete(media);
      this._dirty.delete(ins);
    },
    recordPlay(ins) {
      this.momentum.set(ins.media, Clock.wall());
      this.markDirty(ins);
    },
    score(ins, cfg) {
      const m = ins.media;
      if (!m || !m.isConnected) return 0;
      return ScoreFunctions.composite(this.weights, this._factorScores(ins, cfg || getConfig()));
    },
    _visRatio(media) {
      const ratio = this._intersectionRatios.get(media);
      if (ratio !== void 0) return ratio;
      const cached = this._rects.get(media);
      const now = Clock.mono();
      if (cached && cached.until > now) return cached.value;
      try {
        const rect = media.getBoundingClientRect();
        const value = rect.width && rect.height ? clamp01(rect.width * rect.height / (innerWidth * innerHeight)) : 0;
        this._rects.set(media, { value, until: now + getConfig().limits.visibilityCacheTtl });
        return value;
      } catch {
        return 0;
      }
    },
    _hasPlayerToken(classList) {
      for (const cls of classList) {
        const lc = cls.toLowerCase();
        if (lc.includes("player") || lc.includes("video") || lc.includes("media")) return true;
      }
      return false;
    },
    _containerScore(media) {
      const cfg = getConfig();
      const cached = this._containerCache.get(media);
      if (cached && cached._ts > Clock.wall() - cfg.limits.containerCacheTtl) {
        return { score: cached.score, provisional: cached.pending };
      }
      if (cached) this._containerCache.delete(media);
      const styleResult = this._styleResults.get(media);
      if (styleResult) {
        const score2 = ScoreFunctions.container(styleResult.hasPlayerClass, styleResult.bestZ, styleResult.depth);
        this._containerCache.set(media, { score: score2, _ts: Clock.wall(), pending: false });
        return { score: score2, provisional: false };
      }
      let hasPlayerClass = false, depth = 0, playerNode = null;
      try {
        let node = media.parentElement;
        while (node && depth < LIMITS.CONTAINER_DEPTH_MAX) {
          depth++;
          if (node.classList && this._hasPlayerToken(node.classList)) {
            hasPlayerClass = true;
            playerNode = node;
            break;
          }
          node = node.parentElement;
        }
      } catch (e) {
        Logger.trace("_containerScore walk", e);
      }
      if (playerNode) {
        this._enqueueStyleRead(media, playerNode, hasPlayerClass, depth);
        const score2 = ScoreFunctions.container(hasPlayerClass, 0, depth);
        this._containerCache.set(media, { score: score2, _ts: Clock.wall(), pending: true });
        return { score: score2, provisional: true };
      }
      const score = ScoreFunctions.container(false, 0, depth);
      this._containerCache.set(media, { score, _ts: Clock.wall(), pending: false });
      return { score, provisional: false };
    },
    _enqueueStyleRead(media, node, hasPlayerClass, depth) {
      if (this._styleQueue.has(media)) return;
      this._styleQueue.set(media, { node, hasPlayerClass, depth });
      if (this._styleFrame !== null) return;
      this._styleFrame = requestAnimationFrame(() => {
        this._styleFrame = null;
        this._processStyleQueue();
      });
    },
    stop() {
      if (this._styleFrame !== null) cancelAnimationFrame(this._styleFrame);
      this._styleFrame = null;
      this._observer?.disconnect();
      this._dirty.clear();
      this._styleQueue.clear();
    },
    _processStyleQueue() {
      for (const [media, { node, hasPlayerClass, depth }] of this._styleQueue) {
        let bestZ = 0;
        try {
          const z = parseInt(getComputedStyle(node).zIndex, 10);
          if (isFinite(z) && z > bestZ) bestZ = z;
        } catch (e) {
          Logger.trace("_processStyleQueue", e);
        }
        this._styleResults.set(media, { hasPlayerClass, bestZ, depth });
        this._containerCache.delete(media);
        this.markDirty(MediaStore.get(media));
      }
      this._styleQueue.clear();
      if (this._dirty.size > 0) ScoringPipeline.evaluateIncremental();
    },
    _factorScores(ins, cfg) {
      const m = ins.media, now = Clock.wall();
      const f = this._factorScratch;
      f.interaction = ScoreFunctions.interaction(
        UserIntent.lastMedia === m ? UserIntent.lastAction : 0,
        ins.lastInteraction,
        UserIntent.lastMedia === m,
        now,
        cfg.intent.decay
      );
      f.visibility = this._visRatio(m);
      f.audio = ScoreFunctions.audio(m.muted, m.volume);
      f.progress = ScoreFunctions.progress(m.currentTime, m.duration);
      f.duration = ScoreFunctions.duration(ins.created, now);
      f.momentum = ScoreFunctions.momentum(this.momentum.get(m), now);
      const containerResult = this._containerScore(m);
      f.container = containerResult.score;
      return f;
    },
    adjust(ins, success) {
      const cfg = getConfig();
      if (!cfg.intent.adaptiveWeight) return;
      const now = Clock.wall();
      if (now - this._lastAdjust < cfg.intent.adaptCooldown) return;
      this._lastAdjust = now;
      const scores = { ...this._factorScores(ins, cfg) };
      const factors = Object.keys(scores);
      const avg = factors.reduce((s, k) => s + scores[k], 0) / factors.length;
      const w = { ...this.weights };
      const lr = cfg.intent.adaptLearningRate;
      factors.forEach((k) => {
        if (scores[k] > avg) {
          const d = lr * (scores[k] - avg);
          w[k] += success ? d : -d;
        }
      });
      let sum = 0;
      factors.forEach((k) => {
        w[k] = clamp(w[k], cfg.intent.adaptMinWeight, cfg.intent.adaptMaxWeight);
        sum += w[k];
      });
      factors.forEach((k) => {
        w[k] /= sum;
      });
      this.setAdaptiveWeights(w);
      LearningEngine.setWeights(location.hostname, w);
      Logger.log("adaptive weights updated", w);
    }
  };
  var ScoringPipeline = {
    _incrementalFrame: null,
    _fullFrame: null,
    _timer: null,
    scheduleFullEval(delay = 0) {
      if (APS.destroyed || this._fullFrame !== null) return;
      if (delay > 0 && this._timer !== null) return;
      this.cancelScheduled();
      const run = () => {
        this._timer = this._fullFrame = null;
        this.evaluateFull();
      };
      if (delay > 0) this._timer = setTimeout(run, delay);
      else this._fullFrame = requestAnimationFrame(run);
    },
    cancelScheduled() {
      clearTimeout(this._timer);
      if (this._fullFrame !== null) cancelAnimationFrame(this._fullFrame);
      if (this._incrementalFrame !== null) cancelAnimationFrame(this._incrementalFrame);
      this._timer = this._fullFrame = this._incrementalFrame = null;
    },
    evaluateIncremental() {
      if (APS.destroyed || !IntentEngine.dirtyCount) return false;
      if (this._incrementalFrame !== null || this._fullFrame !== null) return true;
      this._incrementalFrame = requestAnimationFrame(() => {
        this._incrementalFrame = null;
        if (IntentEngine.evaluateDirty(getConfig())) this._maybeSwitchActive();
      });
      return true;
    },
    evaluateFull() {
      const instances = MediaStore.list();
      const cfg = getConfig();
      let best = null, bestScore = 0;
      for (const ins of instances) {
        if (ins.state === MEDIA_STATE.DESTROYED || ins.media.ended || ins.media.paused && !ins.recovering && ins.state !== MEDIA_STATE.PAUSED_AUTO && ins.state !== MEDIA_STATE.PAUSED_USER) {
          ins.score = 0;
          continue;
        }
        ins.score = IntentEngine.score(ins, cfg);
        if (ins.score > bestScore) {
          bestScore = ins.score;
          best = ins;
        }
      }
      IntentEngine._dirty.clear();
      this._setActive(best, bestScore);
    },
    _maybeSwitchActive() {
      const current = MediaStore.getActive();
      if (!current) {
        this.evaluateFull();
        return;
      }
      let best = current, bestScore = current.score;
      for (const ins of MediaStore.list()) {
        if (ins.state === MEDIA_STATE.DESTROYED || ins.media.ended) continue;
        if (ins.score > bestScore) {
          bestScore = ins.score;
          best = ins;
        }
      }
      this._setActive(best, bestScore);
    },
    _setActive(best, bestScore) {
      const cfg = getConfig();
      const newId = best && bestScore >= cfg.intent.threshold ? best.id : null;
      const oldActive = MediaStore.getActive();
      if (newId !== (oldActive?.id ?? null)) {
        MediaStore.setActive(newId);
        ActiveMedia.history.push({
          from: oldActive?.media?.currentSrc || null,
          to: best?.media?.currentSrc || null,
          time: Clock.wall()
        });
      }
    }
  };
  var ActiveMedia = {
    history: new RingHistory(DEFAULTS.intent.history),
    evaluate() {
      ScoringPipeline.evaluateFull();
    },
    isActive(media) {
      return MediaStore.getActive()?.media === media;
    }
  };

  // src/lifecycle.js
  var Lifecycle = {
    destroy() {
      if (APS.destroyed) return;
      APS.destroyed = true;
      APS.lifecycle = APS_LIFECYCLE.STOPPED;
      RuntimeState.started = false;
      const release = (label, fn) => {
        try {
          fn();
        } catch (error) {
          Logger.warn("Cleanup failed", label, error);
        }
      };
      release("page listeners", () => PageScope.close());
      release("scheduler", () => Scheduler.stop());
      release("circuit breaker", () => CircuitBreaker.reset());
      release("discovery", () => DOMObserver.stop());
      release("scoring", () => ScoringPipeline.cancelScheduled());
      release("recoveries", () => RecoveryDispatcher.stop());
      release("background", () => BackgroundShield.stop());
      release("wake lock", () => WakeLockManager.stop());
      release("media session", () => MediaSessionAdapter.update(null));
      release("learning", () => LearningEngine.flush());
      release("plugins", () => PluginLifecycle.disposeAll());
      release("modules", () => ModuleRegistry.disposeAll());
      release("EME", () => EMEGuard.unpatch());
      release("MSE", () => MSEMonitor.uninstall());
      release("bridge", () => PageBridge.destroy());
      for (const { media } of MediaStore.list()) {
        release("media", () => MediaRegistry.remove(media));
      }
      release("intent", () => IntentEngine.stop());
      release("state timers", () => StateMachine.cleanupAll());
      release("pause log", () => PauseAnalyzer.clear());
      release("telemetry", () => Telemetry.clear());
      release("cache", () => RuntimeState.invalidateAll());
      release("media store", () => MediaStore.clear());
      release("event bus", () => EventBus.clear());
      release("services", () => ServiceContainer.dispose());
      release("console", () => this.restoreConsole?.());
      Logger.info("APS stopped");
    }
  };
  function setupErrorIsolate() {
    function listen(type, label, detail) {
      PageScope.listen(window, type, (event) => {
        if (!((event.error || event.reason) instanceof APSError)) return;
        RuntimeState.errors++;
        const monitor = ServiceContainer.get("runtimeMonitor");
        if (monitor?.stats) monitor.stats.errors++;
        CircuitBreaker.record();
        if (getConfig().debug) Logger.error(label, event[detail]);
      });
    }
    listen("error", "error", "message");
    listen("unhandledrejection", "promise", "reason");
  }

  // src/monitoring.js
  var PerformanceMonitor = {
    samples: new RingHistory(CONST.PERF_SAMPLE_SIZE),
    start() {
      Scheduler.register("perf-monitor", () => this.measure(), CONST.PERF_MONITOR_INTERVAL, 1, { backgroundSkip: true });
    },
    measure() {
      Scheduler.sampleFPS();
      const fps = PerfState.fps;
      this.samples.push(fps);
      const sum = this.samples.reduce((total, sample) => total + sample, 0);
      const avg = sum / this.samples.length;
      if (avg < THRESHOLDS.FPS_HIGH_LOAD) PerfState.cpu = "high";
      else if (avg < THRESHOLDS.FPS_MEDIUM_LOAD) PerfState.cpu = "medium";
      else PerfState.cpu = "normal";
      EventBus.emit(APS_EVENTS.PERFORMANCE, { fps: avg, cpu: PerfState.cpu });
    }
  };
  var ResourceController = {
    init() {
      EventBus.on(APS_EVENTS.PERFORMANCE, (data) => {
        if (data.cpu === "high") Scheduler.scale = THRESHOLDS.SCHEDULER_SCALE_HIGH;
        else if (data.cpu === "medium") Scheduler.scale = THRESHOLDS.SCHEDULER_SCALE_MEDIUM;
        else Scheduler.scale = THRESHOLDS.SCHEDULER_SCALE_NORMAL;
      });
    }
  };
  var HealthMonitor = {
    check() {
      return RuntimeMonitor.report();
    },
    start() {
      Scheduler.register("health", () => {
        if (!Telemetry.enabled) return;
        const stats = this.check();
        EventBus.emit(APS_EVENTS.HEALTH, stats);
      }, () => getConfig().health.interval, 1, { backgroundSkip: true });
      EventBus.on(APS_EVENTS.HEALTH, (stats) => {
        Telemetry.push({
          type: "health",
          fps: stats.fps,
          cpu: stats.cpu,
          mediaCount: stats.mediaCount,
          errors: stats.errors,
          lifecycle: stats.lifecycle
        });
      });
    }
  };
  var RuntimeMonitor = {
    stats: { registered: 0, recoveries: 0, success: 0, failed: 0, errors: 0, escalations: 0 },
    init() {
      MediaStore.subscribe(APS_EVENTS.INSTANCE_ADDED, () => {
        this.stats.registered++;
      }, { scope: "internal", priority: 10 });
      EventBus.on(APS_EVENTS.RECOVERY_SUCCESS, () => {
        this.stats.success++;
      });
      EventBus.on(APS_EVENTS.RECOVERY_FAILED, () => {
        this.stats.failed++;
      });
      MediaStore.subscribe(APS_EVENTS.STATE_CHANGE, ({ to }) => {
        if (to === MEDIA_STATE.RECOVERING) this.stats.recoveries++;
      }, { scope: "internal", priority: 10 });
      EventBus.on(APS_EVENTS.RECOVERY_ESCALATE, () => {
        this.stats.escalations++;
      });
    },
    report() {
      const active = MediaStore.getActive();
      let mem = 0;
      try {
        mem = performance.memory ? performance.memory.usedJSHeapSize : 0;
      } catch (_) {
      }
      return {
        ...this.stats,
        version: APS.version,
        lifecycle: APS.lifecycle,
        modules: ModuleRegistry.status,
        services: ServiceContainer.names,
        mediaCount: MediaStore.size,
        active: active?.media.currentSrc || null,
        visible: RuntimeState.visible,
        online: RuntimeState.online,
        fps: PerfState.fps,
        cpu: PerfState.cpu,
        cpuLoad: PerfState.cpuLoad,
        adapter: active ? SitePluginRegistry.detectAdapter(active).name : null,
        strategy: SitePluginRegistry.activeName,
        bridge: PageBridge.injected,
        bridgeDegraded: PageBridge.degraded,
        circuitOpen: RuntimeState.circuitOpen,
        circuitState: CircuitBreaker._state,
        dispatchQueue: RecoveryDispatcher.size,
        dispatchPending: RecoveryDispatcher.pending,
        telemetryBuffer: Telemetry.buffer.length,
        perfMetrics: Telemetry.metrics(),
        schedulerScale: Scheduler.scale,
        clockDrift: Clock.drift(),
        memory: mem,
        learningDirty: LearningEngine.dirtyCount
      };
    }
  };

  // src/strategies.js
  var RecoveryStrategyRegistry = {
    _strategies: [],
    _chainCache: null,
    register(name, fn, { priority = 0, condition = null } = {}) {
      this._strategies.push({ name, fn, priority, effectivePriority: priority, condition });
      this._sort();
    },
    unregister(name) {
      this._strategies = this._strategies.filter((s) => s.name !== name);
      this._chainCache = null;
    },
    chain() {
      if (!this._chainCache) this._chainCache = [...this._strategies];
      return this._chainCache;
    },
    _sort() {
      this._strategies.sort((a, b) => b.effectivePriority - a.effectivePriority);
      this._chainCache = null;
    },
    reweight() {
      if (!getConfig().learning.enabled) return;
      const site = location.hostname;
      for (const s of this._strategies) {
        const rate = LearningEngine.strategySuccessRate(site, s.name);
        s.effectivePriority = s.priority * (0.5 + rate);
      }
      this._sort();
      Logger.log("strategy chain reweighted", this.chain().map((s) => s.name));
    },
    clearAll() {
      this._strategies = [];
      this._chainCache = null;
    }
  };
  var ESCALATION_MAP = Object.freeze({
    [RecoveryLevel.BUFFER]: "buffer-recover",
    [RecoveryLevel.STREAM]: "stream-rebuild",
    [RecoveryLevel.PLAYER]: "player-delegate",
    [RecoveryLevel.HARD]: "hard-reload"
  });
  async function playThroughAdapter(ins, token, settleDelay = 0) {
    token?.throwIfCancel();
    const invoke = async () => {
      const result = SitePluginRegistry.recover(ins);
      if (result.ok) await result.value;
    };
    try {
      await (token ? token.run(invoke) : invoke());
    } catch (error) {
      token?.throwIfCancel();
      Logger.trace("adapter play rejected", error);
    }
    if (settleDelay && ins.media.paused) await Utils.sleep(settleDelay, token);
    token?.throwIfCancel();
    return !ins.media.paused || tryPlay(ins, token);
  }
  async function tryPlay(ins, token = null) {
    token?.throwIfCancel();
    await Native.safePlayWithFallback(ins.media, TIMING.MUTED_RESTORE_DEFAULT, ins, token);
    return !ins.media.paused;
  }
  var STRATEGY_DEFINITIONS = {
    adapter: {
      fn: (ins, _reason, token) => playThroughAdapter(ins, token),
      opts: { priority: 100 }
    },
    drm: {
      fn: async (ins, _reason, token) => {
        try {
          await Native.playWithCancellation(ins.media, token);
          if (!ins.media.paused) return true;
          await Utils.sleep(TIMING.DRM_RETRY_DELAY, token);
          token?.throwIfCancel();
          await Native.playWithCancellation(ins.media, token);
          return !ins.media.paused;
        } catch (_) {
          return false;
        }
      },
      opts: { priority: 90, condition: (ins, reason) => reason === RecoveryReason.DRM }
    },
    seek: {
      fn: async (ins, _reason, token) => {
        const m = ins.media;
        if (m.seekable.length > 0) {
          const end = m.seekable.end(m.seekable.length - 1);
          m.currentTime = Math.min(m.currentTime + TIMING.SEEK_NUDGE, end);
        }
        await Native.playWithCancellation(m, token);
        return !m.paused;
      },
      opts: { priority: 80 }
    },
    muted: {
      fn: async (ins, _reason, token) => {
        if (!getConfig().recovery.mutedFallback || ins.media.muted) return false;
        const old = ins.media.muted;
        try {
          ins.media.muted = true;
          await Native.playWithCancellation(ins.media, token);
          if (!ins.media.paused) {
            Native.deferMuteRestore(ins, old, getConfig().timing.muteRestore);
            return true;
          }
        } catch (e) {
          Logger.trace("muted-strategy", e);
        } finally {
          if (token?.cancelled || ins.media.paused) {
            try {
              ins.media.muted = old;
            } catch (_) {
            }
          }
        }
        return false;
      },
      opts: { priority: 70 }
    },
    native: {
      fn: async (ins, _reason, token) => {
        await Native.playWithCancellation(ins.media, token);
        return !ins.media.paused;
      },
      opts: { priority: 60 }
    },
    "soft-resume": {
      fn: async (ins, _reason, token) => tryPlay(ins, token),
      opts: { priority: 50 }
    },
    "buffer-recover": {
      fn: async (ins, _reason, token) => {
        try {
          const m = ins.media;
          if (m.seekable.length > 0) {
            const end = m.seekable.end(m.seekable.length - 1);
            m.currentTime = Math.min(m.currentTime + TIMING.SEEK_NUDGE, end);
          }
        } catch (e) {
          Logger.trace("buffer-recover-seek", e);
        }
        return tryPlay(ins, token);
      },
      opts: { priority: 55 }
    },
    "stream-rebuild": {
      fn: async (ins, _reason, token) => {
        StreamEngine.register(ins);
        StreamEngine.detect(ins);
        return tryPlay(ins, token);
      },
      opts: { priority: 45 }
    },
    "player-delegate": {
      fn: (ins, _reason, token) => playThroughAdapter(ins, token, TIMING.PLAYER_DELEGATE_WAIT),
      opts: { priority: 40 }
    },
    "hard-reload": {
      fn: async (ins, _reason, token) => {
        const media = ins.media;
        const src = media.currentSrc || media.src;
        if (!src) return false;
        token?.throwIfCancel();
        ins._reloading = true;
        try {
          media.removeAttribute("src");
          await Utils.sleep(TIMING.HARD_RELOAD_CLEAR_WAIT, token);
          if (media.getAttribute("src") || media.srcObject) return false;
          media.src = src;
          token?.throwIfCancel();
        } finally {
          ins._reloading = false;
        }
        Native.safeLoad(media);
        await Utils.sleep(TIMING.HARD_RELOAD_LOAD_WAIT, token);
        token?.throwIfCancel();
        return tryPlay(ins, token);
      },
      opts: {
        priority: 30,
        condition: (ins) => !StreamEngine.isMSE(ins.media)
      }
    }
  };
  var RecoveryPlanner = {
    plan(ins, reason) {
      const cfg = getConfig();
      let base = cfg.recovery.delay;
      if (reason === RecoveryReason.BUFFER_LOW || reason === RecoveryReason.BUFFER) base = 800;
      if (reason === RecoveryReason.NETWORK || reason === RecoveryReason.ERROR) base = 1200;
      if (reason === RecoveryReason.DRM) base = 2e3;
      if (reason === RecoveryReason.MSE_ERROR) base = 1e3;
      if (reason === RecoveryReason.STALL) base = 600;
      const conf = LearningEngine.confidence(location.hostname, reason);
      if (conf < THRESHOLDS.VERY_LOW_CONFIDENCE) base *= 2;
      return { reason, delay: base, muteFallback: !ins.media.muted };
    }
  };
  var RetryStrategy = {
    async execute(task, policy = {}, token = null) {
      const maxRetry = policy.retry || getConfig().recovery.retry;
      let lastError;
      for (let i = 0; i < maxRetry; i++) {
        if (token?.cancelled) throw new APSError("cancelled", { code: "E_CANCELLED" });
        try {
          return await task(i);
        } catch (e) {
          lastError = e;
          if (token?.cancelled) throw new APSError("cancelled", { code: "E_CANCELLED" });
          if (i < maxRetry - 1) {
            const delay = Math.min(TIMING.RETRY_MAX_DELAY, TIMING.RETRY_BASE_MS * Math.pow(2, i));
            await Utils.sleep(delay, token);
          }
        }
      }
      throw lastError;
    }
  };

  // src/recovery.js
  var FailureClassifier = {
    classify(ins) {
      const media = ins.media;
      if (ins.userPaused) return null;
      if (!media.isConnected)
        return { reason: RecoveryReason.DETACHED, level: RecoveryLevel.HARD };
      if (ins.state === MEDIA_STATE.ERROR)
        return { reason: RecoveryReason.NETWORK, level: RecoveryLevel.STREAM };
      const stream = StreamEngine.get(media);
      if (stream?.state === StreamState.MSE_ERROR)
        return { reason: RecoveryReason.MSE_ERROR, level: RecoveryLevel.STREAM };
      if (stream?.state === StreamState.DRM_WAIT)
        return { reason: RecoveryReason.DRM, level: RecoveryLevel.SOFT };
      if (ins.state === MEDIA_STATE.STALLED)
        return { reason: RecoveryReason.STALL, level: RecoveryLevel.BUFFER };
      if (stream?.state === StreamState.LOW_BUFFER)
        return { reason: RecoveryReason.BUFFER_LOW, level: RecoveryLevel.BUFFER };
      if (ins.state === MEDIA_STATE.PAUSED_AUTO)
        return { reason: RecoveryReason.AUTO_PAUSE, level: RecoveryLevel.SOFT };
      if (media.paused && !media.ended)
        return { reason: RecoveryReason.UNKNOWN, level: RecoveryLevel.SOFT };
      return null;
    }
  };
  var StrategyRouter = {
    route(ins, failure) {
      if (!failure)
        return { execute: false, strategy: "none", priority: 0, reason: "no-failure" };
      const cfg = getConfig();
      const intent = ins.score ?? 0;
      if (intent < cfg.intent.minThreshold)
        return { execute: false, strategy: "low-intent", priority: 0, reason: "intent-below-threshold" };
      if (ins.userPaused)
        return { execute: false, strategy: "user-paused", priority: 0, reason: "user-action" };
      if (failure.reason === RecoveryReason.DRM && ins.state === MEDIA_STATE.DRM) {
        const stream = StreamEngine.get(ins.media);
        if (stream?.eme && ins.media.readyState < THRESHOLDS.READY_STATE_MIN)
          return { execute: false, strategy: "wait-drm", priority: 0, reason: "drm-pending" };
      }
      if (failure.reason === RecoveryReason.DETACHED)
        return { execute: false, strategy: "detached", priority: 0, reason: "node-removed" };
      const conf = LearningEngine.confidence(location.hostname, failure.reason);
      if (conf < THRESHOLDS.LOW_CONFIDENCE_BLOCK)
        return { execute: false, strategy: "low-confidence", priority: 0, reason: "learning-reject" };
      const level = Math.min(
        failure.level + (ins.escalateCount > 2 ? 1 : 0),
        cfg.recovery.maxLevel
      );
      switch (level) {
        case RecoveryLevel.SOFT:
          return { execute: true, strategy: "soft-resume", priority: 50, level, reason: failure.reason };
        case RecoveryLevel.BUFFER:
          return { execute: true, strategy: "buffer-recover", priority: 60, level, reason: failure.reason };
        case RecoveryLevel.STREAM:
          return { execute: true, strategy: "stream-rebuild", priority: 70, level, reason: failure.reason };
        case RecoveryLevel.PLAYER:
          return { execute: true, strategy: "player-delegate", priority: 80, level, reason: failure.reason };
        case RecoveryLevel.HARD:
          return { execute: true, strategy: "hard-reload", priority: 90, level, reason: failure.reason };
        default:
          return { execute: true, strategy: "soft-resume", priority: 50, level: RecoveryLevel.SOFT, reason: failure.reason };
      }
    }
  };
  var RecoveryEngine = {
    attempts: /* @__PURE__ */ new WeakMap(),
    async recover(instance, reason = RecoveryReason.UNKNOWN) {
      const media = instance?.media;
      if (!instance || !media) return false;
      if (!this._canContinue(instance)) return false;
      if (RecoveryDispatcher.hasAttempt(media)) return false;
      if (!RecoveryThrottle.canAttempt(media)) return false;
      const log = Logger.scope("recover:" + (media.currentSrc || "").slice(0, 60));
      instance.recovering = true;
      instance._recoveryReason = reason;
      instance.metrics.recoverCount++;
      RecoveryThrottle.recordAttempt(media);
      const token = new CancellationToken();
      RecoveryDispatcher.track(media, token);
      const cfg = getConfig();
      const startedAt = Clock.wall();
      let timedOut = false;
      const abort = () => token.cancel();
      instance.ac?.signal.addEventListener("abort", abort, { once: true });
      if (instance.ac?.signal.aborted) token.cancel();
      const guard = setTimeout(() => {
        timedOut = true;
        token.cancel();
      }, Math.min(cfg.recovery.timeout, cfg.recovery.recoveringTimeout));
      try {
        return await token.run(() => this._doRecover(instance, reason, token, log));
      } catch (error) {
        if (error?.code !== "E_CANCELLED") throw error;
        if (timedOut && this._canContinue(instance))
          return this._finalizeRecovery(instance, reason, false, null, true, startedAt);
        return false;
      } finally {
        clearTimeout(guard);
        instance.ac?.signal.removeEventListener("abort", abort);
        token.cancel();
        if (RecoveryDispatcher.release(media, token)) {
          instance.recovering = false;
          instance._recoveryReason = null;
          if (!APS.destroyed && !instance.userPaused && !instance.ac?.signal.aborted && instance.state === MEDIA_STATE.RECOVERING) {
            StateMachine.transition(
              instance,
              media.paused ? MEDIA_STATE.PAUSED_AUTO : MEDIA_STATE.PLAYING,
              "recovery-cancelled"
            );
          }
        }
      }
    },
    _canContinue(instance, token = null) {
      return !APS.destroyed && !token?.cancelled && !instance.ac?.signal.aborted && getConfig().recovery.enabled && !instance.userPaused && instance.state !== MEDIA_STATE.DESTROYED && instance.media.isConnected && !instance.media.error;
    },
    cancelRecovery(media) {
      RecoveryDispatcher.cancel(media);
    },
    async _doRecover(instance, reason, token, log) {
      const media = instance.media;
      const t0 = Clock.wall();
      const cfg = getConfig();
      if (!this._canContinue(instance, token)) return false;
      if (!this._prepareRecovery(instance, reason)) return false;
      const siteConfig = SitePluginRegistry.config;
      const maxRetry = siteConfig.retry ?? cfg.recovery.retry;
      StateMachine.transition(instance, MEDIA_STATE.RECOVERING, REASONS.RECOVERY_PREFIX + reason);
      const count = (this.attempts.get(media) || 0) + 1;
      this.attempts.set(media, count);
      if (count > maxRetry) {
        const escalated2 = await this._escalate(instance, reason, t0, token, log);
        if (!this._canContinue(instance, token)) return false;
        if (escalated2) return true;
        return this._finalizeRecovery(instance, reason, false, null, false, t0);
      }
      const { success, usedStrategy, rejected } = await this._executeStrategies(instance, reason, siteConfig, count, token, log);
      if (!this._canContinue(instance, token)) return false;
      if (success) return this._finalizeRecovery(instance, reason, true, usedStrategy, false, t0);
      if (rejected) return this._finalizeRecovery(instance, reason, false, null, false, t0);
      const escalated = await this._escalate(instance, reason, t0, token, log);
      if (!this._canContinue(instance, token)) return false;
      if (escalated) return true;
      return this._finalizeRecovery(instance, reason, false, usedStrategy, false, t0);
    },
    _prepareRecovery(instance, reason) {
      const media = instance.media;
      const cfg = getConfig();
      if (media.ended) {
        if (!cfg.recovery.recoverEnded) return false;
        Utils.safe(() => {
          media.currentTime = Math.max(0, media.duration - TIMING.RECOVER_ENDED_SEEK);
        }, "recover-ended-seek");
        StateMachine.transition(instance, MEDIA_STATE.IDLE, REASONS.RECOVER_ENDED);
      }
      if (!media.isConnected) {
        MediaRegistry.remove(media);
        return false;
      }
      if (!EMEGuard.canRecover(instance)) return false;
      return true;
    },
    async _executeStrategies(instance, reason, siteConfig, count, token, log) {
      const cfg = getConfig();
      let success = false, usedStrategy = null;
      if (!LearningEngine.shouldRecover(location.hostname, reason)) {
        StateMachine.transition(instance, MEDIA_STATE.PAUSED_AUTO, REASONS.BLOCKED_BY_LEARNING);
        return { success: false, usedStrategy: null, rejected: true };
      }
      const failure = FailureClassifier.classify(instance);
      if (failure) {
        const decision = StrategyRouter.route(instance, failure);
        if (!decision.execute) {
          log.debug("Router rejected:", decision.strategy, decision.reason);
          Telemetry.push({ type: "recovery-rejected", strategy: decision.strategy, reason: decision.reason });
          return { success: false, usedStrategy: null, rejected: true };
        }
      }
      const plan = RecoveryPlanner.plan(instance, reason);
      if (plan.delay > 0) await Utils.sleep(plan.delay, token);
      if (token.cancelled)
        return { success: false, usedStrategy: null, rejected: false };
      const chain = [...RecoveryStrategyRegistry.chain()];
      const attempt = async () => {
        const serialResult = await this._serialPhase(chain, instance, reason, token);
        if (serialResult) {
          usedStrategy = serialResult.strategy;
          return true;
        }
        throw new APSError("Recovery strategies exhausted", { code: "E_RECOVERY_FAILED" });
      };
      const chainAttempts = Math.max(1, Math.min(count, 3));
      try {
        success = await RetryStrategy.execute(attempt, { retry: chainAttempts }, token);
      } catch (e) {
        log.debug("chain-exhausted", e);
        success = false;
      }
      if (!success && !token.cancelled) {
        const base = siteConfig.interval ?? cfg.recovery.interval;
        const backoff = Math.min(base * Math.pow(2, count - 1), cfg.recovery.maxBackoff);
        await Utils.sleep(backoff, token);
      }
      return { success, usedStrategy, rejected: false };
    },
    async _serialPhase(candidates, instance, reason, token) {
      for (const entry of candidates) {
        if (!this._canContinue(instance, token)) break;
        if (entry.condition && !entry.condition(instance, reason)) continue;
        const r = await Utils.safeAsync(
          () => token.run(() => entry.fn(instance, reason, token)),
          "strategy:" + entry.name
        );
        if (r.ok && r.value === true && this._canContinue(instance, token)) {
          await Utils.sleep(getConfig().recovery.verifyDelay, token);
          if (this._canContinue(instance, token) && !instance.media.paused)
            return { strategy: entry.name };
        }
      }
      return null;
    },
    async _escalate(instance, reason, t0, token, log) {
      const cfg = getConfig();
      let depth = 0;
      let currentLevel = instance.recoveryLevel || RecoveryLevel.SOFT;
      while (depth < LIMITS.ESCALATION_MAX_DEPTH) {
        if (!this._canContinue(instance, token)) return false;
        if (currentLevel >= cfg.recovery.maxLevel) {
          StateMachine.transition(instance, MEDIA_STATE.FAILED, REASONS.MAX_LEVEL_REACHED);
          return false;
        }
        const nextLevel = currentLevel + 1;
        instance.escalateCount++;
        instance.metrics.escalateCount++;
        instance.recoveryLevel = nextLevel;
        EventBus.emit(APS_EVENTS.RECOVERY_ESCALATE, {
          instance,
          from: currentLevel,
          to: nextLevel
        });
        const stratName = ESCALATION_MAP[nextLevel];
        if (!stratName) {
          StateMachine.transition(instance, MEDIA_STATE.FAILED, REASONS.NO_ESCALATION_STRATEGY);
          return false;
        }
        const def = STRATEGY_DEFINITIONS[stratName];
        if (!def) {
          StateMachine.transition(instance, MEDIA_STATE.FAILED, REASONS.MISSING_ESCALATION_DEF);
          return false;
        }
        if (def.opts?.condition && !def.opts.condition(instance, reason)) {
          StateMachine.transition(
            instance,
            MEDIA_STATE.FAILED,
            REASONS.ESCALATION_COND_BLOCKED + stratName
          );
          return false;
        }
        try {
          const r = await Utils.safeAsync(
            () => token.run(() => def.fn(instance, reason, token)),
            "escalate:" + stratName
          );
          if (r.ok && r.value === true) {
            if (cfg.recovery.verifyDelay > 0) await Utils.sleep(cfg.recovery.verifyDelay, token);
            if (this._canContinue(instance, token) && !instance.media.paused) {
              StateMachine.transition(
                instance,
                MEDIA_STATE.VERIFIED,
                REASONS.ESCALATED_PREFIX + nextLevel
              );
              instance.recoveryLevel = 0;
              instance.escalateCount = 0;
              this._finalizeRecovery(instance, reason, true, stratName, false, t0);
              return true;
            }
          } else {
            log.warn("escalate failed at L" + nextLevel + ":" + stratName);
          }
        } catch (e) {
          log.warn("escalate-error:" + stratName, e);
        }
        currentLevel = nextLevel;
        depth++;
      }
      if (!this._canContinue(instance, token)) return false;
      StateMachine.transition(instance, MEDIA_STATE.FAILED, REASONS.ALL_LEVELS_EXHAUSTED);
      return false;
    },
    _finalizeRecovery(instance, reason, success, usedStrategy, timedOut, t0) {
      const elapsed = Clock.wall() - t0;
      Telemetry.recordRecoveryTime(elapsed);
      if (timedOut) {
        StateMachine.transition(instance, MEDIA_STATE.PAUSED_AUTO, REASONS.RECOVERY_TIMEOUT);
        LearningEngine.record(location.hostname, reason, false);
        Telemetry.push({ type: "recovery-fail", reason, ms: elapsed, timeout: true });
        EventBus.emit(APS_EVENTS.RECOVERY_FAILED, instance);
        return false;
      }
      if (success) {
        if (instance.state !== MEDIA_STATE.VERIFIED) {
          StateMachine.transition(instance, MEDIA_STATE.PLAYING, REASONS.RECOVERY_SUCCESS);
        }
        this.attempts.delete(instance.media);
        instance.recoveryLevel = 0;
        instance.escalateCount = 0;
        RecoveryThrottle.recordSuccess(instance.media);
        LearningEngine.record(location.hostname, reason, true);
        if (usedStrategy)
          LearningEngine.recordStrategy(location.hostname, usedStrategy, true);
        PluginLifecycle.notifyResume(instance);
        IntentEngine.adjust(instance, true);
        Telemetry.push({ type: "recovery-ok", reason, strategy: usedStrategy, ms: elapsed });
        EventBus.emit(APS_EVENTS.RECOVERY_SUCCESS, instance);
      } else {
        if (instance.state !== MEDIA_STATE.FAILED) {
          StateMachine.transition(instance, MEDIA_STATE.PAUSED_AUTO, REASONS.RECOVERY_FAILED);
        }
        LearningEngine.record(location.hostname, reason, false);
        if (usedStrategy) {
          LearningEngine.recordStrategy(location.hostname, usedStrategy, false);
        } else {
          for (const s of RecoveryStrategyRegistry.chain())
            LearningEngine.recordStrategy(location.hostname, s.name, false);
        }
        IntentEngine.adjust(instance, false);
        Telemetry.push({ type: "recovery-fail", reason, strategy: usedStrategy, ms: elapsed });
        EventBus.emit(APS_EVENTS.RECOVERY_FAILED, instance);
      }
      return success;
    }
  };

  // src/console.js
  function mountDebugAPI(configureRuntime2, rebuildStrategies) {
    function resolveMedia(media) {
      if (typeof media !== "string") return media;
      return MediaStore.list().find((instance) => instance.media.currentSrc === media)?.media;
    }
    const debugQueries = {
      lifecycle() {
        return APS.lifecycle;
      },
      modules() {
        return ModuleRegistry.status;
      },
      services() {
        return ServiceContainer.names;
      },
      media() {
        return MediaStore.list().map((i) => ({
          src: i.media.currentSrc,
          state: i.state,
          score: i.score,
          time: i.media.currentTime,
          duration: i.media.duration,
          history: i.historyRing ? i.historyRing.toArray() : [],
          metrics: i.metrics,
          recoveryLevel: i.recoveryLevel,
          escalateCount: i.escalateCount,
          stream: StreamEngine.get(i.media)
        }));
      },
      active() {
        const a = MediaStore.getActive();
        return a ? { src: a.media.currentSrc, state: a.state, score: a.score, metrics: a.metrics } : null;
      },
      adapter() {
        const a = MediaStore.getActive();
        return a ? SitePluginRegistry.detectAdapter(a).name : null;
      },
      strategy() {
        return SitePluginRegistry.activeName;
      },
      stats() {
        return RuntimeMonitor.report();
      },
      learning() {
        return LearningEngine.data;
      },
      pauseLog() {
        return PauseAnalyzer.log;
      },
      pauseStats() {
        return PauseAnalyzer.stats();
      },
      bridge() {
        return {
          injected: PageBridge.injected,
          degraded: PageBridge.degraded,
          protocol: LIMITS.BRIDGE_PROTOCOL_VERSION
        };
      },
      visible() {
        return RuntimeState.visible;
      },
      online() {
        return RuntimeState.online;
      },
      wakeLock() {
        return !!WakeLockManager.lock;
      },
      telemetry() {
        return Telemetry.dump();
      },
      telemetryExport(format) {
        return Telemetry.export(format);
      },
      perfMetrics() {
        return Telemetry.metrics();
      },
      adaptiveWeights() {
        return IntentEngine.weights;
      },
      dispatchQueue() {
        return RecoveryDispatcher.size;
      },
      dispatchPending() {
        return RecoveryDispatcher.pending;
      },
      hlsInfo() {
        return MediaStore.list().filter((i) => HLSShield.isMSE(i.media)).map((i) => ({
          src: i.media.currentSrc,
          bufferAhead: HLSShield.buffer(i.media).toFixed(2) + "s",
          noProgress: i._hlsNoProgress
        }));
      },
      strategyChain() {
        return RecoveryStrategyRegistry.chain().map((s) => ({
          name: s.name,
          priority: s.priority,
          effectivePriority: s.effectivePriority
        }));
      },
      clockDrift() {
        return { drift: Clock.drift(), offset: Clock._offset };
      },
      cacheSize() {
        return CacheManager.size;
      },
      circuitState() {
        return CircuitBreaker._state;
      },
      /* ── Extended diagnostics ────────────────────────────── */
      bootLayers() {
        const { layers, cyclic } = ModuleRegistry.topoLayers();
        return { layers, cyclic };
      },
      lastPauseSource() {
        return UserIntent.lastPauseSource;
      },
      dirtyCount() {
        return IntentEngine.dirtyCount;
      },
      priorityBoostedTasks() {
        const result = [];
        for (const [, t] of Scheduler.tasks) {
          if (t.critical) result.push({ id: t.id, priority: t.priority, nextRun: t.nextRun });
        }
        return result;
      },
      idleTasks() {
        const result = [];
        for (const [, t] of Scheduler.tasks) {
          if (t.foregroundSkip) result.push({ id: t.id, interval: t.interval });
        }
        return result;
      },
      containerScoreDetail(media) {
        const m = resolveMedia(media);
        if (!m) return null;
        const cached = IntentEngine._containerCache.get(m);
        const styleResult = IntentEngine._styleResults.get(m);
        return {
          cached: cached ? { score: cached.score, pending: cached.pending, ts: cached._ts } : null,
          styleResult: styleResult || null,
          hasPlayerClass: styleResult?.hasPlayerClass ?? false,
          bestZ: styleResult?.bestZ ?? 0,
          depth: styleResult?.depth ?? 0
        };
      },
      playerContainer(media) {
        const m = resolveMedia(media);
        if (!m) return null;
        const container = PlayerDOMUtils.getContainer(m);
        if (!container) return null;
        return {
          tagName: container.tagName,
          id: container.id || null,
          className: container.className || null,
          zIndex: getComputedStyle(container).zIndex
        };
      },
      hasCustomControls(media) {
        const m = resolveMedia(media);
        if (!m) return false;
        return PlayerDOMUtils.hasCustomControls(m);
      },
      bufferPrediction(media) {
        const m = resolveMedia(media);
        if (!m) return null;
        const ins = MediaStore.get(m);
        if (!ins) return null;
        const buffer = StreamEngine.bufferAhead(m);
        const velocity = BufferPredictor.velocity(ins);
        const willStall = BufferPredictor.predict(ins, buffer);
        return { buffer: buffer.toFixed(2) + "s", velocity: velocity.toFixed(3) + " B/s", willStall };
      },
      configDirtyPaths() {
        return ConfigStore.dirtyPaths;
      },
      recoveryThrottle(media) {
        const m = resolveMedia(media);
        if (!m) return null;
        return RecoveryThrottle.getState(m);
      },
      activeStateTimers() {
        return StateMachine._activeTimerIds.size;
      },
      /* ── Recovery diagnostics ───────────────────────────────────── */
      recoveryBudget() {
        return {
          windowStart: RecoveryBudget._windowStart,
          totalAttempts: RecoveryBudget._totalAttempts,
          maxPerWindow: CONST.RECOVERY_BUDGET_MAX,
          windowMs: CONST.RECOVERY_BUDGET_WINDOW_MS,
          remaining: Math.max(0, CONST.RECOVERY_BUDGET_MAX - RecoveryBudget._totalAttempts)
        };
      },
      moduleHealth() {
        return ModuleRegistry.verifyAll();
      },
      taskStats() {
        return Telemetry.perfMetrics.taskStats;
      },
      assertEnabled() {
        return Assert._enabled;
      }
    };
    const debugControls = {
      recover() {
        recoverAll();
        RecoveryDispatcher.flush();
      },
      scan() {
        MediaScanner.scan();
      },
      forceScan() {
        MediaScanner.scan(document, true);
        return "Forced full rescan";
      },
      reweightStrategies() {
        RecoveryStrategyRegistry.reweight();
        return "Strategy chain reweighted";
      },
      resetAdaptiveWeights() {
        IntentEngine.resetWeights();
        LearningEngine.setWeights(location.hostname, null);
        return "Adaptive weights reset";
      },
      clearUserPause() {
        for (const i of MediaStore.list()) {
          i.userPaused = false;
          if (i.state === MEDIA_STATE.PAUSED_USER)
            StateMachine.transition(i, MEDIA_STATE.IDLE, REASONS.CLEAR_USER_PAUSE);
        }
      },
      clearTelemetry() {
        Telemetry.clear();
      },
      rebuildStrategyChain() {
        rebuildStrategies();
        return "Strategy chain rebuilt";
      },
      resyncClock() {
        Clock.resync();
        return "Clock resynced, drift: " + Clock.drift().toFixed(1) + "ms";
      },
      cancelRecovery(src) {
        let count = 0;
        for (const ins of MediaStore.list()) {
          if (!src || ins.media.currentSrc === src) {
            RecoveryEngine.cancelRecovery(ins.media);
            count++;
          }
        }
        return count + " recoveries cancelled";
      },
      pruneCache() {
        RuntimeState.pruneCaches();
        return "Cache pruned, size: " + RuntimeState.cacheSize;
      },
      resetConfigPath(path) {
        ConfigStore.resetPath(path);
        return 'Config path "' + path + '" reset to default';
      },
      resetCircuitBreaker() {
        CircuitBreaker.reset();
        return "Circuit breaker reset";
      },
      destroy() {
        Lifecycle.destroy();
      },
      /* ── Extended diagnostics ────────────────────────────── */
      resetShadowCache() {
        ShadowObserver.reset();
        return "Shadow DOM cache reset";
      },
      flushDirty() {
        const changed = IntentEngine.evaluateDirty(getConfig());
        return "Dirty eval: " + (changed ? "score changed" : "no change") + ", dirty=" + IntentEngine.dirtyCount;
      },
      /* ── Recovery diagnostics ───────────────────────────────────── */
      resetRecoveryBudget() {
        RecoveryBudget.reset();
        return "Recovery budget reset";
      },
      pauseTask(id) {
        Scheduler.pauseTask(id);
        return 'Task "' + id + '" paused';
      },
      resumeTask(id) {
        Scheduler.resumeTask(id);
        return 'Task "' + id + '" resumed';
      },
      enableAssert() {
        Assert.enable();
        return "Assertions enabled";
      },
      disableAssert() {
        Assert.disable();
        return "Assertions disabled";
      }
    };
    const api = {
      version: APS.version,
      get config() {
        return getConfig();
      },
      configure(patch, opts) {
        return configureRuntime2(patch, opts);
      },
      debug: debugQueries,
      control: debugControls,
      rules: PluginHotReload,
      strategies: {
        list() {
          return RecoveryStrategyRegistry.chain().map((s) => s.name);
        },
        register: RecoveryStrategyRegistry.register.bind(RecoveryStrategyRegistry),
        unregister: RecoveryStrategyRegistry.unregister.bind(RecoveryStrategyRegistry)
      }
    };
    Lifecycle.restoreConsole = patchProperty(window, "__APS23", {
      value: api,
      writable: true,
      enumerable: false
    });
    if (getConfig().antiDetect.stealth === "paranoid") {
      PageScope.defer("console", () => Lifecycle.restoreConsole(), getConfig().timing.paranoidDelete);
    }
  }

  // src/watchdog.js
  var Watchdog = {
    data: /* @__PURE__ */ new WeakMap(),
    track(ins) {
      this.data.set(ins.media, { time: ins.media.currentTime, stamp: Clock.wall() });
    },
    check(ins, cfg) {
      const resolvedCfg = cfg || getConfig();
      if (!resolvedCfg.watchdog.enabled) return;
      if (ins.state === MEDIA_STATE.DESTROYED || ins.recovering) return;
      const m = ins.media;
      if (!m.isConnected) {
        MediaRegistry.remove(m);
        return;
      }
      if (m.paused || m.ended) return;
      const { buffer } = StreamEngine.analyze(ins);
      if (BufferPredictor.predict(ins, buffer)) {
        EventBus.emit(APS_EVENTS.BUFFER_WARNING, ins);
      }
      const d = this.data.get(m);
      if (!d) {
        this.track(ins);
        return;
      }
      const moved = Math.abs(m.currentTime - d.time) > resolvedCfg.watchdog.epsilon;
      if (moved) {
        this.track(ins);
        return;
      }
      if (m.readyState >= THRESHOLDS.READY_STATE_HAVE_FUTURE && buffer > THRESHOLDS.WATCHDOG_BUFFER_SAFE) {
        this.track(ins);
        return;
      }
      if (Clock.wall() - d.stamp > resolvedCfg.watchdog.timeout) {
        StateMachine.transition(ins, MEDIA_STATE.STALLED, REASONS.WATCHDOG);
        enqueueRecovery(ins, RecoveryReason.STALL);
        this.track(ins);
      }
    },
    sweepAll() {
      const cfg = getConfig();
      const active = MediaStore.getActive();
      if (active && !active.media.paused && !active.userPaused) {
        this.check(active, cfg);
      }
      for (const ins of MediaStore.list()) {
        if (ins === active) continue;
        if (ins.state === MEDIA_STATE.DESTROYED) continue;
        if (ins.media.paused || ins.media.ended) continue;
        if (ins.userPaused) continue;
        this.check(ins, cfg);
      }
    }
  };

  // src/startup.js
  function configureRuntime(patch, { persist = false } = {}) {
    if (APS.destroyed) return { ok: false, errors: ["Runtime stopped"] };
    const result = ConfigValidator.validate(patch);
    if (!result.ok) {
      Logger.error("Config validation failing:", result.errors);
      return { ok: false, errors: result.errors };
    }
    const reloadLearning = patch.learning && ("storage" in patch.learning || "enabled" in patch.learning);
    if (reloadLearning) LearningEngine.flush();
    ConfigStore.patch(result.value);
    if (reloadLearning) {
      LearningEngine.load();
      IntentEngine.resetWeights();
      CompositionRoot._loadLearnedWeights();
    }
    if (!getConfig().recovery.enabled) RecoveryDispatcher.cancelAll();
    if (patch.debug !== void 0) {
      if (patch.debug) Assert.enable();
      else Assert.disable();
    }
    Telemetry.resize();
    Scheduler.rescheduleAll();
    ScoringPipeline.scheduleFullEval(0);
    EventBus.emit(APS_EVENTS.CONFIG_CHANGED, result.value);
    Logger.log("config patched", result.value);
    if (persist) {
      const saved = Utils.safe(() => {
        localStorage.setItem(CONFIG_PERSIST_KEY, JSON.stringify({
          _schemaVersion: ConfigStore._schemaVersion,
          overrides: ConfigStore._overrides
        }));
      }, "config-persist");
      if (!saved.ok) return { ok: false, errors: ["Applied in memory, storage unavailable"] };
    }
    return { ok: true };
  }
  var CompositionRoot = {
    async init() {
      if (APS.started || APS.destroyed) return;
      APS.started = true;
      RuntimeState.started = true;
      APS.lifecycle = APS_LIFECYCLE.BOOTING;
      Logger.info("APS23 starting");
      if (!Native.init()) {
        Lifecycle.destroy();
        return;
      }
      RecoveryDispatcher._executor = (ins, reason) => RecoveryEngine.recover(ins, reason);
      this._restoreSavedConfig();
      LearningEngine.load();
      observeUserIntent(document, PageScope.signal);
      const syncVisibility = () => {
        Utils.invalidateVisibility();
        RuntimeState.visible = Utils.visible();
        if (RuntimeState.visible) Clock.resync();
        Scheduler.onVisibilityChange(RuntimeState.visible);
        if (!RuntimeState.visible) WakeLockManager.release();
      };
      PageScope.listen(document, "visibilitychange", syncVisibility);
      syncVisibility();
      this._registerServices();
      this._registerModules();
      await this._bootModules();
    },
    _restoreSavedConfig() {
      Utils.safe(() => {
        const raw = localStorage.getItem(CONFIG_PERSIST_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          const overrides = parsed?.overrides ?? parsed;
          const result = ConfigValidator.validate(overrides);
          if (result.ok) {
            ConfigStore.patch(result.value);
            Logger.log("Saved config restored");
          } else {
            Logger.warn("Saved config invalid, discarding:", result.errors);
            localStorage.removeItem(CONFIG_PERSIST_KEY);
          }
        }
      }, "config-restore");
    },
    _registerServices() {
      const services = {
        mediaStore: MediaStore,
        eventBus: EventBus,
        scheduler: Scheduler,
        stateMachine: StateMachine,
        intentEngine: IntentEngine,
        recoveryDispatcher: RecoveryDispatcher,
        recoveryEngine: RecoveryEngine,
        learningEngine: LearningEngine,
        telemetry: Telemetry,
        runtimeMonitor: RuntimeMonitor,
        mediaRegistry: MediaRegistry,
        streamEngine: StreamEngine,
        pluginRegistry: SitePluginRegistry,
        strategyRegistry: RecoveryStrategyRegistry,
        emeGuard: EMEGuard,
        pauseAnalyzer: PauseAnalyzer,
        configStore: ConfigStore,
        scoringPipeline: ScoringPipeline,
        cacheManager: CacheManager,
        watchdog: Watchdog,
        hlsShield: HLSShield,
        bufferPredictor: BufferPredictor
      };
      for (const [name, service] of Object.entries(services)) ServiceContainer.register(name, service);
    },
    _registerModules() {
      ModuleRegistry.register("state-machine", { init: () => this._registerStateMachineExtensions() }, []);
      ModuleRegistry.register("bridge", { init: () => PageBridge.install() }, []);
      ModuleRegistry.register("plugins", { init: () => this._initPlugins() }, []);
      ModuleRegistry.register("learned-weights", { init: () => this._loadLearnedWeights() }, ["plugins"]);
      ModuleRegistry.register("shields", { init: () => this._startShields() }, ["bridge"]);
      ModuleRegistry.register("strategies", { init: () => this._registerStrategies() }, ["plugins"]);
      ModuleRegistry.register("store-wiring", { init: () => this._wireStore() }, ["state-machine", "bridge", "plugins"]);
      ModuleRegistry.register("media-events", { init: () => this._wireMediaEvents() }, ["state-machine", "store-wiring"]);
      ModuleRegistry.register("scanners", { init: () => MediaScanner.scan() }, ["media-events", "shields"]);
      ModuleRegistry.register("scheduler-tasks", { init: () => this._registerSchedulerTasks() }, ["strategies", "scanners", "shields"]);
      ModuleRegistry.register("global-events", { init: () => this._bindGlobalEvents() }, ["scheduler-tasks"]);
    },
    async _bootModules() {
      const allOk = await ModuleRegistry.startInLayers();
      if (APS.destroyed) return;
      if (allOk && APS.lifecycle === APS_LIFECYCLE.BOOTING) {
        APS.lifecycle = APS_LIFECYCLE.READY;
      }
      this._finalize();
    },
    _registerStateMachineExtensions() {
      StateMachine.registerGuard(
        MEDIA_STATE.PLAYING,
        MEDIA_STATE.RECOVERING,
        (ins) => !ins.userPaused
      );
      StateMachine.registerGuard(
        MEDIA_STATE.PAUSED_AUTO,
        MEDIA_STATE.RECOVERING,
        (ins) => !ins.userPaused
      );
      StateMachine.registerHook(MEDIA_STATE.PLAYING, (ins) => {
        SitePluginRegistry.detectAdapter(ins);
        WakeLockManager.request();
        HLSShield.resetProgress(ins);
        HLSShield.attach(ins);
        if (ActiveMedia.isActive(ins.media)) MediaSessionAdapter.syncPosition(ins);
      });
      StateMachine.registerHook(MEDIA_STATE.VERIFIED, (ins) => {
        if (ActiveMedia.isActive(ins.media)) MediaSessionAdapter.syncPosition(ins);
      });
    },
    _initPlugins() {
      Utils.safe(() => SitePluginRegistry.detect(), "init-strategy");
    },
    _loadLearnedWeights() {
      if (!getConfig().intent.adaptiveWeight) return;
      const saved = LearningEngine.getWeights(location.hostname);
      if (saved) {
        IntentEngine.setAdaptiveWeights(saved);
        Logger.log("Adaptive weights loaded");
      }
    },
    _startShields() {
      Utils.safe(() => VisibilityShield.init(), "shield-visibility");
      Utils.safe(() => BackgroundShield.start(), "shield-background");
      Utils.safe(() => DOMObserver.start(), "shield-dom-observer");
      Utils.safe(() => FrameBridge.init(), "shield-frame-bridge");
      Utils.safe(() => RuntimeMonitor.init(), "shield-runtime-monitor");
      Utils.safe(() => IntentEngine.initObserver(), "shield-intent-observer");
      Utils.safe(setupErrorIsolate, "shield-error-isolate");
      Utils.safe(() => MSEMonitor.install(), "shield-mse");
      Utils.safe(() => ResourceController.init(), "shield-resource-ctrl");
      Utils.safe(() => PerformanceMonitor.start(), "shield-perf");
      Utils.safe(() => HealthMonitor.start(), "shield-health");
      Utils.safe(() => WakeLockManager.initVisibilityListener(), "shield-wakelock");
      if (getConfig().debug) Assert.enable();
    },
    _wireStore() {
      this._wireInstanceEvents();
      this._wirePageEvents();
    },
    _wireInstanceEvents() {
      MediaStore.subscribe(APS_EVENTS.INSTANCE_ADDED, ({ instance }) => {
        Utils.safe(() => SitePluginRegistry.detectAdapter(instance), "wire-adapter");
        Utils.safe(() => IntentEngine.observeMedia(instance.media), "wire-observe");
        Utils.safe(() => PlaybackRateGuard.bind(instance), "wire-rate");
        Utils.safe(() => HLSShield.attach(instance), "wire-hls");
        Utils.safe(() => EMEGuard.bind(instance), "wire-eme");
        Utils.safe(() => StreamEngine.register(instance), "wire-stream");
        Utils.safe(() => {
          if (!MediaStore.getActive()) MediaSessionAdapter.update(instance);
        }, "wire-session");
        ScoringPipeline.scheduleFullEval(getConfig().timing.evaluateDelayAdd);
      }, { scope: "internal", priority: 10 });
      MediaStore.subscribe(APS_EVENTS.INSTANCE_REMOVED, ({ instance }) => {
        PageBridge.unveto(instance.media);
        SitePluginRegistry.forget(instance.media);
        if (APS.destroyed) return;
        if (MediaSessionAdapter._current === instance) MediaSessionAdapter.update(MediaStore.getActive());
        Utils.safe(() => IntentEngine.unobserveMedia(instance), "wire-unobserve");
        Utils.safe(() => WakeLockManager.monitor(), "wire-wake");
        ScoringPipeline.scheduleFullEval(getConfig().timing.evaluateDelayRemove);
      }, { scope: "internal", priority: 10 });
      MediaStore.subscribe(APS_EVENTS.ACTIVE_CHANGED, ({ old, current }) => {
        if (APS.destroyed) return;
        Utils.safe(() => {
          const oldIns = old != null ? MediaStore.getById(old) : null;
          const curIns = current != null ? MediaStore.getById(current) : null;
          if (oldIns?.media) PageBridge.unveto(oldIns.media);
          if (curIns?.media) PageBridge.veto(curIns.media);
          MediaSessionAdapter.update(curIns);
        }, "wire-active");
      }, { scope: "internal", priority: 10 });
    },
    _wirePageEvents() {
      MediaStore.subscribe(APS_EVENTS.PAGE_VISIBLE, () => {
        for (const ins of MediaStore.list()) {
          if (ins.state === MEDIA_STATE.PAUSED_AUTO && ins.media.paused && !RecoveryDispatcher.isInflight(ins.media)) {
            enqueueRecovery(ins, RecoveryReason.BACKGROUND);
          }
        }
        RecoveryDispatcher.flush();
        WakeLockManager.monitor();
      }, { scope: "internal", priority: 5 });
    },
    _wireMediaEvents() {
      EventBus.on(MEDIA_EVENTS.PLAY_STARTED, ({ media, instance }) => {
        StateMachine.transition(instance, MEDIA_STATE.PLAYING, REASONS.NATIVE_PLAY);
        IntentEngine.recordPlay(instance);
        ScoringPipeline.scheduleFullEval(0);
      });
      EventBus.on(MEDIA_EVENTS.PLAYING, ({ instance }) => {
        StateMachine.transition(instance, MEDIA_STATE.PLAYING, REASONS.PLAYING);
        IntentEngine.markDirty(instance);
      });
      EventBus.on(MEDIA_EVENTS.PAUSED, ({ media, instance }) => {
        const recentUser = UserIntent.lastMedia === media && UserIntent.recent();
        if (instance.userPaused || recentUser) {
          instance.userPaused = true;
          UserIntent.recordPause(media);
          StateMachine.transition(instance, MEDIA_STATE.PAUSED_USER, REASONS.USER);
        } else if (UserIntent.isIntentionalPause(media)) {
          instance.userPaused = true;
          StateMachine.transition(instance, MEDIA_STATE.PAUSED_USER, REASONS.MULTI_PAUSE_GUARD);
        } else {
          StateMachine.transition(instance, MEDIA_STATE.PAUSED_AUTO, REASONS.AUTO);
        }
        IntentEngine.markDirty(instance);
        if (instance.state === MEDIA_STATE.PAUSED_AUTO) {
          RecoveryDispatcher.schedulePause(instance);
        }
      });
      EventBus.on(MEDIA_EVENTS.BUFFERING, ({ instance }) => {
        StateMachine.transition(instance, MEDIA_STATE.BUFFERING, REASONS.BUFFERING);
        IntentEngine.markDirty(instance);
      });
      EventBus.on(MEDIA_EVENTS.STALLED, ({ instance }) => {
        StateMachine.transition(instance, MEDIA_STATE.STALLED, REASONS.STALLED);
        IntentEngine.markDirty(instance);
      });
      EventBus.on(MEDIA_EVENTS.ENDED, ({ instance }) => {
        StateMachine.transition(instance, MEDIA_STATE.ENDED, REASONS.ENDED);
        IntentEngine.markDirty(instance);
      });
      EventBus.on(MEDIA_EVENTS.PROGRESS, ({ instance }) => {
        IntentEngine.markDirty(instance);
      });
      EventBus.on(MEDIA_EVENTS.VOLUME_CHANGED, ({ instance }) => {
        IntentEngine.markDirty(instance);
        ScoringPipeline.evaluateIncremental();
      });
      EventBus.on(MEDIA_EVENTS.ERROR_OCCURRED, ({ media, instance }) => {
        if (media.error && !instance.userPaused) {
          StateMachine.transition(instance, MEDIA_STATE.ERROR, REASONS.MEDIA_ERROR);
          IntentEngine.markDirty(instance);
          enqueueRecovery(instance, RecoveryReason.ERROR);
        }
      });
      EventBus.on(MEDIA_EVENTS.INTERACTION, ({ instance }) => {
        IntentEngine.markDirty(instance);
      });
    },
    _registerStrategies() {
      RecoveryStrategyRegistry.clearAll();
      const cfg = getConfig();
      const chain = cfg.recovery.strategyChain;
      const known = Object.keys(STRATEGY_DEFINITIONS);
      for (const name of chain) {
        const def = Object.hasOwn(STRATEGY_DEFINITIONS, name) ? STRATEGY_DEFINITIONS[name] : null;
        if (!def) {
          Logger.warn("Unknown strategy in chain, skipping:", name);
          continue;
        }
        RecoveryStrategyRegistry.register(name, def.fn, def.opts);
      }
      for (const name of known) {
        if (!chain.includes(name)) {
          const def = STRATEGY_DEFINITIONS[name];
          RecoveryStrategyRegistry.register(name, def.fn, {
            ...def.opts,
            priority: Math.max(1, (def.opts.priority || 0) - THRESHOLDS.STRATEGY_FALLBACK_PRIORITY_PENALTY)
          });
          Logger.log("Fallback strategy appended:", name);
        }
      }
      Logger.log("Strategy chain registered:", RecoveryStrategyRegistry.chain().map((s) => s.name));
    },
    _registerSchedulerTasks() {
      this._registerCoreTasks();
      this._registerOptionalTasks();
    },
    _registerCoreTasks() {
      Scheduler.register(
        "recovery-flush",
        () => RecoveryDispatcher.flush(),
        () => getConfig().scheduler.foreground,
        20
      );
      Scheduler.register(
        "scan",
        () => {
          MediaScanner.scan();
        },
        () => MediaStore.size > 0 ? getConfig().scanner.interval : getConfig().scanner.idleInterval,
        1,
        { backgroundSkip: true }
      );
      Scheduler.register("watchdog", () => {
        Watchdog.sweepAll();
      }, () => getConfig().watchdog.interval, 10);
      Scheduler.register("score-incremental", () => {
        ScoringPipeline.evaluateIncremental();
      }, CONST.SCORE_INCREMENTAL_INTERVAL, 6, { backgroundSkip: true });
      Scheduler.register("score-full", () => {
        if (MediaStore.size) ScoringPipeline.evaluateFull();
      }, CONST.SCORE_FULL_INTERVAL, 3, { backgroundSkip: true });
      Scheduler.register("recovery-sweep", () => {
        MediaStore.forEach((ins) => {
          if (ins.state === MEDIA_STATE.PAUSED_AUTO && !RecoveryDispatcher.isInflight(ins.media)) {
            enqueueRecovery(ins, RecoveryReason.AUTO_PAUSE);
          }
        });
      }, () => SitePluginRegistry.config.interval || getConfig().recovery.interval, 8);
      Scheduler.register(
        "strategy-reweight",
        () => RecoveryStrategyRegistry.reweight(),
        CONST.STRATEGY_REWEIGHT_INTERVAL,
        1,
        { backgroundSkip: true }
      );
      Scheduler.register(
        "cleanup",
        () => DOMObserver.prune(),
        () => getConfig().scanner.gcInterval,
        2
      );
      Scheduler.register("wake-monitor", () => WakeLockManager.monitor(), CONST.WAKE_MONITOR_INTERVAL, 3);
      Scheduler.register("stream-monitor", () => {
        MediaStore.forEach((ins) => {
          if (ins.state === MEDIA_STATE.DESTROYED) return;
          StreamEngine.analyze(ins);
        });
      }, CONST.STREAM_MONITOR_INTERVAL, 5, { backgroundSkip: true });
      Scheduler.register("bg-buffer-sample", () => {
        MediaStore.forEach((ins) => {
          if (ins.state === MEDIA_STATE.DESTROYED) return;
          BufferPredictor.sample(ins);
        });
      }, CONST.BG_BUFFER_SAMPLE_INTERVAL, 2, { foregroundSkip: true });
      Scheduler.register("cache-prune", () => {
        RuntimeState.pruneCaches();
      }, LIMITS.CACHE_PRUNE_INTERVAL, 0, { backgroundSkip: false });
      Scheduler.register("memory-guard", () => {
        if (!performance.memory) return;
        const { usedJSHeapSize, jsHeapSizeLimit } = performance.memory;
        if (jsHeapSizeLimit <= 0) return;
        const ratio = usedJSHeapSize / jsHeapSizeLimit;
        if (ratio > THRESHOLDS.MEMORY_PRESSURE_RATIO) {
          Logger.warn("Memory pressure: graduated cleanup");
          CacheManager.pruneExpired();
          if (performance.memory.usedJSHeapSize / jsHeapSizeLimit > THRESHOLDS.MEMORY_PRESSURE_RATIO) {
            CacheManager.invalidateAll();
          }
        }
      }, CONST.MEMORY_GUARD_INTERVAL, 0, { backgroundSkip: false });
    },
    _registerOptionalTasks() {
      const cfg = getConfig();
      if (cfg.utility.unlockScroll) {
        Scheduler.register(
          "scroll-unlock",
          () => OverlayCleaner.unlockScroll(),
          CONST.UTILITY_CLEAN_INTERVAL,
          1,
          { backgroundSkip: true }
        );
      }
      if (cfg.utility.hideOverlay) {
        Scheduler.register(
          "overlay-clean",
          () => OverlayCleaner.clean(),
          CONST.UTILITY_CLEAN_INTERVAL,
          1,
          { backgroundSkip: true }
        );
      }
    },
    _bindGlobalEvents() {
      const scheduleRecovery = () => PageScope.defer("resume", () => {
        recoverAll();
        RecoveryDispatcher.flush();
      }, TIMING.GLOBAL_RECOVER_DELAY);
      PageScope.listen(window, "pageshow", scheduleRecovery);
      PageScope.listen(window, "focus", scheduleRecovery);
      PageScope.listen(window, "online", () => {
        RuntimeState.online = true;
        EventBus.emit(APS_EVENTS.ONLINE_CHANGED, {});
        scheduleRecovery();
      });
      PageScope.listen(window, "offline", () => {
        RuntimeState.online = false;
        EventBus.emit(APS_EVENTS.OFFLINE_CHANGED, {});
        Logger.log("Network offline – recovery paused until reconnect");
      });
      PageScope.listen(document, "resume", scheduleRecovery);
      EventBus.on(APS_EVENTS.BUFFER_WARNING, (ins) => {
        if (!ins.recovering && !ins.media.paused && !ins.userPaused) {
          enqueueRecovery(ins, RecoveryReason.BUFFER_LOW);
        }
      });
    },
    _finalize() {
      Telemetry.resize();
      Utils.safe(() => mountDebugAPI(configureRuntime, () => this._registerStrategies()), "console");
      Telemetry.push({ type: "boot", version: APS.version });
      Logger.info(
        "APS23 ready ·",
        SitePluginRegistry.activeName,
        "· lifecycle:",
        APS.lifecycle
      );
    }
  };
  function boot() {
    try {
      if (window !== window.top) return;
    } catch (_) {
      return;
    }
    PageScope.listen(window, "pagehide", (event) => {
      if (!event.persisted) Lifecycle.destroy();
    });
    if (document.documentElement) {
      CompositionRoot.init();
      return;
    }
    let pollTimer = null;
    let mo = null;
    const cleanup = () => {
      document.removeEventListener("DOMContentLoaded", onReady);
      if (mo) {
        mo.disconnect();
        mo = null;
      }
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    };
    const onReady = () => {
      cleanup();
      if (!APS.started) CompositionRoot.init();
    };
    PageScope.signal.addEventListener("abort", cleanup, { once: true });
    document.addEventListener("DOMContentLoaded", onReady);
    if (typeof MutationObserver !== "undefined") {
      mo = new MutationObserver((_, obs) => {
        if (document.documentElement) {
          cleanup();
          if (!APS.started) CompositionRoot.init();
        }
      });
      mo.observe(document, { childList: true });
    }
    let delay = CONST.BOOT_INITIAL_DELAY;
    const start = Date.now();
    const poll = () => {
      if (APS.started) return;
      if (Date.now() - start > CONST.BOOT_TIMEOUT_MS) {
        cleanup();
        Logger.error("Boot timeout: documentElement never appeared");
        return;
      }
      if (document.documentElement) {
        cleanup();
        CompositionRoot.init();
        return;
      }
      delay = Math.min(delay * CONST.BOOT_DELAY_MULTIPLIER, CONST.BOOT_MAX_POLL_DELAY);
      pollTimer = setTimeout(poll, delay);
    };
    pollTimer = setTimeout(poll, delay);
  }

  // src/main.js
  boot();
})();
