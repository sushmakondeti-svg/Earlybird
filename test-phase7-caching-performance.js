#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const stamp = Date.now();
const workDir = path.join(__dirname, 'data', 'tmp', 'test-runs', `tmp_phase7_caching_${stamp}`);
fs.mkdirSync(workDir, { recursive: true });

process.env.EARLYBIRD_DB_PATH = path.join(workDir, 'phase7-caching.db');
process.env.ALLOW_INSECURE_DEV_JWT = '1';
process.env.ENABLE_TRIGGER_AUTOSTART = '0';
process.env.RUN_STARTUP_MORNING_AUTOMATION = '0';
process.env.ENABLE_API_RESPONSE_CACHE = '1';
process.env.EARLYBIRD_API_CACHE_TTL_MS = '20000';
process.env.EARLYBIRD_API_CACHE_MAX_ENTRIES = '200';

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
    const areaId = `P7_AREA_${stamp}`;
    const productId = `P7_PROD_${stamp}`;
    const customerId = `P7_CUST_${stamp}`;

    const admin = makeJwt({
        email: `phase7_admin_${stamp}@example.com`,
        role: 'ADMIN',
        sub: `PHASE7_ADMIN_${stamp}`
    });

    let server;
    try {
        server = await startServerInProcess();

        const createArea = await request('/areas', {
            method: 'POST',
            token: admin,
            body: { areaId, name: 'Phase7 Area' }
        });
        assert.strictEqual(createArea.status, 200, `Area create failed: ${JSON.stringify(createArea.data)}`);

        const createProduct = await request('/products', {
            method: 'POST',
            token: admin,
            body: { productId, name: 'Phase7 Milk', unit: 'L', price: 63, category: 'Milk' }
        });
        assert.strictEqual(createProduct.status, 200, `Product create failed: ${JSON.stringify(createProduct.data)}`);

        const onboard = await request('/marketing/onboard', {
            method: 'POST',
            token: admin,
            body: {
                customerId,
                name: 'Phase7 Customer',
                mobile: `9${String(stamp).slice(-9)}`,
                address: 'Phase7 Street',
                areaId
            }
        });
        assert.ok(onboard.status === 200 || onboard.status === 201, `Onboard failed: ${JSON.stringify(onboard.data)}`);

        const q = `/analytics/product-sales?month=${encodeURIComponent(month)}`;
        const first = await request(q, { token: admin });
        assert.strictEqual(first.status, 200, `First analytics call failed: ${JSON.stringify(first.data)}`);
        assert.strictEqual(String(first.headers['x-cache'] || '').toUpperCase(), 'MISS', 'First cacheable request should be MISS');

        const second = await request(q, { token: admin });
        assert.strictEqual(second.status, 200, `Second analytics call failed: ${JSON.stringify(second.data)}`);
        assert.strictEqual(String(second.headers['x-cache'] || '').toUpperCase(), 'HIT', 'Second cacheable request should be HIT');

        const mutate = await request('/products', {
            method: 'POST',
            token: admin,
            body: {
                productId: `P7_PROD_MUT_${stamp}`,
                name: 'Phase7 Curd',
                unit: 'KG',
                price: 80,
                category: 'Dairy'
            }
        });
        assert.strictEqual(mutate.status, 200, `Mutation request failed: ${JSON.stringify(mutate.data)}`);

        const third = await request(q, { token: admin });
        assert.strictEqual(third.status, 200, `Third analytics call failed: ${JSON.stringify(third.data)}`);
        assert.strictEqual(String(third.headers['x-cache'] || '').toUpperCase(), 'MISS', 'Cache should invalidate after successful mutation');

        const bypass = await request(`${q}&noCache=1`, { token: admin });
        assert.strictEqual(bypass.status, 200, `Bypass analytics call failed: ${JSON.stringify(bypass.data)}`);
        assert.strictEqual(String(bypass.headers['x-cache'] || '').toUpperCase(), 'BYPASS', 'noCache query should bypass cache');

        const stats = await request('/admin/cache/stats', { token: admin });
        assert.strictEqual(stats.status, 200, `Cache stats failed: ${JSON.stringify(stats.data)}`);
        assert.ok(stats.data && stats.data.success === true, 'Cache stats should return success');
        assert.ok(Number(stats.data.cache?.hits || 0) >= 1, 'Cache stats should record hit');
        assert.ok(Number(stats.data.cache?.misses || 0) >= 2, 'Cache stats should record misses');
        assert.ok(Number(stats.data.cache?.invalidations || 0) >= 1, 'Cache stats should record invalidation');

        const clear = await request('/admin/cache/clear', {
            method: 'POST',
            token: admin,
            body: { reason: 'phase7-test-clear' }
        });
        assert.strictEqual(clear.status, 200, `Cache clear failed: ${JSON.stringify(clear.data)}`);
        assert.strictEqual(clear.data.success, true, 'Cache clear should return success');

        console.log('PASS test-phase7-caching-performance');
        console.log('- Response cache MISS/HIT behavior verified on analytics route');
        console.log('- Mutation-triggered cache invalidation verified');
        console.log('- noCache bypass and admin cache stats/clear endpoints verified');
    } finally {
        await stopServer(server);
    }
}

run().catch((err) => {
    console.error('FAIL test-phase7-caching-performance');
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
});
