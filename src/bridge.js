import { PluginLifecycle } from './adapters.js';
import { getConfig } from './config.js';
import { APS, Clock, MEDIA_STATE, REASONS, THRESHOLDS, TIMING } from './core.js';
import { RecoveryDispatcher, RecoveryReason, enqueueRecovery } from './dispatch.js';
import { MediaStore } from './events.js';
import { Logger, Native } from './runtime.js';
import { PageScope, patchProperty } from './scope.js';
import { PauseAnalyzer, StateMachine, UserIntent } from './state.js';
import { Telemetry } from './telemetry.js';

// Both distributions execute in the page world. Keep references to actual
// media elements instead of transmitting URLs and stack traces through DOM events.
export const PageBridge = {
    injected: false,
    degraded: false,
    _protected: new WeakSet(),
    _restore: [],
    _recent: { cause: '', time: -Infinity },

    install() {
        const { bridge, shield } = getConfig();
        if (!bridge.enabled || this.injected) return;
        const track = (type, cause) => PageScope.listen(document, type, () => {
            this._recent = { cause, time: Clock.mono() };
        });
        for (const type of ['visibilitychange', 'pagehide', 'freeze']) track(type, 'visibility');
        for (const type of ['blur', 'focusout']) track(type, 'focus');
        for (const type of ['pointerdown', 'mousedown', 'touchstart', 'click', 'keydown']) track(type, 'user');

        const patch = (target, key, descriptor) => {
            try { this._restore.push(patchProperty(target, key, descriptor)); return true; }
            catch (error) {
                this.degraded = true;
                Logger.warn('Page hook unavailable', key, error);
                return false;
            }
        };
        const bridgeState = this;
        this.injected = patch(HTMLMediaElement.prototype, 'pause', {
            writable: true,
            value: function pause() {
                const instance = MediaStore.get(this);
                if (instance && !this.paused && !APS.destroyed) {
                    try {
                        if (bridgeState.shouldBlock(instance)) return;
                    } catch (error) { Logger.trace('pause classification', error); }
                }
                return Native.media.pause.call(this);
            }
        });
        if (shield.fakeVisibility) {
            patch(document, 'hidden', { get: () => false });
            patch(document, 'visibilityState', { get: () => 'visible' });
        }
        if (shield.fakeFocus) patch(document, 'hasFocus', { value: () => true, writable: true });
    },

    classify(stack) {
        if (Clock.mono() - this._recent.time < TIMING.USER_EVENT_WINDOW) return this._recent.cause;
        if (/visibilitychange|document\.hidden|visibilitystate/i.test(stack)) return 'visibility';
        if (/blur|focusout|hasfocus/i.test(stack)) return 'focus';
        if (/click|pointerdown|mousedown|keydown|touchstart/i.test(stack)) return 'user';
        if (/ads|advert|ima|vast/i.test(stack)) return 'ad';
        if (/autoplay|policy/i.test(stack)) return 'autoplay_policy';
        if (/timer|timeout|interval|idle|inactivity|still.watching/i.test(stack)) return 'idle_timer';
        return 'site_logic';
    },

    shouldBlock(instance) {
        const { media } = instance;
        const stack = (new Error().stack || '').slice(0, THRESHOLDS.STACK_SUBSTRING_MAX);
        const cause = this.classify(stack);
        const src = media.currentSrc || media.src || '';
        const deliberate = cause === 'user' || (UserIntent.lastMedia === media && UserIntent.recent());
        if (deliberate) {
            UserIntent.mark(media);
            RecoveryDispatcher.cancel(media);
        } else if (getConfig().recovery.enabled && getConfig().bridge.veto && this._protected.has(media) && !instance.userPaused) {
            return true;
        }
        PauseAnalyzer.record({ src, time: media.currentTime, cause, stack });
        UserIntent.extractSource(stack);
        Telemetry.push({ type: 'pause', cause, src });
        if (!deliberate && PauseAnalyzer.isAuto(cause) && !instance.userPaused) {
            const decision = PluginLifecycle.notifyPause(instance, cause);
            if (decision !== 'allow' && decision !== 'veto-only') {
                StateMachine.transition(instance, MEDIA_STATE.PAUSED_AUTO, REASONS.BRIDGE_PREFIX + cause);
                enqueueRecovery(instance, RecoveryReason.AUTO_PAUSE);
            }
        }
        return false;
    },

    veto(media) { this._protected.add(media); },
    unveto(media) { this._protected.delete(media); },

    destroy() {
        for (const restore of this._restore.reverse()) {
            try { restore(); } catch (error) { Logger.trace('restore page hook', error); }
        }
        this._restore.length = 0;
        this.injected = false;
    }
};
