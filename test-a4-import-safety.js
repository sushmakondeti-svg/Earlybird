#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const stamp = Date.now();
const workDir = path.join(__dirname, 'data', 'tmp', 'test-runs', `tmp_a4_import_safety_${stamp}`);
fs.mkdirSync(workDir, { recursive: true });

process.env.EARLYBIRD_DB_PATH = path.join(workDir, 'a4-import-safety.db');
process.env.ALLOW_INSECURE_DEV_JWT = '1';
process.env.ENABLE_TRIGGER_AUTOSTART = '0';
process.env.RUN_STARTUP_MORNING_AUTOMATION = '0';

const { db } = require('./database');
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
                        // Keep raw
                    }
                    resolve({ status: res.statusCode, data, raw, headers: res.headers || {} });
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

async function run() {
    const month = new Date().toISOString().slice(0, 7);
    const areaId = `A4_AREA_${stamp}`;
    const customerId = `A4_CUST_${stamp}`;

    const tokens = {
        admin: makeJwt({
            email: `a4_admin_${stamp}@example.com`,
            role: 'ADMIN',
            sub: `A4_ADMIN_${stamp}`
        })
    };

    let server;
    try {
        server = await startServerInProcess();

        const area = await request('/areas', {
            method: 'POST',
            token: tokens.admin,
            body: { areaId, name: 'A4 Area' }
        });
        assert.strictEqual(area.status, 200, 'Area creation should pass');

        const onboard = await request('/marketing/onboard', {
            method: 'POST',
            token: tokens.admin,
            body: {
                customerId,
                name: 'A4 Customer',
                mobile: `9${String(stamp).slice(-9)}`,
                address: 'A4 Lane',
                areaId
            }
        });
        assert.ok(onboard.status === 200 || onboard.status === 201, 'Customer onboarding should pass');

        const commit1 = await request('/smart-import/commit', {
            method: 'POST',
            token: tokens.admin,
            body: {
                entityType: 'customers',
                rows: [{
                    customerId,
                    name: 'A4 Customer Updated',
                    mobile: `9${String(stamp).slice(-9)}`,
                    address: 'Address One',
                    areaId
                }]
            }
        });
        assert.strictEqual(commit1.status, 200, 'First smart import commit should pass');
        assert.strictEqual(commit1.data.replay, false, 'First commit should not be replay');

        const before = db.prepare(`
            SELECT id, created_at as createdAt, address
            FROM customers
            WHERE customer_id = ?
        `).get(customerId);
        assert.ok(before && before.id, 'Customer row should exist after first commit');

        const commit2 = await request('/smart-import/commit', {
            method: 'POST',
            token: tokens.admin,
            body: {
                entityType: 'customers',
                rows: [{
                    customerId,
                    name: 'A4 Customer Updated',
                    mobile: `9${String(stamp).slice(-9)}`,
                    address: 'Address Two',
                    areaId
                }]
            }
        });
        assert.strictEqual(commit2.status, 200, 'Second smart import commit should pass');
        assert.strictEqual(commit2.data.replay, false, 'Second commit should be a real update');

        const after = db.prepare(`
            SELECT id, created_at as createdAt, address
            FROM customers
            WHERE customer_id = ?
        `).get(customerId);
        assert.strictEqual(before.id, after.id, 'Upsert should preserve customer row id (non-destructive)');
        assert.strictEqual(before.createdAt, after.createdAt, 'Upsert should preserve created_at');
        assert.strictEqual(after.address, 'Address Two', 'Latest value should be updated');

        const commit3 = await request('/smart-import/commit', {
            method: 'POST',
            token: tokens.admin,
            body: {
                entityType: 'customers',
                rows: [{
                    customerId,
                    name: 'A4 Customer Updated',
                    mobile: `9${String(stamp).slice(-9)}`,
                    address: 'Address Two',
                    areaId
                }]
            }
        });
        assert.strictEqual(commit3.status, 200, 'Third smart import commit should return replay result');
        assert.strictEqual(commit3.data.replay, true, 'Duplicate commit should be replay-safe');
        assert.strictEqual(commit3.data.imported, 0, 'Replay should not import new rows');

        const lockMonth = await request('/billing/close', {
            method: 'PUT',
            token: tokens.admin,
            body: { month }
        });
        assert.strictEqual(lockMonth.status, 200, 'Billing close should pass');
        assert.strictEqual(lockMonth.data.locked, true, 'Month should be locked');

        const blockedImport = await request('/import-export/import-sheet', {
            method: 'POST',
            token: tokens.admin,
            body: {
                sheetName: 'payments',
                data: [{
                    customerId,
                    amount: 150,
                    date: `${month}-15`,
                    mode: 'UPI'
                }]
            }
        });
        assert.strictEqual(blockedImport.status, 409, 'Locked-month payment import should be blocked');
        assert.ok(
            String(blockedImport.data.error || '').toLowerCase().includes('locked month'),
            'Blocked import should mention locked month'
        );

        const plainImport1 = await request('/import-export/import-sheet', {
            method: 'POST',
            token: tokens.admin,
            body: {
                sheetName: 'areas',
                data: [{ areaId: `A4_AREA_DUP_${stamp}`, name: 'A4 Duplicate Area', shifts: 'MORNING' }]
            }
        });
        assert.strictEqual(plainImport1.status, 200, 'First import-sheet commit should pass');
        assert.strictEqual(plainImport1.data.replay, false, 'First import should not be replay');

        const plainImport2 = await request('/import-export/import-sheet', {
            method: 'POST',
            token: tokens.admin,
            body: {
                sheetName: 'areas',
                data: [{ areaId: `A4_AREA_DUP_${stamp}`, name: 'A4 Duplicate Area', shifts: 'MORNING' }]
            }
        });
        assert.strictEqual(plainImport2.status, 200, 'Second import-sheet call should return replay result');
        assert.strictEqual(plainImport2.data.replay, true, 'Duplicate import-sheet payload should be replay-safe');

        console.log('PASS test-a4-import-safety');
        console.log('- Non-destructive upsert validated for smart-import customer updates');
        console.log('- Duplicate commit fingerprint protection validated (smart-import + import-export)');
        console.log(`- Locked-month import blocked for payments: ${month}`);
    } finally {
        await stopServer(server);
    }
}

run().catch((err) => {
    console.error('FAIL test-a4-import-safety');
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
});
