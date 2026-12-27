import type { Timer } from '../core/model.ts';
import type { Weights, MediaInstance } from '../core/model.ts';
import { type Config, DEFAULTS, LIMITS, getConfig } from '../core/config.ts';
import { APS, CONST, Clock, MEDIA_STATE, RingHistory, clamp, clamp01 } from '../core/primitives.ts';
import { MediaStore } from '../core/events.ts';
import { LearningEngine } from '../recovery/learning.ts';
import { Logger } from '../core/runtime.ts';
import { UserIntent } from './state.ts';

type StyleResult = { hasPlayerClass: boolean; bestZ: number; depth: number };
const ScoreFunctions = {
    interaction(
        lastActionTs: number,
        lastInteractionTs: number,
        isLastMedia: boolean,
        now: number,
        decay: number
    ) {
        let s = 0;
        if (isLastMedia && lastActionTs) s = Math.max(s, clamp01((decay - (now - lastActionTs)) / decay));
        if (lastInteractionTs && now - lastInteractionTs < decay)
            s = Math.max(s, clamp01((decay - (now - lastInteractionTs)) / decay));
        return s;
    },
    audio(muted: boolean, volume: number) {
        return muted || volume === 0 ? 0 : clamp01(volume);
    },
    progress(currentTime: number, duration: number) {
        if (!duration || !isFinite(duration)) return CONST.NEUTRAL_CONFIDENCE;
        return Math.exp(-Math.pow((currentTime / duration - 0.5) / CONST.PROGRESS_GAUSS_SIGMA, 2));
    },
    duration(createdTs: number, now: number, maxMs = CONST.DURATION_SCORE_MAX_MS) {
        return clamp01((now - createdTs) / maxMs);
    },
    momentum(playTs: number, now: number) {
        return playTs ? Math.exp(-(now - playTs) / CONST.MOMENTUM_DECAY_MS) : 0;
    },
    visibility(ratio: number) {
        return clamp01(ratio);
    },
    container(hasPlayerClass: boolean, bestZ: number, depth: number) {
        let s = CONST.CONTAINER_BASE_SCORE;
        if (hasPlayerClass) s = Math.max(s, CONST.CONTAINER_PLAYER_CLASS_SCORE);
        s += clamp01(bestZ / CONST.CONTAINER_Z_DIVISOR) * CONST.CONTAINER_Z_WEIGHT;
        s += clamp01(depth / CONST.CONTAINER_DEPTH_DIVISOR) * CONST.CONTAINER_DEPTH_WEIGHT;
        return clamp01(s);
    },
    composite(w: Weights, factors: Weights) {
        let sum = 0;
        for (const k of Object.keys(w) as (keyof Weights)[])
            if (factors[k] !== undefined) sum += w[k] * factors[k];
        return sum;
    },
};

export const IntentEngine = {
    momentum: new WeakMap<HTMLMediaElement, number>(),
    _containerCache: new WeakMap<HTMLMediaElement, { score: number; _ts: number; pending: boolean }>(),
    _intersectionRatios: new WeakMap<Element, number>(),
    _observer: null as IntersectionObserver | null,
    _dirty: new Set<MediaInstance>(),
    _styleQueue: new Map<HTMLMediaElement, { node: Element; hasPlayerClass: boolean; depth: number }>(),
    _styleFrame: null as number | null,
    _rects: new WeakMap<HTMLMediaElement, { value: number; until: number }>(),
    _styleResults: new WeakMap<HTMLMediaElement, StyleResult>(),
    _factorScratch: {
        interaction: 0,
        visibility: 0,
        audio: 0,
        progress: 0,
        duration: 0,
        momentum: 0,
        container: 0,
    },
    defaultWeights: {
        interaction: 0.3,
        visibility: 0.18,
        audio: 0.12,
        progress: 0.12,
        duration: 0.1,
        momentum: 0.1,
        container: 0.08,
    },
    _weights: null as Weights | null,
    _lastAdjust: 0,
    get weights() {
        return this._weights || this.defaultWeights;
    },
    get dirtyCount() {
        return this._dirty.size;
    },
    setAdaptiveWeights(w: Weights) {
        this._weights = w;
    },
    resetWeights() {
        this._weights = null;
    },

    markDirty(ins: MediaInstance | undefined) {
        if (ins && ins.state !== MEDIA_STATE.DESTROYED) this._dirty.add(ins);
    },

    evaluateDirty(cfg?: Config) {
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
        if (this._observer || typeof IntersectionObserver === 'undefined') return;
        this._observer = new IntersectionObserver(
            (entries) => {
                for (const e of entries) {
                    this._intersectionRatios.set(e.target, e.intersectionRatio);
                    const ins = MediaStore.get(e.target as HTMLMediaElement);
                    if (ins) this.markDirty(ins);
                }
            },
            { threshold: [0, 0.25, 0.5, 0.75, 1] }
        );
    },

    observeMedia(media: HTMLMediaElement) {
        this.initObserver();
        if (this._observer && !this._intersectionRatios.has(media)) {
            this._intersectionRatios.set(media, 0);
            this._observer.observe(media);
        }
    },

    unobserveMedia(ins: MediaInstance) {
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

    resetMedia(ins: MediaInstance) {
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
        const keys = Object.keys(this.defaultWeights) as (keyof Weights)[];
        if (keys.every((key) => Number.isFinite(saved[key]) && saved[key] >= 0)) {
            const total = keys.reduce((sum, key) => sum + saved[key], 0);
            if (total > 0)
                this.setAdaptiveWeights(
                    Object.fromEntries(keys.map((key) => [key, saved[key] / total])) as Weights
                );
        }
    },

    recordPlay(ins: MediaInstance) {
        this.momentum.set(ins.media, Clock.wall());
        this.markDirty(ins);
    },

    score(ins: MediaInstance, cfg?: Config) {
        const m = ins.media;
        if (
            !m?.isConnected ||
            m.ended ||
            ins.state === MEDIA_STATE.DESTROYED ||
            (m.paused &&
                !ins.recovering &&
                ins.state !== MEDIA_STATE.PAUSED_AUTO &&
                ins.state !== MEDIA_STATE.PAUSED_USER)
        )
            return 0;
        return ScoreFunctions.composite(this.weights, this._factorScores(ins, cfg || getConfig()));
    },

    _visRatio(media: HTMLMediaElement) {
        const ratio = this._intersectionRatios.get(media);
        if (ratio !== undefined) return ratio;
        const cached = this._rects.get(media);
        const now = Clock.mono();
        if (cached && cached.until > now) return cached.value;
        try {
            const rect = media.getBoundingClientRect();
            const value =
                rect.width && rect.height
                    ? clamp01((rect.width * rect.height) / (innerWidth * innerHeight))
                    : 0;
            this._rects.set(media, { value, until: now + getConfig().limits.visibilityCacheTtl });
            return value;
        } catch {
            return 0;
        }
    },

    _hasPlayerToken(classList: DOMTokenList) {
        for (const cls of classList) {
            const lc = cls.toLowerCase();
            if (lc.includes('player') || lc.includes('video') || lc.includes('media')) return true;
        }
        return false;
    },

    _containerScore(media: HTMLMediaElement) {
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
            const score = ScoreFunctions.container(
                styleResult.hasPlayerClass,
                styleResult.bestZ,
                styleResult.depth
            );
            this._containerCache.set(media, { score, _ts: Clock.wall(), pending: false });
            return { score, provisional: false };
        }

        let hasPlayerClass = false,
            depth = 0,
            playerNode = null;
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
            Logger.trace('_containerScore walk', e);
        }

        if (playerNode) {
            this._enqueueStyleRead(media, playerNode, hasPlayerClass, depth);
            const score = ScoreFunctions.container(hasPlayerClass, 0, depth);
            this._containerCache.set(media, { score, _ts: Clock.wall(), pending: true });
            return { score, provisional: true };
        }

        const score = ScoreFunctions.container(false, 0, depth);
        this._containerCache.set(media, { score, _ts: Clock.wall(), pending: false });
        return { score, provisional: false };
    },

    _enqueueStyleRead(media: HTMLMediaElement, node: Element, hasPlayerClass: boolean, depth: number) {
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
                Logger.trace('_processStyleQueue', e);
            }
            this._styleResults.set(media, { hasPlayerClass, bestZ, depth });
            this._containerCache.delete(media);
            this.markDirty(MediaStore.get(media));
        }
        this._styleQueue.clear();
        if (this._dirty.size > 0) ScoringPipeline.evaluateIncremental();
    },

    _factorScores(ins: MediaInstance, cfg: Config) {
        const m = ins.media,
            now = Clock.wall();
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
        f.momentum = ScoreFunctions.momentum(this.momentum.get(m) ?? 0, now);
        const containerResult = this._containerScore(m);
        f.container = containerResult.score;
        return f;
    },

    adjust(ins: MediaInstance, success: boolean) {
        const cfg = getConfig();
        if (!cfg.intent.adaptiveWeight || !cfg.learning.enabled) return;
        const now = Clock.wall();
        if (now - this._lastAdjust < cfg.intent.adaptCooldown) return;
        this._lastAdjust = now;
        const scores = { ...this._factorScores(ins, cfg) };
        const factors = Object.keys(scores) as (keyof Weights)[];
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
        Logger.log('adaptive weights updated', w);
    },
};

export const ScoringPipeline = {
    _incrementalFrame: null as number | null,
    _fullFrame: null as number | null,
    _timer: undefined as Timer | undefined,

    scheduleFullEval(delay = 0) {
        if (APS.destroyed || this._fullFrame !== null) return;
        if (delay > 0 && this._timer !== undefined) return;
        this.cancelScheduled();
        const run = () => {
            this._timer = undefined;
            this._fullFrame = null;
            this.evaluateFull();
        };
        if (delay > 0) this._timer = setTimeout(run, delay);
        else this._fullFrame = requestAnimationFrame(run);
    },

    cancelScheduled() {
        clearTimeout(this._timer);
        if (this._fullFrame !== null) cancelAnimationFrame(this._fullFrame);
        if (this._incrementalFrame !== null) cancelAnimationFrame(this._incrementalFrame);
        this._timer = undefined;
        this._fullFrame = this._incrementalFrame = null;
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
        let best = null,
            bestScore = 0;
        for (const ins of MediaStore.list()) {
            if (ins.state === MEDIA_STATE.DESTROYED || ins.media.ended) continue;
            if (ins.score > bestScore || (ins === current && ins.score === bestScore)) {
                best = ins;
                bestScore = ins.score;
            }
        }
        this._setActive(best, bestScore);
    },

    _setActive(best: MediaInstance | null, bestScore: number) {
        const cfg = getConfig();
        const newId = best && bestScore >= cfg.intent.threshold ? best.id : null;
        const oldActive = MediaStore.getActive();
        if (newId !== (oldActive?.id ?? null)) {
            MediaStore.setActive(newId);
            ActiveMedia.history.push({
                from: oldActive?.media?.currentSrc || null,
                to: best?.media?.currentSrc || null,
                time: Clock.wall(),
            });
        }
    },
};

export const ActiveMedia = {
    history: new RingHistory<{ from: string | null; to: string | null; time: number }>(
        DEFAULTS.intent.history
    ),
    evaluate() {
        ScoringPipeline.evaluateFull();
    },
    isActive(media: HTMLMediaElement) {
        return MediaStore.getActive()?.media === media;
    },
};
