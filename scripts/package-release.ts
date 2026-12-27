import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFile(new URL(path, root));
const version: string = JSON.parse((await read('package.json')).toString()).version;
const archive = await read('dist/APS-chromium.zip');
const contents = unzipSync(archive);
const manifest = JSON.parse(Buffer.from(contents['manifest.json']).toString());
if (manifest.version !== version) throw new Error('Extension version mismatch');
const expected = ['manifest.json', 'LICENSE', 'aps.js', 'relay.js', 'popup.html', 'popup.css', 'popup.js'];
if (Object.keys(contents).length !== expected.length) throw new Error('Unexpected extension archive entries');
for (const name of expected) {
    if (!contents[name] || !(await read('dist/extension/' + name)).equals(contents[name]))
        throw new Error('Missing or stale archive entry ' + name);
}
const userscript = await read('APS.user.js');
if (userscript.toString().match(/^\/\/ @version\s+(\S+)/m)?.[1] !== version)
    throw new Error('Userscript version mismatch');
const changelog = await read('CHANGELOG.md');
const heading = '## ' + version + ' ';
const section = changelog
    .toString()
    .split(/^## /m)
    .find((entry) => entry.startsWith(version + ' '));
if (!section) throw new Error('Missing changelog heading ' + heading);
const notes = [
    'Choose one installation format and reload your media tabs.',
    '',
    '- **Chromium** — Extract `APS-chromium.zip` and load the folder containing `manifest.json` in Developer mode.',
    '- **Userscript** — Import `APS.user.js` into a page-context manager. Existing V1 installations keep their name, namespace and storage keys.',
    '',
    section.slice(section.indexOf('\n')).trim(),
    '',
    '[Installation and settings](https://github.com/NeonTideX/APS/blob/v' +
        version +
        '/README.md) · [Full history](https://github.com/NeonTideX/APS/blob/v' +
        version +
        '/CHANGELOG.md)',
    '',
].join('\n');
const assets = [
    ['APS.user.js', userscript],
    ['APS-chromium.zip', archive],
    ['LICENSE', await read('LICENSE')],
    ['README.md', await read('README.md')],
    ['CHANGELOG.md', changelog],
] as const;
const checksums = assets
    .map(([name, bytes]) => createHash('sha256').update(bytes).digest('hex') + '  ' + name + '\n')
    .join('');
const directory = new URL('release/', root);
await mkdir(directory, { recursive: true });
await Promise.all([
    ...assets.map(([name, bytes]) => writeFile(new URL(name, directory), bytes)),
    writeFile(new URL('SHA256SUMS', directory), checksums),
    writeFile(new URL('dist/release-notes.md', root), notes),
]);
console.log('Prepared v' + version + ' with ' + assets.length + ' assets and SHA256SUMS');
