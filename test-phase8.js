console.log("TEST 5233");
const http = require('http');

// Helper to JWT Encode
function makeJwt(payload) {
    const header = { alg: 'HS256', typ: 'JWT' };
    const h = Buffer.from(JSON.stringify(header)).toString('base64').replace(/=/g, '');
    const p = Buffer.from(JSON.stringify(payload)).toString('base64').replace(/=/g, '');
    return `${h}.${p}.dummy_signature`;
}

const adminToken = makeJwt({ email: 'admin@earlybird.com', sub: 'local_admin' });
const userToken = makeJwt({ email: 'user@test.com', sub: 'local_user' });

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
        console.log("1. Testing User Management RBAC...");

        // Admin: List Users (Should Succeed)
        const u1 = await req('/users', 'GET', null, adminToken);
        console.log(`[Admin] List Users: ${u1.status === 200 ? 'PASS' : 'FAIL'} (${u1.status})`);

        // User: List Users (Should Fail - wait, GET is open? No, I only secured POST/PUT)
        // Let's test POST (Create User)
        const u2 = await req('/users', 'POST', { email: 'new@test.com' }, userToken);
        console.log(`[User] Create User: ${u2.status === 403 ? 'PASS' : 'FAIL'} (${u2.status})`);

        // Admin: Create User (Should Succeed)
        const u3 = await req('/users', 'POST', { email: 'new2@test.com' }, adminToken);
        console.log(`[Admin] Create User: ${u3.status === 200 ? 'PASS' : 'FAIL'} (${u3.status})`);

        console.log("\n2. Testing Request Module RBAC...");

        // User: Create Request
        const r1 = await req('/marketing/request', 'POST', { type: 'TEST', details: 'Test Req', customerId: 'C100' }, userToken);
        require('fs').writeFileSync('debug_log.txt', `Status: ${r1.status}\nData: ${JSON.stringify(r1.data)}\n`);
        const reqId = r1.data.requestId;
        console.log(`[User] Create Request: ${r1.status === 200 ? 'PASS' : 'FAIL'} (${reqId})`);

        // User: Approve Request (Should Fail)
        // Note: ID for approval is internal ID usually, but let's see. logic uses x.id or x.requestId
        const r2 = await req(`/requests/${reqId}/approve`, 'PUT', {}, userToken);
        console.log(`[User] Approve Request: ${r2.status === 403 ? 'PASS' : 'FAIL'} (${r2.status})`);

        // Admin: Approve Request (Should Succeed)
        const r3 = await req(`/requests/${reqId}/approve`, 'PUT', {}, adminToken);
        console.log(`[Admin] Approve Request: ${r3.status === 200 ? 'PASS' : 'FAIL'} (${r3.status})`);

    } catch (e) { console.error('Test Failed:', e); }
})();
