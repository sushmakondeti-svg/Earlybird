function createSubscriptionService({ db }) {
    function formatLocalDate(date) {
        if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return '';
        return [
            date.getFullYear(),
            String(date.getMonth() + 1).padStart(2, '0'),
            String(date.getDate()).padStart(2, '0')
        ].join('-');
    }

    function parseIsoDate(value) {
        const raw = String(value || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
        const [year, month, day] = raw.split('-').map(Number);
        const parsed = new Date(year, month - 1, day);
        if (!Number.isFinite(parsed.getTime())) return null;
        if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) return null;
        return parsed;
    }

    function parseScheduleJson(raw) {
        if (!raw) return null;
        try {
            return JSON.parse(raw);
        } catch (_e) {
            return raw;
        }
    }

    function listSubscriptions({ query = {}, applyScope }) {
        const conditions = [];
        const values = [];

        if (query.customerId) {
            conditions.push('c.customer_id = ?');
            values.push(String(query.customerId));
        }
        if (query.status) {
            conditions.push('upper(s.status) = ?');
            values.push(String(query.status).toUpperCase());
        }
        if (query.shift) {
            conditions.push("upper(COALESCE(s.shift, 'MORNING')) = ?");
            values.push(String(query.shift).toUpperCase());
        }
        if (query.productId) {
            conditions.push('p.product_id = ?');
            values.push(String(query.productId));
        }
        if (typeof applyScope === 'function') {
            applyScope(conditions);
        }

        const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const rows = db.prepare(`
            SELECT
                s.sub_id as subId,
                c.customer_id as customerId,
                c.name as customerName,
                p.product_id as productId,
                p.name as productName,
                s.default_qty as qty,
                s.schedule_type as scheduleType,
                s.schedule_json as scheduleJson,
                s.shift as shift,
                s.status as status,
                s.start_date as startDate,
                s.price as price
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
            ${whereClause}
            ORDER BY c.name ASC, s.id ASC
        `).all(...values);

        return rows.map((row) => ({
            subId: row.subId,
            customerId: row.customerId,
            customerName: row.customerName,
            productId: row.productId || null,
            productName: row.productName || '',
            qty: Number(row.qty || 0),
            scheduleType: row.scheduleType || 'DAILY',
            schedule: parseScheduleJson(row.scheduleJson),
            shift: row.shift || 'MORNING',
            status: row.status || 'ACTIVE',
            startDate: row.startDate || null,
            price: row.price === null || row.price === undefined ? null : Number(row.price)
        }));
    }

    function updateSubscription({ subPk, body = {} }) {
        const sets = [];
        const values = [];
        if (body.qty !== undefined) {
            sets.push('default_qty = ?');
            values.push(Number(body.qty || 0));
        }
        if (body.productId) {
            const prod = db.prepare('SELECT id FROM products WHERE product_id = ?').get(String(body.productId));
            if (!prod) {
                const err = new Error('Invalid productId');
                err.statusCode = 400;
                throw err;
            }
            sets.push('product_id = ?');
            values.push(prod.id);
        }
        const scheduleType = body.scheduleType !== undefined ? body.scheduleType : body.pattern;
        if (scheduleType) {
            sets.push('schedule_type = ?');
            values.push(String(scheduleType).toUpperCase());
        }
        if (body.shift) {
            sets.push('shift = ?');
            values.push(String(body.shift).toUpperCase());
        }
        if (Object.prototype.hasOwnProperty.call(body, 'schedule')) {
            sets.push('schedule_json = ?');
            values.push(body.schedule ? JSON.stringify(body.schedule) : null);
        }
        if (!sets.length) {
            const err = new Error('No update fields provided');
            err.statusCode = 400;
            throw err;
        }

        values.push(subPk);
        db.prepare(`UPDATE subscriptions SET ${sets.join(', ')} WHERE id = ?`).run(...values);

        const updated = db.prepare(`
            SELECT
                s.sub_id as subId,
                c.customer_id as customerId,
                p.product_id as productId,
                s.default_qty as qty,
                s.schedule_type as pattern,
                s.schedule_json as schedule,
                s.shift,
                s.status,
                s.start_date as startDate,
                s.price
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
            WHERE s.id = ?
            LIMIT 1
        `).get(subPk);

        return {
            ...updated,
            qty: Number(updated.qty || 0),
            price: Number(updated.price || 0)
        };
    }
    function upsertOverride({ subPk, date, action, newQty, reason }) {
        if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
            const err = new Error('Valid date is required (YYYY-MM-DD)');
            err.statusCode = 400;
            throw err;
        }
        db.prepare('DELETE FROM calendar_overrides WHERE sub_id = ? AND date = ?').run(subPk, String(date));
        db.prepare(`
            INSERT INTO calendar_overrides (sub_id, date, action, new_qty, reason)
            VALUES (?, ?, ?, ?, ?)
        `).run(
            subPk,
            String(date),
            String(action || 'QTY_CHANGE').toUpperCase(),
            newQty !== undefined && newQty !== null ? Number(newQty) : null,
            reason || null
        );
        return { success: true };
    }

    function pauseRange({ subPk, startDate, endDate, reason }) {
        if (!startDate || !endDate) {
            const err = new Error('startDate and endDate are required');
            err.statusCode = 400;
            throw err;
        }
        const start = parseIsoDate(startDate);
        const end = parseIsoDate(endDate);
        if (!start || !end || start > end) {
            const err = new Error('Invalid pause date range');
            err.statusCode = 400;
            throw err;
        }

        const dates = [];
        for (let d = new Date(start.getFullYear(), start.getMonth(), start.getDate()); d <= end; d.setDate(d.getDate() + 1)) {
            dates.push(formatLocalDate(d));
        }

        const upsertRange = db.transaction((allDates) => {
            const del = db.prepare('DELETE FROM calendar_overrides WHERE sub_id = ? AND date = ?');
            const ins = db.prepare(`
                INSERT INTO calendar_overrides (sub_id, date, action, new_qty, reason)
                VALUES (?, ?, 'PAUSE', NULL, ?)
            `);
            allDates.forEach(day => {
                del.run(subPk, day);
                ins.run(subPk, day, reason || null);
            });
        });
        upsertRange(dates);
        return { success: true, count: dates.length };
    }

    function setDayQty({ subPk, date, qty, reason }) {
        if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
            const err = new Error('Valid date is required (YYYY-MM-DD)');
            err.statusCode = 400;
            throw err;
        }
        const numericQty = Number(qty);
        if (!Number.isFinite(numericQty) || numericQty < 0) {
            const err = new Error('qty must be a non-negative number');
            err.statusCode = 400;
            throw err;
        }

        db.prepare('DELETE FROM calendar_overrides WHERE sub_id = ? AND date = ?').run(subPk, String(date));
        db.prepare(`
            INSERT INTO calendar_overrides (sub_id, date, action, new_qty, reason)
            VALUES (?, ?, 'QTY_CHANGE', ?, ?)
        `).run(subPk, String(date), numericQty, reason || null);
        return { success: true };
    }

    function deleteOverride({ subPk, date }) {
        const info = db.prepare('DELETE FROM calendar_overrides WHERE sub_id = ? AND date = ?')
            .run(subPk, String(date));
        return Number(info.changes || 0);
    }

    function updateSubscriptionSchedule({ subPk, body = {} }) {
        const sets = [];
        const values = [];
        if (body.scheduleType !== undefined) {
            sets.push('schedule_type = ?');
            values.push(String(body.scheduleType || 'DAILY').toUpperCase());
        }
        if (body.schedule !== undefined) {
            sets.push('schedule_json = ?');
            values.push(body.schedule ? JSON.stringify(body.schedule) : null);
        }
        if (body.defaultQty !== undefined) {
            sets.push('default_qty = ?');
            values.push(Number(body.defaultQty || 0));
        }
        if (!sets.length) {
            const err = new Error('No schedule fields provided');
            err.statusCode = 400;
            throw err;
        }

        values.push(subPk);
        db.prepare(`UPDATE subscriptions SET ${sets.join(', ')} WHERE id = ?`).run(...values);

        const updated = db.prepare(`
            SELECT
                sub_id as subId,
                schedule_type as scheduleType,
                schedule_json as schedule,
                default_qty as defaultQty,
                status
            FROM subscriptions
            WHERE id = ?
        `).get(subPk);

        let schedule = null;
        if (updated.schedule) {
            try {
                schedule = JSON.parse(updated.schedule);
            } catch (_e) {
                schedule = null;
            }
        }

        return {
            success: true,
            sub: {
                ...updated,
                defaultQty: Number(updated.defaultQty || 0),
                schedule
            }
        };
    }

    function skipDay({ subPk, subId, date, reason }) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) {
            const err = new Error('date is required in YYYY-MM-DD format');
            err.statusCode = 400;
            throw err;
        }
        db.prepare('DELETE FROM calendar_overrides WHERE sub_id = ? AND date = ?').run(subPk, String(date));
        db.prepare(`
            INSERT INTO calendar_overrides (sub_id, date, action, new_qty, reason)
            VALUES (?, ?, 'SKIP', 0, ?)
        `).run(subPk, date, String(reason || 'Skipped'));

        return {
            success: true,
            override: {
                overrideId: `SK${Date.now()}`,
                subId: String(subId || ''),
                date,
                qty: 0,
                type: 'SKIP',
                reason: String(reason || 'Skipped'),
                createdAt: new Date().toISOString()
            }
        };
    }

    function bulkUpdate({ subPk, updates = [] }) {
        const tx = db.transaction((items) => {
            for (const u of items) {
                const date = String(u.date || '');
                if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
                db.prepare('DELETE FROM calendar_overrides WHERE sub_id = ? AND date = ?').run(subPk, date);
                if (u.action && String(u.action).toUpperCase() !== 'NONE') {
                    db.prepare(`
                        INSERT INTO calendar_overrides (sub_id, date, action, new_qty, reason)
                        VALUES (?, ?, ?, ?, ?)
                    `).run(
                        subPk,
                        date,
                        String(u.action).toUpperCase(),
                        u.qty === undefined ? null : Number(u.qty),
                        u.reason ? String(u.reason) : null
                    );
                }
            }
        });
        tx(updates);
        return { success: true, count: updates.length };
    }

    function computeCostImpact({ subPk, action, dates, newQty }) {
        const sub = db.prepare(`
            SELECT
                s.sub_id as subId,
                s.default_qty as defaultQty,
                COALESCE(s.price, p.price, 0) as rate
            FROM subscriptions s
            LEFT JOIN products p ON s.product_id = p.id
            WHERE s.id = ?
        `).get(subPk);
        if (!sub) {
            const err = new Error('Not found');
            err.statusCode = 404;
            throw err;
        }

        const daysAffected = (dates || []).length || 1;
        let impact = 0;

        if (action === 'SKIP' || action === 'PAUSE') {
            impact = -(Number(sub.rate) * Number(sub.defaultQty) * daysAffected);
        } else if (action === 'QTY_CHANGE' || newQty !== undefined) {
            const diff = Number(newQty) - Number(sub.defaultQty);
            impact = diff * Number(sub.rate) * daysAffected;
        }

        return {
            subId: sub.subId,
            action,
            daysAffected,
            dailyRate: Number(sub.rate || 0),
            currentQty: Number(sub.defaultQty || 0),
            costImpact: impact
        };
    }

    return {
        listSubscriptions,
        updateSubscription,
        upsertOverride,
        pauseRange,
        setDayQty,
        deleteOverride,
        updateSubscriptionSchedule,
        skipDay,
        bulkUpdate,
        computeCostImpact
    };
}

module.exports = {
    createSubscriptionService
};

