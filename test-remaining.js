const http = require('http');

function req(method, path, body) {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: '127.0.0.1',
            port: 5015,
            path: path,
            method: method,
            headers: { 'Content-Type': 'application/json' }
        };
        const r = http.request(options, (res) => {
            let data = '';
            res.on('data', (chunk) => data += chunk);
            res.on('end', () => {
                try {
                    resolve({ status: res.statusCode, body: JSON.parse(data || '{}') });
                } catch (e) {
                    resolve({ status: res.statusCode, body: data });
                }
            });
        });
        r.on('error', reject);
        if (body) r.write(JSON.stringify(body));
        r.end();
    });
}

async function test() {
    let pass = 0, fail = 0;

    function check(name, cond) {
        if (cond) { pass++; console.log(`  ✅ ${name}`); }
        else { fail++; console.log(`  ❌ ${name}`); }
    }

    try {
        // Customer Update
        console.log("--- CUSTOMER ---");
        const custs = await req('GET', '/api/customers');
        const cid = custs.body.items && custs.body.items[0] ? custs.body.items[0].customerId : null;
        if (cid) {
            const upd = await req('PUT', `/api/customers/${cid}`, { name: "Test Updated" });
            check("Update Customer", upd.status === 200);

            const ledger = await req('GET', `/api/customers/${cid}/ledger`);
            check("Customer Ledger", ledger.status === 200 && ledger.body.customerId === cid);
        } else {
            console.log("  ⚠ No customers to test with");
        }

        const overdue = await req('GET', '/api/customers/overdue');
        check("Overdue Customers", overdue.status === 200);

        // Subscription Update
        console.log("--- SUBSCRIPTIONS ---");
        const templates = await req('GET', '/api/subscriptions/templates');
        check("Sub Templates", templates.status === 200 && templates.body.length > 0);

        // Route Optimization
        console.log("--- ROUTES ---");
        const opt = await req('POST', '/api/deliveries/optimize', { date: '2026-02-13' });
        check("Route Optimize", opt.status === 200);

        const savedRoutes = await req('GET', '/api/routes');
        check("Get Saved Routes", savedRoutes.status === 200);

        // Payment History
        console.log("--- PAYMENTS ---");
        const payments = await req('GET', '/api/payments');
        check("Payment History", payments.status === 200);

        const dues = await req('GET', '/api/billing/dues');
        check("Billing Dues", dues.status === 200);

        // Grid KPI
        console.log("--- GRID ---");
        const summary = await req('GET', '/api/mastersheet/summary');
        check("Grid KPI Summary", summary.status === 200 && summary.body.month);

        // Analytics
        console.log("--- ANALYTICS ---");
        const analytics = await req('GET', '/api/analytics');
        check("Real Analytics", analytics.status === 200 && analytics.body.customers.total !== undefined);

        // Heatmap
        console.log("--- HEATMAP ---");
        const heat = await req('GET', '/api/tracking/heatmap');
        check("Heatmap Data", heat.status === 200);

        // WhatsApp Stats
        console.log("--- WHATSAPP ---");
        const stats = await req('GET', '/api/whatsapp/stats');
        check("WhatsApp Stats", stats.status === 200);

        // Supplier Payments
        console.log("--- SUPPLIER ---");
        const sp = await req('GET', '/api/suppliers/payments');
        check("Supplier Payments", sp.status === 200);

        console.log(`\n🏁 RESULTS: ${pass} passed, ${fail} failed out of ${pass + fail} tests`);
    } catch (e) {
        console.error("Error:", e.message);
    }
}

test();
