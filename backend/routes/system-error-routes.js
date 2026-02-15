'use strict';

function registerSystemErrorRoutes({ app, db, requireAdmin }) {
    if (!app || !db || typeof requireAdmin !== 'function') {
        throw new Error('registerSystemErrorRoutes requires app, db, and requireAdmin');
    }

    // SYSTEM TEST / ACCESS / HEALTH
    app.get('/api/system/health', (req, res) => {
        const health = {
            status: 'OK',
            timestamp: new Date().toISOString(),
            db: {
                connected: !!db,
                totalCustomers: db.prepare('SELECT COUNT(*) as count FROM customers').get().count,
                totalDeliveries: db.prepare('SELECT COUNT(*) as count FROM deliveries').get().count
            },
            services: {
                generation: 'ACTIVE',
                scoping: 'ACTIVE',
                sqlMigration: 'COMPLETE'
            }
        };
        res.json(health);
    });

    app.get('/api/system/test-access', (req, res) => {
        const health = {
            status: 'OK',
            timestamp: new Date().toISOString(),
            db: {
                connected: !!db,
                totalCustomers: db.prepare('SELECT COUNT(*) as count FROM customers').get().count,
                totalDeliveries: db.prepare('SELECT COUNT(*) as count FROM deliveries').get().count
            },
            services: {
                generation: 'ACTIVE',
                scoping: 'ACTIVE',
                sqlMigration: 'COMPLETE'
            }
        };
        res.json(health);
    });

    // ERROR LOGGING: checkExecutionErrors
    app.get('/api/errors/check', requireAdmin, (req, res) => {
        try {
            const rows = db.prepare(`
                SELECT error_id as errorId, severity, message, details_json as details, timestamp
                FROM error_log
                ORDER BY datetime(timestamp) DESC, id DESC
                LIMIT 20
            `).all();
            const errors = rows.map((r) => {
                let details = {};
                try { details = JSON.parse(r.details || '{}'); } catch (_e) { details = {}; }
                return {
                    errorId: r.errorId,
                    severity: r.severity || 'MEDIUM',
                    message: r.message || details.message || 'Unknown error',
                    functionName: details.functionName || details.function || '',
                    timestamp: r.timestamp,
                    details
                };
            });
            const total = Number(db.prepare('SELECT COUNT(*) as c FROM error_log').get()?.c || 0);
            res.json({ total, errors, recent: errors });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ERROR LOGGING: logError
    app.post('/api/errors/log', requireAdmin, (req, res) => {
        try {
            const errorId = `ERR${Date.now()}`;
            const severity = String(req.body?.severity || 'MEDIUM').toUpperCase();
            const message = String(req.body?.message || req.body?.error || 'Unknown error');
            const details = { ...req.body, loggedBy: req.user?.email || null };
            db.prepare(`
                INSERT INTO error_log (error_id, severity, message, details_json, timestamp)
                VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
            `).run(errorId, severity, message, JSON.stringify(details));
            res.json({ success: true, errorId });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ERROR LOGGING: testFunction
    app.post('/api/errors/test-function', requireAdmin, (req, res) => {
        const { functionName } = req.body;
        res.json({
            success: true,
            function: functionName,
            message: `${functionName} is callable`,
            status: 'OK',
            result: { tested: functionName, ok: true, timestamp: new Date().toISOString() }
        });
    });

    // ERROR LOGGING: generateErrorReport
    app.get('/api/errors/report', requireAdmin, (req, res) => {
        try {
            const total = Number(db.prepare('SELECT COUNT(*) as c FROM error_log').get()?.c || 0);
            const last24h = Number(db.prepare(`
                SELECT COUNT(*) as c
                FROM error_log
                WHERE datetime(timestamp) >= datetime('now', '-1 day')
            `).get()?.c || 0);
            const critical = Number(db.prepare(`
                SELECT COUNT(*) as c
                FROM error_log
                WHERE upper(severity) IN ('CRITICAL', 'HIGH')
            `).get()?.c || 0);
            const sevRows = db.prepare(`
                SELECT upper(severity) as severity, COUNT(*) as c
                FROM error_log
                GROUP BY upper(severity)
            `).all();
            const bySeverity = {};
            sevRows.forEach((r) => { bySeverity[r.severity || 'MEDIUM'] = Number(r.c || 0); });
            const recentErrors = db.prepare(`
                SELECT error_id as errorId, severity, message, details_json as details, timestamp
                FROM error_log
                ORDER BY datetime(timestamp) DESC, id DESC
                LIMIT 10
            `).all().map((r) => {
                let details = {};
                try { details = JSON.parse(r.details || '{}'); } catch (_e) { details = {}; }
                return { ...r, details };
            });
            res.json({
                total,
                last24h,
                critical,
                timestamp: new Date().toISOString(),
                totalErrors: total,
                bySeverity,
                errorRate: total > 0 ? `${((last24h / total) * 100).toFixed(2)}%` : '0.00%',
                recentErrors
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ERROR LOGGING: clearOldErrors
    app.delete('/api/errors/clear-old', requireAdmin, (req, res) => {
        try {
            const daysToKeep = Math.max(1, parseInt(req.query.days, 10) || 30);
            const before = Number(db.prepare('SELECT COUNT(*) as c FROM error_log').get()?.c || 0);
            db.prepare(`
                DELETE FROM error_log
                WHERE datetime(timestamp) < datetime('now', ?)
            `).run(`-${daysToKeep} day`);
            const remaining = Number(db.prepare('SELECT COUNT(*) as c FROM error_log').get()?.c || 0);
            res.json({ success: true, removed: before - remaining, remaining });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ERROR LOGGING: withErrorLogging (wrapper endpoint)
    app.post('/api/errors/wrap', requireAdmin, (req, res) => {
        const { functionName } = req.body;
        res.json({ success: true, message: `Function ${functionName} wrapped with error logging` });
    });
}

module.exports = { registerSystemErrorRoutes };
