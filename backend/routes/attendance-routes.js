'use strict';

function registerAttendanceRoutes({ app, db, requireAdmin, requireRoles }) {
    if (!app || !db || typeof requireAdmin !== 'function' || typeof requireRoles !== 'function') {
        throw new Error('registerAttendanceRoutes requires app, db, requireAdmin, and requireRoles');
    }

    app.post('/api/attendance/duty-start', requireRoles(['DELIVERY', 'DELIVERY_BOY']), (req, res) => {
        try {
            const logId = `DL${Date.now()}`;
            const user = String(req.user?.email || '').trim().toLowerCase();
            if (!user) return res.status(400).json({ error: 'Authenticated delivery user email is required' });
            const date = new Date().toISOString().slice(0, 10);
            const timestamp = new Date().toISOString();
            db.prepare(`
                INSERT INTO duty_logs (log_id, user_email, type, date, timestamp)
                VALUES (?, ?, 'START', ?, ?)
            `).run(logId, user, date, timestamp);
            res.json({ success: true, log: { logId, type: 'START', user, date, timestamp } });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/attendance/duty-end', requireRoles(['DELIVERY', 'DELIVERY_BOY']), (req, res) => {
        try {
            const logId = `DL${Date.now()}`;
            const user = String(req.user?.email || '').trim().toLowerCase();
            if (!user) return res.status(400).json({ error: 'Authenticated delivery user email is required' });
            const date = new Date().toISOString().slice(0, 10);
            const timestamp = new Date().toISOString();
            db.prepare(`
                INSERT INTO duty_logs (log_id, user_email, type, date, timestamp)
                VALUES (?, ?, 'END', ?, ?)
            `).run(logId, user, date, timestamp);
            res.json({ success: true, log: { logId, type: 'END', user, date, timestamp } });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/attendance', requireAdmin, (req, res) => {
        try {
            const dateStr = req.query.date || new Date().toISOString().slice(0, 10);
            const logs = db.prepare(`
                SELECT user_email as user, type, timestamp
                FROM duty_logs
                WHERE date = ?
                ORDER BY datetime(timestamp) ASC
            `).all(dateStr);

            const byUser = {};
            logs.forEach((l) => {
                if (!byUser[l.user]) byUser[l.user] = { user: l.user, firstIn: null, lastOut: null };
                if (l.type === 'START' && !byUser[l.user].firstIn) byUser[l.user].firstIn = l.timestamp;
                if (l.type === 'END') byUser[l.user].lastOut = l.timestamp;
            });
            res.json({
                date: dateStr,
                attendance: Object.values(byUser).map((u) => ({ ...u, status: u.firstIn ? 'PRESENT' : 'ABSENT' }))
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/attendance/notifications', requireAdmin, (req, res) => {
        try {
            const limit = Math.max(1, Number(req.query.limit || 50));
            const rows = db.prepare(`
                SELECT log_id as logId, user_email as user, type, date, timestamp
                FROM duty_logs
                ORDER BY datetime(timestamp) DESC
                LIMIT ?
            `).all(limit);
            res.json(rows.map((r) => ({
                logId: r.logId,
                action: `DUTY_${r.type}`,
                user: r.user,
                date: r.date,
                timestamp: r.timestamp
            })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/attendance/salary', requireAdmin, (req, res) => {
        res.json({ success: false, message: 'Salary generation - Phase 2 feature, not yet implemented' });
    });

    app.post('/api/attendance/whatsapp-event', requireAdmin, (req, res) => {
        try {
            const eventId = `WAE${Date.now()}`;
            const event = {
                eventId,
                ...req.body,
                status: 'PENDING',
                retries: 0,
                createdAt: new Date().toISOString()
            };
            db.prepare(`
                INSERT INTO whatsapp_events (event_id, payload_json, status, retries, created_at)
                VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
            `).run(eventId, JSON.stringify(req.body || {}), 'PENDING', 0);
            res.json({ success: true, event });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerAttendanceRoutes };
