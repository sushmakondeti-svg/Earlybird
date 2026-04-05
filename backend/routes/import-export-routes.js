'use strict';

function registerImportExportRoutes({
    app,
    db,
    requireAdmin,
    getScopedAreaIds,
    buildAreaScopeCondition,
    buildExportPayloadByType,
    rowsToCsv,
    normalizeImportExportType,
    resolveImportExportSheetName,
    parseCsvText,
    importSheetData
}) {
    if (!app || !db || typeof requireAdmin !== 'function') {
        throw new Error('registerImportExportRoutes requires app, db, and requireAdmin');
    }

    app.get('/api/import-export/summary', (req, res) => {
        try {
            const countValue = (sql, ...values) =>
                Number(db.prepare(sql).get(...values)?.c || 0);

            const scopedAreaIds = getScopedAreaIds(req);
            const areaScope = buildAreaScopeCondition(scopedAreaIds, 'c.area_id');

            const customers = areaScope
                ? countValue(`SELECT COUNT(*) as c FROM customers c WHERE ${areaScope}`)
                : countValue('SELECT COUNT(*) as c FROM customers');
            const subscriptions = areaScope
                ? countValue(`
                    SELECT COUNT(*) as c
                    FROM subscriptions s
                    JOIN customers c ON s.customer_id = c.id
                    WHERE ${areaScope}
                `)
                : countValue('SELECT COUNT(*) as c FROM subscriptions');
            const deliveries = areaScope
                ? countValue(`
                    SELECT COUNT(*) as c
                    FROM deliveries d
                    LEFT JOIN subscriptions s ON d.sub_id = s.id
                    LEFT JOIN customers c ON COALESCE(d.customer_id, s.customer_id) = c.id
                    WHERE ${areaScope}
                `)
                : countValue('SELECT COUNT(*) as c FROM deliveries');
            const bills = areaScope
                ? countValue(`
                    SELECT COUNT(*) as c
                    FROM bills b
                    JOIN customers c ON b.customer_id = c.id
                    WHERE ${areaScope}
                `)
                : countValue('SELECT COUNT(*) as c FROM bills');
            const payments = areaScope
                ? countValue(`
                    SELECT COUNT(*) as c
                    FROM payments p
                    JOIN customers c ON p.customer_id = c.id
                    WHERE ${areaScope}
                `)
                : countValue('SELECT COUNT(*) as c FROM payments');
            const requests = areaScope
                ? countValue(`
                    SELECT COUNT(*) as c
                    FROM requests r
                    LEFT JOIN customers c ON r.customer_id = c.id
                    WHERE ${areaScope}
                `)
                : countValue('SELECT COUNT(*) as c FROM requests');

            res.json({
                customers,
                subscriptions,
                deliveries,
                bills,
                payments,
                products: countValue('SELECT COUNT(*) as c FROM products'),
                areas: countValue('SELECT COUNT(*) as c FROM areas'),
                users: countValue('SELECT COUNT(*) as c FROM users'),
                suppliers: countValue('SELECT COUNT(*) as c FROM suppliers'),
                requests,
                importHistory: countValue('SELECT COUNT(*) as c FROM import_history')
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/import-export/template/:entity', requireAdmin, (req, res) => {
        const monthlyHeaders = ['month', 'serialNo', 'customerId', 'name', 'mobile', 'address', 'areaName', 'subArea', 'routeName', 'routeNumber', 'landmark', 'deliveryBy', 'marketedBy', 'paymentMode', 'status', 'previousBalance', 'currentBalance', 'email', 'lat', 'lng', 'housePhotoUrl', 'productName', 'price', 'shift', 'actualTillDay', 'defaultQty'];
        for (let day = 1; day <= 31; day++) monthlyHeaders.push(String(day));
        const monthlyExample = ['2026-03', '1.1', '', 'Sample Customer', '9876543210', '12 Lake View Street', 'Area 243', 'Temple Road', 'Temple Road', 'R1', 'Near Temple', 'driver@earlybird.com', 'marketing@earlybird.com', 'CASH', 'ACTIVE', '120', '120', 'sample@earlybird.com', '17.385', '78.486', '', 'Buff Milk', '75', 'MORNING', '9', '0.5'];
        for (let day = 1; day <= 31; day++) monthlyExample.push(day <= 9 ? '0.5' : '0.5');
        const customerHeaders = [
            'customerId', 'name', 'mobile', 'address',
            'areaId', 'areaName',
            'subArea', 'routeName', 'routeNumber', 'landmark',
            'deliveryBy', 'marketedBy',
            'paymentMode', 'status',
            'previousBalance', 'currentBalance',
            'email', 'lat', 'lng', 'housePhotoUrl',
            'familySize', 'dietType', 'allergies', 'tasteNotes',
            'preferredShift', 'preferredProducts', 'contactNumbers'
        ];
        const customerExample = [
            'CUST001', 'Sample Customer', '9876543210', '12 Lake View Street',
            '243', 'Area 243',
            'Temple Road', 'Temple Road', 'R1', 'Temple Road',
            'driver@earlybird.com', 'marketing@earlybird.com',
            'CASH', 'ACTIVE',
            '120', '120',
            'sample@earlybird.com', '17.385', '78.486', '',
            '4', 'VEG', '[]', 'Less cream',
            'MORNING', 'BUFF_MILK', '9876543210|9123456780'
        ];
        const templates = {
            customers: customerHeaders.join(',') + "\n" + customerExample.join(','),
            subscriptions: 'subId,customerId,productId,defaultQty,scheduleType,shift,status,startDate,price',
            products: 'productId,name,price,unit,status,category',
            areas: 'areaId,name,shifts',
            users: 'email,name,role,active',
            suppliers: 'supplierId,name,mobile,address,products,paymentTerms,status',
            payments: 'customerId,amount,date,mode,reference,notes',
            bills: 'customerId,month,totalQty,amount,paidAmount,balance,status',            monthly_grid: monthlyHeaders.join(',') + "\n" + monthlyExample.join(',')
        };
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename=${req.params.entity}_template.csv`);
        res.send(templates[req.params.entity] || 'id,name');
    });

    app.get('/api/import-export/export', async (req, res) => {
        try {
            const payload = await buildExportPayloadByType(req.query.type, getScopedAreaIds(req));
            if (!payload) {
                return res.status(400).json({ error: 'Invalid type' });
            }
            const csv = rowsToCsv(payload.rows, payload.fields);
            res.setHeader('Content-Type', 'text/csv');
            res.setHeader('Content-Disposition', `attachment; filename=${payload.filename}`);
            res.send(csv);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/import-export/export-json', requireAdmin, (req, res) => {
        try {
            const tables = [
                'areas', 'products', 'users', 'customers', 'subscriptions', 'deliveries',
                'calendar_overrides', 'payments', 'bills', 'requests', 'change_requests',
                'customer_preferences',
                'suppliers', 'supply_logs', 'supplier_payments', 'alerts', 'tracking_logs',
                'duty_logs', 'saved_routes', 'area_assignments', 'whatsapp_templates',
                'whatsapp_messages', 'whatsapp_events', 'import_history', 'billing_snapshots',
                'subscription_templates', 'subscription_template_items',
                'backups', 'error_log', 'config',
                'journal_entries', 'journal_lines', 'outbox_events', 'dead_letter_events'
            ];
            const exported = {};
            tables.forEach((table) => {
                exported[table] = db.prepare(`SELECT * FROM ${table}`).all();
            });
            res.json({
                source: 'SQLITE',
                exportedAt: new Date().toISOString(),
                tables: exported
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/import-export/import', requireAdmin, async (req, res) => {
        try {
            const type = normalizeImportExportType(req.body?.type);
            const csvData = req.body?.csvData;
            if (!csvData) return res.status(400).json({ error: 'No CSV data' });

            const sheetName = resolveImportExportSheetName(type);
            if (!sheetName) return res.status(400).json({ error: 'Invalid type' });

            const rows = parseCsvText(csvData);
            if (!rows.length) return res.status(400).json({ error: 'No rows found' });

            const result = await importSheetData(sheetName, rows);
            res.json({
                success: true,
                type,
                count: result.inserted,
                ...result
            });
        } catch (e) {
            const status = e.statusCode || 500;
            res.status(status).json({ error: e.message });
        }
    });

    app.post('/api/import-export/import-sheet', requireAdmin, async (req, res) => {
        try {
            const { sheetName, data } = req.body;
            if (!sheetName || !data || !Array.isArray(data)) {
                return res.status(400).json({ error: 'sheetName and data[] are required' });
            }
            const result = await importSheetData(sheetName, data);
            res.json({
                success: true,
                ...result
            });
        } catch (e) {
            const status = e.statusCode || 500;
            console.error('Import Error:', e);
            res.status(status).json({ error: 'Failed to import data: ' + e.message });
        }
    });
}

module.exports = { registerImportExportRoutes };

