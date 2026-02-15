const assert = require('assert');
const { db, initDb } = require('./database');
const ScopedDb = require('./scoped-db');

initDb();

const stamp = Date.now();
const prefix = `TSCOPE_${stamp}`;

const areaId1 = `${prefix}_A1`;
const areaId2 = `${prefix}_A2`;
const productId = `${prefix}_P1`;
const customerId1 = `${prefix}_C1`;
const customerId2 = `${prefix}_C2`;
const subId1 = `${prefix}_S1`;
const subId2 = `${prefix}_S2`;
const futureDate = '2099-01-01';

const adminEmail = `${prefix.toLowerCase()}_admin@example.com`;
const assignedEmail = `${prefix.toLowerCase()}_assigned@example.com`;
const noAssignEmail = `${prefix.toLowerCase()}_noassign@example.com`;
const extraSubIds = [];
const extraCustomerIds = [];

function cleanup() {
    [...extraSubIds, subId1, subId2].forEach((sid) => {
        db.prepare('DELETE FROM subscriptions WHERE sub_id = ?').run(sid);
    });
    [...extraCustomerIds, customerId1, customerId2].forEach((cid) => {
        db.prepare('DELETE FROM customers WHERE customer_id = ?').run(cid);
    });
    db.prepare('DELETE FROM user_areas WHERE user_id IN (SELECT id FROM users WHERE email IN (?, ?, ?))')
        .run(adminEmail, assignedEmail, noAssignEmail);
    db.prepare('DELETE FROM users WHERE email IN (?, ?, ?)').run(adminEmail, assignedEmail, noAssignEmail);
    db.prepare('DELETE FROM products WHERE product_id = ?').run(productId);
    db.prepare('DELETE FROM areas WHERE area_id IN (?, ?)').run(areaId1, areaId2);
}

function run() {
    cleanup();
    try {
        db.prepare('INSERT INTO areas (area_id, name) VALUES (?, ?)').run(areaId1, `${prefix} Area 1`);
        db.prepare('INSERT INTO areas (area_id, name) VALUES (?, ?)').run(areaId2, `${prefix} Area 2`);
        const area1Pk = db.prepare('SELECT id FROM areas WHERE area_id = ?').get(areaId1).id;
        const area2Pk = db.prepare('SELECT id FROM areas WHERE area_id = ?').get(areaId2).id;

        db.prepare('INSERT INTO products (product_id, name, unit, price, status) VALUES (?, ?, ?, ?, ?)')
            .run(productId, `${prefix} Milk`, 'L', 50, 'ACTIVE');
        const productPk = db.prepare('SELECT id FROM products WHERE product_id = ?').get(productId).id;

        db.prepare('INSERT INTO users (uid, email, name, role, active) VALUES (?, ?, ?, ?, 1)')
            .run(`${prefix}_ADMIN_UID`, adminEmail, `${prefix} Admin`, 'ADMIN');
        db.prepare('INSERT INTO users (uid, email, name, role, active) VALUES (?, ?, ?, ?, 1)')
            .run(`${prefix}_ASSIGNED_UID`, assignedEmail, `${prefix} Assigned`, 'DELIVERY');
        db.prepare('INSERT INTO users (uid, email, name, role, active) VALUES (?, ?, ?, ?, 1)')
            .run(`${prefix}_NOASSIGN_UID`, noAssignEmail, `${prefix} NoAssign`, 'DELIVERY');

        const assignedUserPk = db.prepare('SELECT id FROM users WHERE email = ?').get(assignedEmail).id;
        db.prepare('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)').run(assignedUserPk, area1Pk);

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
            INSERT INTO subscriptions (sub_id, customer_id, product_id, default_qty, shift, start_date, schedule_type, status)
            VALUES (?, ?, ?, 1, 'MORNING', date('now'), 'DAILY', 'ACTIVE')
        `).run(subId1, customer1Pk, productPk);
        db.prepare(`
            INSERT INTO subscriptions (sub_id, customer_id, product_id, default_qty, shift, start_date, schedule_type, status)
            VALUES (?, ?, ?, 1, 'MORNING', date('now'), 'DAILY', 'ACTIVE')
        `).run(subId2, customer2Pk, productPk);

        const noAssignScope = new ScopedDb({ role: 'DELIVERY', email: noAssignEmail });
        assert.deepStrictEqual(noAssignScope.getAssignedAreaIds(), []);
        assert.strictEqual(noAssignScope.getCustomers({ search: prefix }).items.length, 0);
        assert.throws(() => noAssignScope.addSubscription({ customerId: customerId1, productId }));
        assert.throws(() => noAssignScope.setOverride(subId1, futureDate, 'SKIP'));
        assert.throws(() => noAssignScope.recordPayment(customerId1, 10, 'CASH'));
        assert.deepStrictEqual(noAssignScope.getCustomerLedger(customerId1), []);
        assert.throws(() => noAssignScope.createCustomer({ name: `${prefix} NoAssign`, mobile: '9000000091', areaId: areaId1 }));
        assert.throws(() => noAssignScope.changeSubscriptionStatus(subId1, 'PAUSED'));

        const assignedScope = new ScopedDb({ role: 'DELIVERY', email: assignedEmail });
        assert.deepStrictEqual(assignedScope.getAssignedAreaIds(), [area1Pk]);
        const assignedCustomers = assignedScope.getCustomers({ search: prefix }).items;
        assert.strictEqual(assignedCustomers.length, 1);
        assert.strictEqual(assignedCustomers[0].customer_id, customerId1);
        const assignedNewSub = assignedScope.addSubscription({
            customerId: customerId1,
            productId,
            defaultQty: 2,
            shift: 'MORNING',
            scheduleType: 'DAILY',
            price: 55
        });
        extraSubIds.push(assignedNewSub.subId);
        assert.strictEqual(assignedNewSub.success, true);
        assert.throws(() => assignedScope.addSubscription({ customerId: customerId2, productId }));
        assert.strictEqual(assignedScope.setOverride(subId1, futureDate, 'SKIP').success, true);
        assert.throws(() => assignedScope.setOverride(subId2, futureDate, 'SKIP'));
        const assignedPayment = assignedScope.recordPayment(customerId1, 123, 'CASH', 'phase3-scope-test');
        assert.strictEqual(assignedPayment.success, true);
        assert.throws(() => assignedScope.recordPayment(customerId2, 99, 'CASH'));
        assert.ok(assignedScope.getCustomerLedger(customerId1).some(p => Number(p.amount) === 123));
        assert.deepStrictEqual(assignedScope.getCustomerLedger(customerId2), []);
        const assignedCreatedCustomer = assignedScope.createCustomer({
            name: `${prefix} Created`,
            mobile: '9000000092'
        });
        extraCustomerIds.push(assignedCreatedCustomer.customerId);
        assert.strictEqual(assignedCreatedCustomer.areaId, areaId1);
        assert.throws(() => assignedScope.createCustomer({
            name: `${prefix} OutOfScope`,
            mobile: '9000000093',
            areaId: areaId2
        }));
        assert.strictEqual(assignedScope.changeSubscriptionStatus(subId1, 'PAUSED').status, 'PAUSED');
        assert.throws(() => assignedScope.changeSubscriptionStatus(subId2, 'PAUSED'));

        const adminScope = new ScopedDb({ role: 'ADMIN', email: adminEmail });
        const adminCustomers = adminScope.getCustomers({ search: prefix }).items;
        assert.strictEqual(adminCustomers.length, 3);
        const adminNewSub = adminScope.addSubscription({ customerId: customerId2, productId, defaultQty: 1 });
        extraSubIds.push(adminNewSub.subId);
        assert.strictEqual(adminScope.setOverride(subId2, futureDate, 'SKIP').success, true);
        assert.strictEqual(adminScope.recordPayment(customerId2, 25, 'UPI').success, true);
        assert.ok(adminScope.getCustomerLedger(customerId2).length > 0);
        assert.strictEqual(adminScope.changeSubscriptionStatus(subId2, 'PAUSED').status, 'PAUSED');

        console.log('PASS test-scoped-db-phase3');
    } finally {
        cleanup();
    }
}

run();
