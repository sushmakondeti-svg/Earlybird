'use strict';

/**
 * Subscription Routes
 * Extracted from serve-local-v7.js to improve maintainability.
 *
 * Covers:
 *   GET  /api/subscriptions                       — list
 *   POST /api/subscriptions                       — create
 *   PUT  /api/subscriptions/:id/status            — change status
 *   PUT  /api/subscriptions/:id                   — update (qty/product)
 *   GET  /api/subscriptions/templates             — list templates
 *   POST /api/subscriptions/templates/apply       — apply template to customer
 *   POST /api/subscriptions/:id/override          — upsert day override
 *   DELETE /api/subscriptions/:id/override/:date  — delete day override
 *   PUT  /api/subscriptions/:id/day-qty           — set day qty
 *   POST /api/subscriptions/:id/cost-impact       — compute cost impact
 *   POST /api/marketing/onboard                   — onboard new customer with subscriptions
 */

function registerSubscriptionRoutes({
    app,
    db,
    requireAuth,
    requireAdmin,
    requireRoles,
    subscriptionService,
    idGenerator,
    appendScopedAreaCondition,
    resolveScopedSubscription,
    resolveScopedCustomer,
    ensureSubAreaRecord,
    normalizeCustomerPreferencesPatch,
    sendError
}) {
    if (!app || !db) {
        throw new Error('registerSubscriptionRoutes requires app and db');
    }

    // ── SHARED HELPERS (template bundle logic) ────────────────────

    const DEFAULT_SUBSCRIPTION_TEMPLATES = [
        {
            id: 'T1',
            templateId: 'T1',
            name: 'Daily 1L',
            description: '',
            productId: 'P1',
            qty: 1,
            pattern: 'DAILY',
            items: [{ productId: 'P1', productName: 'P1', defaultQty: 1, shift: 'MORNING', pattern: 'DAILY', sortOrder: 0 }]
        },
        {
            id: 'T2',
            templateId: 'T2',
            name: 'Alternate Day 500ml',
            description: '',
            productId: 'P2',
            qty: 0.5,
            pattern: 'ALTERNATE',
            items: [{ productId: 'P2', productName: 'P2', defaultQty: 0.5, shift: 'MORNING', pattern: 'ALTERNATE', sortOrder: 0 }]
        },
        {
            id: 'T3',
            templateId: 'T3',
            name: 'Weekend Only 1L',
            description: '',
            productId: 'P1',
            qty: 1,
            pattern: 'WEEKEND',
            items: [{ productId: 'P1', productName: 'P1', defaultQty: 1, shift: 'MORNING', pattern: 'WEEKEND', sortOrder: 0 }]
        }
    ];

    function parseProductsJson(payload) {
        if (payload === undefined || payload === null || payload === '') return [];
        if (Array.isArray(payload)) return payload;
        if (typeof payload === 'string') {
            try {
                const parsed = JSON.parse(payload);
                return Array.isArray(parsed) ? parsed : [];
            } catch (_e) {
                const err = new Error('productsJson must be valid JSON array');
                err.statusCode = 400;
                throw err;
            }
        }
        return [];
    }

    function hasTemplateItemPayload(body = {}) {
        return body.items !== undefined
            || body.products !== undefined
            || body.productsJson !== undefined
            || body.productId !== undefined
            || body.qty !== undefined
            || body.pattern !== undefined
            || body.shift !== undefined;
    }

    function collectTemplateItemPayload(body = {}) {
        const items = [];
        if (Array.isArray(body.items)) items.push(...body.items);
        if (Array.isArray(body.products)) items.push(...body.products);
        items.push(...parseProductsJson(body.productsJson));

        if (!items.length && hasTemplateItemPayload(body)) {
            items.push({
                productId: body.productId,
                defaultQty: body.defaultQty !== undefined ? body.defaultQty : body.qty,
                qty: body.qty,
                pattern: body.pattern,
                shift: body.shift
            });
        }
        return items;
    }

    async function normalizeTemplateItems(rawItems = []) {
        if (!Array.isArray(rawItems) || !rawItems.length) return [];
        const items = [];
        for (let idx = 0; idx < rawItems.length; idx += 1) {
            const raw = rawItems[idx];
            const productId = String(raw?.productId || raw?.id || '').trim();
            if (!productId) {
                const err = new Error(`items[${idx}].productId is required`);
                err.statusCode = 400;
                throw err;
            }
            const prod = await db.getAsync(`
                SELECT id, product_id as productId, name
                FROM products
                WHERE product_id = ?
                LIMIT 1
            `, [productId]);
            if (!prod) {
                const err = new Error(`Invalid productId: ${productId}`);
                err.statusCode = 400;
                throw err;
            }

            const qtyRaw = raw?.defaultQty ?? raw?.qty ?? raw?.quantity ?? 1;
            const defaultQty = Number(qtyRaw);
            if (!Number.isFinite(defaultQty) || defaultQty <= 0) {
                const err = new Error(`items[${idx}].defaultQty must be a positive number`);
                err.statusCode = 400;
                throw err;
            }

            const shift = String(raw?.shift || 'MORNING').toUpperCase();
            const pattern = String(raw?.pattern || raw?.schedule || 'DAILY').toUpperCase();
            const sortOrderRaw = Number(raw?.sortOrder);
            const sortOrder = Number.isInteger(sortOrderRaw) ? sortOrderRaw : idx;

            items.push({
                productPk: prod.id,
                productId: prod.productId,
                productName: prod.name || prod.productId,
                defaultQty,
                shift,
                pattern,
                sortOrder
            });
        }
        return items;
    }

    function toTemplateProductsJson(items = []) {
        return JSON.stringify(items.map((item) => ({
            productId: item.productId,
            productName: item.productName || item.productId,
            defaultQty: Number(item.defaultQty || 0),
            shift: String(item.shift || 'MORNING').toUpperCase(),
            pattern: String(item.pattern || 'DAILY').toUpperCase()
        })));
    }

    async function getSubscriptionTemplateBundles() {
        const templates = await db.allAsync(`
            SELECT
                st.id as templatePk,
                st.template_id as templateId,
                st.name,
                COALESCE(st.description, '') as description,
                COALESCE(p.product_id, st.product_ref) as legacyProductId,
                st.qty as legacyQty,
                st.pattern as legacyPattern,
                st.created_at as createdAt,
                st.updated_at as updatedAt
            FROM subscription_templates st
            LEFT JOIN products p ON st.product_id = p.id
            ORDER BY datetime(st.created_at) DESC, st.id DESC
        `);

        if (!templates.length) {
            return DEFAULT_SUBSCRIPTION_TEMPLATES.map((tpl) => ({
                ...tpl,
                productsJson: toTemplateProductsJson(tpl.items),
                createdAt: null,
                updatedAt: null
            }));
        }

        const templatePkList = templates.map((t) => Number(t.templatePk)).filter((n) => Number.isInteger(n) && n > 0);
        const inClause = templatePkList.join(',');
        const itemRows = templatePkList.length
            ? await db.allAsync(`
                SELECT
                    ti.template_pk as templatePk,
                    COALESCE(p.product_id, ti.product_ref) as productId,
                    COALESCE(p.name, ti.product_ref, '') as productName,
                    ti.default_qty as defaultQty,
                    ti.shift,
                    ti.pattern,
                    ti.sort_order as sortOrder
                FROM subscription_template_items ti
                LEFT JOIN products p ON ti.product_id = p.id
                WHERE ti.template_pk IN (${inClause})
                ORDER BY ti.template_pk ASC, ti.sort_order ASC, ti.id ASC
            `)
            : [];

        const byTemplatePk = new Map();
        itemRows.forEach((row) => {
            const key = Number(row.templatePk);
            if (!byTemplatePk.has(key)) byTemplatePk.set(key, []);
            byTemplatePk.get(key).push({
                productId: row.productId || null,
                productName: row.productName || row.productId || '',
                defaultQty: Number(row.defaultQty || 0),
                shift: String(row.shift || 'MORNING').toUpperCase(),
                pattern: String(row.pattern || 'DAILY').toUpperCase(),
                sortOrder: Number(row.sortOrder || 0)
            });
        });

        return templates.map((tpl) => {
            const templatePk = Number(tpl.templatePk);
            const items = byTemplatePk.get(templatePk) || [];
            const fallbackProductId = tpl.legacyProductId ? String(tpl.legacyProductId) : null;
            if (!items.length && fallbackProductId) {
                items.push({
                    productId: fallbackProductId,
                    productName: fallbackProductId,
                    defaultQty: Number(tpl.legacyQty || 0),
                    shift: 'MORNING',
                    pattern: String(tpl.legacyPattern || 'DAILY').toUpperCase(),
                    sortOrder: 0
                });
            }

            const first = items[0] || null;
            return {
                id: tpl.templateId,
                templateId: tpl.templateId,
                name: tpl.name,
                description: tpl.description || '',
                productId: first ? first.productId : fallbackProductId,
                qty: first ? Number(first.defaultQty || 0) : Number(tpl.legacyQty || 0),
                pattern: first ? String(first.pattern || 'DAILY').toUpperCase() : String(tpl.legacyPattern || 'DAILY').toUpperCase(),
                items,
                productsJson: toTemplateProductsJson(items),
                createdAt: tpl.createdAt,
                updatedAt: tpl.updatedAt
            };
        });
    }

    async function getSubscriptionTemplateBundleById(templateId) {
        const target = String(templateId || '').trim();
        if (!target) return null;
        const bundles = await getSubscriptionTemplateBundles();
        return bundles.find((b) => String(b.templateId) === target || String(b.id) === target) || null;
    }

    // ── LIST SUBSCRIPTIONS ────────────────────────────────────────

    app.get('/api/subscriptions', requireAuth, async (req, res) => {
        try {
            const rows = await subscriptionService.listSubscriptions({
                query: req.query,
                applyScope: (conditions) => appendScopedAreaCondition(req, conditions, 'c.area_id')
            });
            res.json(rows);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── CREATE SUBSCRIPTION ───────────────────────────────────────

    app.post('/api/subscriptions', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const result = await req.db.addSubscription(req.body);
            res.json(result);
        } catch (e) {
            console.error('Subscription Create Error:', e);
            res.status(500).json({ error: e.message });
        }
    });

    // ── CHANGE SUBSCRIPTION STATUS ────────────────────────────────

    app.put('/api/subscriptions/:id/status', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const result = await req.db.changeSubscriptionStatus(req.params.id, req.body.status, req.body.reason);
            res.json(result);
        } catch (e) {
            console.error('Sub Status Error:', e);
            res.status(500).json({ error: e.message });
        }
    });

    // ── UPDATE SUBSCRIPTION (qty/product) ─────────────────────────

    app.put('/api/subscriptions/:id', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const sub = resolveScopedSubscription(req, req.params.id);
            if (!sub) return res.status(404).json({ error: 'Subscription not found' });
            const updated = await subscriptionService.updateSubscription({
                subPk: sub.id,
                body: req.body
            });
            res.json(updated);
        } catch (e) {
            sendError(res, e);
        }
    });

    // ── LIST SUBSCRIPTION TEMPLATES ───────────────────────────────

    app.get('/api/subscriptions/templates', async (req, res) => {
        try {
            res.json(await getSubscriptionTemplateBundles());
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── APPLY TEMPLATE TO CUSTOMER ────────────────────────────────

    app.post('/api/subscriptions/templates/apply', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const { customerId, templateId } = req.body || {};
            if (!customerId || !templateId) {
                return res.status(400).json({ error: 'customerId and templateId are required' });
            }

            const tmpl = await getSubscriptionTemplateBundleById(templateId);
            if (!tmpl || !Array.isArray(tmpl.items) || !tmpl.items.length) {
                return res.status(404).json({ error: 'Template not found' });
            }

            const customer = resolveScopedCustomer(req, String(customerId));
            if (!customer) return res.status(404).json({ error: 'Customer not found' });

            const created = [];
            await db.transactionAsync(async (tx) => {
                for (let idx = 0; idx < tmpl.items.length; idx += 1) {
                    const item = tmpl.items[idx];
                    const product = await db.getAsync('SELECT id FROM products WHERE product_id = ?', [String(item.productId)], tx);
                    if (!product) {
                        const err = new Error(`Template product not found in products master: ${item.productId}`);
                        err.statusCode = 400;
                        throw err;
                    }

                    const subId = await idGenerator.nextSubscriptionId();
                    const qty = Number(item.defaultQty || 0);
                    const pattern = String(item.pattern || 'DAILY').toUpperCase();
                    const shift = String(item.shift || 'MORNING').toUpperCase();

                    await db.runAsync(`
                        INSERT INTO subscriptions (
                            sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json, shift, status, start_date
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)
                    `, [subId,
                        customer.id,
                        product.id,
                        qty,
                        pattern,
                        null,
                        shift,
                        new Date().toISOString().slice(0, 10)], tx);

                    created.push({
                        subId,
                        productId: String(item.productId),
                        qty,
                        pattern,
                        shift,
                        status: 'ACTIVE'
                    });
                }
            });

            const first = created[0] || {};
            res.json({
                success: true,
                customerId: String(customerId),
                templateId: String(tmpl.templateId),
                createdCount: created.length,
                createdSubscriptions: created,
                subId: first.subId || null,
                productId: first.productId || null,
                qty: Number(first.qty || 0),
                pattern: first.pattern || 'DAILY',
                status: first.status || 'ACTIVE'
            });
        } catch (e) {
            res.status(e.statusCode || 500).json({ error: e.message });
        }
    });

    // ── UPSERT DAY OVERRIDE ───────────────────────────────────────

    app.post('/api/subscriptions/:id/override', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const sub = resolveScopedSubscription(req, req.params.id);
            if (!sub) return res.status(404).json({ error: 'Subscription not found' });
            const result = await subscriptionService.upsertOverride({
                subPk: sub.id,
                date: req.body?.date,
                action: req.body?.action,
                newQty: req.body?.newQty,
                reason: req.body?.reason
            });
            res.json(result);
        } catch (e) {
            sendError(res, e);
        }
    });

    // ── DELETE DAY OVERRIDE ───────────────────────────────────────

    app.delete('/api/subscriptions/:id/override/:date', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const sub = resolveScopedSubscription(req, req.params.id);
            if (!sub) return res.status(404).json({ error: 'Subscription not found' });
            const result = await subscriptionService.deleteOverride({
                subPk: sub.id,
                date: req.params.date
            });
            res.json(result);
        } catch (e) {
            sendError(res, e);
        }
    });

    // ── SET DAY QTY ───────────────────────────────────────────────

    app.put('/api/subscriptions/:id/day-qty', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const sub = resolveScopedSubscription(req, req.params.id);
            if (!sub) return res.status(404).json({ error: 'Subscription not found' });
            const result = await subscriptionService.setDayQty({
                subPk: sub.id,
                date: req.body?.date,
                qty: req.body?.qty
            });
            res.json(result);
        } catch (e) {
            sendError(res, e);
        }
    });

    // ── COMPUTE COST IMPACT ───────────────────────────────────────

    app.post('/api/subscriptions/:id/cost-impact', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const scopedSub = resolveScopedSubscription(req, req.params.id);
            if (!scopedSub) return res.status(404).json({ error: 'Not found' });
            const result = await subscriptionService.computeCostImpact({
                subPk: scopedSub.id,
                action: req.body?.action,
                dates: req.body?.dates,
                newQty: req.body?.newQty
            });
            res.json(result);
        } catch (e) {
            sendError(res, e);
        }
    });

    // ── MARKETING: ONBOARD NEW CUSTOMER WITH SUBSCRIPTIONS ────────

    app.post('/api/marketing/onboard', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const body = req.body || {};
            const name = String(body.name || '').trim();
            const mobile = String(body.mobile || '').trim();
            if (!name || !mobile) {
                return res.status(400).json({ error: 'name and mobile are required' });
            }

            const requestedCustomerId = String(body.customerId || '').trim();
            const customerId = requestedCustomerId || await idGenerator.nextCustomerId();
            const existingCustomer = await db.getAsync('SELECT id FROM customers WHERE customer_id = ?', [customerId]);
            if (existingCustomer) {
                return res.status(409).json({ error: 'Customer already exists' });
            }

            let areaPk = null;
            if (body.areaId) {
                const area = await db.getAsync('SELECT id FROM areas WHERE area_id = ?', [String(body.areaId)]);
                if (!area) return res.status(400).json({ error: 'Invalid areaId' });
                areaPk = area.id;
            }

            let deliveryUserPk = null;
            if (body.deliveryUserId) {
                const duser = await db.getAsync(`
                    SELECT id
                    FROM users
                    WHERE email = ? OR uid = ?
                    LIMIT 1
                `, [String(body.deliveryUserId), String(body.deliveryUserId)]);
                if (!duser) return res.status(400).json({ error: 'Invalid deliveryUserId' });
                deliveryUserPk = duser.id;
            }

            const nowIso = new Date().toISOString();
            const today = nowIso.slice(0, 10);
            const paymentMode = body.paymentMode ? String(body.paymentMode).toUpperCase() : 'CASH';
            const marketingBy = String(body.marketingBy || req.user?.email || '').toLowerCase() || null;
            const status = body.status ? String(body.status).toUpperCase() : 'ACTIVE';
            const initialBalance = Number(body.initialBalance ?? body.prevBalance ?? body.balance ?? 0);
            if (!Number.isFinite(initialBalance)) {
                return res.status(400).json({ error: 'Invalid balance value' });
            }

            const subscriptions = [];
            if (Array.isArray(body.products) && body.products.length) {
                body.products.forEach((p) => {
                    subscriptions.push({
                        productId: p.productId,
                        qty: p.qty ?? p.defaultQty,
                        shift: p.shift,
                        scheduleType: p.scheduleType ?? p.pattern,
                        schedule: p.schedule,
                        startDate: p.startDate,
                        price: p.price
                    });
                });
            } else if (body.productId) {
                subscriptions.push({
                    productId: body.productId,
                    qty: body.qty ?? body.defaultQty,
                    shift: body.shift,
                    scheduleType: body.scheduleType ?? body.pattern,
                    schedule: body.schedule,
                    startDate: body.startDate,
                    price: body.price
                });
            }

            let preferencesPatch = {};
            if (body.preferences && typeof body.preferences === 'object' && !Array.isArray(body.preferences)) {
                preferencesPatch = normalizeCustomerPreferencesPatch(body.preferences);
            } else {
                preferencesPatch = normalizeCustomerPreferencesPatch(body);
            }
            const onboardingPreferences = {
                familySize: preferencesPatch.familySize ?? null,
                dietType: preferencesPatch.dietType ?? null,
                allergies: preferencesPatch.allergies ?? [],
                tasteNotes: preferencesPatch.tasteNotes ?? '',
                preferredShift: preferencesPatch.preferredShift ?? null,
                preferredProducts: preferencesPatch.preferredProducts ?? []
            };
            const shouldPersistPreferences = Object.keys(preferencesPatch).length > 0;

            const payload = {
                customerId,
                name,
                mobile,
                address: body.address ? String(body.address) : '',
                areaPk,
                areaId: body.areaId ? String(body.areaId) : null,
                subArea: body.subArea ? String(body.subArea).trim() : null,
                deliveryUserPk,
                marketingBy,
                paymentMode,
                status,
                initialBalance,
                lat: body.lat === undefined || body.lat === null || body.lat === '' ? null : Number(body.lat),
                lng: body.lng === undefined || body.lng === null || body.lng === '' ? null : Number(body.lng),
                housePhotoUrl: body.housePhotoUrl ? String(body.housePhotoUrl) : null,
                email: body.email ? String(body.email).toLowerCase() : null,
                nowIso,
                today,
                subscriptions,
                preferences: onboardingPreferences,
                shouldPersistPreferences,
                updatedBy: req.user?.email || null
            };

            const result = await db.transactionAsync(async (tx) => {
                if (payload.areaPk && payload.subArea) {
                    await ensureSubAreaRecord(payload.areaPk, payload.areaId, payload.subArea);
                }

                await db.runAsync(`
                    INSERT INTO customers (
                        customer_id, name, mobile, address, area_id, sub_area,
                        delivery_user_id, marketing_by, payment_mode, status,
                        prev_balance, balance, lat, lng, house_photo_url, email,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [
                    payload.customerId,
                    payload.name,
                    payload.mobile,
                    payload.address,
                    payload.areaPk,
                    payload.subArea,
                    payload.deliveryUserPk,
                    payload.marketingBy,
                    payload.paymentMode,
                    payload.status,
                    payload.initialBalance,
                    payload.initialBalance,
                    payload.lat,
                    payload.lng,
                    payload.housePhotoUrl,
                    payload.email,
                    payload.nowIso,
                    payload.nowIso
                ], tx);

                const customerPkRow = await db.getAsync('SELECT id FROM customers WHERE customer_id = ?', [payload.customerId], tx);
                const customerPk = customerPkRow?.id;
                if (!customerPk) throw new Error('Failed to create customer');

                if (payload.shouldPersistPreferences) {
                    await db.runAsync(`
                        INSERT INTO customer_preferences (
                            customer_id,
                            family_size,
                            diet_type,
                            allergies_json,
                            taste_notes,
                            preferred_shift,
                            preferred_products_json,
                            updated_by,
                            created_at,
                            updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                        ON CONFLICT(customer_id) DO UPDATE SET
                            family_size = excluded.family_size,
                            diet_type = excluded.diet_type,
                            allergies_json = excluded.allergies_json,
                            taste_notes = excluded.taste_notes,
                            preferred_shift = excluded.preferred_shift,
                            preferred_products_json = excluded.preferred_products_json,
                            updated_by = excluded.updated_by,
                            updated_at = CURRENT_TIMESTAMP
                    `, [
                        customerPk,
                        payload.preferences.familySize,
                        payload.preferences.dietType,
                        JSON.stringify(payload.preferences.allergies || []),
                        payload.preferences.tasteNotes || '',
                        payload.preferences.preferredShift,
                        JSON.stringify(payload.preferences.preferredProducts || []),
                        String(payload.updatedBy || 'SYSTEM')
                    ], tx);
                }

                const subIds = [];
                for (let idx = 0; idx < payload.subscriptions.length; idx += 1) {
                    const s = payload.subscriptions[idx];
                    if (!s.productId) continue;
                    const product = await db.getAsync('SELECT id FROM products WHERE product_id = ?', [String(s.productId)], tx);
                    if (!product) throw new Error(`Invalid productId: ${s.productId}`);

                    const qty = Number(s.qty ?? 1);
                    if (!Number.isFinite(qty) || qty < 0) throw new Error(`Invalid qty for productId ${s.productId}`);

                    const subId = await idGenerator.nextSubscriptionId();
                    const scheduleType = String(s.scheduleType || 'DAILY').toUpperCase();
                    const scheduleJson = s.schedule ? JSON.stringify(s.schedule) : null;
                    const shift = String(s.shift || 'MORNING').toUpperCase();
                    const startDate = s.startDate ? String(s.startDate) : payload.today;
                    const price = s.price === undefined || s.price === null || s.price === ''
                        ? null
                        : Number(s.price);
                    if (price !== null && !Number.isFinite(price)) {
                        throw new Error(`Invalid price for productId ${s.productId}`);
                    }

                    await db.runAsync(`
                        INSERT INTO subscriptions (
                            sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json,
                            shift, status, start_date, price, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                    `, [
                        subId,
                        customerPk,
                        product.id,
                        qty,
                        scheduleType,
                        scheduleJson,
                        shift,
                        'ACTIVE',
                        startDate,
                        price
                    ], tx);
                    subIds.push(subId);
                }

                return { customerId: payload.customerId, subIds };
            });

            res.status(201).json({
                success: true,
                customerId: result.customerId,
                subId: result.subIds[0] || null,
                subIds: result.subIds
            });
        } catch (e) {
            if (String(e.message || '').includes('UNIQUE constraint failed')) {
                return res.status(409).json({ error: 'Customer already exists' });
            }
            res.status(e.statusCode || 500).json({ error: e.message });
        }
    });

    // ── PAUSE SUBSCRIPTION RANGE ──────────────────────────────────

    app.post('/api/subscriptions/:id/pause-range', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const sub = resolveScopedSubscription(req, req.params.id);
            if (!sub) return res.status(404).json({ error: 'Subscription not found' });
            const result = await subscriptionService.pauseRange({
                subPk: sub.id,
                startDate: req.body?.startDate,
                endDate: req.body?.endDate,
                reason: req.body?.reason
            });
            res.json(result);
        } catch (e) {
            sendError(res, e);
        }
    });

    // ── DELETE SUBSCRIPTION (soft-delete / marketing request) ─────

    app.delete('/api/subscriptions/:id', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
        try {
            const role = String(req.user?.role || '').toUpperCase();
            const subId = String(req.params.id || '').trim();
            if (!subId) return res.status(400).json({ error: 'Subscription ID required' });

            if (role === 'MARKETING') {
                // Marketing cannot delete directly — raise a request for admin approval
                const sub = resolveScopedSubscription(req, subId);
                if (!sub) return res.status(404).json({ error: 'Subscription not found' });
                const subRow = db.prepare('SELECT customer_id, product_id FROM subscriptions WHERE id = ?').get(sub.id);
                const reqId = 'DELSUB' + Date.now();
                db.prepare(`
                    INSERT INTO requests (request_id, customer_id, type, details, status, created_by, created_at, updated_at)
                    VALUES (?, ?, 'DELETE_SUBSCRIPTION', ?, 'PENDING', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                `).run(
                    reqId,
                    subRow ? subRow.customer_id : null,
                    JSON.stringify({ subId: sub.sub_id, subPk: sub.id, requestedBy: req.user.email, reason: req.body?.reason || 'Requested by marketing staff' }),
                    req.user.email
                );
                return res.json({ ok: true, pendingApproval: true, requestId: reqId });
            }

            // ADMIN: soft delete
            const sub = db.prepare('SELECT id, sub_id, deleted_at FROM subscriptions WHERE sub_id = ? LIMIT 1').get(subId);
            if (!sub) return res.status(404).json({ error: 'Subscription not found' });
            if (sub.deleted_at) return res.status(409).json({ error: 'Subscription already deleted' });

            db.prepare(`
                UPDATE subscriptions
                SET deleted_at = CURRENT_TIMESTAMP, deleted_by = ?, status = 'DELETED', updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).run(req.user.email, sub.id);

            res.json({ ok: true, deleted: true, subId: sub.sub_id });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── RESTORE SUBSCRIPTION (admin only) ─────────────────────────

    app.post('/api/subscriptions/:id/restore', requireAdmin, (req, res) => {
        try {
            const subId = String(req.params.id || '').trim();
            if (!subId) return res.status(400).json({ error: 'Subscription ID required' });

            const sub = db.prepare('SELECT id, sub_id, deleted_at FROM subscriptions WHERE sub_id = ? LIMIT 1').get(subId);
            if (!sub) return res.status(404).json({ error: 'Subscription not found' });
            if (!sub.deleted_at) return res.status(400).json({ error: 'Subscription is not deleted' });

            db.prepare(`
                UPDATE subscriptions
                SET deleted_at = NULL, deleted_by = NULL, status = 'ACTIVE', updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).run(sub.id);

            res.json({ ok: true, restored: true, subId: sub.sub_id });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── UPDATE SUBSCRIPTION SCHEDULE ──────────────────────────────

    app.put('/api/subscriptions/:id/schedule', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const sub = resolveScopedSubscription(req, req.params.id);
            if (!sub) return res.status(404).json({ error: 'Not found' });
            const result = await subscriptionService.updateSubscriptionSchedule({ subPk: sub.id, body: req.body });
            res.json(result);
        } catch (e) {
            sendError(res, e);
        }
    });

    // ── SKIP A DELIVERY DAY ───────────────────────────────────────

    app.post('/api/subscriptions/:id/skip-day', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const sub = resolveScopedSubscription(req, req.params.id);
            if (!sub) return res.status(404).json({ error: 'Not found' });
            const result = await subscriptionService.skipDay({
                subPk: sub.id,
                subId: req.params.id,
                date: String(req.body?.date || ''),
                reason: req.body?.reason
            });
            res.json(result);
        } catch (e) {
            sendError(res, e);
        }
    });

    // ── BULK CALENDAR UPDATE ──────────────────────────────────────

    app.post('/api/subscriptions/:id/bulk-update', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const sub = resolveScopedSubscription(req, req.params.id);
            if (!sub) return res.status(404).json({ error: 'Not found' });
            const result = await subscriptionService.bulkUpdate({
                subPk: sub.id,
                updates: req.body?.updates || []
            });
            res.json(result);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── CUSTOMER SUBSCRIPTION CALENDAR ───────────────────────────

    app.get('/api/subscriptions/calendar/:customerId', async (req, res) => {
        const { month } = req.query;
        try {
            const role = String(req.user?.role || '').toUpperCase();
            if (!['ADMIN', 'DELIVERY', 'MARKETING'].includes(role)) {
                return res.status(403).json({ error: 'Unauthorized: calendar access denied' });
            }

            const calendar = await req.db.getCustomerCalendar(req.params.customerId, month);
            const disputesByDate = {};
            const cust = resolveScopedCustomer(req, req.params.customerId);
            if (cust) {
                const monthKey = calendar.month;
                const requestRows = await db.allAsync(`
                    SELECT
                        type,
                        status,
                        COALESCE(details, '') as note,
                        substr(COALESCE(effective_date, created_at), 1, 10) as eventDate
                    FROM change_requests
                    WHERE customer_id = ?
                      AND substr(COALESCE(effective_date, created_at), 1, 7) = ?
                    UNION ALL
                    SELECT
                        type,
                        status,
                        COALESCE(details, '') as note,
                        substr(created_at, 1, 10) as eventDate
                    FROM requests
                    WHERE customer_id = ?
                      AND substr(created_at, 1, 7) = ?
                `, [cust.id, monthKey, cust.id, monthKey]);

                requestRows.forEach(r => {
                    const dateStr = r.eventDate;
                    if (!dateStr) return;
                    if (!disputesByDate[dateStr]) disputesByDate[dateStr] = [];
                    disputesByDate[dateStr].push({
                        type: r.type || 'REQUEST',
                        status: r.status || 'PENDING',
                        note: r.note || ''
                    });
                });
            }

            calendar.days = (calendar.days || []).map(day => ({
                ...day,
                disputes: disputesByDate[day.date] || day.disputes || []
            }));

            res.json(calendar);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // Return helper functions as closures (capture db) so callers can pass them
    // to registerSubscriptionTemplateRoutes without re-defining them.
    return {
        getSubscriptionTemplateBundles,
        hasTemplateItemPayload,
        collectTemplateItemPayload,
        normalizeTemplateItems,
        toTemplateProductsJson,
        getSubscriptionTemplateBundleById
    };
}

module.exports = { registerSubscriptionRoutes };
