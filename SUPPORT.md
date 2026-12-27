# Support

Start with the [README](README.md) and [changelog](CHANGELOG.md). Get both installation formats and checksums from [the latest release](https://github.com/NeonTideX/APS/releases/latest).

Before reporting unexpected pauses, check that only one copy of APS is active. Reload the tab after changing installation formats. Use `window.__APS23.debug.scheduler()` to inspect pending tasks, `window.__APS23.debug.lifecycle()` to confirm startup and `window.__APS23.control.destroy()` to compare behavior without APS until the next reload.

## Extension toolbar

- **Unavailable** means the panel received no valid reply. Check HTTP or HTTPS site access, reload the tab after installation and reopen the panel.
- **No media** means APS is running but has no managed players. Start the player and choose **Rescan page**. Players in closed shadow trees and cross-origin frames are outside the top-level runtime.
- **Ready** means at least one player is present and none is playing. Use the site's play button to start it.
- Turning off **Automatic recovery** cancels automatic retries for this document. Reloading restores the origin's saved configuration.

## Bugs and feature requests

Use the [issue forms](https://github.com/NeonTideX/APS/issues/new/choose) and search existing reports first. Include the APS version or commit, browser version, installation format, userscript manager version when applicable, a reproducible playback example, configuration overrides, and redacted diagnostics.

Security vulnerabilities belong in [private vulnerability reports](https://github.com/NeonTideX/APS/security/advisories/new), as described in [SECURITY.md](SECURITY.md).

## Contributions and expectations

See [CONTRIBUTING.md](CONTRIBUTING.md). Keep reports focused and provide enough information to reproduce the issue. Maintainers provide support on a best-effort basis without a response-time or compatibility guarantee.

The maintained release line is 1.x and development continues on main. Older or modified builds may need to be reproduced against the current release before investigation.
