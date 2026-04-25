const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

(async () => {
    const rootDir = path.join(__dirname, '..');
    const sourceDbPath = path.join(rootDir, 'data', 'earlybird.db');
    const dbPath = path.join(__dirname, 'data', 'payment-confirmation-flow.db');
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);

    const sourceDb = new Database(sourceDbPath, { readonly: true });
    await sourceDb.backup(dbPath);
    sourceDb.close();

    const fixtureDb = new Database(dbPath);
    fixtureDb.pragma('journal_mode = WAL');

    const adminUser = fixtureDb.prepare("SELECT id, email FROM users WHERE lower(email) = 'admin@earlybird.com' LIMIT 1").get();
    const deliveryUser = fixtureDb.prepare("SELECT id, email FROM users WHERE lower(email) = 'delivery@earlybird.com' LIMIT 1").get();
    const marketingUser = fixtureDb.prepare("SELECT id, email FROM users WHERE lower(email) = 'marketing@earlybird.com' LIMIT 1").get();
    assert.ok(adminUser, 'admin fixture user missing');
    assert.ok(deliveryUser, 'delivery fixture user missing');
    assert.ok(marketingUser, 'marketing fixture user missing');

    const area = fixtureDb.prepare('SELECT id, area_id FROM areas ORDER BY id LIMIT 1').get();
    const product = fixtureDb.prepare('SELECT id, product_id, name, price FROM products ORDER BY id LIMIT 1').get();
    const altProduct = fixtureDb.prepare('SELECT id, product_id, name, price FROM products WHERE id <> ? ORDER BY id LIMIT 1').get(product ? product.id : 0);
    assert.ok(area, 'area fixture missing');
    assert.ok(product, 'product fixture missing');
    assert.ok(altProduct, 'alternate product fixture missing');

    const customerId = 'TESTPAY_CUST';
    const mixedCustomerId = 'TESTKISHORE_CUST';
    const lifecycleCustomerId = 'TESTSUBOPS_CUST';
    const lillyCustomerId = 'TESTLILLY_CUST';
    const clearFixtureCustomer = (id) => {
        const existingCustomer = fixtureDb.prepare('SELECT id FROM customers WHERE customer_id = ? LIMIT 1').get(id);
        if (!existingCustomer) return null;
        fixtureDb.prepare('DELETE FROM requests WHERE customer_id = ?').run(existingCustomer.id);
        fixtureDb.prepare('DELETE FROM change_requests WHERE customer_id = ?').run(existingCustomer.id);
        fixtureDb.prepare('DELETE FROM payments WHERE customer_id = ?').run(existingCustomer.id);
        fixtureDb.prepare('DELETE FROM bills WHERE customer_id = ?').run(existingCustomer.id);
        fixtureDb.prepare('DELETE FROM subscriptions WHERE customer_id = ?').run(existingCustomer.id);
        fixtureDb.prepare('DELETE FROM customers WHERE id = ?').run(existingCustomer.id);
        return existingCustomer.id;
    };
    clearFixtureCustomer(customerId);
    clearFixtureCustomer(mixedCustomerId);
    clearFixtureCustomer(lifecycleCustomerId);
    clearFixtureCustomer(lillyCustomerId);

    const insertedCustomer = fixtureDb.prepare(`
        INSERT INTO customers (
            customer_id, name, mobile, address, area_id, sub_area, delivery_user_id, marketing_by, payment_mode, status, prev_balance, balance, email, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(
        customerId,
        'Payment Flow Fixture',
        '9000000001',
        'Fixture Street',
        area.id,
        'Fixture Lane',
        deliveryUser.id,
        marketingUser.email,
        'CASH',
        'ACTIVE',
        0,
        0,
        'fixture-payment@example.com'
    );
    const customerPk = Number(insertedCustomer.lastInsertRowid);

    const insertedMixedCustomer = fixtureDb.prepare(`
        INSERT INTO customers (
            customer_id, name, mobile, address, area_id, sub_area, delivery_user_id, marketing_by, payment_mode, status, prev_balance, balance, email, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(
        mixedCustomerId,
        'Kishore Ops Fixture',
        '9000000002',
        'Ops Fixture Street',
        area.id,
        'Ops Lane',
        deliveryUser.id,
        marketingUser.email,
        'CASH',
        'ACTIVE',
        0,
        0,
        'fixture-kishore@example.com'
    );
    const mixedCustomerPk = Number(insertedMixedCustomer.lastInsertRowid);

    fixtureDb.prepare('DELETE FROM user_areas WHERE user_id IN (?, ?) AND area_id = ?').run(deliveryUser.id, marketingUser.id, area.id);
    fixtureDb.prepare('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)').run(deliveryUser.id, area.id);
    fixtureDb.prepare('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)').run(marketingUser.id, area.id);

    fixtureDb.prepare(`
        INSERT INTO subscriptions (
            sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json, shift, status, start_date, price, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `).run(
        'TESTPAY_SUB',
        customerPk,
        product.id,
        1,
        'DAILY',
        null,
        'MORNING',
        'ACTIVE',
        '2026-03-01',
        product.price
    );

    fixtureDb.prepare(`
        INSERT INTO subscriptions (
            sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json, shift, status, start_date, price, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `).run(
        'TESTKISHORE_SUB',
        mixedCustomerPk,
        product.id,
        1,
        'DAILY',
        null,
        'MORNING',
        'ACTIVE',
        '2026-03-01',
        product.price
    );
    const insertedLifecycleCustomer = fixtureDb.prepare(`
        INSERT INTO customers (
            customer_id, name, mobile, address, area_id, sub_area, delivery_user_id, marketing_by, payment_mode, status, prev_balance, balance, email, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(
        lifecycleCustomerId,
        'Subscription Ops Fixture',
        '9000000003',
        'Lifecycle Street',
        area.id,
        'Lifecycle Lane',
        deliveryUser.id,
        marketingUser.email,
        'CASH',
        'ACTIVE',
        0,
        0,
        'fixture-subops@example.com'
    );
    const lifecycleCustomerPk = Number(insertedLifecycleCustomer.lastInsertRowid);

    fixtureDb.prepare(`
        INSERT INTO subscriptions (
            sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json, shift, status, start_date, price, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `).run(
        'TESTSUBOPS_SUB',
        lifecycleCustomerPk,
        product.id,
        1,
        'DAILY',
        null,
        'MORNING',
        'ACTIVE',
        '2026-03-01',
        product.price
    );

    const insertedLillyCustomer = fixtureDb.prepare(`
        INSERT INTO customers (
            customer_id, name, mobile, address, area_id, sub_area, delivery_user_id, marketing_by, payment_mode, status, prev_balance, balance, email, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `).run(
        lillyCustomerId,
        'Lilly',
        '9000000004',
        'Lilly Street',
        area.id,
        'Lilly Lane',
        deliveryUser.id,
        marketingUser.email,
        'CASH',
        'ACTIVE',
        0,
        0,
        'fixture-lilly@example.com'
    );
    const lillyCustomerPk = Number(insertedLillyCustomer.lastInsertRowid);

    fixtureDb.prepare(`
        INSERT INTO subscriptions (
            sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json, shift, status, start_date, price, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `).run(
        'TESTLILLY_SUB',
        lillyCustomerPk,
        product.id,
        1,
        'DAILY',
        null,
        'MORNING',
        'ACTIVE',
        '2026-03-01',
        product.price
    );

    fixtureDb.prepare(`
        INSERT INTO bills (customer_id, month, total_qty, amount, paid_amount, balance, status, generated_at)
        VALUES (?, '2026-03', 10, 500, 0, 500, 'UNPAID', CURRENT_TIMESTAMP)
    `).run(customerPk);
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

    const adminToken = makeToken({ email: adminUser.email, role: 'ADMIN', name: 'Admin Fixture' });
    const deliveryToken = makeToken({ email: deliveryUser.email, role: 'DELIVERY', name: 'Delivery Fixture' });
    const marketingToken = makeToken({ email: marketingUser.email, role: 'MARKETING', name: 'Marketing Fixture' });

    async function api(pathname, { method = 'GET', token, body } = {}) {
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch(baseUrl + pathname, {
            method,
            headers,
            body: body !== undefined ? JSON.stringify(body) : undefined
        });
        const text = await res.text();
        let data;
        try {
            data = text ? JSON.parse(text) : {};
        } catch (_error) {
            data = { raw: text };
        }
        return { status: res.status, ok: res.ok, data };
    }

    try {
        const adminSession = await api('/api/auth/session', { token: adminToken });
        assert.strictEqual(adminSession.status, 200);
        assert.strictEqual(adminSession.data.role, 'ADMIN');

        const deliverySession = await api('/api/auth/session', { token: deliveryToken });
        assert.strictEqual(deliverySession.status, 200);
        assert.strictEqual(deliverySession.data.role, 'DELIVERY');

        const deliveryDirectPay = await api('/api/billing/payment', {
            method: 'POST',
            token: deliveryToken,
            body: { customerId, amount: 200, method: 'CASH', month: '2026-03', paymentDate: '2026-03-20' }
        });
        assert.strictEqual(deliveryDirectPay.status, 403, 'delivery direct billing route should stay blocked');

        const raiseRequest = await api('/api/delivery/raise-request', {
            method: 'POST',
            token: deliveryToken,
            body: {
                customerId,
                type: 'PAYMENT_UPDATE',
                note: 'Payment update: Rs 200 via CASH for fixture',
                details: {
                    customerId,
                    amount: 200,
                    method: 'CASH',
                    paymentDate: '2026-03-20',
                    month: '2026-03',
                    notes: 'Fixture delivery report'
                },
                meta: {
                    source: 'TEST_HARNESS',
                    customerName: 'Payment Flow Fixture',
                    requestedFrom: 'DELIVERY_GRID'
                }
            }
        });
        assert.strictEqual(raiseRequest.status, 200);
        assert.ok(raiseRequest.data.requestId);
        const reportedRequestId = raiseRequest.data.requestId;

        const pendingList = await api(`/api/requests/pending?status=PENDING&type=PAYMENT_UPDATE&customerId=${encodeURIComponent(customerId)}&deliveryUserId=${encodeURIComponent(deliveryUser.email)}&marketingBy=${encodeURIComponent(marketingUser.email)}`, { token: adminToken });
        assert.strictEqual(pendingList.status, 200);
        const pendingRows = Array.isArray(pendingList.data) ? pendingList.data : (pendingList.data.requests || []);
        const pendingRow = pendingRows.find((row) => row.requestId === reportedRequestId);
        assert.ok(pendingRow, 'reported payment request should be visible');
        assert.strictEqual(pendingRow.customerName, 'Payment Flow Fixture');
        assert.strictEqual(pendingRow.areaId, area.area_id);
        assert.strictEqual(pendingRow.deliveryUserId, deliveryUser.email);
        assert.strictEqual(pendingRow.marketingBy, marketingUser.email);

        const adminPayment = await api('/api/billing/payment', {
            method: 'POST',
            token: adminToken,
            body: {
                customerId,
                amount: 200,
                method: 'CASH',
                notes: 'Fixture admin record',
                month: '2026-03',
                paymentDate: '2026-03-20',
                idempotencyKey: 'TESTPAY:ADMIN:200'
            }
        });
        assert.strictEqual(adminPayment.status, 200);
        assert.ok(adminPayment.data.paymentId);
        const firstPaymentId = adminPayment.data.paymentId;

        const adminPaymentToDelete = await api('/api/billing/payment', {
            method: 'POST',
            token: adminToken,
            body: {
                customerId,
                amount: 50,
                method: 'CASH',
                notes: 'Fixture admin delete candidate',
                month: '2026-03',
                paymentDate: '2026-03-21',
                idempotencyKey: 'TESTPAY:ADMIN:DELETE:50'
            }
        });
        assert.strictEqual(adminPaymentToDelete.status, 200);
        assert.ok(adminPaymentToDelete.data.paymentId);
        const deletablePaymentId = adminPaymentToDelete.data.paymentId;

        const deletePayment = await api('/api/billing/payments/' + encodeURIComponent(deletablePaymentId), {
            method: 'DELETE',
            token: adminToken
        });
        assert.strictEqual(deletePayment.status, 200);
        assert.strictEqual(String(deletePayment.data.paymentId), 'PAY' + String(deletablePaymentId).replace(/\\D/g, ''));

        const resolveRequest = await api(`/api/requests/${encodeURIComponent(reportedRequestId)}/resolve-payment`, {
            method: 'PUT',
            token: adminToken,
            body: { note: 'Fixture payment verified' }
        });
        assert.strictEqual(resolveRequest.status, 200);
        assert.strictEqual(resolveRequest.data.status, 'APPROVED');

        const approvedList = await api(`/api/requests/pending?status=APPROVED&type=PAYMENT_UPDATE&customerId=${encodeURIComponent(customerId)}`, { token: adminToken });
        assert.strictEqual(approvedList.status, 200);
        const approvedRows = Array.isArray(approvedList.data) ? approvedList.data : (approvedList.data.requests || []);
        assert.ok(approvedRows.find((row) => row.requestId === reportedRequestId && String(row.status).toUpperCase() === 'APPROVED'));

        const chatPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: 'payment received rs 120 via cash for month 2026-03',
                selectedCustomerId: customerId
            }
        });
        assert.strictEqual(chatPreview.status, 200);
        assert.strictEqual(chatPreview.data.intent, 'PAYMENT_UPDATE');
        assert.strictEqual(Number(chatPreview.data.payment.amount), 120);
        assert.strictEqual(chatPreview.data.selectedCustomerId, customerId);
        assert.strictEqual(Number(chatPreview.data.durationDays || 0), 0, 'payment preview should not inherit month-duration noise');
        assert.deepStrictEqual(chatPreview.data.scheduleEntries || [], [], 'payment preview should not generate schedule entries');
        assert.strictEqual(chatPreview.data.onboarding, null, 'payment preview should not build onboarding payload');

        const chatSubmit = await api('/api/ops-chat/submit', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: 'payment received rs 120 via cash for month 2026-03',
                selectedCustomerId: customerId
            }
        });
        assert.strictEqual(chatSubmit.status, 200);
        assert.ok(chatSubmit.data.requestId);
        const chatRequestId = chatSubmit.data.requestId;

        const mixedPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: 'kishore ops fixture paid 100 and need 1 liter extra tomorrow'
            }
        });
        assert.strictEqual(mixedPreview.status, 200);
        assert.strictEqual(mixedPreview.data.intent, 'PAYMENT_UPDATE');
        assert.strictEqual(mixedPreview.data.selectedCustomerId, mixedCustomerId);
        assert.strictEqual(mixedPreview.data.targetText, 'kishore ops fixture');
        assert.strictEqual(Number(mixedPreview.data.payment.amount), 100);
        assert.ok(Array.isArray(mixedPreview.data.additionalActions));
        assert.strictEqual(mixedPreview.data.additionalActions.length, 1);
        assert.strictEqual(String(mixedPreview.data.additionalActions[0].intent).toUpperCase(), 'QTY_CHANGE');
        assert.strictEqual(Number(mixedPreview.data.additionalActions[0].quantity), 1);
        assert.strictEqual(Boolean(mixedPreview.data.needsClarification), false);

        const mixedSubmit = await api('/api/ops-chat/submit', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: 'kishore ops fixture paid 100 and need 1 liter extra tomorrow'
            }
        });
        assert.strictEqual(mixedSubmit.status, 200);
        assert.ok(Array.isArray(mixedSubmit.data.requestIds));
        assert.strictEqual(mixedSubmit.data.requestIds.length, 2);
        const mixedRequestIds = (mixedSubmit.data.requestIds || []).map((id) => String(id));
        const mixedPaymentRequestId = mixedRequestIds.find((id) => !/A\d+$/.test(id)) || mixedRequestIds[0];
        const mixedQtyRequestId = mixedRequestIds.find((id) => id !== mixedPaymentRequestId);
        assert.ok(mixedPaymentRequestId, 'mixed payment request id missing');
        assert.ok(mixedQtyRequestId, 'mixed qty request id missing');

        const rulesResponse = await api('/api/ops-chat/rules', { token: deliveryToken });
        assert.strictEqual(rulesResponse.status, 200);
        const ruleItems = Array.isArray(rulesResponse.data.items) ? rulesResponse.data.items : [];
        assert.ok(ruleItems.find((row) => String(row.intent).toUpperCase() === 'PAYMENT_UPDATE'));
        assert.ok(ruleItems.find((row) => String(row.intent).toUpperCase() === 'ORDER_CREATE'));
        assert.ok(ruleItems.find((row) => String(row.intent).toUpperCase() === 'ORDER_UPDATE'));
        assert.ok(ruleItems.find((row) => String(row.intent).toUpperCase() === 'SKIP_DAY'));
        assert.ok(ruleItems.find((row) => String(row.intent).toUpperCase() === 'DELETE_SUBSCRIPTION'));
        assert.ok(ruleItems.find((row) => String(row.intent).toUpperCase() === 'RESTORE_SUBSCRIPTION'));
        assert.ok(ruleItems.find((row) => String(row.intent).toUpperCase() === 'SHIFT_CHANGE'));
        assert.ok(ruleItems.find((row) => String(row.intent).toUpperCase() === 'PRODUCT_REPLACE'));
        assert.ok(ruleItems.find((row) => String(row.intent).toUpperCase() === 'MODE_CHANGE'));

        const idMatchPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: mixedCustomerId + ' paid 90 cash for month 2026-03'
            }
        });
        assert.strictEqual(idMatchPreview.status, 200);
        assert.strictEqual(idMatchPreview.data.selectedCustomerId, mixedCustomerId);

        const mobileMatchPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: '9000000002 paid 75 cash'
            }
        });
        assert.strictEqual(mobileMatchPreview.status, 200);
        assert.strictEqual(mobileMatchPreview.data.selectedCustomerId, mixedCustomerId);

        const inboxResponse = await api('/api/ops-chat/inbox?requestedRole=DELIVERY&status=PENDING&search=' + encodeURIComponent('kishore ops fixture'), { token: adminToken });
        assert.strictEqual(inboxResponse.status, 200);
        const inboxItems = Array.isArray(inboxResponse.data.items) ? inboxResponse.data.items : [];
        const mixedInboxItem = inboxItems.find((row) => row.messageId === mixedPaymentRequestId);
        assert.ok(mixedInboxItem, 'mixed payment message should be grouped into inbox');
        assert.strictEqual(String(mixedInboxItem.requestedRole).toUpperCase(), 'DELIVERY');
        assert.ok(Number(mixedInboxItem.requestCount || 0) >= 2);

        const directMixedPayment = await api('/api/ops-chat/execute', {
            method: 'POST',
            token: adminToken,
            body: {
                message: mixedCustomerId + ' paid 25 cash for month 2026-03'
            }
        });
        assert.strictEqual(directMixedPayment.status, 200);
        assert.strictEqual(String(directMixedPayment.data.mode).toUpperCase(), 'PAYMENT_UPDATE');
        assert.ok(directMixedPayment.data.paymentId);
        const directMixedPaymentId = directMixedPayment.data.paymentId;

        const directOrderCreate = await api('/api/ops-chat/execute', {
            method: 'POST',
            token: marketingToken,
            body: {
                message: mixedCustomerId + ' ordered 2 ' + String(product.name || product.product_id)
            }
        });
        assert.strictEqual(directOrderCreate.status, 200);
        assert.strictEqual(String(directOrderCreate.data.mode).toUpperCase(), 'ORDER_CREATE');
        assert.ok(directOrderCreate.data.orderId);
        const directOrderId = directOrderCreate.data.orderId;
        const skipDayPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: lifecycleCustomerId + ' skip on 2026-03-23'
            }
        });
        assert.strictEqual(skipDayPreview.status, 200);
        assert.strictEqual(String(skipDayPreview.data.intent).toUpperCase(), 'SKIP_DAY');
        assert.strictEqual(String(skipDayPreview.data.selectedCustomerId), lifecycleCustomerId);
        assert.strictEqual(String(skipDayPreview.data.startDate || ''), '2026-03-23');

        const skipDayExecute = await api('/api/ops-chat/execute', {
            method: 'POST',
            token: adminToken,
            body: {
                message: lifecycleCustomerId + ' skip on 2026-03-23'
            }
        });
        assert.strictEqual(skipDayExecute.status, 200);
        assert.strictEqual(String(skipDayExecute.data.mode).toUpperCase(), 'SKIP_DAY');

        const shiftChangePreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: lifecycleCustomerId + ' change shift to evening'
            }
        });
        assert.strictEqual(shiftChangePreview.status, 200);
        assert.strictEqual(String(shiftChangePreview.data.intent).toUpperCase(), 'SHIFT_CHANGE');
        assert.strictEqual(String(shiftChangePreview.data.shift || ''), 'EVENING');

        const shiftChangeExecute = await api('/api/ops-chat/execute', {
            method: 'POST',
            token: adminToken,
            body: {
                message: lifecycleCustomerId + ' change shift to evening'
            }
        });
        assert.strictEqual(shiftChangeExecute.status, 200);
        assert.strictEqual(String(shiftChangeExecute.data.mode).toUpperCase(), 'SHIFT_CHANGE');

        const modeChangePreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: lifecycleCustomerId + ' change to weekdays'
            }
        });
        assert.strictEqual(modeChangePreview.status, 200);
        assert.strictEqual(String(modeChangePreview.data.intent).toUpperCase(), 'MODE_CHANGE');
        assert.strictEqual(String(modeChangePreview.data.scheduleType || ''), 'WEEKDAYS');

        const modeChangeExecute = await api('/api/ops-chat/execute', {
            method: 'POST',
            token: adminToken,
            body: {
                message: lifecycleCustomerId + ' change to weekdays'
            }
        });
        assert.strictEqual(modeChangeExecute.status, 200);
        assert.strictEqual(String(modeChangeExecute.data.mode).toUpperCase(), 'MODE_CHANGE');

        const resumePreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: lifecycleCustomerId + ' resume from 2026-03-26'
            }
        });
        assert.strictEqual(resumePreview.status, 200);
        assert.strictEqual(String(resumePreview.data.intent).toUpperCase(), 'START');

        const shorthandQtyPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: lifecycleCustomerId + ' ' + String(product.name || product.product_id) + ' 1 liter on 2026-03-22'
            }
        });
        assert.strictEqual(shorthandQtyPreview.status, 200);
        assert.strictEqual(String(shorthandQtyPreview.data.intent).toUpperCase(), 'QTY_CHANGE');
        assert.strictEqual(String(shorthandQtyPreview.data.selectedCustomerId), lifecycleCustomerId);
        assert.strictEqual(String((shorthandQtyPreview.data.selectedSubscription || {}).subId || ''), 'TESTSUBOPS_SUB');
        assert.strictEqual(String(shorthandQtyPreview.data.startDate || ''), '2026-03-22');

        const genericShorthandQtyPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: lifecycleCustomerId + ' milk 1 liter on 2026-03-22'
            }
        });
        assert.strictEqual(genericShorthandQtyPreview.status, 200);
        assert.strictEqual(String(genericShorthandQtyPreview.data.intent).toUpperCase(), 'QTY_CHANGE');
        assert.strictEqual(String(genericShorthandQtyPreview.data.selectedCustomerId), lifecycleCustomerId);
        assert.strictEqual(String((genericShorthandQtyPreview.data.selectedSubscription || {}).subId || ''), 'TESTSUBOPS_SUB');
        assert.strictEqual(String(genericShorthandQtyPreview.data.startDate || ''), '2026-03-22');

        const naturalQtyPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: 'need milk for subscription ops fixture 2 liters'
            }
        });
        assert.strictEqual(naturalQtyPreview.status, 200);
        assert.strictEqual(String(naturalQtyPreview.data.intent).toUpperCase(), 'QTY_CHANGE');
        assert.strictEqual(String(naturalQtyPreview.data.selectedCustomerId), lifecycleCustomerId);
        assert.strictEqual(String((naturalQtyPreview.data.selectedSubscription || {}).subId || ''), 'TESTSUBOPS_SUB');

        const lillyNaturalPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: 'need milk for lilly 2 liters'
            }
        });
        assert.strictEqual(lillyNaturalPreview.status, 200);
        assert.strictEqual(String(lillyNaturalPreview.data.intent).toUpperCase(), 'QTY_CHANGE');
        assert.strictEqual(String(lillyNaturalPreview.data.selectedCustomerId), lillyCustomerId);
        assert.strictEqual(String((lillyNaturalPreview.data.selectedSubscription || {}).subId || ''), 'TESTLILLY_SUB');

        const lillyExtraPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: 'lilly extra 2 liters tomorrow'
            }
        });
        assert.strictEqual(lillyExtraPreview.status, 200);
        assert.strictEqual(String(lillyExtraPreview.data.intent).toUpperCase(), 'QTY_CHANGE');
        assert.strictEqual(String(lillyExtraPreview.data.quantityMode || '').toUpperCase(), 'INCREASE');
        assert.strictEqual(String(lillyExtraPreview.data.selectedCustomerId), lillyCustomerId);

        const lillyExtraExecute = await api('/api/ops-chat/execute', {
            method: 'POST',
            token: adminToken,
            body: {
                message: 'lilly extra 2 liters tomorrow'
            }
        });
        assert.strictEqual(lillyExtraExecute.status, 200);
        assert.strictEqual(String(lillyExtraExecute.data.mode).toUpperCase(), 'QTY_CHANGE');
        assert.strictEqual(Number((((lillyExtraExecute.data || {}).result) || {}).previousQty || 0), 1);
        assert.strictEqual(Number((((lillyExtraExecute.data || {}).result) || {}).effectiveQty || 0), 3);
        const lillyExtraStartDate = String((((lillyExtraExecute.data || {}).result) || {}).startDate || '');
        assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(lillyExtraStartDate));
        const lillyExtraDayIndex = Math.max(0, Number(lillyExtraStartDate.slice(-2)) - 1);
        const lillyGridAfterExtra = await api('/api/mastersheet/grid?month=' + encodeURIComponent(lillyExtraStartDate.slice(0, 7)) + '&noCache=1&page=1&pageSize=200', {
            method: 'GET',
            token: adminToken
        });
        assert.strictEqual(lillyGridAfterExtra.status, 200);
        const lillyGridRow = (lillyGridAfterExtra.data.customers || []).find((row) => String(row.customerId) === lillyCustomerId);
        assert.ok(lillyGridRow, 'lilly grid row missing');
        assert.strictEqual(Number(lillyGridRow.defaultQty || 0), 1);
        assert.strictEqual(Number((((lillyGridRow.days || [])[lillyExtraDayIndex]) || {}).qty || 0), 3);
        assert.strictEqual(Boolean((((lillyGridRow.days || [])[lillyExtraDayIndex]) || {}).ov), true);

        const shorthandMissingSubscriptionPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: lifecycleCustomerId + ' ' + String(altProduct.name || altProduct.product_id) + ' 1 liter on 2026-03-22'
            }
        });
        assert.strictEqual(shorthandMissingSubscriptionPreview.status, 200);
        assert.strictEqual(String(shorthandMissingSubscriptionPreview.data.intent).toUpperCase(), 'UNKNOWN');
        assert.ok((shorthandMissingSubscriptionPreview.data.clarificationReasons || []).some((row) => { const value = String(row || '').toLowerCase(); return value.includes('no matching active subscription') || value.includes('no matching subscription'); }));

        const ambiguousShiftPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: lifecycleCustomerId + ' switch to evening'
            }
        });
        assert.strictEqual(ambiguousShiftPreview.status, 200);
        assert.strictEqual(String(ambiguousShiftPreview.data.intent).toUpperCase(), 'UNKNOWN');

        const ambiguousStopPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: lifecycleCustomerId + ' stop tomorrow'
            }
        });
        assert.strictEqual(ambiguousStopPreview.status, 200);
        assert.strictEqual(String(ambiguousStopPreview.data.intent).toUpperCase(), 'UNKNOWN');

        const ambiguousQtyPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: lifecycleCustomerId + ' change 2'
            }
        });
        assert.strictEqual(ambiguousQtyPreview.status, 200);
        assert.strictEqual(String(ambiguousQtyPreview.data.intent).toUpperCase(), 'UNKNOWN');

        const productReplacePreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: lifecycleCustomerId + ' replace ' + String(product.product_id) + ' with ' + String(altProduct.product_id)
            }
        });
        assert.strictEqual(productReplacePreview.status, 200);
        assert.strictEqual(String(productReplacePreview.data.intent).toUpperCase(), 'PRODUCT_REPLACE');
        assert.strictEqual(String(productReplacePreview.data.replacementProduct.productId || ''), String(altProduct.product_id));

        const productReplaceExecute = await api('/api/ops-chat/execute', {
            method: 'POST',
            token: adminToken,
            body: {
                message: lifecycleCustomerId + ' replace ' + String(product.product_id) + ' with ' + String(altProduct.product_id)
            }
        });
        assert.strictEqual(productReplaceExecute.status, 200);
        assert.strictEqual(String(productReplaceExecute.data.mode).toUpperCase(), 'PRODUCT_REPLACE');

        const orderUpdatePreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: 'cancel order ' + String(directOrderId)
            }
        });
        assert.strictEqual(orderUpdatePreview.status, 200);
        assert.strictEqual(String(orderUpdatePreview.data.intent).toUpperCase(), 'ORDER_UPDATE');
        assert.strictEqual(String(orderUpdatePreview.data.selectedOrder.orderId || ''), String(directOrderId));
        assert.strictEqual(String(orderUpdatePreview.data.orderStatus || ''), 'CANCELLED');

        const orderUpdateExecute = await api('/api/ops-chat/execute', {
            method: 'POST',
            token: adminToken,
            body: {
                message: 'cancel order ' + String(directOrderId)
            }
        });
        assert.strictEqual(orderUpdateExecute.status, 200);
        assert.strictEqual(String(orderUpdateExecute.data.mode).toUpperCase(), 'ORDER_UPDATE');
        assert.strictEqual(String(orderUpdateExecute.data.orderId || ''), String(directOrderId));
        assert.strictEqual(String(orderUpdateExecute.data.status || ''), 'CANCELLED');

        const customerUpdatePreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: 'kishore ops fixture mobile change to 9000000099 and address change to Green Street and sub area change to Block A'
            }
        });
        assert.strictEqual(customerUpdatePreview.status, 200);
        assert.strictEqual(String(customerUpdatePreview.data.intent).toUpperCase(), 'CUSTOMER_UPDATE');
        assert.strictEqual(customerUpdatePreview.data.selectedCustomerId, mixedCustomerId);
        assert.strictEqual(String(customerUpdatePreview.data.customerUpdate.mobile), '9000000099');
        assert.strictEqual(String(customerUpdatePreview.data.customerUpdate.address), 'Green Street');

        const directCustomerUpdate = await api('/api/ops-chat/execute', {
            method: 'POST',
            token: adminToken,
            body: {
                message: 'kishore ops fixture mobile change to 9000000099 and address change to Green Street and sub area change to Block A'
            }
        });
        assert.strictEqual(directCustomerUpdate.status, 200);
        assert.strictEqual(String(directCustomerUpdate.data.mode).toUpperCase(), 'CUSTOMER_UPDATE');
        assert.strictEqual(directCustomerUpdate.data.customerId, mixedCustomerId);


        const directQtyPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: mixedCustomerId + ' qty 2'
            }
        });
        assert.strictEqual(directQtyPreview.status, 200);
        assert.strictEqual(String(directQtyPreview.data.intent).toUpperCase(), 'QTY_CHANGE');
        assert.strictEqual(String(directQtyPreview.data.selectedSubscription.subId || ''), 'TESTKISHORE_SUB');

        const directQtyExecute = await api('/api/ops-chat/execute', {
            method: 'POST',
            token: adminToken,
            body: {
                message: mixedCustomerId + ' qty 2'
            }
        });
        assert.strictEqual(directQtyExecute.status, 200);
        assert.strictEqual(String(directQtyExecute.data.mode).toUpperCase(), 'QTY_CHANGE');
        assert.strictEqual(String(directQtyExecute.data.subId || ''), 'TESTKISHORE_SUB');

        const datedQtyPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: mixedCustomerId + ' qty 4 from 2026-03-23'
            }
        });
        assert.strictEqual(datedQtyPreview.status, 200);
        assert.strictEqual(String(datedQtyPreview.data.intent).toUpperCase(), 'QTY_CHANGE');
        assert.strictEqual(String(datedQtyPreview.data.startDate || ''), '2026-03-23');
        assert.strictEqual(String(datedQtyPreview.data.endDate || ''), '');

        const datedQtyExecute = await api('/api/ops-chat/execute', {
            method: 'POST',
            token: adminToken,
            body: {
                message: mixedCustomerId + ' qty 4 from 2026-03-23'
            }
        });
        assert.strictEqual(datedQtyExecute.status, 200);
        assert.strictEqual(String(datedQtyExecute.data.mode).toUpperCase(), 'QTY_CHANGE');

        const directMultiActionPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: mixedCustomerId + ' paid 30 cash and pause on 2026-03-22 and add 1 from 2026-03-24'
            }
        });
        assert.strictEqual(directMultiActionPreview.status, 200);
        assert.strictEqual(String(directMultiActionPreview.data.intent).toUpperCase(), 'PAYMENT_UPDATE');
        assert.ok(Array.isArray(directMultiActionPreview.data.additionalActions));
        assert.strictEqual(directMultiActionPreview.data.additionalActions.length, 2);
        assert.deepStrictEqual(
            directMultiActionPreview.data.additionalActions.map((row) => String(row.intent || '').toUpperCase()),
            ['PAUSE', 'QTY_CHANGE']
        );

        const directMultiActionExecute = await api('/api/ops-chat/execute', {
            method: 'POST',
            token: adminToken,
            body: {
                message: mixedCustomerId + ' paid 30 cash and pause on 2026-03-22 and add 1 from 2026-03-24'
            }
        });
        assert.strictEqual(directMultiActionExecute.status, 200);
        assert.strictEqual(String(directMultiActionExecute.data.mode).toUpperCase(), 'PAYMENT_UPDATE');
        assert.ok(Array.isArray(directMultiActionExecute.data.results));
        assert.strictEqual(directMultiActionExecute.data.results.length, 3);

        const partialMixedPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: mixedCustomerId + ' paid 12 cash and add product'
            }
        });
        assert.strictEqual(partialMixedPreview.status, 200);
        assert.strictEqual(String(partialMixedPreview.data.intent).toUpperCase(), 'PAYMENT_UPDATE');
        assert.strictEqual(Boolean(partialMixedPreview.data.needsClarification), true);
        assert.strictEqual(Number(((partialMixedPreview.data.actionPlan || {}).queueableCount) || 0), 1);
        assert.strictEqual(Number(((partialMixedPreview.data.actionPlan || {}).blockedCount) || 0), 1);

        const partialMixedExecute = await api('/api/ops-chat/execute', {
            method: 'POST',
            token: adminToken,
            body: {
                message: mixedCustomerId + ' paid 12 cash and add product'
            }
        });
        assert.strictEqual(partialMixedExecute.status, 200);
        assert.strictEqual(Boolean(partialMixedExecute.data.partial), true);
        assert.strictEqual(Number(partialMixedExecute.data.executedCount || 0), 1);
        assert.strictEqual(Number(partialMixedExecute.data.skippedCount || 0), 1);
        assert.ok((partialMixedExecute.data.skippedActions || []).find((row) => String(row.intent || '').toUpperCase() === 'ADD_PRODUCT'));

        const partialMixedSubmit = await api('/api/ops-chat/submit', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: mixedCustomerId + ' paid 14 cash and add product'
            }
        });
        assert.strictEqual(partialMixedSubmit.status, 200);
        assert.strictEqual(Boolean(partialMixedSubmit.data.partial), true);
        assert.strictEqual(Number(partialMixedSubmit.data.queuedCount || 0), 1);
        assert.strictEqual(Number(partialMixedSubmit.data.skippedCount || 0), 1);
        assert.ok((partialMixedSubmit.data.skippedActions || []).find((row) => String(row.intent || '').toUpperCase() === 'ADD_PRODUCT'));
        const partialMixedRequestId = partialMixedSubmit.data.requestId;

        const approvePartialMixed = await api('/api/requests/' + encodeURIComponent(partialMixedRequestId) + '/approve', {
            method: 'PUT',
            token: adminToken,
            body: { note: 'Approve partial queued ops-chat action' }
        });
        assert.strictEqual(approvePartialMixed.status, 200);

        const futureStopPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: customerId + ' stop permanently from 2026-03-27'
            }
        });
        assert.strictEqual(futureStopPreview.status, 200);
        assert.strictEqual(String(futureStopPreview.data.intent).toUpperCase(), 'STOP');
        assert.strictEqual(String(futureStopPreview.data.startDate || ''), '2026-03-27');

        const futureStopSubmit = await api('/api/ops-chat/submit', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: customerId + ' stop permanently from 2026-03-27'
            }
        });
        assert.strictEqual(futureStopSubmit.status, 200);
        assert.ok(futureStopSubmit.data.requestId);
        const futureStopRequestId = futureStopSubmit.data.requestId;

        const approveFutureStop = await api('/api/requests/' + encodeURIComponent(futureStopRequestId) + '/approve', {
            method: 'PUT',
            token: adminToken,
            body: { note: 'Approve scheduled stop from ops chat' }
        });
        assert.strictEqual(approveFutureStop.status, 200);

        const futureStopCalendar = await api('/api/subscriptions/calendar/' + encodeURIComponent(customerId) + '?month=2026-03', { token: adminToken });
        assert.strictEqual(futureStopCalendar.status, 200);
        const futureStopDays = Array.isArray(futureStopCalendar.data.days) ? futureStopCalendar.data.days : [];
        const scheduledStopDay = futureStopDays.find((day) => String(day.date) === '2026-03-27');
        const afterStopDay = futureStopDays.find((day) => String(day.date) === '2026-03-28');
        assert.ok(scheduledStopDay && Array.isArray(scheduledStopDay.products));
        assert.ok(afterStopDay && Array.isArray(afterStopDay.products));
        assert.ok(scheduledStopDay.products.find((row) => String(row.subId || '') === 'TESTPAY_SUB' && String(row.status || '').toUpperCase() === 'STOPPED'));
        assert.ok(afterStopDay.products.find((row) => String(row.subId || '') === 'TESTPAY_SUB' && String(row.status || '').toUpperCase() === 'STOPPED'));

        const queuedMultiAction = await api('/api/ops-chat/submit', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: mixedCustomerId + ' paid 40 cash and pause on 2026-03-25 and qty 5 from 2026-03-26'
            }
        });
        assert.strictEqual(queuedMultiAction.status, 200);
        assert.ok(Array.isArray(queuedMultiAction.data.requestIds));
        assert.strictEqual(queuedMultiAction.data.requestIds.length, 3);
        for (const queuedRequestId of queuedMultiAction.data.requestIds) {
            const approveQueuedMulti = await api('/api/requests/' + encodeURIComponent(queuedRequestId) + '/approve', {
                method: 'PUT',
                token: adminToken,
                body: { note: 'Approve queued multi-action from ops chat' }
            });
            assert.strictEqual(approveQueuedMulti.status, 200);
        }

        const queuedQtyChange = await api('/api/ops-chat/submit', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: customerId + ' qty 3'
            }
        });
        assert.strictEqual(queuedQtyChange.status, 200);
        assert.ok(queuedQtyChange.data.requestId);
        const queuedQtyRequestId = queuedQtyChange.data.requestId;

        const approveQueuedQty = await api('/api/requests/' + encodeURIComponent(queuedQtyRequestId) + '/approve', {
            method: 'PUT',
            token: adminToken,
            body: { note: 'Approve queued qty change from ops chat' }
        });
        assert.strictEqual(approveQueuedQty.status, 200);

        const queuedCustomerUpdate = await api('/api/ops-chat/submit', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: customerId + ' address change to Approval Street and mobile change to 9000000013'
            }
        });
        assert.strictEqual(queuedCustomerUpdate.status, 200);
        assert.ok(queuedCustomerUpdate.data.requestId);
        const customerUpdateRequestId = queuedCustomerUpdate.data.requestId;

        const approveCustomerUpdate = await api(`/api/requests/${encodeURIComponent(customerUpdateRequestId)}/approve`, {
            method: 'PUT',
            token: adminToken,
            body: { note: 'Approve customer profile update' }
        });
        assert.strictEqual(approveCustomerUpdate.status, 200);

        const trialOnboardMessage = 'trial customer Anand Chat 9000000091 address Temple Street area ' + area.area_id + ' ' + String(product.product_id || product.name) + ' 1 from tomorrow';
        const trialOnboardPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: { message: trialOnboardMessage }
        });
        assert.strictEqual(trialOnboardPreview.status, 200);
        assert.strictEqual(String(trialOnboardPreview.data.intent).toUpperCase(), 'TRIAL_ONBOARD');
        assert.strictEqual(String(trialOnboardPreview.data.onboarding.mobile), '9000000091');
        assert.strictEqual(String(trialOnboardPreview.data.onboarding.address), 'Temple Street');
        assert.strictEqual(String(trialOnboardPreview.data.onboarding.areaId), String(area.area_id));

        const namedTrialOnboardMessage = 'trial customer Anand Natural 9000000097 address Temple Street area ' + area.area_id + ' need ' + String(product.name) + ' 1 from tomorrow';
        const namedTrialOnboardPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: { message: namedTrialOnboardMessage }
        });
        assert.strictEqual(namedTrialOnboardPreview.status, 200);
        assert.strictEqual(String(namedTrialOnboardPreview.data.intent).toUpperCase(), 'TRIAL_ONBOARD');
        assert.strictEqual(Boolean(namedTrialOnboardPreview.data.needsClarification), false);
        assert.strictEqual(String(namedTrialOnboardPreview.data.onboarding.productId), String(product.product_id));

        const ambiguousTrialOnboardMessage = 'trial customer Anand Natural 9000000098 address Temple Street area ' + area.area_id + ' need milk 1 from tomorrow';
        const ambiguousTrialOnboardPreview = await api('/api/ops-chat/preview', {
            method: 'POST',
            token: deliveryToken,
            body: { message: ambiguousTrialOnboardMessage }
        });
        assert.strictEqual(ambiguousTrialOnboardPreview.status, 200);
        assert.strictEqual(Boolean(ambiguousTrialOnboardPreview.data.needsClarification), true);
        assert.ok((ambiguousTrialOnboardPreview.data.clarificationReasons || []).some((row) => String(row || '').includes('Use exact product name or ID')));

        const trialOnboardSubmit = await api('/api/ops-chat/submit', {
            method: 'POST',
            token: deliveryToken,
            body: { message: trialOnboardMessage }
        });
        assert.strictEqual(trialOnboardSubmit.status, 200);
        assert.ok(trialOnboardSubmit.data.requestId);
        const trialOnboardRequestId = trialOnboardSubmit.data.requestId;

        const approveTrialOnboard = await api(`/api/requests/${encodeURIComponent(trialOnboardRequestId)}/approve`, {
            method: 'PUT',
            token: adminToken,
            body: { note: 'Approve trial onboard from ops chat' }
        });
        assert.strictEqual(approveTrialOnboard.status, 200);
        const queuedOrderCreate = await api('/api/ops-chat/submit', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: mixedCustomerId + ' order 2 ' + String(altProduct.product_id)
            }
        });
        assert.strictEqual(queuedOrderCreate.status, 200);
        assert.ok(queuedOrderCreate.data.requestId);
        const queuedOrderCreateRequestId = queuedOrderCreate.data.requestId;

        const approveQueuedOrderCreate = await api('/api/requests/' + encodeURIComponent(queuedOrderCreateRequestId) + '/approve', {
            method: 'PUT',
            token: adminToken,
            body: { note: 'Approve queued order create from ops chat' }
        });
        assert.strictEqual(approveQueuedOrderCreate.status, 200);

        const queuedCreatedOrders = await api('/api/orders?status=PENDING&limit=20', { token: adminToken });
        assert.strictEqual(queuedCreatedOrders.status, 200);
        const queuedCreatedOrder = (Array.isArray(queuedCreatedOrders.data) ? queuedCreatedOrders.data : []).find((row) => {
            const items = Array.isArray(row && row.payload && row.payload.items) ? row.payload.items : [];
            return String(row.customerId || '') === mixedCustomerId && items.find((item) => String(item.productId || '').toUpperCase() === String(altProduct.product_id || '').toUpperCase() && Number(item.qty || 0) === 2);
        });
        assert.ok(queuedCreatedOrder, 'queued order create should produce an order row');
        const queuedCreatedOrderId = queuedCreatedOrder.orderId;

        const queuedOrderUpdate = await api('/api/ops-chat/submit', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: 'cancel order ' + String(queuedCreatedOrderId)
            }
        });
        assert.strictEqual(queuedOrderUpdate.status, 200);
        assert.ok(queuedOrderUpdate.data.requestId);
        const queuedOrderUpdateRequestId = queuedOrderUpdate.data.requestId;

        const approveQueuedOrderUpdate = await api('/api/requests/' + encodeURIComponent(queuedOrderUpdateRequestId) + '/approve', {
            method: 'PUT',
            token: adminToken,
            body: { note: 'Approve queued order update from ops chat' }
        });
        assert.strictEqual(approveQueuedOrderUpdate.status, 200);

        const queuedDeleteSubscription = await api('/api/ops-chat/submit', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: lifecycleCustomerId + ' remove subscription ' + String(altProduct.product_id)
            }
        });
        assert.strictEqual(queuedDeleteSubscription.status, 200);
        assert.ok(queuedDeleteSubscription.data.requestId);
        const queuedDeleteSubscriptionRequestId = queuedDeleteSubscription.data.requestId;

        const approveQueuedDeleteSubscription = await api('/api/requests/' + encodeURIComponent(queuedDeleteSubscriptionRequestId) + '/approve', {
            method: 'PUT',
            token: adminToken,
            body: { note: 'Approve queued subscription delete from ops chat' }
        });
        assert.strictEqual(approveQueuedDeleteSubscription.status, 200);

        const queuedRestoreSubscription = await api('/api/ops-chat/submit', {
            method: 'POST',
            token: deliveryToken,
            body: {
                message: lifecycleCustomerId + ' restore subscription ' + String(altProduct.product_id)
            }
        });
        assert.strictEqual(queuedRestoreSubscription.status, 200);
        assert.ok(queuedRestoreSubscription.data.requestId);
        const queuedRestoreSubscriptionRequestId = queuedRestoreSubscription.data.requestId;

        const approveQueuedRestoreSubscription = await api('/api/requests/' + encodeURIComponent(queuedRestoreSubscriptionRequestId) + '/approve', {
            method: 'PUT',
            token: adminToken,
            body: { note: 'Approve queued subscription restore from ops chat' }
        });
        assert.strictEqual(approveQueuedRestoreSubscription.status, 200);

        const pendingChatList = await api(`/api/requests/pending?status=PENDING&type=PAYMENT_UPDATE&customerId=${encodeURIComponent(customerId)}&search=${encodeURIComponent('Payment update')}`, { token: adminToken });
        assert.strictEqual(pendingChatList.status, 200);
        const pendingChatRows = Array.isArray(pendingChatList.data) ? pendingChatList.data : (pendingChatList.data.requests || []);
        assert.ok(pendingChatRows.find((row) => row.requestId === chatRequestId), 'chat-created payment request should be visible');

        const pendingMixedList = await api(`/api/requests/pending?status=PENDING&customerId=${encodeURIComponent(mixedCustomerId)}`, { token: adminToken });
        assert.strictEqual(pendingMixedList.status, 200);
        const pendingMixedRows = Array.isArray(pendingMixedList.data) ? pendingMixedList.data : (pendingMixedList.data.requests || []);
        assert.ok(pendingMixedRows.find((row) => row.requestId === mixedPaymentRequestId && String(row.type).toUpperCase() === 'PAYMENT_UPDATE'));
        assert.ok(pendingMixedRows.find((row) => row.requestId === mixedQtyRequestId && String(row.type).toUpperCase() === 'QTY_CHANGE'));

        const verifyDb = new Database(dbPath, { readonly: true });
        const billRow = verifyDb.prepare(`
            SELECT amount, paid_amount as paidAmount, balance, status
            FROM bills
            WHERE customer_id = ? AND month = '2026-03'
            LIMIT 1
        `).get(customerPk);
        const paymentRow = verifyDb.prepare(`
            SELECT id, amount, method, approved, approved_by as approvedBy, date, notes
            FROM payments
            WHERE customer_id = ? AND id = ?
            LIMIT 1
        `).get(customerPk, Number(String(firstPaymentId).replace(/\D/g, '')));
        const deletedPaymentRow = verifyDb.prepare(`
            SELECT id
            FROM payments
            WHERE customer_id = ? AND id = ?
            LIMIT 1
        `).get(customerPk, Number(String(deletablePaymentId).replace(/\D/g, '')));
        const resolvedRequestRow = verifyDb.prepare(`
            SELECT request_id as requestId, status, reviewed_by as reviewedBy
            FROM requests
            WHERE request_id = ?
            LIMIT 1
        `).get(reportedRequestId);
        const chatRequestRow = verifyDb.prepare(`
            SELECT request_id as requestId, status, type
            FROM requests
            WHERE request_id = ?
            LIMIT 1
        `).get(chatRequestId);
        const mixedPaymentRequestRow = verifyDb.prepare(`
            SELECT request_id as requestId, status, type
            FROM requests
            WHERE request_id = ?
            LIMIT 1
        `).get(mixedPaymentRequestId);
        const mixedQtyRequestRow = verifyDb.prepare(`
            SELECT request_id as requestId, status, type, effective_date as effectiveDate, details
            FROM change_requests
            WHERE request_id = ?
            LIMIT 1
        `).get(mixedQtyRequestId);
        const directMixedPaymentRow = verifyDb.prepare(`
            SELECT id, amount, approved, approved_by as approvedBy, notes
            FROM payments
            WHERE customer_id = ? AND id = ?
            LIMIT 1
        `).get(mixedCustomerPk, Number(String(directMixedPaymentId).replace(/\D/g, '')));
        const directOrderRow = verifyDb.prepare(`
            SELECT order_id as orderId, status, payload_json as payloadJson
            FROM portal_orders
            WHERE order_id = ?
            LIMIT 1
        `).get(directOrderId);        const lifecycleSkipRow = verifyDb.prepare(`
            SELECT action, date
            FROM calendar_overrides
            WHERE sub_id = (SELECT id FROM subscriptions WHERE sub_id = 'TESTSUBOPS_SUB' LIMIT 1)
              AND date = '2026-03-23'
            LIMIT 1
        `).get();
        const lifecycleSubscriptionRow = verifyDb.prepare(`
            SELECT sub_id as subId, default_qty as defaultQty, shift, schedule_type as scheduleType, status, NULL as deletedAt, product_id as productPk
            FROM subscriptions
            WHERE sub_id = 'TESTSUBOPS_SUB'
            LIMIT 1
        `).get();
        const lifecycleProductRow = verifyDb.prepare(`
            SELECT p.product_id as productId
            FROM subscriptions s
            JOIN products p ON s.product_id = p.id
            WHERE s.sub_id = 'TESTSUBOPS_SUB'
            LIMIT 1
        `).get();
        const queuedOrderRow = verifyDb.prepare(`
            SELECT order_id as orderId, status, payload_json as payloadJson
            FROM portal_orders
            WHERE order_id = ?
            LIMIT 1
        `).get(queuedCreatedOrderId);
        const datedQtyOverrideRow = verifyDb.prepare(`
            SELECT action, new_qty as newQty, date
            FROM calendar_overrides
            WHERE sub_id = (SELECT id FROM subscriptions WHERE sub_id = 'TESTKISHORE_SUB' LIMIT 1)
              AND date = '2026-03-23'
            LIMIT 1
        `).get();
        const directMultiPaymentRow = verifyDb.prepare(`
            SELECT amount, approved
            FROM payments
            WHERE customer_id = ? AND amount = 30
            ORDER BY id DESC
            LIMIT 1
        `).get(mixedCustomerPk);
        const directMultiPauseRow = verifyDb.prepare(`
            SELECT action, date
            FROM calendar_overrides
            WHERE sub_id = (SELECT id FROM subscriptions WHERE sub_id = 'TESTKISHORE_SUB' LIMIT 1)
              AND date = '2026-03-22'
            LIMIT 1
        `).get();
        const directMultiQtyRow = verifyDb.prepare(`
            SELECT action, new_qty as newQty, date
            FROM calendar_overrides
            WHERE sub_id = (SELECT id FROM subscriptions WHERE sub_id = 'TESTKISHORE_SUB' LIMIT 1)
              AND date = '2026-03-24'
            LIMIT 1
        `).get();
        const futureStopOverrideRow = verifyDb.prepare(`
            SELECT action, date
            FROM calendar_overrides
            WHERE sub_id = (SELECT id FROM subscriptions WHERE sub_id = 'TESTPAY_SUB' LIMIT 1)
              AND action = 'STOP'
              AND date = '2026-03-27'
            LIMIT 1
        `).get();
        const queuedMultiPaymentRow = verifyDb.prepare(`
            SELECT amount, approved, approved_by as approvedBy
            FROM payments
            WHERE customer_id = ? AND amount = 40
            ORDER BY id DESC
            LIMIT 1
        `).get(mixedCustomerPk);
        const queuedMultiPauseRow = verifyDb.prepare(`
            SELECT action, date
            FROM calendar_overrides
            WHERE sub_id = (SELECT id FROM subscriptions WHERE sub_id = 'TESTKISHORE_SUB' LIMIT 1)
              AND date = '2026-03-25'
            LIMIT 1
        `).get();
        const queuedMultiQtyRow = verifyDb.prepare(`
            SELECT action, new_qty as newQty, date
            FROM calendar_overrides
            WHERE sub_id = (SELECT id FROM subscriptions WHERE sub_id = 'TESTKISHORE_SUB' LIMIT 1)
              AND date = '2026-03-26'
            LIMIT 1
        `).get();
        const updatedMixedSubscriptionRow = verifyDb.prepare(`
            SELECT sub_id as subId, default_qty as defaultQty, status
            FROM subscriptions
            WHERE sub_id = 'TESTKISHORE_SUB'
            LIMIT 1
        `).get();
        const approvedQtySubscriptionRow = verifyDb.prepare(`
            SELECT sub_id as subId, default_qty as defaultQty, status
            FROM subscriptions
            WHERE sub_id = 'TESTPAY_SUB'
            LIMIT 1
        `).get();
        verifyDb.close();

        assert.strictEqual(Number(billRow.paidAmount), 400);
        assert.strictEqual(Number(billRow.balance), 100);
        assert.strictEqual(String(billRow.status).toUpperCase(), 'PARTIAL');
        assert.ok(paymentRow, 'initial payment row should still exist after delete recalculation');
        assert.strictEqual(Number(paymentRow.amount), 200);
        assert.strictEqual(Number(paymentRow.approved), 1);
        assert.strictEqual(String(paymentRow.approvedBy), 'admin@earlybird.com');
        assert.strictEqual(deletedPaymentRow, undefined);
        assert.strictEqual(String(resolvedRequestRow.status).toUpperCase(), 'APPROVED');
        assert.strictEqual(String(chatRequestRow.status).toUpperCase(), 'PENDING');
        assert.strictEqual(String(chatRequestRow.type).toUpperCase(), 'PAYMENT_UPDATE');
        assert.strictEqual(String(mixedPaymentRequestRow.status).toUpperCase(), 'PENDING');
        assert.strictEqual(String(mixedPaymentRequestRow.type).toUpperCase(), 'PAYMENT_UPDATE');
        assert.strictEqual(String(mixedQtyRequestRow.status).toUpperCase(), 'PENDING');
        assert.strictEqual(String(mixedQtyRequestRow.type).toUpperCase(), 'QTY_CHANGE');
        assert.ok(mixedQtyRequestRow.effectiveDate);
        const mixedQtyDetails = JSON.parse(mixedQtyRequestRow.details || '{}');
        assert.strictEqual(Number(mixedQtyDetails.quantity), 1);
        assert.strictEqual(String(mixedQtyDetails.linkedRequestId || ''), mixedPaymentRequestId);
        assert.ok(directMixedPaymentRow, 'direct ops-chat payment should create a payment row');
        assert.strictEqual(Number(directMixedPaymentRow.amount), 25);
        assert.strictEqual(Number(directMixedPaymentRow.approved), 1);
        assert.strictEqual(String(directMixedPaymentRow.approvedBy), 'admin@earlybird.com');
        assert.ok(directOrderRow, 'direct ops-chat order should create portal order');
        assert.strictEqual(String(directOrderRow.status).toUpperCase(), 'CANCELLED');
        assert.ok(updatedMixedSubscriptionRow, 'direct ops-chat qty change should update the subscription');
        assert.strictEqual(Number(updatedMixedSubscriptionRow.defaultQty), 2);
        assert.ok(datedQtyOverrideRow, 'dated qty change should create a dated override row');
        assert.strictEqual(String(datedQtyOverrideRow.action || '').toUpperCase(), 'QTY_CHANGE');
        assert.strictEqual(Number(datedQtyOverrideRow.newQty), 4);
        assert.ok(directMultiPaymentRow, 'direct multi-action should record its payment');
        assert.strictEqual(Number(directMultiPaymentRow.amount), 30);
        assert.strictEqual(Number(directMultiPaymentRow.approved), 1);
        assert.ok(directMultiPauseRow, 'direct multi-action should create a pause override');
        assert.strictEqual(String(directMultiPauseRow.action || '').toUpperCase(), 'PAUSE');
        assert.ok(directMultiQtyRow, 'direct multi-action should create a qty override');
        assert.strictEqual(Number(directMultiQtyRow.newQty), 3);
        assert.ok(futureStopOverrideRow, 'approved future stop should create a stop override');
        assert.strictEqual(String(futureStopOverrideRow.action || '').toUpperCase(), 'STOP');
        assert.ok(queuedMultiPaymentRow, 'queued multi-action approval should record its payment');
        assert.strictEqual(Number(queuedMultiPaymentRow.amount), 40);
        assert.strictEqual(Number(queuedMultiPaymentRow.approved), 1);
        assert.strictEqual(String(queuedMultiPaymentRow.approvedBy), 'admin@earlybird.com');
        assert.ok(queuedMultiPauseRow, 'queued multi-action approval should create a pause override');
        assert.strictEqual(String(queuedMultiPauseRow.action || '').toUpperCase(), 'PAUSE');
        assert.ok(queuedMultiQtyRow, 'queued multi-action approval should create a qty override');
        assert.strictEqual(Number(queuedMultiQtyRow.newQty), 5);
        assert.ok(approvedQtySubscriptionRow, 'approved queued qty change should update the subscription');
        assert.strictEqual(Number(approvedQtySubscriptionRow.defaultQty), 3);
        assert.ok(lifecycleSkipRow, 'skip-day action should create a calendar override');
        assert.strictEqual(String(lifecycleSkipRow.action || '').toUpperCase(), 'SKIP');
        assert.ok(lifecycleSubscriptionRow, 'lifecycle subscription should still exist');
        assert.strictEqual(String(lifecycleSubscriptionRow.shift || '').toUpperCase(), 'EVENING');
        assert.strictEqual(String(lifecycleSubscriptionRow.scheduleType || '').toUpperCase(), 'WEEKDAYS');
        assert.strictEqual(String(lifecycleSubscriptionRow.status || '').toUpperCase(), 'ACTIVE');
        assert.ok(lifecycleProductRow, 'product replace should resolve to a valid product');
        assert.strictEqual(String(lifecycleProductRow.productId || '').toUpperCase(), String(altProduct.product_id || '').toUpperCase());
        assert.ok(queuedOrderRow, 'queued order create/update should produce an order row');
        assert.strictEqual(String(queuedOrderRow.status || '').toUpperCase(), 'CANCELLED');
        const directOrderPayload = JSON.parse(directOrderRow.payloadJson || '{}');
        assert.strictEqual(String(directOrderPayload.customerId || ''), mixedCustomerId);
        assert.ok(Array.isArray(directOrderPayload.items));
        assert.ok(directOrderPayload.items.find((item) => String(item.productId || '').toUpperCase() === String(product.product_id || '').toUpperCase()));
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }

    console.log('payment confirmation flow test passed');
})().catch((error) => {
    console.error(error && error.stack ? error.stack : error);
    process.exit(1);
});
















