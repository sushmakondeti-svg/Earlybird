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

async function testWhatsApp() {
    try {
        console.log("1. Fetching Templates...");
        const tmpl = await req('GET', '/api/whatsapp/templates');
        console.log("   -> Templates Found:", tmpl.body.length);

        console.log("2. Sending Mock Message...");
        const send = await req('POST', '/api/whatsapp/send', {
            phone: '9998887771',
            template: 'bill_generated',
            params: ['February', '6140', '2026-03-05']
        });

        if (send.body.success) {
            console.log("✅ WHATSAPP SENT: ID", send.body.messageId);
        } else {
            console.log("❌ WHATSAPP FAILED");
        }

    } catch (e) {
        console.error(e);
    }
}

testWhatsApp();
