import { getConfig } from './config.js';
import { APS_EVENTS, Clock, MEDIA_STATE, REASONS, THRESHOLDS } from './core.js';
import { RecoveryReason, enqueueRecovery } from './dispatch.js';
import { EventBus, MediaStore } from './events.js';
import { MediaRegistry } from './playback.js';
import { StateMachine } from './state.js';
import { BufferPredictor, StreamEngine } from './streams.js';

export const Watchdog = {
    data: new WeakMap(),
    track(ins) {
        this.data.set(ins.media, { time: ins.media.currentTime, stamp: Clock.wall() });
    },

    check(ins, cfg) {
        const resolvedCfg = cfg || getConfig();
        if (!resolvedCfg.watchdog.enabled) return;
        if (ins.state === MEDIA_STATE.DESTROYED || ins.recovering) return;
        const m = ins.media;
        if (!m.isConnected) { MediaRegistry.remove(m); return; }
        if (m.paused || m.ended) return;

        const { buffer } = StreamEngine.analyze(ins);
        if (BufferPredictor.predict(ins, buffer)) {
            EventBus.emit(APS_EVENTS.BUFFER_WARNING, ins);
        }

        const d = this.data.get(m);
        if (!d) { this.track(ins); return; }
        const moved = Math.abs(m.currentTime - d.time) > resolvedCfg.watchdog.epsilon;
        if (moved) { this.track(ins); return; }

        if (m.readyState >= THRESHOLDS.READY_STATE_HAVE_FUTURE &&
            buffer > THRESHOLDS.WATCHDOG_BUFFER_SAFE) {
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
