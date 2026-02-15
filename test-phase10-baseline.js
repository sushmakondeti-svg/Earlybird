#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');

const stamp = Date.now();
const rootDir = __dirname;
const reportDir = path.join(rootDir, 'data', 'reports');
const workDir = path.join(rootDir, 'data', 'tmp', 'test-runs', `tmp_phase10_baseline_${stamp}`);

fs.mkdirSync(reportDir, { recursive: true });
fs.mkdirSync(workDir, { recursive: true });

process.env.EARLYBIRD_DB_PATH = path.join(workDir, 'phase10-baseline.db');
process.env.ALLOW_INSECURE_DEV_JWT = '1';
process.env.ENABLE_TRIGGER_AUTOSTART = '0';
process.env.RUN_STARTUP_MORNING_AUTOMATION = '0';

const { app } = require('./serve-local-v7');

let activePort = 5016;

function toBase64Url(input) {
    return Buffer.from(JSON.stringify(input))
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');
}

function makeJwt(payload) {
    const header = { alg: 'HS256', typ: 'JWT' };
    return `${toBase64Url(header)}.${toBase64Url(payload)}.sig`;
}

function request(endpoint, { method = 'GET', body = null, token = null } = {}) {
    return new Promise((resolve, reject) => {
        const payload = body ? JSON.stringify(body) : null;
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;
        if (payload) headers['Content-Length'] = Buffer.byteLength(payload);

        const req = http.request(
            {
                hostname: '127.0.0.1',
                port: activePort,
                path: `/api${endpoint}`,
                method,
                headers
            },
            (res) => {
                let raw = '';
                res.on('data', (chunk) => { raw += chunk; });
                res.on('end', () => {
                    let data = raw;
                    try {
                        data = raw ? JSON.parse(raw) : {};
                    } catch (_e) {
                        // keep raw
                    }
                    resolve({ status: res.statusCode, data, raw });
                });
            }
        );
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
    });
}

async function startServerInProcess() {
    return new Promise((resolve, reject) => {
        const server = app.listen(0, () => {
            const address = server.address();
            activePort = Number(address?.port || 5016);
            resolve(server);
        });
        server.once('error', reject);
    });
}

async function stopServer(server) {
    if (!server) return;
    await new Promise((resolve) => server.close(() => resolve()));
}

function percentile(values, p) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Number(sorted[idx].toFixed(2));
}

function avg(values) {
    if (!values.length) return 0;
    return Number((values.reduce((s, v) => s + v, 0) / values.length).toFixed(2));
}

async function benchmarkRoute(routeConfig) {
    const {
        name,
        endpoint,
        token,
        method = 'GET',
        body = null,
        totalRequests = 150,
        concurrency = 10
    } = routeConfig;

    // Warmup
    for (let i = 0; i < 5; i++) {
        await request(endpoint, { method, body, token });
    }

    let nextIndex = 0;
    const latencies = [];
    let ok = 0;
    let error = 0;
    const statusBuckets = {};
    const started = process.hrtime.bigint();

    async function worker() {
        while (true) {
            const idx = nextIndex++;
            if (idx >= totalRequests) break;

            const t0 = process.hrtime.bigint();
            try {
                const res = await request(endpoint, { method, body, token });
                const elapsedMs = Number(process.hrtime.bigint() - t0) / 1e6;
                latencies.push(elapsedMs);

                const status = Number(res.status || 0);
                statusBuckets[status] = (statusBuckets[status] || 0) + 1;
                if (status >= 200 && status < 400) ok++;
                else error++;
            } catch (_e) {
                const elapsedMs = Number(process.hrtime.bigint() - t0) / 1e6;
                latencies.push(elapsedMs);
                error++;
                statusBuckets[0] = (statusBuckets[0] || 0) + 1;
            }
        }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    const totalDurationSec = Number(process.hrtime.bigint() - started) / 1e9;
    const throughput = totalDurationSec > 0 ? Number((totalRequests / totalDurationSec).toFixed(2)) : 0;

    return {
        name,
        endpoint,
        method,
        totalRequests,
        concurrency,
        ok,
        error,
        errorRatePct: Number((((error / Math.max(totalRequests, 1)) * 100)).toFixed(2)),
        throughputReqPerSec: throughput,
        latencyMs: {
            avg: avg(latencies),
            p50: percentile(latencies, 50),
            p95: percentile(latencies, 95),
            p99: percentile(latencies, 99),
            max: Number((latencies.length ? Math.max(...latencies) : 0).toFixed(2))
        },
        statusBuckets
    };
}

function runStaticSecurityScan() {
    const serverFile = path.join(rootDir, 'backend', 'serve-local-v7.js');
    const source = fs.readFileSync(serverFile, 'utf8');
    const lines = source.split(/\r?\n/);

    const routeRows = [];
    const routeRegex = /app\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/;
    for (const line of lines) {
        const m = line.match(routeRegex);
        if (!m) continue;
        const method = String(m[1] || '').toUpperCase();
        const endpoint = String(m[2] || '');
        const guarded = /(requireAdmin|requireRoles|requireAuth)/.test(line);
        routeRows.push({ method, endpoint, guarded });
    }

    const mutating = routeRows.filter((r) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method));
    const mutatingUnguarded = mutating.filter((r) => !r.guarded);

    return {
        scannedFile: 'backend/serve-local-v7.js',
        totalRoutesDetected: routeRows.length,
        mutatingRoutesDetected: mutating.length,
        mutatingDecoratorUnguarded: mutatingUnguarded.length,
        authSignals: {
            allowInsecureDevJwtFlag: source.includes('ALLOW_INSECURE_DEV_JWT'),
            nonProdInsecureFallbackDefault: source.includes("process.env.NODE_ENV !== 'production'"),
            publicMutationAllowlistDefined: source.includes('PUBLIC_MUTATION_ALLOWLIST')
        },
        hardeningMiddlewareSignals: {
            helmet: /helmet\(/.test(source),
            rateLimit: /(rateLimit|express-rate-limit)/.test(source),
            csrf: /\b(csurf|csrf)\b/.test(source)
        },
        sampleUnguardedMutations: mutatingUnguarded.slice(0, 12)
    };
}

function runDependencyAudit() {
    function fromParsedAudit(parsed, code = 0, source = 'inline') {
        const vuln = parsed.metadata?.vulnerabilities || {};
        const total = Number(vuln.total || 0);
        return {
            status: total > 0 ? 'FAIL' : 'PASS',
            code,
            source,
            summary: {
                total,
                critical: Number(vuln.critical || 0),
                high: Number(vuln.high || 0),
                moderate: Number(vuln.moderate || 0),
                low: Number(vuln.low || 0),
                info: Number(vuln.info || 0)
            },
            raw: parsed
        };
    }

    function tryParseAuditText(raw) {
        if (typeof raw !== 'string') return null;
        const normalized = raw.replace(/^\uFEFF/, '').replace(/\u0000/g, '').trim();
        if (!normalized) return null;
        try {
            return JSON.parse(normalized);
        } catch (_e) {
            return null;
        }
    }

    function tryParseAuditBuffer(buffer) {
        if (!buffer || !buffer.length) return null;
        return (
            tryParseAuditText(buffer.toString('utf8')) ||
            tryParseAuditText(buffer.toString('utf16le')) ||
            tryParseAuditText(buffer.toString('latin1'))
        );
    }

    const capturedPath = path.join(reportDir, 'a7a-npm-audit.json');
    if (fs.existsSync(capturedPath)) {
        try {
            const parsed = tryParseAuditBuffer(fs.readFileSync(capturedPath));
            if (parsed) {
                return fromParsedAudit(parsed, 0, 'data/reports/a7a-npm-audit.json');
            }
        } catch (_e) {
            // fallback to live attempt below
        }
    }

    const commandResult = spawnSync('npm.cmd', ['audit', '--json'], {
        cwd: rootDir,
        encoding: 'utf8',
        timeout: 180000
    });

    const output = String(commandResult.stdout || '').trim();
    const parsedLive = tryParseAuditText(output);
    if (parsedLive) {
        try {
            fs.writeFileSync(capturedPath, `${JSON.stringify(parsedLive, null, 2)}\n`, 'utf8');
        } catch (_e) {
            // best-effort cache refresh only
        }
        return fromParsedAudit(parsedLive, Number(commandResult.status || 0), 'live npm audit');
    }

    return {
        status: 'UNAVAILABLE',
        code: Number(commandResult.status || 0),
        stdout: output.slice(0, 4000),
        stderr: String(commandResult.stderr || '').trim()
    };
}

async function runBackupRestoreDrill(adminToken) {
    const baseAreaId = `A7A_BASE_${stamp}`;
    const postBackupAreaId = `A7A_AFTER_${stamp}`;

    const createBaseArea = await request('/areas', {
        method: 'POST',
        token: adminToken,
        body: { areaId: baseAreaId, name: 'A7A Base Area' }
    });
    assert.strictEqual(createBaseArea.status, 200, `Create base area failed: ${JSON.stringify(createBaseArea.data)}`);

    const createBackup = await request('/backup/create', {
        method: 'POST',
        token: adminToken,
        body: { label: `A7A_BASELINE_${stamp}` }
    });
    assert.strictEqual(createBackup.status, 200, `Create backup failed: ${JSON.stringify(createBackup.data)}`);
    const backupId = createBackup.data?.backup?.backupId;
    assert.ok(backupId, 'Backup ID should be present');

    const mutateAfterBackup = await request('/areas', {
        method: 'POST',
        token: adminToken,
        body: { areaId: postBackupAreaId, name: 'A7A Post Backup Mutation' }
    });
    assert.strictEqual(mutateAfterBackup.status, 200, `Post-backup mutation failed: ${JSON.stringify(mutateAfterBackup.data)}`);

    const areasBefore = await request('/areas', { method: 'GET', token: adminToken });
    assert.strictEqual(areasBefore.status, 200, `List areas before restore failed: ${JSON.stringify(areasBefore.data)}`);
    const beforeIds = new Set((areasBefore.data || []).map((a) => String(a.areaId || a.area_id || '')));
    assert.ok(beforeIds.has(baseAreaId), 'Base area should exist before restore');
    assert.ok(beforeIds.has(postBackupAreaId), 'Post-backup area should exist before restore');

    const restore = await request('/backup/restore', {
        method: 'POST',
        token: adminToken,
        body: { backupId }
    });
    assert.strictEqual(restore.status, 200, `Restore failed: ${JSON.stringify(restore.data)}`);

    const areasAfter = await request('/areas', { method: 'GET', token: adminToken });
    assert.strictEqual(areasAfter.status, 200, `List areas after restore failed: ${JSON.stringify(areasAfter.data)}`);
    const afterIds = new Set((areasAfter.data || []).map((a) => String(a.areaId || a.area_id || '')));

    const postBackupRolledBack = !afterIds.has(postBackupAreaId);
    const basePreserved = afterIds.has(baseAreaId);

    return {
        passed: postBackupRolledBack && basePreserved,
        backupId,
        postBackupRolledBack,
        basePreserved,
        restoredFrom: restore.data?.restoredFrom || null,
        safetyBackup: restore.data?.safetyBackup || null
    };
}

function buildMarkdownReport(report) {
    const dep = report.dependencyAudit;
    const depSummary = dep.summary
        ? `total=${dep.summary.total}, critical=${dep.summary.critical}, high=${dep.summary.high}, moderate=${dep.summary.moderate}, low=${dep.summary.low}`
        : 'not available';

    const loadRows = report.loadProfile.routes
        .map((r) => `|${r.name}|${r.method} ${r.endpoint}|${r.totalRequests}|${r.concurrency}|${r.errorRatePct}%|${r.throughputReqPerSec}|${r.latencyMs.p95}|${r.latencyMs.p99}|`)
        .join('\n');

    return `# Phase 10 Baseline Certification (A7a)

Date: ${report.generatedAt}
Commit SHA: ${report.commitSha}

## 1. Baseline Status

- Evidence package ready: **${report.baselineEvidenceReady ? 'YES' : 'NO'}**
- Dependency audit status: **${dep.status}** (${depSummary})
- Backup/restore drill: **${report.backupRestore.passed ? 'PASS' : 'FAIL'}**

## 2. Security Baseline Scan

- Total routes detected (line-level): ${report.staticSecurity.totalRoutesDetected}
- Mutating routes detected: ${report.staticSecurity.mutatingRoutesDetected}
- Mutating decorator-unguarded routes: ${report.staticSecurity.mutatingDecoratorUnguarded}
- Insecure JWT fallback signal present: ${report.staticSecurity.authSignals.nonProdInsecureFallbackDefault}
- Public mutation allowlist present: ${report.staticSecurity.authSignals.publicMutationAllowlistDefined}
- Hardening middleware present:
  - helmet: ${report.staticSecurity.hardeningMiddlewareSignals.helmet}
  - rate-limit: ${report.staticSecurity.hardeningMiddlewareSignals.rateLimit}
  - csrf: ${report.staticSecurity.hardeningMiddlewareSignals.csrf}

## 3. Baseline Load Profile (Critical Routes)

|Route|Endpoint|Requests|Concurrency|Error Rate|Throughput (req/s)|P95 (ms)|P99 (ms)|
|---|---|---:|---:|---:|---:|---:|---:|
${loadRows}

## 4. Backup/Restore Drill

- Backup ID: ${report.backupRestore.backupId}
- Restored from backup: ${report.backupRestore.restoredFrom}
- Safety backup created: ${report.backupRestore.safetyBackup}
- Post-backup mutation rolled back: ${report.backupRestore.postBackupRolledBack}
- Base state preserved: ${report.backupRestore.basePreserved}

## 5. Artifacts

- JSON evidence: \`data/reports/phase10-baseline-certification.latest.json\`
- Markdown summary: \`PHASE10_BASELINE_CERTIFICATION.md\`
`;
}

async function run() {
    const tokens = {
        admin: makeJwt({ email: `phase10_admin_${stamp}@example.com`, role: 'ADMIN', sub: `P10_ADMIN_${stamp}` }),
        marketing: makeJwt({ email: `phase10_marketing_${stamp}@example.com`, role: 'MARKETING', sub: `P10_MARKETING_${stamp}` })
    };

    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    const areaId = `A_P10_${stamp}`;
    const productId = `P_P10_${stamp}`;
    const customerId = `CUST_P10_${stamp}`;
    const requestId = `REQ_P10_${stamp}`;

    let server;
    try {
        server = await startServerInProcess();

        // Seed baseline fixture data for load and backup drill.
        const createArea = await request('/areas', {
            method: 'POST',
            token: tokens.admin,
            body: { areaId, name: 'Phase10 Area' }
        });
        assert.strictEqual(createArea.status, 200, `Create area failed: ${JSON.stringify(createArea.data)}`);

        const createProduct = await request('/products', {
            method: 'POST',
            token: tokens.admin,
            body: { productId, name: 'Phase10 Milk', unit: 'L', price: 65, category: 'Milk' }
        });
        assert.strictEqual(createProduct.status, 200, `Create product failed: ${JSON.stringify(createProduct.data)}`);

        const onboard = await request('/marketing/onboard', {
            method: 'POST',
            token: tokens.marketing,
            body: {
                customerId,
                name: 'Phase10 Customer',
                mobile: `9${String(stamp).slice(-9)}`,
                address: 'Phase10 Street',
                areaId,
                productId,
                qty: 1,
                scheduleType: 'DAILY',
                shift: 'MORNING',
                startDate: today,
                paymentMode: 'CASH'
            }
        });
        assert.strictEqual(onboard.status, 201, `Onboarding failed: ${JSON.stringify(onboard.data)}`);

        const generateDeliveries = await request('/deliveries/generate', {
            method: 'POST',
            token: tokens.admin,
            body: { date: today }
        });
        assert.strictEqual(generateDeliveries.status, 200, `Generate deliveries failed: ${JSON.stringify(generateDeliveries.data)}`);

        const generateBills = await request('/billing/generate', {
            method: 'POST',
            token: tokens.admin,
            body: { month }
        });
        assert.strictEqual(generateBills.status, 200, `Generate bills failed: ${JSON.stringify(generateBills.data)}`);

        const createReq = await request('/marketing/request', {
            method: 'POST',
            token: tokens.admin,
            body: {
                requestId,
                customerId,
                type: 'QTY_CHANGE',
                details: { qty: 2, reason: 'Phase10 baseline profile' }
            }
        });
        assert.strictEqual(createReq.status, 200, `Create request failed: ${JSON.stringify(createReq.data)}`);

        const staticSecurity = runStaticSecurityScan();
        const dependencyAudit = runDependencyAudit();

        const routes = [
            { name: 'auth.users.me', endpoint: '/users/me', token: tokens.admin },
            { name: 'billing.list', endpoint: `/billing?month=${month}&customerId=${encodeURIComponent(customerId)}`, token: tokens.admin },
            { name: 'deliveries.list', endpoint: `/deliveries?date=${today}&customerId=${encodeURIComponent(customerId)}`, token: tokens.admin },
            { name: 'requests.pending', endpoint: '/requests/pending', token: tokens.admin }
        ];

        const loadResults = [];
        for (const route of routes) {
            const metrics = await benchmarkRoute({
                ...route,
                totalRequests: 150,
                concurrency: 10
            });
            loadResults.push(metrics);
        }

        const backupRestore = await runBackupRestoreDrill(tokens.admin);
        assert.ok(backupRestore.passed, 'Backup/restore drill should pass');

        let commitSha = 'UNKNOWN';
        const commitPrimary = spawnSync('git', ['rev-parse', 'HEAD'], {
            cwd: rootDir,
            encoding: 'utf8'
        });
        const primaryOut = String(commitPrimary.stdout || '').trim();
        if (primaryOut) {
            commitSha = primaryOut;
        } else {
            const commitFallback = spawnSync('git', ['-C', rootDir, 'rev-parse', 'HEAD'], {
                encoding: 'utf8'
            });
            const fallbackOut = String(commitFallback.stdout || '').trim();
            if (fallbackOut) {
                commitSha = fallbackOut;
            }
        }
        if (!commitSha || commitSha === 'UNKNOWN') {
            const commitFromEnv = String(process.env.PHASE_BASELINE_COMMIT_SHA || '').trim();
            if (commitFromEnv) commitSha = commitFromEnv;
        }

        const report = {
            generatedAt: new Date().toISOString(),
            phase: 'A7a Baseline Certification Pass (non-final)',
            commitSha,
            baselineEvidenceReady:
                backupRestore.passed &&
                loadResults.every((r) => r.totalRequests > 0) &&
                staticSecurity.totalRoutesDetected > 0,
            staticSecurity,
            dependencyAudit,
            loadProfile: {
                routes: loadResults
            },
            backupRestore
        };

        const jsonPath = path.join(reportDir, `phase10-baseline-certification-${stamp}.json`);
        const jsonLatestPath = path.join(reportDir, 'phase10-baseline-certification.latest.json');
        fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));
        fs.writeFileSync(jsonLatestPath, JSON.stringify(report, null, 2));

        const mdPath = path.join(rootDir, 'PHASE10_BASELINE_CERTIFICATION.md');
        fs.writeFileSync(mdPath, buildMarkdownReport(report));

        console.log('PASS test-phase10-baseline');
        console.log(`- Evidence ready: ${report.baselineEvidenceReady}`);
        console.log(`- Dependency audit status: ${dependencyAudit.status}`);
        if (dependencyAudit.summary) {
            console.log(`- Dependency vulnerabilities: total=${dependencyAudit.summary.total}, high=${dependencyAudit.summary.high}, critical=${dependencyAudit.summary.critical}`);
        }
        console.log(`- Backup/restore drill: ${backupRestore.passed ? 'PASS' : 'FAIL'}`);
        console.log(`- Report JSON: ${path.relative(rootDir, jsonLatestPath)}`);
        console.log(`- Report MD: ${path.relative(rootDir, mdPath)}`);
    } finally {
        await stopServer(server);
    }
}

run().catch((err) => {
    console.error('FAIL test-phase10-baseline');
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
});
