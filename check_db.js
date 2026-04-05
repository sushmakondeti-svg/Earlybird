const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'data', 'earlybird.db');
const db = new Database(dbPath);

console.log('Subscriptions:');
const subs = db.prepare('SELECT id, customer_id, product_id, status, shift, start_date FROM subscriptions').all();
subs.forEach(sub => console.log(`  ID: ${sub.id}, Customer: ${sub.customer_id}, Product: ${sub.product_id}, Status: ${sub.status}, Shift: ${sub.shift}, Start: ${sub.start_date}`));

console.log('\nCustomers:');
const customers = db.prepare('SELECT customer_id, name FROM customers LIMIT 5').all();
customers.forEach(c => console.log(`  ${c.customer_id}: ${c.name}`));

console.log('\nProducts:');
const products = db.prepare('SELECT product_id, name FROM products LIMIT 5').all();
products.forEach(p => console.log(`  ${p.product_id}: ${p.name}`));

db.close();