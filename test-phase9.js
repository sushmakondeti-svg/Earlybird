const http = require('http');

// Helper to JWT Encode
function makeJwt(payload) {
    const header = { alg: 'HS256', typ: 'JWT' };
    const h = Buffer.from(JSON.stringify(header)).toString('base64').replace(/=/g, '');
    const p = Buffer.from(JSON.stringify(payload)).toString('base64').replace(/=/g, '');
    return `${h}.${p}.dummy_signature`;
}

const token = makeJwt({ email: 'admin@earlybird.com', sub: 'local_admin' });

function req(path, method = 'GET', body = null, authToken = null) {
    return new Promise((resolve, reject) => {
        const d = body ? JSON.stringify(body) : null;
        const opts = {
            hostname: 'localhost',
            port: 5016,
            path: '/api' + path,
            method: method,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': authToken ? 'Bearer ' + authToken : undefined
            }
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
        console.log("1. Testing Customer Search...");
        // Assumes data exists. If empty, these might return 0 but no error.
        const c1 = await req('/customers?search=John', 'GET', null, token);
        console.log(`Search 'John': Found ${c1.data.items ? c1.data.items.length : 0} items. Status: ${c1.status}`);

        console.log("\n2. Testing Delivery Search...");
        const d1 = await req('/deliveries?search=John', 'GET', null, token);
        console.log(`Search 'John' in Del: Found ${Array.isArray(d1.data) ? d1.data.length : 0} items. Status: ${d1.status}`);

        console.log("\n3. Testing Billing Search...");
        const b1 = await req('/billing?search=John', 'GET', null, token); // Should search by customer name via map lookup
        console.log(`Search 'John' in Bills: Found ${Array.isArray(b1.data) ? b1.data.length : 0} items. Status: ${b1.status}`);

        console.log("\n4. Testing Request Search...");
        const r1 = await req('/requests/pending?search=REQ', 'GET', null, token);
        console.log(`Search 'REQ' in Pending: Found ${Array.isArray(r1.data) ? r1.data.length : 0} items. Status: ${r1.status}`);

    } catch (e) { console.error('Test Failed:', e); }
})();
