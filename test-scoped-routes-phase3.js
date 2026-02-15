const assert = require('assert');
const http = require('http');
const { db, initDb } = require('./database');

let activePort = 5016;
const stamp = Date.now();
const prefix = `TSCOPE_ROUTE_${stamp}`;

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
        const headers = {
            'Content-Type': 'application/json'
        };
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
                        // Keep raw string for debugging.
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

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServerReady(timeoutMs = 20000) {
    const start = Date.now();
    while ((Date.now() - start) < timeoutMs) {
        try {
            const res = await request('/system/health');
            if (res.status === 200) return;
        } catch (_e) {
            // Retry until timeout.
        }
        await sleep(250);
    }
    throw new Error(`Server did not become ready within ${timeoutMs}ms`);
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
    await new Promise((resolve) => {
        try {
            server.close(() => resolve());
        } catch (_e) {
            resolve();
        }
    });
}

function expectStatus(response, expected, label) {
    assert.strictEqual(
        response.status,
        expected,
        `${label} expected HTTP ${expected}, got ${response.status}. body=${JSON.stringify(response.data)}`
    );
}

function cleanupData(likePrefix) {
    const pattern = `${likePrefix}%`;
    const emailPattern = `${likePrefix.toLowerCase()}%`;
    const payloadPattern = `%${likePrefix}%`;

    db.prepare('DELETE FROM tracking_logs WHERE track_id LIKE ? OR driver_id LIKE ?').run(pattern, emailPattern);
    db.prepare('DELETE FROM supplier_payments WHERE payment_id LIKE ?').run(pattern);
    db.prepare('DELETE FROM supply_logs WHERE log_id LIKE ?').run(pattern);
    db.prepare('DELETE FROM suppliers WHERE supplier_id LIKE ?').run(pattern);
    db.prepare('DELETE FROM whatsapp_messages WHERE message_id LIKE ? OR payload_json LIKE ?').run(pattern, payloadPattern);
    db.prepare('DELETE FROM whatsapp_templates WHERE template_id LIKE ? OR name LIKE ?').run(pattern, pattern);

    db.prepare('DELETE FROM smart_import_pending WHERE pending_id LIKE ?').run(pattern);
    db.prepare('DELETE FROM import_history WHERE import_id LIKE ?').run(pattern);
    db.prepare('DELETE FROM change_requests WHERE request_id LIKE ?').run(pattern);
    db.prepare('DELETE FROM requests WHERE request_id LIKE ?').run(pattern);
    db.prepare('DELETE FROM reconciliation_matches WHERE recon_id LIKE ? OR import_id LIKE ?').run(pattern, pattern);
    db.prepare('DELETE FROM alerts WHERE alert_id LIKE ?').run(pattern);
    db.prepare('DELETE FROM duty_logs WHERE user_email LIKE ? OR log_id LIKE ?').run(emailPattern, pattern);
    db.prepare(`
        DELETE FROM calendar_overrides
        WHERE sub_id IN (SELECT id FROM subscriptions WHERE sub_id LIKE ?)
    `).run(pattern);
    db.prepare(`
        DELETE FROM deliveries
        WHERE sub_id IN (SELECT id FROM subscriptions WHERE sub_id LIKE ?)
    `).run(pattern);
    db.prepare(`
        DELETE FROM payments
        WHERE customer_id IN (SELECT id FROM customers WHERE customer_id LIKE ?)
    `).run(pattern);
    db.prepare(`
        DELETE FROM bills
        WHERE customer_id IN (SELECT id FROM customers WHERE customer_id LIKE ?)
    `).run(pattern);
    db.prepare('DELETE FROM subscriptions WHERE sub_id LIKE ?').run(pattern);
    db.prepare('DELETE FROM customers WHERE customer_id LIKE ?').run(pattern);

    db.prepare(`
        DELETE FROM user_areas
        WHERE user_id IN (SELECT id FROM users WHERE email LIKE ?)
    `).run(emailPattern);
    db.prepare('DELETE FROM users WHERE email LIKE ?').run(emailPattern);

    db.prepare('DELETE FROM products WHERE product_id LIKE ?').run(pattern);
    db.prepare('DELETE FROM areas WHERE area_id LIKE ?').run(pattern);
}

function seedData() {
    cleanupData(prefix);

    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    const lowerPrefix = prefix.toLowerCase();

    const areaId1 = `${prefix}_A1`;
    const areaId2 = `${prefix}_A2`;
    const subAreaId1 = `${prefix}_SA1`;
    const subAreaId2 = `${prefix}_SA2`;
    const productId = `${prefix}_P1`;
    const customerId1 = `${prefix}_C1`;
    const customerId2 = `${prefix}_C2`;
    const subId1 = `${prefix}_S1`;
    const subId2 = `${prefix}_S2`;
    const alertType = `${prefix}_TYPE`;
    const alertIdArea1Unread = `${prefix}_ALERT_A1_UNREAD`;
    const alertIdArea1Read = `${prefix}_ALERT_A1_READ`;
    const alertIdArea2Unread = `${prefix}_ALERT_A2_UNREAD`;
    const reconImportIdA1 = `${prefix}_IMP_A1`;
    const reconImportIdA2 = `${prefix}_IMP_A2`;
    const reconIdA1 = `${prefix}_RM_A1`;
    const reconIdA2 = `${prefix}_RM_A2`;
    const smartPendingId = `${prefix}_PENDING_1`;
    const smartImportHistoryId = `${prefix}_IMP_HISTORY_1`;
    const requestIdA1 = `${prefix}_REQ_A1`;
    const requestIdA2 = `${prefix}_REQ_A2`;
    const supplierId1 = `${prefix}_SUP_1`;
    const supplierId2 = `${prefix}_SUP_2`;
    const supplyLogId1 = `${prefix}_SL_1`;
    const supplyLogId2 = `${prefix}_SL_2`;
    const supplierPaymentId1 = `${prefix}_SP_1`;
    const trackingIdAssigned = `${prefix}_TRK_ASSIGNED`;
    const trackingIdOther = `${prefix}_TRK_OTHER`;
    const whatsappTemplateId = `${prefix}_WA_TPL_1`;
    const whatsappTemplateName = `${prefix}_wa_template_1`;
    const whatsappMessageId = `${prefix}_WA_MSG_1`;

    const adminEmail = `${lowerPrefix}_admin@example.com`;
    const marketingEmail = `${lowerPrefix}_marketing@example.com`;
    const assignedEmail = `${lowerPrefix}_assigned@example.com`;
    const noAssignEmail = `${lowerPrefix}_noassign@example.com`;
    const otherDriverEmail = `${lowerPrefix}_otherdriver@example.com`;

    db.prepare('INSERT INTO areas (area_id, name) VALUES (?, ?)').run(areaId1, `${prefix} Area 1`);
    db.prepare('INSERT INTO areas (area_id, name) VALUES (?, ?)').run(areaId2, `${prefix} Area 2`);
    const area1Pk = db.prepare('SELECT id FROM areas WHERE area_id = ?').get(areaId1).id;
    const area2Pk = db.prepare('SELECT id FROM areas WHERE area_id = ?').get(areaId2).id;

    db.prepare(`
        INSERT INTO products (product_id, name, unit, price, status)
        VALUES (?, ?, ?, ?, 'ACTIVE')
    `).run(productId, `${prefix} Milk`, 'L', 50);
    const productPk = db.prepare('SELECT id FROM products WHERE product_id = ?').get(productId).id;

    db.prepare(`
        INSERT INTO users (uid, email, name, role, active)
        VALUES (?, ?, ?, ?, 1)
    `).run(`${prefix}_ADMIN_UID`, adminEmail, `${prefix} Admin`, 'ADMIN');
    db.prepare(`
        INSERT INTO users (uid, email, name, role, active)
        VALUES (?, ?, ?, ?, 1)
    `).run(`${prefix}_MARKETING_UID`, marketingEmail, `${prefix} Marketing`, 'MARKETING');
    db.prepare(`
        INSERT INTO users (uid, email, name, role, active)
        VALUES (?, ?, ?, ?, 1)
    `).run(`${prefix}_ASSIGNED_UID`, assignedEmail, `${prefix} Assigned`, 'DELIVERY');
    db.prepare(`
        INSERT INTO users (uid, email, name, role, active)
        VALUES (?, ?, ?, ?, 1)
    `).run(`${prefix}_NOASSIGN_UID`, noAssignEmail, `${prefix} NoAssign`, 'DELIVERY');

    const assignedUserPk = db.prepare('SELECT id FROM users WHERE email = ?').get(assignedEmail).id;
    db.prepare('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)').run(assignedUserPk, area1Pk);

    db.prepare(`
        INSERT INTO sub_areas (sub_area_id, area_id, name, created_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    `).run(subAreaId1, area1Pk, `${prefix} SubArea 1`);
    db.prepare(`
        INSERT INTO sub_areas (sub_area_id, area_id, name, created_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    `).run(subAreaId2, area2Pk, `${prefix} SubArea 2`);

    db.prepare(`
        INSERT INTO customers (customer_id, name, mobile, area_id, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(customerId1, `${prefix} Customer 1`, '9000000001', area1Pk);
    db.prepare(`
        INSERT INTO customers (customer_id, name, mobile, area_id, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(customerId2, `${prefix} Customer 2`, '9000000002', area2Pk);

    const customer1Pk = db.prepare('SELECT id FROM customers WHERE customer_id = ?').get(customerId1).id;
    const customer2Pk = db.prepare('SELECT id FROM customers WHERE customer_id = ?').get(customerId2).id;

    db.prepare(`
        INSERT INTO subscriptions (
            sub_id, customer_id, product_id, default_qty, shift, start_date, schedule_type, status, price, updated_at
        )
        VALUES (?, ?, ?, 1, 'MORNING', ?, 'DAILY', 'ACTIVE', 50, CURRENT_TIMESTAMP)
    `).run(subId1, customer1Pk, productPk, today);
    db.prepare(`
        INSERT INTO subscriptions (
            sub_id, customer_id, product_id, default_qty, shift, start_date, schedule_type, status, price, updated_at
        )
        VALUES (?, ?, ?, 1, 'MORNING', ?, 'DAILY', 'ACTIVE', 50, CURRENT_TIMESTAMP)
    `).run(subId2, customer2Pk, productPk, today);

    const sub1Pk = db.prepare('SELECT id FROM subscriptions WHERE sub_id = ?').get(subId1).id;
    const sub2Pk = db.prepare('SELECT id FROM subscriptions WHERE sub_id = ?').get(subId2).id;

    db.prepare(`
        INSERT INTO deliveries (sub_id, date, qty, status, customer_id, product_id, shift, updated_at)
        VALUES (?, ?, 2, 'DONE', ?, ?, 'MORNING', CURRENT_TIMESTAMP)
    `).run(sub1Pk, today, customer1Pk, productPk);
    db.prepare(`
        INSERT INTO deliveries (sub_id, date, qty, status, customer_id, product_id, shift, updated_at)
        VALUES (?, ?, 5, 'PENDING', ?, ?, 'MORNING', CURRENT_TIMESTAMP)
    `).run(sub2Pk, today, customer2Pk, productPk);

    db.prepare(`
        INSERT INTO bills (customer_id, month, total_qty, amount, paid_amount, balance, status)
        VALUES (?, ?, 2, 100, 40, 60, 'PARTIAL')
    `).run(customer1Pk, month);
    db.prepare(`
        INSERT INTO bills (customer_id, month, total_qty, amount, paid_amount, balance, status)
        VALUES (?, ?, 5, 300, 100, 200, 'PARTIAL')
    `).run(customer2Pk, month);

    db.prepare(`
        INSERT INTO payments (customer_id, amount, method, notes, approved, date)
        VALUES (?, 40, 'CASH', 'scope-test-payment-area1', 1, CURRENT_TIMESTAMP)
    `).run(customer1Pk);
    db.prepare(`
        INSERT INTO payments (customer_id, amount, method, notes, approved, date)
        VALUES (?, 100, 'UPI', 'scope-test-payment-area2', 1, CURRENT_TIMESTAMP)
    `).run(customer2Pk);

    db.prepare(`
        INSERT INTO requests (request_id, customer_id, type, details, status, created_by, created_at, updated_at)
        VALUES (?, ?, 'CHANGE', ?, 'PENDING', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(requestIdA1, customer1Pk, 'scope-test-request-area1', adminEmail);
    db.prepare(`
        INSERT INTO requests (request_id, customer_id, type, details, status, created_by, created_at, updated_at)
        VALUES (?, ?, 'CHANGE', ?, 'PENDING', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(requestIdA2, customer2Pk, 'scope-test-request-area2', adminEmail);

    db.prepare(`
        INSERT INTO smart_import_pending (pending_id, entity_type, entity_name, payload_json, status, created_at, updated_at)
        VALUES (?, 'customers', ?, ?, 'PENDING_REVIEW', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(
        smartPendingId,
        `${prefix} Pending Customer`,
        JSON.stringify({ name: `${prefix} Pending Customer`, mobile: '9000000099' })
    );
    db.prepare(`
        INSERT INTO import_history (import_id, entity_type, row_count, status, details_json, committed_at)
        VALUES (?, 'customers', 1, 'COMPLETED', ?, CURRENT_TIMESTAMP)
    `).run(
        smartImportHistoryId,
        JSON.stringify({ source: 'phase3-route-test', inserted: 1 })
    );

    db.prepare(`
        INSERT INTO reconciliation_matches (
            recon_id, import_id, row_index, txn_date, ref, note, amount, customer_id, match_type, confidence, status, created_at
        )
        VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'AUTO', 1, 'APPLIED', CURRENT_TIMESTAMP)
    `).run(
        reconIdA1,
        reconImportIdA1,
        today,
        `${prefix}_REF_A1`,
        'scope-test-recon-area1',
        40,
        customer1Pk
    );
    db.prepare(`
        INSERT INTO reconciliation_matches (
            recon_id, import_id, row_index, txn_date, ref, note, amount, customer_id, match_type, confidence, status, created_at
        )
        VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'AUTO', 1, 'APPLIED', CURRENT_TIMESTAMP)
    `).run(
        reconIdA2,
        reconImportIdA2,
        today,
        `${prefix}_REF_A2`,
        'scope-test-recon-area2',
        60,
        customer2Pk
    );

    db.prepare(`
        INSERT INTO alerts (alert_id, type, category, customer_id, data_json, status, created_at)
        VALUES (?, ?, 'TEST', ?, ?, 'UNREAD', CURRENT_TIMESTAMP)
    `).run(alertIdArea1Unread, alertType, customer1Pk, JSON.stringify({ source: 'phase3-route-test', scope: 'A1' }));
    db.prepare(`
        INSERT INTO alerts (alert_id, type, category, customer_id, data_json, status, created_at, read_at)
        VALUES (?, ?, 'TEST', ?, ?, 'READ', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(alertIdArea1Read, alertType, customer1Pk, JSON.stringify({ source: 'phase3-route-test', scope: 'A1' }));
    db.prepare(`
        INSERT INTO alerts (alert_id, type, category, customer_id, data_json, status, created_at)
        VALUES (?, ?, 'TEST', ?, ?, 'UNREAD', CURRENT_TIMESTAMP)
    `).run(alertIdArea2Unread, alertType, customer2Pk, JSON.stringify({ source: 'phase3-route-test', scope: 'A2' }));

    db.prepare(`
        INSERT INTO suppliers (supplier_id, name, mobile, address, products, payment_terms, status)
        VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')
    `).run(supplierId1, `${prefix} Supplier 1`, '9111111111', 'Addr 1', productId, 'COD');
    db.prepare(`
        INSERT INTO suppliers (supplier_id, name, mobile, address, products, payment_terms, status)
        VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')
    `).run(supplierId2, `${prefix} Supplier 2`, '9222222222', 'Addr 2', productId, 'MONTHLY');

    const supplier1Pk = db.prepare('SELECT id FROM suppliers WHERE supplier_id = ?').get(supplierId1).id;
    const supplier2Pk = db.prepare('SELECT id FROM suppliers WHERE supplier_id = ?').get(supplierId2).id;

    db.prepare(`
        INSERT INTO supply_logs (
            log_id, supplier_id, date, product_id, qty, cost, rate, amount, batch_no, quality, notes, received_by, timestamp
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'GOOD', ?, ?, CURRENT_TIMESTAMP)
    `).run(
        supplyLogId1,
        supplier1Pk,
        today,
        productPk,
        3,
        150,
        50,
        150,
        `${prefix}_BATCH_1`,
        'scope-test-supply-1',
        adminEmail
    );
    db.prepare(`
        INSERT INTO supply_logs (
            log_id, supplier_id, date, product_id, qty, cost, rate, amount, batch_no, quality, notes, received_by, timestamp
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'GOOD', ?, ?, CURRENT_TIMESTAMP)
    `).run(
        supplyLogId2,
        supplier2Pk,
        today,
        productPk,
        4,
        200,
        50,
        200,
        `${prefix}_BATCH_2`,
        'scope-test-supply-2',
        adminEmail
    );

    db.prepare(`
        INSERT INTO supplier_payments (payment_id, supplier_id, amount, date, mode, notes, created_by)
        VALUES (?, ?, ?, ?, 'CASH', ?, ?)
    `).run(supplierPaymentId1, supplier1Pk, 75, today, 'scope-test-supplier-payment-1', adminEmail);

    const nowIso = new Date().toISOString();
    const earlierIso = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    db.prepare(`
        INSERT INTO tracking_logs (track_id, driver_id, lat, lng, timestamp)
        VALUES (?, ?, ?, ?, ?)
    `).run(trackingIdAssigned, assignedEmail, 17.3851, 78.4869, nowIso);
    db.prepare(`
        INSERT INTO tracking_logs (track_id, driver_id, lat, lng, timestamp)
        VALUES (?, ?, ?, ?, ?)
    `).run(trackingIdOther, otherDriverEmail, 17.401, 78.492, earlierIso);

    db.prepare(`
        INSERT INTO whatsapp_templates (template_id, name, category, language, body, status, created_at)
        VALUES (?, ?, 'UTILITY', 'en', ?, 'APPROVED', CURRENT_TIMESTAMP)
    `).run(whatsappTemplateId, whatsappTemplateName, `${prefix} template body`);
    db.prepare(`
        INSERT INTO whatsapp_messages (message_id, phone, type, payload_json, status, sent_at)
        VALUES (?, ?, 'TEMPLATE', ?, 'SENT', CURRENT_TIMESTAMP)
    `).run(
        whatsappMessageId,
        '919999000001',
        JSON.stringify({ templateName: whatsappTemplateName, source: `${prefix}_seed` })
    );

    return {
        today,
        month,
        areaId1,
        areaId2,
        subAreaId1,
        subAreaId2,
        productId,
        customerId1,
        customerId2,
        alertType,
        alertIdArea1Unread,
        alertIdArea1Read,
        alertIdArea2Unread,
        reconImportIdA1,
        reconImportIdA2,
        smartPendingId,
        smartImportHistoryId,
        adminEmail,
        marketingEmail,
        assignedEmail,
        noAssignEmail,
        otherDriverEmail,
        supplierId1,
        supplierId2,
        supplyLogId1,
        supplyLogId2,
        supplierPaymentId1,
        trackingIdAssigned,
        trackingIdOther,
        whatsappTemplateId,
        whatsappTemplateName,
        whatsappMessageId
    };
}

async function testAlertRoutes(seed, tokens) {
    const filter = encodeURIComponent(seed.alertType);

    const adminList = await request(`/alerts?type=${filter}`, { token: tokens.admin });
    expectStatus(adminList, 200, 'Admin list scoped alerts');
    assert.strictEqual(adminList.data.length, 3, 'Admin should see all seeded scoped alerts');

    const assignedList = await request(`/alerts?type=${filter}`, { token: tokens.assigned });
    expectStatus(assignedList, 200, 'Assigned list scoped alerts');
    assert.strictEqual(assignedList.data.length, 2, 'Assigned user should only see area-1 seeded alerts');
    assert.ok(
        assignedList.data.every((a) => a.customerId === seed.customerId1),
        'Assigned user should only receive area-1 customer alerts'
    );

    const noAssignList = await request(`/alerts?type=${filter}`, { token: tokens.noAssign });
    expectStatus(noAssignList, 200, 'Unassigned list scoped alerts');
    assert.strictEqual(noAssignList.data.length, 0, 'Unassigned user should see zero alerts');

    const markReadAllowed = await request(`/alerts/${seed.alertIdArea1Unread}/read`, {
        method: 'PUT',
        token: tokens.assigned
    });
    expectStatus(markReadAllowed, 200, 'Assigned mark read in-scope');

    const markReadDenied = await request(`/alerts/${seed.alertIdArea2Unread}/read`, {
        method: 'PUT',
        token: tokens.assigned
    });
    expectStatus(markReadDenied, 404, 'Assigned mark read out-of-scope');

    const dismissDeniedUnassigned = await request(`/alerts/${seed.alertIdArea1Read}/dismiss`, {
        method: 'PUT',
        token: tokens.noAssign
    });
    expectStatus(dismissDeniedUnassigned, 404, 'Unassigned dismiss in-scope target should fail');

    const dismissAllowedAdmin = await request(`/alerts/${seed.alertIdArea2Unread}/dismiss`, {
        method: 'PUT',
        token: tokens.admin
    });
    expectStatus(dismissAllowedAdmin, 200, 'Admin dismiss should succeed');

    const assignedUnread = await request('/alerts/unread-count', { token: tokens.assigned });
    expectStatus(assignedUnread, 200, 'Assigned unread count');
    assert.strictEqual(assignedUnread.data.count, 0, 'Assigned unread count should be zero after mark-read');

    const noAssignUnread = await request('/alerts/unread-count', { token: tokens.noAssign });
    expectStatus(noAssignUnread, 200, 'Unassigned unread count');
    assert.strictEqual(noAssignUnread.data.count, 0, 'Unassigned unread count should be zero');

    const assignedStats = await request('/alerts/stats', { token: tokens.assigned });
    expectStatus(assignedStats, 200, 'Assigned alert stats');
    assert.strictEqual(assignedStats.data.total, 2, 'Assigned stats total should include only area-1 alerts');
    assert.strictEqual(assignedStats.data.unread, 0, 'Assigned unread should be zero');
    assert.strictEqual(assignedStats.data.read, 2, 'Assigned read should be two');
    assert.strictEqual(assignedStats.data.dismissed, 0, 'Assigned dismissed should be zero');

    const noAssignStats = await request('/alerts/stats', { token: tokens.noAssign });
    expectStatus(noAssignStats, 200, 'Unassigned alert stats');
    assert.strictEqual(noAssignStats.data.total, 0, 'Unassigned stats total should be zero');
    assert.strictEqual(noAssignStats.data.unread, 0, 'Unassigned unread should be zero');
    assert.strictEqual(noAssignStats.data.read, 0, 'Unassigned read should be zero');
    assert.strictEqual(noAssignStats.data.dismissed, 0, 'Unassigned dismissed should be zero');

    const morningAssigned = await request(`/alerts/daily-morning?date=${seed.today}`, { token: tokens.assigned });
    expectStatus(morningAssigned, 200, 'Assigned daily morning summary');
    assert.strictEqual(morningAssigned.data.totalDeliveries, 1, 'Assigned morning total deliveries should be scoped');
    assert.strictEqual(morningAssigned.data.pendingDeliveries, 0, 'Assigned morning pending deliveries should be scoped');
    assert.strictEqual(morningAssigned.data.overdueCustomers, 1, 'Assigned overdue customers should be scoped');
    assert.strictEqual(morningAssigned.data.activeSubscriptions, 1, 'Assigned active subscriptions should be scoped');

    const morningNoAssign = await request(`/alerts/daily-morning?date=${seed.today}`, { token: tokens.noAssign });
    expectStatus(morningNoAssign, 200, 'Unassigned daily morning summary');
    assert.strictEqual(morningNoAssign.data.totalDeliveries, 0, 'Unassigned morning total deliveries should be zero');
    assert.strictEqual(morningNoAssign.data.pendingDeliveries, 0, 'Unassigned morning pending deliveries should be zero');
    assert.strictEqual(morningNoAssign.data.overdueCustomers, 0, 'Unassigned overdue should be zero');
    assert.strictEqual(morningNoAssign.data.activeSubscriptions, 0, 'Unassigned active subscriptions should be zero');

    const eveningAssigned = await request(`/alerts/daily-evening?date=${seed.today}`, { token: tokens.assigned });
    expectStatus(eveningAssigned, 200, 'Assigned daily evening summary');
    assert.strictEqual(eveningAssigned.data.completed, 1, 'Assigned evening completed should be scoped');
    assert.strictEqual(eveningAssigned.data.pending, 0, 'Assigned evening pending should be scoped');
    assert.strictEqual(eveningAssigned.data.totalQtyDelivered, 2, 'Assigned evening delivered qty should be scoped');

    const eveningNoAssign = await request(`/alerts/daily-evening?date=${seed.today}`, { token: tokens.noAssign });
    expectStatus(eveningNoAssign, 200, 'Unassigned daily evening summary');
    assert.strictEqual(eveningNoAssign.data.completed, 0, 'Unassigned evening completed should be zero');
    assert.strictEqual(eveningNoAssign.data.pending, 0, 'Unassigned evening pending should be zero');
    assert.strictEqual(eveningNoAssign.data.totalQtyDelivered, 0, 'Unassigned evening delivered qty should be zero');

    const monthlyAssigned = await request(`/alerts/monthly-revenue?month=${seed.month}`, { token: tokens.assigned });
    expectStatus(monthlyAssigned, 200, 'Assigned monthly revenue summary');
    assert.strictEqual(monthlyAssigned.data.totalBilled, 100, 'Assigned billed should be scoped');
    assert.strictEqual(monthlyAssigned.data.totalCollected, 40, 'Assigned collected should be scoped');
    assert.strictEqual(monthlyAssigned.data.outstanding, 60, 'Assigned outstanding should be scoped');
    assert.strictEqual(monthlyAssigned.data.customerCount, 1, 'Assigned customer count should be scoped');

    const monthlyNoAssign = await request(`/alerts/monthly-revenue?month=${seed.month}`, { token: tokens.noAssign });
    expectStatus(monthlyNoAssign, 200, 'Unassigned monthly revenue summary');
    assert.strictEqual(monthlyNoAssign.data.totalBilled, 0, 'Unassigned billed should be zero');
    assert.strictEqual(monthlyNoAssign.data.totalCollected, 0, 'Unassigned collected should be zero');
    assert.strictEqual(monthlyNoAssign.data.outstanding, 0, 'Unassigned outstanding should be zero');
    assert.strictEqual(monthlyNoAssign.data.customerCount, 0, 'Unassigned customer count should be zero');

    const createAllowed = await request('/alerts', {
        method: 'POST',
        token: tokens.assigned,
        body: {
            type: seed.alertType,
            category: 'TEST',
            customerId: seed.customerId1,
            data: { source: 'phase3-route-test', allowed: true }
        }
    });
    expectStatus(createAllowed, 200, 'Assigned create in-scope alert');
    assert.strictEqual(createAllowed.data.customerId, seed.customerId1, 'Created alert should remain in scoped customer');

    const createDeniedAssigned = await request('/alerts', {
        method: 'POST',
        token: tokens.assigned,
        body: {
            type: seed.alertType,
            category: 'TEST',
            customerId: seed.customerId2,
            data: { source: 'phase3-route-test', allowed: false }
        }
    });
    expectStatus(createDeniedAssigned, 404, 'Assigned create out-of-scope alert');

    const createDeniedNoAssign = await request('/alerts', {
        method: 'POST',
        token: tokens.noAssign,
        body: {
            type: seed.alertType,
            category: 'TEST',
            customerId: seed.customerId1,
            data: { source: 'phase3-route-test', noAssign: true }
        }
    });
    expectStatus(createDeniedNoAssign, 404, 'Unassigned create alert');
}

async function testAnalyticsRoutes(seed, tokens) {
    const assignedOverview = await request(`/analytics?month=${seed.month}&date=${seed.today}`, { token: tokens.assigned });
    expectStatus(assignedOverview, 200, 'Assigned analytics overview');
    assert.strictEqual(assignedOverview.data.customers.total, 1, 'Assigned total customers should be scoped');
    assert.strictEqual(assignedOverview.data.customers.active, 1, 'Assigned active customers should be scoped');
    assert.strictEqual(assignedOverview.data.revenue.totalBilled, 100, 'Assigned total billed should be scoped');
    assert.strictEqual(assignedOverview.data.revenue.totalCollected, 40, 'Assigned total collected should be scoped');
    assert.strictEqual(assignedOverview.data.revenue.outstanding, 60, 'Assigned outstanding should be scoped');
    assert.strictEqual(assignedOverview.data.revenue.thisMonth, 100, 'Assigned this-month billed should be scoped');
    assert.strictEqual(assignedOverview.data.deliveries.today, 1, 'Assigned today deliveries should be scoped');
    assert.strictEqual(assignedOverview.data.deliveries.todayDone, 1, 'Assigned today done should be scoped');
    assert.strictEqual(assignedOverview.data.deliveries.total, 1, 'Assigned total deliveries should be scoped');

    const noAssignOverview = await request(`/analytics?month=${seed.month}&date=${seed.today}`, { token: tokens.noAssign });
    expectStatus(noAssignOverview, 200, 'Unassigned analytics overview');
    assert.strictEqual(noAssignOverview.data.customers.total, 0, 'Unassigned total customers should be zero');
    assert.strictEqual(noAssignOverview.data.customers.active, 0, 'Unassigned active customers should be zero');
    assert.strictEqual(noAssignOverview.data.revenue.totalBilled, 0, 'Unassigned total billed should be zero');
    assert.strictEqual(noAssignOverview.data.revenue.totalCollected, 0, 'Unassigned total collected should be zero');
    assert.strictEqual(noAssignOverview.data.revenue.outstanding, 0, 'Unassigned outstanding should be zero');
    assert.strictEqual(noAssignOverview.data.revenue.thisMonth, 0, 'Unassigned this month billed should be zero');
    assert.strictEqual(noAssignOverview.data.deliveries.today, 0, 'Unassigned today deliveries should be zero');
    assert.strictEqual(noAssignOverview.data.deliveries.todayDone, 0, 'Unassigned today done should be zero');
    assert.strictEqual(noAssignOverview.data.deliveries.total, 0, 'Unassigned total deliveries should be zero');

    const adminProductSales = await request(`/analytics/product-sales?month=${seed.month}`, { token: tokens.admin });
    expectStatus(adminProductSales, 200, 'Admin product sales');
    const adminProduct = adminProductSales.data.products.find((p) => p.productId === seed.productId);
    assert.ok(adminProduct, 'Admin product sales should include seeded product row');
    assert.strictEqual(adminProduct.qty, 2, 'Admin seeded product qty should reflect DONE deliveries');

    const assignedProductSales = await request(`/analytics/product-sales?month=${seed.month}`, { token: tokens.assigned });
    expectStatus(assignedProductSales, 200, 'Assigned product sales');
    assert.strictEqual(assignedProductSales.data.products.length, 1, 'Assigned product sales should only include in-scope rows');
    assert.strictEqual(assignedProductSales.data.products[0].productId, seed.productId, 'Assigned product row should match seeded product');
    assert.strictEqual(assignedProductSales.data.products[0].qty, 2, 'Assigned product qty should be scoped');
    assert.strictEqual(assignedProductSales.data.products[0].revenue, 100, 'Assigned product revenue should be scoped');
    assert.strictEqual(assignedProductSales.data.products[0].deliveries, 1, 'Assigned product deliveries should be scoped');

    const noAssignProductSales = await request(`/analytics/product-sales?month=${seed.month}`, { token: tokens.noAssign });
    expectStatus(noAssignProductSales, 200, 'Unassigned product sales');
    assert.strictEqual(noAssignProductSales.data.products.length, 0, 'Unassigned product sales should be empty');

    const assignedGrowth = await request('/analytics/customer-growth', { token: tokens.assigned });
    expectStatus(assignedGrowth, 200, 'Assigned customer growth');
    assert.strictEqual(assignedGrowth.data.total, 1, 'Assigned growth total should be scoped');
    assert.strictEqual(assignedGrowth.data.active, 1, 'Assigned growth active should be scoped');

    const noAssignGrowth = await request('/analytics/customer-growth', { token: tokens.noAssign });
    expectStatus(noAssignGrowth, 200, 'Unassigned customer growth');
    assert.strictEqual(noAssignGrowth.data.total, 0, 'Unassigned growth total should be zero');
    assert.strictEqual(noAssignGrowth.data.active, 0, 'Unassigned growth active should be zero');

    const assignedDeliveryPerf = await request(`/analytics/delivery-performance?month=${seed.month}`, { token: tokens.assigned });
    expectStatus(assignedDeliveryPerf, 200, 'Assigned delivery performance');
    assert.strictEqual(assignedDeliveryPerf.data.total, 1, 'Assigned delivery total should be scoped');
    assert.strictEqual(assignedDeliveryPerf.data.done, 1, 'Assigned delivery done should be scoped');
    assert.strictEqual(assignedDeliveryPerf.data.pending, 0, 'Assigned delivery pending should be scoped');
    assert.strictEqual(assignedDeliveryPerf.data.skipped, 0, 'Assigned delivery skipped should be scoped');
    assert.strictEqual(assignedDeliveryPerf.data.rate, 100, 'Assigned delivery rate should be scoped');
    assert.strictEqual(assignedDeliveryPerf.data.avgQty, 2, 'Assigned delivery avg qty should be scoped');

    const noAssignDeliveryPerf = await request(`/analytics/delivery-performance?month=${seed.month}`, { token: tokens.noAssign });
    expectStatus(noAssignDeliveryPerf, 200, 'Unassigned delivery performance');
    assert.strictEqual(noAssignDeliveryPerf.data.total, 0, 'Unassigned delivery total should be zero');
    assert.strictEqual(noAssignDeliveryPerf.data.done, 0, 'Unassigned delivery done should be zero');
    assert.strictEqual(noAssignDeliveryPerf.data.pending, 0, 'Unassigned delivery pending should be zero');
    assert.strictEqual(noAssignDeliveryPerf.data.skipped, 0, 'Unassigned delivery skipped should be zero');
    assert.strictEqual(noAssignDeliveryPerf.data.rate, 0, 'Unassigned delivery rate should be zero');
    assert.strictEqual(noAssignDeliveryPerf.data.avgQty, 0, 'Unassigned delivery avg qty should be zero');

    const assignedCollection = await request(`/analytics/collection-efficiency?month=${seed.month}`, { token: tokens.assigned });
    expectStatus(assignedCollection, 200, 'Assigned collection efficiency');
    assert.strictEqual(assignedCollection.data.billed, 100, 'Assigned billed should be scoped');
    assert.strictEqual(assignedCollection.data.collected, 40, 'Assigned collected should be scoped');
    assert.strictEqual(assignedCollection.data.outstanding, 60, 'Assigned outstanding should be scoped');
    assert.strictEqual(assignedCollection.data.efficiency, 40, 'Assigned efficiency should be scoped');

    const noAssignCollection = await request(`/analytics/collection-efficiency?month=${seed.month}`, { token: tokens.noAssign });
    expectStatus(noAssignCollection, 200, 'Unassigned collection efficiency');
    assert.strictEqual(noAssignCollection.data.billed, 0, 'Unassigned billed should be zero');
    assert.strictEqual(noAssignCollection.data.collected, 0, 'Unassigned collected should be zero');
    assert.strictEqual(noAssignCollection.data.outstanding, 0, 'Unassigned outstanding should be zero');
    assert.strictEqual(noAssignCollection.data.efficiency, 0, 'Unassigned efficiency should be zero');

    const assignedAreaBreakdown = await request(`/analytics/area-breakdown?month=${seed.month}`, { token: tokens.assigned });
    expectStatus(assignedAreaBreakdown, 200, 'Assigned area breakdown');
    assert.strictEqual(assignedAreaBreakdown.data.areas.length, 1, 'Assigned area breakdown should include one scoped area row');
    assert.strictEqual(assignedAreaBreakdown.data.areas[0].areaId, seed.areaId1, 'Assigned area row should match scoped area');
    assert.strictEqual(assignedAreaBreakdown.data.areas[0].customers, 1, 'Assigned area customers should be scoped');
    assert.strictEqual(assignedAreaBreakdown.data.areas[0].deliveries, 1, 'Assigned area deliveries should be scoped');
    assert.strictEqual(assignedAreaBreakdown.data.areas[0].qty, 2, 'Assigned area qty should be scoped');

    const noAssignAreaBreakdown = await request(`/analytics/area-breakdown?month=${seed.month}`, { token: tokens.noAssign });
    expectStatus(noAssignAreaBreakdown, 200, 'Unassigned area breakdown');
    assert.strictEqual(noAssignAreaBreakdown.data.areas.length, 0, 'Unassigned area breakdown should be empty');
}

async function testMarketingDashboardRoute(seed, tokens) {
    const adminDashboard = await request('/marketing/dashboard', { token: tokens.admin });
    expectStatus(adminDashboard, 200, 'Admin marketing dashboard');
    assert.ok(adminDashboard.data.totalCustomers >= 2, 'Admin dashboard total customers should include seeded customers');
    assert.ok(adminDashboard.data.activeCustomers >= 2, 'Admin dashboard active customers should include seeded customers');
    assert.ok(
        adminDashboard.data.totalCustomers >= adminDashboard.data.activeCustomers,
        'Admin dashboard total should be >= active'
    );

    const assignedDashboard = await request('/marketing/dashboard', { token: tokens.assigned });
    expectStatus(assignedDashboard, 200, 'Assigned marketing dashboard');
    assert.strictEqual(assignedDashboard.data.totalCustomers, 1, 'Assigned dashboard total customers should be scoped');
    assert.strictEqual(assignedDashboard.data.activeCustomers, 1, 'Assigned dashboard active customers should be scoped');
    assert.strictEqual(assignedDashboard.data.recentCustomers.length, 1, 'Assigned dashboard recent customers should be scoped');
    assert.strictEqual(
        assignedDashboard.data.recentCustomers[0].customerId,
        seed.customerId1,
        'Assigned dashboard recent customer should be area-1 customer'
    );

    const noAssignDashboard = await request('/marketing/dashboard', { token: tokens.noAssign });
    expectStatus(noAssignDashboard, 200, 'Unassigned marketing dashboard');
    assert.strictEqual(noAssignDashboard.data.totalCustomers, 0, 'Unassigned dashboard total customers should be zero');
    assert.strictEqual(noAssignDashboard.data.activeCustomers, 0, 'Unassigned dashboard active customers should be zero');
    assert.strictEqual(noAssignDashboard.data.recentCustomers.length, 0, 'Unassigned dashboard recent customers should be empty');
}

async function testReconciliationRoutes(seed, tokens) {
    const assignedSummary = await request(`/reconciliation/summary?month=${seed.month}`, { token: tokens.assigned });
    expectStatus(assignedSummary, 200, 'Assigned reconciliation summary');
    assert.strictEqual(assignedSummary.data.total, 1, 'Assigned reconciliation summary total should be scoped');
    assert.strictEqual(assignedSummary.data.amount, 40, 'Assigned reconciliation summary amount should be scoped');

    const noAssignSummary = await request(`/reconciliation/summary?month=${seed.month}`, { token: tokens.noAssign });
    expectStatus(noAssignSummary, 200, 'Unassigned reconciliation summary');
    assert.strictEqual(noAssignSummary.data.total, 0, 'Unassigned reconciliation summary total should be zero');
    assert.strictEqual(noAssignSummary.data.amount, 0, 'Unassigned reconciliation summary amount should be zero');

    const assignedRecent = await request('/reconciliation/recent?limit=20', { token: tokens.assigned });
    expectStatus(assignedRecent, 200, 'Assigned reconciliation recent');
    const assignedImport = assignedRecent.data.find((r) => r.importId === seed.reconImportIdA1);
    assert.ok(assignedImport, 'Assigned reconciliation recent should include scoped import');
    assert.strictEqual(assignedImport.count, 1, 'Assigned reconciliation recent count should be scoped');
    assert.strictEqual(assignedImport.totalAmount, 40, 'Assigned reconciliation recent amount should be scoped');
    assert.ok(
        !assignedRecent.data.some((r) => r.importId === seed.reconImportIdA2),
        'Assigned reconciliation recent should exclude out-of-scope import'
    );

    const noAssignRecent = await request('/reconciliation/recent?limit=20', { token: tokens.noAssign });
    expectStatus(noAssignRecent, 200, 'Unassigned reconciliation recent');
    assert.ok(
        !noAssignRecent.data.some((r) => r.importId === seed.reconImportIdA1 || r.importId === seed.reconImportIdA2),
        'Unassigned reconciliation recent should exclude seeded imports'
    );
}

async function testReconciliationMutationGuards(seed, tokens) {
    const assignedDetect = await request('/reconciliation/detect-format', {
        method: 'POST',
        token: tokens.assigned,
        body: { headers: ['Txn Date', 'Credit'] }
    });
    expectStatus(assignedDetect, 403, 'Assigned reconciliation detect-format should be admin-only');

    const assignedParse = await request('/reconciliation/parse', {
        method: 'POST',
        token: tokens.assigned,
        body: { data: [{ date: seed.today, amount: 10 }], format: 'AUTO' }
    });
    expectStatus(assignedParse, 403, 'Assigned reconciliation parse should be admin-only');

    const assignedMatch = await request('/reconciliation/match', {
        method: 'POST',
        token: tokens.assigned,
        body: { transactions: [{ date: seed.today, amount: 10, description: 'seed tx' }] }
    });
    expectStatus(assignedMatch, 403, 'Assigned reconciliation match should be admin-only');

    const assignedApply = await request('/reconciliation/apply', {
        method: 'POST',
        token: tokens.assigned,
        body: { importId: `${prefix}_DENY_APPLY`, month: seed.month, payments: [] }
    });
    expectStatus(assignedApply, 403, 'Assigned reconciliation apply should be admin-only');

    const assignedManual = await request('/reconciliation/manual-match', {
        method: 'POST',
        token: tokens.assigned,
        body: { transactionRef: `${prefix}_DENY_REF`, customerId: seed.customerId1, amount: 10 }
    });
    expectStatus(assignedManual, 403, 'Assigned reconciliation manual-match should be admin-only');

    const assignedExport = await request('/reconciliation/export-unmatched', {
        method: 'POST',
        token: tokens.assigned,
        body: { unmatched: [{ date: seed.today, description: 'deny', amount: 10, ref: 'DENY' }] }
    });
    expectStatus(assignedExport, 403, 'Assigned reconciliation export-unmatched should be admin-only');

    const adminDetect = await request('/reconciliation/detect-format', {
        method: 'POST',
        token: tokens.admin,
        body: { headers: ['Txn Date', 'Credit'] }
    });
    expectStatus(adminDetect, 200, 'Admin reconciliation detect-format');

    const adminParse = await request('/reconciliation/parse', {
        method: 'POST',
        token: tokens.admin,
        body: { data: [{ date: seed.today, amount: 10, description: 'ok' }], format: 'AUTO' }
    });
    expectStatus(adminParse, 200, 'Admin reconciliation parse');

    const adminMatch = await request('/reconciliation/match', {
        method: 'POST',
        token: tokens.admin,
        body: { transactions: [{ date: seed.today, amount: 10, description: seed.customerId1, ref: 'OK' }] }
    });
    expectStatus(adminMatch, 200, 'Admin reconciliation match');

    const adminImportId = `${prefix}_ADMIN_APPLY_${Date.now()}`;
    const adminApply = await request('/reconciliation/apply', {
        method: 'POST',
        token: tokens.admin,
        body: { importId: adminImportId, month: seed.month, payments: [] }
    });
    expectStatus(adminApply, 200, 'Admin reconciliation apply');
    db.prepare('DELETE FROM reconciliation_runs WHERE import_id = ?').run(adminImportId);

    const adminManual = await request('/reconciliation/manual-match', {
        method: 'POST',
        token: tokens.admin,
        body: { transactionRef: `${prefix}_ADMIN_REF`, customerId: seed.customerId1, amount: 10 }
    });
    expectStatus(adminManual, 200, 'Admin reconciliation manual-match');

    const adminExport = await request('/reconciliation/export-unmatched', {
        method: 'POST',
        token: tokens.admin,
        body: { unmatched: [{ date: seed.today, description: 'ok', amount: 10, ref: 'OK' }] }
    });
    expectStatus(adminExport, 200, 'Admin reconciliation export-unmatched');
}

async function testImportExportRoutes(seed, tokens) {
    const assignedSummary = await request('/import-export/summary', { token: tokens.assigned });
    expectStatus(assignedSummary, 200, 'Assigned import-export summary');
    assert.strictEqual(assignedSummary.data.customers, 1, 'Assigned summary customers should be scoped');
    assert.strictEqual(assignedSummary.data.subscriptions, 1, 'Assigned summary subscriptions should be scoped');
    assert.strictEqual(assignedSummary.data.deliveries, 1, 'Assigned summary deliveries should be scoped');
    assert.strictEqual(assignedSummary.data.bills, 1, 'Assigned summary bills should be scoped');
    assert.strictEqual(assignedSummary.data.payments, 1, 'Assigned summary payments should be scoped');
    assert.strictEqual(assignedSummary.data.requests, 1, 'Assigned summary requests should be scoped');

    const noAssignSummary = await request('/import-export/summary', { token: tokens.noAssign });
    expectStatus(noAssignSummary, 200, 'Unassigned import-export summary');
    assert.strictEqual(noAssignSummary.data.customers, 0, 'Unassigned summary customers should be zero');
    assert.strictEqual(noAssignSummary.data.subscriptions, 0, 'Unassigned summary subscriptions should be zero');
    assert.strictEqual(noAssignSummary.data.deliveries, 0, 'Unassigned summary deliveries should be zero');
    assert.strictEqual(noAssignSummary.data.bills, 0, 'Unassigned summary bills should be zero');
    assert.strictEqual(noAssignSummary.data.payments, 0, 'Unassigned summary payments should be zero');
    assert.strictEqual(noAssignSummary.data.requests, 0, 'Unassigned summary requests should be zero');

    const assignedExportCustomers = await request('/import-export/export?type=CUSTOMERS', { token: tokens.assigned });
    expectStatus(assignedExportCustomers, 200, 'Assigned export customers');
    assert.ok(
        String(assignedExportCustomers.raw).includes(seed.customerId1),
        'Assigned customers export should include in-scope customer'
    );
    assert.ok(
        !String(assignedExportCustomers.raw).includes(seed.customerId2),
        'Assigned customers export should exclude out-of-scope customer'
    );

    const noAssignExportCustomers = await request('/import-export/export?type=CUSTOMERS', { token: tokens.noAssign });
    expectStatus(noAssignExportCustomers, 200, 'Unassigned export customers');
    assert.ok(
        !String(noAssignExportCustomers.raw).includes(seed.customerId1) &&
        !String(noAssignExportCustomers.raw).includes(seed.customerId2),
        'Unassigned customers export should exclude seeded scoped customers'
    );

    const assignedExportJson = await request('/import-export/export-json', { token: tokens.assigned });
    expectStatus(assignedExportJson, 403, 'Assigned export-json should be admin-only');
}

async function testAdminUtilityRoutes(tokens) {
    const assignedAdminInit = await request('/admin/init-data', { token: tokens.assigned });
    expectStatus(assignedAdminInit, 403, 'Assigned admin init-data should be admin-only');
}

async function testSmartImportRoutes(seed, tokens) {
    const adminPending = await request('/smart-import/pending?entityType=customers', { token: tokens.admin });
    expectStatus(adminPending, 200, 'Admin smart-import pending');
    assert.ok(
        adminPending.data.some((r) => r.pendingId === seed.smartPendingId),
        'Admin smart-import pending should include seeded pending record'
    );

    const adminHistory = await request('/smart-import/history?limit=200', { token: tokens.admin });
    expectStatus(adminHistory, 200, 'Admin smart-import history');
    assert.ok(
        adminHistory.data.some((r) => r.importId === seed.smartImportHistoryId),
        'Admin smart-import history should include seeded import history record'
    );

    const assignedPending = await request('/smart-import/pending?entityType=customers', { token: tokens.assigned });
    expectStatus(assignedPending, 403, 'Assigned smart-import pending should be admin-only');

    const assignedHistory = await request('/smart-import/history?limit=50', { token: tokens.assigned });
    expectStatus(assignedHistory, 403, 'Assigned smart-import history should be admin-only');

    const assignedDeleteHistory = await request(`/smart-import/history/${seed.smartImportHistoryId}`, {
        method: 'DELETE',
        token: tokens.assigned
    });
    expectStatus(assignedDeleteHistory, 403, 'Assigned smart-import history delete should be admin-only');
}

async function testQrRoutes(seed, tokens) {
    const assignedGetQr = await request(`/qr/customer/${seed.customerId1}`, { token: tokens.assigned });
    expectStatus(assignedGetQr, 200, 'Assigned QR customer in-scope');
    assert.strictEqual(assignedGetQr.data.customerId, seed.customerId1, 'Assigned QR in-scope should return scoped customer');

    const assignedGetQrDenied = await request(`/qr/customer/${seed.customerId2}`, { token: tokens.assigned });
    expectStatus(assignedGetQrDenied, 404, 'Assigned QR customer out-of-scope');

    const noAssignGetQrDenied = await request(`/qr/customer/${seed.customerId1}`, { token: tokens.noAssign });
    expectStatus(noAssignGetQrDenied, 404, 'Unassigned QR customer');

    const assignedBulk = await request('/qr/bulk', {
        method: 'POST',
        token: tokens.assigned,
        body: { customerIds: [seed.customerId1, seed.customerId2] }
    });
    expectStatus(assignedBulk, 200, 'Assigned QR bulk');
    assert.strictEqual(assignedBulk.data.total, 1, 'Assigned QR bulk should only include scoped customer IDs');
    assert.ok(
        assignedBulk.data.codes.some((x) => x.customerId === seed.customerId1),
        'Assigned QR bulk should include in-scope customer'
    );
    assert.ok(
        !assignedBulk.data.codes.some((x) => x.customerId === seed.customerId2),
        'Assigned QR bulk should exclude out-of-scope customer'
    );

    const noAssignBulk = await request('/qr/bulk', {
        method: 'POST',
        token: tokens.noAssign,
        body: { customerIds: [seed.customerId1, seed.customerId2] }
    });
    expectStatus(noAssignBulk, 200, 'Unassigned QR bulk');
    assert.strictEqual(noAssignBulk.data.total, 0, 'Unassigned QR bulk should have zero scoped customers');

    const assignedGenerateInScope = await request('/qr/generate', {
        method: 'POST',
        token: tokens.assigned,
        body: { customerId: seed.customerId1, amount: 55, month: seed.month }
    });
    expectStatus(assignedGenerateInScope, 200, 'Assigned QR generate in-scope');

    const assignedGenerateDenied = await request('/qr/generate', {
        method: 'POST',
        token: tokens.assigned,
        body: { customerId: seed.customerId2, amount: 55, month: seed.month }
    });
    expectStatus(assignedGenerateDenied, 404, 'Assigned QR generate out-of-scope');

    const assignedUpiLinkInScope = await request('/qr/upi-link', {
        method: 'POST',
        token: tokens.assigned,
        body: { customerId: seed.customerId1, amount: 55, note: 'scope-test' }
    });
    expectStatus(assignedUpiLinkInScope, 200, 'Assigned UPI link in-scope');

    const assignedUpiLinkDenied = await request('/qr/upi-link', {
        method: 'POST',
        token: tokens.assigned,
        body: { customerId: seed.customerId2, amount: 55, note: 'scope-test' }
    });
    expectStatus(assignedUpiLinkDenied, 404, 'Assigned UPI link out-of-scope');
}

async function testSupplierReadRoutes(seed, tokens) {
    const adminSuppliers = await request('/suppliers', { token: tokens.admin });
    expectStatus(adminSuppliers, 200, 'Admin suppliers list');
    assert.ok(
        adminSuppliers.data.some((s) => s.supplierId === seed.supplierId1),
        'Admin suppliers list should include seeded supplier'
    );

    const assignedSuppliers = await request('/suppliers', { token: tokens.assigned });
    expectStatus(assignedSuppliers, 403, 'Assigned suppliers list should be restricted');

    const adminLogs = await request(`/suppliers/logs?supplierId=${encodeURIComponent(seed.supplierId1)}`, {
        token: tokens.admin
    });
    expectStatus(adminLogs, 200, 'Admin suppliers logs');
    assert.ok(
        adminLogs.data.some((row) => row.logId === seed.supplyLogId1),
        'Admin suppliers logs should include seeded supplier log'
    );

    const assignedLogs = await request(`/suppliers/logs?supplierId=${encodeURIComponent(seed.supplierId1)}`, {
        token: tokens.assigned
    });
    expectStatus(assignedLogs, 403, 'Assigned suppliers logs should be restricted');

    const adminStock = await request(`/suppliers/stock?month=${seed.month}`, { token: tokens.admin });
    expectStatus(adminStock, 200, 'Admin suppliers stock');
    assert.ok(
        adminStock.data.some((row) => row.productId === seed.productId),
        'Admin suppliers stock should include seeded product'
    );

    const assignedStock = await request(`/suppliers/stock?month=${seed.month}`, { token: tokens.assigned });
    expectStatus(assignedStock, 403, 'Assigned suppliers stock should be restricted');

    const adminPayments = await request(
        `/suppliers/payments?month=${seed.month}&supplierId=${encodeURIComponent(seed.supplierId1)}`,
        { token: tokens.admin }
    );
    expectStatus(adminPayments, 200, 'Admin suppliers payments');
    const paymentRow = adminPayments.data.find((row) => row.supplierId === seed.supplierId1);
    assert.ok(paymentRow, 'Admin suppliers payments should include seeded supplier');
    assert.ok(Number(paymentRow.totalAmount || 0) >= 150, 'Admin suppliers payments should include seeded total amount');
    assert.ok(Number(paymentRow.paidAmount || 0) >= 75, 'Admin suppliers payments should include seeded paid amount');

    const assignedPayments = await request(
        `/suppliers/payments?month=${seed.month}&supplierId=${encodeURIComponent(seed.supplierId1)}`,
        { token: tokens.assigned }
    );
    expectStatus(assignedPayments, 403, 'Assigned suppliers payments should be restricted');
}

async function testTrackingRoutes(seed, tokens) {
    const adminTrackingList = await request(
        `/tracking?driverId=${encodeURIComponent(seed.assignedEmail)}&date=${seed.today}`,
        { token: tokens.admin }
    );
    expectStatus(adminTrackingList, 200, 'Admin tracking list');
    assert.ok(
        adminTrackingList.data.some((row) => row.id === seed.trackingIdAssigned),
        'Admin tracking list should include seeded assigned tracking log'
    );

    const assignedTrackingList = await request(
        `/tracking?driverId=${encodeURIComponent(seed.assignedEmail)}&date=${seed.today}`,
        { token: tokens.assigned }
    );
    expectStatus(assignedTrackingList, 403, 'Assigned tracking list should be admin-only');

    const assignedWriteOwn = await request('/tracking', {
        method: 'POST',
        token: tokens.assigned,
        body: { driverId: seed.assignedEmail, lat: 17.3852, lng: 78.4868, timestamp: new Date().toISOString() }
    });
    expectStatus(assignedWriteOwn, 200, 'Assigned tracking write own driver');

    const assignedWriteOther = await request('/tracking', {
        method: 'POST',
        token: tokens.assigned,
        body: { driverId: seed.otherDriverEmail, lat: 17.5, lng: 78.5, timestamp: new Date().toISOString() }
    });
    expectStatus(assignedWriteOther, 403, 'Assigned tracking write other driver should be denied');

    const assignedMyLocation = await request('/tracking/my-location', { token: tokens.assigned });
    expectStatus(assignedMyLocation, 200, 'Assigned tracking my-location');
    assert.strictEqual(
        String(assignedMyLocation.data.driverId || '').toLowerCase(),
        seed.assignedEmail.toLowerCase(),
        'Assigned tracking my-location should resolve to own driver'
    );

    const assignedMyLocationOther = await request(
        `/tracking/my-location?driverId=${encodeURIComponent(seed.otherDriverEmail)}`,
        { token: tokens.assigned }
    );
    expectStatus(assignedMyLocationOther, 403, 'Assigned tracking my-location other driver should be denied');

    const adminMyLocationOther = await request(
        `/tracking/my-location?driverId=${encodeURIComponent(seed.otherDriverEmail)}`,
        { token: tokens.admin }
    );
    expectStatus(adminMyLocationOther, 200, 'Admin tracking my-location by driver');
    assert.strictEqual(
        String(adminMyLocationOther.data.driverId || '').toLowerCase(),
        seed.otherDriverEmail.toLowerCase(),
        'Admin tracking my-location should allow explicit driver lookup'
    );

    const adminHistory = await request(
        `/tracking/history?userId=${encodeURIComponent(seed.assignedEmail)}&date=${seed.today}`,
        { token: tokens.admin }
    );
    expectStatus(adminHistory, 200, 'Admin tracking history');
    assert.ok(
        adminHistory.data.points.some((row) => row.id === seed.trackingIdAssigned),
        'Admin tracking history should include seeded tracking point'
    );

    const assignedHistory = await request(
        `/tracking/history?userId=${encodeURIComponent(seed.assignedEmail)}&date=${seed.today}`,
        { token: tokens.assigned }
    );
    expectStatus(assignedHistory, 403, 'Assigned tracking history should be admin-only');

    const adminConfig = await request('/tracking/config', { token: tokens.admin });
    expectStatus(adminConfig, 200, 'Admin tracking config');
    assert.strictEqual(typeof adminConfig.data.enabled, 'boolean', 'Admin tracking config should include enabled flag');

    const assignedConfig = await request('/tracking/config', { token: tokens.assigned });
    expectStatus(assignedConfig, 403, 'Assigned tracking config should be admin-only');

    const adminHeatmap = await request(`/tracking/heatmap?date=${seed.today}`, { token: tokens.admin });
    expectStatus(adminHeatmap, 200, 'Admin tracking heatmap');
    assert.ok(Number(adminHeatmap.data.total || 0) >= 1, 'Admin tracking heatmap should include seeded points');

    const assignedHeatmap = await request(`/tracking/heatmap?date=${seed.today}`, { token: tokens.assigned });
    expectStatus(assignedHeatmap, 403, 'Assigned tracking heatmap should be admin-only');

    const adminNearby = await request('/tracking/is-nearby', {
        method: 'POST',
        token: tokens.admin,
        body: { userId: seed.assignedEmail, lat: 17.3851, lng: 78.4869, radiusM: 1000 }
    });
    expectStatus(adminNearby, 200, 'Admin tracking is-nearby');
    assert.strictEqual(typeof adminNearby.data.nearby, 'boolean', 'Admin tracking is-nearby should return nearby boolean');

    const assignedNearby = await request('/tracking/is-nearby', {
        method: 'POST',
        token: tokens.assigned,
        body: { userId: seed.assignedEmail, lat: 17.3851, lng: 78.4869, radiusM: 1000 }
    });
    expectStatus(assignedNearby, 403, 'Assigned tracking is-nearby should be admin-only');
}

async function testWhatsAppAndBackupRoutes(seed, tokens) {
    const adminTemplates = await request('/whatsapp/templates', { token: tokens.admin });
    expectStatus(adminTemplates, 200, 'Admin WhatsApp templates');
    assert.ok(
        adminTemplates.data.some((t) => t.templateId === seed.whatsappTemplateId || t.name === seed.whatsappTemplateName),
        'Admin WhatsApp templates should include seeded template'
    );

    const assignedTemplates = await request('/whatsapp/templates', { token: tokens.assigned });
    expectStatus(assignedTemplates, 403, 'Assigned WhatsApp templates should be admin-only');

    const adminTemplateStatus = await request(`/whatsapp/templates/${encodeURIComponent(seed.whatsappTemplateId)}/status`, {
        token: tokens.admin
    });
    expectStatus(adminTemplateStatus, 200, 'Admin WhatsApp template status');
    assert.strictEqual(
        String(adminTemplateStatus.data.templateId || ''),
        seed.whatsappTemplateId,
        'Admin template status should resolve seeded template id'
    );

    const assignedTemplateStatus = await request(`/whatsapp/templates/${encodeURIComponent(seed.whatsappTemplateId)}/status`, {
        token: tokens.assigned
    });
    expectStatus(assignedTemplateStatus, 403, 'Assigned WhatsApp template status should be admin-only');

    const adminStats = await request('/whatsapp/stats?limit=50', { token: tokens.admin });
    expectStatus(adminStats, 200, 'Admin WhatsApp stats list');
    assert.ok(
        adminStats.data.some((r) => r.messageId === seed.whatsappMessageId),
        'Admin WhatsApp stats should include seeded message'
    );

    const assignedStats = await request('/whatsapp/stats?limit=50', { token: tokens.assigned });
    expectStatus(assignedStats, 403, 'Assigned WhatsApp stats should be admin-only');

    const assignedCreateTemplate = await request('/whatsapp/templates', {
        method: 'POST',
        token: tokens.assigned,
        body: { templateId: `${seed.whatsappTemplateId}_DENY`, name: `${seed.whatsappTemplateName}_deny`, body: 'deny' }
    });
    expectStatus(assignedCreateTemplate, 403, 'Assigned WhatsApp template create should be admin-only');

    const assignedUpdateTemplate = await request(`/whatsapp/templates/${encodeURIComponent(seed.whatsappTemplateId)}`, {
        method: 'PUT',
        token: tokens.assigned,
        body: { body: 'deny-update' }
    });
    expectStatus(assignedUpdateTemplate, 403, 'Assigned WhatsApp template update should be admin-only');

    const assignedDeleteTemplate = await request(`/whatsapp/templates/${encodeURIComponent(seed.whatsappTemplateId)}`, {
        method: 'DELETE',
        token: tokens.assigned
    });
    expectStatus(assignedDeleteTemplate, 403, 'Assigned WhatsApp template delete should be admin-only');

    const assignedConfig = await request('/whatsapp/config', {
        method: 'POST',
        token: tokens.assigned,
        body: { gateway: `${prefix}_deny` }
    });
    expectStatus(assignedConfig, 403, 'Assigned WhatsApp config update should be admin-only');

    const adminBackupList = await request('/backup/list?limit=20', { token: tokens.admin });
    expectStatus(adminBackupList, 200, 'Admin backup list');
    assert.ok(Array.isArray(adminBackupList.data), 'Admin backup list should return an array');

    const assignedBackupList = await request('/backup/list?limit=20', { token: tokens.assigned });
    expectStatus(assignedBackupList, 403, 'Assigned backup list should be admin-only');

    const assignedBackupCreate = await request('/backup/create', {
        method: 'POST',
        token: tokens.assigned,
        body: { label: `${prefix}_DENY_BKP` }
    });
    expectStatus(assignedBackupCreate, 403, 'Assigned backup create should be admin-only');

    const assignedBackupAuto = await request('/backup/auto', {
        method: 'POST',
        token: tokens.assigned,
        body: {}
    });
    expectStatus(assignedBackupAuto, 403, 'Assigned backup auto should be admin-only');
}

async function testConfigAndDirectoryRoutes(seed, tokens) {
    const adminConfig = await request('/config', { token: tokens.admin });
    expectStatus(adminConfig, 200, 'Admin config read');
    assert.strictEqual(typeof adminConfig.data, 'object', 'Admin config read should return object payload');

    const bulkConfigKey = `${prefix}_BULK_CFG`;
    const adminBulkConfig = await request('/config', {
        method: 'PUT',
        token: tokens.admin,
        body: { [bulkConfigKey]: { enabled: true } }
    });
    expectStatus(adminBulkConfig, 200, 'Admin bulk config write');
    assert.strictEqual(Number(adminBulkConfig.data.updated || 0), 1, 'Admin bulk config write should update one key');

    const adminBulkConfigRead = await request(`/config/${encodeURIComponent(bulkConfigKey)}`, { token: tokens.admin });
    expectStatus(adminBulkConfigRead, 200, 'Admin bulk config read');
    assert.deepStrictEqual(adminBulkConfigRead.data.value, { enabled: true }, 'Bulk config value should round-trip');
    db.prepare('DELETE FROM config WHERE key = ?').run(bulkConfigKey);

    const assignedConfig = await request('/config', { token: tokens.assigned });
    expectStatus(assignedConfig, 403, 'Assigned config read should be admin-only');

    const assignedBulkConfig = await request('/config', {
        method: 'PUT',
        token: tokens.assigned,
        body: { DENY: true }
    });
    expectStatus(assignedBulkConfig, 403, 'Assigned bulk config write should be admin-only');

    const assignedConfigKey = await request('/config/qr', { token: tokens.assigned });
    expectStatus(assignedConfigKey, 403, 'Assigned config key read should be admin-only');

    const assignedConfigWrite = await request(`/config/${encodeURIComponent(`${prefix}_TEST_CFG`)}`, {
        method: 'PUT',
        token: tokens.assigned,
        body: { value: { enabled: true } }
    });
    expectStatus(assignedConfigWrite, 403, 'Assigned config write should be admin-only');

    const marketingDeliveryUsers = await request('/users/delivery', { token: tokens.marketing });
    expectStatus(marketingDeliveryUsers, 200, 'Marketing delivery users');
    assert.ok(
        marketingDeliveryUsers.data.some((u) => String(u.email || '').toLowerCase() === seed.assignedEmail.toLowerCase()),
        'Marketing delivery users should include seeded delivery user'
    );

    const assignedDeliveryUsers = await request('/users/delivery', { token: tokens.assigned });
    expectStatus(assignedDeliveryUsers, 403, 'Delivery user list should be restricted for delivery role');

    const adminMarketingUsers = await request('/users/marketing', { token: tokens.admin });
    expectStatus(adminMarketingUsers, 200, 'Admin marketing users');
    assert.ok(
        adminMarketingUsers.data.some((u) => String(u.email || '').toLowerCase() === seed.marketingEmail.toLowerCase()),
        'Admin marketing users should include seeded marketing user'
    );

    const assignedMarketingUsers = await request('/users/marketing', { token: tokens.assigned });
    expectStatus(assignedMarketingUsers, 403, 'Delivery marketing-users read should be admin-only');

    const assignedAreas = await request('/areas', { token: tokens.assigned });
    expectStatus(assignedAreas, 200, 'Assigned areas');
    assert.strictEqual(assignedAreas.data.length, 1, 'Assigned areas should be scoped to one area');
    assert.strictEqual(assignedAreas.data[0].areaId, seed.areaId1, 'Assigned areas should match seeded area');

    const noAssignAreas = await request('/areas', { token: tokens.noAssign });
    expectStatus(noAssignAreas, 200, 'Unassigned areas');
    assert.strictEqual(noAssignAreas.data.length, 0, 'Unassigned areas should be empty');

    const assignedSubAreas = await request('/subareas', { token: tokens.assigned });
    expectStatus(assignedSubAreas, 200, 'Assigned subareas');
    assert.ok(
        assignedSubAreas.data.every((sa) => sa.areaId === seed.areaId1),
        'Assigned subareas should only include scoped area rows'
    );
    assert.ok(
        assignedSubAreas.data.some((sa) => sa.subAreaId === seed.subAreaId1),
        'Assigned subareas should include seeded in-scope subarea'
    );
    assert.ok(
        !assignedSubAreas.data.some((sa) => sa.subAreaId === seed.subAreaId2),
        'Assigned subareas should exclude out-of-scope subarea'
    );

    const noAssignSubAreas = await request('/subareas', { token: tokens.noAssign });
    expectStatus(noAssignSubAreas, 200, 'Unassigned subareas');
    assert.strictEqual(noAssignSubAreas.data.length, 0, 'Unassigned subareas should be empty');
}

async function testMastersheetAndImportRouteGuards(seed, tokens) {
    const adminGrid = await request(`/mastersheet/grid?month=${seed.month}`, { token: tokens.admin });
    expectStatus(adminGrid, 200, 'Admin mastersheet grid');
    assert.ok(Array.isArray(adminGrid.data.customers), 'Admin mastersheet grid should return customers array');

    const marketingGrid = await request(`/mastersheet/grid?month=${seed.month}`, { token: tokens.marketing });
    expectStatus(marketingGrid, 200, 'Marketing mastersheet grid');

    const assignedGrid = await request(`/mastersheet/grid?month=${seed.month}`, { token: tokens.assigned });
    expectStatus(assignedGrid, 403, 'Assigned mastersheet grid should be restricted');

    const adminSummary = await request(`/mastersheet/summary?month=${seed.month}`, { token: tokens.admin });
    expectStatus(adminSummary, 200, 'Admin mastersheet summary');
    assert.strictEqual(typeof adminSummary.data.totalCustomers, 'number', 'Admin mastersheet summary should include totalCustomers');

    const marketingSummary = await request(`/mastersheet/summary?month=${seed.month}`, { token: tokens.marketing });
    expectStatus(marketingSummary, 200, 'Marketing mastersheet summary');

    const assignedSummary = await request(`/mastersheet/summary?month=${seed.month}`, { token: tokens.assigned });
    expectStatus(assignedSummary, 403, 'Assigned mastersheet summary should be restricted');

    const assignedCell = await request('/mastersheet/cell', {
        method: 'PUT',
        token: tokens.assigned,
        body: { customerId: seed.customerId1, date: seed.today, qty: 1, productId: seed.productId }
    });
    expectStatus(assignedCell, 403, 'Assigned mastersheet cell update should be admin-only');

    const adminCell = await request('/mastersheet/cell', {
        method: 'PUT',
        token: tokens.admin,
        body: { customerId: seed.customerId1, date: seed.today, qty: 1, productId: seed.productId }
    });
    expectStatus(adminCell, 200, 'Admin mastersheet cell update');

    const adminExport = await request(`/mastersheet/export?month=${seed.month}`, { token: tokens.admin });
    expectStatus(adminExport, 200, 'Admin mastersheet export');
    assert.ok(
        String(adminExport.raw || adminExport.data).includes('Customer,Product'),
        'Admin mastersheet export should return CSV header'
    );

    const assignedExport = await request(`/mastersheet/export?month=${seed.month}`, { token: tokens.assigned });
    expectStatus(assignedExport, 403, 'Assigned mastersheet export should be admin-only');

    const adminExportExcel = await request(`/mastersheet/export-excel?month=${seed.month}`, { token: tokens.admin });
    expectStatus(adminExportExcel, 200, 'Admin mastersheet export-excel');
    assert.strictEqual(adminExportExcel.data.format, 'json-excel', 'Admin export-excel should return json-excel format');

    const assignedExportExcel = await request(`/mastersheet/export-excel?month=${seed.month}`, { token: tokens.assigned });
    expectStatus(assignedExportExcel, 403, 'Assigned mastersheet export-excel should be admin-only');

    const adminTemplate = await request('/import-export/template/customers', { token: tokens.admin });
    expectStatus(adminTemplate, 200, 'Admin import-export template');
    assert.ok(
        String(adminTemplate.raw || adminTemplate.data).toLowerCase().includes('customerid'),
        'Admin import-export template should return CSV template payload'
    );

    const assignedTemplate = await request('/import-export/template/customers', { token: tokens.assigned });
    expectStatus(assignedTemplate, 403, 'Assigned import-export template should be admin-only');

    const assignedImport = await request('/import-export/import', {
        method: 'POST',
        token: tokens.assigned,
        body: { type: 'customers', csvData: 'name,mobile\nA,9000000000' }
    });
    expectStatus(assignedImport, 403, 'Assigned import-export import should be admin-only');

    const adminImportInvalid = await request('/import-export/import', {
        method: 'POST',
        token: tokens.admin,
        body: {}
    });
    expectStatus(adminImportInvalid, 400, 'Admin import-export import invalid payload');

    const assignedImportSheet = await request('/import-export/import-sheet', {
        method: 'POST',
        token: tokens.assigned,
        body: { sheetName: 'Customers', data: [] }
    });
    expectStatus(assignedImportSheet, 403, 'Assigned import-export import-sheet should be admin-only');

    const adminImportSheetInvalid = await request('/import-export/import-sheet', {
        method: 'POST',
        token: tokens.admin,
        body: {}
    });
    expectStatus(adminImportSheetInvalid, 400, 'Admin import-export import-sheet invalid payload');
}

async function testSmartImportMutationGuards(seed, tokens) {
    const adminParse = await request('/smart-import/parse', {
        method: 'POST',
        token: tokens.admin,
        body: { data: [{ name: `${prefix} Import Preview` }], sheetName: 'customers' }
    });
    expectStatus(adminParse, 200, 'Admin smart-import parse');
    assert.strictEqual(Number(adminParse.data.totalRows || 0), 1, 'Admin smart-import parse should count provided row');

    const adminValidate = await request('/smart-import/validate', {
        method: 'POST',
        token: tokens.admin,
        body: { rows: [{ name: `${prefix} Valid`, mobile: '9000000011' }], entityType: 'customers' }
    });
    expectStatus(adminValidate, 200, 'Admin smart-import validate');

    const adminDetectNew = await request('/smart-import/detect-new', {
        method: 'POST',
        token: tokens.admin,
        body: { rows: [{ name: `${prefix} Candidate` }], entityType: 'customers' }
    });
    expectStatus(adminDetectNew, 200, 'Admin smart-import detect-new');

    const adminAutoCreate = await request('/smart-import/auto-create', {
        method: 'POST',
        token: tokens.admin,
        body: { entities: [], entityType: 'customers' }
    });
    expectStatus(adminAutoCreate, 200, 'Admin smart-import auto-create');
    assert.strictEqual(Number(adminAutoCreate.data.created || 0), 0, 'Admin smart-import auto-create empty list should create zero entities');

    const adminDetectDuplicates = await request('/smart-import/detect-duplicates', {
        method: 'POST',
        token: tokens.admin,
        body: { names: [`${prefix} Customer 1`] }
    });
    expectStatus(adminDetectDuplicates, 200, 'Admin smart-import detect-duplicates');

    const adminPreview = await request('/smart-import/preview', {
        method: 'POST',
        token: tokens.admin,
        body: { rows: [{ name: `${prefix} Preview` }] }
    });
    expectStatus(adminPreview, 200, 'Admin smart-import preview');

    const deniedCases = [
        { path: '/smart-import/parse', method: 'POST', body: { data: [], sheetName: 'customers' }, label: 'Assigned smart-import parse should be admin-only' },
        { path: '/smart-import/validate', method: 'POST', body: { rows: [], entityType: 'customers' }, label: 'Assigned smart-import validate should be admin-only' },
        { path: '/smart-import/detect-new', method: 'POST', body: { rows: [], entityType: 'customers' }, label: 'Assigned smart-import detect-new should be admin-only' },
        { path: '/smart-import/auto-create', method: 'POST', body: { entities: [], entityType: 'customers' }, label: 'Assigned smart-import auto-create should be admin-only' },
        { path: '/smart-import/detect-duplicates', method: 'POST', body: { names: [] }, label: 'Assigned smart-import detect-duplicates should be admin-only' },
        { path: '/smart-import/merge', method: 'POST', body: { sourceId: 'A', targetId: 'B', entityType: 'customers' }, label: 'Assigned smart-import merge should be admin-only' },
        { path: '/smart-import/propagate-correction', method: 'POST', body: { oldName: 'a', newName: 'b', entityType: 'customers' }, label: 'Assigned smart-import propagate-correction should be admin-only' },
        { path: `/smart-import/finalize/${encodeURIComponent(seed.smartPendingId)}`, method: 'PUT', body: {}, label: 'Assigned smart-import finalize should be admin-only' },
        { path: '/smart-import/preview', method: 'POST', body: { rows: [] }, label: 'Assigned smart-import preview should be admin-only' },
        { path: '/smart-import/resolve-error/0', method: 'PUT', body: { action: 'fix' }, label: 'Assigned smart-import resolve-error should be admin-only' },
        { path: '/smart-import/bulk-resolve', method: 'POST', body: { resolutions: [] }, label: 'Assigned smart-import bulk-resolve should be admin-only' }
    ];

    for (const tc of deniedCases) {
        const denied = await request(tc.path, {
            method: tc.method,
            token: tokens.assigned,
            body: tc.body
        });
        expectStatus(denied, 403, tc.label);
    }
}

async function testAttendanceRouteGuards(seed, tokens) {
    const assignedDutyStart = await request('/attendance/duty-start', {
        method: 'POST',
        token: tokens.assigned,
        body: { user: seed.otherDriverEmail }
    });
    expectStatus(assignedDutyStart, 200, 'Assigned duty-start');
    assert.strictEqual(
        String(assignedDutyStart.data?.log?.user || '').toLowerCase(),
        seed.assignedEmail.toLowerCase(),
        'Duty-start should always use authenticated delivery identity'
    );

    const assignedDutyEnd = await request('/attendance/duty-end', {
        method: 'POST',
        token: tokens.assigned,
        body: { user: seed.otherDriverEmail }
    });
    expectStatus(assignedDutyEnd, 200, 'Assigned duty-end');
    assert.strictEqual(
        String(assignedDutyEnd.data?.log?.user || '').toLowerCase(),
        seed.assignedEmail.toLowerCase(),
        'Duty-end should always use authenticated delivery identity'
    );

    const marketingDutyStart = await request('/attendance/duty-start', {
        method: 'POST',
        token: tokens.marketing,
        body: {}
    });
    expectStatus(marketingDutyStart, 403, 'Marketing duty-start should be delivery-only');

    const assignedDutyStatus = await request('/delivery/duty-status', { token: tokens.assigned });
    expectStatus(assignedDutyStatus, 200, 'Assigned duty-status');
    assert.strictEqual(assignedDutyStatus.data.started, true, 'Assigned duty-status should reflect seeded START log');
    assert.strictEqual(assignedDutyStatus.data.ended, true, 'Assigned duty-status should reflect seeded END log');

    const adminDutyStatus = await request('/delivery/duty-status', { token: tokens.admin });
    expectStatus(adminDutyStatus, 403, 'Admin duty-status should be delivery-only');

    const adminAttendance = await request(`/attendance?date=${seed.today}`, { token: tokens.admin });
    expectStatus(adminAttendance, 200, 'Admin attendance list');
    const attendanceRows = Array.isArray(adminAttendance.data?.attendance)
        ? adminAttendance.data.attendance
        : [];
    const assignedRow = attendanceRows.find((r) => String(r.user || '').toLowerCase() === seed.assignedEmail.toLowerCase());
    assert.ok(assignedRow, 'Admin attendance list should include assigned delivery user');
    assert.ok(assignedRow.firstIn, 'Admin attendance row should include firstIn');
    assert.ok(assignedRow.lastOut, 'Admin attendance row should include lastOut');

    const assignedAttendance = await request(`/attendance?date=${seed.today}`, { token: tokens.assigned });
    expectStatus(assignedAttendance, 403, 'Assigned attendance list should be admin-only');

    const adminNotifications = await request('/attendance/notifications?limit=50', { token: tokens.admin });
    expectStatus(adminNotifications, 200, 'Admin attendance notifications');
    assert.ok(
        adminNotifications.data.some((r) => String(r.user || '').toLowerCase() === seed.assignedEmail.toLowerCase()),
        'Admin attendance notifications should include assigned delivery events'
    );

    const assignedNotifications = await request('/attendance/notifications?limit=50', { token: tokens.assigned });
    expectStatus(assignedNotifications, 403, 'Assigned attendance notifications should be admin-only');

    const assignedSalary = await request('/attendance/salary', {
        method: 'POST',
        token: tokens.assigned,
        body: { month: seed.month }
    });
    expectStatus(assignedSalary, 403, 'Assigned attendance salary should be admin-only');

    const adminSalary = await request('/attendance/salary', {
        method: 'POST',
        token: tokens.admin,
        body: { month: seed.month }
    });
    expectStatus(adminSalary, 200, 'Admin attendance salary stub');
    assert.strictEqual(adminSalary.data.success, false, 'Admin attendance salary should remain phase-2 stub');

    const assignedWhatsappEvent = await request('/attendance/whatsapp-event', {
        method: 'POST',
        token: tokens.assigned,
        body: { eventType: 'TEST' }
    });
    expectStatus(assignedWhatsappEvent, 403, 'Assigned attendance whatsapp-event should be admin-only');
}

async function testCustomerCreateRouteGuards(seed, tokens) {
    const deniedCreate = await request('/customers', {
        method: 'POST',
        token: tokens.assigned,
        body: {
            name: `${prefix} Denied Create`,
            mobile: '9000000911',
            areaId: seed.areaId1,
            paymentMode: 'CASH'
        }
    });
    expectStatus(deniedCreate, 403, 'Assigned customer create should be restricted');

    const allowedCreate = await request('/customers', {
        method: 'POST',
        token: tokens.admin,
        body: {
            name: `${prefix} Allowed Create`,
            mobile: '9000000912',
            areaId: seed.areaId2,
            paymentMode: 'CASH'
        }
    });
    expectStatus(allowedCreate, 200, 'Admin customer create');
    assert.ok(allowedCreate.data && allowedCreate.data.customerId, 'Admin customer create should return customerId');

    const createdCustomerId = String(allowedCreate.data?.customerId || '');
    if (createdCustomerId) {
        const created = db.prepare('SELECT id FROM customers WHERE customer_id = ?').get(createdCustomerId);
        if (created) {
            db.prepare('DELETE FROM subscriptions WHERE customer_id = ?').run(created.id);
            db.prepare('DELETE FROM customers WHERE id = ?').run(created.id);
        }
    }
}

async function run() {
    initDb();
    const seed = seedData();
    const tokens = {
        admin: makeJwt({ email: seed.adminEmail, role: 'ADMIN', sub: `${prefix}_admin_sub` }),
        marketing: makeJwt({ email: seed.marketingEmail, role: 'MARKETING', sub: `${prefix}_marketing_sub` }),
        assigned: makeJwt({ email: seed.assignedEmail, role: 'DELIVERY', sub: `${prefix}_assigned_sub` }),
        noAssign: makeJwt({ email: seed.noAssignEmail, role: 'DELIVERY', sub: `${prefix}_noassign_sub` })
    };

    let server = null;
    try {
        server = await startServerInProcess();
        await waitForServerReady();
        await testAlertRoutes(seed, tokens);
        await testAnalyticsRoutes(seed, tokens);
        await testMarketingDashboardRoute(seed, tokens);
        await testReconciliationRoutes(seed, tokens);
        await testReconciliationMutationGuards(seed, tokens);
        await testImportExportRoutes(seed, tokens);
        await testAdminUtilityRoutes(tokens);
        await testSmartImportRoutes(seed, tokens);
        await testQrRoutes(seed, tokens);
        await testSupplierReadRoutes(seed, tokens);
        await testTrackingRoutes(seed, tokens);
        await testWhatsAppAndBackupRoutes(seed, tokens);
        await testConfigAndDirectoryRoutes(seed, tokens);
        await testMastersheetAndImportRouteGuards(seed, tokens);
        await testSmartImportMutationGuards(seed, tokens);
        await testAttendanceRouteGuards(seed, tokens);
        await testCustomerCreateRouteGuards(seed, tokens);
        console.log('PASS test-scoped-routes-phase3');
    } finally {
        await stopServer(server);
        cleanupData(prefix);
    }
}

run().catch((err) => {
    console.error('FAIL test-scoped-routes-phase3');
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
});
