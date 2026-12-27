import { SitePluginRegistry } from './adapters.js';
import { LIMITS, getConfig } from './config.js';
import { CONST, MEDIA_STATE } from './core.js';
import { RecoveryDispatcher } from './dispatch.js';
import { Native, Utils } from './runtime.js';
import { StateMachine } from './state.js';

export const MediaSessionAdapter = {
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
                Utils.safe(() => session.setActionHandler(action, null), 'clear ' + action);
            this._handlers = [];
            Utils.safe(() => {
                session.metadata = null;
                session.playbackState = 'none';
                session.setPositionState?.();
            }, 'session-clear');
            return;
        }
        const { media, source } = instance;
        if (instance !== this._current || source !== this._source) {
            this._current = instance;
            this._source = source;
            this._bind(session, instance);
            Utils.safe(() => {
                if (!window.MediaMetadata) return;
                const title = media.closest('[class*="player"]')?.getAttribute('aria-label') ||
                    document.querySelector('h1')?.textContent?.trim() || document.title || 'Media';
                session.metadata = new MediaMetadata({ title, artist: location.hostname,
                    artwork: media.poster ? [{ src: media.poster }] : [] });
            }, 'session-metadata');
        }
        Utils.safe(() => {
            session.playbackState = media.paused ? 'paused' : 'playing';
            if (!session.setPositionState) return;
            if (!(media.duration > 0) || !Number.isFinite(media.duration)) return session.setPositionState();
            session.setPositionState({ duration: media.duration, playbackRate: media.playbackRate || 1,
                position: Math.max(0, Math.min(media.currentTime, media.duration)) });
        }, 'session-state');
    },
    _bind(session, instance) {
        const { media } = instance;
        const seek = time => {
            if (Number.isFinite(time) && Number.isFinite(media.duration))
                media.currentTime = Math.max(0, Math.min(media.duration, time));
        };
        const actions = {
            play() {
                RecoveryDispatcher.cancel(media);
                Utils.safeAsync(() => Native.safePlay(media), 'session-play');
            },
            pause() {
                StateMachine.transition(instance, MEDIA_STATE.PAUSED_USER, 'media-session');
                Native.safePause(media);
            },
            seekbackward: ({ seekOffset }) => seek(media.currentTime - (seekOffset ?? CONST.MEDIA_SESSION_SEEK_STEP)),
            seekforward: ({ seekOffset }) => seek(media.currentTime + (seekOffset ?? CONST.MEDIA_SESSION_SEEK_STEP)),
            seekto: ({ seekTime }) => seek(seekTime)
        };
        for (const [action, handler] of Object.entries(actions)) {
            const result = Utils.safe(() => session.setActionHandler(action, details => {
                if (this._current === instance && !instance.ac.signal.aborted) handler(details);
            }), 'session-' + action);
            if (result.ok && !this._handlers.includes(action)) this._handlers.push(action);
        }
    }
};

export const PlaybackRateGuard = {
    bind(instance) {
        instance.media.addEventListener('ratechange', () => {
            if (instance.state === MEDIA_STATE.DESTROYED) return;
            if (getConfig().shield.rate && SitePluginRegistry.config.protectRate !== false) {
                if (instance.media.playbackRate <= 0) instance.media.playbackRate = 1;
            }
        }, { capture: true, signal: instance.ac.signal });
    }
};

export const OverlayCleaner = {
    _changes: new Map(),
    _set(el, key, value) {
        if (this._changes.has(el) || this._changes.size >= 100) return;
        this._changes.set(el, { key, value, old: el.style.getPropertyValue(key),
            priority: el.style.getPropertyPriority(key) });
        el.style.setProperty(key, value, value ? 'important' : '');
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
            const controls = '.player,.video-player,.controls,.subtitle,[data-control],[role=dialog]';
            document.querySelectorAll(sel).forEach(el => {
                if (el.closest(controls) || el.querySelector('audio,video,form')) return;
                const r = el.getBoundingClientRect();
                if (!r.width || !r.height) return;
                const a = (r.width * r.height) / (innerWidth * innerHeight);
                if (a > LIMITS.OVERLAY_AREA_MIN && a < LIMITS.OVERLAY_AREA_MAX)
                    this._set(el, 'visibility', 'hidden');
            });
        }, 'overlay');
    },
    unlockScroll() {
        if (!getConfig().utility.unlockScroll || !document.body || document.fullscreenElement ||
            document.querySelector('dialog[open],[aria-modal=true]')) return;
        [document.body, document.documentElement].forEach(el => {
            if (el.style.overflow === 'hidden') this._set(el, 'overflow', '');
        });
    }
};
