'use strict';

/**
 * Admin Monitor Routes
 * Provides a single daily-monitor snapshot endpoint for the admin dashboard.
 * Requires authentication.
 */
function registerAdminMonitorRoutes({ app, db, requireAuth }) {
    if (!app || !db || typeof requireAuth !== 'function') {
        throw new Error('registerAdminMonitorRoutes requires app, db, and requireAuth');
    }

    app.get('/api/admin/daily-monitor', requireAuth, async (req, res) => {
        try {
            const today = new Date().toISOString().slice(0, 10);

            // Delivery summary for today
            const deliverySummary = await db.getAsync(`
                SELECT
                    COUNT(*) as total,
                    SUM(CASE WHEN UPPER(status) = 'DONE'    THEN 1 ELSE 0 END) as done,
                    SUM(CASE WHEN UPPER(status) = 'PENDING' THEN 1 ELSE 0 END) as pending,
                    SUM(CASE WHEN UPPER(status) = 'SKIPPED' THEN 1 ELSE 0 END) as skipped
                FROM deliveries
                WHERE date = ?
            `, [today]) || {};

            const total     = Number(deliverySummary.total   || 0);
            const done      = Number(deliverySummary.done    || 0);
            const pending   = Number(deliverySummary.pending || 0);
            const skipped   = Number(deliverySummary.skipped || 0);
            const completionRate = total > 0 ? Math.round((done / total) * 100) : 0;

            // High balance customers (balance > 500)
            const highBalance = await db.getAsync(`
                SELECT COUNT(*) as c FROM customers WHERE COALESCE(balance, 0) > 500
            `) || {};

            // Pending requests count
            const pendingRequests = await db.getAsync(`
                SELECT COUNT(*) as c FROM requests WHERE UPPER(status) = 'PENDING'
            `) || {};

            // Active subscriptions
            const activeSubs = await db.getAsync(`
                SELECT COUNT(*) as c FROM subscriptions WHERE UPPER(status) = 'ACTIVE'
            `) || {};

            // Today's payments collected
            const todayPayments = await db.getAsync(`
                SELECT COALESCE(SUM(amount), 0) as total
                FROM payments
                WHERE date = ? AND UPPER(COALESCE(status, 'PENDING')) != 'REJECTED'
            `, [today]) || {};

            // Unpaid bills count
            const unpaidBills = await db.getAsync(`
                SELECT COUNT(*) as c FROM bills WHERE UPPER(status) = 'UNPAID'
            `) || {};

            // Bot status (from bot_state table — populated by bot integration)
            let botStatus = 'DISCONNECTED';
            try {
                const botRow = await db.getAsync(`
                    SELECT whatsapp_status FROM bot_state WHERE id = 'singleton'
                `);
                if (botRow) botStatus = String(botRow.whatsapp_status || 'DISCONNECTED').toUpperCase();
            } catch {
                // bot_state may not exist yet in older DBs — fail silently
            }

            res.json({
                date: today,
                deliveries: {
                    total,
                    done,
                    pending,
                    skipped,
                    completionRate
                },
                highBalanceCustomers: Number(highBalance.c || 0),
                pendingRequests: Number(pendingRequests.c || 0),
                activeSubscriptions: Number(activeSubs.c || 0),
                todayCollected: Number(todayPayments.total || 0),
                unpaidBills: Number(unpaidBills.c || 0),
                botStatus
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerAdminMonitorRoutes };
