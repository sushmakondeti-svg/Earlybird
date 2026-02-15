#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const stamp = Date.now();
const workDir = path.join(__dirname, 'data', 'tmp', 'test-runs', `tmp_a2_financial_${stamp}`);
fs.mkdirSync(workDir, { recursive: true });

process.env.EARLYBIRD_DB_PATH = path.join(workDir, 'a2-financial.db');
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

async function run() {
    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    const admin = makeJwt({ email: `a2_admin_${stamp}@example.com`, role: 'ADMIN', sub: `A2_ADMIN_${stamp}` });
    const marketing = makeJwt({ email: `a2_marketing_${stamp}@example.com`, role: 'MARKETING', sub: `A2_MARKETING_${stamp}` });

    const areaId = `A2_AREA_${stamp}`;
    const productId = `A2_PROD_${stamp}`;
    const customerId = `A2_CUST_${stamp}`;
    const paymentKey = `A2_PAY_KEY_${stamp}`;
    const reconImportId = `A2_RECON_${stamp}`;

    let server;
    try {
        server = await startServerInProcess();

        const area = await request('/areas', { method: 'POST', token: admin, body: { areaId, name: 'A2 Area' } });
        assert.strictEqual(area.status, 200, `Area create failed: ${JSON.stringify(area.data)}`);

        const product = await request('/products', {
            method: 'POST',
            token: admin,
            body: { productId, name: 'A2 Milk', unit: 'L', price: 60, category: 'Milk' }
        });
        assert.strictEqual(product.status, 200, `Product create failed: ${JSON.stringify(product.data)}`);

        const onboard = await request('/marketing/onboard', {
            method: 'POST',
            token: marketing,
            body: {
                customerId,
                name: 'A2 Customer',
                mobile: `9${String(stamp).slice(-9)}`,
                address: 'A2 Street',
                areaId,
                productId,
                qty: 1,
                scheduleType: 'DAILY',
                shift: 'MORNING',
                startDate: today,
                paymentMode: 'CASH'
            }
        });
        assert.strictEqual(onboard.status, 201, `Onboard failed: ${JSON.stringify(onboard.data)}`);

        const generate = await request('/deliveries/generate', { method: 'POST', token: admin, body: { date: today } });
        assert.strictEqual(generate.status, 200, `Delivery generate failed: ${JSON.stringify(generate.data)}`);

        const deliveries = await request(`/deliveries?date=${today}&customerId=${encodeURIComponent(customerId)}`, {
            method: 'GET',
            token: admin
        });
        assert.strictEqual(deliveries.status, 200, `Delivery list failed: ${JSON.stringify(deliveries.data)}`);
        assert.ok(Array.isArray(deliveries.data) && deliveries.data.length > 0, 'Expected seeded delivery rows');

        const deliveryId = Number(deliveries.data[0].id || deliveries.data[0].deliveryId || 0);
        assert.ok(deliveryId > 0, 'Missing delivery id');
        const done = await request(`/deliveries/${deliveryId}/done`, { method: 'PUT', token: admin, body: {} });
        assert.strictEqual(done.status, 200, `Mark done failed: ${JSON.stringify(done.data)}`);

        const billGen = await request('/billing/generate', { method: 'POST', token: admin, body: { month } });
        assert.strictEqual(billGen.status, 200, `Bill generate failed: ${JSON.stringify(billGen.data)}`);

        const close = await request('/billing/close', { method: 'PUT', token: admin, body: { month } });
        assert.strictEqual(close.status, 200, `Bill close failed: ${JSON.stringify(close.data)}`);

        const genBlocked = await request('/billing/generate', { method: 'POST', token: admin, body: { month } });
        assert.strictEqual(genBlocked.status, 409, `Locked month should block generate: ${JSON.stringify(genBlocked.data)}`);

        const payBlocked = await request('/billing/payment', {
            method: 'POST',
            token: admin,
            body: { customerId, amount: 25, mode: 'CASH', reference: 'A2_LOCKED', month }
        });
        assert.strictEqual(payBlocked.status, 409, `Locked month should block payment: ${JSON.stringify(payBlocked.data)}`);

        const reconBlocked = await request('/reconciliation/apply', {
            method: 'POST',
            token: admin,
            body: {
                importId: reconImportId,
                month,
                payments: [{ customerId, amount: 10, date: `${month}-10`, ref: 'A2_LOCKED_REF', note: 'locked test' }]
            }
        });
        assert.strictEqual(reconBlocked.status, 409, `Locked month should block reconciliation apply: ${JSON.stringify(reconBlocked.data)}`);

        const reopen = await request('/billing/reopen', { method: 'PUT', token: admin, body: { month } });
        assert.strictEqual(reopen.status, 200, `Reopen failed: ${JSON.stringify(reopen.data)}`);

        const firstPay = await request('/billing/payment', {
            method: 'POST',
            token: admin,
            body: {
                customerId,
                amount: 70,
                mode: 'CASH',
                reference: 'A2_IDEMP',
                month,
                idempotencyKey: paymentKey
            }
        });
        assert.strictEqual(firstPay.status, 200, `First payment failed: ${JSON.stringify(firstPay.data)}`);
        assert.ok(firstPay.data.paymentId, 'First payment should return paymentId');

        const secondPay = await request('/billing/payment', {
            method: 'POST',
            token: admin,
            body: {
                customerId,
                amount: 70,
                mode: 'CASH',
                reference: 'A2_IDEMP',
                month,
                idempotencyKey: paymentKey
            }
        });
        assert.strictEqual(secondPay.status, 200, `Second payment failed: ${JSON.stringify(secondPay.data)}`);
        assert.strictEqual(secondPay.data.idempotent, true, `Second payment should be idempotent: ${JSON.stringify(secondPay.data)}`);
        assert.strictEqual(Number(secondPay.data.paymentId), Number(firstPay.data.paymentId), 'Idempotent payment should return same paymentId');

        const reconFirst = await request('/reconciliation/apply', {
            method: 'POST',
            token: admin,
            body: {
                importId: reconImportId,
                month,
                payments: [{ customerId, amount: 45, date: `${month}-12`, ref: 'A2_RECON_REF', note: 'first apply' }]
            }
        });
        assert.strictEqual(reconFirst.status, 200, `First reconciliation apply failed: ${JSON.stringify(reconFirst.data)}`);
        assert.strictEqual(Number(reconFirst.data.applied || 0), 1, `First reconciliation should apply 1: ${JSON.stringify(reconFirst.data)}`);

        const reconSecond = await request('/reconciliation/apply', {
            method: 'POST',
            token: admin,
            body: {
                importId: reconImportId,
                month,
                payments: [{ customerId, amount: 45, date: `${month}-12`, ref: 'A2_RECON_REF', note: 'second apply' }]
            }
        });
        assert.strictEqual(reconSecond.status, 200, `Second reconciliation apply failed: ${JSON.stringify(reconSecond.data)}`);
        assert.strictEqual(Number(reconSecond.data.applied || 0), 0, `Second reconciliation should be idempotent: ${JSON.stringify(reconSecond.data)}`);
        assert.ok(Number(reconSecond.data.idempotentSkips || 0) >= 1, `Expected idempotent skip count: ${JSON.stringify(reconSecond.data)}`);

        console.log('PASS test-a2-financial-safety');
        console.log(`- Locked month enforced for billing/reconciliation: ${month}`);
        console.log(`- Payment idempotency key validated: ${paymentKey}`);
        console.log(`- Reconciliation import replay protected: ${reconImportId}`);
    } finally {
        await stopServer(server);
    }
}

run().catch((error) => {
    console.error('FAIL test-a2-financial-safety');
    console.error(error && error.stack ? error.stack : String(error));
    process.exitCode = 1;
});
