function createDeliveryService({ db, runGenerationForDate }) {
    function listDeliveries({ query = {}, applyScope }) {
        const { date, start, end, customerId, shift, search, status } = query;
        const conditions = [];
        const values = [];

        if (date) {
            conditions.push('d.date = ?');
            values.push(date);
        }
        if (start) {
            conditions.push('d.date >= ?');
            values.push(start);
        }
        if (end) {
            conditions.push('d.date <= ?');
            values.push(end);
        }
        if (customerId) {
            conditions.push('c.customer_id = ?');
            values.push(customerId);
        }
        if (shift) {
            conditions.push("COALESCE(d.shift, s.shift, 'MORNING') = ?");
            values.push(shift);
        }
        if (status) {
            conditions.push('upper(d.status) = ?');
            values.push(String(status).toUpperCase());
        }
        if (search) {
            const q = `%${String(search).trim()}%`;
            conditions.push('(c.name LIKE ? OR c.address LIKE ? OR c.mobile LIKE ? OR c.customer_id LIKE ? OR p.name LIKE ?)');
            values.push(q, q, q, q, q);
        }
        if (typeof applyScope === 'function') {
            applyScope(conditions);
        }

        const fromClause = `
            FROM deliveries d
            JOIN subscriptions s ON d.sub_id = s.id
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
        `;
        const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

        const hasPaging = query.page !== undefined || query.limit !== undefined;
        const page = Math.max(1, parseInt(query.page || '1', 10) || 1);
        const limit = Math.max(1, parseInt(query.limit || '100', 10) || 100);
        const offset = (page - 1) * limit;

        const selectSql = `
            SELECT
                d.id,
                d.date,
                d.qty,
                d.status,
                d.notes,
                d.shift,
                d.done_at,
                s.sub_id as subId,
                s.shift as subShift,
                c.customer_id as customerId,
                c.name as customerName,
                c.address as address,
                c.mobile as mobile,
                p.product_id as productId,
                p.name as productName
            ${fromClause}
            ${whereClause}
            ORDER BY d.date DESC, d.id DESC
        `;
        const mapRow = (r) => ({
            id: String(r.id),
            deliveryId: String(r.id),
            date: r.date,
            customerId: r.customerId,
            customerName: r.customerName,
            address: r.address || '',
            mobile: r.mobile || '',
            productId: r.productId || null,
            productName: r.productName || '',
            subId: r.subId || null,
            shift: r.shift || r.subShift || 'MORNING',
            qty: Number(r.qty || 0),
            status: r.status || 'PENDING',
            notes: r.notes || '',
            doneTime: r.done_at || null
        });

        if (hasPaging) {
            const total = db.prepare(`SELECT COUNT(*) as c ${fromClause} ${whereClause}`).get(...values).c || 0;
            const rows = db.prepare(`${selectSql} LIMIT ? OFFSET ?`).all(...values, limit, offset).map(mapRow);
            return { paged: true, data: { total, page, limit, deliveries: rows } };
        }

        const rows = db.prepare(selectSql).all(...values).map(mapRow);
        return { paged: false, data: rows };
    }

    function summarizeDeliveries({ date, applyScope }) {
        const conditions = [];
        const values = [];
        if (date) {
            conditions.push('d.date = ?');
            values.push(date);
        }
        if (typeof applyScope === 'function') {
            applyScope(conditions);
        }
        const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

        const row = db.prepare(`
            SELECT
                COUNT(*) as total,
                SUM(CASE WHEN d.status = 'DONE' THEN 1 ELSE 0 END) as done,
                SUM(CASE WHEN d.status = 'PENDING' THEN 1 ELSE 0 END) as pending
            FROM deliveries d
            JOIN subscriptions s ON d.sub_id = s.id
            JOIN customers c ON s.customer_id = c.id
            ${whereClause}
        `).get(...values);

        return {
            total: Number(row.total || 0),
            done: Number(row.done || 0),
            pending: Number(row.pending || 0)
        };
    }

    function generateDeliveries({ date }) {
        const dateStr = String(date || new Date().toISOString().slice(0, 10));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
            const err = new Error('date must be YYYY-MM-DD');
            err.statusCode = 400;
            throw err;
        }

        const generated = runGenerationForDate(dateStr);

        db.prepare(`
            UPDATE deliveries
            SET customer_id = (SELECT s.customer_id FROM subscriptions s WHERE s.id = deliveries.sub_id)
            WHERE date = ? AND customer_id IS NULL
        `).run(dateStr);
        db.prepare(`
            UPDATE deliveries
            SET product_id = (SELECT s.product_id FROM subscriptions s WHERE s.id = deliveries.sub_id)
            WHERE date = ? AND product_id IS NULL
        `).run(dateStr);
        db.prepare(`
            UPDATE deliveries
            SET shift = COALESCE(shift, (SELECT s.shift FROM subscriptions s WHERE s.id = deliveries.sub_id), 'MORNING')
            WHERE date = ? AND (shift IS NULL OR shift = '')
        `).run(dateStr);

        return { generated };
    }

    return {
        listDeliveries,
        summarizeDeliveries,
        generateDeliveries
    };
}

module.exports = {
    createDeliveryService
};
