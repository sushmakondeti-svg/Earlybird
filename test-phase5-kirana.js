const assert = require('assert');
const http = require('http');
const { db, initDb } = require('./database');

let activePort = 5016;
const stamp = Date.now();
const prefix = `TP5_KIRANA_${stamp}`;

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

function expectStatus(response, expected, label) {
    assert.strictEqual(
        response.status,
        expected,
        `${label} expected ${expected}, got ${response.status}. body=${JSON.stringify(response.data)}`
    );
}

function cleanupSeed() {
    const templatePrefix = `${prefix}%`;
    const emailPrefix = `${prefix.toLowerCase()}%`;
    const productPrefix = `${prefix}_P%`;
    const customerId = `${prefix}_C1`;
    const areaId = `${prefix}_A1`;

    db.prepare(`
        DELETE FROM subscription_template_items
        WHERE template_pk IN (
            SELECT id FROM subscription_templates WHERE template_id LIKE ?
        )
    `).run(templatePrefix);
    db.prepare('DELETE FROM subscription_templates WHERE template_id LIKE ?').run(templatePrefix);

    db.prepare(`
        DELETE FROM subscriptions
        WHERE customer_id IN (
            SELECT id FROM customers WHERE customer_id = ?
        )
    `).run(customerId);
    db.prepare('DELETE FROM customers WHERE customer_id = ?').run(customerId);
    db.prepare('DELETE FROM products WHERE product_id LIKE ?').run(productPrefix);
    db.prepare('DELETE FROM areas WHERE area_id = ?').run(areaId);
    db.prepare('DELETE FROM users WHERE lower(email) LIKE ?').run(emailPrefix);
}

function seedData() {
    cleanupSeed();

    const adminEmail = `${prefix.toLowerCase()}_admin@example.com`;
    const supplierEmail = `${prefix.toLowerCase()}_supplier@example.com`;
    const deliveryEmail = `${prefix.toLowerCase()}_delivery@example.com`;
    const areaId = `${prefix}_A1`;
    const product1 = `${prefix}_P1`;
    const product2 = `${prefix}_P2`;
    const customerId = `${prefix}_C1`;

    db.prepare('INSERT INTO areas (area_id, name) VALUES (?, ?)').run(areaId, `${prefix} Area`);
    const areaPk = db.prepare('SELECT id FROM areas WHERE area_id = ?').get(areaId).id;

    db.prepare(`
        INSERT INTO products (product_id, name, unit, price, status, category)
        VALUES (?, ?, 'L', 50, 'ACTIVE', 'Milk')
    `).run(product1, `${prefix} Milk`);
    db.prepare(`
        INSERT INTO products (product_id, name, unit, price, status, category)
        VALUES (?, ?, 'Kg', 400, 'ACTIVE', 'Ghee')
    `).run(product2, `${prefix} Ghee`);

    db.prepare(`
        INSERT INTO users (uid, email, name, role, active)
        VALUES (?, ?, ?, ?, 1)
    `).run(`${prefix}_ADMIN_UID`, adminEmail, `${prefix} Admin`, 'ADMIN');
    db.prepare(`
        INSERT INTO users (uid, email, name, role, active)
        VALUES (?, ?, ?, ?, 1)
    `).run(`${prefix}_SUP_UID`, supplierEmail, `${prefix} Supplier`, 'SUPPLIER');
    db.prepare(`
        INSERT INTO users (uid, email, name, role, active)
        VALUES (?, ?, ?, ?, 1)
    `).run(`${prefix}_DEL_UID`, deliveryEmail, `${prefix} Delivery`, 'DELIVERY');

    db.prepare(`
        INSERT INTO customers (customer_id, name, mobile, area_id, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(customerId, `${prefix} Customer`, '9000000001', areaPk);

    return {
        adminEmail,
        supplierEmail,
        deliveryEmail,
        customerId,
        product1,
        product2
    };
}

async function run() {
    initDb();
    const seed = seedData();
    const tokens = {
        admin: makeJwt({ email: seed.adminEmail, role: 'ADMIN', sub: `${prefix}_ADMIN_SUB` }),
        supplier: makeJwt({ email: seed.supplierEmail, role: 'SUPPLIER', sub: `${prefix}_SUP_SUB` }),
        delivery: makeJwt({ email: seed.deliveryEmail, role: 'DELIVERY', sub: `${prefix}_DEL_SUB` })
    };

    const templateId = `${prefix}_TPL_A`;
    const supplierTemplateId = `${prefix}_TPL_SUP`;
    let server;

    try {
        server = await startServerInProcess();

        const createAsAdmin = await request('/subscription-templates', {
            method: 'POST',
            token: tokens.admin,
            body: {
                templateId,
                name: `${prefix} Family Pack`,
                description: 'Phase 5 bundle',
                productsJson: JSON.stringify([
                    { productId: seed.product1, defaultQty: 1, shift: 'MORNING', pattern: 'DAILY' },
                    { productId: seed.product2, defaultQty: 0.5, shift: 'EVENING', pattern: 'WEEKEND' }
                ])
            }
        });
        expectStatus(createAsAdmin, 200, 'Admin create template');
        assert.strictEqual(String(createAsAdmin.data.templateId), templateId, 'Create should return templateId');
        assert.strictEqual((createAsAdmin.data.items || []).length, 2, 'Create should persist two bundle items');

        const listAsSupplier = await request('/subscription-templates', { token: tokens.supplier });
        expectStatus(listAsSupplier, 200, 'Supplier list templates');
        const listed = (listAsSupplier.data || []).find((t) => String(t.templateId) === templateId);
        assert.ok(listed, 'Supplier should see admin-created template');
        assert.strictEqual((listed.items || []).length, 2, 'Listed template should include bundle items');

        const createAsSupplier = await request('/subscription-templates', {
            method: 'POST',
            token: tokens.supplier,
            body: {
                templateId: supplierTemplateId,
                name: `${prefix} Supplier Pack`,
                productsJson: JSON.stringify([
                    { productId: seed.product1, defaultQty: 2, shift: 'MORNING', pattern: 'DAILY' }
                ])
            }
        });
        expectStatus(createAsSupplier, 200, 'Supplier create template');

        const listAsDelivery = await request('/subscription-templates', { token: tokens.delivery });
        expectStatus(listAsDelivery, 403, 'Delivery list templates should be blocked');

        const updateAsAdmin = await request(`/subscription-templates/${encodeURIComponent(templateId)}`, {
            method: 'PUT',
            token: tokens.admin,
            body: {
                description: 'Updated bundle',
                productsJson: JSON.stringify([
                    { productId: seed.product1, defaultQty: 1.25, shift: 'MORNING', pattern: 'DAILY' },
                    { productId: seed.product2, defaultQty: 1, shift: 'EVENING', pattern: 'DAILY' }
                ])
            }
        });
        expectStatus(updateAsAdmin, 200, 'Admin update template');
        assert.strictEqual(
            (updateAsAdmin.data.template?.items || []).length,
            2,
            'Update should keep two template items'
        );

        const apply = await request('/subscriptions/templates/apply', {
            method: 'POST',
            token: tokens.admin,
            body: { customerId: seed.customerId, templateId }
        });
        expectStatus(apply, 200, 'Apply template bundle');
        assert.strictEqual(Number(apply.data.createdCount || 0), 2, 'Apply should create two subscriptions');
        assert.strictEqual(
            Array.isArray(apply.data.createdSubscriptions),
            true,
            'Apply should return createdSubscriptions list'
        );

        const savedSubs = db.prepare(`
            SELECT COUNT(*) as c
            FROM subscriptions
            WHERE customer_id = (SELECT id FROM customers WHERE customer_id = ?)
              AND sub_id LIKE ?
        `).get(seed.customerId, 'S%');
        assert.ok(Number(savedSubs.c || 0) >= 2, 'DB should persist subscriptions created by apply');

        const legacyList = await request('/subscriptions/templates', { token: tokens.admin });
        expectStatus(legacyList, 200, 'Legacy template listing');
        const legacyTemplate = (legacyList.data || []).find((t) => String(t.templateId) === templateId);
        assert.ok(legacyTemplate, 'Legacy listing should include created template');
        assert.ok(
            typeof legacyTemplate.productsJson === 'string' && legacyTemplate.productsJson.includes(seed.product1),
            'Legacy listing should include productsJson payload'
        );

        console.log('PASS: Phase 5 Kirana/template bundle checks completed.');
    } finally {
        await stopServer(server);
        cleanupSeed();
    }
}

run()
    .catch((err) => {
        console.error('FAIL:', err);
        process.exitCode = 1;
    });
