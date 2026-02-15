#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const stamp = Date.now();
const workDir = path.join(__dirname, 'data', 'tmp', 'test-runs', `tmp_phase8_smoke_${stamp}`);
fs.mkdirSync(workDir, { recursive: true });

process.env.EARLYBIRD_DB_PATH = path.join(workDir, 'phase8-smoke.db');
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

function expectStatus(response, expected, label) {
    assert.strictEqual(
        response.status,
        expected,
        `${label} expected ${expected}, got ${response.status}. body=${JSON.stringify(response.data)}`
    );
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
    const areaId = `A_P8_${stamp}`;
    const productId = `P_P8_${stamp}`;
    const customerId = `CUST_P8_${stamp}`;
    const requestId = `REQ_P8_${stamp}`;

    const tokens = {
        admin: makeJwt({ email: `phase8_admin_${stamp}@example.com`, role: 'ADMIN', sub: `P8_ADMIN_${stamp}` }),
        marketing: makeJwt({ email: `phase8_marketing_${stamp}@example.com`, role: 'MARKETING', sub: `P8_MARKETING_${stamp}` })
    };

    let server;
    try {
        server = await startServerInProcess();

        // 1) Onboarding flow
        const createArea = await request('/areas', {
            method: 'POST',
            token: tokens.admin,
            body: { areaId, name: 'Phase8 Area' }
        });
        expectStatus(createArea, 200, 'Create area');

        const createProduct = await request('/products', {
            method: 'POST',
            token: tokens.admin,
            body: { productId, name: 'Phase8 Milk', unit: 'L', price: 62, category: 'Milk' }
        });
        expectStatus(createProduct, 200, 'Create product');

        const onboard = await request('/marketing/onboard', {
            method: 'POST',
            token: tokens.marketing,
            body: {
                customerId,
                name: 'Phase8 Customer',
                mobile: `9${String(stamp).slice(-9)}`,
                address: 'Phase8 Street',
                areaId,
                productId,
                qty: 1,
                scheduleType: 'DAILY',
                shift: 'MORNING',
                startDate: today,
                paymentMode: 'CASH'
            }
        });
        expectStatus(onboard, 201, 'Marketing onboarding');
        assert.strictEqual(onboard.data.customerId, customerId, 'Onboarded customerId mismatch');
        assert.ok(Array.isArray(onboard.data.subIds) && onboard.data.subIds.length > 0, 'Onboarding should create subscription(s)');

        const customerRow = db.prepare('SELECT id FROM customers WHERE customer_id = ?').get(customerId);
        assert.ok(customerRow, 'Customer should exist after onboarding');

        const subscriptionRow = db.prepare(`
            SELECT s.id, s.sub_id as subId
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            WHERE c.customer_id = ?
            ORDER BY s.id DESC
            LIMIT 1
        `).get(customerId);
        assert.ok(subscriptionRow, 'Subscription should exist after onboarding');

        // 2) Daily delivery completion flow
        const generateDeliveries = await request('/deliveries/generate', {
            method: 'POST',
            token: tokens.admin,
            body: { date: today }
        });
        expectStatus(generateDeliveries, 200, 'Generate deliveries');

        const deliveryList = await request(`/deliveries?date=${today}&customerId=${encodeURIComponent(customerId)}`, {
            method: 'GET',
            token: tokens.admin
        });
        expectStatus(deliveryList, 200, 'List deliveries for onboarded customer');
        assert.ok(Array.isArray(deliveryList.data) && deliveryList.data.length > 0, 'Expected at least one generated delivery');

        const targetDelivery = deliveryList.data[0];
        const markDone = await request(`/deliveries/${encodeURIComponent(targetDelivery.id)}/done`, {
            method: 'PUT',
            token: tokens.admin,
            body: { qty: 1, notes: 'phase8 smoke done' }
        });
        expectStatus(markDone, 200, 'Mark delivery done');

        const doneRow = db.prepare('SELECT status FROM deliveries WHERE id = ?').get(Number(targetDelivery.id));
        assert.ok(doneRow, 'Done delivery row missing');
        assert.strictEqual(String(doneRow.status || '').toUpperCase(), 'DONE', 'Delivery status should be DONE');

        // 3) Billing + payment approval flow
        const generateBills = await request('/billing/generate', {
            method: 'POST',
            token: tokens.admin,
            body: { month }
        });
        expectStatus(generateBills, 200, 'Generate monthly bills');

        const bills = await request(`/billing?month=${month}&customerId=${encodeURIComponent(customerId)}`, {
            method: 'GET',
            token: tokens.admin
        });
        expectStatus(bills, 200, 'Fetch generated bills');
        assert.ok(Array.isArray(bills.data) && bills.data.length > 0, 'Expected generated bill for customer');

        const billAmount = Number(bills.data[0].amount || 0);
        const paymentAmount = billAmount > 0 ? Math.max(1, Math.min(billAmount, 50)) : 10;

        const recordPayment = await request('/billing/payment', {
            method: 'POST',
            token: tokens.admin,
            body: {
                customerId,
                amount: paymentAmount,
                mode: 'UPI',
                reference: `P8SMOKE_${stamp}`
            }
        });
        expectStatus(recordPayment, 200, 'Record payment');
        assert.ok(Number(recordPayment.data.paymentId) > 0, 'Payment ID should be returned');

        const approvePayment = await request(`/billing/payments/${recordPayment.data.paymentId}/approve`, {
            method: 'PUT',
            token: tokens.admin,
            body: {}
        });
        expectStatus(approvePayment, 200, 'Approve payment');

        const approvedPaymentRow = db.prepare('SELECT approved FROM payments WHERE id = ?').get(Number(recordPayment.data.paymentId));
        assert.ok(approvedPaymentRow, 'Approved payment row missing');
        assert.strictEqual(Number(approvedPaymentRow.approved || 0), 1, 'Payment should be marked approved');

        // 4) Request approval flow
        const createRequest = await request('/marketing/request', {
            method: 'POST',
            token: tokens.admin,
            body: {
                requestId,
                customerId,
                type: 'QTY_CHANGE',
                details: { qty: 2, reason: 'Phase8 smoke' }
            }
        });
        expectStatus(createRequest, 200, 'Create marketing request');
        assert.strictEqual(createRequest.data.requestId, requestId, 'Created requestId mismatch');

        const approveRequest = await request(`/requests/${encodeURIComponent(requestId)}/approve`, {
            method: 'PUT',
            token: tokens.admin,
            body: { note: 'Phase8 smoke approved' }
        });
        expectStatus(approveRequest, 200, 'Approve request');

        const requestRow = db.prepare('SELECT status FROM requests WHERE request_id = ?').get(requestId);
        assert.ok(requestRow, 'Request row should exist');
        assert.strictEqual(String(requestRow.status || '').toUpperCase(), 'APPROVED', 'Request status should be APPROVED');

        // 5) Trigger run flow
        const runTrigger = await request('/triggers/run/MORNING_6AM', {
            method: 'POST',
            token: tokens.admin,
            body: {}
        });
        expectStatus(runTrigger, 200, 'Run trigger job');
        assert.strictEqual(Boolean(runTrigger.data.success), true, 'Trigger run should return success=true');

        const runRow = db.prepare(`
            SELECT run_id as runId, status, job_name as jobName, source
            FROM scheduler_runs
            WHERE job_name = 'MORNING_6AM' AND source = 'manual_api'
            ORDER BY id DESC
            LIMIT 1
        `).get();
        assert.ok(runRow, 'scheduler_runs should contain manual MORNING_6AM entry');
        assert.strictEqual(String(runRow.jobName || ''), 'MORNING_6AM', 'Scheduler run job mismatch');
        assert.ok(['SUCCESS', 'FAILED'].includes(String(runRow.status || '').toUpperCase()), 'Scheduler run should complete with terminal status');

        console.log('PASS test-phase8-smoke');
        console.log(`- Customer onboarding ID: ${customerId}`);
        console.log(`- Delivery date: ${today}`);
        console.log(`- Billing month: ${month}`);
        console.log(`- Request ID: ${requestId}`);
    } finally {
        await stopServer(server);
    }
}

run().catch((error) => {
    console.error('FAIL test-phase8-smoke');
    console.error(error && error.stack ? error.stack : String(error));
    process.exitCode = 1;
});
