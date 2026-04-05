const { db } = require('./database');
const {
    normalizeComparableDate,
    normalizeShift,
    normalizeRequestedShift,
    getExpectedQty
} = require('./services/delivery-plan-utils');

/**
 * Delivery Generation Engine
 * Deterministically creates delivery records based on active subscriptions and overrides.
 */
function generateDeliveriesForDate(dateStr, options = {}) {
    const safeDate = normalizeComparableDate(dateStr);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(safeDate)) {
        throw new Error('date must be YYYY-MM-DD');
    }
    const requestedShift = normalizeRequestedShift(options && options.shift);
    console.log('[GENERATOR] Running for ' + safeDate + (requestedShift ? ' (' + requestedShift + ')' : '') + '...');

    const subParams = [safeDate];
    let shiftClause = '';
    if (requestedShift) {
        shiftClause = " AND UPPER(COALESCE(s.shift, 'MORNING')) = ?";
        subParams.push(requestedShift);
    }

    const subs = db.prepare(`
        SELECT s.*
        FROM subscriptions s
        WHERE UPPER(COALESCE(s.status, 'ACTIVE')) NOT IN ('STOPPED', 'INACTIVE', 'DELETED')
          AND (s.start_date IS NULL OR s.start_date <= ?)
          ${shiftClause}
    `).all(...subParams);

    const overrides = db.prepare(`
        SELECT sub_id, action, new_qty, reason
        FROM calendar_overrides
        WHERE date = ?
    `).all(safeDate);
    const stopOverrides = db.prepare(`
        SELECT sub_id, action, date, reason
        FROM calendar_overrides
        WHERE action = 'STOP' AND date <= ?
        ORDER BY date DESC, id DESC
    `).all(safeDate);
    const ovMap = new Map();
    overrides.forEach((row) => {
        ovMap.set(Number(row.sub_id), row);
    });
    const stopMap = new Map();
    stopOverrides.forEach((row) => {
        const subPk = Number(row.sub_id);
        if (!Number.isFinite(subPk) || stopMap.has(subPk)) return;
        stopMap.set(subPk, row);
    });

    const existingParams = [safeDate];
    let existingShiftClause = '';
    if (requestedShift) {
        existingShiftClause = " AND UPPER(COALESCE(deliveries.shift, s.shift, 'MORNING')) = ?";
        existingParams.push(requestedShift);
    }
    const existing = db.prepare(`
        SELECT deliveries.sub_id as sub_id, COALESCE(deliveries.shift, s.shift, 'MORNING') as shift
        FROM deliveries
        LEFT JOIN subscriptions s ON s.id = deliveries.sub_id
        WHERE deliveries.date = ?
          ${existingShiftClause}
    `).all(...existingParams);
    const existingMap = new Map();
    existing.forEach((row) => {
        const subId = Number(row.sub_id);
        if (!Number.isFinite(subId)) return;
        const subShift = normalizeShift(row.shift);
        const shifts = existingMap.get(subId) || new Set();
        shifts.add(subShift);
        existingMap.set(subId, shifts);
    });

    let created = 0;
    const insertStmt = db.prepare(`
        INSERT INTO deliveries (sub_id, customer_id, product_id, shift, date, qty, status)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const transaction = db.transaction(() => {
        const dateObj = new Date(safeDate + 'T00:00:00');
        subs.forEach((sub) => {
            const subPk = Number(sub.id);
            const requestedShifts = existingMap.get(subPk);
            const subShift = normalizeShift(sub.shift);
            if (requestedShift) {
                if (requestedShifts && requestedShifts.has(requestedShift)) return;
            } else if (requestedShifts && requestedShifts.has(subShift)) {
                return;
            }

            const ov = ovMap.get(subPk);
            let qty = getExpectedQty(sub, dateObj, safeDate);
            let status = 'PENDING';

            const stopOverride = stopMap.get(subPk);
            if (stopOverride) {
                qty = 0;
                status = 'SKIPPED';
            } else if (ov) {
                const action = String(ov.action || '').toUpperCase();
                if (action === 'SKIP' || action === 'PAUSE' || action === 'STOP') {
                    qty = 0;
                    status = 'SKIPPED';
                } else if (ov.new_qty !== null && ov.new_qty !== undefined) {
                    qty = Number(ov.new_qty) || 0;
                    if (qty <= 0) status = 'SKIPPED';
                }
            }

            if (qty > 0 || status === 'SKIPPED') {
                insertStmt.run(
                    subPk,
                    sub.customer_id,
                    sub.product_id,
                    subShift,
                    safeDate,
                    qty,
                    status
                );
                created++;
            }
        });
    });

    transaction();
    console.log('[GENERATOR] Created ' + created + ' records for ' + safeDate + '.');
    return created;
}

/**
 * Auto-run for Today and Tomorrow
 */
function runDailyGeneration() {
    const today = normalizeComparableDate(new Date());
    const tomorrowDate = new Date();
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrow = normalizeComparableDate(tomorrowDate);

    const todayCreated = generateDeliveriesForDate(today);
    const tomorrowCreated = generateDeliveriesForDate(tomorrow);
    return {
        today,
        tomorrow,
        todayCreated,
        tomorrowCreated,
        totalCreated: Number(todayCreated || 0) + Number(tomorrowCreated || 0)
    };
}

module.exports = {
    generateDeliveriesForDate,
    runDailyGeneration
};
