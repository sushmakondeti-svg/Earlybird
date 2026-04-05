const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'data', 'earlybird.db');
const db = new Database(dbPath);

console.log('Total deliveries:', db.prepare('SELECT COUNT(*) as c FROM deliveries').get().c);

const recentDeliveries = db.prepare('SELECT date, COUNT(*) as count FROM deliveries GROUP BY date ORDER BY date DESC LIMIT 5').all();
console.log('Recent delivery dates:');
recentDeliveries.forEach(row => console.log(`  ${row.date}: ${row.count} deliveries`));

const todayDeliveries = db.prepare('SELECT COUNT(*) as c FROM deliveries WHERE date = ?').get('2026-03-17');
console.log('Deliveries for 2026-03-17:', todayDeliveries.c);

console.log('\nDetailed deliveries for 2026-03-17:');
const deliveries = db.prepare('SELECT id, date, customer_id, product_id, qty, status, shift FROM deliveries WHERE date = ?').all('2026-03-17');
deliveries.forEach(d => console.log(`  ID: ${d.id}, Customer: ${d.customer_id}, Product: ${d.product_id}, Qty: ${d.qty}, Status: ${d.status}, Shift: ${d.shift}`));

db.close();