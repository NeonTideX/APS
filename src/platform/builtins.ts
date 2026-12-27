import type { Adapter, MediaInstance } from '../core/model.ts';
import { Native, Utils } from '../core/runtime.ts';

const libraries: [string, string, number, string?][] = [
    ['VideoJS', 'videojs', 90],
    ['JWPlayer', 'jwplayer', 90],
    ['Plyr', 'Plyr', 85, '.plyr'],
    ['HLS.js', 'Hls', 70],
    ['Shaka', 'shaka', 80],
    ['DASH.js', 'dashjs', 70],
];

const PLUGIN_BEHAVIORS = {
    hidePauseOverlay(selector: string) {
        const o = document.querySelector<HTMLElement>(selector);
        if (o) o.style.display = 'none';
    },
    clickSelector(selector: string) {
        document.querySelector<HTMLElement>(selector)?.click();
    },
};

export const builtins: Adapter[] = [
    {
        name: 'YouTube',
        version: 3,
        hosts: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
        config: { interval: 2000, retry: 5, protectRate: true },
        detect() {
            let s = 0;
            if (window.yt) s += 50;
            if (document.querySelector('.ytp-player-content,#movie_player')) s += 50;
            return s;
        },
        onPause(ins: MediaInstance, cause: string) {
            return cause === 'ad' ? 'allow' : 'veto';
        },
        onResume() {
            PLUGIN_BEHAVIORS.hidePauseOverlay('.ytp-pause-overlay');
        },
        recover(ins: MediaInstance) {
            Utils.safe(() => {
                if (ins.media.playbackRate === 0) ins.media.playbackRate = 1;
                PLUGIN_BEHAVIORS.hidePauseOverlay('.ytp-pause-overlay');
            }, 'yt-recover');
            return Native.safePlay(ins.media);
        },
    },
    {
        name: 'Bilibili',
        version: 2,
        hosts: ['bilibili.com', 'b23.tv'],
        config: { interval: 2500, retry: 3, protectRate: true },
        detect() {
            let s = 0;
            if (document.querySelector('.bpx-player-container')) s += 80;
            if (window.player) s += 20;
            return s;
        },
        recover(ins: MediaInstance) {
            Utils.safe(() => {
                PLUGIN_BEHAVIORS.clickSelector('.bilibili-player-dialog button');
            }, 'bili-recover');
            return Native.safePlay(ins.media);
        },
    },
    {
        name: 'Netflix',
        version: 2,
        hosts: ['netflix.com'],
        config: { interval: 5000, retry: 2, protectRate: false },
        detect() {
            return document.querySelector('[data-uia="video-container"]') ? 100 : 0;
        },
        onPause(ins: MediaInstance, cause: string) {
            return cause === 'idle_timer' ? 'recover' : 'veto';
        },
        recover(ins: MediaInstance) {
            Utils.safe(() => {
                PLUGIN_BEHAVIORS.clickSelector('[data-uia="play-button"]');
            }, 'nfx-recover');
            return Native.safePlay(ins.media);
        },
    },
    {
        name: 'Twitch',
        version: 1,
        hosts: ['twitch.tv'],
        config: { interval: 2000, retry: 3, protectRate: true },
        detect() {
            return document.querySelector('[data-a-target="player"]') ? 100 : 0;
        },
        recover(ins: MediaInstance) {
            Utils.safe(() => {
                PLUGIN_BEHAVIORS.clickSelector('[data-a-target="player-play-pause-button"]');
            }, 'tw-recover');
            return Native.safePlay(ins.media);
        },
    },
    {
        name: 'Coursera',
        version: 1,
        hosts: ['coursera.org'],
        config: { interval: 3000, retry: 3, protectRate: true },
        detect() {
            return document.querySelector('[data-testid="still-watching-modal"]') ? 100 : 50;
        },
        onPause(ins: MediaInstance, cause: string) {
            return cause === 'idle_timer' ? 'recover' : 'veto';
        },
        recover(ins: MediaInstance) {
            Utils.safe(() => {
                const d = document.querySelector('[data-testid="still-watching-modal"]');
                if (d) d.querySelector('button')?.click();
            }, 'csr-recover');
            return Native.safePlay(ins.media);
        },
    },
    ...libraries.map(([name, global, score, selector]) => ({
        name,
        version: 1,
        match: '.',
        detect: () =>
            Reflect.get(window, global) || (selector && document.querySelector<HTMLElement>(selector))
                ? score
                : 0,
        recover: (ins: MediaInstance) => Native.safePlay(ins.media),
    })),
    {
        name: 'Default',
        version: 1,
        match: '.',
        config: { protectRate: true },
        detect() {
            return 1;
        },
        recover(ins: MediaInstance) {
            return Native.safePlay(ins.media);
        },
    },
];
