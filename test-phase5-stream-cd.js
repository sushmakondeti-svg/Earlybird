const assert = require('assert');
const http = require('http');
const { db, initDb } = require('./database');

let activePort = 5016;
const stamp = Date.now();
const prefix = `TP5_CD_${stamp}`;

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
                        // Keep raw as string.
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

function cleanupSeed() {
    const productPrefix = `${prefix}_P%`;
    const areaId = `${prefix}_A1`;
    const customerPrefix = `${prefix}_C%`;
    const emailPrefix = `${prefix.toLowerCase()}%`;

    db.prepare(`
        DELETE FROM customer_preferences
        WHERE customer_id IN (
            SELECT id FROM customers WHERE customer_id LIKE ?
        )
    `).run(customerPrefix);
    db.prepare(`
        DELETE FROM subscriptions
        WHERE customer_id IN (
            SELECT id FROM customers WHERE customer_id LIKE ?
        )
    `).run(customerPrefix);
    db.prepare('DELETE FROM customers WHERE customer_id LIKE ?').run(customerPrefix);

    db.prepare(`
        DELETE FROM user_areas
        WHERE user_id IN (
            SELECT id FROM users WHERE lower(email) LIKE ?
        )
    `).run(emailPrefix);
    db.prepare('DELETE FROM users WHERE lower(email) LIKE ?').run(emailPrefix);
    db.prepare('DELETE FROM products WHERE product_id LIKE ?').run(productPrefix);
    db.prepare('DELETE FROM areas WHERE area_id = ?').run(areaId);
}

function seedData() {
    cleanupSeed();

    const areaId = `${prefix}_A1`;
    const productId = `${prefix}_P1`;
    const customerId = `${prefix}_C1`;

    const adminEmail = `${prefix.toLowerCase()}_admin@example.com`;
    const marketingEmail = `${prefix.toLowerCase()}_marketing@example.com`;
    const deliveryEmail = `${prefix.toLowerCase()}_delivery@example.com`;
    const customerEmail = `${prefix.toLowerCase()}_customer@example.com`;

    db.prepare('INSERT INTO areas (area_id, name) VALUES (?, ?)').run(areaId, `${prefix} Area`);
    const areaPk = db.prepare('SELECT id FROM areas WHERE area_id = ?').get(areaId).id;

    db.prepare(`
        INSERT INTO products (product_id, name, unit, price, status, category)
        VALUES (?, ?, 'L', 56, 'ACTIVE', 'Milk')
    `).run(productId, `${prefix} Product`);

    db.prepare(`
        INSERT INTO users (uid, email, name, role, active)
        VALUES (?, ?, ?, 'ADMIN', 1)
    `).run(`${prefix}_ADMIN_UID`, adminEmail, `${prefix} Admin`);
    db.prepare(`
        INSERT INTO users (uid, email, name, role, active)
        VALUES (?, ?, ?, 'MARKETING', 1)
    `).run(`${prefix}_MKT_UID`, marketingEmail, `${prefix} Marketing`);
    db.prepare(`
        INSERT INTO users (uid, email, name, role, active)
        VALUES (?, ?, ?, 'DELIVERY', 1)
    `).run(`${prefix}_DEL_UID`, deliveryEmail, `${prefix} Delivery`);
    db.prepare(`
        INSERT INTO users (uid, email, name, role, active)
        VALUES (?, ?, ?, 'CUSTOMER', 1)
    `).run(`${prefix}_CUST_UID`, customerEmail, `${prefix} Customer`);

    db.prepare(`
        INSERT INTO customers (
            customer_id, name, mobile, address, area_id, email, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(
        customerId,
        `${prefix} Customer One`,
        '9550000001',
        `${prefix} Address`,
        areaPk,
        customerEmail
    );

    return {
        areaId,
        productId,
        customerId,
        adminEmail,
        marketingEmail,
        deliveryEmail,
        customerEmail
    };
}

async function run() {
    initDb();
    const seed = seedData();
    const tokens = {
        admin: makeJwt({ email: seed.adminEmail, role: 'ADMIN', sub: `${prefix}_ADMIN_SUB` }),
        marketing: makeJwt({ email: seed.marketingEmail, role: 'MARKETING', sub: `${prefix}_MKT_SUB` }),
        delivery: makeJwt({ email: seed.deliveryEmail, role: 'DELIVERY', sub: `${prefix}_DEL_SUB` }),
        customer: makeJwt({ email: seed.customerEmail, role: 'CUSTOMER', sub: `${prefix}_CUST_SUB` })
    };

    const onboardCustomerId = `${prefix}_C2`;
    let server;

    try {
        server = await startServerInProcess();

        const savePrefs = await request(`/customers/${encodeURIComponent(seed.customerId)}/preferences`, {
            method: 'PUT',
            token: tokens.admin,
            body: {
                familySize: 4,
                dietType: 'veg',
                allergies: ['Nuts', 'Pollen'],
                tasteNotes: 'Less spicy',
                preferredShift: 'evening',
                preferredProducts: [seed.productId]
            }
        });
        expectStatus(savePrefs, 200, 'Admin save customer preferences');
        assert.strictEqual(Number(savePrefs.data.familySize || 0), 4, 'Saved familySize should be 4');
        assert.strictEqual(String(savePrefs.data.dietType || ''), 'VEG', 'dietType should be normalized');
        assert.strictEqual(String(savePrefs.data.preferredShift || ''), 'EVENING', 'preferredShift should normalize');
        assert.deepStrictEqual(savePrefs.data.preferredProducts, [seed.productId], 'preferredProducts should persist');

        const patchPrefs = await request(`/customers/${encodeURIComponent(seed.customerId)}/preferences`, {
            method: 'PUT',
            token: tokens.admin,
            body: {
                family_size: 5,
                preferred_products: `${seed.productId}, XTRA`
            }
        });
        expectStatus(patchPrefs, 200, 'Admin patch customer preferences');
        assert.strictEqual(Number(patchPrefs.data.familySize || 0), 5, 'Patch should update familySize');
        assert.deepStrictEqual(
            patchPrefs.data.preferredProducts,
            [seed.productId, 'XTRA'],
            'Patch should parse preferred_products'
        );
        assert.strictEqual(String(patchPrefs.data.dietType || ''), 'VEG', 'Patch should preserve dietType');

        const getPrefsAdmin = await request(`/customers/${encodeURIComponent(seed.customerId)}/preferences`, {
            token: tokens.admin
        });
        expectStatus(getPrefsAdmin, 200, 'Admin get customer preferences');
        assert.strictEqual(Number(getPrefsAdmin.data.familySize || 0), 5, 'GET should reflect latest familySize');

        const getPrefsCustomer = await request(`/customers/${encodeURIComponent(seed.customerId)}/preferences`, {
            token: tokens.customer
        });
        expectStatus(getPrefsCustomer, 200, 'Customer self preferences');
        assert.strictEqual(String(getPrefsCustomer.data.dietType || ''), 'VEG', 'Customer should read own preferences');

        const getPrefsDeliveryDenied = await request(`/customers/${encodeURIComponent(seed.customerId)}/preferences`, {
            token: tokens.delivery
        });
        expectStatus(getPrefsDeliveryDenied, 404, 'Delivery without scope should not access preferences');

        const onboardWithPrefs = await request('/marketing/onboard', {
            method: 'POST',
            token: tokens.marketing,
            body: {
                customerId: onboardCustomerId,
                name: `${prefix} Customer Two`,
                mobile: '9550000002',
                areaId: seed.areaId,
                productId: seed.productId,
                qty: 1,
                shift: 'MORNING',
                preferences: {
                    familySize: 3,
                    dietType: 'non_veg',
                    preferredShift: 'morning',
                    allergies: ['Dust'],
                    preferredProducts: [seed.productId]
                }
            }
        });
        expectStatus(onboardWithPrefs, 201, 'Marketing onboard with preferences');

        const onboardPrefs = await request(`/customers/${encodeURIComponent(onboardCustomerId)}/preferences`, {
            token: tokens.admin
        });
        expectStatus(onboardPrefs, 200, 'Read onboarded customer preferences');
        assert.strictEqual(Number(onboardPrefs.data.familySize || 0), 3, 'Onboard should persist familySize');
        assert.strictEqual(String(onboardPrefs.data.preferredShift || ''), 'MORNING', 'Onboard preferredShift');

        const pauseReasons = await request('/requests/reasons?type=PAUSE');
        expectStatus(pauseReasons, 200, 'PAUSE reasons');
        assert.ok(Array.isArray(pauseReasons.data) && pauseReasons.data.includes('Vacation'), 'PAUSE reasons mismatch');

        const qtyReasons = await request('/requests/reasons?type=QTY_CHANGE');
        expectStatus(qtyReasons, 200, 'QTY_CHANGE reasons');
        assert.ok(qtyReasons.data.includes('Family size change'), 'QTY_CHANGE reasons mismatch');

        const changeAliasReasons = await request('/requests/reasons?type=CHANGE');
        expectStatus(changeAliasReasons, 200, 'CHANGE alias reasons');
        assert.ok(changeAliasReasons.data.includes('Family size change'), 'CHANGE alias should map to QTY_CHANGE');

        const cancelAliasReasons = await request('/requests/reasons?type=CANCEL');
        expectStatus(cancelAliasReasons, 200, 'CANCEL alias reasons');
        assert.ok(cancelAliasReasons.data.includes('Moving out'), 'CANCEL alias should map to STOP');

        const disputeReasons = await request('/requests/reasons?type=DISPUTE');
        expectStatus(disputeReasons, 200, 'DISPUTE reasons');
        assert.ok(disputeReasons.data.includes('Wrong quantity'), 'DISPUTE reasons mismatch');

        const metaReasons = await request('/requests/reasons?type=CHANGE&includeMeta=1');
        expectStatus(metaReasons, 200, 'Request reasons metadata');
        assert.strictEqual(String(metaReasons.data.type || ''), 'QTY_CHANGE', 'Metadata should report normalized type');
        assert.ok(Array.isArray(metaReasons.data.reasons), 'Metadata should include reasons array');

        console.log('PASS: Phase 5 Stream C/D preferences and reasons checks completed.');
    } finally {
        await stopServer(server);
        cleanupSeed();
    }
}

run().catch((err) => {
    console.error('FAIL:', err);
    process.exitCode = 1;
});
