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

async function testDebug() {
    try {
        console.log("Generating Bills...");
        const gen = await req('POST', '/api/billing/generate', { month: '2026-02' });
        console.log("RESPONSE BODY:", JSON.stringify(gen.body, null, 2));
    } catch (e) {
        console.error(e);
    }
}

testDebug();
