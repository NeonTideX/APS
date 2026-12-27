# Security policy

Security fixes are maintained on `main` and included in the next release. Report vulnerabilities affecting the latest published release or either installation format on `main`.

Use [GitHub private vulnerability reporting](https://github.com/NeonTideX/APS/security/advisories/new). Do not post exploitable details, credentials, or private media URLs in public issues.

Include the affected version or commit, browser and installation method, reproduction steps, expected impact, and a minimal proof of concept where possible. No response-time guarantee is provided.

The shared playback engine executes in the page context and stores data in the website's origin storage. The website can read or modify its own storage and interact with the page API. See the README for storage and compatibility details.

The Chromium toolbar opens a connection to an isolated content script for the lifetime of the panel. It accepts a fixed set of commands. The relay accepts bounded status messages with a Boolean and three counts. Treat that status as page-provided information. The page can synthesize these events. The relay exposes no general browser operation, network proxy or privileged storage access.
