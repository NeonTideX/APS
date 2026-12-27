import { buildSync } from 'esbuild';
import { Script } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

// The same entry point provides static types and the isolated runtime bundle.
type Runtime = typeof import('./test-exports.ts');
const { outputFiles } = buildSync({
    entryPoints: [fileURLToPath(new URL('./test-exports.ts', import.meta.url))],
    define: { __APS_VERSION__: JSON.stringify(version) },
    bundle: true,
    write: false,
    target: 'es2022',
    format: 'iife',
    globalName: 'runtime',
});
const script = new Script(outputFiles[0].text + '\nruntime', { filename: 'aps-test.js' });

export const createRuntime = (globals: Record<string, unknown> = {}): Runtime =>
    script.runInNewContext(
        {
            AbortController,
            structuredClone,
            performance,
            queueMicrotask,
            navigator: { onLine: true },
            location: { hostname: 'example.test', pathname: '/' },
            ...globals,
        },
        { timeout: 1000 }
    );
