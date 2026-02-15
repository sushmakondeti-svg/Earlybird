const { db } = require('./database');
const ScopedDb = require('./scoped-db');

async function testFilter() {
    const admin = { role: 'ADMIN', email: 'admin@earlybird.com' };
    const sdb = new ScopedDb(admin);

    console.log('--- TESTING: Product P1 ---');
    const resP1 = sdb.getCustomers({ productId: 'P1' });
    console.log(`P1 matches: ${resP1.total} customers`);
    if (resP1.items.length > 0) {
        console.log('Sample:', resP1.items[0].name);
    }

    console.log('\n--- TESTING: Product P2 ---');
    const resP2 = sdb.getCustomers({ productId: 'P2' });
    console.log(`P2 matches: ${resP2.total} customers`);

    console.log('\n--- TESTING: All Products ---');
    const resAll = sdb.getCustomers({});
    console.log(`Total customers: ${resAll.total}`);

    console.log('\n--- TESTING: Grid Data P1 ---');
    const gridP1 = sdb.getGridData('2026-02', { productId: 'P1' });
    console.log(`Grid P1 customers count: ${gridP1.customers.length}`);
}

testFilter();
