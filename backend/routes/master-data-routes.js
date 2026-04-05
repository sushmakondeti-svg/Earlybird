'use strict';

/**
 * Master Data Routes
 * Extracted from serve-local-v7.js to improve maintainability.
 *
 * Covers:
 *   Products  — GET /api/products, GET /api/products/active, POST /api/products, PUT /api/products/:id
 *   Areas     — GET/POST /api/areas, PUT/DELETE /api/areas/:id
 *   SubAreas  — POST /api/subareas, GET /api/subareas
 *   Users     — GET/POST /api/users, GET /api/users/me, GET /api/users/role,
 *               PUT /api/users/:email, GET /api/users/delivery, GET /api/users/marketing
 *   Config    — GET/PUT /api/config, GET/PUT /api/config/:key
 *   Admin     — GET /api/admin/init-data
 */

function registerMasterDataRoutes({
    app,
    db,
    requireAdmin,
    requireAuth,
    requireRoles,
    getScopedAreaIds,
    appendScopedAreaCondition,
    idGenerator,
    ensureSubAreaRecord,
    syncAreaSubAreas,
    normalizeSubAreaList
}) {
    if (!app || !db) {
        throw new Error('registerMasterDataRoutes requires app and db');
    }

    // ── PRODUCTS ──────────────────────────────────────────────────

    app.get('/api/products', async (req, res) => {
        try {
            const products = await db.allAsync('SELECT * FROM products');
            res.json(products.map(p => ({ ...p, productId: p.product_id })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/products/active', async (req, res) => {
        try {
            const products = await db.allAsync(`
                SELECT *
                FROM products
                WHERE upper(COALESCE(status, 'ACTIVE')) = 'ACTIVE'
                ORDER BY name ASC
            `);
            res.json(products.map(p => ({ ...p, productId: p.product_id })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/products', requireRoles(['ADMIN']), async (req, res) => {
        try {
            const { productId: requestedProductIdRaw, name, unit, price, category, status } = req.body || {};
            if (!name) return res.status(400).json({ error: 'name is required' });
            const requestedProductId = String(requestedProductIdRaw || '').trim();
            const productId = requestedProductId || await idGenerator.nextProductId();
            const exists = await db.getAsync('SELECT id FROM products WHERE product_id = ?', [productId]);
            if (exists) return res.status(400).json({ error: 'Product ID exists' });

            await db.runAsync(`
                INSERT INTO products (product_id, name, unit, price, status, category)
                VALUES (?, ?, ?, ?, ?, ?)
            `, [productId,
                name,
                unit || null,
                Number(price || 0),
                String(status || 'ACTIVE').toUpperCase(),
                category || 'General']);
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/products/:id', requireRoles(['ADMIN']), async (req, res) => {
        try {
            const { name, unit, price, status, category } = req.body;
            const p = await db.getAsync('SELECT id FROM products WHERE product_id = ?', [req.params.id]);
            if (!p) return res.status(404).json({ error: 'Product not found' });

            await db.runAsync(`
                UPDATE products
                SET
                    name = COALESCE(?, name),
                    unit = COALESCE(?, unit),
                    price = CASE WHEN ? IS NULL THEN price ELSE ? END,
                    status = COALESCE(?, status),
                    category = COALESCE(?, category)
                WHERE id = ?
            `, [name || null,
            unit || null,
            price === undefined ? null : 1,
            price === undefined ? null : Number(price),
            status ? String(status).toUpperCase() : null,
            category || null,
            p.id]);
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── AREAS ─────────────────────────────────────────────────────

    app.get('/api/areas', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY', 'MARKETING']), async (req, res) => {
        try {
            const areaIds = getScopedAreaIds(req);
            let query = 'SELECT * FROM areas';
            if (Array.isArray(areaIds)) {
                if (!areaIds.length) return res.json([]);
                query += ` WHERE id IN (${areaIds.join(',')})`;
            }
            const areas = await db.allAsync(query);
            const areaPks = areas.map((a) => a.id);
            const byArea = new Map();
            if (areaPks.length) {
                const subRows = await db.allAsync(`
                    SELECT area_id as areaPk, sub_area_id as subAreaId, name
                    FROM sub_areas
                    WHERE area_id IN (${areaPks.join(',')})
                    ORDER BY name ASC
                `);
                subRows.forEach((row) => {
                    if (!byArea.has(row.areaPk)) byArea.set(row.areaPk, []);
                    byArea.get(row.areaPk).push({ subAreaId: row.subAreaId, name: row.name });
                });
            }
            res.json(areas.map(a => {
                const items = byArea.get(a.id) || [];
                return {
                    ...a,
                    areaId: a.area_id,
                    subAreas: items.map((it) => it.name),
                    subAreaItems: items
                };
            }));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/areas', requireRoles(['ADMIN']), async (req, res) => {
        try {
            const { areaId: requestedAreaIdRaw, name, shifts, subAreas } = req.body || {};
            if (!name) return res.status(400).json({ error: 'name is required' });
            const requestedAreaId = String(requestedAreaIdRaw || '').trim();
            const areaId = requestedAreaId || await idGenerator.nextAreaId();
            const exists = await db.getAsync('SELECT id FROM areas WHERE area_id = ?', [areaId]);
            if (exists) return res.status(400).json({ error: 'Area ID exists' });

            const result = await db.runAsync('INSERT INTO areas (area_id, name, shifts) VALUES (?, ?, ?)',
                [areaId, name, shifts ? JSON.stringify(shifts) : null]);
            const areaPk = Number(result.lastInsertRowid || 0);
            if (areaPk) {
                await syncAreaSubAreas(areaPk, areaId, subAreas);
            }
            res.json({ success: true, areaId, subAreas: normalizeSubAreaList(subAreas) });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/areas/:id', requireRoles(['ADMIN']), async (req, res) => {
        try {
            const { name, shifts, subAreas } = req.body;
            const area = await db.getAsync('SELECT id, area_id as areaId FROM areas WHERE area_id = ?', [req.params.id]);
            if (!area) return res.status(404).json({ error: 'Area not found' });

            await db.runAsync(`
                UPDATE areas
                SET
                    name = COALESCE(?, name),
                    shifts = CASE WHEN ? IS NULL THEN shifts ELSE ? END
                WHERE id = ?
            `, [name || null, shifts === undefined ? null : 1, shifts ? JSON.stringify(shifts) : null, area.id]);
            await syncAreaSubAreas(area.id, area.areaId, subAreas);
            res.json({ success: true, areaId: area.areaId, subAreas: normalizeSubAreaList(subAreas) });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.delete('/api/areas/:id', requireAdmin, async (req, res) => {
        try {
            const info = await db.runAsync('DELETE FROM areas WHERE area_id = ?', [String(req.params.id)]);
            if (!info.changes) return res.status(404).json({ error: 'Area not found' });
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── SUBAREAS ──────────────────────────────────────────────────

    app.post('/api/subareas', requireAdmin, async (req, res) => {
        try {
            const areaId = String(req.body?.areaId || '').trim();
            const name = String(req.body?.name || req.body?.subAreaName || '').trim();
            if (!areaId || !name) return res.status(400).json({ error: 'areaId and name are required' });
            const area = await db.getAsync('SELECT id FROM areas WHERE area_id = ?', [areaId]);
            if (!area) return res.status(404).json({ error: 'Area not found' });

            const created = await ensureSubAreaRecord(area.id, areaId, name);
            const subAreaId = created?.subAreaId || await idGenerator.nextSubAreaId();

            res.json({
                subAreaId,
                areaId,
                name: created?.name || name,
                createdAt: new Date().toISOString()
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/subareas', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY', 'MARKETING']), async (req, res) => {
        try {
            const areaId = req.query.areaId ? String(req.query.areaId) : '';
            const conditions = [];
            const values = [];
            if (areaId) {
                conditions.push('a.area_id = ?');
                values.push(areaId);
            }
            appendScopedAreaCondition(req, conditions, 'a.id');
            const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
            const rows = await db.allAsync(`
                SELECT
                    sa.sub_area_id as subAreaId,
                    a.area_id as areaId,
                    sa.name,
                    sa.created_at as createdAt
                FROM sub_areas sa
                JOIN areas a ON sa.area_id = a.id
                ${where}
                ORDER BY a.area_id ASC, sa.name ASC
            `, [...values]);
            res.json(rows);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── USERS ─────────────────────────────────────────────────────

    app.get('/api/users', requireAdmin, async (req, res) => {
        try {
            const userRows = await db.allAsync(`
                SELECT uid, email, role, active
                FROM users
                ORDER BY email ASC
            `);
            res.json(userRows.map(u => ({ ...u, status: u.active ? 'ACTIVE' : 'INACTIVE' })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/users/me', requireAuth, async (req, res) => {
        try {
            const email = String(req.user?.email || '').toLowerCase();
            const row = await db.getAsync(`
                SELECT uid, email, name, role, active
                FROM users
                WHERE lower(email) = ?
                LIMIT 1
            `, [email]);

            const merged = {
                uid: row?.uid || req.user?.uid || null,
                email: row?.email || req.user?.email || null,
                name: row?.name || req.user?.name || '',
                role: String(row?.role || req.user?.role || 'CUSTOMER').toUpperCase(),
                active: row ? !!row.active : true
            };
            res.json({ ...merged, status: merged.active ? 'ACTIVE' : 'INACTIVE' });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/users/role', requireAuth, async (req, res) => {
        try {
            const email = String(req.user?.email || '').toLowerCase();
            const row = await db.getAsync('SELECT role FROM users WHERE lower(email) = ? LIMIT 1', [email]);
            const role = String(row?.role || req.user?.role || 'CUSTOMER').toUpperCase();
            res.json({ role });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/users/delivery', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const rows = await db.allAsync(`
                SELECT uid, email, name, role, active
                FROM users
                WHERE role = 'DELIVERY' AND active = 1
                ORDER BY email ASC
            `);
            res.json(rows.map(u => ({ ...u, status: u.active ? 'ACTIVE' : 'INACTIVE' })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/users/marketing', requireAdmin, async (req, res) => {
        try {
            const rows = await db.allAsync(`
                SELECT uid, email, name, role, active
                FROM users
                WHERE role = 'MARKETING' AND active = 1
                ORDER BY email ASC
            `);
            res.json(rows.map(u => ({ ...u, status: u.active ? 'ACTIVE' : 'INACTIVE' })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/users', requireAdmin, async (req, res) => {
        try {
            const { email, name, role, uid, status } = req.body;
            if (!email) return res.status(400).json({ error: 'email is required' });
            const exists = await db.getAsync('SELECT id FROM users WHERE email = ?', [email]);
            if (exists) return res.status(400).json({ error: 'User email exists' });

            await db.runAsync(`
                INSERT INTO users (uid, email, name, role, active)
                VALUES (?, ?, ?, ?, ?)
            `, [uid || null,
                email,
            name || null,
            String(role || 'CUSTOMER').toUpperCase(),
            String(status || 'ACTIVE').toUpperCase() === 'ACTIVE' ? 1 : 0]);
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/users/:email', requireAdmin, async (req, res) => {
        try {
            const { name, role, status } = req.body;
            const user = await db.getAsync('SELECT id FROM users WHERE email = ?', [req.params.email]);
            if (!user) return res.status(404).json({ error: 'User not found' });

            await db.runAsync(`
                UPDATE users
                SET
                    name = COALESCE(?, name),
                    role = COALESCE(?, role),
                    active = CASE
                        WHEN ? IS NULL THEN active
                        WHEN upper(?) = 'ACTIVE' THEN 1
                        ELSE 0
                    END
                WHERE id = ?
            `, [name || null,
            role ? String(role).toUpperCase() : null,
            status || null,
            status || '',
            user.id]);
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── CONFIG ─────────────────────────────────────────────────────

    app.get('/api/config', requireAdmin, async (req, res) => {
        try {
            const rows = await db.allAsync('SELECT key, value FROM config');
            const cfg = {};
            rows.forEach(r => {
                try {
                    cfg[r.key] = r.value ? JSON.parse(r.value) : null;
                } catch (_e) {
                    cfg[r.key] = r.value;
                }
            });
            res.json(cfg);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // Bulk upsert config values
    app.put('/api/config', requireAdmin, async (req, res) => {
        try {
            const payload = (req.body && typeof req.body === 'object' && !Array.isArray(req.body))
                ? req.body
                : {};
            const entries = Object.entries(payload).filter(([key]) => String(key || '').trim().length > 0);
            await db.transactionAsync(async (tx) => {
                for (const [key, value] of entries) {
                    const textValue = typeof value === 'string' ? value : JSON.stringify(value);
                    await db.runAsync(`
                        INSERT INTO config (key, value, updated_at)
                        VALUES (?, ?, CURRENT_TIMESTAMP)
                        ON CONFLICT(key) DO UPDATE SET
                            value = excluded.value,
                            updated_at = CURRENT_TIMESTAMP
                    `, [String(key), textValue], tx);
                }
            });
            res.json({ success: true, updated: entries.length });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/config/:key', requireAdmin, async (req, res) => {
        try {
            const row = await db.getAsync('SELECT value FROM config WHERE key = ?', [req.params.key]);
            let value = null;
            if (row && row.value !== null && row.value !== undefined) {
                try {
                    value = JSON.parse(row.value);
                } catch (_e) {
                    value = row.value;
                }
            }
            res.json({ key: req.params.key, value });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/config/:key', requireAdmin, async (req, res) => {
        try {
            const payload = req.body?.value;
            const asText = typeof payload === 'string' ? payload : JSON.stringify(payload);
            await db.runAsync(`
                INSERT INTO config (key, value, updated_at)
                VALUES (?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(key) DO UPDATE SET
                    value = excluded.value,
                    updated_at = CURRENT_TIMESTAMP
            `, [req.params.key, asText]);
            res.json({ success: true, key: req.params.key, value: payload });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── ADMIN INIT DATA ───────────────────────────────────────────

    app.get('/api/admin/init-data', requireAdmin, async (req, res) => {
        try {
            const customersRow = await db.getAsync('SELECT COUNT(*) as c FROM customers');
            const subscriptionsRow = await db.getAsync('SELECT COUNT(*) as c FROM subscriptions');
            const productsRow = await db.getAsync('SELECT COUNT(*) as c FROM products');
            const areasRow = await db.getAsync('SELECT COUNT(*) as c FROM areas');
            const usersRow = await db.getAsync('SELECT COUNT(*) as c FROM users');
            const deliveryUsersRow = await db.getAsync(`SELECT COUNT(*) as c FROM users WHERE role = 'DELIVERY' AND active = 1`);
            res.json({
                customers: customersRow?.c || 0,
                subscriptions: subscriptionsRow?.c || 0,
                products: productsRow?.c || 0,
                areas: areasRow?.c || 0,
                users: usersRow?.c || 0,
                deliveryUsers: deliveryUsersRow?.c || 0
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerMasterDataRoutes };
