import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRuntime } from '../scripts/runtime-fixture.ts';
import { test } from 'node:test';

test('userscript metadata and runtime version match the package release', () => {
    const root = path.resolve(import.meta.dirname, '..');
    const source = readFileSync(path.join(root, 'APS.user.js'), 'utf8');
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.ok(source.startsWith('// ==UserScript=='));
    assert.equal(source.match(/^\/\/ @version\s+(\S+)/m)?.[1], pkg.version);

    assert.equal(createRuntime().APS.version, pkg.version);
    assert.equal(pkg.license, 'GPL-3.0-or-later');
    assert.equal(source.match(/^\/\/ @license\s+(\S+)/m)?.[1], pkg.license);
});
