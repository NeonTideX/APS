import { PluginLifecycle, SitePluginRegistry } from './adapters.js';
import { LIMITS, getConfig } from './config.js';
import { APS, APSError, APS_EVENTS, CancellationToken, Clock, MEDIA_STATE, REASONS, THRESHOLDS, TIMING } from './core.js';
import { RecoveryDispatcher, RecoveryLevel, RecoveryReason, RecoveryThrottle } from './dispatch.js';
import { EventBus } from './events.js';
import { LearningEngine } from './learning.js';
import { MediaRegistry } from './playback.js';
import { Logger, Utils } from './runtime.js';
import { IntentEngine } from './scoring.js';
import { StateMachine } from './state.js';
import { ESCALATION_MAP, RecoveryPlanner, RecoveryStrategyRegistry, RetryStrategy, STRATEGY_DEFINITIONS } from './strategies.js';
import { EMEGuard, StreamEngine, StreamState } from './streams.js';
import { Telemetry } from './telemetry.js';

const FailureClassifier = {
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

const StrategyRouter = {
    route(ins, failure) {
        if (!failure)
            return { execute: false, strategy: 'none', priority: 0, reason: 'no-failure' };
        const cfg = getConfig();
        const intent = ins.score ?? 0;
        if (intent < cfg.intent.minThreshold)
            return { execute: false, strategy: 'low-intent', priority: 0, reason: 'intent-below-threshold' };
        if (ins.userPaused)
            return { execute: false, strategy: 'user-paused', priority: 0, reason: 'user-action' };
        if (failure.reason === RecoveryReason.DRM && ins.state === MEDIA_STATE.DRM) {
            const stream = StreamEngine.get(ins.media);
            if (stream?.eme && ins.media.readyState < THRESHOLDS.READY_STATE_MIN)
                return { execute: false, strategy: 'wait-drm', priority: 0, reason: 'drm-pending' };
        }
        if (failure.reason === RecoveryReason.DETACHED)
            return { execute: false, strategy: 'detached', priority: 0, reason: 'node-removed' };
        const conf = LearningEngine.confidence(location.hostname, failure.reason);
        if (conf < THRESHOLDS.LOW_CONFIDENCE_BLOCK)
            return { execute: false, strategy: 'low-confidence', priority: 0, reason: 'learning-reject' };
        const level = Math.min(
            failure.level + (ins.escalateCount > 2 ? 1 : 0), cfg.recovery.maxLevel);
        switch (level) {
            case RecoveryLevel.SOFT:   return { execute: true, strategy: 'soft-resume',     priority: 50, level, reason: failure.reason };
            case RecoveryLevel.BUFFER: return { execute: true, strategy: 'buffer-recover',  priority: 60, level, reason: failure.reason };
            case RecoveryLevel.STREAM: return { execute: true, strategy: 'stream-rebuild',  priority: 70, level, reason: failure.reason };
            case RecoveryLevel.PLAYER: return { execute: true, strategy: 'player-delegate', priority: 80, level, reason: failure.reason };
            case RecoveryLevel.HARD:   return { execute: true, strategy: 'hard-reload',     priority: 90, level, reason: failure.reason };
            default:                   return { execute: true, strategy: 'soft-resume',     priority: 50, level: RecoveryLevel.SOFT, reason: failure.reason };
        }
    }
};

export const RecoveryEngine = {
    attempts: new WeakMap(),
    async recover(instance, reason = RecoveryReason.UNKNOWN) {
        const media = instance?.media;
        if (!instance || !media) return false;
        if (!this._canContinue(instance)) return false;
        if (RecoveryDispatcher.hasAttempt(media)) return false;
        if (!RecoveryThrottle.canAttempt(media)) return false;

        const log = Logger.scope('recover:' + (media.currentSrc || '').slice(0, 60));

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
        instance.ac?.signal.addEventListener('abort', abort, { once: true });
        if (instance.ac?.signal.aborted) token.cancel();
        const guard = setTimeout(() => {
            timedOut = true;
            token.cancel();
        }, Math.min(cfg.recovery.timeout, cfg.recovery.recoveringTimeout));

        try {
            return await token.run(() => this._doRecover(instance, reason, token, log));
        } catch (error) {
            if (error?.code !== 'E_CANCELLED') throw error;
            if (timedOut && this._canContinue(instance))
                return this._finalizeRecovery(instance, reason, false, null, true, startedAt);
            return false;
        } finally {
            clearTimeout(guard);
            instance.ac?.signal.removeEventListener('abort', abort);
            token.cancel();
            if (RecoveryDispatcher.release(media, token)) {
                instance.recovering = false;
                instance._recoveryReason = null;
                if (!APS.destroyed && !instance.userPaused && !instance.ac?.signal.aborted &&
                    instance.state === MEDIA_STATE.RECOVERING) {
                    StateMachine.transition(instance, media.paused ? MEDIA_STATE.PAUSED_AUTO : MEDIA_STATE.PLAYING,
                        'recovery-cancelled');
                }
            }
        }
    },

    _canContinue(instance, token = null) {
        return !APS.destroyed && !token?.cancelled && !instance.ac?.signal.aborted && getConfig().recovery.enabled &&
            !instance.userPaused && instance.state !== MEDIA_STATE.DESTROYED &&
            instance.media.isConnected && !instance.media.error;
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
            const escalated = await this._escalate(instance, reason, t0, token, log);
            if (!this._canContinue(instance, token)) return false;
            if (escalated) return true;
            return this._finalizeRecovery(instance, reason, false, null, false, t0);
        }

        const { success, usedStrategy, rejected } =
            await this._executeStrategies(instance, reason, siteConfig, count, token, log);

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
            }, 'recover-ended-seek');
            StateMachine.transition(instance, MEDIA_STATE.IDLE, REASONS.RECOVER_ENDED);
        }
        if (!media.isConnected) { MediaRegistry.remove(media); return false; }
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
                log.debug('Router rejected:', decision.strategy, decision.reason);
                Telemetry.push({ type: 'recovery-rejected', strategy: decision.strategy, reason: decision.reason });
                return { success: false, usedStrategy: null, rejected: true };
            }
        }

        const plan = RecoveryPlanner.plan(instance, reason);
        if (plan.delay > 0) await Utils.sleep(plan.delay, token);
        if (token.cancelled)
            return { success: false, usedStrategy: null, rejected: false };

        // Snapshot the chain; runtime registration cannot reorder an active attempt.
        const chain = [...RecoveryStrategyRegistry.chain()];

        const attempt = async () => {
            const serialResult = await this._serialPhase(chain, instance, reason, token);
            if (serialResult) {
                usedStrategy = serialResult.strategy;
                return true;
            }
            throw new APSError('Recovery strategies exhausted', { code: 'E_RECOVERY_FAILED' });
        };

        const chainAttempts = Math.max(1, Math.min(count, 3));
        try {
            success = await RetryStrategy.execute(attempt, { retry: chainAttempts }, token);
        } catch (e) { log.debug('chain-exhausted', e); success = false; }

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
                () => token.run(() => entry.fn(instance, reason, token)), 'strategy:' + entry.name);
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
                instance, from: currentLevel, to: nextLevel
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
                StateMachine.transition(instance, MEDIA_STATE.FAILED,
                    REASONS.ESCALATION_COND_BLOCKED + stratName);
                return false;
            }

            try {
                const r = await Utils.safeAsync(
                    () => token.run(() => def.fn(instance, reason, token)), 'escalate:' + stratName);
                if (r.ok && r.value === true) {
                    if (cfg.recovery.verifyDelay > 0) await Utils.sleep(cfg.recovery.verifyDelay, token);
                    if (this._canContinue(instance, token) && !instance.media.paused) {
                        StateMachine.transition(instance, MEDIA_STATE.VERIFIED,
                            REASONS.ESCALATED_PREFIX + nextLevel);
                        instance.recoveryLevel = 0;
                        instance.escalateCount = 0;
                        this._finalizeRecovery(instance, reason, true, stratName, false, t0);
                        return true;
                    }
                } else {
                    log.warn('escalate failed at L' + nextLevel + ':' + stratName);
                }
            } catch (e) { log.warn('escalate-error:' + stratName, e); }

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
            Telemetry.push({ type: 'recovery-fail', reason, ms: elapsed, timeout: true });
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
            Telemetry.push({ type: 'recovery-ok', reason, strategy: usedStrategy, ms: elapsed });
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
            Telemetry.push({ type: 'recovery-fail', reason, strategy: usedStrategy, ms: elapsed });
            EventBus.emit(APS_EVENTS.RECOVERY_FAILED, instance);
        }
        return success;
    }
};
