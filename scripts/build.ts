import { build } from 'esbuild';
import { zipSync } from 'fflate';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';

const root = new URL('../', import.meta.url);
const read = (file: string) => readFile(new URL(file, root), 'utf8');
const { version, license } = JSON.parse(await read('package.json'));
const manifest = { ...JSON.parse(await read('extension.template.json')), version };
const header = (await read('src/header.txt')).replace('{{version}}', version).trimEnd();

const compile = (entryPoints: Record<string, string>, minify: boolean) =>
    build({
        absWorkingDir: fileURLToPath(root),
        entryPoints,
        minify,
        outdir: 'dist',
        format: 'iife',
        bundle: true,
        write: false,
        target: 'es2022',
        charset: 'utf8',
        legalComments: 'none',
        define: { __APS_VERSION__: JSON.stringify(version) },
        banner: { js: "// Generated with npm run build. Edit the source modules.\n'use strict';" },
    });

const [installer, extension] = await Promise.all([
    compile({ userscript: 'src/main.ts' }, false),
    compile({ aps: 'extension/page.ts', relay: 'extension/relay.ts', popup: 'extension/popup.ts' }, true),
]);
const scripts: Record<string, string> = {};
for (const file of [...installer.outputFiles, ...extension.outputFiles]) {
    const name = file.path.split(/[\\/]/).at(-1)!;
    new Script(file.text, { filename: name });
    scripts[name] = file.text;
}
const userscript = header + '\n\n' + scripts['userscript.js'];
delete scripts['userscript.js'];
const files: Record<string, string> = {
    'manifest.json': JSON.stringify(manifest, null, 2) + '\n',
    'popup.html': await read('extension/popup.html'),
    'popup.css': await read('extension/popup.css'),
    LICENSE: await read('LICENSE'),
};
for (const [name, text] of Object.entries(scripts)) {
    files[name] = '// SPDX-License-Identifier: ' + license + '\n' + text;
}

const entries = [
    ...manifest.content_scripts.flatMap((entry: { js: string[] }) => entry.js),
    manifest.action.default_popup,
];
for (const name of entries) if (!files[name]) throw new Error('Missing extension file ' + name);
if (process.argv.includes('--check')) {
    if ((await read('APS.user.js')) !== userscript)
        throw new Error('APS.user.js is stale. Run npm run build and commit the regenerated file.');
} else {
    const directory = new URL('dist/extension/', root);
    await mkdir(directory, { recursive: true });
    // Both distributions and the archive come from this one in-memory build.
    // Pin order and timestamps so working-directory leftovers cannot enter a ZIP.
    const entries: [string, Buffer][] = Object.keys(files)
        .sort()
        .map((name) => [name, Buffer.from(files[name])]);
    const archive = zipSync(Object.fromEntries(entries), { level: 9, mtime: new Date(2000, 0, 1) });
    await Promise.all([
        writeFile(new URL('APS.user.js', root), userscript),
        writeFile(new URL('dist/APS-chromium.zip', root), archive),
        ...entries.map(([name, data]) => writeFile(new URL(name, directory), data)),
    ]);
    console.log('Built APS ' + version + ' userscript, unpacked extension and APS-chromium.zip');
}
