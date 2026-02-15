const http = require('http');

function req(method, path, body) {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: 'localhost',
            port: 5009,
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

async function test() {
    try {
        console.log("1. Generating Deliveries...");
        const gen = await req('POST', '/api/deliveries/generate', { date: '2026-02-15' });
        console.log("Gen Result:", gen.body);

        console.log("2. Listing Deliveries...");
        const list = await req('GET', '/api/deliveries?date=2026-02-15');
        console.log("List Count:", list.body.length);

        if (list.body.length > 0) {
            const id = list.body[0].id;
            console.log("3. Marking Done:", id);
            const done = await req('PUT', '/api/deliveries/' + id + '/done', { qty: 99 });
            console.log("Done Result:", done.body);

            console.log("4. Verifying...");
            const verify = await req('GET', '/api/deliveries?date=2026-02-15');
            const item = verify.body.find(d => d.id === id);
            console.log("Final Status:", item.status, "Qty:", item.qty);
        }

        console.log("5. Testing Grid Cell Update...");
        await req('PUT', '/api/mastersheet/cell', { customerId: 'C101', date: '2026-02-16', qty: 1.5 });
        const gridCheck = await req('GET', '/api/deliveries?date=2026-02-16');
        const gridItem = gridCheck.body.find(d => d.customerId === 'C101');
        if (gridItem) {
            console.log("Grid Item Found. Status:", gridItem.status, "Qty:", gridItem.qty);
        } else {
            console.log("Grid Item MISSING!");
        }

    } catch (e) {
        console.error(e);
    }
}

test();
