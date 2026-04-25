const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { createDeliveryService } = require('../backend/services/delivery-service');

const dbPath = path.join(__dirname, 'data', 'delivery-service-schedule-alias.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);

const db = new Database(dbPath);

db.exec(`
    CREATE TABLE areas (
        id INTEGER PRIMARY KEY,
        area_id TEXT,
        name TEXT
    );
    CREATE TABLE products (
        id INTEGER PRIMARY KEY,
        product_id TEXT,
        name TEXT
    );
    CREATE TABLE users (
        id INTEGER PRIMARY KEY,
        email TEXT,
        name TEXT
    );
    CREATE TABLE customers (
        id INTEGER PRIMARY KEY,
        customer_id TEXT,
        name TEXT,
        address TEXT,
        mobile TEXT,
        area_id INTEGER,
        delivery_user_id INTEGER,
        marketing_by TEXT
    );
    CREATE TABLE subscriptions (
        id INTEGER PRIMARY KEY,
        sub_id TEXT,
        customer_id INTEGER,
        product_id INTEGER,
        default_qty REAL,
        schedule_type TEXT,
        schedule_json TEXT,
        shift TEXT,
        status TEXT,
        start_date TEXT
    );
    CREATE TABLE deliveries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sub_id INTEGER,
        customer_id INTEGER,
        product_id INTEGER,
        shift TEXT,
        date TEXT,
        qty REAL,
        status TEXT,
        notes TEXT,
        done_at TEXT
    );
    CREATE TABLE calendar_overrides (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sub_id INTEGER,
        date TEXT,
        action TEXT,
        new_qty REAL,
        reason TEXT
    );
`);

db.prepare(`INSERT INTO areas (id, area_id, name) VALUES (1, 'A1', 'Area 1')`).run();
db.prepare(`INSERT INTO products (id, product_id, name) VALUES (1, 'P1', 'Cow Milk')`).run();
db.prepare(`INSERT INTO users (id, email, name) VALUES (1, 'boy@example.com', 'Delivery Boy')`).run();
db.prepare(`
    INSERT INTO customers (id, customer_id, name, address, mobile, area_id, delivery_user_id, marketing_by)
    VALUES (1, 'C1', 'Customer One', 'Street 1', '9999999999', 1, 1, 'marketer@example.com')
`).run();
db.prepare(`
    INSERT INTO customers (id, customer_id, name, address, mobile, area_id, delivery_user_id, marketing_by)
    VALUES (2, 'C2', 'Customer Two', 'Street 2', '8888888888', 1, 1, 'marketer@example.com')
`).run();
db.prepare(`
    INSERT INTO subscriptions (id, sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json, shift, status, start_date)
    VALUES (1, 'S1', 1, 1, 1, 'DAY_BY_DAY', ?, 'MORNING', 'ACTIVE', '2099-03-01')
`).run(JSON.stringify({ '2099-03-18': 1 }));
db.prepare(`
    INSERT INTO subscriptions (id, sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json, shift, status, start_date)
    VALUES (2, 'S2', 2, 1, 2, 'DAY_BY_DAY', ?, 'MORNING', 'ACTIVE', '2000-03-01')
`).run(JSON.stringify({ '2000-03-18': 2 }));

let generatedCalls = 0;
const service = createDeliveryService({
    db,
    runGenerationForDate: (date) => {
        generatedCalls += 1;
        if (date !== '2099-03-18') return 0;
        db.prepare(`
            INSERT INTO deliveries (sub_id, customer_id, product_id, shift, date, qty, status, notes)
            VALUES (1, 1, 1, 'MORNING', '2099-03-18', 1, 'PENDING', 'Generated in test')
        `).run();
        return 1;
    }
});

const futureRows = service.listDeliveries({ query: { date: '2099-03-18', shift: 'MORNING' } });
assert.strictEqual(futureRows.paged, false);
assert.strictEqual(futureRows.data.length, 1);
assert.strictEqual(futureRows.data[0].deliveryId, 'plan:1:2099-03-18');
assert.strictEqual(futureRows.data[0].materialized, false);
assert.strictEqual(futureRows.data[0].source, 'subscription_schedule');
assert.strictEqual(futureRows.data[0].qty, 1);
assert.strictEqual(generatedCalls, 0);
assert.strictEqual(db.prepare(`SELECT COUNT(*) as c FROM deliveries WHERE date = '2099-03-18'`).get().c, 0);

const futureSummary = service.summarizeDeliveries({ date: '2099-03-18' });
assert.deepStrictEqual(futureSummary, { total: 1, done: 0, pending: 1 });

const generated = service.generateDeliveries({ date: '2099-03-18', shift: 'MORNING' });
assert.strictEqual(Number(generated.generated || 0), 1);
assert.strictEqual(generatedCalls, 1);

const materializedFutureRows = service.listDeliveries({ query: { date: '2099-03-18', shift: 'MORNING' } });
assert.strictEqual(materializedFutureRows.data[0].deliveryId, '1');
assert.strictEqual(materializedFutureRows.data[0].materialized, true);
assert.strictEqual(materializedFutureRows.data[0].source, 'deliveries');
assert.strictEqual(db.prepare(`SELECT COUNT(*) as c FROM deliveries WHERE date = '2099-03-18'`).get().c, 1);

const pastRows = service.listDeliveries({ query: { date: '2000-03-18', shift: 'MORNING' } });
assert.strictEqual(pastRows.paged, false);
assert.strictEqual(pastRows.data.length, 1);
assert.strictEqual(pastRows.data[0].deliveryId, 'plan:2:2000-03-18');
assert.strictEqual(pastRows.data[0].materialized, false);
assert.strictEqual(pastRows.data[0].source, 'subscription_schedule');
assert.strictEqual(pastRows.data[0].status, 'EXPECTED');
assert.strictEqual(generatedCalls, 1);

db.close();
console.log('delivery-service schedule alias test passed');
