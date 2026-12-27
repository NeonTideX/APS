import type { CancellationToken, MediaState, RingHistory } from './primitives.ts';
export const RecoveryReason = Object.freeze({
    AUTO_PAUSE: 'auto_pause',
    STALL: 'stall',
    BUFFER: 'buffer',
    BACKGROUND: 'background',
    ERROR: 'error',
    DRM: 'drm',
    BUFFER_LOW: 'buffer_low',
    NETWORK: 'network',
    MSE_ERROR: 'mse_error',
    DETACHED: 'detached',
    UNKNOWN: 'unknown',
});

export const RecoveryLevel = Object.freeze({
    SOFT: 1,
    BUFFER: 2,
    STREAM: 3,
    PLAYER: 4,
    HARD: 5,
});

export type Timer = ReturnType<typeof setTimeout>;
export type Reason = (typeof RecoveryReason)[keyof typeof RecoveryReason];
export type Cleanup = () => void;
export type Weights = Record<
    'interaction' | 'visibility' | 'audio' | 'progress' | 'duration' | 'momentum' | 'container',
    number
>;
export type Transition = { from: MediaState; to: MediaState; time: number; reason: string };
export type PauseRecord = { src: string; time: number; cause: string; stack: string; ts: number };
export interface MediaInstance {
    id: number;
    readonly media: HTMLMediaElement;
    readonly ac: AbortController;
    state: MediaState;
    userPaused: boolean;
    source: MediaProvider | string;
    attempts: number;
    played: boolean;
    created: number;
    lastTime: number;
    lastProgress: number;
    lastPlay: number;
    lastPause: number;
    lastInteraction: number;
    score: number;
    historyRing: RingHistory<Transition>;
    recovering: boolean;
    restoreMute?: boolean;
    _recoveryReason: Reason | null;
    _hlsActive: boolean;
    _hlsNoProgress: number;
    _hlsLastTime: number;
    _transitioning: boolean;
    _muteRestoreTimer?: Timer;
    _emptiedTimer?: Timer;
    _reloading: boolean;
    _watchTime?: number;
    _allowPause?: boolean;
    recoveryLevel: number;
    escalateCount: number;
    metrics: {
        playCount: number;
        pauseCount: number;
        errorCount: number;
        recoverCount: number;
        escalateCount: number;
    };
}
export type RecoveryFn = (
    player: MediaInstance,
    reason: Reason,
    token: CancellationToken
) => boolean | Promise<boolean>;
export type StrategyCondition = (player: MediaInstance, reason: Reason) => boolean;
export type StrategyOptions = { priority?: number; condition?: StrategyCondition | null };
export type Strategy = { name: string; fn: RecoveryFn; condition?: StrategyCondition | null };
export type RankedStrategy = Strategy & { priority: number; effectivePriority: number; builtin?: boolean };
export type StrategyDefinition = { fn: RecoveryFn; opts: StrategyOptions & { priority: number } };
export interface SiteRule {
    name: string;
    version?: number;
    match: string;
    config?: { interval?: number; retry?: number; protectRate?: boolean };
    detect?: () => number;
    recover?: (ins: MediaInstance) => void | Promise<unknown>;
    init?: (ins: MediaInstance) => void;
    onPause?: (ins: MediaInstance, cause: string) => 'allow' | 'veto-only' | 'recover' | 'veto';
    onResume?: (ins: MediaInstance) => void;
    dispose?: () => void;
}
export type Adapter = Omit<SiteRule, 'match'> & { hosts?: string[]; match?: string };
export type Result<T> = { ok: true; value: T; error?: never } | { ok: false; error: unknown; value?: never };
export const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
