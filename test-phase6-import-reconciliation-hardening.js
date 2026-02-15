#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const stamp = Date.now();
const workDir = path.join(__dirname, 'data', 'tmp', 'test-runs', `tmp_phase6_import_recon_${stamp}`);
fs.mkdirSync(workDir, { recursive: true });

process.env.EARLYBIRD_DB_PATH = path.join(workDir, 'phase6-import-recon.db');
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
                        // keep raw payload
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

async function run() {
    const areaId = `P6_AREA_${stamp}`;
    const productId = `P6_PROD_${stamp}`;
    const customerA = {
        customerId: `P6_CUST_A_${stamp}`,
        name: 'Ramesh Kumar',
        mobile: '9000000001',
        address: 'Line 1'
    };
    const customerB = {
        customerId: `P6_CUST_B_${stamp}`,
        name: 'Suresh Rao',
        mobile: '9000000002',
        address: 'Line 2'
    };

    const admin = makeJwt({
        email: `phase6_admin_${stamp}@example.com`,
        role: 'ADMIN',
        sub: `PHASE6_ADMIN_${stamp}`
    });

    let server;
    try {
        server = await startServerInProcess();

        const area = await request('/areas', {
            method: 'POST',
            token: admin,
            body: { areaId, name: 'Phase 6 Area' }
        });
        assert.strictEqual(area.status, 200, `Area create failed: ${JSON.stringify(area.data)}`);

        const product = await request('/products', {
            method: 'POST',
            token: admin,
            body: { productId, name: 'Phase6 Milk', unit: 'L', price: 64, category: 'Milk' }
        });
        assert.strictEqual(product.status, 200, `Product create failed: ${JSON.stringify(product.data)}`);

        const onboardA = await request('/marketing/onboard', {
            method: 'POST',
            token: admin,
            body: { ...customerA, areaId }
        });
        assert.ok(onboardA.status === 200 || onboardA.status === 201, `Customer A onboard failed: ${JSON.stringify(onboardA.data)}`);

        const onboardB = await request('/marketing/onboard', {
            method: 'POST',
            token: admin,
            body: { ...customerB, areaId }
        });
        assert.ok(onboardB.status === 200 || onboardB.status === 201, `Customer B onboard failed: ${JSON.stringify(onboardB.data)}`);

        const createSub = await request('/subscriptions', {
            method: 'POST',
            token: admin,
            body: {
                subId: `P6_SUB_EXIST_${stamp}`,
                customerId: customerA.customerId,
                productId,
                qty: 1,
                pattern: 'DAILY',
                shift: 'MORNING'
            }
        });
        assert.strictEqual(createSub.status, 200, `Subscription create failed: ${JSON.stringify(createSub.data)}`);
        const existingSubId = String(createSub.data?.subId || `P6_SUB_EXIST_${stamp}`);

        const detectNewSubs = await request('/smart-import/detect-new', {
            method: 'POST',
            token: admin,
            body: {
                entityType: 'subscriptions',
                rows: [
                    { subId: existingSubId, customerId: customerA.customerId, productId },
                    { subId: `P6_SUB_NEW_${stamp}`, customerId: customerA.customerId, productId }
                ]
            }
        });
        assert.strictEqual(detectNewSubs.status, 200, `detect-new subscriptions failed: ${JSON.stringify(detectNewSubs.data)}`);
        assert.strictEqual(Number(detectNewSubs.data.new || 0), 1, 'detect-new should classify one new subscription');

        const detectDuplicates = await request('/smart-import/detect-duplicates', {
            method: 'POST',
            token: admin,
            body: {
                entityType: 'customers',
                names: ['Ramesh Kumr', 'Suresh Raw'],
                threshold: 0.6,
                limit: 3
            }
        });
        assert.strictEqual(detectDuplicates.status, 200, `detect-duplicates failed: ${JSON.stringify(detectDuplicates.data)}`);
        assert.ok(Array.isArray(detectDuplicates.data.duplicates), 'detect-duplicates should return duplicates array');
        assert.ok(detectDuplicates.data.duplicates.some((d) =>
            String(d.input || '').toLowerCase().includes('ramesh')
            && String(d.existing || '').toLowerCase() === 'ramesh kumar'
        ), 'Expected fuzzy duplicate for Ramesh Kumr -> Ramesh Kumar');

        const autoCreate = await request('/smart-import/auto-create', {
            method: 'POST',
            token: admin,
            body: {
                entityType: 'customers',
                entities: [{ name: 'Ramesh Kumr', mobile: '9000000099', address: 'Temp line' }]
            }
        });
        assert.strictEqual(autoCreate.status, 200, `auto-create failed: ${JSON.stringify(autoCreate.data)}`);
        assert.ok(Array.isArray(autoCreate.data.pendingIds) && autoCreate.data.pendingIds.length === 1, 'auto-create should produce one pending id');
        const pendingId = String(autoCreate.data.pendingIds[0]);

        const propagate = await request('/smart-import/propagate-correction', {
            method: 'POST',
            token: admin,
            body: {
                entityType: 'customers',
                oldName: 'Ramesh Kumr',
                newName: 'Ramesh Kumar'
            }
        });
        assert.strictEqual(propagate.status, 200, `propagate-correction failed: ${JSON.stringify(propagate.data)}`);
        assert.ok(Number(propagate.data.pendingPayloadUpdated || 0) >= 1, 'propagate-correction should update at least one pending payload');
        assert.ok(propagate.data.resolutionId, 'propagate-correction should return resolutionId');

        const pendingAfterPropagate = await request('/smart-import/pending', {
            method: 'GET',
            token: admin
        });
        assert.strictEqual(pendingAfterPropagate.status, 200, `pending list failed: ${JSON.stringify(pendingAfterPropagate.data)}`);
        const pendingRow = (pendingAfterPropagate.data || []).find((r) => String(r.pendingId) === pendingId);
        assert.ok(pendingRow, 'Pending row should remain present after correction propagation');
        assert.strictEqual(String(pendingRow.name || ''), 'Ramesh Kumar', 'Pending entity_name should be propagated');
        assert.strictEqual(String(pendingRow.payload?.name || ''), 'Ramesh Kumar', 'Pending payload name should be propagated');

        const matchRes = await request('/reconciliation/match', {
            method: 'POST',
            token: admin,
            body: {
                transactions: [
                    {
                        date: '2026-02-15',
                        description: 'UPI payment from Ramesh Kumr',
                        amount: 120,
                        ref: `TXN_P6_A_${stamp}`
                    },
                    {
                        date: '2026-02-15',
                        description: 'Bank transfer +91-9000000002',
                        amount: 180,
                        ref: `TXN_P6_B_${stamp}`
                    },
                    {
                        date: '2026-02-15',
                        description: 'Unknown payer',
                        amount: 95,
                        ref: `TXN_P6_C_${stamp}`
                    }
                ]
            }
        });
        assert.strictEqual(matchRes.status, 200, `reconciliation match failed: ${JSON.stringify(matchRes.data)}`);
        assert.ok(Array.isArray(matchRes.data.matched), 'match response must include matched array');
        assert.ok(Array.isArray(matchRes.data.unmatched), 'match response must include unmatched array');

        const aliasMatch = (matchRes.data.matched || []).find((m) => String(m.ref || '').includes(`TXN_P6_A_${stamp}`));
        assert.ok(aliasMatch, 'Alias-based reconciliation match should exist');
        assert.strictEqual(String(aliasMatch.customerId || ''), customerA.customerId, 'Alias match should resolve to canonical customer');
        assert.ok(['NAME_ALIAS', 'NAME_FUZZY', 'NAME'].includes(String(aliasMatch.matchType || '')), 'Alias matchType should be name-based');

        const mobileMatch = (matchRes.data.matched || []).find((m) => String(m.ref || '').includes(`TXN_P6_B_${stamp}`));
        assert.ok(mobileMatch, 'Mobile-based reconciliation match should exist');
        assert.strictEqual(String(mobileMatch.customerId || ''), customerB.customerId, 'Mobile match should resolve by mobile');
        assert.strictEqual(String(mobileMatch.matchType || ''), 'MOBILE', 'Expected MOBILE matchType for phone-based match');

        const unmatched = (matchRes.data.unmatched || []).find((m) => String(m.ref || '').includes(`TXN_P6_C_${stamp}`));
        assert.ok(unmatched, 'Unknown transaction should remain unmatched');

        console.log('PASS test-phase6-import-reconciliation-hardening');
        console.log('- detect-new hardened for entity types without direct name columns');
        console.log('- fuzzy duplicate scoring + ranked suggestions validated');
        console.log('- correction propagation updates pending payload and stores resolution trail');
        console.log('- reconciliation fuzzy/alias + mobile matching validated');
    } finally {
        await stopServer(server);
    }
}

run().catch((err) => {
    console.error('FAIL test-phase6-import-reconciliation-hardening');
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
});
