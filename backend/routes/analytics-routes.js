'use strict';

function registerAnalyticsRoutes({ app, db, appendScopedAreaCondition }) {
    if (!app || !db || typeof appendScopedAreaCondition !== 'function') {
        throw new Error('registerAnalyticsRoutes requires app, db, and appendScopedAreaCondition');
    }

    app.get('/api/analytics/product-sales', (req, res) => {
        try {
            const month = req.query.month || new Date().toISOString().slice(0, 7);
            const conditions = [
                'substr(d.date, 1, 7) = ?',
                `UPPER(COALESCE(d.status, 'PENDING')) = 'DONE'`
            ];
            const values = [month];
            appendScopedAreaCondition(req, conditions, 'c.area_id');
            const rows = db.prepare(`
                SELECT
                    COALESCE(p.product_id, p2.product_id, 'UNKNOWN') as productId,
                    COALESCE(p.name, p2.name, 'Unknown Product') as name,
                    COALESCE(p.unit, p2.unit, '') as unit,
                    COALESCE(SUM(d.qty), 0) as qty,
                    COALESCE(SUM(d.qty * COALESCE(s.price, p.price, p2.price, 0)), 0) as revenue,
                    COUNT(*) as deliveries
                FROM deliveries d
                LEFT JOIN subscriptions s ON d.sub_id = s.id
                LEFT JOIN customers c ON COALESCE(d.customer_id, s.customer_id) = c.id
                LEFT JOIN products p ON d.product_id = p.id
                LEFT JOIN products p2 ON s.product_id = p2.id
                WHERE ${conditions.join(' AND ')}
                GROUP BY COALESCE(p.product_id, p2.product_id, 'UNKNOWN'), COALESCE(p.name, p2.name, 'Unknown Product'), COALESCE(p.unit, p2.unit, '')
                ORDER BY revenue DESC
            `).all(...values);
            res.json({
                month,
                products: rows.map(r => ({
                    productId: r.productId,
                    name: r.name,
                    unit: r.unit,
                    qty: Number(r.qty || 0),
                    revenue: Number(r.revenue || 0),
                    deliveries: Number(r.deliveries || 0)
                }))
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/analytics/customer-growth', (req, res) => {
        try {
            const totalConditions = [];
            appendScopedAreaCondition(req, totalConditions, 'c.area_id');
            const totalWhere = totalConditions.length ? `WHERE ${totalConditions.join(' AND ')}` : '';

            const activeConditions = [`UPPER(COALESCE(c.status, 'ACTIVE')) != 'INACTIVE'`];
            appendScopedAreaCondition(req, activeConditions, 'c.area_id');
            const activeWhere = activeConditions.length ? `WHERE ${activeConditions.join(' AND ')}` : '';

            const total = Number(db.prepare(`
                SELECT COUNT(*) as c
                FROM customers c
                ${totalWhere}
            `).get().c || 0);
            const active = Number(db.prepare(`
                SELECT COUNT(*) as c
                FROM customers c
                ${activeWhere}
            `).get().c || 0);

            const byMonthConditions = [];
            appendScopedAreaCondition(req, byMonthConditions, 'c.area_id');
            const byMonthWhere = byMonthConditions.length ? `WHERE ${byMonthConditions.join(' AND ')}` : '';

            const rows = db.prepare(`
                SELECT
                    substr(COALESCE(c.created_at, CURRENT_TIMESTAMP), 1, 7) as month,
                    COUNT(*) as c
                FROM customers c
                ${byMonthWhere}
                GROUP BY substr(COALESCE(c.created_at, CURRENT_TIMESTAMP), 1, 7)
                ORDER BY month ASC
            `).all();
            const byMonth = {};
            rows.forEach(r => { byMonth[r.month] = Number(r.c || 0); });
            res.json({ total, active, byMonth });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/analytics/delivery-performance', (req, res) => {
        try {
            const month = req.query.month || new Date().toISOString().slice(0, 7);
            const conditions = ['substr(d.date, 1, 7) = ?'];
            const values = [month];
            appendScopedAreaCondition(req, conditions, 'c.area_id');

            const stats = db.prepare(`
                SELECT
                    COUNT(*) as total,
                    SUM(CASE WHEN d.status = 'DONE' THEN 1 ELSE 0 END) as done,
                    SUM(CASE WHEN d.status = 'PENDING' THEN 1 ELSE 0 END) as pending,
                    SUM(CASE WHEN d.status = 'SKIPPED' THEN 1 ELSE 0 END) as skipped,
                    AVG(CASE WHEN d.status = 'DONE' THEN d.qty END) as avgQty
                FROM deliveries d
                LEFT JOIN subscriptions s ON d.sub_id = s.id
                LEFT JOIN customers c ON COALESCE(d.customer_id, s.customer_id) = c.id
                WHERE ${conditions.join(' AND ')}
            `).get(...values) || {};
            const total = Number(stats.total || 0);
            const done = Number(stats.done || 0);
            res.json({
                month,
                total,
                done,
                pending: Number(stats.pending || 0),
                skipped: Number(stats.skipped || 0),
                rate: total > 0 ? Math.round((done / total) * 100) : 0,
                avgQty: Number(stats.avgQty || 0)
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/analytics/collection-efficiency', (req, res) => {
        try {
            const month = req.query.month || new Date().toISOString().slice(0, 7);
            const conditions = ['b.month = ?'];
            const values = [month];
            appendScopedAreaCondition(req, conditions, 'c.area_id');

            const totals = db.prepare(`
                SELECT
                    COALESCE(SUM(b.amount), 0) as billed,
                    COALESCE(SUM(b.paid_amount), 0) as collected
                FROM bills b
                JOIN customers c ON b.customer_id = c.id
                WHERE ${conditions.join(' AND ')}
            `).get(...values) || {};
            const billed = Number(totals.billed || 0);
            const collected = Number(totals.collected || 0);
            res.json({
                month,
                billed,
                collected,
                outstanding: billed - collected,
                efficiency: billed > 0 ? Math.round((collected / billed) * 100) : 0
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/analytics/area-breakdown', (req, res) => {
        try {
            const month = req.query.month || new Date().toISOString().slice(0, 7);
            const conditions = [
                'substr(d.date, 1, 7) = ?',
                `UPPER(COALESCE(d.status, 'PENDING')) = 'DONE'`
            ];
            const values = [month];
            appendScopedAreaCondition(req, conditions, 'c.area_id');

            const rows = db.prepare(`
                SELECT
                    COALESCE(a.area_id, c.sub_area, 'UNKNOWN') as areaId,
                    COUNT(*) as deliveries,
                    COUNT(DISTINCT c.customer_id) as customers,
                    COALESCE(SUM(d.qty), 0) as qty
                FROM deliveries d
                LEFT JOIN subscriptions s ON d.sub_id = s.id
                LEFT JOIN customers c ON COALESCE(d.customer_id, s.customer_id) = c.id
                LEFT JOIN areas a ON c.area_id = a.id
                WHERE ${conditions.join(' AND ')}
                GROUP BY COALESCE(a.area_id, c.sub_area, 'UNKNOWN')
                ORDER BY qty DESC
            `).all(...values);
            res.json({
                month,
                areas: rows.map(r => ({
                    areaId: r.areaId || 'UNKNOWN',
                    customers: Number(r.customers || 0),
                    deliveries: Number(r.deliveries || 0),
                    qty: Number(r.qty || 0)
                }))
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerAnalyticsRoutes };
