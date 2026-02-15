'use strict';

function escapeRegex(value) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizePrefix(prefix) {
    return String(prefix || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

function nextId(db, { table, column, prefix, pad = 3 }) {
    const safePrefix = normalizePrefix(prefix);
    const rows = db.prepare(`SELECT ${column} as id FROM ${table} WHERE ${column} LIKE ?`).all(`${safePrefix}%`);
    const pattern = new RegExp(`^${escapeRegex(safePrefix)}(\\d+)$`, 'i');
    let max = 0;

    rows.forEach((row) => {
        const raw = String(row?.id || '').trim();
        const match = raw.match(pattern);
        if (!match) return;
        const parsed = Number(match[1]);
        if (Number.isFinite(parsed) && parsed > max) max = parsed;
    });

    const next = max + 1;
    const width = Math.max(Number(pad) || 3, String(next).length);
    return `${safePrefix}${String(next).padStart(width, '0')}`;
}

function createIdGenerator(db) {
    return {
        nextAreaId: () => nextId(db, { table: 'areas', column: 'area_id', prefix: 'AREA', pad: 3 }),
        nextSubAreaId: () => nextId(db, { table: 'sub_areas', column: 'sub_area_id', prefix: 'SUBAREA', pad: 3 }),
        nextProductId: () => nextId(db, { table: 'products', column: 'product_id', prefix: 'PROD', pad: 3 }),
        nextCustomerId: () => nextId(db, { table: 'customers', column: 'customer_id', prefix: 'CUST', pad: 3 }),
        nextSubscriptionId: () => nextId(db, { table: 'subscriptions', column: 'sub_id', prefix: 'SUB', pad: 3 }),
        nextSupplierId: () => nextId(db, { table: 'suppliers', column: 'supplier_id', prefix: 'SUP', pad: 3 }),
        nextTemplateId: () => nextId(db, { table: 'subscription_templates', column: 'template_id', prefix: 'STPL', pad: 3 })
    };
}

module.exports = { createIdGenerator };
