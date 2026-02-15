'use strict';

const fs = require('fs');
const path = require('path');

function registerBackupAdminRoutes({
    app,
    db,
    requireAdmin,
    runAutoBackupAutomation,
    createSqliteBackup,
    restoreSqliteBackup,
    sqlBackupDir
}) {
    if (!app || !db || typeof requireAdmin !== 'function') {
        throw new Error('registerBackupAdminRoutes requires app, db, and requireAdmin');
    }

    app.post('/api/backup/auto', requireAdmin, (req, res) => {
        try {
            const { backup } = runAutoBackupAutomation();
            res.json({ success: true, backup });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/backup/create', requireAdmin, (req, res) => {
        try {
            const label = req.body?.label || `Manual_${new Date().toISOString().slice(0, 10)}`;
            const backup = createSqliteBackup(label, 'MANUAL');
            res.json({ success: true, backup });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/backup/list', requireAdmin, (req, res) => {
        try {
            const limit = Math.max(1, Number(req.query.limit || 20));
            const rows = db.prepare(`
                SELECT
                    backup_id as backupId,
                    label,
                    filename,
                    size,
                    type,
                    created_at as createdAt
                FROM backups
                ORDER BY datetime(created_at) DESC
                LIMIT ?
            `).all(limit);
            res.json(rows.map(r => ({
                backupId: r.backupId,
                label: r.label,
                filename: r.filename,
                size: Number(r.size || 0),
                type: r.type,
                createdAt: r.createdAt
            })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/backup/restore', requireAdmin, (req, res) => {
        try {
            const backupId = String(req.body?.backupId || '');
            if (!backupId) return res.status(400).json({ error: 'backupId is required' });

            const backup = db.prepare(`
                SELECT backup_id as backupId, label, filename
                FROM backups
                WHERE backup_id = ?
            `).get(backupId);
            if (!backup) return res.status(404).json({ error: 'Backup not found' });

            const filepath = path.isAbsolute(backup.filename)
                ? backup.filename
                : path.join(sqlBackupDir, backup.filename);
            if (!fs.existsSync(filepath)) return res.status(404).json({ error: 'Backup file not found' });

            const safety = createSqliteBackup(`PreRestore_${new Date().toISOString().replace(/[:.]/g, '-')}`, 'MANUAL');
            restoreSqliteBackup(filepath);
            res.json({ success: true, restoredFrom: backup.backupId, safetyBackup: safety.backupId });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/admin/daily-monitor', requireAdmin, (req, res) => {
        try {
            const dateStr = String(req.query?.date || new Date().toISOString().slice(0, 10));
            const shift = req.query?.shift ? String(req.query.shift) : '';
            const values = [dateStr];
            const shiftFilter = shift ? 'AND COALESCE(d.shift, s.shift, "MORNING") = ?' : '';
            if (shift) values.push(shift);

            const rows = db.prepare(`
                SELECT
                    c.customer_id as customerId,
                    c.name as customerName,
                    a.area_id as areaId,
                    p.product_id as productId,
                    p.name as productName,
                    COALESCE(d.shift, s.shift, 'MORNING') as shift,
                    d.qty,
                    d.status,
                    du.email as deliveryBoy
                FROM deliveries d
                JOIN customers c ON d.customer_id = c.id
                LEFT JOIN subscriptions s ON d.sub_id = s.id
                LEFT JOIN areas a ON c.area_id = a.id
                LEFT JOIN products p ON d.product_id = p.id
                LEFT JOIN users du ON c.delivery_user_id = du.id
                WHERE d.date = ?
                ${shiftFilter}
                ORDER BY a.area_id ASC, c.name ASC
            `).all(...values);

            const totalQty = rows.reduce((s, r) => s + Number(r.qty || 0), 0);
            const done = rows.filter(r => String(r.status || '').toUpperCase() === 'DONE').length;
            const pending = rows.filter(r => String(r.status || '').toUpperCase() === 'PENDING').length;
            const totalDeliveries = rows.length;
            const boys = Array.from(new Set(rows.map(r => (r.deliveryBoy || '').trim()).filter(Boolean)));
            const revenueToday = Number(db.prepare(`
                SELECT COALESCE(SUM(amount), 0) as v
                FROM payments
                WHERE substr(date, 1, 10) = ?
            `).get(dateStr)?.v || 0);
            const newCustomers = Number(db.prepare(`
                SELECT COUNT(*) as c
                FROM customers
                WHERE substr(created_at, 1, 10) = ?
            `).get(dateStr)?.c || 0);
            const completionRate = totalDeliveries > 0 ? Math.round((done / totalDeliveries) * 100) : 0;

            const detailRows = rows.map(r => ({
                customer: r.customerName || r.customerId,
                area: r.areaId || '',
                product: r.productName || r.productId || '',
                shift: r.shift || 'MORNING',
                quantity: Number(r.qty || 0),
                status: r.status || 'PENDING'
            }));

            res.json({
                totalDeliveries,
                completed: done,
                pending,
                boysActive: boys.length,
                revenueToday,
                newCustomers,
                completionRate,
                deliveryBoys: boys,
                summary: { totalQty, done, pending },
                rows: detailRows
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/users/:id/toggle', requireAdmin, (req, res) => {
        try {
            const id = String(req.params.id);
            const user = db.prepare(`
                SELECT id, uid, email, role, active
                FROM users
                WHERE uid = ? OR email = ?
                LIMIT 1
            `).get(id, id);
            if (!user) return res.status(404).json({ error: 'User not found' });
            const nextActive = Number(user.active || 0) ? 0 : 1;
            db.prepare('UPDATE users SET active = ? WHERE id = ?').run(nextActive, user.id);
            res.json({ success: true, active: !!nextActive, user: { uid: user.uid, email: user.email, role: user.role } });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerBackupAdminRoutes };
