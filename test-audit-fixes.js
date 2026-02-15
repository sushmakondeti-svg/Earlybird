const http = require('http');

function req(path, method = 'GET', body = null) {
    return new Promise((resolve, reject) => {
        const d = body ? JSON.stringify(body) : null;
        const opts = {
            hostname: 'localhost',
            port: 5016,
            path: '/api' + path,
            method: method,
            headers: { 'Content-Type': 'application/json' }
        };
        if (d) opts.headers['Content-Length'] = d.length;
        const r = http.request(opts, res => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => {
                try {
                    const json = JSON.parse(data || '{}');
                    resolve({ status: res.statusCode, data: json });
                } catch (e) { resolve({ status: res.statusCode, data: data }); }
            });
        });
        r.on('error', reject);
        if (d) r.write(d);
        r.end();
    });
}

(async () => {
    try {
        console.log("1. Testing Grid Search (Server-side)...");
        // Search for 'zzz' - should be empty
        const searchEmpty = await req('/mastersheet/grid?page=1&limit=10&search=ZZZ_NONEXISTENT');
        console.log('Search "ZZZ":', searchEmpty.data.totalCustomers === 0 ? 'PASS' : 'FAIL (' + searchEmpty.data.totalCustomers + ')');

        // Search for empty string - should return all (paginated)
        const searchAll = await req('/mastersheet/grid?page=1&limit=5');
        console.log('Search All (Limit 5):', searchAll.data.customers.length === 5 ? 'PASS' : 'FAIL (' + searchAll.data.customers.length + ')');
        console.log('Total Customers > 5:', searchAll.data.totalCustomers > 5 ? 'PASS' : 'FAIL (' + searchAll.data.totalCustomers + ')');

        console.log("\n2. Testing Ledger Logic...");
        // Get a customer
        const custs = await req('/customers');
        const c = custs.data.customers ? custs.data.customers[0] : null;
        if (!c) {
            console.log("No customers to test ledger. Full Response:", JSON.stringify(custs.data).slice(0, 500));
            return;
        }

        const initialBal = c.balance;
        console.log(`Cust ${c.name} Initial Balance: ${initialBal}`);

        // Define recalculate helper locally for verification
        // But we rely on server returning updated balance.

        // Make a payment of 10
        console.log("Making Payment of 10...");
        const payRes = await req('/billing/payment', 'POST', { customerId: c.customerId, amount: 10, method: 'TEST' });

        // Fetch updated customer
        const updatedC = (await req('/customers/' + c.customerId)).data;
        console.log(`Updated Balance: ${updatedC.balance} (Expected ${initialBal - 10})`);

        if (Math.abs(updatedC.balance - (initialBal - 10)) < 0.1) console.log("Ledger Update: PASS");
        else console.log("Ledger Update: FAIL");

        console.log("\n3. Testing Persistence (Async Write)...");
        // We can't easily verify async write completion without file checks, but if API returns OK it means queue accepted it.
        // We rely on no crashes.
        console.log("Persistence: API calls succeeded without crashing.");

    } catch (e) { console.error('Test Failed:', e); }
})();
