const http = require('http');

function req(method, path, body) {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: 'localhost',
            port: 5010,
            path: path,
            method: method,
            headers: { 'Content-Type': 'application/json' }
        };
        const req = http.request(options, (res) => {
            let data = '';
            res.on('data', (chunk) => data += chunk);
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data || '{}') }));
        });
        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
}

async function testBilling() {
    try {
        console.log("0. Setup: Generating & Marking Deliveries...");
        await req('POST', '/api/deliveries/generate', { date: '2026-02-10' });
        const list = await req('GET', '/api/deliveries?date=2026-02-10');
        if (list.body.length > 0) {
            const id = list.body[0].id;
            await req('PUT', '/api/deliveries/' + id + '/done', { qty: 2 });
            console.log("   -> Marked delivery", id, "as DONE (Qty: 2)");
        } else {
            console.log("   -> Failed to generate deliveries!");
            return;
        }

        console.log("1. Generating Bills for 2026-02...");
        const gen = await req('POST', '/api/billing/generate', { month: '2026-02' });
        console.log("   -> Result:", gen.body);

        console.log("2. Listing Bills...");
        const billList = await req('GET', '/api/billing?month=2026-02');
        console.log("   -> Bills Found:", billList.body.length);

        if (billList.body.length > 0) {
            const bill = billList.body[0];
            console.log("   -> Target Bill:", bill.billId, "Cust:", bill.customerId, "Amount:", bill.amount, "Balance:", bill.balance);

            console.log("3. Recording Payment (Partial)...");
            const pay = await req('POST', '/api/billing/payment', {
                customerId: bill.customerId,
                amount: 10,
                method: 'CASH',
                date: '2026-02-15'
            });
            console.log("   -> Payment Result:", pay.body);

            console.log("4. Verifying Balance...");
            const verify = await req('GET', '/api/billing?month=2026-02');
            const updatedBill = verify.body.find(b => b.billId === bill.billId);
            const expected = bill.amount - 10;
            console.log("   -> New Balance:", updatedBill.balance, updatedBill.balance === expected ? "(CORRECT)" : "(WRONG)");

            if (updatedBill.balance === expected) console.log("✅ BILLING MODULE VERIFIED");
            else console.log("❌ BILLING VERIFICATION FAILED");

        } else {
            console.log("❌ No bills generated.");
        }

    } catch (e) {
        console.error(e);
    }
}

testBilling();
