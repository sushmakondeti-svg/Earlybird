const assert = require('assert');
const http = require('http');
const { db, initDb } = require('./database');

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

function expectStatus(response, expected, label) {
    assert.strictEqual(
        response.status,
        expected,
        `${label} expected ${expected}, got ${response.status}. body=${JSON.stringify(response.data)}`
    );
}

async function startServerInProcess() {
    process.env.ALLOW_INSECURE_DEV_JWT = '1';
    process.env.ENABLE_TRIGGER_AUTOSTART = '0';
    process.env.RUN_STARTUP_MORNING_AUTOMATION = '0';

    const { app } = require('./serve-local-v7');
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
    initDb();

    const stamp = Date.now();
    const customText = `TP6_WA_RUNTIME_${stamp}`;
    let textMessageId = '';
    let templateMessageId = '';
    let mediaMessageId = '';
    let server;

    const tokens = {
        admin: makeJwt({ email: `tp6_admin_${stamp}@example.com`, role: 'ADMIN', sub: `TP6_ADMIN_${stamp}` }),
        marketing: makeJwt({ email: `tp6_marketing_${stamp}@example.com`, role: 'MARKETING', sub: `TP6_MKT_${stamp}` }),
        delivery: makeJwt({ email: `tp6_delivery_${stamp}@example.com`, role: 'DELIVERY', sub: `TP6_DEL_${stamp}` })
    };

    try {
        server = await startServerInProcess();

        const templatesAdmin = await request('/whatsapp/templates', { token: tokens.admin });
        expectStatus(templatesAdmin, 200, 'Admin list templates');
        assert.ok(Array.isArray(templatesAdmin.data), 'Templates response should be an array');

        const sendMissingPhone = await request('/whatsapp/send', {
            method: 'POST',
            token: tokens.admin,
            body: { message: 'No phone' }
        });
        expectStatus(sendMissingPhone, 400, 'Send without phone should fail');

        const sendMissingContent = await request('/whatsapp/send', {
            method: 'POST',
            token: tokens.admin,
            body: { to: '919999999999' }
        });
        expectStatus(sendMissingContent, 400, 'Send without template/message should fail');

        const sendTemplate = await request('/whatsapp/send', {
            method: 'POST',
            token: tokens.marketing,
            body: {
                to: '91-99999-00001',
                templateName: 'delivery_done',
                params: ['Alpha', 'Beta']
            }
        });
        expectStatus(sendTemplate, 200, 'Marketing send template message');
        templateMessageId = String(sendTemplate.data?.messageId || sendTemplate.data?.messages?.[0]?.id || '');
        assert.ok(templateMessageId, 'Template send should return messageId');

        const sendText = await request('/whatsapp/send', {
            method: 'POST',
            token: tokens.admin,
            body: {
                to: '91 99999 00002',
                message: customText
            }
        });
        expectStatus(sendText, 200, 'Admin send custom text message');
        textMessageId = String(sendText.data?.messageId || sendText.data?.messages?.[0]?.id || '');
        assert.ok(textMessageId, 'Text send should return messageId');

        const sendMediaBad = await request('/whatsapp/send-media', {
            method: 'POST',
            token: tokens.delivery,
            body: { to: '919999900003' }
        });
        expectStatus(sendMediaBad, 400, 'Send media without URL should fail');

        const sendMedia = await request('/whatsapp/send-media', {
            method: 'POST',
            token: tokens.delivery,
            body: {
                to: '919999900003',
                mediaUrl: 'https://example.com/sample.jpg',
                caption: 'phase6 media'
            }
        });
        expectStatus(sendMedia, 200, 'Delivery send media');
        mediaMessageId = String(sendMedia.data?.messageId || '');
        assert.ok(mediaMessageId, 'Media send should return messageId');

        const textRow = db.prepare(`
            SELECT type, payload_json as payload
            FROM whatsapp_messages
            WHERE message_id = ?
        `).get(textMessageId);
        assert.ok(textRow, 'Text message row should exist');
        const textPayload = JSON.parse(textRow.payload || '{}');
        assert.strictEqual(String(textRow.type || ''), 'TEXT', 'Text send should persist as TEXT');
        assert.strictEqual(String(textPayload.message || ''), customText, 'Text payload should preserve message');

        const templateRow = db.prepare(`
            SELECT type, payload_json as payload
            FROM whatsapp_messages
            WHERE message_id = ?
        `).get(templateMessageId);
        assert.ok(templateRow, 'Template message row should exist');
        const templatePayload = JSON.parse(templateRow.payload || '{}');
        assert.strictEqual(String(templateRow.type || ''), 'TEMPLATE', 'Template send should persist as TEMPLATE');
        assert.strictEqual(String(templatePayload.templateName || ''), 'delivery_done', 'Template payload name mismatch');
        assert.ok(Array.isArray(templatePayload.params), 'Template payload params should be array');

        const mediaRow = db.prepare(`
            SELECT type, payload_json as payload
            FROM whatsapp_messages
            WHERE message_id = ?
        `).get(mediaMessageId);
        assert.ok(mediaRow, 'Media message row should exist');
        const mediaPayload = JSON.parse(mediaRow.payload || '{}');
        assert.strictEqual(String(mediaRow.type || ''), 'MEDIA', 'Media send should persist as MEDIA');
        assert.strictEqual(String(mediaPayload.mediaUrl || ''), 'https://example.com/sample.jpg', 'Media payload url mismatch');

        const statsList = await request('/whatsapp/stats?limit=50', { token: tokens.admin });
        expectStatus(statsList, 200, 'Admin whatsapp stats list');
        assert.ok(Array.isArray(statsList.data), 'Stats with limit should return list');

        const statsText = statsList.data.find((row) => String(row.messageId) === textMessageId);
        assert.ok(statsText, 'Stats list should include text message');
        assert.strictEqual(String(statsText.message || ''), customText, 'Stats should expose text message');

        const statsTemplate = statsList.data.find((row) => String(row.messageId) === templateMessageId);
        assert.ok(statsTemplate, 'Stats list should include template message');
        assert.strictEqual(String(statsTemplate.templateName || ''), 'delivery_done', 'Stats should expose templateName');

        const statsMarketingDenied = await request('/whatsapp/stats?limit=5', { token: tokens.marketing });
        expectStatus(statsMarketingDenied, 403, 'Marketing stats should be admin-only');

        console.log('PASS: Phase 6 WhatsApp runtime checks completed.');
    } finally {
        try {
            if (textMessageId) db.prepare('DELETE FROM whatsapp_messages WHERE message_id = ?').run(textMessageId);
            if (templateMessageId) db.prepare('DELETE FROM whatsapp_messages WHERE message_id = ?').run(templateMessageId);
            if (mediaMessageId) db.prepare('DELETE FROM whatsapp_messages WHERE message_id = ?').run(mediaMessageId);
        } catch (_e) {
            // best-effort cleanup
        }
        await stopServer(server);
    }
}

run().catch((err) => {
    console.error('FAIL:', err);
    process.exitCode = 1;
});
