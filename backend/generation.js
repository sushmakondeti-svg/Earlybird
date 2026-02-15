const { db } = require('./database');

/**
 * Delivery Generation Engine
 * Deterministically creates delivery records based on active subscriptions and overrides.
 */
function generateDeliveriesForDate(dateStr) {
    console.log(`[GENERATOR] Running for ${dateStr}...`);

    // 1. Get all active subscriptions
    const subs = db.prepare(`
        SELECT s.*, c.customer_id as custId
        FROM subscriptions s
        JOIN customers c ON s.customer_id = c.id
        WHERE s.status = 'ACTIVE' 
        AND (s.start_date IS NULL OR s.start_date <= ?)
    `).all(dateStr);

    // 2. Get all overrides for this date
    const overrides = db.prepare('SELECT * FROM calendar_overrides WHERE date = ?').all(dateStr);
    const ovMap = {};
    overrides.forEach(o => ovMap[o.sub_id] = o);

    // 3. Check existing deliveries to avoid duplicates
    const existing = db.prepare('SELECT sub_id FROM deliveries WHERE date = ?').all(dateStr);
    const existingMap = new Set(existing.map(e => e.sub_id));

    let created = 0;
    const insertStmt = db.prepare(`
        INSERT INTO deliveries (sub_id, customer_id, product_id, shift, date, qty, status)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const transaction = db.transaction(() => {
        subs.forEach(sub => {
            if (existingMap.has(sub.id)) return;

            const ov = ovMap[sub.id];
            let qty = sub.default_qty;
            let status = 'PENDING';

            if (ov) {
                if (ov.action === 'SKIP' || ov.action === 'PAUSE') {
                    qty = 0;
                    status = 'SKIPPED';
                } else if (ov.new_qty !== null) {
                    qty = ov.new_qty;
                }
            }

            // Logic for different schedule types (DAILY, WEEKDAYS, etc.)
            // For now, focusing on basic DAILY as a foundation
            if (qty > 0 || status === 'SKIPPED') {
                insertStmt.run(
                    sub.id,
                    sub.customer_id,
                    sub.product_id,
                    sub.shift || 'MORNING',
                    dateStr,
                    qty,
                    status
                );
                created++;
            }
        });
    });

    transaction();
    console.log(`[GENERATOR] Created ${created} records for ${dateStr}.`);
    return created;
}

/**
 * Auto-run for Today and Tomorrow
 */
function runDailyGeneration() {
    const today = new Date().toISOString().slice(0, 10);
    const tomorrowDate = new Date();
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrow = tomorrowDate.toISOString().slice(0, 10);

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
