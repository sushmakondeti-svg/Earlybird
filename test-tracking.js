const http = require('http');

function req(method, path, body) {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: '127.0.0.1',
            port: 5013,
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

async function testTracking() {
    try {
        console.log("1. Logging Location...");
        const log = await req('POST', '/api/tracking', {
            driverId: 'D1',
            lat: 28.6139,
            lng: 77.2090
        });

        console.log("2. Fetching History...");
        const history = await req('GET', '/api/tracking?driverId=D1');
        const latest = history.body[0];

        console.log("   -> Latest Log:", latest);

        if (latest && latest.lat === 28.6139) {
            console.log("✅ TRACKING VERIFIED");
        } else {
            console.log("❌ TRACKING FAILED");
        }

    } catch (e) {
        console.error(e);
    }
}

testTracking();
