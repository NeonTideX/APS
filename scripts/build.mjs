import { build } from 'esbuild';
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
    entryPoints: ['src/main.js'],
    format: 'iife',
    bundle: true,
    write: false,
    target: 'es2022',
    charset: 'utf8',
    legalComments: 'none',
    define: { __APS_VERSION__: JSON.stringify(version) }
});

const notice = '// Generated from src/ with npm run build. Edit the source modules.';
const runtime = notice + "\n'use strict';\n" + output.outputFiles[0].text;
const userscript = header + '\n\n' + runtime;
const extension = '// SPDX-License-Identifier: ' + license + '\n' + runtime;
const installer = new URL('APS.user.js', root);
const directory = new URL('dist/extension/', root);

if (process.argv.includes('--check')) {
    if (await read('APS.user.js') !== userscript) {
        throw new Error('APS.user.js is stale. Run npm run build and commit the regenerated file.');
    }
    new Script(extension, { filename: 'aps.js' });
} else {
    await mkdir(directory, { recursive: true });
    await Promise.all([
        writeFile(installer, userscript),
        writeFile(new URL('aps.js', directory), extension),
        writeFile(new URL('manifest.json', directory), JSON.stringify(manifest, null, 2) + '\n')
    ]);
    console.log('Built APS ' + version + ' in APS.user.js and dist/extension/');
}
