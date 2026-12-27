import type { MediaInstance, Reason, Strategy } from '../core/model.ts';
import { PluginLifecycle, SitePluginRegistry } from '../platform/adapters.ts';
import { getConfig } from '../core/config.ts';
import {
    APS,
    APSError,
    APS_EVENTS,
    CancellationToken,
    Clock,
    MEDIA_STATE,
    REASONS,
    TIMING,
} from '../core/primitives.ts';
import { RecoveryDispatcher, RecoveryLevel, RecoveryReason, RecoveryThrottle } from './dispatch.ts';
import { EventBus } from '../core/events.ts';
import { LearningEngine } from './learning.ts';
import { Logger, RuntimeState, Utils } from '../core/runtime.ts';
import { IntentEngine } from '../media/scoring.ts';
import { StateMachine } from '../media/state.ts';
import {
    ESCALATION_MAP,
    RecoveryPlanner,
    RecoveryStrategyRegistry,
    STRATEGY_DEFINITIONS,
} from './strategies.ts';
import { EMEGuard } from '../media/streams.ts';
import { Telemetry } from '../core/telemetry.ts';

export const RecoveryEngine = {
    // Admission runs before taking a slot, charging the budget or changing state.
    eligible(ins: MediaInstance, reason: Reason) {
        if (
            !ins?.media ||
            !this._canContinue(ins) ||
            !RuntimeState.online ||
            ins.media.seeking ||
            !EMEGuard.canRecover(ins)
        )
            return false;
        if (ins.played === false || ins.state === MEDIA_STATE.FAILED) return false;
        const cfg = getConfig();
        if (ins.media.ended) {
            if (!cfg.recovery.recoverEnded || !Number.isFinite(ins.media.duration)) return false;
        } else if (ins.score < cfg.intent.minThreshold) {
            // A pause may arrive before the first animation frame, especially in a hidden tab.
            if (!ins.played || IntentEngine.score(ins, cfg) < cfg.intent.minThreshold) return false;
        }
        return LearningEngine.shouldRecover(location.hostname, reason);
    },

    async recover(instance: MediaInstance | null | undefined, reason: Reason = RecoveryReason.UNKNOWN) {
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
        instance.ac?.signal.addEventListener('abort', abort, { once: true });
        if (instance.ac?.signal.aborted) token.cancel();
        const guard = setTimeout(
            () => {
                timedOut = true;
                token.cancel();
            },
            Math.min(cfg.recovery.timeout, cfg.recovery.recoveringTimeout)
        );

        try {
            return await token.run(() => this._doRecover(instance, reason, token, startedAt));
        } catch (error) {
            if (!(error instanceof APSError) || error.code !== 'E_CANCELLED') throw error;
            if (timedOut && this._canContinue(instance))
                return this._finish(instance, reason, undefined, startedAt, true);
            return false;
        } finally {
            clearTimeout(guard);
            instance.ac?.signal.removeEventListener('abort', abort);
            token.cancel();
            if (RecoveryDispatcher.release(media, token)) {
                instance.recovering = false;
                instance._recoveryReason = null;
                if (
                    !APS.destroyed &&
                    !instance.userPaused &&
                    !instance.ac?.signal.aborted &&
                    instance.state === MEDIA_STATE.RECOVERING
                ) {
                    StateMachine.transition(
                        instance,
                        media.paused ? MEDIA_STATE.PAUSED_AUTO : MEDIA_STATE.PLAYING,
                        'recovery-cancelled'
                    );
                }
            }
        }
    },

    _canContinue(instance: MediaInstance, token: CancellationToken | null = null) {
        return (
            !APS.destroyed &&
            !token?.cancelled &&
            !instance.ac?.signal.aborted &&
            getConfig().recovery.enabled &&
            !instance.userPaused &&
            instance.state !== MEDIA_STATE.DESTROYED &&
            instance.media.isConnected &&
            !instance.media.error
        );
    },

    cancelRecovery(media: HTMLMediaElement) {
        RecoveryDispatcher.cancel(media);
    },

    _prepareRecovery(ins: MediaInstance) {
        if (ins.media.ended) {
            if (!getConfig().recovery.recoverEnded) return false;
            ins.media.currentTime = Math.max(0, ins.media.duration - TIMING.RECOVER_ENDED_SEEK);
            StateMachine.transition(ins, MEDIA_STATE.IDLE, REASONS.RECOVER_ENDED);
        }
        return true;
    },

    async _doRecover(ins: MediaInstance, reason: Reason, token: CancellationToken, startedAt: number) {
        if (!this._prepareRecovery(ins)) return false;
        const cfg = getConfig().recovery;
        const maxRetry = SitePluginRegistry.config.retry ?? cfg.retry;
        const chain = RecoveryStrategyRegistry.chain().slice();
        const delay = RecoveryPlanner.plan(reason).delay;
        const initialTime = ins.media.currentTime;
        StateMachine.transition(ins, MEDIA_STATE.RECOVERING, REASONS.RECOVERY_PREFIX + reason);
        ins.attempts = (ins.attempts || 0) + 1;
        if (delay > 0) await Utils.sleep(delay, token);
        if (!this._canContinue(ins, token) || ins.media.seeking) return false;
        if (
            !ins.media.paused &&
            (reason === RecoveryReason.AUTO_PAUSE ||
                reason === RecoveryReason.BACKGROUND ||
                Math.abs(ins.media.currentTime - initialTime) > getConfig().watchdog.epsilon)
        )
            return this._finish(ins, reason, 'resumed', startedAt);

        let result = await this._serialPhase(chain, ins, reason, token);
        // Escalation is a separate last resort. Do not retry the same operation
        // inside a slot or sleep through the global deadline between attempts.
        if (!result && ins.attempts >= maxRetry && this._canContinue(ins, token))
            result = await this._escalate(ins, reason, token, new Set(chain.map((entry) => entry.name)));
        if (!this._canContinue(ins, token)) return false;
        return this._finish(ins, reason, result?.strategy, startedAt);
    },

    async _serialPhase(candidates: Strategy[], ins: MediaInstance, reason: Reason, token: CancellationToken) {
        for (const entry of candidates) {
            if (!this._canContinue(ins, token)) break;
            if (entry.condition && !Utils.safeSilent(() => entry.condition!(ins, reason)).value) continue;
            const media = ins.media;
            let success = false;
            try {
                const played = await token.run(() => entry.fn(ins, reason, token));
                if (played === true && this._canContinue(ins, token)) {
                    const position = media.currentTime;
                    const delay = getConfig().recovery.verifyDelay;
                    if (delay) await Utils.sleep(delay, token);
                    const stalled =
                        reason === RecoveryReason.STALL ||
                        reason === RecoveryReason.BUFFER ||
                        reason === RecoveryReason.BUFFER_LOW;
                    success =
                        !media.paused &&
                        !media.ended &&
                        (!stalled || !delay || media.currentTime !== position);
                }
            } catch (error) {
                if (!token.cancelled) Logger.trace('Strategy declined', entry.name, error);
            }
            if (!this._canContinue(ins, token)) break;
            LearningEngine.recordStrategy(location.hostname, entry.name, success);
            if (success) return { strategy: entry.name };
        }
        return null;
    },

    async _escalate(ins: MediaInstance, reason: Reason, token: CancellationToken, attempted: Set<string>) {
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

    _finish(
        ins: MediaInstance,
        reason: Reason,
        strategy: string | undefined,
        startedAt: number,
        timeout = false
    ) {
        const success = !!strategy;
        const ms = Clock.mono() - startedAt;
        Telemetry.recordRecoveryTime(ms);
        LearningEngine.record(location.hostname, reason, success);
        if (success) {
            ins.lastProgress = Clock.wall();
            ins.attempts = ins.recoveryLevel = ins.escalateCount = 0;
            RecoveryThrottle.recordSuccess(ins.media);
            StateMachine.transition(ins, MEDIA_STATE.PLAYING, REASONS.RECOVERY_SUCCESS);
            PluginLifecycle.notifyResume(ins);
        } else {
            const exhausted = ins.attempts >= (SitePluginRegistry.config.retry ?? getConfig().recovery.retry);
            const next =
                exhausted && !timeout
                    ? MEDIA_STATE.FAILED
                    : ins.media.paused
                      ? MEDIA_STATE.PAUSED_AUTO
                      : MEDIA_STATE.STALLED;
            StateMachine.transition(ins, next, timeout ? REASONS.RECOVERY_TIMEOUT : REASONS.RECOVERY_FAILED);
        }
        if (!timeout) IntentEngine.adjust(ins, success);
        Telemetry.push({ type: success ? 'recovery-ok' : 'recovery-fail', reason, strategy, ms, timeout });
        EventBus.emit(success ? APS_EVENTS.RECOVERY_SUCCESS : APS_EVENTS.RECOVERY_FAILED, ins);
        return success;
    },
};
