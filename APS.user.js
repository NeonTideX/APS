// ==UserScript==
// @name         AntiPause Suite V1
// @namespace    aps-v23
// @version      1.2.0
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

// Generated with npm run build. Edit the source modules.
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
    version: "1.2.0",
    started: false,
    destroyed: false,
    bootTime: Date.now(),
    lifecycle: APS_LIFECYCLE.CREATED
  };
  var APS_EVENTS = Object.freeze({
    RECOVERY_ESCALATE: "recovery:escalate",
    RECOVERY_SUCCESS: "recovery-success",
    RECOVERY_FAILED: "recovery-failed",
    CONFIG_CHANGED: "config:changed",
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
    RECOVER_ENDED: "recover-ended",
    RECOVERY_SUCCESS: "recovery-success",
    RECOVERY_FAILED: "recovery-failed",
    RECOVERY_TIMEOUT: "recovery-timeout",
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
    RULE_FETCH_TIMEOUT_MS: 1e4,
    PERF_MONITOR_INTERVAL: 2e3,
    PERF_SAMPLE_SIZE: 20,
    SCORE_FULL_INTERVAL: 3e4,
    SCORE_INCREMENTAL_INTERVAL: 2e3,
    WAKE_MONITOR_INTERVAL: 15e3,
    STRATEGY_REWEIGHT_INTERVAL: 6e4,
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
  var TIMING = deepFreeze({
    TIMEUPDATE_EPSILON: 0.1,
    SEEK_NUDGE: 0.05,
    DRM_RETRY_DELAY: 200,
    USER_EVENT_WINDOW: 150,
    HARD_RELOAD_CLEAR_WAIT: 300,
    HARD_RELOAD_LOAD_WAIT: 500,
    MUTED_RESTORE_DEFAULT: 2e3,
    GLOBAL_RECOVER_DELAY: 500,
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
    DOM_OBSERVER_QUEUE_MAX: 500,
    DOM_OBSERVER_BG_DELAY: 100
  });
  var THRESHOLDS = deepFreeze({
    FPS_HIGH_LOAD: 20,
    FPS_MEDIUM_LOAD: 40,
    SCHEDULER_SCALE_HIGH: 2,
    SCHEDULER_SCALE_MEDIUM: 1.5,
    SCHEDULER_SCALE_NORMAL: 1,
    RECOVERY_THROTTLE_BASE: 1e3,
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
    MAX_AGED_PRIORITY: 14,
    WORKER_PING_MIN: 500,
    WORKER_PING_MAX: 6e4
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
  var RingHistory = class _RingHistory {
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
    resize(capacity) {
      if (capacity === this._cap) return this;
      const next = new _RingHistory(capacity);
      for (const item of this) next.push(item);
      return next;
    }
    pushAll(items) {
      for (let i = 0; i < items.length; i++) this.push(items[i]);
    }
    _at(index) {
      const start2 = this._count === this._cap ? this._idx : 0;
      return this._buf[(start2 + index) % this._cap];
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
    slice(start2 = 0, end) {
      const result = [];
      const limit = Math.min(this._count, end ?? this._count);
      for (let i = Math.max(0, start2); i < limit; i++) result.push(this._at(i));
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
      "learning.maxSites": { min: 1, max: 1e3, integer: true },
      "learning.ttlDays": { min: 1, max: 3650 },
      "limits.pauseLogLimit": { min: 1, max: 1e4, integer: true },
      "limits.cacheMaxSize": { min: 1, max: 1e4, integer: true },
      "intent.minThreshold": { max: 1 },
      "intent.decay": { min: 1 },
      "intent.adaptLearningRate": { max: 1 },
      "intent.adaptMaxWeight": { min: 0.01, max: 1 },
      "intent.adaptMinWeight": { max: 1 },
      "scheduler.highLoadThreshold": { max: 1 },
      "recovery.retry": { min: 1, max: 20, integer: true },
      "recovery.interval": { min: 1e3, max: 12e4 },
      "recovery.timeout": { min: 1e3, max: 6e4 },
      "recovery.maxBackoff": { min: 5e3, max: 3e5 },
      "recovery.recoveringTimeout": { min: 5e3, max: 12e4 },
      "recovery.maxLevel": { min: 1, max: 10, integer: true },
      "recovery.confidence": { min: 0, max: 1 },
      "recovery.verifyDelay": { min: 0, max: 1e4 },
      "watchdog.interval": { min: 1e3, max: 6e4 },
      "watchdog.timeout": { min: 2e3, max: 6e4 },
      "scheduler.foreground": { min: 100, max: 1e4 },
      "scheduler.background": { min: 500, max: 3e4 },
      "scanner.interval": { min: 2e3, max: 3e5 },
      "scanner.chunk": { min: 1, max: 5e3, integer: true },
      "scanner.delay": { min: 0 },
      "scanner.idleInterval": { min: 100 },
      "scanner.gcInterval": { min: 100 },
      "hls.checkInterval": { min: 100 },
      "perf.backgroundMultiplier": { min: 0.1 },
      "perf.foregroundMultiplier": { min: 0.1 },
      "limits.historyLength": { min: 1, max: 1e4, integer: true },
      "scanner.maxNodes": { min: 50, max: 5e3, integer: true },
      "intent.threshold": { min: 0.05, max: 0.95 },
      "intent.history": { min: 10, max: 500, integer: true },
      "intent.multiPauseCount": { min: 1, max: 10, integer: true },
      "circuitBreaker.maxErrors": { min: 5, max: 500, integer: true },
      "circuitBreaker.windowMs": { min: 5e3, max: 3e5 },
      "circuitBreaker.cooldownMs": { min: 5e3, max: 3e5 },
      "telemetry.bufferSize": { min: 50, max: 5e3, integer: true },
      "filters.maxManaged": { min: 1, max: 50, integer: true },
      "shadow.maxDepth": { min: 1, max: 12, integer: true },
      "health.interval": { min: 2e3, max: 12e4 },
      "antiDetect.stealth": { enum: ["none", "basic", "paranoid"] },
      "shield.stopPropagation": { enum: ["passive", "aggressive"] },
      "recovery.strategyChain": { maxItemLength: CONST.CONFIG_STR_MAX_LEN },
      "filters.blacklist": { maxItemLength: CONST.CONFIG_ARRAY_STR_MAX_LEN },
      "filters.whitelist": { maxItemLength: CONST.CONFIG_ARRAY_STR_MAX_LEN }
    },
    validate(patch) {
      const errors = [];
      try {
        const value = this._read(patch, DEFAULTS, "", errors, /* @__PURE__ */ new WeakSet());
        return { ok: !errors.length, errors, value };
      } catch {
        return { ok: false, errors: ["Unreadable configuration"] };
      }
    },
    _read(input, schema, path, errors, seen) {
      const rule = this._rules[path] || {};
      const invalid = (message) => errors.push((path || "config") + ": " + message);
      if (Array.isArray(schema)) {
        if (!Array.isArray(input) || input.length > 1e3) return invalid("expected a bounded list");
        const items = Array.from(input);
        if (items.some((item) => typeof item !== "string" || item.length >= rule.maxItemLength))
          return invalid("expected short strings");
        return items;
      }
      if (typeof schema === "object") {
        if (!input || Object.prototype.toString.call(input) !== "[object Object]" || seen.has(input))
          return invalid("expected a configuration object");
        seen.add(input);
        const copy = {};
        for (const key of Object.keys(input)) {
          if (!Object.hasOwn(schema, key)) {
            invalid("unknown key " + key);
            continue;
          }
          const child = path ? path + "." + key : key;
          copy[key] = this._read(input[key], schema[key], child, errors, seen);
        }
        seen.delete(input);
        return copy;
      }
      if (typeof input !== typeof schema) return invalid("expected " + typeof schema);
      if (typeof input === "number") {
        if (!Number.isFinite(input) || input < (rule.min ?? 0) || input > (rule.max ?? 2147483647))
          return invalid("number out of range");
        if (rule.integer && !Number.isInteger(input)) return invalid("expected integer");
      }
      if (typeof input === "string" && (!input.trim() || input.length > CONST.CONFIG_STR_MAX_LEN || rule.enum && !rule.enum.includes(input))) return invalid("unsupported value");
      return input;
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
  function createLogger(prefix) {
    const debug = (method, args) => {
      if (getConfig().debug) console[method](prefix, ...args);
    };
    return {
      trace(...args) {
        debug("debug", args);
      },
      debug(...args) {
        debug("debug", args);
      },
      log(...args) {
        debug("log", args);
      },
      info(...args) {
        debug("info", args);
      },
      warn(...args) {
        console.warn(prefix, ...args);
      },
      error(...args) {
        console.error(prefix, ...args);
      }
    };
  }
  var Logger = createLogger("[APS23]");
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
    _entries: /* @__PURE__ */ new Map(),
    _layers: [],
    start(name, init, deps = []) {
      if (APS.destroyed) return;
      const entry = {
        started: false,
        skipped: false,
        error: null,
        startedAt: null,
        deps,
        dependents: [],
        depth: 0
      };
      this._entries.set(name, entry);
      for (const dep of deps) {
        const parent = this._entries.get(dep);
        parent?.dependents.push(name);
        entry.depth = Math.max(entry.depth, (parent?.depth ?? 0) + 1);
        if (!parent?.started) {
          entry.skipped = true;
          entry.error = "Unavailable dependency " + dep;
        }
      }
      (this._layers[entry.depth] ??= []).push(name);
      if (!entry.skipped) {
        const result = Utils.safe(init, "start " + name);
        entry.started = result.ok;
        entry.error = result.error?.message ?? null;
        if (entry.started) entry.startedAt = Clock.wall();
      }
      if (!entry.started && APS.lifecycle === APS_LIFECYCLE.BOOTING) {
        APS.lifecycle = APS_LIFECYCLE.DEGRADED;
        ServiceContainer.get("eventBus")?.emit(APS_EVENTS.LIFECYCLE_CHANGED, { to: APS.lifecycle });
      }
    },
    topoLayers() {
      return { layers: this._layers.map((layer) => [...layer]), cyclic: [] };
    },
    verifyAll() {
      return Object.fromEntries([...this._entries].map(([key, entry]) => [key, entry.started ? "ok" : "not-started"]));
    },
    get status() {
      return Object.fromEntries([...this._entries].map(([key, { depth, deps, dependents, ...entry }]) => [key, { ...entry, deps: [...deps], dependents: [...dependents] }]));
    },
    disposeAll() {
      this._entries.clear();
      this._layers.length = 0;
    }
  };
  var CircuitBreaker = {
    _errors: new RingHistory(CONST.CB_ERROR_RING_SIZE),
    _beforeOpen: APS_LIFECYCLE.READY,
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
      this._beforeOpen = APS.lifecycle === APS_LIFECYCLE.DEGRADED ? APS_LIFECYCLE.DEGRADED : APS_LIFECYCLE.READY;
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
        if (APS.lifecycle === APS_LIFECYCLE.RECOVERING) APS.lifecycle = this._beforeOpen;
        ServiceContainer.get("recoveryDispatcher")?.flush();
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
        ServiceContainer.get("recoveryDispatcher")?.flush();
        if (APS.lifecycle === APS_LIFECYCLE.RECOVERING) APS.lifecycle = this._beforeOpen;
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
    randomId() {
      return getConfig().antiDetect.randomIds ? "_aps23_" + Math.random().toString(36).slice(2, 10) : "_aps23";
    }
  };

  // src/adapters.js
  var PLUGIN_BEHAVIORS = {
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
    _storageKey: null,
    _pluginsDirty: true,
    _custom: null,
    _builtins: [
      {
        name: "YouTube",
        version: 3,
        hosts: ["youtube.com", "youtu.be", "youtube-nocookie.com"],
        config: { interval: 2e3, retry: 5, protectRate: true },
        detect() {
          let s = 0;
          if (window.yt) s += 50;
          if (document.querySelector(".ytp-player-content,#movie_player")) s += 50;
          return s;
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
        }
      },
      {
        name: "Bilibili",
        version: 2,
        hosts: ["bilibili.com", "b23.tv"],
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
        hosts: ["netflix.com"],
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
        hosts: ["twitch.tv"],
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
        hosts: ["coursera.org"],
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
      ...[
        ["VideoJS", "videojs", 90],
        ["JWPlayer", "jwplayer", 90],
        ["Plyr", "Plyr", 85, ".plyr"],
        ["HLS.js", "Hls", 70],
        ["Shaka", "shaka", 80],
        ["DASH.js", "dashjs", 70]
      ].map(([name, global, score, selector]) => ({
        name,
        version: 1,
        match: ".",
        detect: () => window[global] || selector && document.querySelector(selector) ? score : 0,
        recover: (ins) => Native.safePlay(ins.media)
      })),
      { name: "Default", version: 1, match: ".", config: { protectRate: true }, detect() {
        return 1;
      }, recover(ins) {
        return Native.media.play.call(ins.media);
      } }
    ],
    _loadCustom() {
      try {
        const parsed = JSON.parse(localStorage.getItem(this._storageKey));
        const rules = Array.isArray(parsed) ? parsed : parsed?.rules;
        if (Array.isArray(rules)) return rules.filter((rule) => PluginHotReload._validateRuleShape(rule));
      } catch (error) {
        Logger.trace("Rules unavailable", error);
      }
      return [];
    },
    _buildPlugins() {
      const { storageKey } = getConfig().strategy;
      if (storageKey !== this._storageKey) {
        this._storageKey = storageKey;
        this._custom = null;
        this.invalidate();
      }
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
    detect() {
      this._buildPlugins();
      const host = location.hostname.toLowerCase();
      const target = host + location.pathname;
      const previous = this._active;
      this._active = getConfig().strategy.enabled && this._plugins.find((plugin) => plugin.hosts ? plugin.hosts.some((domain) => host === domain || host.endsWith("." + domain)) : this._custom.get(plugin.name) === plugin && SafeRegex.test(plugin.match, target));
      if (!this._active) this._active = this._builtins.at(-1);
      if (this._active !== previous) this._cache = /* @__PURE__ */ new WeakMap();
      this._location = target;
    },
    get config() {
      if (!this._active || this._location && this._location !== location.hostname + location.pathname) this.detect();
      return this._active.config || {};
    },
    get activeName() {
      return this._active?.name || "unknown";
    },
    detectAdapter(ins) {
      if (this._location !== location.hostname + location.pathname) this.detect();
      if (!getConfig().strategy.enabled) return this._builtins.at(-1);
      const cached = this._cache.get(ins.media);
      if (cached) return cached;
      let best = this._active;
      let bestScore = this._custom?.get(best?.name) === best ? Infinity : best.hosts ? 1 : -1;
      for (const plugin of this._plugins) {
        try {
          if (plugin.match !== "." && plugin !== this._active) continue;
          if (typeof plugin.detect !== "function") continue;
          const s = plugin.detect();
          if (s > bestScore && s > 0) {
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
    upsert(rule, options) {
      return this._apply([rule], options);
    },
    _apply(input, { dryRun = false, persist = false } = {}) {
      if (!input.length || input.length > 256) return { ok: false, reason: "invalid batch size" };
      const rules = [];
      for (const original of input) {
        const rule = { ...original };
        if (rule.config && typeof rule.config === "object" && !Array.isArray(rule.config))
          rule.config = { ...rule.config };
        if (!this._validateRuleShape(rule)) return { ok: false, reason: "invalid rule", index: rules.length };
        rules.push(rule);
      }
      if (dryRun) return { ok: true, reason: "dry-run passed", count: rules.length };
      SitePluginRegistry._buildPlugins();
      const next = new Map(SitePluginRegistry._custom);
      for (const rule of rules) next.set(rule.name, rule);
      if (persist && !this._write(next)) return { ok: false, reason: "storage unavailable" };
      SitePluginRegistry._custom = next;
      SitePluginRegistry.invalidate();
      SitePluginRegistry.detect();
      return { ok: true, count: rules.length };
    },
    _validateRuleShape(rule) {
      if (!rule || typeof rule !== "object") return false;
      if (typeof rule.name !== "string" || !rule.name.trim() || rule.name.length > THRESHOLDS.RULE_NAME_MAX) return false;
      if (typeof rule.match !== "string" || !SafeRegex.create(rule.match) || rule.match.length > THRESHOLDS.RULE_MATCH_MAX) return false;
      for (const key of Object.keys(rule)) {
        if (!this._ALLOWED_KEYS.has(key)) return false;
      }
      if (rule.config !== void 0) {
        if (!rule.config || typeof rule.config !== "object" || Array.isArray(rule.config)) return false;
        if (Object.keys(rule.config).some((key) => !["interval", "retry", "protectRate"].includes(key))) return false;
        if (rule.config.protectRate !== void 0 && typeof rule.config.protectRate !== "boolean") return false;
        if (rule.config.interval !== void 0 && (!Number.isFinite(rule.config.interval) || rule.config.interval < 500 || rule.config.interval > 6e4)) return false;
        if (rule.config.retry !== void 0 && (!Number.isInteger(rule.config.retry) || rule.config.retry < 1 || rule.config.retry > 20)) return false;
      }
      for (const key of this._FN_KEYS) {
        if (rule[key] !== void 0 && typeof rule[key] !== "function") return false;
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
      return this._write(SitePluginRegistry._custom);
    },
    _write(custom) {
      try {
        localStorage.setItem(
          getConfig().strategy.storageKey,
          JSON.stringify({ _schemaVersion: this._SCHEMA_VERSION, rules: [...custom.values()] })
        );
        return true;
      } catch {
        return false;
      }
    },
    async import(source, { expectedHash = null, dryRun = false } = {}) {
      let rules;
      try {
        if (source.startsWith("http://") || source.startsWith("https://")) {
          const url = new URL(source);
          if (url.protocol !== "https:") return { ok: false, reason: "HTTPS required" };
          const trusted = LIMITS.TRUSTED_RULE_DOMAINS.some(
            (d) => url.hostname === d || url.hostname.endsWith("." + d)
          );
          if (!trusted) return { ok: false, reason: "untrusted source" };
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
                return { ok: false, reason: "hash mismatch" };
              }
            } catch {
              return { ok: false, reason: "hash unavailable" };
            }
          }
          rules = JSON.parse(text);
        } else {
          rules = JSON.parse(source);
        }
      } catch {
        return { ok: false, reason: "invalid or unavailable rule data" };
      }
      if (rules && rules._schemaVersion && Array.isArray(rules.rules)) rules = rules.rules;
      if (!Array.isArray(rules)) rules = [rules];
      return this._apply(rules, { dryRun, persist: true });
    }
  };

  // src/telemetry.js
  function freshMetrics() {
    return {
      schedulerTickMs: 0,
      recoveryAvgMs: 0,
      _recoveryTimes: null,
      _recoverySum: 0,
      scanCount: 0,
      lastScanDuration: 0,
      scanNodeHits: 0,
      taskStats: { totalExecutions: 0, slowTasks: 0 }
    };
  }
  var Telemetry = {
    buffer: new RingHistory(DEFAULTS.telemetry.bufferSize),
    get enabled() {
      return getConfig().telemetry.enabled;
    },
    perfMetrics: freshMetrics(),
    _getRecoveryTimes() {
      if (!this.perfMetrics._recoveryTimes)
        this.perfMetrics._recoveryTimes = new RingHistory(LIMITS.TELEMETRY_RECOVERY_SAMPLES);
      return this.perfMetrics._recoveryTimes;
    },
    resize() {
      this.buffer = this.buffer.resize(getConfig().telemetry.bufferSize);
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
      return { ...rest, taskStats: { ...rest.taskStats } };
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
        } catch {
          return "storage-unavailable";
        }
        return "saved-to-session";
      }
      if (format === "csv") {
        const entries = data.entries;
        if (!entries.length) return "ts,type,detail\n";
        const csvEscape = (v) => {
          const s = typeof v === "object" ? JSON.stringify(v) : String(v ?? "");
          return s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r") ? '"' + s.replace(/"/g, '""') + '"' : s;
        };
        const keys = [...new Set(entries.flatMap(Object.keys))];
        return [keys.map(csvEscape).join(","), ...entries.map((entry) => keys.map((key) => csvEscape(entry[key])).join(","))].join("\n");
      }
      return data;
    },
    clear() {
      this.buffer.clear();
      this.perfMetrics = freshMetrics();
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
  var EventBus = {
    _listeners: /* @__PURE__ */ new Map(),
    _queue: [],
    on(type, fn) {
      const previous = this._listeners.get(type) ?? [];
      this._listeners.set(type, [...previous, fn]);
      return () => {
        const current = this._listeners.get(type);
        if (current) this._listeners.set(type, current.filter((listener) => listener !== fn));
      };
    },
    emit(type, payload) {
      if (!this._listeners.has(type)) return;
      if (this._queue.length >= LIMITS.EVENTBUS_QUEUE_MAX) {
        Telemetry.push({ type: "eventbus-overflow", dropped: type });
        return;
      }
      this._queue.push({ type, payload });
      if (this._queue.length > 1) return;
      try {
        for (const event of this._queue) {
          for (const listener of this._listeners.get(event.type) ?? []) {
            try {
              listener(event.payload);
            } catch (error) {
              Logger.warn("event " + event.type, error);
            }
          }
        }
      } finally {
        this._queue.length = 0;
      }
    },
    clear() {
      this._listeners.clear();
      this._queue.length = 0;
    }
  };
  var MediaStore = {
    _instances: /* @__PURE__ */ new Map(),
    _mediaMap: /* @__PURE__ */ new WeakMap(),
    _activeId: null,
    _idCounter: 0,
    _listCache: null,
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
      EventBus.emit(APS_EVENTS.INSTANCE_ADDED, { instance, id });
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
      EventBus.emit(APS_EVENTS.INSTANCE_REMOVED, { instance, id });
    },
    setActive(id) {
      if (this._activeId === id) return;
      const old = this._activeId;
      this._activeId = id;
      EventBus.emit(APS_EVENTS.ACTIVE_CHANGED, { old, current: id });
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
      this._listCache = null;
    }
  };

  // src/dispatch.js
  var RecoveryThrottle = {
    _state: /* @__PURE__ */ new WeakMap(),
    canAttempt(media) {
      return this.remaining(media) <= 0;
    },
    remaining(media) {
      const s = this._state.get(media);
      if (!s) return 0;
      const backoff = Math.min(
        getConfig().recovery.maxBackoff,
        THRESHOLDS.RECOVERY_THROTTLE_BASE * Math.pow(2, s.count)
      );
      return Math.max(0, s.lastAttempt + backoff - Clock.mono());
    },
    recordAttempt(media) {
      const s = this._state.get(media) || { count: 0, lastAttempt: 0 };
      s.count++;
      s.lastAttempt = Clock.mono();
      this._state.set(media, s);
    },
    recordSuccess(media) {
      this._state.set(media, { count: 0, lastAttempt: Clock.mono() });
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
      const now = Clock.mono();
      if (!this._totalAttempts || now - this._windowStart >= CONST.RECOVERY_BUDGET_WINDOW_MS) {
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
    _retryTimer: null,
    _retryAt: Infinity,
    _stopped: false,
    _executor: null,
    _admit: null,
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
      const reason = this._queue.get(media)?.reason;
      if (reason === RecoveryReason.AUTO_PAUSE || reason === RecoveryReason.BACKGROUND)
        this._queue.delete(media);
      if (!this._queue.size) this._clearRetry();
    },
    cancel(media) {
      this.clearPause(media);
      this._queue.delete(media);
      if (!this._queue.size) this._clearRetry();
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
      if (instance.userPaused || !RuntimeState.online) return;
      if (this._inflight.has(instance.media)) return;
      const existing = this._queue.get(instance.media);
      if (existing && existing.priority >= priority) return;
      const now = Clock.mono();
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
    // One wake-up covers all players delayed by per-player or global limits.
    _defer(ms) {
      const floor = Utils.visible() ? getConfig().scheduler.foreground : getConfig().scheduler.background;
      const delay = Math.max(floor, Math.ceil(ms));
      const deadline = Clock.mono() + delay;
      if (deadline >= this._retryAt) return;
      this._clearRetry();
      this._retryAt = deadline;
      this._retryTimer = setTimeout(() => {
        this._retryTimer = null;
        this._retryAt = Infinity;
        this._flush();
      }, delay);
    },
    _clearRetry() {
      clearTimeout(this._retryTimer);
      this._retryTimer = null;
      this._retryAt = Infinity;
    },
    _orderedRequests() {
      const now = Clock.mono();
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
      if (!RuntimeState.online || !this._executor || !this._queue.size || this._inflight.size >= LIMITS.RECOVERY_MAX_CONCURRENT || !CircuitBreaker.canRequest()) return;
      this._flushing = true;
      try {
        for (const item of this._orderedRequests()) {
          if (this._stopped || APS.destroyed || !getConfig().recovery.enabled) break;
          const { instance, reason } = item;
          if (this._queue.get(instance.media) !== item) continue;
          const media = instance.media;
          if (instance.userPaused || instance.state === MEDIA_STATE.DESTROYED || instance.ac?.signal.aborted || !media.isConnected || media.error || media.ended && !getConfig().recovery.recoverEnded || reason === RecoveryReason.AUTO_PAUSE && !media.paused || reason === RecoveryReason.BACKGROUND && !media.paused || this._inflight.has(media) || this.hasAttempt(media) || this._admit && !this._admit(instance, reason)) {
            this._queue.delete(media);
            continue;
          }
          const delay = RecoveryThrottle.remaining(media);
          if (delay > 0) {
            this._defer(delay);
            continue;
          }
          if (this._inflight.size >= LIMITS.RECOVERY_MAX_CONCURRENT || !CircuitBreaker.canRequest()) break;
          if (!RecoveryBudget.take()) {
            this._defer(RecoveryBudget._windowStart + CONST.RECOVERY_BUDGET_WINDOW_MS - Clock.mono());
            break;
          }
          if (!CircuitBreaker.allowRequest()) break;
          this._start(instance, reason);
        }
      } finally {
        this._flushing = false;
        if (!this._queue.size) this._clearRetry();
      }
    },
    flush() {
      this._flush();
    },
    clear() {
      this._queue.clear();
      this._clearRetry();
      for (const timer of this._delays.values()) clearTimeout(timer);
      this._delays.clear();
    },
    stop() {
      this._stopped = true;
      this.cancelAll();
      this._executor = this._admit = null;
    },
    get size() {
      return this._queue.size;
    },
    get pending() {
      return this._inflight.size;
    }
  };
  function recoverAll() {
    for (const ins of MediaStore.list()) {
      if (ins.state === MEDIA_STATE.PAUSED_AUTO && ins.media.paused && !ins.userPaused && !RecoveryDispatcher.isInflight(ins.media)) {
        enqueueRecovery(ins, RecoveryReason.BACKGROUND);
      }
    }
  }

  // src/state.js
  var S = MEDIA_STATE;
  var TIMEOUTS = /* @__PURE__ */ new Map([[S.BUFFERING, 2e4], [S.STALLED, 15e3], [S.DRM, 6e4]]);
  var NEXT = {
    [S.UNKNOWN]: [S.IDLE],
    [S.IDLE]: [S.BUFFERING, S.DRM, S.RECOVERING],
    [S.PLAYING]: [S.FAILED, S.PAUSED_AUTO, S.BUFFERING, S.STALLED, S.DRM, S.RECOVERING],
    [S.PAUSED_USER]: [],
    [S.PAUSED_AUTO]: [S.RECOVERING, S.BUFFERING],
    [S.BUFFERING]: [S.FAILED, S.STALLED, S.PAUSED_AUTO, S.RECOVERING, S.DRM],
    [S.STALLED]: [S.FAILED, S.BUFFERING, S.PAUSED_AUTO, S.RECOVERING, S.DRM],
    [S.RECOVERING]: [S.STALLED, S.VERIFIED, S.PAUSED_AUTO, S.FAILED, S.DRM],
    [S.VERIFIED]: [S.PAUSED_AUTO, S.BUFFERING, S.STALLED, S.RECOVERING, S.DRM],
    [S.ERROR]: [S.PAUSED_AUTO, S.RECOVERING],
    [S.DRM]: [S.PAUSED_AUTO, S.RECOVERING],
    [S.FAILED]: [S.RECOVERING, S.PAUSED_AUTO],
    [S.ENDED]: []
  };
  var GLOBAL = /* @__PURE__ */ new Set([S.IDLE, S.PLAYING, S.PAUSED_USER, S.ENDED, S.ERROR]);
  var StateMachine = {
    _timers: /* @__PURE__ */ new Map(),
    get timerCount() {
      return this._timers.size;
    },
    _setStateTimer(ins, state) {
      this.cleanupInstance(ins);
      const timeout = TIMEOUTS.get(state);
      if (!timeout) return;
      const delay = Math.max(timeout, getConfig().recovery.timeout * 1.5);
      this._timers.set(ins, setTimeout(() => {
        this._timers.delete(ins);
        if (ins.state !== state || !ins.media.isConnected || ins.userPaused) return;
        if (ins.media.paused) {
          this.transition(ins, S.PAUSED_AUTO, REASONS.STATE_TIMEOUT_PREFIX + state);
          RecoveryDispatcher.schedulePause(ins);
        } else if (ins.media.readyState >= 3) {
          this.transition(ins, S.PLAYING, REASONS.PLAYING);
        }
      }, delay));
    },
    transition(instance, next, reason = "unknown") {
      if (!instance || !instance.media) return false;
      if (instance.state === MEDIA_STATE.DESTROYED) return false;
      if (instance._transitioning) return false;
      const old = instance.state;
      if (old === next) return false;
      if (instance.userPaused && !GLOBAL.has(next)) return false;
      if (!GLOBAL.has(next) && !NEXT[old]?.includes(next)) {
        Telemetry.push({ type: "blocked-transition", from: old, to: next, reason });
        return false;
      }
      instance._transitioning = true;
      try {
        instance.state = next;
        if (next === MEDIA_STATE.PAUSED_USER) {
          instance.userPaused = true;
          RecoveryDispatcher.cancel(instance.media);
        } else if (next === S.ENDED || next === S.ERROR || next === S.IDLE && reason !== REASONS.RECOVER_ENDED) {
          if (!instance._reloading) RecoveryDispatcher.cancel(instance.media);
        } else if (next !== MEDIA_STATE.PAUSED_AUTO) {
          RecoveryDispatcher.clearPause(instance.media);
        }
        const record = { from: old, to: next, reason, time: Clock.wall() };
        if (!instance.historyRing)
          instance.historyRing = new RingHistory(getConfig().limits.historyLength);
        instance.historyRing.push(record);
        this._setStateTimer(instance, next);
        EventBus.emit(APS_EVENTS.STATE_CHANGE, { media: instance.media, instance, ...record });
        Telemetry.push({ type: "state", from: old, to: next, reason });
        Logger.trace("state", old, "=>", next, reason);
      } finally {
        instance._transitioning = false;
      }
      return true;
    },
    cleanupInstance(instance) {
      const timer = this._timers.get(instance);
      if (timer !== void 0) clearTimeout(timer);
      this._timers.delete(instance);
    },
    cleanupAll() {
      for (const timer of this._timers.values()) clearTimeout(timer);
      this._timers.clear();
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
    forget(media) {
      this._pauseIndex.delete(media);
      if (this.lastMedia === media) this.lastMedia = null;
    },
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

  // src/controls.js
  var MediaSessionAdapter = {
    _current: null,
    _source: null,
    _handlers: [],
    update(instance) {
      const session = navigator.mediaSession;
      if (!session) return;
      if (!getConfig().mediaSession) instance = null;
      if (!instance) {
        if (!this._current) return;
        this._current = this._source = null;
        for (const action of this._handlers)
          Utils.safe(() => session.setActionHandler(action, null), "clear " + action);
        this._handlers = [];
        Utils.safe(() => {
          session.metadata = null;
          session.playbackState = "none";
          session.setPositionState?.();
        }, "session-clear");
        return;
      }
      const { media, source } = instance;
      if (instance !== this._current || source !== this._source) {
        this._current = instance;
        this._source = source;
        this._bind(session, instance);
        Utils.safe(() => {
          if (!window.MediaMetadata) return;
          const title = media.closest('[class*="player"]')?.getAttribute("aria-label") || document.querySelector("h1")?.textContent?.trim() || document.title || "Media";
          session.metadata = new MediaMetadata({
            title,
            artist: location.hostname,
            artwork: media.poster ? [{ src: media.poster }] : []
          });
        }, "session-metadata");
      }
      Utils.safe(() => {
        session.playbackState = media.paused ? "paused" : "playing";
        if (!session.setPositionState) return;
        if (!(media.duration > 0) || !Number.isFinite(media.duration)) return session.setPositionState();
        session.setPositionState({
          duration: media.duration,
          playbackRate: media.playbackRate || 1,
          position: Math.max(0, Math.min(media.currentTime, media.duration))
        });
      }, "session-state");
    },
    _bind(session, instance) {
      const { media } = instance;
      const seek = (time) => {
        if (Number.isFinite(time) && Number.isFinite(media.duration))
          media.currentTime = Math.max(0, Math.min(media.duration, time));
      };
      const actions = {
        play() {
          RecoveryDispatcher.cancel(media);
          Utils.safeAsync(() => Native.safePlay(media), "session-play");
        },
        pause() {
          StateMachine.transition(instance, MEDIA_STATE.PAUSED_USER, "media-session");
          Native.safePause(media);
        },
        seekbackward: ({ seekOffset }) => seek(media.currentTime - (seekOffset ?? CONST.MEDIA_SESSION_SEEK_STEP)),
        seekforward: ({ seekOffset }) => seek(media.currentTime + (seekOffset ?? CONST.MEDIA_SESSION_SEEK_STEP)),
        seekto: ({ seekTime }) => seek(seekTime)
      };
      for (const [action, handler] of Object.entries(actions)) {
        const result = Utils.safe(() => session.setActionHandler(action, (details) => {
          if (this._current === instance && !instance.ac.signal.aborted) handler(details);
        }), "session-" + action);
        if (result.ok && !this._handlers.includes(action)) this._handlers.push(action);
      }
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
    _changes: /* @__PURE__ */ new Map(),
    _set(el, key, value) {
      if (this._changes.has(el) || this._changes.size >= 100) return;
      this._changes.set(el, {
        key,
        value,
        old: el.style.getPropertyValue(key),
        priority: el.style.getPropertyPriority(key)
      });
      el.style.setProperty(key, value, value ? "important" : "");
    },
    restore() {
      for (const [el, { key, value, old, priority }] of this._changes) {
        if (el.style.getPropertyValue(key) === value)
          el.style.setProperty(key, old, priority);
      }
      this._changes.clear();
    },
    clean() {
      if (!getConfig().utility.hideOverlay) return;
      Utils.safe(() => {
        const sel = '[class="popup"],[class*="modal"],[class*="overlay"],[class*="mask"],[id*="popup"],[id*="modal"]';
        const controls = ".player,.video-player,.controls,.subtitle,[data-control],[role=dialog]";
        document.querySelectorAll(sel).forEach((el) => {
          if (el.closest(controls) || el.querySelector("audio,video,form")) return;
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) return;
          const a = r.width * r.height / (innerWidth * innerHeight);
          if (a > LIMITS.OVERLAY_AREA_MIN && a < LIMITS.OVERLAY_AREA_MAX)
            this._set(el, "visibility", "hidden");
        });
      }, "overlay");
    },
    unlockScroll() {
      if (!getConfig().utility.unlockScroll || !document.body || document.fullscreenElement || document.querySelector("dialog[open],[aria-modal=true]")) return;
      [document.body, document.documentElement].forEach((el) => {
        if (el.style.overflow === "hidden") this._set(el, "overflow", "");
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
      const intercept = (event) => {
        if (MediaStore.size && getConfig().shield.visibility && getConfig().shield.stopPropagation === "aggressive") event.stopImmediatePropagation();
      };
      PageScope.listen(document, "visibilitychange", (event) => {
        if (Utils.visible()) {
          if (this._hiddenSince && Clock.wall() - this._hiddenSince > TIMING.LONG_HIDDEN_THRESHOLD)
            BackgroundShield.onLongHiddenReturn();
          this._hiddenSince = 0;
          EventBus.emit(APS_EVENTS.PAGE_VISIBLE, {});
        } else {
          this._hiddenSince = Clock.wall();
          intercept(event);
          EventBus.emit(APS_EVENTS.PAGE_HIDDEN, {});
        }
      });
      for (const type of ["freeze", "pagehide"]) PageScope.listen(document, type, intercept);
      PageScope.listen(window, "focus", () => {
        Utils.invalidateVisibility();
        RuntimeState.visible = Utils.visible();
        EventBus.emit(APS_EVENTS.PAGE_FOCUS, {});
      });
      PageScope.listen(window, "blur", (event) => {
        Utils.invalidateVisibility();
        RuntimeState.visible = Utils.visible();
        if (!RuntimeState.visible && getConfig().shield.focus) intercept(event);
        EventBus.emit(APS_EVENTS.PAGE_BLUR, {});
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
    _session: null,
    _lockSafetyTimer: null,
    _resumeHandler: null,
    _resumeEvents: ["click", "touchstart", "pointerdown"],
    _audioTimeout: null,
    _audioTimedOut: false,
    _lastWorkerFlush: 0,
    _fallbackTimer: null,
    start() {
      const cfg = getConfig();
      if (APS.destroyed || !cfg.background.enabled || this.active) return;
      this.active = true;
      this._session = new AbortController();
      if (cfg.background.worker) this._startWorker();
      if (cfg.background.silentAudio) this._startSilentAudio();
      if (cfg.background.navigatorLock) this._acquireLock();
      Logger.log("Background shield active");
    },
    stop() {
      this.active = false;
      this._session?.abort();
      this._session = null;
      this._stopWorker();
      this._audioTimedOut = false;
      if (this._fallbackTimer) {
        clearInterval(this._fallbackTimer);
        this._fallbackTimer = null;
      }
      if (this.osc) {
        Utils.safe(() => this.osc.stop(), "osc-stop");
        this.osc = null;
      }
      if (this.audioCtx) {
        Utils.safeAsync(() => this.audioCtx.close(), "ctx-close");
        this.audioCtx = null;
      }
      this._removeResumeListeners();
      this.lockResolve?.();
      this.lockResolve = null;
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
      if (this._audioTimedOut || this.audioCtx?.state === "closed") {
        this._audioTimedOut = false;
        this.audioCtx = this.osc = null;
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
      if (!this.active || APS.destroyed || RuntimeState.visible) return;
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
    _stopWorker() {
      if (this.worker) {
        this.worker.onmessage = this.worker.onerror = null;
        this.worker.terminate();
        this.worker = null;
      }
      if (this._workerUrl) URL.revokeObjectURL(this._workerUrl);
      this._workerUrl = null;
    },
    _startWorker() {
      const ping = Math.max(
        THRESHOLDS.WORKER_PING_MIN,
        Math.min(THRESHOLDS.WORKER_PING_MAX, getConfig().background.workerPing)
      );
      const { signal } = this._session;
      const fallback = () => {
        if (signal.aborted || this._fallbackTimer) return;
        this._stopWorker();
        this._fallbackTimer = setInterval(() => this._workerTick(), ping);
      };
      try {
        const blob = new Blob(
          ["setInterval(() => postMessage(0), " + ping + ")"],
          { type: "application/javascript" }
        );
        this._workerUrl = URL.createObjectURL(blob);
        this.worker = new Worker(this._workerUrl);
        this.worker.onmessage = () => {
          if (!signal.aborted) this._workerTick();
        };
        this.worker.onerror = fallback;
      } catch {
        fallback();
      }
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
          Utils.safeAsync(() => ctx.close(), "audio-timeout-close");
          this.audioCtx = null;
          this._audioTimedOut = true;
          Logger.log("Silent audio: timeout, AudioContext closed");
        }, TIMING.AUDIO_RESUME_TIMEOUT);
      }, "bg-audio");
    },
    _initAudioOsc(ctx) {
      if (!this.active || ctx !== this.audioCtx || ctx.state === "closed") return;
      this.osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = LIMITS.SILENT_AUDIO_GAIN;
      this.osc.connect(gain);
      gain.connect(ctx.destination);
      this.osc.start();
    },
    _acquireLock() {
      const { signal } = this._session;
      Utils.safeAsync(async () => {
        if (!navigator.locks) return;
        await navigator.locks.request(Utils.randomId() + "_keepalive", { mode: "shared", signal }, () => {
          if (signal.aborted) return;
          return new Promise((resolve) => {
            this.lockResolve = resolve;
            this._lockSafetyTimer = setTimeout(resolve, TIMING.LOCK_MAX_HOLD);
          });
        }).catch((error) => {
          if (!signal.aborted) throw error;
        });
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
      const controller = new AbortController();
      this._restore.push(() => controller.abort());
      this.degraded = false;
      const track = (type, cause) => document.addEventListener(type, () => {
        this._recent = { cause, time: Clock.mono() };
      }, { capture: true, signal: controller.signal });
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
      PauseAnalyzer.record({ src, time: media.currentTime, cause, stack });
      UserIntent.extractSource(stack);
      Telemetry.push({ type: "pause", cause, src });
      if (deliberate) {
        UserIntent.mark(media);
        RecoveryDispatcher.cancel(media);
        return false;
      }
      if (!getConfig().recovery.enabled || instance.userPaused || !PauseAnalyzer.isAuto(cause)) return false;
      const decision = PluginLifecycle.notifyPause(instance, cause);
      if (decision === "allow") {
        instance._allowPause = true;
        return false;
      }
      if (getConfig().bridge.veto && this._protected.has(media) && decision !== "recover") return true;
      instance._allowPause = decision === "veto-only";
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
      this._recent = { cause: "", time: -Infinity };
    }
  };

  // src/learning.js
  var VERSION = 7;
  var count = (n) => Number.isSafeInteger(n) && n >= 0 ? n : 0;
  function readSite(raw) {
    const site = /* @__PURE__ */ Object.create(null);
    site._lastAccess = count(raw._lastAccess);
    for (const [key, value] of Object.entries(raw)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      if (key === "_weights") {
        site._weights = Object.fromEntries(Object.entries(value).filter(([, n]) => Number.isFinite(n)));
      } else if (!key.startsWith("_") && key.length <= 160) {
        site[key] = { success: count(value.success), failed: count(value.failed), lastFail: count(value.lastFail) };
      }
    }
    return site;
  }
  var LearningEngine = {
    storage: DEFAULTS.learning.storage,
    data: /* @__PURE__ */ Object.create(null),
    _saveTimer: null,
    _dirtySites: /* @__PURE__ */ new Set(),
    load() {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
      const cfg = getConfig().learning;
      this.storage = cfg.storage;
      this.data = /* @__PURE__ */ Object.create(null);
      this._dirtySites.clear();
      if (!cfg.enabled) return;
      try {
        const raw = JSON.parse(localStorage.getItem(this.storage));
        if (!raw || !(raw._meta?.version >= 5 && raw._meta.version <= VERSION)) return;
        for (const [site, record] of Object.entries(raw)) {
          if (site !== "_meta" && record && typeof record === "object")
            this.data[site] = readSite(record);
        }
        this._prune();
      } catch (error) {
        Logger.trace("Learning unavailable", error);
      }
    },
    _prune() {
      const { ttlDays, maxSites } = getConfig().learning;
      const cutoff = Clock.wall() - ttlDays * CONST.MS_PER_DAY;
      const names = Object.keys(this.data).sort((a, b) => this.data[b]._lastAccess - this.data[a]._lastAccess);
      names.forEach((site, index) => {
        if (index >= maxSites || this.data[site]._lastAccess < cutoff) delete this.data[site];
      });
    },
    _touch(site) {
      const record = this.data[site] ??= /* @__PURE__ */ Object.create(null);
      record._lastAccess = Clock.wall();
      this._dirtySites.add(site);
      if (this._saveTimer === null)
        this._saveTimer = setTimeout(() => this.flush(), getConfig().learning.writeDebounce);
      return record;
    },
    flush() {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
      if (!this._dirtySites.size) return;
      try {
        this._prune();
        const _meta = { version: VERSION, updated: Clock.wall() };
        localStorage.setItem(this.storage, JSON.stringify({ ...this.data, _meta }));
        this._dirtySites.clear();
      } catch (error) {
        Logger.trace("Learning storage unavailable", error);
      }
    },
    record(site, key, success) {
      if (APS.destroyed || !getConfig().learning.enabled) return;
      const item = this._touch(site)[key] ??= { success: 0, failed: 0, lastFail: 0 };
      if (success) item.success++;
      else {
        item.failed++;
        item.lastFail = Clock.wall();
      }
    },
    recordStrategy(site, name, success) {
      this.record(site, "strat:" + name, success);
    },
    shouldRecover(site, reason) {
      if (!getConfig().learning.enabled) return true;
      const item = this.data[site]?.[reason];
      if (!item || item.failed < 3 || !item.lastFail) return true;
      return this.confidence(site, reason) >= THRESHOLDS.LOW_CONFIDENCE_BLOCK || Clock.wall() - item.lastFail >= getConfig().recovery.maxBackoff;
    },
    confidence(site, key) {
      const item = this.data[site]?.[key];
      if (!item || !getConfig().learning.enabled) return CONST.NEUTRAL_CONFIDENCE;
      if (item.lastFail && Clock.wall() - item.lastFail > CONST.LEARNING_FAIL_EXPIRY_DAYS * CONST.MS_PER_DAY) {
        delete this._touch(site)[key];
        return CONST.NEUTRAL_CONFIDENCE;
      }
      return (item.success + 1) / (item.success + item.failed + 2);
    },
    strategySuccessRate(site, name) {
      return this.confidence(site, "strat:" + name);
    },
    getWeights(site) {
      return this.data[site]?._weights || null;
    },
    setWeights(site, weights) {
      if (!APS.destroyed && getConfig().learning.enabled)
        this._touch(site)._weights = weights ? { ...weights } : null;
    },
    get dirtyCount() {
      return this._dirtySites.size;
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
    resetMedia(ins) {
      this.momentum.delete(ins.media);
      this._styleQueue.delete(ins.media);
      this._rects.delete(ins.media);
      this._styleResults.delete(ins.media);
      this._containerCache.delete(ins.media);
      ins.score = 0;
      this.markDirty(ins);
    },
    restoreWeights() {
      this.resetWeights();
      if (!getConfig().intent.adaptiveWeight) return;
      const saved = LearningEngine.getWeights(location.hostname);
      if (!saved) return;
      const keys = Object.keys(this.defaultWeights);
      if (keys.every((key) => Number.isFinite(saved[key]) && saved[key] >= 0)) {
        const total = keys.reduce((sum, key) => sum + saved[key], 0);
        if (total > 0) this.setAdaptiveWeights(Object.fromEntries(keys.map((key) => [key, saved[key] / total])));
      }
    },
    recordPlay(ins) {
      this.momentum.set(ins.media, Clock.wall());
      this.markDirty(ins);
    },
    score(ins, cfg) {
      const m = ins.media;
      if (!m?.isConnected || m.ended || ins.state === MEDIA_STATE.DESTROYED || m.paused && !ins.recovering && ins.state !== MEDIA_STATE.PAUSED_AUTO && ins.state !== MEDIA_STATE.PAUSED_USER) return 0;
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
      if (cached) {
        this._containerCache.delete(media);
        this._styleResults.delete(media);
      }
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
      if (!cfg.intent.adaptiveWeight || !cfg.learning.enabled) return;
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
      const cfg = getConfig();
      for (const ins of MediaStore.list()) ins.score = IntentEngine.score(ins, cfg);
      IntentEngine._dirty.clear();
      this._maybeSwitchActive();
    },
    _maybeSwitchActive() {
      const current = MediaStore.getActive();
      let best = null, bestScore = 0;
      for (const ins of MediaStore.list()) {
        if (ins.state === MEDIA_STATE.DESTROYED || ins.media.ended) continue;
        if (ins.score > bestScore || ins === current && ins.score === bestScore) {
          best = ins;
          bestScore = ins.score;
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
    forget(media) {
      this._streams.delete(media);
      BufferPredictor.clear(media);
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
        stream.hls = getConfig().stream.hls && /\.m3u8(?:[?#]|$)/i.test(src);
        stream.mse = getConfig().stream.mse && this.isMSE(media);
        stream.type = stream.hls ? "hls" : stream.mse ? "mse" : "native";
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
      if (ins.state === MEDIA_STATE.DRM && !EMEGuard.canRecover(ins)) {
        stream.state = StreamState.DRM_WAIT;
        return { ok: false, buffer };
      }
      stream.bufferAhead = buffer;
      if (buffer < THRESHOLDS.MIN_BUFFER_AHEAD && !ins.media.paused) {
        stream.state = StreamState.LOW_BUFFER;
        return { ok: false, buffer };
      }
      stream.state = StreamState.NORMAL;
      return { ok: true, buffer };
    },
    isMSE(media) {
      return typeof media.srcObject?.addSourceBuffer === "function" || (media.currentSrc || media.src || "").startsWith("blob:");
    }
  };
  var BufferPredictor = {
    _history: /* @__PURE__ */ new WeakMap(),
    clear(media) {
      this._history.delete(media);
    },
    sample(ins, buffer = StreamEngine.bufferAhead(ins.media)) {
      let ring = this._history.get(ins.media);
      if (!ring) {
        ring = new RingHistory(LIMITS.BUFFER_PREDICTOR_SAMPLES);
        this._history.set(ins.media, ring);
      }
      ring.push({ buffer, time: Clock.mono() });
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
      return this.low(ins, buffer);
    },
    low(ins, buffer) {
      return buffer < LIMITS.BUFFER_PREDICTOR_LOW && this.velocity(ins) < 0;
    }
  };
  var HLSShield = {
    isMSE(media) {
      return StreamEngine.isMSE(media);
    },
    attach(instance) {
      const cfg = getConfig();
      instance._hlsActive = cfg.hls.enabled && cfg.stream.hls && cfg.stream.mse && this.isMSE(instance.media);
      if (instance._hlsActive) this.resetProgress(instance);
    },
    detach(instance) {
      instance._hlsActive = false;
    },
    resetProgress(instance) {
      instance._hlsNoProgress = 0;
      instance._hlsLastTime = instance.media.currentTime;
    },
    buffer(media) {
      return StreamEngine.bufferAhead(media);
    },
    check(instance) {
      const cfg = getConfig();
      const media = instance.media;
      if (media.paused || media.ended || !media.isConnected) {
        this.detach(instance);
        return;
      }
      if (instance.userPaused || !instance._hlsActive || instance.recovering || media.seeking) return;
      if (instance._hlsNoProgress >= LIMITS.HLS_MAX_SCHEDULE_COUNT) {
        this.detach(instance);
        return;
      }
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
        if (typeof MediaSource !== "undefined" && media.srcObject instanceof MediaSource && media.srcObject.readyState === "ended") {
          media.currentTime += cfg.hls.nudge;
        }
      } catch (e) {
        Logger.trace("HLS nudge", e);
      }
    }
  };
  var EMEGuard = {
    bind(instance) {
      const enabled = () => getConfig().eme.enabled && getConfig().stream.eme;
      const media = instance.media;
      const opts = { capture: true, signal: instance.ac.signal };
      media.addEventListener("encrypted", () => {
        if (!enabled() || instance.state === MEDIA_STATE.DESTROYED) return;
        const stream = StreamEngine.get(media);
        if (stream) {
          stream.state = StreamState.DRM_WAIT;
          stream.eme = true;
        }
        StateMachine.transition(instance, MEDIA_STATE.DRM, REASONS.ENCRYPTED);
      }, opts);
      media.addEventListener("waitingforkey", () => {
        if (!enabled() || instance.state === MEDIA_STATE.DESTROYED) return;
        StateMachine.transition(instance, MEDIA_STATE.DRM, REASONS.WAITING_KEY);
      }, opts);
      media.addEventListener("keyadded", () => {
        if (!enabled() || instance.state === MEDIA_STATE.DESTROYED) return;
        if (media.paused && !instance.userPaused)
          enqueueRecovery(instance, RecoveryReason.DRM);
      }, opts);
    },
    canRecover(instance) {
      if (!getConfig().eme.enabled || !getConfig().stream.eme || instance.state !== MEDIA_STATE.DRM) return true;
      return instance.media.readyState >= THRESHOLDS.READY_STATE_MIN;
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
      source: media.srcObject || media.currentSrc || media.src || "",
      attempts: 0,
      played: false,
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
    matches(media) {
      const { blacklist, whitelist } = getConfig().filters;
      const src = media.currentSrc || media.src || "";
      const matches = (pattern) => SafeRegex.test(pattern, src) || Utils.safeSilent(() => media.matches(pattern)).value;
      return (!whitelist.length || whitelist.some(matches)) && !blacklist.some(matches);
    },
    add(media) {
      if (APS.destroyed || !Utils.isMedia(media) || !isAttached(media) || MediaStore.get(media)) return;
      if (MediaStore.size >= getConfig().filters.maxManaged || !this.matches(media)) return;
      const instance = createMediaInstance(media);
      const id = MediaStore.add(media, instance);
      if (id === null) return;
      StateMachine.transition(instance, MEDIA_STATE.IDLE, REASONS.REGISTER);
      this._bind(media, instance);
      if (!media.paused && !media.ended) this._play(instance);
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
      UserIntent.forget(media);
      StateMachine.cleanupInstance(ins);
      RecoveryThrottle.reset(media);
      StreamEngine.forget(media);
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
      const handler = (event) => {
        if (instance.state === MEDIA_STATE.DESTROYED) return;
        const fn = this._handlers[event.type];
        if (fn) fn(instance);
      };
      for (const type of Object.keys(this._handlers)) media.addEventListener(type, handler, opts);
    },
    _play(ins) {
      if (ins.state === MEDIA_STATE.PLAYING && ins.played && !ins.userPaused) return;
      ins.lastPlay = ins.lastProgress = Clock.wall();
      ins._watchTime = ins.lastTime = ins.media.currentTime || 0;
      ins.userPaused = ins._allowPause = false;
      ins.played = true;
      ins.metrics.playCount++;
      clearTimeout(ins._emptiedTimer);
      if (!ins.recovering) {
        ins.attempts = ins.recoveryLevel = ins.escalateCount = 0;
        RecoveryThrottle.reset(ins.media);
      }
      StateMachine.transition(ins, MEDIA_STATE.PLAYING, REASONS.NATIVE_PLAY);
      IntentEngine.recordPlay(ins);
      ScoringPipeline.scheduleFullEval();
    },
    _pause(ins) {
      const { media } = ins;
      if (ins._reloading || media.ended || !media.paused) return;
      if (ins._allowPause) {
        ins._allowPause = false;
        StateMachine.transition(ins, MEDIA_STATE.IDLE, "site-pause");
        IntentEngine.markDirty(ins);
        return;
      }
      ins.lastPause = Clock.wall();
      ins.metrics.pauseCount++;
      const deliberate = ins.userPaused || UserIntent.lastMedia === media && UserIntent.recent();
      if (deliberate || UserIntent.isIntentionalPause(media)) {
        if (deliberate) UserIntent.recordPause(media);
        StateMachine.transition(
          ins,
          MEDIA_STATE.PAUSED_USER,
          deliberate ? REASONS.USER : REASONS.MULTI_PAUSE_GUARD
        );
      } else if (ins.played) {
        StateMachine.transition(ins, MEDIA_STATE.PAUSED_AUTO, REASONS.AUTO);
        if (ins.state === MEDIA_STATE.PAUSED_AUTO) RecoveryDispatcher.schedulePause(ins);
      }
      IntentEngine.markDirty(ins);
    },
    _source(ins, emptied = false) {
      const { media } = ins;
      if (ins._reloading) return;
      const source = media.srcObject || media.currentSrc || media.src || "";
      if (!emptied && source === ins.source) return;
      clearTimeout(ins._emptiedTimer);
      const replacing = emptied || ins.source && source !== ins.source;
      ins.source = source;
      if (replacing) {
        RecoveryDispatcher.cancel(media);
        RecoveryThrottle.reset(media);
        HLSShield.detach(ins);
        Native.restoreMute(ins);
        ins.attempts = ins.recoveryLevel = ins.escalateCount = 0;
        ins.userPaused = ins._allowPause = false;
        ins.created = ins.lastProgress = Clock.wall();
        ins.lastInteraction = 0;
        UserIntent.forget(media);
        ins.lastPause = ins.lastPlay = 0;
        ins._watchTime = ins.lastTime = media.currentTime || 0;
        ins.played = !media.paused && !media.ended;
        IntentEngine.resetMedia(ins);
        StateMachine.transition(ins, ins.played ? MEDIA_STATE.PLAYING : MEDIA_STATE.IDLE, "source-changed");
        ScoringPipeline.scheduleFullEval();
      }
      StreamEngine.forget(media);
      StreamEngine.register(ins);
      if (ins.played) HLSShield.attach(ins);
      if (!emptied && !MediaRegistry.matches(media)) MediaRegistry.remove(media);
    },
    _handlers: {
      loadstart(ins) {
        MediaRegistry._source(ins);
      },
      loadedmetadata(ins) {
        MediaRegistry._source(ins);
      },
      play(ins) {
        MediaRegistry._play(ins);
      },
      playing(ins) {
        if (ins.media.paused || ins.userPaused) return;
        ins.lastProgress = Clock.wall();
        ins.played = true;
        StateMachine.transition(ins, MEDIA_STATE.PLAYING, REASONS.PLAYING);
        IntentEngine.markDirty(ins);
      },
      pause(ins) {
        MediaRegistry._pause(ins);
      },
      waiting(ins) {
        if (!ins.media.paused) StateMachine.transition(ins, MEDIA_STATE.BUFFERING, REASONS.BUFFERING);
      },
      stalled(ins) {
        if (!ins.media.paused) StateMachine.transition(ins, MEDIA_STATE.STALLED, REASONS.STALLED);
      },
      ended(ins) {
        StateMachine.transition(ins, MEDIA_STATE.ENDED, REASONS.ENDED);
        ScoringPipeline.scheduleFullEval();
      },
      timeupdate(ins) {
        const time = ins.media.currentTime;
        if (Math.abs(time - ins.lastTime) <= TIMING.TIMEUPDATE_EPSILON) return;
        ins.lastTime = time;
        ins.lastProgress = Clock.wall();
        IntentEngine.markDirty(ins);
      },
      seeked(ins) {
        ins.lastProgress = Clock.wall();
        BufferPredictor.clear(ins.media);
        IntentEngine.markDirty(ins);
      },
      volumechange(ins) {
        IntentEngine.markDirty(ins);
        ScoringPipeline.evaluateIncremental();
      },
      emptied(ins) {
        if (ins._reloading) return;
        const { media } = ins;
        const grace = getConfig().timing.emptiedGrace * (StreamEngine.get(media)?.mse ? LIMITS.MSE_EMPTIED_GRACE_MULT : 1);
        MediaRegistry._source(ins, true);
        if (ins.ac.signal.aborted) return;
        ins._emptiedTimer = setTimeout(() => {
          ins._emptiedTimer = null;
          if (!ins._reloading && !media.error && !media.src && !media.currentSrc && !media.srcObject)
            MediaRegistry.remove(media);
        }, grace);
      },
      error(ins) {
        if (ins._reloading || !ins.media.error) return;
        ins.metrics.errorCount++;
        StateMachine.transition(ins, MEDIA_STATE.ERROR, REASONS.MEDIA_ERROR);
      },
      pointerdown(ins) {
        UserIntent.mark(ins.media);
        ins.lastInteraction = Clock.wall();
        IntentEngine.markDirty(ins);
      }
    }
  };

  // src/discovery.js
  function capturePlay(event) {
    if (Utils.isMedia(event.target) && !MediaStore.get(event.target)) MediaRegistry.add(event.target);
  }
  var mutations = { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] };
  var ShadowObserver = {
    _roots: /* @__PURE__ */ new Map(),
    _visited: /* @__PURE__ */ new WeakSet(),
    watchHosts(doc) {
      if (!getConfig().scanner.shadow) return;
      const proto = doc.defaultView?.Element?.prototype;
      const attach = proto?.attachShadow;
      if (!attach) return;
      return Utils.safeSilent(() => patchProperty(proto, "attachShadow", {
        writable: true,
        value: function attachShadow(...args) {
          const root = Reflect.apply(attach, this, args);
          if (root.mode === "open" && this.isConnected && !APS.destroyed) {
            Utils.safeSilent(() => {
              let depth = 1;
              for (let parent = this.getRootNode(); parent.host; parent = parent.host.getRootNode())
                depth++;
              if (depth <= getConfig().shadow.maxDepth) {
                ShadowObserver.observe(root, depth);
                if (root.childElementCount) MediaScanner.scan(root, false, depth);
              }
            });
          }
          return root;
        }
      })).value;
    },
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
      observer.observe(root, mutations);
      root.addEventListener?.("play", capturePlay, true);
      this._roots.set(root, observer);
    },
    disconnect(root) {
      root.removeEventListener?.("play", capturePlay, true);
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
      for (const root of this._roots.keys()) this.disconnect(root);
      this.invalidateAll();
    }
  };
  var FrameBridge = {
    _frames: /* @__PURE__ */ new Map(),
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
          entry.restoreHosts = ShadowObserver.watchHosts(doc);
          entry.controller = new AbortController();
          observeUserIntent(doc, entry.controller.signal);
          doc.addEventListener("play", capturePlay, { capture: true, signal: entry.controller.signal });
          entry.observer = new MutationObserver((records) => DOMObserver.collect(records, 0));
          entry.observer.observe(doc, mutations);
        }
        MediaScanner.scan(doc, force);
        return;
      }
    },
    _disconnectDocument(entry) {
      entry.controller?.abort();
      Utils.safeSilent(() => entry.restoreHosts?.());
      entry.restoreHosts = null;
      entry.observer?.disconnect();
      entry.doc = entry.controller = entry.observer = null;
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
        const now = Clock.mono();
        if (!force && now - this._lastFullScan < cfg.scanner.throttle) return;
        this._lastFullScan = now;
        if (force) ShadowObserver.invalidateAll();
      }
      this.queue(root, depth, force);
      this.drain();
    },
    queue(root, depth, force = false) {
      this._roots.set(root, { depth, force: force || !!this._roots.get(root)?.force });
    },
    drain() {
      if (!this._running && this._timer === null && this._roots.size) this._drain();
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
      this.queue(root, depth + 1, force);
    },
    _start(root, { depth, force }, cfg) {
      if (root.nodeType === 1) {
        if (!isAttached(root)) return;
        this._visit(root, force);
      } else if (root.host && !isAttached(root.host)) return;
      const shadow = cfg.scanner.shadow && depth < cfg.shadow.maxDepth;
      if (shadow) this._shadow(root, depth, force);
      if (!root.childElementCount) return;
      const doc = root.ownerDocument || root;
      const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      this._walks.push({ walker, depth, force, shadow });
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
            const { walker, depth, force, shadow } = this._walks.at(-1);
            const node = walker.nextNode();
            if (!node) this._walks.pop();
            else {
              if (node.localName === "video" || node.localName === "audio" || node.localName === "iframe")
                this._visit(node, force);
              if (shadow) this._shadow(node, depth, force);
            }
          }
          nodes++;
          if (nodes % 32 === 0 && Clock.mono() - started >= LIMITS.SCHEDULER_TICK_BUDGET_MS) break;
        }
        let remaining = cfg.scanner.chunk;
        for (const media of this._media) {
          this._media.delete(media);
          if (MediaStore.size >= cfg.filters.maxManaged) {
            this._media.clear();
            break;
          }
          Utils.safe(() => MediaRegistry.add(media), "register media");
          if (--remaining <= 0 || Clock.mono() - started >= LIMITS.SCHEDULER_TICK_BUDGET_MS) break;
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
      this._restoreHosts = ShadowObserver.watchHosts(document);
      this._observer = new MutationObserver((records) => this.collect(records, 0));
      this._observer.observe(document, mutations);
      document.addEventListener("play", capturePlay, true);
    },
    collect(records, depth) {
      if (APS.destroyed || this._overflow) return;
      for (const record of records) {
        if (record.type === "attributes") {
          const node = record.target.localName === "source" ? record.target.parentElement : record.target;
          if (Utils.isMedia(node) && !MediaStore.get(node)) this._added.set(node, depth);
          continue;
        }
        if (record.removedNodes.length) this._removed = true;
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.localName === "source" && Utils.isMedia(node.parentElement))
            this._added.set(node.parentElement, depth);
          else this._added.set(node, depth);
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
    reconfigure() {
      this.stop();
      for (const { media } of MediaStore.list()) {
        if (!getConfig().scanner.iframe && media.ownerDocument !== document || !getConfig().scanner.shadow && media.getRootNode()?.host) MediaRegistry.remove(media);
      }
      this.start();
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
        if (!parent) MediaScanner.queue(node, depth);
      }
      MediaScanner.drain();
      this._added.clear();
      this._removed = this._overflow = false;
    },
    stop() {
      clearTimeout(this._timer);
      this._timer = null;
      if (this._observer) document.removeEventListener("play", capturePlay, true);
      this._observer?.disconnect();
      Utils.safeSilent(() => this._restoreHosts?.());
      this._restoreHosts = null;
      this._observer = null;
      this._added.clear();
      this._removed = this._overflow = false;
      MediaScanner.stop();
      ShadowObserver.reset();
      FrameBridge.prune(true);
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
    _visible: true,
    _hasMedia: false,
    _active: false,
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
    _eligible(task) {
      return !task.paused && (!task.mediaOnly || this._hasMedia) && (!task.activeOnly || this._active) && !(this._visible ? task.foregroundSkip : task.backgroundSkip);
    },
    setActivity(hasMedia, active) {
      if (hasMedia === this._hasMedia && active === this._active) return;
      const scan = this._taskMap.get("scan");
      if (scan && hasMedia !== this._hasMedia) scan.nextRun = Clock.mono() + this._interval(scan);
      this._hasMedia = hasMedia;
      this._active = active;
      this._rebuildHeap();
      this._ensureRunning();
    },
    _rebuildHeap() {
      this._heap = [...this._taskMap.values()].filter((task) => this._eligible(task) && task !== this._current);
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
        mediaOnly: !!opts.mediaOnly,
        activeOnly: !!opts.activeOnly
      };
      task.nextRun = Clock.mono() + this._interval(task);
      this._taskMap.set(id, task);
      if (this._eligible(task)) this._heapPush(task);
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
    onVisibilityChange(visible) {
      if (this._visible === visible) return;
      this._visible = visible;
      this._stopLoop();
      this._rebuildHeap();
      this._ensureRunning();
    },
    // Measure two adjacent animation frames occasionally. Sleeping between
    // deadlines must never be interpreted as a slow frame.
    sampleFPS() {
      if (this._sampleId !== null || !getConfig().scheduler.fps || !Utils.visible()) return;
      this._sampleId = requestAnimationFrame((start2) => {
        this._sampleId = requestAnimationFrame((end) => {
          this._sampleId = null;
          const delta = end - start2;
          if (delta <= 0 || delta >= 500) return;
          const alpha = TIMING.FPS_EMA_ALPHA;
          this._frameDelta = this._frameDelta * alpha + delta * (1 - alpha);
          PerfState.fps = Math.round(1e3 / this._frameDelta);
          PerfState.cpuLoad = clamp01((this._frameDelta - TIMING.FRAME_BUDGET_MS) / 100);
        });
      });
    },
    _runTask(task, now, telemetryEnabled) {
      try {
        const start2 = telemetryEnabled ? Clock.mono() : 0;
        task.fn(now);
        task.errorCount = 0;
        if (telemetryEnabled) {
          const elapsed = Clock.mono() - start2;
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
          if (this._isCurrent(task)) this.unregister(task.id);
        }
      }
    },
    _tick(now) {
      if (this._taskMap.size === 0) return;
      const cfg = getConfig();
      const t0 = Clock.mono();
      const telemetryEnabled = cfg.telemetry.enabled;
      const vis = Utils.visible();
      const bgMult = cfg.perf.adaptive ? vis ? cfg.perf.foregroundMultiplier : cfg.perf.backgroundMultiplier : 1;
      const cpuMult = cfg.scheduler.adaptive && cfg.scheduler.fps && PerfState.cpuLoad > cfg.scheduler.highLoadThreshold ? 2 : 1;
      const budgetMs = vis ? LIMITS.SCHEDULER_TICK_BUDGET_MS : LIMITS.SCHEDULER_TICK_BUDGET_MS * 2;
      while (!this._paused && this._heap.length > 0 && this._heap[0].nextRun <= now) {
        const task = this._heapPop();
        if (!task) break;
        this._current = task;
        try {
          this._runTask(task, now, telemetryEnabled);
        } finally {
          this._current = null;
        }
        if (!this._eligible(task) || !this._isCurrent(task)) continue;
        const boosted = task.critical && cfg.scheduler.priorityBoost;
        const scale = cfg.scheduler.adaptive ? this.scale : 1;
        const multiplier = boosted ? 1 : bgMult * cpuMult * scale;
        task.nextRun = now + Math.min(2147483647, this._interval(task) * multiplier);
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
      const wakeAt = due;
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
      this._active = this._hasMedia = false;
    },
    destroy() {
      this.stop();
    },
    get tasks() {
      return this._taskMap;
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
      release("overlays", () => OverlayCleaner.restore());
      release("learning", () => LearningEngine.flush());
      release("plugins", () => PluginLifecycle.disposeAll());
      release("modules", () => ModuleRegistry.disposeAll());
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
    measure() {
      Scheduler.sampleFPS();
      this.samples.push(PerfState.fps);
      const fps = this.samples.reduce((sum, value) => sum + value, 0) / this.samples.length;
      const high = fps < THRESHOLDS.FPS_HIGH_LOAD;
      const medium = fps < THRESHOLDS.FPS_MEDIUM_LOAD;
      PerfState.cpu = high ? "high" : medium ? "medium" : "normal";
      Scheduler.scale = high ? THRESHOLDS.SCHEDULER_SCALE_HIGH : medium ? THRESHOLDS.SCHEDULER_SCALE_MEDIUM : THRESHOLDS.SCHEDULER_SCALE_NORMAL;
    }
  };
  var RuntimeMonitor = {
    stats: { registered: 0, recoveries: 0, success: 0, failed: 0, errors: 0, escalations: 0 },
    init() {
      EventBus.on(APS_EVENTS.INSTANCE_ADDED, () => {
        this.stats.registered++;
      });
      EventBus.on(APS_EVENTS.RECOVERY_SUCCESS, () => {
        this.stats.success++;
      });
      EventBus.on(APS_EVENTS.RECOVERY_FAILED, () => {
        this.stats.failed++;
      });
      EventBus.on(APS_EVENTS.STATE_CHANGE, ({ to }) => {
        if (to === MEDIA_STATE.RECOVERING) this.stats.recoveries++;
      });
      EventBus.on(APS_EVENTS.RECOVERY_ESCALATE, () => {
        this.stats.escalations++;
      });
    },
    sampleHealth() {
      if (!Telemetry.enabled) return;
      Telemetry.push({
        type: "health",
        fps: PerfState.fps,
        cpu: PerfState.cpu,
        mediaCount: MediaStore.size,
        errors: RuntimeState.errors,
        lifecycle: APS.lifecycle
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
    rebuild() {
      const custom = this._strategies.filter((strategy) => !strategy.builtin);
      const chain = new Set(getConfig().recovery.strategyChain);
      const escalation = new Set(Object.values(ESCALATION_MAP));
      const names = /* @__PURE__ */ new Set([...chain, ...Object.keys(STRATEGY_DEFINITIONS)]);
      this._strategies = custom;
      for (const name of names) {
        if (!Object.hasOwn(STRATEGY_DEFINITIONS, name) || custom.some((s) => s.name === name)) continue;
        if (escalation.has(name) && !chain.has(name)) continue;
        const { fn, opts } = STRATEGY_DEFINITIONS[name];
        const priority = chain.has(name) ? opts.priority : Math.max(1, opts.priority - THRESHOLDS.STRATEGY_FALLBACK_PRIORITY_PENALTY);
        this._strategies.push({ name, fn, ...opts, priority, effectivePriority: priority, builtin: true });
      }
      this._sort();
    },
    register(name, fn, { priority = 0, condition = null } = {}) {
      if (typeof name !== "string" || !name.trim() || name.length > 100 || typeof fn !== "function" || !Number.isFinite(priority) || condition !== null && typeof condition !== "function")
        throw new TypeError("Invalid recovery strategy");
      this.unregister(name);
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
      opts: { priority: 70, condition: (ins) => getConfig().recovery.mutedFallback && !ins.media.muted }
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
        if (!src || !media.getAttribute("src") || media.srcObject || StreamEngine.isMSE(media)) return false;
        const position = media.currentTime;
        token?.throwIfCancel();
        ins._reloading = true;
        try {
          media.removeAttribute("src");
          await Utils.sleep(TIMING.HARD_RELOAD_CLEAR_WAIT, token);
          if (media.getAttribute("src") || media.srcObject) return false;
          media.src = src;
          token?.throwIfCancel();
          Native.safeLoad(media);
          await Utils.sleep(TIMING.HARD_RELOAD_LOAD_WAIT, token);
          token?.throwIfCancel();
          if (media.srcObject || media.src !== src) return false;
          if (position > 0) Utils.safeSilent(() => {
            media.currentTime = position;
          });
        } finally {
          ins._reloading = false;
        }
        return tryPlay(ins, token);
      },
      opts: {
        priority: 30,
        condition: ({ media }) => !media.srcObject && !!media.getAttribute("src") && !StreamEngine.isMSE(media)
      }
    }
  };
  var RecoveryPlanner = {
    plan(reason) {
      const cfg = getConfig();
      let base = cfg.recovery.delay;
      if (reason === RecoveryReason.BUFFER_LOW || reason === RecoveryReason.BUFFER) base = 800;
      if (reason === RecoveryReason.NETWORK || reason === RecoveryReason.ERROR) base = 1200;
      if (reason === RecoveryReason.DRM) base = 2e3;
      if (reason === RecoveryReason.MSE_ERROR) base = 1e3;
      if (reason === RecoveryReason.STALL) base = 600;
      const conf = LearningEngine.confidence(location.hostname, reason);
      if (conf < THRESHOLDS.VERY_LOW_CONFIDENCE) base *= 2;
      return { reason, delay: base };
    }
  };

  // src/recovery.js
  var RecoveryEngine = {
    // Admission runs before taking a slot, charging the budget or changing state.
    eligible(ins, reason) {
      if (!ins?.media || !this._canContinue(ins) || !RuntimeState.online || ins.media.seeking || !EMEGuard.canRecover(ins)) return false;
      if (ins.played === false || ins.state === MEDIA_STATE.FAILED) return false;
      const cfg = getConfig();
      if (ins.media.ended) {
        if (!cfg.recovery.recoverEnded || !Number.isFinite(ins.media.duration)) return false;
      } else if (ins.score < cfg.intent.minThreshold) {
        if (!ins.played || IntentEngine.score(ins, cfg) < cfg.intent.minThreshold) return false;
      }
      return LearningEngine.shouldRecover(location.hostname, reason);
    },
    async recover(instance, reason = RecoveryReason.UNKNOWN) {
      const media = instance?.media;
      if (!instance || !media) return false;
      if (!this.eligible(instance, reason)) return false;
      if (RecoveryDispatcher.hasAttempt(media)) return false;
      if (!RecoveryThrottle.canAttempt(media)) return false;
      instance.recovering = true;
      instance._recoveryReason = reason;
      instance.metrics.recoverCount++;
      RecoveryThrottle.recordAttempt(media);
      const token = new CancellationToken();
      RecoveryDispatcher.track(media, token);
      const cfg = getConfig();
      const startedAt = Clock.mono();
      let timedOut = false;
      const abort = () => token.cancel();
      instance.ac?.signal.addEventListener("abort", abort, { once: true });
      if (instance.ac?.signal.aborted) token.cancel();
      const guard = setTimeout(() => {
        timedOut = true;
        token.cancel();
      }, Math.min(cfg.recovery.timeout, cfg.recovery.recoveringTimeout));
      try {
        return await token.run(() => this._doRecover(instance, reason, token, startedAt));
      } catch (error) {
        if (error?.code !== "E_CANCELLED") throw error;
        if (timedOut && this._canContinue(instance))
          return this._finish(instance, reason, null, startedAt, true);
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
    _prepareRecovery(ins) {
      if (ins.media.ended) {
        if (!getConfig().recovery.recoverEnded) return false;
        ins.media.currentTime = Math.max(0, ins.media.duration - TIMING.RECOVER_ENDED_SEEK);
        StateMachine.transition(ins, MEDIA_STATE.IDLE, REASONS.RECOVER_ENDED);
      }
      return true;
    },
    async _doRecover(ins, reason, token, startedAt) {
      if (!this._prepareRecovery(ins)) return false;
      const cfg = getConfig().recovery;
      const maxRetry = SitePluginRegistry.config.retry ?? cfg.retry;
      const chain = RecoveryStrategyRegistry.chain().slice();
      const delay = RecoveryPlanner.plan(reason).delay;
      StateMachine.transition(ins, MEDIA_STATE.RECOVERING, REASONS.RECOVERY_PREFIX + reason);
      ins.attempts = (ins.attempts || 0) + 1;
      if (delay > 0) await Utils.sleep(delay, token);
      if (!this._canContinue(ins, token)) return false;
      if (!ins.media.paused && (reason === RecoveryReason.AUTO_PAUSE || reason === RecoveryReason.BACKGROUND))
        return this._finish(ins, reason, "resumed", startedAt);
      let result = await this._serialPhase(chain, ins, reason, token);
      if (!result && ins.attempts >= maxRetry && this._canContinue(ins, token))
        result = await this._escalate(ins, reason, token, new Set(chain.map((entry) => entry.name)));
      if (!this._canContinue(ins, token)) return false;
      return this._finish(ins, reason, result?.strategy, startedAt);
    },
    async _serialPhase(candidates, ins, reason, token) {
      for (const entry of candidates) {
        if (!this._canContinue(ins, token)) break;
        if (entry.condition && !Utils.safeSilent(() => entry.condition(ins, reason)).value) continue;
        const media = ins.media;
        let success = false;
        try {
          const played = await token.run(() => entry.fn(ins, reason, token));
          if (played === true && this._canContinue(ins, token)) {
            const position = media.currentTime;
            const delay = getConfig().recovery.verifyDelay;
            if (delay) await Utils.sleep(delay, token);
            const stalled = reason === RecoveryReason.STALL || reason === RecoveryReason.BUFFER;
            success = !media.paused && !media.ended && (!stalled || !delay || media.currentTime !== position);
          }
        } catch (error) {
          if (!token.cancelled) Logger.trace("Strategy declined", entry.name, error);
        }
        if (!this._canContinue(ins, token)) break;
        LearningEngine.recordStrategy(location.hostname, entry.name, success);
        if (success) return { strategy: entry.name };
      }
      return null;
    },
    async _escalate(ins, reason, token, attempted) {
      const limit = Math.min(getConfig().recovery.maxLevel, RecoveryLevel.HARD);
      for (let level = RecoveryLevel.BUFFER; level <= limit; level++) {
        if (!this._canContinue(ins, token)) break;
        const name = ESCALATION_MAP[level];
        if (attempted.has(name)) continue;
        const { fn, opts } = STRATEGY_DEFINITIONS[name];
        if (opts.condition && !opts.condition(ins, reason)) continue;
        const from = ins.recoveryLevel || RecoveryLevel.SOFT;
        ins.recoveryLevel = level;
        ins.escalateCount++;
        ins.metrics.escalateCount++;
        EventBus.emit(APS_EVENTS.RECOVERY_ESCALATE, { instance: ins, from, to: level });
        const result = await this._serialPhase([{ name, fn }], ins, reason, token);
        if (result) return result;
      }
      return null;
    },
    _finish(ins, reason, strategy, startedAt, timeout = false) {
      const success = !!strategy;
      const ms = Clock.mono() - startedAt;
      Telemetry.recordRecoveryTime(ms);
      LearningEngine.record(location.hostname, reason, success);
      if (success) {
        ins.attempts = ins.recoveryLevel = ins.escalateCount = 0;
        RecoveryThrottle.recordSuccess(ins.media);
        StateMachine.transition(ins, MEDIA_STATE.PLAYING, REASONS.RECOVERY_SUCCESS);
        PluginLifecycle.notifyResume(ins);
      } else {
        const exhausted = ins.attempts >= (SitePluginRegistry.config.retry ?? getConfig().recovery.retry);
        const next = exhausted && !timeout ? MEDIA_STATE.FAILED : ins.media.paused ? MEDIA_STATE.PAUSED_AUTO : MEDIA_STATE.STALLED;
        StateMachine.transition(ins, next, timeout ? REASONS.RECOVERY_TIMEOUT : REASONS.RECOVERY_FAILED);
      }
      if (!timeout) IntentEngine.adjust(ins, success);
      Telemetry.push({ type: success ? "recovery-ok" : "recovery-fail", reason, strategy, ms, timeout });
      EventBus.emit(success ? APS_EVENTS.RECOVERY_SUCCESS : APS_EVENTS.RECOVERY_FAILED, ins);
      return success;
    }
  };

  // src/console.js
  function mountDebugAPI(configureRuntime2, resetConfigPath2) {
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
          if (!Scheduler._eligible(t)) result.push({ id: t.id, interval: Scheduler._interval(t) });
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
        const willStall = BufferPredictor.low(ins, buffer);
        return { buffer: buffer.toFixed(2) + "s", velocity: velocity.toFixed(3) + " s/s", willStall };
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
        return StateMachine.timerCount;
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
        RecoveryStrategyRegistry.rebuild();
        return "Strategy chain rebuilt";
      },
      resyncClock() {
        Clock.resync();
        return "Clock resynced, drift: " + Clock.drift().toFixed(1) + "ms";
      },
      cancelRecovery(src) {
        let count2 = 0;
        for (const ins of MediaStore.list()) {
          if (!src || ins.media.currentSrc === src) {
            RecoveryEngine.cancelRecovery(ins.media);
            count2++;
          }
        }
        return count2 + " recoveries cancelled";
      },
      pruneCache() {
        RuntimeState.pruneCaches();
        return "Cache pruned, size: " + RuntimeState.cacheSize;
      },
      resetConfigPath(path) {
        resetConfigPath2(path);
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
      debug: Object.fromEntries(Object.entries(debugQueries).map(([name, query]) => [name, (...args) => structuredClone(query(...args))])),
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
    check(ins, cfg = getConfig().watchdog) {
      const m = ins.media;
      if (!cfg.enabled || ins.recovering || ins.userPaused || !m.isConnected || m.paused || m.ended || m.seeking || m.error) return;
      const now = Clock.wall();
      const { buffer } = StreamEngine.analyze(ins);
      const low = BufferPredictor.predict(ins, buffer);
      const moved = Math.abs(m.currentTime - (ins._watchTime ?? ins.lastTime)) > cfg.epsilon;
      ins._watchTime = m.currentTime;
      const buffered = m.readyState >= THRESHOLDS.READY_STATE_HAVE_FUTURE && buffer > THRESHOLDS.WATCHDOG_BUFFER_SAFE;
      if (moved) {
        ins.lastTime = m.currentTime;
        ins.lastProgress = now;
      }
      const timeout = ins.state === MEDIA_STATE.STALLED ? cfg.stall : cfg.timeout;
      if (now - ins.lastProgress >= timeout) {
        StateMachine.transition(ins, MEDIA_STATE.STALLED, REASONS.WATCHDOG);
        enqueueRecovery(ins, RecoveryReason.STALL);
        ins.lastProgress = now;
      } else if (low && !moved && !buffered && now - ins.lastProgress >= cfg.interval) {
        enqueueRecovery(ins, RecoveryReason.BUFFER_LOW);
      }
    },
    sweepAll() {
      const { watchdog } = getConfig();
      if (!watchdog.enabled) return;
      for (const ins of MediaStore.list()) this.check(ins, watchdog);
    }
  };

  // src/tasks.js
  function syncActivity() {
    if (APS.destroyed) return;
    const cfg = getConfig();
    const active = MediaStore.list().some((ins) => !ins.userPaused && !ins.media.error && ins.played && (ins.media.ended ? cfg.recovery.recoverEnded : !ins.media.paused || ins.state === MEDIA_STATE.RECOVERING || ins.state === MEDIA_STATE.PAUSED_AUTO));
    Scheduler.setActivity(MediaStore.size > 0, active);
    if (active && cfg.background.enabled && cfg.recovery.enabled) BackgroundShield.start();
    else if (BackgroundShield.active) BackgroundShield.stop();
    if (active) WakeLockManager.monitor();
    else {
      WakeLockManager.release();
      OverlayCleaner.restore();
    }
  }
  function sweep() {
    if (!getConfig().recovery.enabled) return;
    MediaStore.forEach((ins) => {
      const ended = ins.media.ended && getConfig().recovery.recoverEnded;
      if ((ended || ins.state === MEDIA_STATE.PAUSED_AUTO) && !RecoveryDispatcher.isInflight(ins.media))
        enqueueRecovery(ins, RecoveryReason.AUTO_PAUSE);
    });
  }
  function registerTasks() {
    const active = { activeOnly: true };
    const foreground = { activeOnly: true, backgroundSkip: true };
    const media = { mediaOnly: true, backgroundSkip: true };
    Scheduler.register(
      "scan",
      () => MediaScanner.scan(),
      () => MediaStore.size ? getConfig().scanner.interval : getConfig().scanner.idleInterval,
      1,
      { backgroundSkip: true }
    );
    Scheduler.register("cleanup", () => DOMObserver.prune(), () => getConfig().scanner.gcInterval, 2);
    Scheduler.register("watchdog", () => Watchdog.sweepAll(), () => getConfig().watchdog.interval, 10, active);
    Scheduler.register(
      "score-incremental",
      () => ScoringPipeline.evaluateIncremental(),
      CONST.SCORE_INCREMENTAL_INTERVAL,
      6,
      media
    );
    Scheduler.register("score-full", () => ScoringPipeline.evaluateFull(), CONST.SCORE_FULL_INTERVAL, 3, media);
    Scheduler.register(
      "recovery-sweep",
      sweep,
      () => SitePluginRegistry.config.interval || getConfig().recovery.interval,
      8,
      active
    );
    Scheduler.register(
      "strategy-reweight",
      () => RecoveryStrategyRegistry.reweight(),
      CONST.STRATEGY_REWEIGHT_INTERVAL,
      1,
      foreground
    );
    Scheduler.register("wake-monitor", () => WakeLockManager.monitor(), CONST.WAKE_MONITOR_INTERVAL, 3, foreground);
    Scheduler.register("stream-monitor", () => {
      if (getConfig().recovery.enabled)
        MediaStore.forEach((ins) => {
          if (ins._hlsActive) HLSShield.check(ins);
        });
    }, () => getConfig().hls.checkInterval, 5, active);
    Scheduler.register("cache-prune", () => RuntimeState.pruneCaches(), LIMITS.CACHE_PRUNE_INTERVAL, 0, media);
    Scheduler.register("performance", () => PerformanceMonitor.measure(), CONST.PERF_MONITOR_INTERVAL, 2, foreground);
    Scheduler.register("health", () => RuntimeMonitor.sampleHealth(), () => getConfig().health.interval, 0, active);
    Scheduler.register("utilities", () => {
      const { unlockScroll, hideOverlay } = getConfig().utility;
      if (unlockScroll) OverlayCleaner.unlockScroll();
      if (hideOverlay) OverlayCleaner.clean();
    }, CONST.UTILITY_CLEAN_INTERVAL, 1, foreground);
  }

  // src/settings.js
  function resizeHistories() {
    const { limits, intent } = getConfig();
    ActiveMedia.history = ActiveMedia.history.resize(intent.history);
    PauseAnalyzer._ring = PauseAnalyzer._ring.resize(limits.pauseLogLimit);
    MediaStore.forEach((ins) => {
      ins.historyRing = ins.historyRing.resize(limits.historyLength);
    });
  }
  function restoreSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(CONFIG_PERSIST_KEY));
      if (!saved) return;
      const result = ConfigValidator.validate(saved.overrides ?? saved);
      if (!result.ok) return Logger.warn("Ignored invalid settings", result.errors);
      ConfigStore.patch(result.value);
      resizeHistories();
    } catch (error) {
      Logger.trace("Settings unavailable", error);
    }
  }
  var intervals = {
    recovery: ["recovery-sweep"],
    watchdog: ["watchdog"],
    scanner: ["scan", "cleanup"],
    hls: ["stream-monitor"],
    health: ["health"]
  };
  function applyChange(previous, patch) {
    const next = getConfig();
    const changed = (key) => previous[key] !== next[key];
    if (changed("learning")) {
      LearningEngine.flush();
      LearningEngine.load();
    }
    if (changed("debug")) next.debug ? Assert.enable() : Assert.disable();
    if (changed("learning") || changed("intent")) IntentEngine.restoreWeights();
    if (changed("intent") || changed("limits")) resizeHistories();
    if (changed("telemetry")) Telemetry.resize();
    if (changed("strategy")) SitePluginRegistry.detect();
    if (previous.recovery.strategyChain !== next.recovery.strategyChain || changed("learning"))
      RecoveryStrategyRegistry.rebuild();
    if (previous.bridge.enabled !== next.bridge.enabled || previous.shield.fakeVisibility !== next.shield.fakeVisibility || previous.shield.fakeFocus !== next.shield.fakeFocus) {
      PageBridge.destroy();
      PageBridge.install();
      Utils.invalidateVisibility();
    }
    if (changed("stream") || changed("hls")) {
      MediaStore.forEach((ins) => {
        StreamEngine.detect(ins);
        HLSShield.attach(ins);
      });
    }
    if (changed("mediaSession")) MediaSessionAdapter.update(MediaStore.getActive());
    if (changed("background")) BackgroundShield.stop();
    if (changed("utility")) OverlayCleaner.restore();
    if (changed("filters")) {
      const players = MediaStore.list().slice().sort((a, b) => b.score - a.score);
      let kept = 0;
      for (const { media } of players)
        if (!MediaRegistry.matches(media) || ++kept > next.filters.maxManaged) MediaRegistry.remove(media);
    }
    if (changed("scanner") || changed("shadow")) DOMObserver.reconfigure();
    if (changed("filters") || changed("scanner") || changed("shadow")) MediaScanner.scan(document, true);
    if (!next.recovery.enabled) RecoveryDispatcher.cancelAll();
    else if (!previous.recovery.enabled) recoverAll();
    for (const [section, ids] of Object.entries(intervals))
      if (changed(section)) for (const id of ids) Scheduler.reschedule(id);
    syncActivity();
    if (MediaStore.size && (changed("intent") || changed("learning") || changed("filters")))
      ScoringPipeline.scheduleFullEval();
    EventBus.emit(APS_EVENTS.CONFIG_CHANGED, patch);
  }
  function resetConfigPath(path) {
    if (APS.destroyed || typeof path !== "string") return;
    const previous = getConfig();
    if (ConfigStore.resetPath(path) !== previous) applyChange(previous, { reset: path });
  }
  function configureRuntime(patch, { persist = false } = {}) {
    if (APS.destroyed) return { ok: false, errors: ["Runtime stopped"] };
    const result = ConfigValidator.validate(patch);
    if (!result.ok) return { ok: false, errors: result.errors };
    const previous = getConfig();
    ConfigStore.patch(result.value);
    applyChange(previous, result.value);
    if (persist) {
      try {
        localStorage.setItem(CONFIG_PERSIST_KEY, JSON.stringify({
          _schemaVersion: ConfigStore._schemaVersion,
          overrides: ConfigStore._overrides
        }));
      } catch {
        return { ok: false, errors: ["Applied in memory, storage unavailable"] };
      }
    }
    return { ok: true };
  }

  // src/startup.js
  function registerServices() {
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
  }
  function connectPlayers() {
    EventBus.on(APS_EVENTS.INSTANCE_ADDED, ({ instance }) => {
      Utils.safe(() => SitePluginRegistry.detectAdapter(instance), "adapter");
      Utils.safe(() => IntentEngine.observeMedia(instance.media), "observe");
      Utils.safe(() => PlaybackRateGuard.bind(instance), "rate");
      Utils.safe(() => EMEGuard.bind(instance), "eme");
      StreamEngine.register(instance);
      ScoringPipeline.scheduleFullEval(getConfig().timing.evaluateDelayAdd);
    });
    EventBus.on(APS_EVENTS.INSTANCE_REMOVED, ({ instance }) => {
      PageBridge.unveto(instance.media);
      SitePluginRegistry.forget(instance.media);
      if (APS.destroyed) return;
      IntentEngine.unobserveMedia(instance);
      syncActivity();
      ScoringPipeline.scheduleFullEval(getConfig().timing.evaluateDelayRemove);
    });
    EventBus.on(APS_EVENTS.ACTIVE_CHANGED, ({ old }) => {
      if (APS.destroyed) return;
      const previous = MediaStore.getById(old);
      const active = MediaStore.getActive();
      if (previous) PageBridge.unveto(previous.media);
      if (active) PageBridge.veto(active.media);
      MediaSessionAdapter.update(active);
    });
    EventBus.on(APS_EVENTS.STATE_CHANGE, ({ instance, to }) => {
      if (to === MEDIA_STATE.PLAYING || to === MEDIA_STATE.VERIFIED) {
        SitePluginRegistry.detectAdapter(instance);
        HLSShield.attach(instance);
      } else if (instance.media.paused) HLSShield.detach(instance);
      if (instance === MediaStore.getActive()) MediaSessionAdapter.update(instance);
      syncActivity();
    });
  }
  function connectPage() {
    const resume = () => {
      if (!MediaStore.size) return;
      PageScope.defer("resume", () => {
        recoverAll();
        RecoveryDispatcher.flush();
      }, TIMING.GLOBAL_RECOVER_DELAY);
    };
    const syncVisibility = () => {
      Utils.invalidateVisibility();
      RuntimeState.visible = Utils.visible();
      if (RuntimeState.visible) Clock.resync();
      Scheduler.onVisibilityChange(RuntimeState.visible);
      if (!RuntimeState.visible) WakeLockManager.release();
      else if (MediaStore.size) WakeLockManager.monitor();
    };
    PageScope.listen(document, "visibilitychange", syncVisibility);
    syncVisibility();
    VisibilityShield.init();
    EventBus.on(APS_EVENTS.PAGE_VISIBLE, resume);
    PageScope.listen(window, "pageshow", () => {
      syncVisibility();
      resume();
    });
    PageScope.listen(window, "focus", resume);
    PageScope.listen(document, "resume", resume);
    PageScope.listen(window, "online", () => {
      RuntimeState.online = true;
      EventBus.emit(APS_EVENTS.ONLINE_CHANGED, {});
      resume();
    });
    PageScope.listen(window, "offline", () => {
      RuntimeState.online = false;
      RecoveryDispatcher.cancelAll();
      EventBus.emit(APS_EVENTS.OFFLINE_CHANGED, {});
    });
    observeUserIntent(document, PageScope.signal);
    setupErrorIsolate();
  }
  function start() {
    if (APS.started || APS.destroyed || window.__APS23?.version) return;
    APS.started = RuntimeState.started = true;
    APS.lifecycle = APS_LIFECYCLE.BOOTING;
    if (!Native.init()) return Lifecycle.destroy();
    restoreSettings();
    if (getConfig().debug) Assert.enable();
    Telemetry.resize();
    registerServices();
    RecoveryDispatcher._executor = (instance, reason) => RecoveryEngine.recover(instance, reason);
    RecoveryDispatcher._admit = (instance, reason) => RecoveryEngine.eligible(instance, reason);
    const run = ModuleRegistry.start.bind(ModuleRegistry);
    run("page", connectPage);
    run("bridge", () => PageBridge.install());
    run("plugins", () => SitePluginRegistry.detect());
    run("learning", () => {
      LearningEngine.load();
      IntentEngine.restoreWeights();
    });
    run("strategies", () => RecoveryStrategyRegistry.rebuild());
    run("monitor", () => RuntimeMonitor.init());
    run("players", connectPlayers);
    run("scheduler", registerTasks, ["players", "strategies"]);
    run("intent", () => IntentEngine.initObserver());
    run("dom", () => DOMObserver.start(), ["players"]);
    run("scan", () => MediaScanner.scan(), ["players"]);
    run("console", () => mountDebugAPI(configureRuntime, resetConfigPath));
    if (APS.lifecycle === APS_LIFECYCLE.BOOTING) APS.lifecycle = APS_LIFECYCLE.READY;
    Telemetry.push({ type: "boot", version: APS.version });
    Logger.info("APS ready", SitePluginRegistry.activeName, APS.lifecycle);
  }
  function boot() {
    if (window !== window.top) return;
    PageScope.listen(window, "pagehide", (event) => {
      if (!event.persisted) Lifecycle.destroy();
    });
    if (document.documentElement) return start();
    const observer = new MutationObserver(() => {
      if (!document.documentElement) return;
      observer.disconnect();
      start();
    });
    PageScope.signal.addEventListener("abort", () => observer.disconnect(), { once: true });
    observer.observe(document, { childList: true });
  }

  // src/main.js
  boot();
})();
