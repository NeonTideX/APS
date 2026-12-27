import { build } from 'esbuild';
import { zipSync } from 'fflate';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';

const root = new URL('../', import.meta.url);
const read = file => readFile(new URL(file, root), 'utf8');
const { version, license } = JSON.parse(await read('package.json'));
const manifest = { ...JSON.parse(await read('extension.template.json')), version };
const header = (await read('src/header.txt')).replace('{{version}}', version).trimEnd();

const output = await build({
    absWorkingDir: fileURLToPath(root),
    entryPoints: {
        userscript: 'src/main.js', aps: 'extension/page.js',
        relay: 'extension/relay.js', popup: 'extension/popup.js'
    },
    outdir: 'dist',
    format: 'iife',
    bundle: true,
    write: false,
    target: 'es2022',
    charset: 'utf8',
    legalComments: 'none',
    define: { __APS_VERSION__: JSON.stringify(version) },
    banner: { js: "// Generated with npm run build. Edit the source modules.\n'use strict';" }
});

const scripts = {};
for (const file of output.outputFiles) {
    const name = file.path.split(/[\\/]/).at(-1);
    new Script(file.text, { filename: name });
    scripts[name] = file.text;
}
const userscript = header + '\n\n' + scripts['userscript.js'];
delete scripts['userscript.js'];
const files = {
    'manifest.json': JSON.stringify(manifest, null, 2) + '\n',
    'popup.html': await read('extension/popup.html'),
    'popup.css': await read('extension/popup.css'),
    'LICENSE': await read('LICENSE')
};
for (const [name, text] of Object.entries(scripts)) {
    files[name] = '// SPDX-License-Identifier: ' + license + '\n' + text;
}

const entries = [...manifest.content_scripts.flatMap(entry => entry.js), manifest.action.default_popup];
for (const name of entries) if (!files[name]) throw new Error('Missing extension file ' + name);
if (process.argv.includes('--check')) {
    if (await read('APS.user.js') !== userscript)
        throw new Error('APS.user.js is stale. Run npm run build and commit the regenerated file.');
} else {
    const directory = new URL('dist/extension/', root);
    await mkdir(directory, { recursive: true });
    // Both distributions and the archive come from this one in-memory build.
    // Pin order and timestamps so working-directory leftovers cannot enter a ZIP.
    const entries = Object.keys(files).sort().map(name => [name, Buffer.from(files[name])]);
    const archive = zipSync(Object.fromEntries(entries), { level: 9, mtime: new Date(2000, 0, 1) });
    await Promise.all([
        writeFile(new URL('APS.user.js', root), userscript),
        writeFile(new URL('dist/APS-chromium.zip', root), archive),
        ...entries.map(([name, data]) => writeFile(new URL(name, directory), data))
    ]);
    console.log('Built APS ' + version + ' userscript, unpacked extension and APS-chromium.zip');
}
