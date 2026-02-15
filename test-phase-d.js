const http = require('http');

function req(path) {
    return new Promise((resolve, reject) => {
        const token = "x.eyJlbWFpbCI6ImFkbWluQGVhcmx5YmlyZC5jb20iLCJyb2xlIjoiQURNSU4ifQ==.x";
        const options = {
            hostname: 'localhost',
            port: 5016,
            path: path,
            method: 'GET',
            headers: { 'Authorization': `Bearer ${token}` }
        };
        const req = http.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
        });
        req.on('error', reject);
        req.end();
    });
}

async function test() {
    try {
        console.log('--- Testing Phase D ---');

        // 1. Requests Pagination
        console.log('\nTesting /api/requests/pending pagination...');
        const reqs = await req('/api/requests/pending?page=1&limit=5');
        console.log('Status:', reqs.status);
        console.log('Structure keys:', Object.keys(reqs.body));
        console.log('Total:', reqs.body.total, 'Page:', reqs.body.page);
        console.log('Items:', (reqs.body.requests || []).length);

        // 2. Deliveries Pagination
        console.log('\nTesting /api/deliveries pagination...');
        const dels = await req('/api/deliveries?page=1&limit=5');
        console.log('Status:', dels.status);
        console.log('Structure keys:', Object.keys(dels.body));
        console.log('Total:', dels.body.total);
        console.log('Items:', (dels.body.deliveries || []).length);

        // 3. Mastersheet Grid Optimization
        console.log('\nTesting /api/mastersheet/grid optimization...');
        const grid = await req('/api/mastersheet/grid?month=2026-02');
        console.log('Status:', grid.status);
        if (grid.status !== 200) console.log('Error:', grid.body);
        console.log('Customers count:', (grid.body.customers || []).length);
        if (grid.body.customers && grid.body.customers.length > 0) {
            console.log('First Customer Days:', grid.body.customers[0].days.length);
        }

    } catch (err) {
        console.error('Test Failed:', err);
    }
}

test();
