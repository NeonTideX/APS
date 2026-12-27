# Contributing to AntiPause Suite

Preserve deliberate pauses and keep the extension and userscript on the same runtime. Write code, documentation and commit messages in English.

## Local workflow

Use Node.js 22 or newer. Install the locked build tools with `npm ci --ignore-scripts`. Edit the shared ES modules in [src](./src/) or the extension-specific files in [extension](./extension/) and run `npm run build` followed by `npm run validate`. Commit the regenerated `APS.user.js` with its sources. Keep `dist/` local.

| Area | Start here |
| --- | --- |
| Startup, configuration and teardown | [startup](./src/startup.js), [config](./src/config.js), [settings](./src/settings.js), [lifecycle](./src/lifecycle.js), [scope](./src/scope.js) |
| Runtime primitives and events | [core](./src/core.js), [runtime](./src/runtime.js), [events](./src/events.js) |
| Media discovery and intent | [discovery](./src/discovery.js), [playback](./src/playback.js), [state](./src/state.js), [scoring](./src/scoring.js) |
| Scheduling and recovery | [tasks](./src/tasks.js), [scheduler](./src/scheduler.js), [dispatch](./src/dispatch.js), [recovery](./src/recovery.js), [strategies](./src/strategies.js) |
| Browser and player integration | [bridge](./src/bridge.js), [background](./src/background.js), [controls](./src/controls.js), [adapters](./src/adapters.js), [streams](./src/streams.js), [watchdog](./src/watchdog.js) |
| Extension toolbar | [panel](./extension/popup.html), [popup script](./extension/popup.js), [relay](./extension/relay.js), [page handler](./extension/page.js), [protocol](./extension/protocol.js) |
| Learning and diagnostics | [learning](./src/learning.js), [console](./src/console.js), [monitoring](./src/monitoring.js), [telemetry](./src/telemetry.js) |

Keep module initialization free of browser side effects until `boot()`. Use the page scope for global listeners and the instance abort signal for player listeners. Give asynchronous recovery operations a cancellation path and release resources even if the player never replies. Preserve the console API and storage keys or document a migration.

Treat page messages as untrusted. Keep the extension relay limited to the four commands in the protocol, validate the response and return only the enabled flag and player counts. Keep site-specific details inside the page.

## Validation

The [test fixture](./scripts/runtime-fixture.cjs) bundles actual module exports and creates an isolated runtime per case. Add a small regression case for behavior changes. For browser-facing changes, exercise the affected path with a reproducible page. Identify the browser, installation format and any untested cases in the report.

CI checks the generated userscript and runtime on Node.js 22 and 24. Successful main-branch push builds provide the unpacked extension as an artifact. Build tools and GitHub Actions are pinned.

## Reports and releases

Use the [issue forms](https://github.com/NeonTideX/APS/issues/new/choose). Include reproduction steps and redacted diagnostics. Report vulnerabilities through [SECURITY.md](./SECURITY.md). Record user-visible changes in the [changelog](./CHANGELOG.md) and follow [RELEASING.md](./RELEASING.md) for publication.

Contributions are distributed under [GPL-3.0-or-later](./LICENSE). Follow the [code of conduct](./CODE_OF_CONDUCT.md).
