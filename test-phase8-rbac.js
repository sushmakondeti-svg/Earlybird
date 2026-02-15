#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const stamp = Date.now();
const workDir = path.join(__dirname, 'data', 'tmp', 'test-runs', `tmp_phase8_rbac_${stamp}`);
fs.mkdirSync(workDir, { recursive: true });

process.env.EARLYBIRD_DB_PATH = path.join(workDir, 'phase8-rbac.db');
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
                        // keep raw string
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

function assertRoleDenied(response, label) {
    assert.strictEqual(
        response.status,
        403,
        `${label} should return 403 for denied role. got=${response.status} body=${JSON.stringify(response.data)}`
    );
}

function assertRoleAllowed(response, label) {
    assert.notStrictEqual(
        response.status,
        401,
        `${label} should not return 401 for allowed role. body=${JSON.stringify(response.data)}`
    );
    assert.notStrictEqual(
        response.status,
        403,
        `${label} should not return 403 for allowed role. body=${JSON.stringify(response.data)}`
    );
    assert.ok(
        response.status < 500,
        `${label} should not fail with server error. got=${response.status} body=${JSON.stringify(response.data)}`
    );
}

async function run() {
    const tokens = {
        admin: makeJwt({ email: `phase8_admin_${stamp}@example.com`, role: 'ADMIN', sub: `P8_ADMIN_${stamp}` }),
        marketing: makeJwt({ email: `phase8_marketing_${stamp}@example.com`, role: 'MARKETING', sub: `P8_MARKETING_${stamp}` }),
        delivery: makeJwt({ email: `phase8_delivery_${stamp}@example.com`, role: 'DELIVERY', sub: `P8_DELIVERY_${stamp}` }),
        supplier: makeJwt({ email: `phase8_supplier_${stamp}@example.com`, role: 'SUPPLIER', sub: `P8_SUPPLIER_${stamp}` }),
        customer: makeJwt({ email: `phase8_customer_${stamp}@example.com`, role: 'CUSTOMER', sub: `P8_CUSTOMER_${stamp}` })
    };

    const cases = [
        { label: 'areas/create', method: 'POST', path: '/areas', body: {}, allow: 'admin', deny: 'marketing' },
        { label: 'areas/update', method: 'PUT', path: '/areas/P8_AREA', body: { name: 'x' }, allow: 'admin', deny: 'marketing' },
        { label: 'products/create', method: 'POST', path: '/products', body: {}, allow: 'admin', deny: 'marketing' },
        { label: 'products/update', method: 'PUT', path: '/products/P8_PRODUCT', body: {}, allow: 'admin', deny: 'marketing' },
        { label: 'deliveries/done', method: 'PUT', path: '/deliveries/999999/done', body: {}, allow: 'delivery', deny: 'marketing' },
        { label: 'deliveries/skip', method: 'PUT', path: '/deliveries/999999/skip', body: {}, allow: 'delivery', deny: 'marketing' },
        { label: 'deliveries/qty', method: 'PUT', path: '/deliveries/999999/qty', body: { qty: 1 }, allow: 'delivery', deny: 'marketing' },
        { label: 'billing/payment-approve', method: 'PUT', path: '/billing/payments/1/approve', body: {}, allow: 'admin', deny: 'marketing' },
        { label: 'billing/close', method: 'PUT', path: '/billing/close', body: {}, allow: 'admin', deny: 'delivery' },
        { label: 'billing/snapshot', method: 'POST', path: '/billing/snapshot', body: { month: '2026-02' }, allow: 'admin', deny: 'delivery' },
        { label: 'alerts/trigger/high-balance', method: 'POST', path: '/alerts/trigger/high-balance', body: { threshold: 1000 }, allow: 'admin', deny: 'marketing' },
        { label: 'alerts/trigger/overdue-40', method: 'POST', path: '/alerts/trigger/overdue-40', body: {}, allow: 'admin', deny: 'marketing' },
        { label: 'alerts/trigger/consecutive-misses', method: 'POST', path: '/alerts/trigger/consecutive-misses', body: {}, allow: 'admin', deny: 'marketing' },
        { label: 'alerts/trigger/delivery-delayed', method: 'POST', path: '/alerts/trigger/delivery-delayed', body: {}, allow: 'admin', deny: 'marketing' },
        { label: 'alerts/trigger/low-stock', method: 'POST', path: '/alerts/trigger/low-stock', body: {}, allow: 'admin', deny: 'marketing' },
        { label: 'alerts/trigger/new-request', method: 'POST', path: '/alerts/trigger/new-request', body: {}, allow: 'admin', deny: 'marketing' },
        { label: 'triggers/setup', method: 'POST', path: '/triggers/setup', body: { enabled: false }, allow: 'admin', deny: 'marketing' },
        { label: 'triggers/config-update', method: 'PUT', path: '/triggers/config', body: { enabled: false }, allow: 'admin', deny: 'marketing' },
        { label: 'triggers/run', method: 'POST', path: '/triggers/run/MORNING_6AM', body: {}, allow: 'admin', deny: 'marketing' },
        { label: 'subscriptions/cost-impact', method: 'POST', path: '/subscriptions/MISSING_SUB/cost-impact', body: {}, allow: 'marketing', deny: 'delivery' },
        { label: 'deliveries/optimize', method: 'POST', path: '/deliveries/optimize', body: {}, allow: 'delivery', deny: 'customer' },
        { label: 'alerts/create', method: 'POST', path: '/alerts', body: {}, allow: 'marketing', deny: 'delivery' },
        { label: 'qr/bulk', method: 'POST', path: '/qr/bulk', body: {}, allow: 'marketing', deny: 'customer' },
        { label: 'suppliers/update', method: 'PUT', path: '/suppliers/P8_SUP', body: {}, allow: 'supplier', deny: 'marketing' },
        { label: 'suppliers/payments/create', method: 'POST', path: '/suppliers/payments', body: {}, allow: 'supplier', deny: 'marketing' },
        { label: 'admin/init-data', method: 'GET', path: '/admin/init-data', body: null, allow: 'admin', deny: 'marketing' },
        { label: 'import-export/export-json', method: 'GET', path: '/import-export/export-json', body: null, allow: 'admin', deny: 'marketing' },
        { label: 'smart-import/pending', method: 'GET', path: '/smart-import/pending', body: null, allow: 'admin', deny: 'marketing' },
        { label: 'smart-import/history/delete', method: 'DELETE', path: '/smart-import/history/1', body: null, allow: 'admin', deny: 'marketing' },
        { label: 'whatsapp/stats', method: 'GET', path: '/whatsapp/stats?limit=5', body: null, allow: 'admin', deny: 'marketing' },
        { label: 'attendance/salary', method: 'POST', path: '/attendance/salary', body: {}, allow: 'admin', deny: 'delivery' },
        { label: 'errors/log', method: 'POST', path: '/errors/log', body: { message: 'phase8 guard test' }, allow: 'admin', deny: 'marketing' },
        { label: 'errors/test-function', method: 'POST', path: '/errors/test-function', body: { functionName: 'phase8GuardCheck' }, allow: 'admin', deny: 'marketing' },
        { label: 'errors/wrap', method: 'POST', path: '/errors/wrap', body: { functionName: 'phase8GuardWrap', args: [] }, allow: 'admin', deny: 'marketing' },
        { label: 'users/toggle', method: 'PUT', path: '/users/missing-user/toggle', body: {}, allow: 'admin', deny: 'marketing' },
        { label: 'errors/report', method: 'GET', path: '/errors/report', body: null, allow: 'admin', deny: 'marketing' },
        { label: 'errors/clear-old', method: 'DELETE', path: '/errors/clear-old?days=1', body: null, allow: 'admin', deny: 'marketing' },
        { label: 'attendance/duty-start', method: 'POST', path: '/attendance/duty-start', body: {}, allow: 'delivery', deny: 'admin' }
    ];

    let server;
    try {
        server = await startServerInProcess();

        const guestBlocked = await request('/products', { method: 'POST', body: {} });
        assert.strictEqual(
            guestBlocked.status,
            401,
            `Guest write block should return 401. got=${guestBlocked.status} body=${JSON.stringify(guestBlocked.data)}`
        );

        const weakPortalLogin = await request('/portal/login', { method: 'POST', body: { token: '9999999999' } });
        assert.strictEqual(
            weakPortalLogin.status,
            400,
            `Portal login should reject missing customerId. got=${weakPortalLogin.status} body=${JSON.stringify(weakPortalLogin.data)}`
        );

        const guestPortalOrderBlocked = await request('/portal/order', { method: 'POST', body: { customerId: 'ANY' } });
        assert.strictEqual(
            guestPortalOrderBlocked.status,
            401,
            `Portal order should require portal session. got=${guestPortalOrderBlocked.status} body=${JSON.stringify(guestPortalOrderBlocked.data)}`
        );

        const guestPortalRequestBlocked = await request('/portal/request', { method: 'POST', body: { customerId: 'ANY' } });
        assert.strictEqual(
            guestPortalRequestBlocked.status,
            401,
            `Portal request should require portal session. got=${guestPortalRequestBlocked.status} body=${JSON.stringify(guestPortalRequestBlocked.data)}`
        );

        for (const testCase of cases) {
            const denied = await request(testCase.path, {
                method: testCase.method,
                body: testCase.body,
                token: tokens[testCase.deny]
            });
            assertRoleDenied(denied, `${testCase.label} denied(${testCase.deny})`);

            const allowed = await request(testCase.path, {
                method: testCase.method,
                body: testCase.body,
                token: tokens[testCase.allow]
            });
            assertRoleAllowed(allowed, `${testCase.label} allowed(${testCase.allow})`);
        }

        console.log('PASS test-phase8-rbac');
        console.log(`- Privileged route checks: ${cases.length}`);
        console.log('- Guest write-block regression validated');
    } finally {
        await stopServer(server);
    }
}

run().catch((error) => {
    console.error('FAIL test-phase8-rbac');
    console.error(error && error.stack ? error.stack : String(error));
    process.exitCode = 1;
});
