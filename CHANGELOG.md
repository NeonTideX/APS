# Changelog

## 1.3.0 - 2026-12-27

This is the first tagged release with both the Chromium toolbar and the standalone userscript. It includes the work from the 1.1 and 1.2 main builds. The existing V1 userscript identity, console API and storage keys remain available.

### Playback

- Drop queued stall and buffer requests when playback advances, a seek begins or the player switches sources. Verify actual progress before accepting a stall recovery.
- Keep small seek adjustments within the current seekable range and avoid nudging streams that are already advancing.
- Order equal deadlines by priority and remove disabled tasks from the scheduler. Limit the optional worker to hidden playback activity and keep native focus and visibility values while idle.
- Update the toolbar from playback events while it is open. Its controls apply to the current document.

### TypeScript and delivery

- Move the runtime, extension, build scripts and tests to strict TypeScript. Separate browser integrations, media discovery, recovery, scheduling and startup.
- Preserve stored learning records and validate imported rules before applying a batch. Reapplying equivalent settings leaves running services alone.
- Add a type-only API entry and a scheduler snapshot. Produce a readable userscript and compact extension bundles from the shared engine.
- Check every extension archive entry and publish SHA-256 digests for the installers and documentation.

## 1.2.0 (main build)

### Extension and delivery

- Open the toolbar panel to inspect playback, suspend recovery on this page or request a new scan. The panel uses the existing HTTP and HTTPS site access.
- Build the userscript, unpacked extension and a ZIP with fixed file order and timestamps together. Use the same ZIP in release preparation.

### Playback and performance

- Separate page listeners, player sessions and playback-dependent tasks. Stop optional background services when playback no longer needs them.
- Walk media, frames and open shadow trees in bounded slices. Observe newly attached open roots and keep state across player moves.
- Reset retry, intent and stream information when a player changes sources. Route media keys directly to the active player.
- Check recovery eligibility before spending budget. Share one deadline timer for queued retries, verify playback after a stall and reserve disruptive strategies for escalation.
- Store outcomes only for attempted strategies. Expire stale records and allow recovery to resume after a cooldown.
- Apply validated settings and resets through the same runtime controls. Keep diagnostics separate from mutable player data.
- Match built-in sites by hostname, validate rule imports as a batch and require HTTPS for remote rule data. Remove unused cross-origin messages and global media-key and source-buffer hooks.

## 1.1.0 (main build)

### Installation and development

- Add a Chromium Manifest V3 extension and keep the existing userscript name, namespace and storage keys. Choose one installation format per page.
- Split the runtime into ES modules. A locked esbuild toolchain produces both formats from one entry point and derives their versions from package.json.
- Check the generated userscript in CI and publish an unpacked extension artifact for main-branch pushes. Prepare both formats and checksums for future tagged releases.
- Expose the documented console API with default settings. Debug logging remains opt-in.

### Playback and resource management

- Sleep between scheduled deadlines, switch timers on visibility changes and sample frame timing independently of scheduler idle time.
- Observe dynamic players in same-origin frames and open shadow roots. Process shadow-host walks in slices, preserve state across DOM moves and release detached trees.
- Cancel delayed and active recovery on deliberate pause, removal or shutdown. Await player adapters before falling back to native playback and avoid starting idle media on background ticks.
- Share buffer samples across watchdog checks and key visibility measurements by element. Avoid attributing unrelated page errors to the APS circuit breaker.
- Install page hooks directly in the page context and restore the original descriptors on shutdown. The legacy bridge.cspFallback option is accepted for stored configuration compatibility.
- Restore learning data before applying saved weights and flush pending writes on shutdown. Keep custom rules across registry rebuilds.
- Resetting the shadow DOM cache now disconnects its observers. Stopping APS also releases them so teardown can finish clearing state timers.

## V1 (1.0.0) - 2026-10-26

AntiPause Suite V1 is distributed as the standalone APS.user.js userscript under GPL-3.0-or-later.

### Playback and recovery

- Discover audio and video elements through DOM observation, shadow-root scanning, and accessible iframe inspection.
- Combine user-intent scoring, playback state tracking, and watchdog monitoring to detect unexpected pauses and stalls.
- Execute recovery strategies sequentially for each media element and verify playback before accepting success.
- Provide player adapters, background playback support, local learning, and a console diagnostics API.

### Scheduling and admission

- Resume scheduling after pause/resume and background-to-foreground transitions.
- Restore deadline-heap ordering after task rescheduling and discard replaced task entries.
- Deduplicate recovery requests and charge budgets only when execution starts.
- Enforce per-media throttling, bounded concurrency, request priorities, and a global attempt budget while preserving temporarily blocked queued work.

### Cancellation and reliability

- Bound the entire recovery attempt, including hung player promises and escalation, with a cancellation-aware deadline.
- Cancel waiting recovery work on deliberate pause, media removal, and teardown; release dispatcher slots, timers, and cancellation listeners.
- Prevent late results from cancelled attempts from clearing newer recovery state.
- Restore a source cleared by a cancelled hard reload without restarting playback.
- Reopen failed half-open circuit probes and honor disabled recovery and muted-fallback settings.
- Validate configuration types, arrays, unknown keys, and numeric values; isolate stored values from caller-owned objects.
- Preserve ring-buffer history ordering and runtime state during back-forward cache navigation.

### Distribution and validation

- Include English technical documentation, contribution and support guidance, private security reporting, issue forms, and release instructions.
- Run syntax checks and 34 regression tests, with CI on Node.js 22 and 24.
- Publish the script, GPL license, technical documentation, changelog, and SHA-256 checksums from the same tagged commit.
- Keep the product version at V1 and the machine-readable version at 1.0.0. Refreshed installations with the same version require manual import.

Automated tests cover controlled runtime cases. Real-site playback compatibility requires browser testing.
