'use strict';
const { ensureCustomerQrProfileByPk } = require('../services/customer-qr-service');
const { isDeliveryRole } = require('../services/auth-runtime-utils');

/**
 * Customer Routes Module
 * Extracted from serve-local-v7.js to improve maintainability.
 * 
 * Covers: GET/POST/PUT/DELETE /api/customers and sub-resources
 *   - List, Detail, Create, Update, Delete
 *   - Overdue, Ledger, Location, Photo
 *   - Mine (scoped), Preferences, Clear-all
 */

function registerCustomerRoutes({
    app,
    db,
    requireAdmin,
    requireAuth,
    requireRoles,
    resolveScopedCustomer,
    appendScopedAreaCondition,
    resolveAccessibleCustomerForPreferences,
    mapCustomerPreferencesRow,
    normalizeCustomerPreferencesPatch,
    ensureSubAreaRecord
}) {
    if (!app || !db) {
        throw new Error('registerCustomerRoutes requires app and db');
    }

    // ── LIST ──────────────────────────────────────────────────────
    app.get('/api/customers', async (req, res) => {
        try {
            const result = await req.db.getCustomers(req.query);
            res.json(result);
        } catch (e) {
            console.error('Customer Fetch Error:', e);
            res.status(500).json({ error: 'Failed to fetch customers' });
        }
    });

    // ── OVERDUE (must be before /:id) ────────────────────────────
    app.get('/api/customers/overdue', async (req, res) => {
        try {
            const minDaysCandidate = Number(req.query?.minDays ?? req.query?.overdueDays ?? 40);
            const minDays = Number.isFinite(minDaysCandidate) ? Math.max(0, Math.round(minDaysCandidate)) : 40;
            const result = await req.db.getOverdueCustomers({ minDays });
            res.json(result);
        } catch (e) {
            console.error('Overdue Fetch Error:', e);
            res.status(500).json({ error: 'Failed to fetch overdue customers' });
        }
    });

    // ── MINE (scoped to logged-in user) ──────────────────────────
    app.get('/api/customers/mine', async (req, res) => {
        try {
            const role = String(req.user?.role || '').toUpperCase();
            const userEmail = String(req.user?.email || '').toLowerCase();
            const conditions = [];
            const values = [];
            if (isDeliveryRole(role)) {
                conditions.push('lower(du.email) = ?');
                values.push(userEmail);
            } else if (role === 'MARKETING') {
                conditions.push('lower(c.marketing_by) = ?');
                values.push(userEmail);
            } else if (role === 'CUSTOMER' && userEmail) {
                conditions.push('(lower(c.email) = ? OR c.mobile = ?)');
                values.push(userEmail, userEmail);
            }
            appendScopedAreaCondition(req, conditions, 'c.area_id');

            const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
            const rows = await db.allAsync(`
                SELECT
                    c.customer_id as customerId,
                    c.name,
                    c.mobile,
                    c.address,
                    a.area_id as areaId,
                    c.sub_area as subArea,
                    c.marketing_by as marketingBy,
                    c.status,
                    COALESCE(c.balance, 0) as balance
                FROM customers c
                LEFT JOIN users du ON c.delivery_user_id = du.id
                LEFT JOIN areas a ON c.area_id = a.id
                ${where}
                ORDER BY datetime(c.updated_at) DESC, c.id DESC
                LIMIT 50
            `, [...values]);
            res.json(rows.map(r => ({ ...r, balance: Number(r.balance || 0) })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── DETAIL ────────────────────────────────────────────────────
    app.get('/api/customers/:id', requireAuth, async (req, res) => {
        try {
            const role = String(req.user?.role || '').toUpperCase();
            const email = String(req.user?.email || '').toLowerCase();
            const scopedCustomer = resolveScopedCustomer(req, req.params.id);
            if (!scopedCustomer) return res.status(404).json({ error: 'Not found' });

            const conditions = ['c.id = ?'];
            const values = [scopedCustomer.id];

            if (isDeliveryRole(role)) {
                conditions.push('lower(du.email) = ?');
                values.push(email);
            } else if (role === 'MARKETING') {
                conditions.push('lower(c.marketing_by) = ?');
                values.push(email);
            }

            const customer = await db.getAsync(`
                SELECT
                    c.id as customerPk,
                    c.customer_id as customerId,
                    c.name,
                    c.mobile,
                    c.address,
                    a.area_id as areaId,
                    c.sub_area as subArea,
                    du.email as deliveryUserId,
                    c.marketing_by as marketingBy,
                    c.payment_mode as paymentMode,
                    c.status,
                    COALESCE(c.prev_balance, 0) as prevBalance,
                    COALESCE(c.balance, 0) as balance,
                    c.lat,
                    c.lng,
                    c.house_photo_url as housePhotoUrl,
                    c.email,
                    c.created_at as createdAt,
                    c.updated_at as updatedAt
                FROM customers c
                LEFT JOIN areas a ON c.area_id = a.id
                LEFT JOIN users du ON c.delivery_user_id = du.id
                WHERE ${conditions.join(' AND ')}
                LIMIT 1
            `, [...values]);

            if (!customer) return res.status(404).json({ error: 'Not found' });

            const subscriptions = (await db.allAsync(`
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
                    s.price,
                    s.deleted_at as deletedAt,
                    s.deleted_by as deletedBy
                FROM subscriptions s
                JOIN customers c ON s.customer_id = c.id
                LEFT JOIN products p ON s.product_id = p.id
                WHERE c.id = ?
                ORDER BY s.id DESC
            `, [scopedCustomer.id])).map(s => ({
                ...s,
                qty: Number(s.qty || 0),
                price: Number(s.price || 0),
                deletedAt: s.deletedAt || null,
                deletedBy: s.deletedBy || null
            }));

            res.json({
                ...customer,
                prevBalance: Number(customer.prevBalance || 0),
                balance: Number(customer.balance || 0),
                lat: customer.lat === null ? null : Number(customer.lat),
                lng: customer.lng === null ? null : Number(customer.lng),
                subscriptions
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── CREATE ─────────────────────────────────────────────────────
    app.post('/api/customers', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const result = await req.db.createCustomer(req.body);
            res.json(result);
        } catch (e) {
            console.error('Create Customer Error:', e);
            res.status(500).json({ error: 'Failed to create customer: ' + e.message });
        }
    });

    // ── UPDATE ─────────────────────────────────────────────────────
    app.put('/api/customers/:id', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const role = String(req.user?.role || '').toUpperCase();
            const email = String(req.user?.email || '').toLowerCase();
            const accessConditions = ['c.customer_id = ?'];
            const accessValues = [String(req.params.id)];

            if (role === 'MARKETING') {
                accessConditions.push('lower(c.marketing_by) = ?');
                accessValues.push(email);
            }

            const existing = await db.getAsync(`
                SELECT c.id
                FROM customers c
                LEFT JOIN users du ON c.delivery_user_id = du.id
                WHERE ${accessConditions.join(' AND ')}
                LIMIT 1
            `, [...accessValues]);
            if (!existing) return res.status(404).json({ error: 'Not found' });

            const sets = [];
            const values = [];
            const body = req.body || {};

            if (body.name !== undefined) { sets.push('name = ?'); values.push(String(body.name || '').trim()); }
            if (body.mobile !== undefined) { sets.push('mobile = ?'); values.push(String(body.mobile || '').trim()); }
            if (body.address !== undefined) { sets.push('address = ?'); values.push(String(body.address || '').trim()); }
            if (body.subArea !== undefined) { sets.push('sub_area = ?'); values.push(body.subArea ? String(body.subArea).trim() : null); }
            if (body.marketingBy !== undefined) { sets.push('marketing_by = ?'); values.push(body.marketingBy ? String(body.marketingBy).toLowerCase() : null); }
            if (body.paymentMode !== undefined) { sets.push('payment_mode = ?'); values.push(body.paymentMode ? String(body.paymentMode).toUpperCase() : null); }
            if (body.status !== undefined) { sets.push('status = ?'); values.push(body.status ? String(body.status).toUpperCase() : 'ACTIVE'); }
            if (body.prevBalance !== undefined || body.initialBalance !== undefined) {
                sets.push('prev_balance = ?');
                values.push(Number(body.prevBalance ?? body.initialBalance ?? 0));
            }
            if (body.balance !== undefined) { sets.push('balance = ?'); values.push(Number(body.balance || 0)); }
            if (body.lat !== undefined) { sets.push('lat = ?'); values.push(body.lat === null ? null : Number(body.lat)); }
            if (body.lng !== undefined) { sets.push('lng = ?'); values.push(body.lng === null ? null : Number(body.lng)); }
            if (body.housePhotoUrl !== undefined) { sets.push('house_photo_url = ?'); values.push(body.housePhotoUrl ? String(body.housePhotoUrl) : null); }
            if (body.email !== undefined) { sets.push('email = ?'); values.push(body.email ? String(body.email).toLowerCase() : null); }

            if (body.areaId !== undefined) {
                let areaPk = null;
                if (body.areaId) {
                    const area = await db.getAsync('SELECT id FROM areas WHERE area_id = ?', [String(body.areaId)]);
                    if (!area) return res.status(400).json({ error: 'Invalid areaId' });
                    areaPk = area.id;
                }
                sets.push('area_id = ?');
                values.push(areaPk);
            }

            if (body.deliveryUserId !== undefined) {
                let deliveryPk = null;
                if (body.deliveryUserId) {
                    const duser = await db.getAsync(`
                        SELECT id
                        FROM users
                        WHERE email = ? OR uid = ?
                        LIMIT 1
                    `, [String(body.deliveryUserId), String(body.deliveryUserId)]);
                    if (!duser) return res.status(400).json({ error: 'Invalid deliveryUserId' });
                    deliveryPk = duser.id;
                }
                sets.push('delivery_user_id = ?');
                values.push(deliveryPk);
            }

            if (!sets.length) {
                return res.status(400).json({ error: 'No valid fields to update' });
            }

            if (body.subArea !== undefined && body.subArea) {
                const explicitAreaPk = body.areaId
                    ? (await db.getAsync('SELECT id FROM areas WHERE area_id = ?', [String(body.areaId)])?.id || null)
                    : null;
                const currentAreaPk = await db.getAsync('SELECT area_id as areaPk FROM customers WHERE id = ?', [existing.id])?.areaPk || null;
                const effectiveAreaPk = explicitAreaPk || currentAreaPk;
                if (effectiveAreaPk) {
                    const effectiveAreaId = await db.getAsync('SELECT area_id FROM areas WHERE id = ?', [effectiveAreaPk])?.area_id || null;
                    if (effectiveAreaId) {
                        await ensureSubAreaRecord(effectiveAreaPk, effectiveAreaId, String(body.subArea).trim());
                    }
                }
            }

            sets.push('updated_at = CURRENT_TIMESTAMP');
            values.push(existing.id);
            await db.runAsync(`UPDATE customers SET ${sets.join(', ')} WHERE id = ?`, [...values]);

            const updated = await db.getAsync(`
                SELECT
                    c.customer_id as customerId,
                    c.name,
                    c.mobile,
                    c.address,
                    a.area_id as areaId,
                    c.sub_area as subArea,
                    du.email as deliveryUserId,
                    c.marketing_by as marketingBy,
                    c.payment_mode as paymentMode,
                    c.status,
                    COALESCE(c.prev_balance, 0) as prevBalance,
                    COALESCE(c.balance, 0) as balance,
                    c.lat,
                    c.lng,
                    c.house_photo_url as housePhotoUrl,
                    c.email,
                    c.created_at as createdAt,
                    c.updated_at as updatedAt
                FROM customers c
                LEFT JOIN areas a ON c.area_id = a.id
                LEFT JOIN users du ON c.delivery_user_id = du.id
                WHERE c.id = ?
            `, [existing.id]);

            let qrProfile = null;
            try {
                qrProfile = ensureCustomerQrProfileByPk(db, Number(existing.id || 0));
            } catch (qrError) {
                console.error('[QR] customer profile ensure failed after update:', qrError?.message || qrError);
            }

            res.json({
                ...updated,
                prevBalance: Number(updated.prevBalance || 0),
                balance: Number(updated.balance || 0),
                lat: updated.lat === null ? null : Number(updated.lat),
                lng: updated.lng === null ? null : Number(updated.lng),
                qrProfile
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── DELETE ──────────────────────────────────────────────────────
    app.delete('/api/customers/:id', requireAdmin, async (req, res) => {
        try {
            const customer = await db.getAsync('SELECT id FROM customers WHERE customer_id = ?', [String(req.params.id)]);
            if (!customer) return res.status(404).json({ error: 'Not found' });

            await db.transactionAsync(async (tx) => {
                await db.runAsync('DELETE FROM requests WHERE customer_id = ?', [customer.id], tx);
                await db.runAsync('DELETE FROM change_requests WHERE customer_id = ?', [customer.id], tx);
                await db.runAsync('DELETE FROM portal_orders WHERE customer_id = ?', [customer.id], tx);
                await db.runAsync('DELETE FROM customers WHERE id = ?', [customer.id], tx);
            });

            res.json({ success: true, message: 'Customer and related data deleted' });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── LEDGER ─────────────────────────────────────────────────────
    app.get('/api/customers/:id/ledger', async (req, res) => {
        try {
            const payments = await req.db.getCustomerLedger(req.params.id);
            res.json(payments);
        } catch (e) {
            console.error('Ledger Fetch Error:', e);
            res.status(500).json({ error: 'Failed to fetch ledger' });
        }
    });

    // ── SAVE LOCATION ──────────────────────────────────────────────
    app.put('/api/customers/:id/location', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY']), async (req, res) => {
        try {
            const customer = resolveScopedCustomer(req, req.params.id);
            if (!customer) return res.status(404).json({ error: 'Not found' });

            const info = await db.runAsync(`
                UPDATE customers
                SET lat = ?, lng = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `, [req.body.lat === null ? null : Number(req.body.lat),
            req.body.lng === null ? null : Number(req.body.lng),
            customer.id]);
            if (!info.changes) return res.status(404).json({ error: 'Not found' });
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── GET LOCATION ───────────────────────────────────────────────
    app.get('/api/customers/:id/location', async (req, res) => {
        try {
            const scopedCustomer = resolveScopedCustomer(req, req.params.id);
            if (!scopedCustomer) return res.status(404).json({ error: 'Not found' });

            const cust = await db.getAsync(`
                SELECT customer_id as customerId, lat, lng
                FROM customers
                WHERE id = ?
                LIMIT 1
            `, [scopedCustomer.id]);
            if (!cust) return res.status(404).json({ error: 'Not found' });
            res.json({
                customerId: cust.customerId,
                lat: cust.lat === null ? 17.385 : Number(cust.lat),
                lng: cust.lng === null ? 78.4867 : Number(cust.lng)
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── UPLOAD PHOTO ───────────────────────────────────────────────
    app.post('/api/customers/:id/photo', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY', 'CUSTOMER']), async (req, res) => {
        try {
            const scopedCustomer = resolveScopedCustomer(req, req.params.id);
            if (!scopedCustomer) return res.status(404).json({ error: 'Not found' });

            const photoUrl = req.body.photoUrl || req.body.photoData || 'https://placeholder.com/house.jpg';
            const info = await db.runAsync(`
                UPDATE customers
                SET house_photo_url = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `, [String(photoUrl), scopedCustomer.id]);
            if (!info.changes) return res.status(404).json({ error: 'Not found' });
            res.json({ success: true, photoId: `PH${Date.now()}`, photoUrl: String(photoUrl) });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── GET PREFERENCES ────────────────────────────────────────────
    app.get('/api/customers/:id/preferences', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY', 'CUSTOMER']), async (req, res) => {
        try {
            const scopedCustomer = await resolveAccessibleCustomerForPreferences(req, req.params.id);
            if (!scopedCustomer) return res.status(404).json({ error: 'Not found' });

            const row = await db.getAsync(`
                SELECT
                    family_size,
                    diet_type,
                    allergies_json,
                    taste_notes,
                    preferred_shift,
                    preferred_products_json,
                    contact_numbers_json,
                    updated_by,
                    created_at,
                    updated_at
                FROM customer_preferences
                WHERE customer_id = ?
                LIMIT 1
            `, [scopedCustomer.id]);

            res.json(mapCustomerPreferencesRow(row || null, req.params.id));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── UPDATE PREFERENCES ─────────────────────────────────────────
    app.put('/api/customers/:id/preferences', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY', 'CUSTOMER']), async (req, res) => {
        try {
            const scopedCustomer = await resolveAccessibleCustomerForPreferences(req, req.params.id);
            if (!scopedCustomer) return res.status(404).json({ error: 'Not found' });

            const patch = normalizeCustomerPreferencesPatch(req.body || {});
            if (!Object.keys(patch).length) {
                return res.json({ ok: true, noChanges: true });
            }

            const currentRow = await db.getAsync(`
                SELECT
                    family_size,
                    diet_type,
                    allergies_json,
                    taste_notes,
                    preferred_shift,
                    preferred_products_json,
                    contact_numbers_json,
                    updated_by,
                    created_at,
                    updated_at
                FROM customer_preferences
                WHERE customer_id = ?
                LIMIT 1
            `, [scopedCustomer.id]);
            const current = mapCustomerPreferencesRow(currentRow || null, req.params.id);
            const next = {
                familySize: patch.familySize !== undefined ? patch.familySize : current.familySize,
                dietType: patch.dietType !== undefined ? patch.dietType : current.dietType,
                allergies: patch.allergies !== undefined ? patch.allergies : current.allergies,
                tasteNotes: patch.tasteNotes !== undefined ? patch.tasteNotes : current.tasteNotes,
                preferredShift: patch.preferredShift !== undefined ? patch.preferredShift : current.preferredShift,
                preferredProducts: patch.preferredProducts !== undefined ? patch.preferredProducts : current.preferredProducts,
                contactNumbers: patch.contactNumbers !== undefined ? patch.contactNumbers : current.contactNumbers
            };
            const updatedBy = String(req.user?.email || req.user?.role || 'SYSTEM');

            await db.runAsync(`
                INSERT INTO customer_preferences (
                    customer_id,
                    family_size,
                    diet_type,
                    allergies_json,
                    taste_notes,
                    preferred_shift,
                    preferred_products_json,
                    contact_numbers_json,
                    updated_by,
                    created_at,
                    updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                ON CONFLICT(customer_id) DO UPDATE SET
                    family_size = excluded.family_size,
                    diet_type = excluded.diet_type,
                    allergies_json = excluded.allergies_json,
                    taste_notes = excluded.taste_notes,
                    preferred_shift = excluded.preferred_shift,
                    preferred_products_json = excluded.preferred_products_json,
                    contact_numbers_json = excluded.contact_numbers_json,
                    updated_by = excluded.updated_by,
                    updated_at = CURRENT_TIMESTAMP
            `, [scopedCustomer.id,
            next.familySize,
            next.dietType,
            JSON.stringify(next.allergies || []),
            next.tasteNotes || '',
            next.preferredShift,
            JSON.stringify(next.preferredProducts || []),
            JSON.stringify(next.contactNumbers || []),
                updatedBy]);

            const updatedRow = await db.getAsync(`
                SELECT
                    family_size,
                    diet_type,
                    allergies_json,
                    taste_notes,
                    preferred_shift,
                    preferred_products_json,
                    contact_numbers_json,
                    updated_by,
                    created_at,
                    updated_at
                FROM customer_preferences
                WHERE customer_id = ?
                LIMIT 1
            `, [scopedCustomer.id]);

            res.json(mapCustomerPreferencesRow(updatedRow || null, req.params.id));
        } catch (e) {
            res.status(e.statusCode || 500).json({ error: e.message });
        }
    });

    // ── CLEAR ALL (destructive, admin only) ────────────────────────
    app.delete('/api/customers/clear-all', requireAdmin, async (req, res) => {
        try {
            const countRow = await db.getAsync('SELECT COUNT(*) as c FROM customers');
            const count = Number(countRow?.c || 0);
            await db.transactionAsync(async (tx) => {
                await db.runAsync('DELETE FROM calendar_overrides', [], tx);
                await db.runAsync('DELETE FROM deliveries', [], tx);
                await db.runAsync('DELETE FROM subscriptions', [], tx);
                await db.runAsync('DELETE FROM payments', [], tx);
                await db.runAsync('DELETE FROM bills', [], tx);
                await db.runAsync('DELETE FROM requests', [], tx);
                await db.runAsync('DELETE FROM change_requests', [], tx);
                await db.runAsync('DELETE FROM portal_orders', [], tx);
                await db.runAsync('DELETE FROM customers', [], tx);
            });
            res.json({ success: true, clearedCustomers: Number(count || 0) });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerCustomerRoutes };
