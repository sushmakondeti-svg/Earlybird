const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

(async () => {
    const rootDir = path.join(__dirname, '..');
    const sourceDbPath = path.join(rootDir, 'data', 'earlybird.db');
    const dbPath = path.join(__dirname, 'data', `auth-access-policy-${process.pid}-${Date.now()}.db`);
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);

    const sourceDb = new Database(sourceDbPath, { readonly: true });
    await sourceDb.backup(dbPath);
    sourceDb.close();

    const fixtureDb = new Database(dbPath);
    const adminUser = fixtureDb.prepare("SELECT email FROM users WHERE lower(email) = 'admin@earlybird.com' LIMIT 1").get();
    const deliveryUser = fixtureDb.prepare("SELECT email FROM users WHERE lower(email) = 'delivery@earlybird.com' LIMIT 1").get();
    assert.ok(adminUser, 'admin fixture user missing');
    assert.ok(deliveryUser, 'delivery fixture user missing');
    fixtureDb.close();

    process.env.EARLYBIRD_DB_PATH = dbPath;
    process.env.NODE_ENV = 'development';
    process.env.ALLOW_INSECURE_DEV_JWT = '1';
    process.env.ENABLE_TRIGGER_AUTOSTART = '0';
    process.env.RUN_STARTUP_MORNING_AUTOMATION = '0';
    process.env.ENABLE_OUTBOX_WORKER_AUTOSTART = '0';
    process.env.ENABLE_TRACKING_RETENTION_AUTOSTART = '0';
    process.env.ENABLE_DELIVERY_UNIQUENESS_STARTUP = '0';
    process.env.ENABLE_TRIGGER_CONFIG_HYDRATION = '0';

    const { app } = require('../backend/serve-local-v7');
    const server = await new Promise((resolve) => {
        const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    function base64url(value) {
        return Buffer.from(JSON.stringify(value)).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    }

    function makeToken(payload) {
        return `${base64url({ alg: 'none', typ: 'JWT' })}.${base64url(payload)}.`;
    }

    async function request(pathname, token) {
        const headers = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch(baseUrl + pathname, { headers });
        let body = {};
        try {
            body = await res.json();
        } catch (_e) {
            body = {};
        }
        return { status: res.status, body };
    }

    try {
        const publicBranding = await request('/api/branding');
        assert.strictEqual(publicBranding.status, 200, 'branding should remain public');

        const anonymousCustomers = await request('/api/customers');
        assert.strictEqual(anonymousCustomers.status, 401, 'anonymous customer list should require auth');

        const adminToken = makeToken({ email: adminUser.email, role: 'CUSTOMER', name: 'Admin Fixture' });
        const adminSession = await request('/api/auth/session', adminToken);
        assert.strictEqual(adminSession.status, 200, 'known admin DB role should authenticate');
        assert.strictEqual(adminSession.body.role, 'ADMIN', 'DB role should override spoofed token role');

        const deliveryToken = makeToken({ email: deliveryUser.email, role: 'ADMIN', name: 'Delivery Fixture' });
        const deliveryBilling = await request('/api/billing', deliveryToken);
        assert.strictEqual(deliveryBilling.status, 403, 'delivery user must not read billing by spoofing token role');

        const unknownAdminToken = makeToken({ email: 'unknown-admin-spoof@example.com', role: 'ADMIN', name: 'Spoof' });
        const unknownBilling = await request('/api/billing', unknownAdminToken);
        assert.strictEqual(unknownBilling.status, 403, 'unknown unsigned token role must not grant admin access');
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }

    console.log('auth access policy test passed');
})();
