'use strict';

function registerAlertsRoutes({
    app,
    db,
    requireAdmin,
    requireAuth,
    requireRoles,
    appendScopedAreaCondition,
    resolveScopedAlert,
    resolveScopedCustomer,
    getScopedAreaIds,
    createSqlAlert,
    triggerHighBalanceAlerts,
    triggerOverdue40Alerts,
    triggerConsecutiveMissesAlerts,
    triggerDeliveryDelayedAlert,
    triggerLowStockAlerts,
    getDailyMorningSummary,
    getDailyEveningSummary,
    getMonthlyRevenueSummary
}) {
    if (!app || !db) {
        throw new Error('registerAlertsRoutes requires app and db');
    }

    app.get('/api/alerts', (req, res) => {
        try {
            const conditions = [];
            const values = [];
            if (req.query.status) {
                conditions.push('a.status = ?');
                values.push(String(req.query.status));
            }
            if (req.query.type) {
                conditions.push('a.type = ?');
                values.push(String(req.query.type));
            }
            appendScopedAreaCondition(req, conditions, 'c.area_id');
            const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
            const rows = db.prepare(`
                SELECT
                    a.alert_id as alertId,
                    a.type,
                    a.category,
                    a.status,
                    a.created_at as createdAt,
                    a.read_at as readAt,
                    a.dismissed_at as dismissedAt,
                    a.data_json as dataJson,
                    c.customer_id as customerId
                FROM alerts a
                LEFT JOIN customers c ON a.customer_id = c.id
                ${where}
                ORDER BY datetime(a.created_at) DESC
                LIMIT 100
            `).all(...values);
            res.json(rows.map(r => {
                let parsed = {};
                try { parsed = r.dataJson ? JSON.parse(r.dataJson) : {}; } catch (_e) { parsed = {}; }
                return {
                    alertId: r.alertId,
                    type: r.type,
                    category: r.category,
                    customerId: r.customerId || null,
                    data: parsed,
                    status: r.status || 'UNREAD',
                    createdAt: r.createdAt,
                    readAt: r.readAt,
                    dismissedAt: r.dismissedAt
                };
            }));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/alerts/:id/read', requireAuth, (req, res) => {
        try {
            const scopedAlert = resolveScopedAlert(req, req.params.id);
            if (!scopedAlert) return res.status(404).json({ error: 'Not found' });

            db.prepare(`
                UPDATE alerts
                SET status = 'READ', read_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).run(scopedAlert.id);
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/alerts/:id/dismiss', requireAuth, (req, res) => {
        try {
            const scopedAlert = resolveScopedAlert(req, req.params.id);
            if (!scopedAlert) return res.status(404).json({ error: 'Not found' });

            db.prepare(`
                UPDATE alerts
                SET status = 'DISMISSED', dismissed_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).run(scopedAlert.id);
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/alerts/unread-count', (req, res) => {
        try {
            const conditions = [`(a.status = 'UNREAD' OR a.status IS NULL)`];
            appendScopedAreaCondition(req, conditions, 'c.area_id');
            const count = db.prepare(`
                SELECT COUNT(*) as c
                FROM alerts a
                LEFT JOIN customers c ON a.customer_id = c.id
                WHERE ${conditions.join(' AND ')}
            `).get().c || 0;
            res.json({ count: Number(count) });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/alerts', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
        try {
            const customerId = req.body?.customerId ? String(req.body.customerId) : '';
            if (customerId) {
                const scopedCustomer = resolveScopedCustomer(req, customerId);
                if (!scopedCustomer) {
                    return res.status(404).json({ error: 'Customer not found' });
                }
            }

            const alertId = createSqlAlert({
                alertId: req.body.alertId,
                type: req.body.type,
                category: req.body.category,
                customerId: customerId || null,
                data: req.body.data || req.body,
                status: req.body.status || 'UNREAD'
            });
            res.json({
                alertId,
                type: req.body.type || 'GENERIC',
                category: req.body.category || 'GENERAL',
                customerId: customerId || null,
                data: req.body.data || req.body,
                status: req.body.status || 'UNREAD',
                createdAt: new Date().toISOString()
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/alerts/trigger/high-balance', requireAdmin, (req, res) => {
        try {
            const result = triggerHighBalanceAlerts(req.body.threshold);
            res.json(result);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/alerts/trigger/overdue-40', requireAdmin, (req, res) => {
        try {
            res.json(triggerOverdue40Alerts());
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/alerts/trigger/consecutive-misses', requireAdmin, (req, res) => {
        try {
            res.json(triggerConsecutiveMissesAlerts());
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/alerts/trigger/delivery-delayed', requireAdmin, (req, res) => {
        try {
            res.json(triggerDeliveryDelayedAlert());
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/alerts/trigger/low-stock', requireAdmin, (req, res) => {
        try {
            res.json(triggerLowStockAlerts({
                date: req.body?.date,
                thresholdPct: req.body?.thresholdPct
            }));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/alerts/trigger/new-request', requireAdmin, (req, res) => {
        try {
            const alertId = createSqlAlert({
                type: 'NEW_REQUEST',
                category: 'ADMIN',
                customerId: req.body.customerId || null,
                data: req.body || {}
            });
            res.json({ success: true, alertId });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/alerts/daily-morning', (req, res) => {
        try {
            const scopedAreaIds = getScopedAreaIds(req);
            res.json(getDailyMorningSummary(req.query.date, scopedAreaIds));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/alerts/daily-evening', (req, res) => {
        try {
            const scopedAreaIds = getScopedAreaIds(req);
            res.json(getDailyEveningSummary(req.query.date, scopedAreaIds));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/alerts/monthly-revenue', (req, res) => {
        try {
            const scopedAreaIds = getScopedAreaIds(req);
            res.json(getMonthlyRevenueSummary(req.query.month, scopedAreaIds));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/alerts/stats', (req, res) => {
        try {
            const conditions = [];
            appendScopedAreaCondition(req, conditions, 'c.area_id');
            const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

            const totals = db.prepare(`
                SELECT
                    COUNT(*) as total,
                    SUM(CASE WHEN a.status = 'UNREAD' OR a.status IS NULL THEN 1 ELSE 0 END) as unread,
                    SUM(CASE WHEN a.status = 'READ' THEN 1 ELSE 0 END) as read,
                    SUM(CASE WHEN a.status = 'DISMISSED' THEN 1 ELSE 0 END) as dismissed
                FROM alerts a
                LEFT JOIN customers c ON a.customer_id = c.id
                ${whereClause}
            `).get() || {};
            const typeRows = db.prepare(`
                SELECT a.type as type, COUNT(*) as c
                FROM alerts a
                LEFT JOIN customers c ON a.customer_id = c.id
                ${whereClause}
                GROUP BY a.type
            `).all();
            const byType = {};
            typeRows.forEach(r => { byType[r.type || 'UNKNOWN'] = Number(r.c || 0); });
            res.json({
                total: Number(totals.total || 0),
                unread: Number(totals.unread || 0),
                read: Number(totals.read || 0),
                dismissed: Number(totals.dismissed || 0),
                byType
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerAlertsRoutes };
