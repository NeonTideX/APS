# Release checklist

APS ships a Chromium Manifest V3 extension and a standalone userscript. Both come from one tagged commit and use the version in [package.json](./package.json).

1. Set the intended version in `package.json` and the lockfile. Update the [changelog](./CHANGELOG.md) with a dated release entry. Keep the product heading and userscript identity stable.
2. Run `npm ci --ignore-scripts`, `npm run build` and `npm run validate`. Commit the generated `APS.user.js` with the sources. The extension is generated in `dist/extension/`.
3. Check both installations independently. Cover deliberate pause, unexpected pause, foreground return and shutdown. Record the browser versions and any limitations.
4. Wait for CI on the intended commit. Create an annotated tag matching `vX.Y.Z` and push that tag. Use a new version for an update so existing installations can distinguish it.
5. The [artifact workflow](./.github/workflows/release.yml) validates the tag, rebuilds both formats and prepares the six files below. Download its artifact and extract the outer archive.
6. Run `sha256sum -c SHA256SUMS` in the extracted directory. Check that the extension ZIP contains `manifest.json` and `aps.js` at its root.
7. Publish a GitHub Release for that tag with English notes and all six files. Verify the uploaded files against the checksums. GitHub provides source archives separately.

| Asset | Purpose |
| --- | --- |
| `APS-chromium.zip` | Extract and use Load unpacked in a Chromium browser. |
| `APS.user.js` | Import into a page-context userscript manager. |
| `LICENSE` | GPL license text. |
| `README.md` | Installation and configuration guide. |
| `CHANGELOG.md` | Version history. |
| `SHA256SUMS` | Digests of the other five assets. |

A push to `main` prepares a CI artifact. Publishing a release or replacing an existing tag is a separate maintainer action. The npm package is private.
