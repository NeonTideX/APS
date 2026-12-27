import type { MediaInstance } from '../core/model.ts';
import { PluginLifecycle } from './adapters.ts';
import { getConfig } from '../core/config.ts';
import { APS, Clock, THRESHOLDS, TIMING } from '../core/primitives.ts';
import { RecoveryDispatcher } from '../recovery/dispatch.ts';
import { MediaStore } from '../core/events.ts';
import { Logger, Native, RuntimeState } from '../core/runtime.ts';
import { patchProperty } from '../core/scope.ts';
import { PauseAnalyzer, UserIntent } from '../media/state.ts';
import { Telemetry } from '../core/telemetry.ts';

// Both distributions execute in the page world. Keep references to actual
// media elements instead of transmitting URLs and stack traces through DOM events.
export const PageBridge = {
    injected: false,
    degraded: false,
    _protected: new WeakSet<HTMLMediaElement>(),
    _restore: [] as (() => void)[],
    _recent: { cause: '', time: -Infinity },

    install() {
        const { bridge, shield } = getConfig();
        if (!bridge.enabled || this.injected) return;
        const controller = new AbortController();
        this._restore.push(() => controller.abort());
        this.degraded = false;
        const track = (type: string, cause: string) =>
            document.addEventListener(
                type,
                () => {
                    this._recent = { cause, time: Clock.mono() };
                },
                { capture: true, signal: controller.signal }
            );
        for (const type of ['visibilitychange', 'pagehide', 'freeze']) track(type, 'visibility');
        for (const type of ['blur', 'focusout']) track(type, 'focus');
        for (const type of ['pointerdown', 'mousedown', 'touchstart', 'click', 'keydown'])
            track(type, 'user');

        const patch = (target: object, key: string, descriptor: PropertyDescriptor) => {
            try {
                this._restore.push(patchProperty(target, key, descriptor));
                return true;
            } catch (error) {
                this.degraded = true;
                Logger.warn('Page hook unavailable', key, error);
                return false;
            }
        };
        const bridgeState = this;
        this.injected = patch(HTMLMediaElement.prototype, 'pause', {
            writable: true,
            value: function pause(this: HTMLMediaElement) {
                const instance = MediaStore.get(this);
                if (instance && !this.paused && !APS.destroyed) {
                    try {
                        if (bridgeState.shouldBlock(instance)) return;
                    } catch (error) {
                        Logger.trace('pause classification', error);
                    }
                }
                return Native.media.pause.call(this);
            },
        });
        if (shield.fakeVisibility) {
            patch(document, 'hidden', {
                get: () =>
                    RuntimeState.playbackActive ? false : (Native.doc.hiddenGetter?.call(document) ?? false),
            });
            patch(document, 'visibilityState', {
                get: () =>
                    RuntimeState.playbackActive
                        ? 'visible'
                        : (Native.doc.visibilityStateGetter?.call(document) ?? 'visible'),
            });
        }
        if (shield.fakeFocus)
            patch(document, 'hasFocus', {
                value: () => RuntimeState.playbackActive || (Native.doc.hasFocus?.call(document) ?? true),
                writable: true,
            });
    },

    classify(stack: string) {
        if (Clock.mono() - this._recent.time < TIMING.USER_EVENT_WINDOW) return this._recent.cause;
        if (/visibilitychange|document\.hidden|visibilitystate/i.test(stack)) return 'visibility';
        if (/blur|focusout|hasfocus/i.test(stack)) return 'focus';
        if (/click|pointerdown|mousedown|keydown|touchstart/i.test(stack)) return 'user';
        if (/ads|advert|ima|vast/i.test(stack)) return 'ad';
        if (/autoplay|policy/i.test(stack)) return 'autoplay_policy';
        if (/timer|timeout|interval|idle|inactivity|still.watching/i.test(stack)) return 'idle_timer';
        return 'site_logic';
    },

    shouldBlock(instance: MediaInstance) {
        const { media } = instance;
        const stack = (new Error().stack || '').slice(0, THRESHOLDS.STACK_SUBSTRING_MAX);
        const cause = this.classify(stack);
        const src = media.currentSrc || media.src || '';
        const deliberate = cause === 'user' || (UserIntent.lastMedia === media && UserIntent.recent());
        PauseAnalyzer.record({ src, time: media.currentTime, cause, stack });
        UserIntent.extractSource(stack);
        Telemetry.push({ type: 'pause', cause, src });
        if (deliberate) {
            UserIntent.mark(media);
            RecoveryDispatcher.cancel(media);
            return false;
        }
        if (!getConfig().recovery.enabled || instance.userPaused || !PauseAnalyzer.isAuto(cause))
            return false;
        const decision = PluginLifecycle.notifyPause(instance, cause);
        if (decision === 'allow') {
            instance._allowPause = true;
            return false;
        }
        if (getConfig().bridge.veto && this._protected.has(media) && decision !== 'recover') return true;
        // The native pause event owns state changes and delayed recovery.
        instance._allowPause = decision === 'veto-only';
        return false;
    },

    veto(media: HTMLMediaElement) {
        this._protected.add(media);
    },
    unveto(media: HTMLMediaElement) {
        this._protected.delete(media);
    },

    destroy() {
        for (const restore of this._restore.reverse()) {
            try {
                restore();
            } catch (error) {
                Logger.trace('restore page hook', error);
            }
        }
        this._restore.length = 0;
        this.injected = false;
        this._recent = { cause: '', time: -Infinity };
    },
};
