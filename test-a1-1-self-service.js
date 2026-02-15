#!/usr/bin/env node
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');

const stamp = Date.now();
const workDir = path.join(__dirname, 'data', 'tmp', 'test-runs', `tmp_a1_1_self_service_${stamp}`);
fs.mkdirSync(workDir, { recursive: true });

process.env.EARLYBIRD_DB_PATH = path.join(workDir, 'a1-1-self-service.db');
process.env.ALLOW_INSECURE_DEV_JWT = '1';
process.env.ENABLE_TRIGGER_AUTOSTART = '0';
process.env.RUN_STARTUP_MORNING_AUTOMATION = '0';
process.env.EARLYBIRD_PAYMENTS_WEBHOOK_SECRET = `test_secret_${stamp}`;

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

function request(endpoint, { method = 'GET', body = null, token = null, headers = {} } = {}) {
    return new Promise((resolve, reject) => {
        const payload = body ? JSON.stringify(body) : null;
        const reqHeaders = {
            'Content-Type': 'application/json',
            ...headers
        };
        if (token) reqHeaders.Authorization = `Bearer ${token}`;
        if (payload) reqHeaders['Content-Length'] = Buffer.byteLength(payload);

        const req = http.request(
            {
                hostname: '127.0.0.1',
                port: activePort,
                path: `/api${endpoint}`,
                method,
                headers: reqHeaders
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
    const day = new Date().toISOString().slice(0, 10);
    const month = day.slice(0, 7);
    const areaId = `A1A_AREA_${stamp}`;
    const productId = `A1A_PROD_${stamp}`;
    const customerId = `A1A_CUST_${stamp}`;
    const customerEmail = `a1_customer_${stamp}@example.com`;

    const tokens = {
        admin: makeJwt({ email: `a1_admin_${stamp}@example.com`, role: 'ADMIN', sub: `A1_ADMIN_${stamp}` }),
        marketing: makeJwt({ email: `a1_marketing_${stamp}@example.com`, role: 'MARKETING', sub: `A1_MKT_${stamp}` }),
        delivery: makeJwt({ email: `a1_delivery_${stamp}@example.com`, role: 'DELIVERY', sub: `A1_DEL_${stamp}` }),
        customer: makeJwt({ email: customerEmail, role: 'CUSTOMER', sub: `A1_CUS_${stamp}` })
    };

    let server;
    try {
        server = await startServerInProcess();

        const area = await request('/areas', {
            method: 'POST',
            token: tokens.admin,
            body: { areaId, name: 'A1 Area' }
        });
        assert.strictEqual(area.status, 200, `Area create failed: ${JSON.stringify(area.data)}`);

        const product = await request('/products', {
            method: 'POST',
            token: tokens.admin,
            body: { productId, name: 'A1 Milk', unit: 'L', price: 62, category: 'Milk' }
        });
        assert.strictEqual(product.status, 200, `Product create failed: ${JSON.stringify(product.data)}`);

        const onboard = await request('/marketing/onboard', {
            method: 'POST',
            token: tokens.marketing,
            body: {
                customerId,
                name: 'A1 Customer',
                mobile: `9${String(stamp).slice(-9)}`,
                email: customerEmail,
                address: 'A1 Street',
                areaId
            }
        });
        assert.ok(onboard.status === 200 || onboard.status === 201, `Onboard failed: ${JSON.stringify(onboard.data)}`);

        const sub = await request('/subscriptions', {
            method: 'POST',
            token: tokens.admin,
            body: {
                subId: `SUB_A1_${stamp}`,
                customerId,
                productId,
                qty: 1,
                pattern: 'DAILY',
                shift: 'MORNING'
            }
        });
        assert.strictEqual(sub.status, 200, `Subscription create failed: ${JSON.stringify(sub.data)}`);
        const subId = sub.data?.subId || `SUB_A1_${stamp}`;

        const profile = await request('/customer/self-service/profile', { token: tokens.customer });
        assert.strictEqual(profile.status, 200, `Profile fetch failed: ${JSON.stringify(profile.data)}`);
        assert.strictEqual(profile.data.customerId, customerId, 'Profile customer mismatch');

        const pause = await request(`/customer/self-service/subscriptions/${subId}/pause`, {
            method: 'POST',
            token: tokens.customer,
            body: { startDate: day, endDate: day, reason: 'Vacation' }
        });
        assert.strictEqual(pause.status, 200, `Pause failed: ${JSON.stringify(pause.data)}`);

        const resume = await request(`/customer/self-service/subscriptions/${subId}/resume`, {
            method: 'POST',
            token: tokens.customer,
            body: { resumeDate: day }
        });
        assert.strictEqual(resume.status, 200, `Resume failed: ${JSON.stringify(resume.data)}`);

        const skip = await request(`/customer/self-service/subscriptions/${subId}/skip-day`, {
            method: 'POST',
            token: tokens.customer,
            body: { date: day, reason: 'Out of station' }
        });
        assert.strictEqual(skip.status, 200, `Skip-day failed: ${JSON.stringify(skip.data)}`);

        const addressChange = await request('/customer/self-service/address-change', {
            method: 'POST',
            token: tokens.customer,
            body: { address: 'A1 New Street', note: 'Landmark update' }
        });
        assert.strictEqual(addressChange.status, 200, `Address-change failed: ${JSON.stringify(addressChange.data)}`);

        const ticket = await request('/customer/self-service/tickets', {
            method: 'POST',
            token: tokens.customer,
            body: { category: 'DELIVERY', subject: 'Delay issue', description: 'Milk delivery delayed', priority: 'HIGH' }
        });
        assert.strictEqual(ticket.status, 200, `Ticket create failed: ${JSON.stringify(ticket.data)}`);

        const tickets = await request('/customer/self-service/tickets', { token: tokens.customer });
        assert.strictEqual(tickets.status, 200, `Ticket list failed: ${JSON.stringify(tickets.data)}`);
        assert.ok(Array.isArray(tickets.data) && tickets.data.length >= 1, 'Ticket list should contain at least one ticket');

        const intent = await request('/customer/self-service/payment-intents', {
            method: 'POST',
            token: tokens.customer,
            body: { amount: 100, month, provider: 'UPI' }
        });
        assert.strictEqual(intent.status, 200, `Payment intent failed: ${JSON.stringify(intent.data)}`);

        const mandatesCreate = await request('/customer/self-service/autopay/mandates', {
            method: 'POST',
            token: tokens.customer,
            body: { provider: 'UPI', maxAmount: 5000, frequency: 'MONTHLY', vpa: 'customer@upi' }
        });
        assert.strictEqual(mandatesCreate.status, 200, `Mandate create failed: ${JSON.stringify(mandatesCreate.data)}`);
        const mandateId = mandatesCreate.data.mandateId;

        const mandatesList = await request('/customer/self-service/autopay/mandates', { token: tokens.customer });
        assert.strictEqual(mandatesList.status, 200, `Mandate list failed: ${JSON.stringify(mandatesList.data)}`);
        assert.ok(Array.isArray(mandatesList.data) && mandatesList.data.length >= 1, 'Mandate list should contain rows');
        const initialMandate = (mandatesList.data || []).find((m) => m.mandateId === mandateId);
        assert.ok(initialMandate, 'Mandate should be returned in mandate list');

        const mandateActivate = await request(`/customer/self-service/autopay/mandates/${mandateId}/activate`, {
            method: 'PUT',
            token: tokens.customer
        });
        assert.strictEqual(mandateActivate.status, 200, `Mandate activate failed: ${JSON.stringify(mandateActivate.data)}`);
        assert.strictEqual(mandateActivate.data.status, 'ACTIVE', 'Mandate should become ACTIVE');

        const routeProgress = await request('/delivery/route-progress', {
            method: 'POST',
            token: tokens.delivery,
            body: { customerId, progressStatus: 'EN_ROUTE', etaMinutes: 18, note: '2 stops away' }
        });
        assert.strictEqual(routeProgress.status, 200, `Route progress failed: ${JSON.stringify(routeProgress.data)}`);

        const eta = await request('/customer/self-service/eta', { token: tokens.customer });
        assert.strictEqual(eta.status, 200, `ETA fetch failed: ${JSON.stringify(eta.data)}`);
        assert.strictEqual(eta.data.etaAvailable, true, 'ETA should be available after route progress');

        const voice = await request('/customer/self-service/search/voice', {
            method: 'POST',
            token: tokens.customer,
            body: { query: 'milk', limit: 5 }
        });
        assert.strictEqual(voice.status, 200, `Voice search failed: ${JSON.stringify(voice.data)}`);
        assert.ok(Array.isArray(voice.data.items), 'Voice search should return items array');

        const ocr = await request('/customer/self-service/orders/ocr', {
            method: 'POST',
            token: tokens.customer,
            body: { ocrText: 'A1 Milk 2', createOrder: true }
        });
        assert.strictEqual(ocr.status, 200, `OCR order parse failed: ${JSON.stringify(ocr.data)}`);
        assert.ok(Array.isArray(ocr.data.items), 'OCR response should include parsed items');
        assert.ok(ocr.data.orderId, 'OCR createOrder should return orderId');

        const webhookPayload = {
            eventId: `EVT_A1_${stamp}`,
            eventType: 'charge.succeeded',
            status: 'SUCCESS',
            provider: 'UPI',
            customerId,
            amount: 120,
            month,
            mandateId,
            transactionId: `TXN_A1_${stamp}`
        };
        const webhookSignature = crypto
            .createHmac('sha256', process.env.EARLYBIRD_PAYMENTS_WEBHOOK_SECRET)
            .update(JSON.stringify(webhookPayload))
            .digest('hex');

        const webhook = await request('/webhooks/payments', {
            method: 'POST',
            body: webhookPayload,
            headers: { 'x-webhook-signature': webhookSignature }
        });
        assert.strictEqual(webhook.status, 200, `Webhook process failed: ${JSON.stringify(webhook.data)}`);
        assert.strictEqual(webhook.data.processed, true, 'Webhook should be processed');

        const webhookDuplicate = await request('/webhooks/payments', {
            method: 'POST',
            body: webhookPayload,
            headers: { 'x-webhook-signature': webhookSignature }
        });
        assert.strictEqual(webhookDuplicate.status, 200, `Webhook duplicate retry failed: ${JSON.stringify(webhookDuplicate.data)}`);
        assert.strictEqual(Boolean(webhookDuplicate.data.duplicate), true, 'Webhook retry should be treated as duplicate');

        const mandatesAfterWebhook = await request('/customer/self-service/autopay/mandates', { token: tokens.customer });
        assert.strictEqual(mandatesAfterWebhook.status, 200, `Mandate list after webhook failed: ${JSON.stringify(mandatesAfterWebhook.data)}`);
        const webhookMandate = (mandatesAfterWebhook.data || []).find((m) => m.mandateId === mandateId);
        assert.ok(webhookMandate, 'Mandate should remain listable after webhook');
        assert.strictEqual(String(webhookMandate.status || '').toUpperCase(), 'ACTIVE', 'Mandate should remain ACTIVE after successful webhook');
        assert.strictEqual(String(webhookMandate.lastChargeStatus || '').toUpperCase(), 'SUCCESS', 'Mandate lastChargeStatus should be SUCCESS');

        const notifications = await request('/customer/self-service/notifications?limit=20', { token: tokens.customer });
        assert.strictEqual(notifications.status, 200, `Notification list failed: ${JSON.stringify(notifications.data)}`);
        assert.ok(Array.isArray(notifications.data.items), 'Notification list should return items array');
        assert.ok((notifications.data.items || []).length > 0, 'Notifications should exist after self-service operations');
        assert.ok(Number(notifications.data.unreadCount || 0) > 0, 'Unread count should be greater than zero');
        const firstNotification = notifications.data.items[0];
        assert.ok(firstNotification && firstNotification.notificationId, 'Notification should include notificationId');

        const readOne = await request(`/customer/self-service/notifications/${firstNotification.notificationId}/read`, {
            method: 'PUT',
            token: tokens.customer
        });
        assert.strictEqual(readOne.status, 200, `Mark notification read failed: ${JSON.stringify(readOne.data)}`);
        assert.strictEqual(readOne.data.status, 'READ', 'Single notification should be marked READ');

        const markAllRead = await request('/customer/self-service/notifications/read-all', {
            method: 'PUT',
            token: tokens.customer
        });
        assert.strictEqual(markAllRead.status, 200, `Mark all notifications read failed: ${JSON.stringify(markAllRead.data)}`);
        assert.ok(Number(markAllRead.data.updated || 0) >= 0, 'Bulk read update count should be numeric');

        const unreadAfterRead = await request('/customer/self-service/notifications?status=UNREAD&limit=20', { token: tokens.customer });
        assert.strictEqual(unreadAfterRead.status, 200, `Unread notification filter failed: ${JSON.stringify(unreadAfterRead.data)}`);
        assert.strictEqual((unreadAfterRead.data.items || []).length, 0, 'Unread notifications should be zero after read-all');

        const mandateRevoke = await request(`/customer/self-service/autopay/mandates/${mandateId}/revoke`, {
            method: 'PUT',
            token: tokens.customer,
            body: { reason: 'Customer requested cancellation' }
        });
        assert.strictEqual(mandateRevoke.status, 200, `Mandate revoke failed: ${JSON.stringify(mandateRevoke.data)}`);
        assert.strictEqual(mandateRevoke.data.status, 'REVOKED', 'Mandate should become REVOKED');

        console.log('PASS test-a1-1-self-service');
        console.log('- Self-service: pause/resume/skip/address/ticketing/payment-intent');
        console.log('- ETA + notifications: route-progress, ETA view, notification read flows');
        console.log('- Autopay: mandate create/activate/revoke + signed webhook reconciliation/idempotency');
        console.log('- Assistive ordering: voice-search + OCR parse/create-order');
    } finally {
        await stopServer(server);
    }
}

run().catch((err) => {
    console.error('FAIL test-a1-1-self-service');
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
});
