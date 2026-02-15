#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const REPORT_DIR = path.join(ROOT, 'data', 'reports');
const REPORT_FILE = path.join(REPORT_DIR, 'a1-gate.latest.json');

const MAX_RETRIES = 1;
const STATIC_PARALLEL_BATCH = [
    'check:phase4',
    'test:phase5:wiring-contract',
    'test:phase6:whatsapp-contract',
    'test:phase8:api-contract'
];
const SEQUENTIAL_BATCH = [
    'test:phase8:rbac',
    'test:phase8:smoke',
    'test:phase10:baseline'
];

function nowIso() {
    return new Date().toISOString();
}

function runScriptOnce(scriptName) {
    return new Promise((resolve) => {
        const startedAt = Date.now();
        const proc = process.platform === 'win32'
            ? spawn('cmd.exe', ['/c', `npm.cmd run ${scriptName}`], {
                cwd: ROOT,
                env: { ...process.env },
                stdio: 'inherit'
            })
            : spawn('npm', ['run', scriptName], {
                cwd: ROOT,
                env: { ...process.env },
                stdio: 'inherit'
            });
        proc.on('error', (error) => {
            resolve({
                ok: false,
                exitCode: -1,
                error: String(error && error.message ? error.message : error),
                startedAt: new Date(startedAt).toISOString(),
                finishedAt: nowIso(),
                durationMs: Date.now() - startedAt
            });
        });
        proc.on('close', (code) => {
            resolve({
                ok: code === 0,
                exitCode: Number(code),
                startedAt: new Date(startedAt).toISOString(),
                finishedAt: nowIso(),
                durationMs: Date.now() - startedAt
            });
        });
    });
}

async function runWithRetry(scriptName, retries) {
    let attempt = 0;
    const attempts = [];
    while (attempt <= retries) {
        attempt += 1;
        const result = await runScriptOnce(scriptName);
        attempts.push({ attempt, ...result });
        if (result.ok) {
            return {
                script: scriptName,
                ok: true,
                retriesUsed: attempt - 1,
                attempts
            };
        }
    }
    return {
        script: scriptName,
        ok: false,
        retriesUsed: retries,
        attempts
    };
}

async function runParallelBatch(batchScripts, retries) {
    const runners = batchScripts.map((script) => runWithRetry(script, retries));
    return Promise.all(runners);
}

async function runSequentialBatch(batchScripts, retries) {
    const out = [];
    for (const script of batchScripts) {
        const result = await runWithRetry(script, retries);
        out.push(result);
        if (!result.ok) break;
    }
    return out;
}

function flattenResults(results) {
    return results.reduce((acc, item) => acc.concat(item), []);
}

function summarize(results) {
    const all = flattenResults(results);
    const failed = all.filter((r) => !r.ok);
    const passed = all.filter((r) => r.ok);
    return {
        total: all.length,
        passed: passed.length,
        failed: failed.length,
        failedScripts: failed.map((f) => f.script),
        retriesUsedTotal: all.reduce((s, r) => s + Number(r.retriesUsed || 0), 0)
    };
}

async function main() {
    fs.mkdirSync(REPORT_DIR, { recursive: true });

    const startedAt = nowIso();
    const staticResults = await runParallelBatch(STATIC_PARALLEL_BATCH, MAX_RETRIES);
    const staticFailures = staticResults.filter((r) => !r.ok);

    let sequentialResults = [];
    if (!staticFailures.length) {
        sequentialResults = await runSequentialBatch(SEQUENTIAL_BATCH, MAX_RETRIES);
    }

    const resultTree = [staticResults, sequentialResults];
    const summary = summarize(resultTree);
    const report = {
        startedAt,
        finishedAt: nowIso(),
        mode: 'hybrid-parallel',
        rationale: {
            staticBatch: 'Runs in parallel for speed (no live server lifecycle dependency).',
            sequentialBatch: 'Runs one-by-one for reliability (live server/db/report side effects).'
        },
        config: {
            retriesPerScript: MAX_RETRIES,
            staticParallelBatch: STATIC_PARALLEL_BATCH,
            sequentialBatch: SEQUENTIAL_BATCH
        },
        summary,
        results: {
            staticParallel: staticResults,
            sequential: sequentialResults
        }
    };

    fs.writeFileSync(REPORT_FILE, JSON.stringify(report, null, 2));

    if (summary.failed > 0) {
        console.error('FAIL A1 gate');
        console.error(`- Failed scripts: ${summary.failedScripts.join(', ')}`);
        console.error(`- Report: ${path.relative(ROOT, REPORT_FILE)}`);
        process.exit(1);
    }

    console.log('PASS A1 gate');
    console.log(`- Scripts: ${summary.total}, retries used: ${summary.retriesUsedTotal}`);
    console.log(`- Report: ${path.relative(ROOT, REPORT_FILE)}`);
}

main().catch((error) => {
    console.error('FAIL A1 gate');
    console.error(error && error.stack ? error.stack : String(error));
    process.exit(1);
});
