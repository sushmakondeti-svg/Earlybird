#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { normalizeSourceData } = require('./scripts/phase7-normalize');

const CLEAR_TABLES = [
    'billing_snapshots',
    'calendar_overrides',
    'deliveries',
    'subscriptions',
    'payments',
    'bills',
    'requests',
    'change_requests',
    'customers',
    'user_areas',
    'users',
    'products',
    'areas'
];

function parseArgs(argv) {
    const defaultCanonical = path.resolve(__dirname, 'data', 'phase7-canonical-source.json');
    const defaultInput = fs.existsSync(defaultCanonical)
        ? defaultCanonical
        : path.resolve(__dirname, 'data', 'local-db.json');

    const args = {
        input: defaultInput,
        db: path.resolve(__dirname, 'data', 'phase7-migration.db'),
        report: path.resolve(__dirname, 'data', 'reports', 'phase7-reconciliation-report.json'),
        clear: true
    };

    for (let i = 0; i < argv.length; i += 1) {
        const arg = String(argv[i] || '');
        const next = String(argv[i + 1] || '');
        if (arg === '--input' && next) {
            args.input = path.resolve(next);
            i += 1;
        } else if (arg === '--db' && next) {
            args.db = path.resolve(next);
            i += 1;
        } else if (arg === '--report' && next) {
            args.report = path.resolve(next);
            i += 1;
        } else if (arg === '--clear' && next) {
            args.clear = next !== '0';
            i += 1;
        }
    }

    return args;
}

function ensureDirForFile(filePath) {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function loadJson(filePath) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function normalizePayload(inputPath) {
    const raw = loadJson(inputPath);
    const sourceType = raw?.metadata?.phase7Canonical ? 'phase7-canonical-json' : 'json';
    const { canonical, report } = normalizeSourceData(raw, {
        sourceType,
        sourceLabel: inputPath
    });
    return { canonical, mappingReport: report };
}

function loadDbContext(dbPath) {
    process.env.EARLYBIRD_DB_PATH = dbPath;
    process.env.EARLYBIRD_DB_VERBOSE = process.env.EARLYBIRD_DB_VERBOSE || '0';

    const dbModulePath = require.resolve('./backend/database');
    delete require.cache[dbModulePath];
    const { db, initDb } = require('./backend/database');
    initDb();
    db.pragma('foreign_keys = ON');
    return db;
}

function toJson(value) {
    try {
        return JSON.stringify(value || {});
    } catch (_e) {
        return '{}';
    }
}

function mapBy(rows, idKey, valueKey = 'id') {
    const out = new Map();
    rows.forEach((row) => {
        out.set(String(row[idKey]), row[valueKey]);
    });
    return out;
}

function queryCount(db, sql, params = []) {
    return Number(db.prepare(sql).get(...params)?.c || 0);
}

function getSqlCounts(db) {
    return {
        areas: queryCount(db, 'SELECT COUNT(*) as c FROM areas'),
        products: queryCount(db, 'SELECT COUNT(*) as c FROM products'),
        users: queryCount(db, 'SELECT COUNT(*) as c FROM users'),
        userAreas: queryCount(db, 'SELECT COUNT(*) as c FROM user_areas'),
        customers: queryCount(db, 'SELECT COUNT(*) as c FROM customers'),
        subscriptions: queryCount(db, 'SELECT COUNT(*) as c FROM subscriptions'),
        deliveries: queryCount(db, 'SELECT COUNT(*) as c FROM deliveries'),
        calendarOverrides: queryCount(db, 'SELECT COUNT(*) as c FROM calendar_overrides'),
        requests: queryCount(db, 'SELECT COUNT(*) as c FROM requests'),
        payments: queryCount(db, 'SELECT COUNT(*) as c FROM payments'),
        bills: queryCount(db, 'SELECT COUNT(*) as c FROM bills'),
        billingSnapshots: queryCount(db, 'SELECT COUNT(*) as c FROM billing_snapshots')
    };
}

function queryDuplicateCount(db, table, columnSql) {
    return queryCount(
        db,
        `
            SELECT COUNT(*) as c
            FROM (
                SELECT ${columnSql} as key_col, COUNT(*) as n
                FROM ${table}
                GROUP BY ${columnSql}
                HAVING COUNT(*) > 1
            ) x
        `
    );
}

function buildMonthlyAggregate(rows) {
    const byMonth = new Map();
    rows.forEach((row) => {
        const month = String(row.month || '');
        if (!month) return;
        if (!byMonth.has(month)) {
            byMonth.set(month, {
                month,
                rowCount: 0,
                customerIds: new Set(),
                amount: 0,
                paidAmount: 0,
                balance: 0
            });
        }
        const bucket = byMonth.get(month);
        bucket.rowCount += 1;
        if (row.customerId) bucket.customerIds.add(String(row.customerId));
        bucket.amount += Number(row.amount || 0);
        bucket.paidAmount += Number(row.paidAmount || 0);
        bucket.balance += Number(row.balance || 0);
    });

    return Array.from(byMonth.values())
        .map((row) => ({
            month: row.month,
            rowCount: row.rowCount,
            customerCount: row.customerIds.size,
            amount: Number(row.amount.toFixed(2)),
            paidAmount: Number(row.paidAmount.toFixed(2)),
            balance: Number(row.balance.toFixed(2))
        }))
        .sort((a, b) => a.month.localeCompare(b.month));
}

function buildSqlMonthlyAggregate(db) {
    return db.prepare(`
        SELECT
            month,
            COUNT(*) as rowCount,
            COUNT(DISTINCT customer_id) as customerCount,
            ROUND(COALESCE(SUM(amount), 0), 2) as amount,
            ROUND(COALESCE(SUM(paid_amount), 0), 2) as paidAmount,
            ROUND(COALESCE(SUM(balance), 0), 2) as balance
        FROM bills
        GROUP BY month
        ORDER BY month ASC
    `).all().map((row) => ({
        month: String(row.month),
        rowCount: Number(row.rowCount || 0),
        customerCount: Number(row.customerCount || 0),
        amount: Number(row.amount || 0),
        paidAmount: Number(row.paidAmount || 0),
        balance: Number(row.balance || 0)
    }));
}

function buildMonthlyMismatch(sourceMonthly, sqlMonthly) {
    const sourceMap = new Map(sourceMonthly.map((row) => [row.month, row]));
    const sqlMap = new Map(sqlMonthly.map((row) => [row.month, row]));
    const months = Array.from(new Set([...sourceMap.keys(), ...sqlMap.keys()])).sort((a, b) => a.localeCompare(b));

    const mismatches = [];
    months.forEach((month) => {
        const src = sourceMap.get(month) || { rowCount: 0, customerCount: 0, amount: 0, paidAmount: 0, balance: 0 };
        const sql = sqlMap.get(month) || { rowCount: 0, customerCount: 0, amount: 0, paidAmount: 0, balance: 0 };
        const same = (
            src.rowCount === sql.rowCount &&
            src.customerCount === sql.customerCount &&
            Math.abs(src.amount - sql.amount) < 0.01 &&
            Math.abs(src.paidAmount - sql.paidAmount) < 0.01 &&
            Math.abs(src.balance - sql.balance) < 0.01
        );
        if (!same) {
            mismatches.push({ month, source: src, sql });
        }
    });
    return mismatches;
}

function runMigration(options = {}) {
    const args = {
        input: options.input ? path.resolve(options.input) : path.resolve(__dirname, 'data', 'phase7-canonical-source.json'),
        db: options.db ? path.resolve(options.db) : path.resolve(__dirname, 'data', 'phase7-migration.db'),
        report: options.report ? path.resolve(options.report) : path.resolve(__dirname, 'data', 'reports', 'phase7-reconciliation-report.json'),
        clear: options.clear !== undefined ? Boolean(options.clear) : true
    };

    const { canonical, mappingReport } = normalizePayload(args.input);
    const db = loadDbContext(args.db);

    const migrated = {
        areas: 0,
        products: 0,
        users: 0,
        userAreas: 0,
        customers: 0,
        subscriptions: 0,
        deliveries: 0,
        calendarOverrides: 0,
        requests: 0,
        payments: 0,
        bills: 0,
        billingSnapshots: 0
    };

    const skipped = {
        subscriptions: 0,
        deliveries: 0,
        calendarOverrides: 0,
        payments: 0,
        bills: 0,
        billingSnapshots: 0
    };

    const skippedSamples = {
        subscriptions: [],
        deliveries: [],
        calendarOverrides: [],
        payments: [],
        bills: [],
        billingSnapshots: []
    };

    const tx = db.transaction(() => {
        if (args.clear) {
            CLEAR_TABLES.forEach((table) => {
                db.prepare(`DELETE FROM ${table}`).run();
            });
        }

        const upsertArea = db.prepare(`
            INSERT INTO areas (area_id, name, shifts)
            VALUES (?, ?, ?)
            ON CONFLICT(area_id) DO UPDATE SET
                name = excluded.name,
                shifts = excluded.shifts
        `);
        canonical.areas.forEach((row) => {
            upsertArea.run(row.areaId, row.name, row.shifts || 'BOTH');
        });
        migrated.areas = canonical.areas.length;

        const upsertProduct = db.prepare(`
            INSERT INTO products (product_id, name, unit, price, status, category)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(product_id) DO UPDATE SET
                name = excluded.name,
                unit = excluded.unit,
                price = excluded.price,
                status = excluded.status,
                category = excluded.category
        `);
        canonical.products.forEach((row) => {
            upsertProduct.run(row.productId, row.name, row.unit || 'L', Number(row.price || 0), row.status || 'ACTIVE', row.category || 'General');
        });
        migrated.products = canonical.products.length;

        const upsertUser = db.prepare(`
            INSERT INTO users (uid, email, name, role, active)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(email) DO UPDATE SET
                uid = excluded.uid,
                name = excluded.name,
                role = excluded.role,
                active = excluded.active
        `);
        canonical.users.forEach((row) => {
            upsertUser.run(row.uid || null, row.email, row.name || '', row.role || 'CUSTOMER', row.active ? 1 : 0);
        });
        migrated.users = canonical.users.length;

        const areasByExternalId = mapBy(db.prepare('SELECT id, area_id FROM areas').all(), 'area_id');
        const usersByEmail = mapBy(db.prepare('SELECT id, email FROM users').all(), 'email');
        const productsByExternalId = mapBy(db.prepare('SELECT id, product_id FROM products').all(), 'product_id');

        db.prepare('DELETE FROM user_areas').run();
        const insertUserArea = db.prepare('INSERT OR IGNORE INTO user_areas (user_id, area_id) VALUES (?, ?)');
        canonical.users.forEach((row) => {
            const userPk = usersByEmail.get(String(row.email));
            if (!userPk) return;
            (row.areas || []).forEach((areaId) => {
                const areaPk = areasByExternalId.get(String(areaId));
                if (!areaPk) return;
                insertUserArea.run(userPk, areaPk);
                migrated.userAreas += 1;
            });
        });

        const upsertCustomer = db.prepare(`
            INSERT INTO customers (
                customer_id, name, mobile, address, area_id, sub_area, delivery_user_id, marketing_by,
                payment_mode, status, email, created_at, updated_at, lat, lng
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(customer_id) DO UPDATE SET
                name = excluded.name,
                mobile = excluded.mobile,
                address = excluded.address,
                area_id = excluded.area_id,
                sub_area = excluded.sub_area,
                delivery_user_id = excluded.delivery_user_id,
                marketing_by = excluded.marketing_by,
                payment_mode = excluded.payment_mode,
                status = excluded.status,
                email = excluded.email,
                created_at = excluded.created_at,
                updated_at = excluded.updated_at,
                lat = excluded.lat,
                lng = excluded.lng
        `);
        canonical.customers.forEach((row) => {
            const areaPk = areasByExternalId.get(String(row.areaId || '')) || null;
            const deliveryUserPk = usersByEmail.get(String(row.deliveryUser || '').toLowerCase()) || null;
            upsertCustomer.run(
                row.customerId,
                row.name || '',
                row.mobile || '',
                row.address || '',
                areaPk,
                row.subAreaId || null,
                deliveryUserPk,
                row.marketingUser || null,
                row.paymentMode || 'CASH',
                row.status || 'ACTIVE',
                row.email || null,
                row.createdAt || null,
                row.updatedAt || null,
                Number.isFinite(row.lat) ? row.lat : null,
                Number.isFinite(row.lng) ? row.lng : null
            );
        });
        migrated.customers = canonical.customers.length;

        const customersByExternalId = mapBy(db.prepare('SELECT id, customer_id FROM customers').all(), 'customer_id');

        const upsertSubscription = db.prepare(`
            INSERT INTO subscriptions (
                sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json, shift, status, start_date, price
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(sub_id) DO UPDATE SET
                customer_id = excluded.customer_id,
                product_id = excluded.product_id,
                default_qty = excluded.default_qty,
                schedule_type = excluded.schedule_type,
                schedule_json = excluded.schedule_json,
                shift = excluded.shift,
                status = excluded.status,
                start_date = excluded.start_date,
                price = excluded.price
        `);
        canonical.subscriptions.forEach((row) => {
            const customerPk = customersByExternalId.get(String(row.customerId || ''));
            const productPk = productsByExternalId.get(String(row.productId || ''));
            if (!customerPk || !productPk) {
                skipped.subscriptions += 1;
                if (skippedSamples.subscriptions.length < 5) {
                    skippedSamples.subscriptions.push({
                        subId: row.subId,
                        customerId: row.customerId,
                        productId: row.productId,
                        reason: 'missing_customer_or_product'
                    });
                }
                return;
            }
            upsertSubscription.run(
                row.subId,
                customerPk,
                productPk,
                Number(row.defaultQty || 0),
                row.scheduleType || 'DAILY',
                toJson(row.scheduleJson || {}),
                row.shift || 'MORNING',
                row.status || 'ACTIVE',
                row.startDate || null,
                Number.isFinite(row.price) ? Number(row.price) : null
            );
            migrated.subscriptions += 1;
        });

        const subscriptionsTable = db.prepare(`
            SELECT
                s.id,
                s.sub_id as subId,
                c.customer_id as customerId,
                p.product_id as productId
            FROM subscriptions s
            LEFT JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
        `).all();
        const subscriptionsByExternalId = mapBy(subscriptionsTable, 'subId');
        const subscriptionByPair = new Map();
        subscriptionsTable.forEach((row) => {
            if (!row.customerId || !row.productId) return;
            const pairKey = `${row.customerId}__${row.productId}`;
            if (!subscriptionByPair.has(pairKey)) subscriptionByPair.set(pairKey, row.id);
        });

        const insertDelivery = db.prepare(`
            INSERT INTO deliveries (sub_id, date, qty, status, notes, updated_at, customer_id, product_id, shift)
            VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?, ?)
        `);
        canonical.deliveries.forEach((row) => {
            let subPk = subscriptionsByExternalId.get(String(row.subId || ''));
            if (!subPk && row.customerId && row.productId) {
                subPk = subscriptionByPair.get(`${row.customerId}__${row.productId}`);
            }
            if (!subPk) {
                skipped.deliveries += 1;
                if (skippedSamples.deliveries.length < 5) {
                    skippedSamples.deliveries.push({
                        deliveryId: row.deliveryId,
                        subId: row.subId,
                        customerId: row.customerId,
                        productId: row.productId,
                        reason: 'missing_subscription'
                    });
                }
                return;
            }

            const customerPk = customersByExternalId.get(String(row.customerId || '')) || null;
            const productPk = productsByExternalId.get(String(row.productId || '')) || null;
            insertDelivery.run(
                subPk,
                row.date || null,
                Number(row.qty || 0),
                row.status || 'PENDING',
                row.notes || '',
                customerPk,
                productPk,
                row.shift || 'MORNING'
            );
            migrated.deliveries += 1;
        });

        const insertOverride = db.prepare(`
            INSERT INTO calendar_overrides (sub_id, date, action, new_qty, reason)
            VALUES (?, ?, ?, ?, ?)
        `);
        canonical.calendarOverrides.forEach((row) => {
            const subPk = subscriptionsByExternalId.get(String(row.subId || ''));
            if (!subPk) {
                skipped.calendarOverrides += 1;
                if (skippedSamples.calendarOverrides.length < 5) {
                    skippedSamples.calendarOverrides.push({
                        overrideId: row.overrideId,
                        subId: row.subId,
                        reason: 'missing_subscription'
                    });
                }
                return;
            }
            insertOverride.run(subPk, row.date || null, row.action || 'QTY_CHANGE', row.qty, row.reason || '');
            migrated.calendarOverrides += 1;
        });

        const upsertRequest = db.prepare(`
            INSERT INTO requests (request_id, customer_id, type, details, status, created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(request_id) DO UPDATE SET
                customer_id = excluded.customer_id,
                type = excluded.type,
                details = excluded.details,
                status = excluded.status,
                created_by = excluded.created_by,
                created_at = excluded.created_at,
                updated_at = excluded.updated_at
        `);
        canonical.requests.forEach((row) => {
            const customerPk = customersByExternalId.get(String(row.customerId || '')) || null;
            upsertRequest.run(
                row.requestId,
                customerPk,
                row.type || 'GENERAL',
                row.details || '',
                row.status || 'PENDING',
                row.createdBy || null,
                row.createdAt || null,
                row.createdAt || null
            );
            migrated.requests += 1;
        });

        const insertPayment = db.prepare(`
            INSERT INTO payments (customer_id, amount, date, method, notes, source, reference)
            VALUES (?, ?, ?, ?, ?, 'MIGRATION_PHASE7', ?)
        `);
        canonical.payments.forEach((row) => {
            const customerPk = customersByExternalId.get(String(row.customerId || ''));
            if (!customerPk) {
                skipped.payments += 1;
                if (skippedSamples.payments.length < 5) {
                    skippedSamples.payments.push({
                        paymentId: row.paymentId,
                        customerId: row.customerId,
                        reason: 'missing_customer'
                    });
                }
                return;
            }
            insertPayment.run(
                customerPk,
                Number(row.amount || 0),
                row.date || null,
                row.method || 'CASH',
                row.notes || '',
                row.paymentId || null
            );
            migrated.payments += 1;
        });

        const upsertBill = db.prepare(`
            INSERT INTO bills (customer_id, month, total_qty, amount, paid_amount, balance, status, generated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(customer_id, month) DO UPDATE SET
                total_qty = excluded.total_qty,
                amount = excluded.amount,
                paid_amount = excluded.paid_amount,
                balance = excluded.balance,
                status = excluded.status,
                generated_at = excluded.generated_at
        `);
        canonical.bills.forEach((row) => {
            const customerPk = customersByExternalId.get(String(row.customerId || ''));
            if (!customerPk || !row.month) {
                skipped.bills += 1;
                if (skippedSamples.bills.length < 5) {
                    skippedSamples.bills.push({
                        billId: row.billId,
                        customerId: row.customerId,
                        month: row.month,
                        reason: !customerPk ? 'missing_customer' : 'missing_month'
                    });
                }
                return;
            }
            upsertBill.run(
                customerPk,
                row.month,
                Number(row.totalQty || 0),
                Number(row.amount || 0),
                Number(row.paidAmount || 0),
                Number(row.balance || 0),
                row.status || 'OPEN',
                row.generatedAt || null
            );
            migrated.bills += 1;
        });

        const insertSnapshot = db.prepare(`
            INSERT INTO billing_snapshots (month, customer_id, snapshot_json, created_at)
            VALUES (?, ?, ?, ?)
        `);
        canonical.billingSnapshots.forEach((row) => {
            const customerPk = customersByExternalId.get(String(row.customerId || ''));
            if (!customerPk || !row.month) {
                skipped.billingSnapshots += 1;
                if (skippedSamples.billingSnapshots.length < 5) {
                    skippedSamples.billingSnapshots.push({
                        snapshotId: row.snapshotId,
                        customerId: row.customerId,
                        month: row.month,
                        reason: !customerPk ? 'missing_customer' : 'missing_month'
                    });
                }
                return;
            }
            insertSnapshot.run(
                row.month,
                customerPk,
                toJson(row.snapshotJson || {}),
                row.createdAt || null
            );
            migrated.billingSnapshots += 1;
        });
    });

    tx();

    const sqlCounts = getSqlCounts(db);

    const orphanChecks = {
        subscriptionsWithoutCustomer: queryCount(db, `
            SELECT COUNT(*) as c
            FROM subscriptions s
            LEFT JOIN customers c ON s.customer_id = c.id
            WHERE c.id IS NULL
        `),
        subscriptionsWithoutProduct: queryCount(db, `
            SELECT COUNT(*) as c
            FROM subscriptions s
            LEFT JOIN products p ON s.product_id = p.id
            WHERE p.id IS NULL
        `),
        deliveriesWithoutSubscription: queryCount(db, `
            SELECT COUNT(*) as c
            FROM deliveries d
            LEFT JOIN subscriptions s ON d.sub_id = s.id
            WHERE s.id IS NULL
        `),
        overridesWithoutSubscription: queryCount(db, `
            SELECT COUNT(*) as c
            FROM calendar_overrides o
            LEFT JOIN subscriptions s ON o.sub_id = s.id
            WHERE s.id IS NULL
        `),
        paymentsWithoutCustomer: queryCount(db, `
            SELECT COUNT(*) as c
            FROM payments p
            LEFT JOIN customers c ON p.customer_id = c.id
            WHERE c.id IS NULL
        `),
        billsWithoutCustomer: queryCount(db, `
            SELECT COUNT(*) as c
            FROM bills b
            LEFT JOIN customers c ON b.customer_id = c.id
            WHERE c.id IS NULL
        `),
        snapshotsWithoutCustomer: queryCount(db, `
            SELECT COUNT(*) as c
            FROM billing_snapshots s
            LEFT JOIN customers c ON s.customer_id = c.id
            WHERE c.id IS NULL
        `),
        requestRowsWithBrokenCustomerRef: queryCount(db, `
            SELECT COUNT(*) as c
            FROM requests r
            LEFT JOIN customers c ON r.customer_id = c.id
            WHERE r.customer_id IS NOT NULL AND c.id IS NULL
        `)
    };

    const idDomainSqlInvalid = {
        customer: queryCount(db, `SELECT COUNT(*) as c FROM customers WHERE customer_id NOT LIKE 'CUST_%'`),
        subscription: queryCount(db, `SELECT COUNT(*) as c FROM subscriptions WHERE sub_id NOT LIKE 'SUB_%'`),
        request: queryCount(db, `SELECT COUNT(*) as c FROM requests WHERE request_id NOT LIKE 'REQ_%' AND request_id NOT LIKE 'DSP_%'`)
    };

    const uniqueness = {
        source: mappingReport.duplicates || {},
        sql: {
            customers: queryDuplicateCount(db, 'customers', 'customer_id'),
            subscriptions: queryDuplicateCount(db, 'subscriptions', 'sub_id'),
            requests: queryDuplicateCount(db, 'requests', 'request_id'),
            billsByCustomerMonth: queryDuplicateCount(db, 'bills', "customer_id || '|' || month")
        }
    };

    const sourceMonthly = buildMonthlyAggregate(canonical.bills);
    const sqlMonthly = buildSqlMonthlyAggregate(db);
    const monthlyMismatches = buildMonthlyMismatch(sourceMonthly, sqlMonthly);

    const sourceSnapshotMonthly = buildMonthlyAggregate(canonical.billingSnapshots.map((row) => ({
        month: row.month,
        customerId: row.customerId,
        amount: 0,
        paidAmount: 0,
        balance: 0
    })));
    const sqlSnapshotMonthly = db.prepare(`
        SELECT month, COUNT(*) as rowCount, COUNT(DISTINCT customer_id) as customerCount
        FROM billing_snapshots
        GROUP BY month
        ORDER BY month ASC
    `).all().map((row) => ({
        month: String(row.month),
        rowCount: Number(row.rowCount || 0),
        customerCount: Number(row.customerCount || 0)
    }));

    const missingSnapshotForBillRows = queryCount(db, `
        SELECT COUNT(*) as c
        FROM bills b
        LEFT JOIN billing_snapshots s
          ON s.customer_id = b.customer_id
         AND s.month = b.month
        WHERE s.id IS NULL
    `);

    const snapshotWithoutBillRows = queryCount(db, `
        SELECT COUNT(*) as c
        FROM billing_snapshots s
        LEFT JOIN bills b
          ON b.customer_id = s.customer_id
         AND b.month = s.month
        WHERE b.id IS NULL
    `);

    const parityChecks = [
        { entity: 'areas', source: canonical.areas.length, migrated: migrated.areas, skipped: 0 },
        { entity: 'products', source: canonical.products.length, migrated: migrated.products, skipped: 0 },
        { entity: 'users', source: canonical.users.length, migrated: migrated.users, skipped: 0 },
        { entity: 'customers', source: canonical.customers.length, migrated: migrated.customers, skipped: 0 },
        { entity: 'subscriptions', source: canonical.subscriptions.length, migrated: migrated.subscriptions, skipped: skipped.subscriptions },
        { entity: 'deliveries', source: canonical.deliveries.length, migrated: migrated.deliveries, skipped: skipped.deliveries },
        { entity: 'calendarOverrides', source: canonical.calendarOverrides.length, migrated: migrated.calendarOverrides, skipped: skipped.calendarOverrides },
        { entity: 'requests', source: canonical.requests.length, migrated: migrated.requests, skipped: 0 },
        { entity: 'payments', source: canonical.payments.length, migrated: migrated.payments, skipped: skipped.payments },
        { entity: 'bills', source: canonical.bills.length, migrated: migrated.bills, skipped: skipped.bills },
        { entity: 'billingSnapshots', source: canonical.billingSnapshots.length, migrated: migrated.billingSnapshots, skipped: skipped.billingSnapshots }
    ];

    const parityFailures = parityChecks.filter((row) => row.source !== (row.migrated + row.skipped));

    const hardFailures = [];
    if (Object.values(orphanChecks).some((n) => n > 0)) hardFailures.push('orphan_checks');
    if (Object.values(idDomainSqlInvalid).some((n) => n > 0)) hardFailures.push('id_domain_sql');
    if (Object.values(uniqueness.sql).some((n) => n > 0)) hardFailures.push('sql_uniqueness');
    if (missingSnapshotForBillRows > 0) hardFailures.push('missing_billing_snapshots');
    if (monthlyMismatches.length > 0) hardFailures.push('billing_monthly_mismatch');
    if (parityFailures.length > 0) hardFailures.push('entity_count_parity');

    const skippedTotal = Object.values(skipped).reduce((acc, n) => acc + Number(n || 0), 0);
    let status = 'PASS';
    if (hardFailures.length > 0) {
        status = 'FAIL';
    } else if (skippedTotal > 0 || Object.values(mappingReport.idDomain?.rawInvalid || {}).some((n) => n > 0)) {
        status = 'PASS_WITH_WARNINGS';
    }

    const report = {
        status,
        generatedAt: new Date().toISOString(),
        generatedBy: 'migrate-json-to-sql.js',
        input: args.input,
        db: args.db,
        sourceMapping: mappingReport,
        migrated,
        skipped,
        skippedSamples,
        sqlCounts,
        idDomain: {
            sourceRawInvalid: mappingReport.idDomain?.rawInvalid || { customer: 0, subscription: 0, request: 0 },
            transformed: mappingReport.idDomain?.transformed || { customer: 0, subscription: 0, request: 0 },
            normalizedInvalid: mappingReport.idDomain?.normalizedInvalid || { customer: 0, subscription: 0, request: 0 },
            sqlInvalid: idDomainSqlInvalid
        },
        uniqueness,
        orphanChecks,
        parityChecks,
        parityFailures,
        billingConsistency: {
            sourceMonthly,
            sqlMonthly,
            monthlyMismatches,
            sourceSnapshotMonthly,
            sqlSnapshotMonthly,
            missingSnapshotForBillRows,
            snapshotWithoutBillRows
        },
        hardFailures
    };

    ensureDirForFile(args.report);
    fs.writeFileSync(args.report, JSON.stringify(report, null, 2));

    return report;
}

function runCli(argv = process.argv.slice(2)) {
    const args = parseArgs(argv);
    const report = runMigration(args);

    if (report.status === 'FAIL') {
        console.error('FAIL phase7-migrate-json-to-sql');
        console.error(`- Report: ${args.report}`);
        console.error(`- Hard failures: ${report.hardFailures.join(', ')}`);
        process.exit(1);
    }

    console.log(`PASS phase7-migrate-json-to-sql (${report.status})`);
    console.log(`- Input: ${args.input}`);
    console.log(`- SQL DB: ${args.db}`);
    console.log(`- Report: ${args.report}`);
    console.log(`- Migrated customers/subscriptions/requests: ${report.migrated.customers}/${report.migrated.subscriptions}/${report.migrated.requests}`);
    console.log(`- Billing mismatch months: ${report.billingConsistency.monthlyMismatches.length}`);
    console.log(`- Missing bill snapshots: ${report.billingConsistency.missingSnapshotForBillRows}`);
    if (Object.values(report.skipped).some((n) => n > 0)) {
        console.log(`- Skipped rows: ${JSON.stringify(report.skipped)}`);
    }
}

if (require.main === module) {
    try {
        runCli();
    } catch (error) {
        console.error('FAIL phase7-migrate-json-to-sql');
        console.error(error && error.stack ? error.stack : String(error));
        process.exit(1);
    }
}

module.exports = {
    runMigration,
    runCli
};
