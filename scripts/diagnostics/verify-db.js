const { db } = require('../../backend/database');

async function verify() {
    try {
        console.log('--- Database Verification ---');
        const counts = {
            customers: db.prepare('SELECT COUNT(*) as c FROM customers').get().c,
            subscriptions: db.prepare('SELECT COUNT(*) as c FROM subscriptions').get().c,
            deliveries: db.prepare('SELECT COUNT(*) as c FROM deliveries').get().c,
            bills: db.prepare('SELECT COUNT(*) as c FROM bills').get().c,
            payments: db.prepare('SELECT COUNT(*) as c FROM payments').get().c,
            areas: db.prepare('SELECT COUNT(*) as c FROM areas').get().c,
            products: db.prepare('SELECT COUNT(*) as c FROM products').get().c
        };
        console.log(JSON.stringify(counts, null, 2));

        console.log('\n--- Integrity Checks ---');
        const orphans = db.prepare(`
            SELECT COUNT(*) as c FROM subscriptions WHERE customer_id NOT IN (SELECT id FROM customers)
        `).get().c;
        console.log(`Subscriptions without customers: ${orphans}`);

        const deliveryOrphans = db.prepare(`
            SELECT COUNT(*) as c FROM deliveries WHERE sub_id NOT IN (SELECT id FROM subscriptions)
        `).get().c;
        console.log(`Deliveries without subscriptions: ${deliveryOrphans}`);

        const customersWithoutAreas = db.prepare(`
            SELECT COUNT(*) as c FROM customers WHERE area_id NOT IN (SELECT id FROM areas)
        `).get().c;
        console.log(`Customers without areas: ${customersWithoutAreas}`);

        console.log('\nVerification Complete.');
    } catch (e) {
        console.error('Verification Failed:', e);
    }
}

verify();
