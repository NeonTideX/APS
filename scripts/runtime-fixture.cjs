'use strict';

const { buildSync } = require('esbuild');
const { Script } = require('node:vm');
const path = require('node:path');
const { version } = require('../package.json');

// Compile the production modules once per test file. Each case gets fresh
// singletons and a controlled clock, without starting the browser entry point.
const sources = [
    'adapters', 'config', 'core', 'discovery', 'dispatch', 'events', 'learning',
    'lifecycle', 'playback', 'recovery', 'runtime', 'scheduler', 'startup', 'state', 'strategies'
];
const { outputFiles } = buildSync({
    stdin: {
        contents: sources.map(name => "export * from './" + name + ".js';").join('\n'),
        resolveDir: path.resolve(__dirname, '../src')
    },
    define: { __APS_VERSION__: JSON.stringify(version) },
    bundle: true, write: false, target: 'es2022', format: 'iife', globalName: 'runtime'
});
const script = new Script(outputFiles[0].text + '\nruntime', { filename: 'aps-test.js' });

exports.createRuntime = (globals = {}) => script.runInNewContext({
    AbortController, structuredClone, performance, queueMicrotask,
    navigator: { onLine: true }, location: { hostname: 'example.test', pathname: '/' },
    ...globals
}, { timeout: 1000 });
