#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const { performance } = require('perf_hooks');

const stamp = Date.now();
const rootDir = path.resolve(__dirname, '..');
const workDir = path.join(rootDir, 'data', 'tmp', 'test-runs', `tmp_data_loading_benchmark_${stamp}`);
fs.mkdirSync(workDir, { recursive: true });

process.env.EARLYBIRD_DB_PATH = path.join(workDir, 'data-loading-benchmark.db');
process.env.ALLOW_INSECURE_DEV_JWT = '1';
process.env.ENABLE_TRIGGER_AUTOSTART = '0';
process.env.RUN_STARTUP_MORNING_AUTOMATION = '0';
process.env.ENABLE_API_RESPONSE_CACHE = '0';
process.env.DISABLE_API_RATE_LIMIT = '1';

const { db, initDb } = require('../backend/database');
const ScopedDb = require('../backend/scoped-db');
const { app } = require('../backend/serve-local-v7');

initDb();

let activePort = 5016;

function toBase64Url(input) {
    return Buffer.from(JSON.stringify(input))
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');
}

function makeJwt(payload) {
    const header = { alg: 'HS256', typ: 'JWT' };
    return `${toBase64Url(header)}.${toBase64Url(payload)}.sig`;
}

function percentile(sorted, p) {
    if (!sorted.length) return 0;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[idx];
}

function summarizeSamples(samples) {
    const nums = samples.map((v) => Number(v)).filter((v) => Number.isFinite(v) && v >= 0);
    const sorted = nums.slice().sort((a, b) => a - b);
    const total = sorted.reduce((acc, v) => acc + v, 0);
    const avg = sorted.length ? total / sorted.length : 0;
    return {
        runs: sorted.length,
        avgMs: Number(avg.toFixed(2)),
        minMs: Number((sorted[0] || 0).toFixed(2)),
        p50Ms: Number(percentile(sorted, 50).toFixed(2)),
        p95Ms: Number(percentile(sorted, 95).toFixed(2)),
        maxMs: Number((sorted[sorted.length - 1] || 0).toFixed(2)),
        samplesMs: sorted.map((v) => Number(v.toFixed(2)))
    };
}

function monthOffset(baseMonth, offset) {
    const [y, m] = String(baseMonth || '').split('-').map((x) => Number(x));
    const d = new Date(y || 2000, (m || 1) - 1 + Number(offset || 0), 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function request(endpoint, { method = 'GET', body = null, token = null } = {}) {
    return new Promise((resolve, reject) => {
        const payload = body ? JSON.stringify(body) : null;
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;
        if (payload) headers['Content-Length'] = Buffer.byteLength(payload);

        const req = http.request(
            {
                hostname: '127.0.0.1',
                port: activePort,
                path: `/api${endpoint}`,
                method,
                headers
            },
            (res) => {
                let raw = '';
                res.on('data', (chunk) => { raw += chunk; });
                res.on('end', () => {
                    let data = raw;
                    try {
                        data = raw ? JSON.parse(raw) : {};
                    } catch (_e) {
                        // Keep raw payload for diagnostics.
                    }
                    resolve({ status: res.statusCode, data, raw, headers: res.headers || {} });
                });
            }
        );
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
    });
}

async function startServerInProcess() {
    return new Promise((resolve, reject) => {
        const server = app.listen(0, () => {
            const address = server.address();
            activePort = Number(address && address.port ? address.port : 5016);
            resolve(server);
        });
        server.once('error', reject);
    });
}

async function stopServer(server) {
    if (!server) return;
    await new Promise((resolve) => server.close(() => resolve()));
}

function seedDataset({ month, today, customers }) {
    const areaCode = `BM_AREA_${stamp}`;
    const productCode = `BM_PROD_${stamp}`;

    const insertArea = db.prepare('INSERT INTO areas (area_id, name, shifts) VALUES (?, ?, ?)');
    const insertProduct = db.prepare('INSERT INTO products (product_id, name, unit, price, status, category) VALUES (?, ?, ?, ?, ?, ?)');
    const insertCustomer = db.prepare(`
        INSERT INTO customers (
            customer_id, name, mobile, address, area_id, status, prev_balance, balance, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `);
    const insertSubscription = db.prepare(`
        INSERT INTO subscriptions (
            sub_id, customer_id, product_id, default_qty, schedule_type, shift, status, start_date, price, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, CURRENT_TIMESTAMP)
    `);
    const insertBill = db.prepare(`
        INSERT INTO bills (
            customer_id, month, total_qty, amount, paid_amount, balance, status, generated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `);
    const insertDelivery = db.prepare(`
        INSERT INTO deliveries (
            sub_id, customer_id, product_id, shift, date, qty, status, notes, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `);

    const tx = db.transaction(() => {
        const areaInfo = insertArea.run(areaCode, 'Benchmark Area', 'MORNING');
        const areaPk = Number(areaInfo.lastInsertRowid);
        const productInfo = insertProduct.run(productCode, 'Benchmark Milk', 'L', 62, 'ACTIVE', 'Milk');
        const productPk = Number(productInfo.lastInsertRowid);
        const prevMonth = monthOffset(month, -1);

        const seededRows = [];
        for (let i = 1; i <= customers; i += 1) {
            const customerCode = `BM_CUST_${stamp}_${String(i).padStart(4, '0')}`;
            const subCode = `BM_SUB_${stamp}_${String(i).padStart(4, '0')}`;
            const defaultQty = 0.5 + (i % 3) * 0.5;
            const amountCurrent = 900 + (i % 11) * 55;
            const paidCurrent = i % 4 === 0 ? amountCurrent : amountCurrent * 0.58;
            const balanceCurrent = amountCurrent - paidCurrent;
            const amountPrev = 700 + (i % 7) * 40;
            const paidPrev = i % 5 === 0 ? amountPrev : amountPrev * 0.4;
            const balancePrev = amountPrev - paidPrev;
            const deliveryQty = i % 6 === 0 ? 0 : defaultQty;
            const deliveryStatus = deliveryQty > 0 ? 'DONE' : 'SKIPPED';

            const customerInfo = insertCustomer.run(
                customerCode,
                `Benchmark Customer ${i}`,
                `9${String(900000000 + i).slice(-9)}`,
                `Benchmark Lane ${i}`,
                areaPk,
                'ACTIVE',
                balancePrev,
                balanceCurrent
            );
            const customerPk = Number(customerInfo.lastInsertRowid);

            const subInfo = insertSubscription.run(
                subCode,
                customerPk,
                productPk,
                defaultQty,
                'DAILY',
                'MORNING',
                today,
                62
            );
            const subPk = Number(subInfo.lastInsertRowid);

            insertBill.run(customerPk, month, 30 * defaultQty, amountCurrent, paidCurrent, balanceCurrent, balanceCurrent > 0 ? 'UNPAID' : 'PAID');
            insertBill.run(customerPk, prevMonth, 30 * defaultQty, amountPrev, paidPrev, balancePrev, balancePrev > 0 ? 'UNPAID' : 'PAID');
            insertDelivery.run(subPk, customerPk, productPk, 'MORNING', today, deliveryQty, deliveryStatus, 'seed');

            seededRows.push({
                customerPk,
                customerId: customerCode,
                subPk,
                subId: subCode,
                productId: productCode,
                qty: defaultQty
            });
        }

        return { areaCode, productCode, rows: seededRows };
    });

    return tx();
}

function legacySummarySequential(month, today) {
    const totalCustomers = db.prepare('SELECT COUNT(*) as count FROM customers').get().count;

    const activeCustomers = db.prepare(`
        SELECT COUNT(DISTINCT customer_id) as count
        FROM subscriptions
        WHERE status = 'ACTIVE' AND customer_id IN (SELECT id FROM customers)
    `).get().count;

    const billStats = db.prepare(`
        SELECT
            SUM(amount) as monthBill,
            SUM(paid_amount) as monthPaid,
            SUM(balance) as outstanding
        FROM bills
        WHERE month = ? AND customer_id IN (SELECT id FROM customers)
    `).get(month);

    const totalOutstanding = db.prepare(`
        SELECT SUM(balance) as outstanding
        FROM bills
        WHERE customer_id IN (SELECT id FROM customers)
    `).get().outstanding || 0;

    const deliveryStats = db.prepare(`
        SELECT COUNT(*) as total, SUM(CASE WHEN status = 'DONE' THEN 1 ELSE 0 END) as done
        FROM deliveries
        WHERE date = ? AND sub_id IN (
            SELECT id FROM subscriptions WHERE customer_id IN (SELECT id FROM customers)
        )
    `).get(today);

    const overdueCount = db.prepare(`
        SELECT COUNT(DISTINCT customer_id) as count
        FROM bills
        WHERE balance > 0
          AND customer_id IN (SELECT id FROM customers)
    `).get().count;

    return {
        totalCustomers: totalCustomers || 0,
        activeCustomers: activeCustomers || 0,
        monthBill: billStats ? billStats.monthBill || 0 : 0,
        monthPaid: billStats ? billStats.monthPaid || 0 : 0,
        outstanding: totalOutstanding || 0,
        overdueCount: overdueCount || 0,
        todayDeliveries: deliveryStats ? deliveryStats.total || 0 : 0,
        todayDone: deliveryStats ? deliveryStats.done || 0 : 0
    };
}

function measureSync(fn, iterations, warmup = 5) {
    for (let i = 0; i < warmup; i += 1) fn();
    const samples = [];
    for (let i = 0; i < iterations; i += 1) {
        const t0 = performance.now();
        fn();
        samples.push(performance.now() - t0);
    }
    return summarizeSamples(samples);
}

async function measureAsync(fn, runs, warmup = 1) {
    for (let i = 0; i < warmup; i += 1) await fn();
    const samples = [];
    for (let i = 0; i < runs; i += 1) {
        const t0 = performance.now();
        await fn();
        samples.push(performance.now() - t0);
    }
    return summarizeSamples(samples);
}

async function run() {
    const month = new Date().toISOString().slice(0, 7);
    const today = new Date().toISOString().slice(0, 10);
    const datasetCustomers = 500;
    const backfillRows = 80;

    const seeded = seedDataset({ month, today, customers: datasetCustomers });
    const scopedDb = new ScopedDb({ email: `bench_admin_${stamp}@example.com`, role: 'ADMIN' });

    const summaryLegacy = measureSync(() => legacySummarySequential(month, today), 150, 8);
    const summaryOptimized = measureSync(() => scopedDb.getGridSummary(month), 150, 8);
    const summaryImprovementPct = summaryLegacy.avgMs > 0
        ? Number((((summaryLegacy.avgMs - summaryOptimized.avgMs) / summaryLegacy.avgMs) * 100).toFixed(2))
        : 0;

    const token = makeJwt({
        email: `bench_admin_${stamp}@example.com`,
        role: 'ADMIN',
        sub: `BENCH_ADMIN_${stamp}`
    });

    let server;
    try {
        server = await startServerInProcess();

        const apiSummary = await measureAsync(async () => {
            const res = await request(`/mastersheet/summary?month=${encodeURIComponent(month)}&noCache=1`, { token });
            if (res.status !== 200) throw new Error(`summary failed: ${res.status} ${JSON.stringify(res.data)}`);
        }, 40, 3);

        const payload = seeded.rows.slice(0, backfillRows).map((row, idx) => ({
            customerId: row.customerId,
            subscriptionId: row.subId,
            productId: row.productId,
            qty: row.qty + (idx % 2 ? 0.25 : 0.5)
        }));

        const clearBenchDateDeliveries = () => {
            db.prepare(`
                DELETE FROM deliveries
                WHERE date = ?
                  AND sub_id IN (SELECT id FROM subscriptions WHERE sub_id LIKE ?)
            `).run(today, `BM_SUB_${stamp}_%`);
        };

        const findSubBySubIdStmt = db.prepare(`
            SELECT s.id, s.sub_id as subId, p.product_id as productId
            FROM subscriptions s
            JOIN products p ON s.product_id = p.id
            WHERE s.customer_id = (SELECT id FROM customers WHERE customer_id = ?)
              AND s.status IN ('ACTIVE','PAUSED')
              AND s.sub_id = ?
            ORDER BY s.id ASC
            LIMIT 1
        `);
        const findSubByProductStmt = db.prepare(`
            SELECT s.id, s.sub_id as subId, p.product_id as productId
            FROM subscriptions s
            JOIN products p ON s.product_id = p.id
            WHERE s.customer_id = (SELECT id FROM customers WHERE customer_id = ?)
              AND s.status IN ('ACTIVE','PAUSED')
              AND p.product_id = ?
            ORDER BY s.id ASC
            LIMIT 1
        `);
        const findAnySubStmt = db.prepare(`
            SELECT s.id, s.sub_id as subId, p.product_id as productId
            FROM subscriptions s
            JOIN products p ON s.product_id = p.id
            WHERE s.customer_id = (SELECT id FROM customers WHERE customer_id = ?)
              AND s.status IN ('ACTIVE','PAUSED')
            ORDER BY s.id ASC
            LIMIT 1
        `);
        const findExistingDeliveryStmt = db.prepare('SELECT id FROM deliveries WHERE sub_id = ? AND date = ?');
        const updateDeliveryStmt = db.prepare('UPDATE deliveries SET qty = ?, status = ? WHERE id = ?');
        const insertDeliveryStmt = db.prepare(`
            INSERT INTO deliveries (sub_id, customer_id, product_id, shift, date, qty, status)
            VALUES (
                ?,
                (SELECT customer_id FROM subscriptions WHERE id = ?),
                (SELECT product_id FROM subscriptions WHERE id = ?),
                (SELECT shift FROM subscriptions WHERE id = ?),
                ?, ?, ?
            )
        `);

        const legacySequentialBackfill = (date, rows) => {
            rows.forEach((row) => {
                let sub = null;
                if (row.subscriptionId) {
                    sub = findSubBySubIdStmt.get(String(row.customerId), String(row.subscriptionId));
                } else if (row.productId) {
                    sub = findSubByProductStmt.get(String(row.customerId), String(row.productId));
                } else {
                    sub = findAnySubStmt.get(String(row.customerId));
                }
                if (!sub) throw new Error(`subscription not found for customer ${row.customerId}`);
                const qty = Number(row.qty || 0);
                const status = qty > 0 ? 'DONE' : 'SKIPPED';
                const existing = findExistingDeliveryStmt.get(sub.id, date);
                if (existing) {
                    updateDeliveryStmt.run(qty, status, existing.id);
                } else {
                    insertDeliveryStmt.run(sub.id, sub.id, sub.id, sub.id, date, qty, status);
                }
            });
        };

        const sequentialBackfill = measureSync(() => {
            clearBenchDateDeliveries();
            legacySequentialBackfill(today, payload);
        }, 5, 1);

        const bulkBackfill = measureSync(() => {
            clearBenchDateDeliveries();
            const out = scopedDb.backfillDeliveryLogs(today, payload, { atomic: false, maxRows: 5000 });
            if (!out || Number(out.failed || 0) > 0) throw new Error('bulk backfill reported failures');
        }, 5, 1);

        const backfillDbImprovementPct = sequentialBackfill.avgMs > 0
            ? Number((((sequentialBackfill.avgMs - bulkBackfill.avgMs) / sequentialBackfill.avgMs) * 100).toFixed(2))
            : 0;

        const sequentialBackfillApi = await measureAsync(async () => {
            clearBenchDateDeliveries();
            for (const row of payload) {
                const res = await request('/mastersheet/cell', {
                    method: 'PUT',
                    token,
                    body: {
                        customerId: row.customerId,
                        date: today,
                        qty: row.qty,
                        productId: row.productId,
                        subscriptionId: row.subscriptionId
                    }
                });
                if (res.status !== 200) throw new Error(`cell update failed: ${res.status} ${JSON.stringify(res.data)}`);
            }
        }, 2, 0);

        const bulkBackfillApi = await measureAsync(async () => {
            clearBenchDateDeliveries();
            const res = await request('/mastersheet/backfill', {
                method: 'POST',
                token,
                body: {
                    date: today,
                    rows: payload,
                    atomic: false,
                    maxRows: 5000
                }
            });
            if (res.status !== 200 || !res.data || res.data.success !== true) {
                throw new Error(`bulk backfill failed: ${res.status} ${JSON.stringify(res.data)}`);
            }
        }, 2, 0);

        const backfillApiImprovementPct = sequentialBackfillApi.avgMs > 0
            ? Number((((sequentialBackfillApi.avgMs - bulkBackfillApi.avgMs) / sequentialBackfillApi.avgMs) * 100).toFixed(2))
            : 0;

        const result = {
            generatedAt: new Date().toISOString(),
            environment: {
                dbPath: process.env.EARLYBIRD_DB_PATH,
                apiCacheEnabled: process.env.ENABLE_API_RESPONSE_CACHE,
                workDir
            },
            dataset: {
                customers: datasetCustomers,
                subscriptions: datasetCustomers,
                bills: datasetCustomers * 2,
                seededDeliveries: datasetCustomers,
                benchmarkBackfillRows: backfillRows
            },
            summary: {
                legacySequentialDb: summaryLegacy,
                optimizedCteDb: summaryOptimized,
                apiSummaryNoCache: apiSummary,
                estimatedDbImprovementPct: summaryImprovementPct
            },
            backfill: {
                db: {
                    legacySequential: sequentialBackfill,
                    bulkBackfill: bulkBackfill,
                    improvementPct: backfillDbImprovementPct
                },
                api: {
                    legacySequentialCell: sequentialBackfillApi,
                    bulkBackfill: bulkBackfillApi,
                    improvementPct: backfillApiImprovementPct
                }
            }
        };

        const outDir = path.join(rootDir, 'artifacts');
        fs.mkdirSync(outDir, { recursive: true });
        const outFile = path.join(outDir, `data-loading-benchmark-${stamp}.json`);
        const latestFile = path.join(outDir, 'data-loading-benchmark.latest.json');
        fs.writeFileSync(outFile, JSON.stringify(result, null, 2));
        fs.writeFileSync(latestFile, JSON.stringify(result, null, 2));

        console.log('PASS benchmark-data-loading');
        console.log(`- Summary DB avg (legacy): ${summaryLegacy.avgMs} ms`);
        console.log(`- Summary DB avg (optimized): ${summaryOptimized.avgMs} ms`);
        console.log(`- Summary DB estimated improvement: ${summaryImprovementPct}%`);
        console.log(`- Backfill DB avg (legacy sequential): ${sequentialBackfill.avgMs} ms`);
        console.log(`- Backfill DB avg (bulk): ${bulkBackfill.avgMs} ms`);
        console.log(`- Backfill DB improvement: ${backfillDbImprovementPct}%`);
        console.log(`- Backfill API avg (legacy sequential cell): ${sequentialBackfillApi.avgMs} ms`);
        console.log(`- Backfill API avg (bulk): ${bulkBackfillApi.avgMs} ms`);
        console.log(`- Backfill API improvement: ${backfillApiImprovementPct}%`);
        console.log(`- Report: ${path.relative(rootDir, outFile)}`);
    } finally {
        await stopServer(server);
    }
}

run().catch((err) => {
    console.error('FAIL benchmark-data-loading');
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
});
