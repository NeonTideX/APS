# AntiPause Suite

[![CI](https://github.com/NeonTideX/APS/actions/workflows/ci.yml/badge.svg)](https://github.com/NeonTideX/APS/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/NeonTideX/APS)](https://github.com/NeonTideX/APS/releases/latest)
[![License](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)](./LICENSE)

AntiPause Suite (APS) monitors HTML audio and video. When playback stops unexpectedly, APS checks recent input and playback progress before trying to resume. A deliberate pause cancels pending recovery. Both installation formats run the same code.

## Install

Choose **one** installation method. Disable other copies of APS and reload open media tabs. Start playback normally.

| Format | How to install the current `main` build |
| --- | --- |
| Chromium extension | Open a successful [CI run on main](https://github.com/NeonTideX/APS/actions/workflows/ci.yml?query=branch%3Amain+event%3Apush), download **APS-chromium** and extract the ZIP. On `chrome://extensions` or `edge://extensions`, enable Developer mode, choose **Load unpacked** and select the folder containing `manifest.json`. |
| Userscript | Open [APS.user.js from main](https://raw.githubusercontent.com/NeonTideX/APS/main/APS.user.js) with a page-context manager such as Tampermonkey or Violentmonkey. If the file downloads, import it in the manager. |

GitHub may require sign-in for CI artifacts. You can also [build the extension locally](#development). For a tagged version, use the [latest published release](https://github.com/NeonTideX/APS/releases/latest). Earlier releases may offer only the userscript. Files on `main` can be newer than the latest release.

The extension runs at document start in the main world of HTTP and HTTPS tabs. It has no background service worker or extra extension API permissions. Use the browser's site access controls or your userscript manager's exclusions to restrict it to specific sites.

## How recovery works

1. APS tracks audio and video in the document, open shadow roots and accessible frames. It keeps an element's state when a player moves it between containers.
2. Media events, recent input and playback history distinguish intentional pauses from likely interruptions. A watchdog checks progress and buffer levels.
3. The dispatcher combines duplicate requests. Up to three players can recover at once. Each player runs one strategy at a time and verifies playback before accepting success.
4. A user pause, removal, shutdown or disabled recovery cancels pending work. The shorter of `recovery.timeout` and `recovery.recoveringTimeout` bounds an attempt, including waits on a player promise. APS cannot undo a native operation the browser already started.

The scheduler sleeps until work is due, aligns foreground work with animation frames and uses timers while hidden. Returning from a cached navigation preserves the running instance.

## Configuration

Open the page's developer console after the page loads. The non-enumerable `window.__APS23` API and the existing `APS23_*` storage keys remain available. The optional `paranoid` setting removes the console API shortly after startup.

```js
const aps = window.__APS23;
aps.config; // Read-only snapshot

// Change these settings for the current page.
aps.configure({ recovery: { retry: 3, interval: 5000 } });

// Persist the current overrides, including this change, on this origin.
aps.configure({ background: { silentAudio: false } }, { persist: true });
```

A successful update returns `{ ok: true }`. Invalid keys, types and out-of-range values return `{ ok: false, errors: [...] }`. Arrays replace previous arrays. If persistence fails, the response reports the storage error and the in-memory change remains active. Reload after persisting changes to background services, page hooks or strategy registration.

| Option | Default | Effect |
| --- | --- | --- |
| `recovery.enabled` | `true` | Turning this off cancels recovery work. |
| `recovery.recoverEnded` | `false` | Leave completed media alone. |
| `recovery.mutedFallback` | `true` | Allow a temporary muted retry. |
| `recovery.timeout` | `15000` | Overall deadline in milliseconds. |
| `filters.maxManaged` | `15` | Maximum number of managed elements. |
| `scanner.chunk` | `100` | Media candidates processed per batch. |
| `scanner.maxNodes` | `1000` | Work limit per slice of a shadow-host walk. |
| `shield.stopPropagation` | `'passive'` | Aggressive mode can interfere with site event handlers. |
| `background.silentAudio` | `true` | Allow a low-gain audio context where supported. |
| `telemetry.enabled` | `false` | Enable local event samples. |

See [all defaults and validation rules](./src/config.js). Filters test regular expressions against media URLs and CSS selectors against media elements. They do not filter the page hostname.

`recovery.strategyChain` seeds registration with `adapter`, `drm`, `seek`, `muted` and `native`. Other built-in strategies remain eligible at lower priority. Custom strategies may accept `(instance, reason, token)`. Use `token.signal`, `token.throwIfCancel()` or `token.run(() => promise)` to cooperate with cancellation.

## Inspect a tab

```js
window.__APS23.debug.lifecycle(); // Startup or shutdown state
window.__APS23.debug.media();     // Players, states and transition history
window.__APS23.debug.stats();     // Recovery, scheduling and module status
window.__APS23.debug.bridge();    // Availability of page hooks
window.__APS23.control.forceScan();
window.__APS23.control.destroy(); // Stop until this page is reloaded
```

If playback behaves unexpectedly, stop APS on the tab, compare the behavior and check the [support guide](./SUPPORT.md). Redact media URLs and other private data before sharing diagnostics.

## Storage and limitations

- The site can access the page API and its own origin storage. Configuration, learned outcomes and saved rules use `APS23_CONFIG`, `APS23_LEARNING` and `APS23_RULES` in local storage by default.
- Event samples stay in memory. An explicit session export uses session storage. APS has no analytics upload endpoint. The optional rule import API can fetch a URL supplied by the caller.
- Pause detection is heuristic. Custom player controls, autoplay policies, DRM, suspended tabs and operating-system power management can prevent recovery or lead to misclassification.
- Page hooks can change focus, visibility and pause behavior. The top-level runtime cannot inspect cross-origin player documents or closed shadow roots. A userscript manager must support page-context execution.

## Development

Use Node.js 22 or newer and npm. The only direct development dependency is esbuild. Neither installation needs Node.js or a runtime dependency download.

```sh
npm ci --ignore-scripts
npm run build
npm run validate
```

Edit [src/](./src/). The [build script](./scripts/build.mjs) bundles the shared [entry point](./src/main.js) into the checked-in [userscript](./APS.user.js) and an unpacked extension in `dist/extension/`. Validation checks for a stale userscript, parses both distributions and runs controlled regression cases. CI uses Node.js 22 and 24.

See the [contribution guide](./CONTRIBUTING.md) for a guide to the source files and [release checklist](./RELEASING.md) for packaging.

## Project

[Changelog](./CHANGELOG.md) · [Issues](https://github.com/NeonTideX/APS/issues/new/choose) · [Security](./SECURITY.md) · [Code of conduct](./CODE_OF_CONDUCT.md)

Licensed under the [GNU General Public License](./LICENSE), version 3 or any later version (`GPL-3.0-or-later`).
