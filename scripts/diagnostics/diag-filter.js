const { db } = require('../../backend/database');

async function diag() {
    console.log('--- PRODUCTS ---');
    const prods = db.prepare('SELECT id, product_id, name FROM products').all();
    console.log(JSON.stringify(prods, null, 2));

    console.log('\n--- SUBSCRIPTIONS (Linked Products) ---');
    const subs = db.prepare(`
        SELECT s.id, s.sub_id, s.product_id as prod_fk, p.product_id as prod_string_id, p.name as prod_name
        FROM subscriptions s
        JOIN products p ON s.product_id = p.id
        LIMIT 10
    `).all();
    console.log(JSON.stringify(subs, null, 2));

    console.log('\n--- SAMPLE CUSTOMER WITH SUB ---');
    const cust = db.prepare(`
        SELECT c.id, c.customer_id, c.name, s.sub_id, p.product_id
        FROM customers c
        JOIN subscriptions s ON c.id = s.customer_id
        JOIN products p ON s.product_id = p.id
        LIMIT 5
    `).all();
    console.log(JSON.stringify(cust, null, 2));
}

diag();
