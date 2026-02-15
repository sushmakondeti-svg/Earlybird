#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const stamp = Date.now();
const workDir = path.join(__dirname, 'data', 'tmp', 'test-runs', `tmp_a3_api_hardening_${stamp}`);
fs.mkdirSync(workDir, { recursive: true });

process.env.EARLYBIRD_DB_PATH = path.join(workDir, 'a3-api-hardening.db');
process.env.ALLOW_INSECURE_DEV_JWT = '1';
process.env.ENABLE_TRIGGER_AUTOSTART = '0';
process.env.RUN_STARTUP_MORNING_AUTOMATION = '0';
process.env.EARLYBIRD_API_JSON_LIMIT = '1kb';
process.env.EARLYBIRD_RATE_LIMIT_AUTH_PER_MIN = '4';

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

function request(endpoint, { method = 'GET', body = null, token = null, rawBody = null, headers = {} } = {}) {
    return new Promise((resolve, reject) => {
        const payload = rawBody !== null
            ? String(rawBody)
            : (body !== null ? JSON.stringify(body) : null);
        const reqHeaders = {
            'Content-Type': 'application/json',
            ...headers
        };
        if (token) reqHeaders.Authorization = `Bearer ${token}`;
        if (payload !== null) reqHeaders['Content-Length'] = Buffer.byteLength(payload);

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
                        // Keep raw for non-JSON payloads.
                    }
                    resolve({
                        status: res.statusCode,
                        data,
                        raw,
                        headers: res.headers || {}
                    });
                });
            }
        );
        req.on('error', reject);
        if (payload !== null) req.write(payload);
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
    const tokens = {
        admin: makeJwt({
            email: `a3_admin_${stamp}@example.com`,
            role: 'ADMIN',
            sub: `A3_ADMIN_${stamp}`
        })
    };

    let server;
    try {
        server = await startServerInProcess();

        const health = await request('/health');
        assert.strictEqual(health.status, 200, 'Health route should pass');
        assert.ok(health.headers['x-correlation-id'], 'x-correlation-id header should be present');

        const invalidPayment = await request('/billing/payment', {
            method: 'POST',
            token: tokens.admin,
            body: { customerId: 'A3_TEST' }
        });
        assert.strictEqual(invalidPayment.status, 400, 'Invalid billing/payment payload should be rejected');
        assert.strictEqual(invalidPayment.data.code, 'VALIDATION_ERROR', 'Expected validation error code');
        assert.ok(invalidPayment.data.correlationId, 'Validation errors should include correlationId');

        const badJson = await request('/portal/login', {
            method: 'POST',
            rawBody: '{bad json'
        });
        assert.strictEqual(badJson.status, 400, 'Invalid JSON should return 400');
        assert.strictEqual(badJson.data.code, 'INVALID_JSON', 'Invalid JSON should return INVALID_JSON');

        const hugePayload = await request('/portal/login', {
            method: 'POST',
            body: {
                customerId: 'A3_PAYLOAD',
                token: 'x'.repeat(4096)
            }
        });
        assert.strictEqual(hugePayload.status, 413, 'Large payload should be rejected');
        assert.strictEqual(hugePayload.data.code, 'PAYLOAD_TOO_LARGE', 'Expected payload-too-large code');

        const authBurst = [];
        for (let i = 0; i < 5; i += 1) {
            authBurst.push(await request('/portal/login', {
                method: 'POST',
                body: { customerId: `A3_RATE_${i}`, token: `TOKEN_${i}` }
            }));
        }
        assert.strictEqual(authBurst[4].status, 429, 'Auth rate limit should trigger on burst');
        assert.strictEqual(authBurst[4].data.code, 'RATE_LIMIT_EXCEEDED', 'Expected auth rate-limit code');

        console.log('PASS test-a3-api-hardening');
        console.log('- Correlation IDs: enabled');
        console.log('- JSON body limit enforcement: enabled');
        console.log('- Mutation payload validation: enabled');
        console.log('- Auth route-class rate limiting: enabled');
    } finally {
        await stopServer(server);
    }
}

run().catch((err) => {
    console.error('FAIL test-a3-api-hardening');
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
});
