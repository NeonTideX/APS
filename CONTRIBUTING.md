# Contributing to AntiPause Suite

Preserve deliberate pauses and keep the extension and userscript on the same runtime. Write code, documentation and commit messages in English.

## Local workflow

Use Node.js 22 or newer. Install the locked build tools with `npm ci --ignore-scripts`. Edit the strict TypeScript modules in [src](./src/) or the extension-specific files in [extension](./extension/) and run `npm run build` followed by `npm run validate`. Commit the regenerated `APS.user.js` with its sources. Keep `dist/` and `release/` local. Run `npm run typecheck` to check the browser and tooling projects independently of the generated installer. Use `npm run format` to format TypeScript and extension assets.

| Area | Start here |
| --- | --- |
| Startup, configuration and teardown | [startup](./src/app/startup.ts), [config](./src/core/config.ts), [settings](./src/app/settings.ts), [lifecycle](./src/app/lifecycle.ts), [scope](./src/core/scope.ts) |
| Runtime primitives and events | [core](./src/core/primitives.ts), [runtime](./src/core/runtime.ts), [events](./src/core/events.ts) |
| Media discovery and intent | [discovery](./src/media/discovery.ts), [playback](./src/media/playback.ts), [state](./src/media/state.ts), [scoring](./src/media/scoring.ts) |
| Scheduling and recovery | [tasks](./src/app/tasks.ts), [scheduler](./src/core/scheduler.ts), [dispatch](./src/recovery/dispatch.ts), [recovery](./src/recovery/engine.ts), [strategies](./src/recovery/strategies.ts) |
| Browser and player integration | [bridge](./src/platform/bridge.ts), [background](./src/platform/background.ts), [controls](./src/platform/controls.ts), [adapters](./src/platform/adapters.ts), [streams](./src/media/streams.ts), [watchdog](./src/media/watchdog.ts) |
| Extension toolbar | [panel](./extension/popup.html), [popup script](./extension/popup.ts), [relay](./extension/relay.ts), [page handler](./extension/page.ts), [protocol](./extension/protocol.ts) |
| Learning and diagnostics | [learning](./src/recovery/learning.ts), [console](./src/app/console.ts), [monitoring](./src/app/monitoring.ts), [telemetry](./src/core/telemetry.ts) |

Shared public types are exported from [src/api.ts](./src/api.ts). Keep domain types in [model.ts](./src/core/model.ts), queue ordering in [deadlines.ts](./src/core/deadlines.ts), retry limits in [admission.ts](./src/recovery/admission.ts) and JSON validation in [rules.ts](./src/platform/rules.ts).

Keep module initialization free of browser side effects until `boot()`. Use the page scope for global listeners and the instance abort signal for player listeners. Give asynchronous recovery operations a cancellation path and release resources even if the player never replies. Preserve the console API and storage keys or document a migration.

Treat page messages as untrusted. Keep the extension relay limited to the four commands in the protocol, validate the response and return only the enabled flag and player counts. Keep site-specific details inside the page.

## Validation

The [test fixture](./scripts/runtime-fixture.ts) bundles actual module exports and creates an isolated runtime per case. Add a small regression case for behavior changes. For browser-facing changes, exercise the affected path with a reproducible page. Identify the browser, installation format and any untested cases in the report.

CI checks the generated userscript and runtime on Node.js 22 and 24. Successful main-branch push builds provide the unpacked extension as an artifact. Build tools and GitHub Actions are pinned.

## Reports and releases

Use the [issue forms](https://github.com/NeonTideX/APS/issues/new/choose). Include reproduction steps and redacted diagnostics. Report vulnerabilities through [SECURITY.md](./SECURITY.md). Record user-visible changes in the [changelog](./CHANGELOG.md) and follow [RELEASING.md](./RELEASING.md) for publication.

Contributions are distributed under [GPL-3.0-or-later](./LICENSE). Follow the [code of conduct](./CODE_OF_CONDUCT.md).
