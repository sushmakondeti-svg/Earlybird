const {
    normalizeComparableDate,
    normalizeShift,
    normalizeRequestedShift,
    getExpectedQty
} = require('./delivery-plan-utils');

function createDeliveryService({ db, runGenerationForDate }) {
    function mapDeliveryRow(r) {
        return {
            id: String(r.id),
            deliveryId: String(r.id),
            date: r.date,
            customerPk: Number(r.customerPk || r.customerpk || 0) || null,
            customerId: r.customerId || r.customerid || null,
            customerName: r.customerName || r.customername || '',
            address: r.address || '',
            mobile: r.mobile || '',
            areaId: r.areaId || r.areaid || '',
            areaName: r.areaName || r.areaname || r.areaId || r.areaid || '',
            assignedDeliveryUser: r.assignedDeliveryUser || r.assigneddeliveryuser || '',
            assignedDeliveryName: r.assignedDeliveryName || r.assigneddeliveryname || '',
            marketingBy: r.marketingBy || r.marketingby || '',
            productId: r.productId || r.productid || null,
            productName: r.productName || r.productname || '',
            subId: r.subId || r.subid || null,
            shift: normalizeShift(r.shift || r.subShift || r.subshift || 'MORNING'),
            qty: Number(r.qty || 0),
            status: r.status || 'PENDING',
            notes: r.notes || '',
            doneTime: r.done_at || r.doneAt || r.doneat || null,
            materialized: true,
            source: 'deliveries'
        };
    }

    function getTodayDateToken() {
        return new Date().toISOString().slice(0, 10);
    }

    function buildActualDeliveryQueryParts(query = {}, applyScope) {
        const {
            date,
            start,
            end,
            customerId,
            shift,
            search,
            status,
            areaId,
            productId,
            deliveryUserId,
            marketingBy
        } = query;
        const conditions = [];
        const values = [];

        const normalizedDate = normalizeComparableDate(date);
        const normalizedStart = normalizeComparableDate(start);
        const normalizedEnd = normalizeComparableDate(end);
        const filterShift = normalizeRequestedShift(shift);
        const filterStatus = String(status || '').trim().toUpperCase();

        if (normalizedDate) {
            conditions.push('d.date = ?');
            values.push(normalizedDate);
        }
        if (normalizedStart) {
            conditions.push('d.date >= ?');
            values.push(normalizedStart);
        }
        if (normalizedEnd) {
            conditions.push('d.date <= ?');
            values.push(normalizedEnd);
        }
        if (customerId) {
            conditions.push('c.customer_id = ?');
            values.push(String(customerId));
        }
        if (areaId) {
            conditions.push('a.area_id = ?');
            values.push(String(areaId));
        }
        if (productId) {
            conditions.push('p.product_id = ?');
            values.push(String(productId));
        }
        if (deliveryUserId) {
            conditions.push("lower(COALESCE(du.email, '')) = ?");
            values.push(String(deliveryUserId).toLowerCase());
        }
        if (marketingBy) {
            conditions.push("lower(COALESCE(c.marketing_by, '')) = ?");
            values.push(String(marketingBy).toLowerCase());
        }
        if (filterShift) {
            conditions.push("upper(COALESCE(d.shift, s.shift, 'MORNING')) = ?");
            values.push(filterShift);
        }
        if (filterStatus) {
            conditions.push('upper(d.status) = ?');
            values.push(filterStatus);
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
            LEFT JOIN areas a ON c.area_id = a.id
            LEFT JOIN users du ON c.delivery_user_id = du.id
        `;
        const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const selectSql = `
            SELECT
                d.id,
                d.date,
                d.qty,
                d.status,
                d.notes,
                d.shift,
                d.done_at,
                c.id as customerPk,
                s.sub_id as subId,
                s.shift as subShift,
                c.customer_id as customerId,
                c.name as customerName,
                c.address as address,
                c.mobile as mobile,
                a.area_id as areaId,
                COALESCE(a.name, a.area_id, '') as areaName,
                du.email as assignedDeliveryUser,
                du.name as assignedDeliveryName,
                c.marketing_by as marketingBy,
                p.product_id as productId,
                p.name as productName
            ${fromClause}
            ${whereClause}
            ORDER BY d.date DESC, c.id ASC, d.id ASC
        `;

        return {
            normalizedDate,
            filterShift,
            filterStatus,
            values,
            fromClause,
            whereClause,
            selectSql
        };
    }

    function hydrateGeneratedDeliveriesForDate(dateStr, shift) {
        const params = [dateStr];
        const shiftClause = shift ? ' AND upper(COALESCE(shift, (SELECT s.shift FROM subscriptions s WHERE s.id = deliveries.sub_id), \'MORNING\')) = ?' : '';
        if (shift) params.push(shift);

        db.prepare(`
            UPDATE deliveries
            SET customer_id = (SELECT s.customer_id FROM subscriptions s WHERE s.id = deliveries.sub_id)
            WHERE date = ?${shiftClause} AND customer_id IS NULL
        `).run(...params);
        db.prepare(`
            UPDATE deliveries
            SET product_id = (SELECT s.product_id FROM subscriptions s WHERE s.id = deliveries.sub_id)
            WHERE date = ?${shiftClause} AND product_id IS NULL
        `).run(...params);
        db.prepare(`
            UPDATE deliveries
            SET shift = COALESCE(shift, (SELECT s.shift FROM subscriptions s WHERE s.id = deliveries.sub_id), 'MORNING')
            WHERE date = ?${shiftClause} AND (shift IS NULL OR shift = '')
        `).run(...params);
    }

    function countConcreteDeliveriesForDate(dateStr, shift) {
        if (!dateStr) return 0;
        const params = [dateStr];
        let sql = 'SELECT COUNT(*) as c FROM deliveries WHERE date = ?';
        if (shift) {
            sql += " AND upper(COALESCE(shift, 'MORNING')) = ?";
            params.push(shift);
        }
        const row = db.prepare(sql).get(...params);
        return Number(row?.c || 0);
    }

    function ensureConcreteDeliveriesForDate(dateStr, shift) {
        if (!dateStr || typeof runGenerationForDate !== 'function') return 0;
        if (dateStr < getTodayDateToken()) return 0;
        if (countConcreteDeliveriesForDate(dateStr, shift) > 0) return 0;

        const generated = Number(runGenerationForDate(dateStr, { shift }) || 0);
        if (generated > 0) {
            hydrateGeneratedDeliveriesForDate(dateStr, shift);
        }
        return generated;
    }

    function listProjectedDeliveries({ query = {}, applyScope }) {
        const dateStr = normalizeComparableDate(query?.date);
        if (!dateStr) return [];

        const {
            customerId,
            shift,
            search,
            status,
            areaId,
            productId,
            deliveryUserId,
            marketingBy
        } = query;
        const filterShift = normalizeRequestedShift(shift);
        const filterStatus = String(status || '').trim().toUpperCase();
        const conditions = [];
        const values = [];

        if (customerId) {
            conditions.push('c.customer_id = ?');
            values.push(String(customerId));
        }
        if (areaId) {
            conditions.push('a.area_id = ?');
            values.push(String(areaId));
        }
        if (productId) {
            conditions.push('p.product_id = ?');
            values.push(String(productId));
        }
        if (deliveryUserId) {
            conditions.push("lower(COALESCE(du.email, '')) = ?");
            values.push(String(deliveryUserId).toLowerCase());
        }
        if (marketingBy) {
            conditions.push("lower(COALESCE(c.marketing_by, '')) = ?");
            values.push(String(marketingBy).toLowerCase());
        }
        if (filterShift) {
            conditions.push("upper(COALESCE(s.shift, 'MORNING')) = ?");
            values.push(filterShift);
        }
        if (search) {
            const q = `%${String(search).trim()}%`;
            conditions.push('(c.name LIKE ? OR c.address LIKE ? OR c.mobile LIKE ? OR c.customer_id LIKE ? OR p.name LIKE ?)');
            values.push(q, q, q, q, q);
        }
        if (typeof applyScope === 'function') {
            applyScope(conditions);
        }

        const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const subs = db.prepare(`
            SELECT
                s.id as subPk,
                s.sub_id as subId,
                s.default_qty as defaultQty,
                s.schedule_type as scheduleType,
                s.schedule_json as scheduleJson,
                s.shift as shift,
                s.status as status,
                s.start_date as startDate,
                c.id as customerPk,
                c.customer_id as customerId,
                c.name as customerName,
                c.address as address,
                c.mobile as mobile,
                c.marketing_by as marketingBy,
                a.area_id as areaId,
                COALESCE(a.name, a.area_id, '') as areaName,
                du.email as assignedDeliveryUser,
                du.name as assignedDeliveryName,
                p.product_id as productId,
                p.name as productName
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
            LEFT JOIN areas a ON c.area_id = a.id
            LEFT JOIN users du ON c.delivery_user_id = du.id
            ${whereClause}
            ORDER BY c.id ASC, s.id ASC
        `).all(...values);

        if (!subs.length) return [];

        const overrideRows = db.prepare(`
            SELECT sub_id, action, new_qty, reason
            FROM calendar_overrides
            WHERE date = ?
        `).all(dateStr);
        const overrideMap = new Map();
        overrideRows.forEach((row) => {
            overrideMap.set(Number(row.sub_id), row);
        });

        const today = getTodayDateToken();
        const dateObj = new Date(`${dateStr}T00:00:00`);
        const projected = [];

        subs.forEach((sub) => {
            const ov = overrideMap.get(Number(sub.subPk));
            let qty = getExpectedQty(sub, dateObj, dateStr);
            let projectedStatus = dateStr < today ? 'EXPECTED' : 'PENDING';
            let notes = 'Projected from subscription schedule';

            if (ov) {
                const action = String(ov.action || '').toUpperCase();
                if (action === 'SKIP' || action === 'PAUSE') {
                    qty = 0;
                    projectedStatus = 'SKIPPED';
                } else if (ov.new_qty !== null && ov.new_qty !== undefined) {
                    qty = Number(ov.new_qty) || 0;
                    if (qty <= 0) projectedStatus = 'SKIPPED';
                }
                if (ov.reason) {
                    notes = ov.reason;
                }
            }

            if (!(qty > 0 || projectedStatus === 'SKIPPED')) return;
            if (filterStatus && projectedStatus !== filterStatus) return;

            projected.push({
                id: `plan:${sub.subPk}:${dateStr}`,
                deliveryId: `plan:${sub.subPk}:${dateStr}`,
                date: dateStr,
                customerPk: Number(sub.customerPk || 0) || null,
                customerId: sub.customerId || null,
                customerName: sub.customerName || '',
                address: sub.address || '',
                mobile: sub.mobile || '',
                areaId: sub.areaId || '',
                areaName: sub.areaName || sub.areaId || '',
                assignedDeliveryUser: sub.assignedDeliveryUser || '',
                assignedDeliveryName: sub.assignedDeliveryName || '',
                marketingBy: sub.marketingBy || '',
                productId: sub.productId || null,
                productName: sub.productName || '',
                subId: sub.subId || null,
                shift: normalizeShift(sub.shift || 'MORNING'),
                qty: Number(qty || 0),
                status: projectedStatus,
                notes,
                doneTime: null,
                materialized: false,
                source: 'subscription_schedule'
            });
        });

        return projected;
    }

    function summarizeProjectedDeliveries({ date, applyScope }) {
        const projected = listProjectedDeliveries({
            query: { date },
            applyScope
        });
        return {
            total: projected.length,
            done: projected.filter((row) => String(row.status || '').toUpperCase() === 'DONE').length,
            pending: projected.filter((row) => String(row.status || '').toUpperCase() === 'PENDING').length
        };
    }

    function listDeliveries({ query = {}, applyScope }) {
        const queryParts = buildActualDeliveryQueryParts(query, applyScope);
        const hasPaging = query.page !== undefined || query.limit !== undefined;
        const page = Math.max(1, parseInt(query.page || '1', 10) || 1);
        const limit = Math.max(1, parseInt(query.limit || '100', 10) || 100);
        const offset = (page - 1) * limit;

        if (hasPaging) {
            const total = Number(db.prepare(`SELECT COUNT(*) as c ${queryParts.fromClause} ${queryParts.whereClause}`).get(...queryParts.values)?.c || 0);
            const rows = db.prepare(`${queryParts.selectSql} LIMIT ? OFFSET ?`)
                .all(...queryParts.values, limit, offset)
                .map(mapDeliveryRow);
            if (rows.length || !queryParts.normalizedDate || query.start || query.end) {
                return { paged: true, data: { total, page, limit, deliveries: rows } };
            }

            const projected = listProjectedDeliveries({ query, applyScope });
            const pagedProjected = projected.slice(offset, offset + limit);
            return {
                paged: true,
                data: {
                    total: projected.length,
                    page,
                    limit,
                    deliveries: pagedProjected
                }
            };
        }

        const rows = db.prepare(queryParts.selectSql).all(...queryParts.values).map(mapDeliveryRow);
        if (rows.length || !queryParts.normalizedDate || query.start || query.end) {
            return { paged: false, data: rows };
        }

        return {
            paged: false,
            data: listProjectedDeliveries({ query, applyScope })
        };
    }

    function summarizeDeliveries({ date, applyScope }) {
        const dateStr = normalizeComparableDate(date);
        const conditions = [];
        const values = [];
        if (dateStr) {
            conditions.push('d.date = ?');
            values.push(dateStr);
        }
        if (typeof applyScope === 'function') {
            applyScope(conditions);
        }
        const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

        const row = db.prepare(`
            SELECT
                COUNT(*) as total,
                SUM(CASE WHEN upper(d.status) = 'DONE' THEN 1 ELSE 0 END) as done,
                SUM(CASE WHEN upper(d.status) = 'PENDING' THEN 1 ELSE 0 END) as pending
            FROM deliveries d
            JOIN subscriptions s ON d.sub_id = s.id
            JOIN customers c ON s.customer_id = c.id
            ${whereClause}
        `).get(...values);

        const actual = {
            total: Number(row?.total || 0),
            done: Number(row?.done || 0),
            pending: Number(row?.pending || 0)
        };
        if (actual.total > 0 || !dateStr) {
            return actual;
        }

        return summarizeProjectedDeliveries({ date: dateStr, applyScope });
    }

    function generateDeliveries({ date, shift }) {
        const dateStr = normalizeComparableDate(date) || getTodayDateToken();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
            const err = new Error('date must be YYYY-MM-DD');
            err.statusCode = 400;
            throw err;
        }

        const requestedShift = normalizeRequestedShift(shift);
        const generated = Number(runGenerationForDate(dateStr, { shift: requestedShift }) || 0);
        hydrateGeneratedDeliveriesForDate(dateStr, requestedShift);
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

