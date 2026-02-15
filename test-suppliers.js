const http = require('http');

function req(method, path, body) {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: '127.0.0.1',
            port: 5012,
            path: path,
            method: method,
            headers: { 'Content-Type': 'application/json' }
        };
        const req = http.request(options, (res) => {
            let data = '';
            res.on('data', (chunk) => data += chunk);
            res.on('end', () => {
                console.log(`[${method} ${path}] Status: ${res.statusCode} Body: ${data}`);
                try {
                    resolve({ status: res.statusCode, body: JSON.parse(data || '{}') });
                } catch (e) {
                    resolve({ status: res.statusCode, body: {} });
                }
            });
        });
        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
}

async function testSuppliers() {
    try {
        console.log("1. Adding Supplier...");
        const sup = await req('POST', '/api/suppliers', {
            name: 'Happy Cows Farm',
            mobile: '9876543210',
            address: 'Farm Road 1'
        });

        const supId = sup.body.supplierId;
        if (!supId) {
            console.log("❌ No Supplier ID returned");
            return;
        }

        console.log("2. Recording Supply (Stock In)...");
        const log = await req('POST', '/api/suppliers/supply', {
            supplierId: supId,
            date: '2026-02-15',
            productId: 'P1',
            qty: 100,
            cost: 5000
        });

        console.log("3. Verifying Stock Summary...");
        const stock = await req('GET', '/api/suppliers/stock?date=2026-02-15');
        console.log("   -> Stock In:", stock.body.stockIn);
        console.log("   -> Stock Out:", stock.body.stockOut);

    } catch (e) {
        console.error(e);
    }
}

testSuppliers();
