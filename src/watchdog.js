import { getConfig } from './config.js';
import { Clock, MEDIA_STATE, REASONS, THRESHOLDS } from './core.js';
import { RecoveryReason, enqueueRecovery } from './dispatch.js';
import { MediaStore } from './events.js';
import { StateMachine } from './state.js';
import { BufferPredictor, StreamEngine } from './streams.js';

// Progress is owned by each playback session. Time spent paused or seeking
// cannot count towards a later stall.
export const Watchdog = {
    check(ins, cfg = getConfig().watchdog) {
        const m = ins.media;
        if (!cfg.enabled || ins.recovering || ins.userPaused || !m.isConnected ||
            m.paused || m.ended || m.seeking || m.error) return;
        const now = Clock.wall();
        const { buffer } = StreamEngine.analyze(ins);
        const low = BufferPredictor.predict(ins, buffer);
        const moved = Math.abs(m.currentTime - (ins._watchTime ?? ins.lastTime)) > cfg.epsilon;
        ins._watchTime = m.currentTime;
        const buffered = m.readyState >= THRESHOLDS.READY_STATE_HAVE_FUTURE &&
            buffer > THRESHOLDS.WATCHDOG_BUFFER_SAFE;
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
