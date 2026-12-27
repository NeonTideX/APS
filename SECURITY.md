# Security policy

Security fixes are maintained on `main` and included in the next release. Report vulnerabilities affecting the latest published release or either installation format on `main`.

Use [GitHub private vulnerability reporting](https://github.com/NeonTideX/APS/security/advisories/new). Do not post exploitable details, credentials, or private media URLs in public issues.

Include the affected version or commit, browser and installation method, reproduction steps, expected impact, and a minimal proof of concept where possible. No response-time guarantee is provided.

Both the Chromium extension and userscript execute in the page context and store data in the website's origin storage. The website can read or modify its own storage and interact with the page API. See the README for storage and compatibility details.
