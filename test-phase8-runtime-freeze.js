#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const LEGACY_RUNTIME_FILES = [
    'serve-local.js',
    'serve-local-v6.js',
    'serve-v3.js',
    'serve-local-real.js',
    'serve-local-real-v2.js',
    'serve-minimal.js'
];

function main() {
    for (const relPath of LEGACY_RUNTIME_FILES) {
        const absPath = path.join(ROOT, relPath);
        assert.ok(fs.existsSync(absPath), `Legacy runtime file missing: ${relPath}`);

        const source = fs.readFileSync(absPath, 'utf8');
        assert.ok(
            source.includes('PHASE8_FROZEN_RUNTIME'),
            `${relPath} must include PHASE8_FROZEN_RUNTIME marker`
        );
        assert.ok(
            /require\(\s*['"]\.\/serve-local-v7['"]\s*\)/.test(source),
            `${relPath} must forward to serve-local-v7.js`
        );
        assert.ok(
            !/app\.(get|post|put|delete|patch)\(/.test(source),
            `${relPath} should not define route handlers after freeze`
        );
    }

    console.log('PASS test-phase8-runtime-freeze');
    console.log(`- Frozen runtime wrappers checked: ${LEGACY_RUNTIME_FILES.length}`);
}

main();

