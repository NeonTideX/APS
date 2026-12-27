/// <reference path="./globals.d.ts" />
// Type-only entry for projects integrating with the page console.
export type { PageApi } from './app/console.ts';
export type { Config, ConfigPatch } from './core/config.ts';
export type { MediaState, LifecycleState, CancellationToken } from './core/primitives.ts';
export type { MediaInstance, Strategy, StrategyOptions, SiteRule, Reason } from './core/model.ts';
