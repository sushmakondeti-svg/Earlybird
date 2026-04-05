'use strict';

const { createImportFingerprint } = require('../services/import-fingerprint');
const { createIdGenerator } = require('../services/id-generator');
const { findBestFuzzyMatches, fuzzyScore, normalizeForMatch } = require('../utils');
const { normalizeCustomerPreferencesPatch, normalizeStringList } = require('../services/validation-utils');

function createSmartImportHelpers(db, monthLockService = null) {
    const idGenerator = createIdGenerator(db);
    function normalizeStatusToken(value) {
        const normalized = String(value || 'ACTIVE').trim().toUpperCase();
        return (normalized === 'REGULAR' || normalized === 'REG') ? 'ACTIVE' : (normalized || 'ACTIVE');
    }

    function normalizeEntityType(entityType) {
        const t = String(entityType || '').toLowerCase();
        if (t === 'monthly_grid' || t === 'monthly-grid' || t === 'monthly grid') return 'monthly_grid';
        if (t === 'customer' || t === 'customers') return 'customers';
        if (t === 'product' || t === 'products') return 'products';
        if (t === 'area' || t === 'areas') return 'areas';
        if (t === 'supplier' || t === 'suppliers') return 'suppliers';
        if (t === 'user' || t === 'users') return 'users';
        if (t === 'subscription' || t === 'subscriptions') return 'subscriptions';
        if (t === 'payment' || t === 'payments') return 'payments';
        return 'customers';
    }

    function detectImportedShape(rows) {
        const sample = Array.isArray(rows) && rows.length ? rows[0] : null;
        if (!sample || typeof sample !== 'object') return 'customers';
        const headers = new Set(Object.keys(sample).map((key) => String(key || '').trim().toLowerCase()));
        const hasDayColumns = Array.from({ length: 31 }, (_, idx) => String(idx + 1)).some((day) => headers.has(day));
        const hasMonthlyKeys =
            headers.has('month') &&
            (headers.has('actualtillday') || headers.has('actual_till_day')) &&
            hasDayColumns;
        if (hasMonthlyKeys) return 'monthly_grid';
        if (
            (headers.has('subid') || headers.has('sub_id')) &&
            (headers.has('productid') || headers.has('product_id')) &&
            (headers.has('defaultqty') || headers.has('default_qty'))
        ) {
            return 'subscriptions';
        }
        if (
            (headers.has('productid') || headers.has('product_id')) &&
            (headers.has('price') || headers.has('unit'))
        ) {
            return 'products';
        }
        return 'customers';
    }

    function assertEntityShapeCompatible(rows, entityType) {
        const entity = normalizeEntityType(entityType);
        const detected = detectImportedShape(rows);
        if (detected === 'monthly_grid' && entity !== 'monthly_grid') {
            const err = new Error('This CSV matches Monthly Grid format. Select Monthly Grid before importing.');
            err.statusCode = 400;
            err.code = 'ENTITY_TYPE_MISMATCH';
            throw err;
        }
        return detected;
    }

    function extractEntityName(entityType, row) {
        if (!row || typeof row !== 'object') return '';
        if (row.name) return String(row.name);
        if (entityType === 'areas') return String(row.areaName || row.areaId || '');
        if (entityType === 'users') return String(row.email || row.name || '');
        if (entityType === 'products') return String(row.productId || row.name || '');
        if (entityType === 'suppliers') return String(row.supplierId || row.name || '');
        if (entityType === 'subscriptions') return String(row.subId || row.customerId || '');
        return String(row.name || '');
    }

    function extractEntityIdentity(entityType, row) {
        if (!row || typeof row !== 'object') return '';
        if (entityType === 'customers') return String(row.customerId || row.customer_id || row.mobile || '');
        if (entityType === 'products') return String(row.productId || row.product_id || '');
        if (entityType === 'areas') return String(row.areaId || row.area_id || '');
        if (entityType === 'suppliers') return String(row.supplierId || row.supplier_id || '');
        if (entityType === 'users') return String(row.email || '');
        if (entityType === 'subscriptions') return String(row.subId || row.sub_id || '');
        if (entityType === 'payments') return String(row.reference || row.ref || '');
        return '';
    }

    function listExistingEntityRecords(entityType) {
        const entity = normalizeEntityType(entityType);
        if (entity === 'customers') {
            return db.prepare(`
                SELECT customer_id as entityId, name
                FROM customers
            `).all();
        }
        if (entity === 'products') {
            return db.prepare(`
                SELECT product_id as entityId, name
                FROM products
            `).all();
        }
        if (entity === 'areas') {
            return db.prepare(`
                SELECT area_id as entityId, name
                FROM areas
            `).all();
        }
        if (entity === 'suppliers') {
            return db.prepare(`
                SELECT supplier_id as entityId, name
                FROM suppliers
            `).all();
        }
        if (entity === 'users') {
            return db.prepare(`
                SELECT email as entityId, name
                FROM users
            `).all();
        }
        if (entity === 'subscriptions') {
            return db.prepare(`
                SELECT s.sub_id as entityId, COALESCE(c.name, s.sub_id) as name
                FROM subscriptions s
                LEFT JOIN customers c ON s.customer_id = c.id
            `).all();
        }
        if (entity === 'payments') {
            return db.prepare(`
                SELECT CAST(id AS TEXT) as entityId, COALESCE(reference, CAST(id AS TEXT)) as name
                FROM payments
            `).all();
        }
        return [];
    }

    function commitEntityRow(entityType, row, rowIndex = 0, tenantId = 'CITY_DEFAULT') {
        const entity = normalizeEntityType(entityType);
        const now = new Date().toISOString();

        if (entity === 'areas') {
            const areaId = row.areaId || row.area_id || idGenerator.nextAreaId();
            db.prepare(`
                INSERT INTO areas (area_id, name, shifts)
                VALUES (?, ?, ?)
                ON CONFLICT(area_id) DO UPDATE SET
                    name = excluded.name,
                    shifts = excluded.shifts
            `).run(areaId, row.name || row.areaName || areaId, row.shifts || row.allowedShifts || 'MORNING,EVENING');
            return { ok: true, id: areaId };
        }

        if (entity === 'products') {
            const productId = row.productId || row.product_id || idGenerator.nextProductId();
            db.prepare(`
                INSERT INTO products (product_id, name, unit, price, status, category)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(product_id) DO UPDATE SET
                    name = excluded.name,
                    unit = excluded.unit,
                    price = excluded.price,
                    status = excluded.status,
                    category = excluded.category
            `).run(
                productId,
                row.name || row.productName || productId,
                row.unit || 'L',
                Number(row.price || 0),
                normalizeStatusToken(row.status),
                row.category || null
            );
            return { ok: true, id: productId };
        }

        if (entity === 'users') {
            if (!row.email) return { ok: false };
            db.prepare(`
                INSERT INTO users (email, name, role, active)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(email) DO UPDATE SET
                    name = excluded.name,
                    role = excluded.role,
                    active = excluded.active
            `).run(
                row.email,
                row.name || row.email.split('@')[0],
                String(row.role || 'CUSTOMER').toUpperCase(),
                String(row.active || '1').toUpperCase() === 'FALSE' ? 0 : 1
            );
            return { ok: true, id: row.email };
        }

        if (entity === 'suppliers') {
            const supplierId = row.supplierId || row.supplier_id || idGenerator.nextSupplierId();
            db.prepare(`
                INSERT INTO suppliers (supplier_id, name, mobile, address, products, payment_terms, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM suppliers WHERE supplier_id = ?), CURRENT_TIMESTAMP))
                ON CONFLICT(supplier_id) DO UPDATE SET
                    name = excluded.name,
                    mobile = excluded.mobile,
                    address = excluded.address,
                    products = excluded.products,
                    payment_terms = excluded.payment_terms,
                    status = excluded.status
            `).run(
                supplierId,
                row.name || supplierId,
                row.mobile || '',
                row.address || '',
                row.products || '',
                row.paymentTerms || row.payment_terms || 'COD',
                normalizeStatusToken(row.status),
                supplierId
            );
            return { ok: true, id: supplierId };
        }

        if (entity === 'customers') {
            const customerId = row.customerId || row.customer_id || idGenerator.nextCustomerId();
            let areaPk = null;
            const areaRef = row.areaId || row.area_id || row.areaCode || row.areaName || row.area || '';
            if (areaRef) {
                const area = db.prepare(`
                    SELECT id
                    FROM areas
                    WHERE area_id = ? OR LOWER(name) = LOWER(?)
                    LIMIT 1
                `).get(String(areaRef), String(areaRef));
                areaPk = area ? area.id : null;
            }

            let deliveryUserPk = null;
            const deliveryUserRef = row.deliveryUserId || row.delivery_user_id || row.deliveryUser || row.deliveryBy || row.delivery_by || row.deliveryBoy || row.delivery_boy || '';
            if (deliveryUserRef) {
                const duser = db.prepare(`
                    SELECT id
                    FROM users
                    WHERE email = ? OR uid = ?
                    LIMIT 1
                `).get(String(deliveryUserRef), String(deliveryUserRef));
                deliveryUserPk = duser ? duser.id : null;
            }

            const readNumber = (...values) => {
                for (const value of values) {
                    if (value === undefined || value === null || value === '') continue;
                    const parsed = Number(value);
                    if (Number.isFinite(parsed)) return parsed;
                }
                return null;
            };
            const normalizeText = (value) => {
                if (value === undefined || value === null) return null;
                const out = String(value).trim();
                return out ? out : null;
            };
            const preferencesPatch = normalizeCustomerPreferencesPatch({
                familySize: row.familySize !== undefined ? row.familySize : row.family_size,
                dietType: row.dietType !== undefined ? row.dietType : row.diet_type,
                allergies: row.allergies !== undefined ? row.allergies : row.allergyList,
                tasteNotes: row.tasteNotes !== undefined ? row.tasteNotes : row.taste_notes,
                preferredShift: row.preferredShift !== undefined ? row.preferredShift : row.preferred_shift,
                preferredProducts: row.preferredProducts !== undefined ? row.preferredProducts : row.preferred_products
            });
            const contactNumbersRaw = row.contactNumbers !== undefined ? row.contactNumbers : row.contact_numbers;
            const contactNumbers = contactNumbersRaw !== undefined ? normalizeStringList(contactNumbersRaw).slice(0, 20) : [];
            const hasPreferences =
                preferencesPatch.familySize !== undefined ||
                preferencesPatch.dietType !== undefined ||
                preferencesPatch.allergies !== undefined ||
                preferencesPatch.tasteNotes !== undefined ||
                preferencesPatch.preferredShift !== undefined ||
                preferencesPatch.preferredProducts !== undefined ||
                contactNumbersRaw !== undefined;
            const routeNumberValue = normalizeText(row.routeNumber || row.route_number || row.routeNo || row.route_no);
            const routeLabelValue = normalizeText(row.subArea || row.sub_area || row.routeName || row.route_name || row.route || row.landmark);
            const subAreaValue = routeNumberValue && routeLabelValue ? (routeNumberValue + ' | ' + routeLabelValue) : (routeNumberValue || routeLabelValue || '');
            const marketingByValue = row.marketingBy || row.marketing_by || row.marketedBy || row.marketed_by;
            const prevBalance = readNumber(row.previousBalance, row.previous_balance, row.initialBalance, row.prevBalance, row.prev_balance, row.carryForwardBalance, row.balance);
            const liveBalance = readNumber(row.currentBalance, row.current_balance, row.balance, row.initialBalance, row.previousBalance, row.prevBalance, row.prev_balance);

            db.prepare(`
                INSERT INTO customers (
                    customer_id, name, mobile, address, area_id, sub_area, delivery_user_id, marketing_by, payment_mode,
                    status, prev_balance, balance, lat, lng, house_photo_url, email, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM customers WHERE customer_id = ?), CURRENT_TIMESTAMP), CURRENT_TIMESTAMP)
                ON CONFLICT(customer_id) DO UPDATE SET
                    name = excluded.name,
                    mobile = excluded.mobile,
                    address = excluded.address,
                    area_id = excluded.area_id,
                    sub_area = excluded.sub_area,
                    delivery_user_id = excluded.delivery_user_id,
                    marketing_by = excluded.marketing_by,
                    payment_mode = excluded.payment_mode,
                    status = excluded.status,
                    prev_balance = excluded.prev_balance,
                    balance = excluded.balance,
                    lat = excluded.lat,
                    lng = excluded.lng,
                    house_photo_url = excluded.house_photo_url,
                    email = excluded.email,
                    updated_at = CURRENT_TIMESTAMP
            `).run(
                customerId,
                row.name || customerId,
                row.mobile || '',
                row.address || '',
                areaPk,
                subAreaValue,
                deliveryUserPk,
                normalizeText(marketingByValue)?.toLowerCase() || null,
                normalizeText(row.paymentMode || row.payment_mode)?.toUpperCase() || null,
                normalizeStatusToken(row.status),
                prevBalance !== null ? prevBalance : 0,
                liveBalance !== null ? liveBalance : (prevBalance !== null ? prevBalance : 0),
                readNumber(row.lat),
                readNumber(row.lng),
                normalizeText(row.housePhotoUrl || row.house_photo_url),
                normalizeText(row.email)?.toLowerCase() || null,
                customerId
            );

            if (hasPreferences) {
                const customer = db.prepare('SELECT id FROM customers WHERE customer_id = ?').get(String(customerId));
                if (customer && customer.id) {
                    const existingPreferences = db.prepare(`
                        SELECT
                            family_size,
                            diet_type,
                            allergies_json,
                            taste_notes,
                            preferred_shift,
                            preferred_products_json,
                            contact_numbers_json
                        FROM customer_preferences
                        WHERE customer_id = ?
                        LIMIT 1
                    `).get(customer.id);
                    let currentAllergies = [];
                    let currentProducts = [];
                    let currentContacts = [];
                    try { currentAllergies = existingPreferences?.allergies_json ? JSON.parse(existingPreferences.allergies_json) : []; } catch (_e) { currentAllergies = []; }
                    try { currentProducts = existingPreferences?.preferred_products_json ? JSON.parse(existingPreferences.preferred_products_json) : []; } catch (_e) { currentProducts = []; }
                    try { currentContacts = existingPreferences?.contact_numbers_json ? JSON.parse(existingPreferences.contact_numbers_json) : []; } catch (_e) { currentContacts = []; }
                    db.prepare(`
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
                    `).run(
                        customer.id,
                        preferencesPatch.familySize !== undefined ? preferencesPatch.familySize : (existingPreferences ? existingPreferences.family_size : null),
                        preferencesPatch.dietType !== undefined ? preferencesPatch.dietType : (existingPreferences ? existingPreferences.diet_type : null),
                        JSON.stringify(preferencesPatch.allergies !== undefined ? preferencesPatch.allergies : currentAllergies),
                        preferencesPatch.tasteNotes !== undefined ? preferencesPatch.tasteNotes : String(existingPreferences?.taste_notes || ''),
                        preferencesPatch.preferredShift !== undefined ? preferencesPatch.preferredShift : (existingPreferences ? existingPreferences.preferred_shift : null),
                        JSON.stringify(preferencesPatch.preferredProducts !== undefined ? preferencesPatch.preferredProducts : currentProducts),
                        JSON.stringify(contactNumbersRaw !== undefined ? contactNumbers : currentContacts),
                        'SMART_IMPORT'
                    );
                }
            }
            return { ok: true, id: customerId };
        }

        if (entity === 'subscriptions') {
            const subId = row.subId || row.sub_id || idGenerator.nextSubscriptionId();
            const customer = db.prepare('SELECT id FROM customers WHERE customer_id = ?').get(String(row.customerId || row.customer_id || ''));
            const product = db.prepare('SELECT id FROM products WHERE product_id = ?').get(String(row.productId || row.product_id || ''));
            if (!customer || !product) return { ok: false };

            db.prepare(`
                INSERT INTO subscriptions (
                    sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json, shift, status, start_date, price
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(sub_id) DO UPDATE SET
                    customer_id = excluded.customer_id,
                    product_id = excluded.product_id,
                    default_qty = excluded.default_qty,
                    schedule_type = excluded.schedule_type,
                    schedule_json = excluded.schedule_json,
                    shift = excluded.shift,
                    status = excluded.status,
                    start_date = excluded.start_date,
                    price = excluded.price
            `).run(
                subId,
                customer.id,
                product.id,
                Number(row.defaultQty || row.default_qty || 0),
                row.scheduleType || row.schedule_type || 'DAILY',
                row.scheduleJson || row.schedule_json || null,
                String(row.shift || 'MORNING').toUpperCase(),
                normalizeStatusToken(row.status),
                row.startDate || row.start_date || null,
                row.price !== undefined ? Number(row.price || 0) : null
            );
            return { ok: true, id: subId };
        }

        if (entity === 'payments') {
            const customer = db.prepare('SELECT id FROM customers WHERE customer_id = ?').get(String(row.customerId || row.customer_id || ''));
            if (!customer) return { ok: false };
            const amount = Number(row.amount || 0);
            if (!Number.isFinite(amount) || amount <= 0) return { ok: false };
            const paymentDate = row.date || now;
            if (monthLockService) {
                monthLockService.assertMonthWritable(
                    String(paymentDate).slice(0, 7),
                    'Smart import payments blocked for locked month'
                );
            }
            const info = db.prepare(`
                INSERT INTO payments (
                    customer_id, amount, date, method, notes, source, reference, approved, approved_by, approved_at, tenant_id
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
                customer.id,
                amount,
                paymentDate,
                row.mode || row.method || 'CASH',
                row.notes || '',
                row.source || 'IMPORT',
                row.reference || row.ref || '',
                row.approved ? 1 : 0,
                row.approvedBy || null,
                row.approvedAt || null,
                String(tenantId || 'CITY_DEFAULT')
            );
            return { ok: true, id: String(info.lastInsertRowid) };
        }

        return { ok: false };
    }

    return {
        normalizeEntityType,
        extractEntityIdentity,
        extractEntityName,
        listExistingEntityRecords,
        commitEntityRow
    };
}

function registerSmartImportRoutes({ app, db, requireAdmin, isFuzzyMatch, monthLockService = null }) {
    if (!app || !db || typeof requireAdmin !== 'function' || typeof isFuzzyMatch !== 'function') {
        throw new Error('registerSmartImportRoutes requires app, db, requireAdmin, and isFuzzyMatch');
    }

    const {
        normalizeEntityType,
        extractEntityIdentity,
        extractEntityName,
        listExistingEntityRecords,
        commitEntityRow
    } = createSmartImportHelpers(db, monthLockService);

    const toFinite = (value, fallback) => {
        const num = Number(value);
        return Number.isFinite(num) ? num : fallback;
    };
    const escapeRegex = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const replaceText = (value, oldText, newText) => {
        if (typeof value !== 'string') return value;
        if (!oldText) return value;
        const pattern = new RegExp(escapeRegex(oldText), 'gi');
        return value.replace(pattern, String(newText || ''));
    };
    const replaceInPayloadDeep = (value, oldText, newText) => {
        if (Array.isArray(value)) return value.map((item) => replaceInPayloadDeep(item, oldText, newText));
        if (value && typeof value === 'object') {
            const out = {};
            Object.keys(value).forEach((key) => {
                out[key] = replaceInPayloadDeep(value[key], oldText, newText);
            });
            return out;
        }
        if (typeof value === 'string') return replaceText(value, oldText, newText);
        return value;
    };

    app.post('/api/smart-import/parse', requireAdmin, (req, res) => {
        const { data, sheetName } = req.body;
        const rows = data || [];
        const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
        const preview = rows.slice(0, 10);
        res.json({ sheetName, headers, totalRows: rows.length, preview, detected: { entityType: sheetName || 'customers', columns: headers.length } });
    });

    app.post('/api/smart-import/validate', requireAdmin, (req, res) => {
        const { rows, entityType } = req.body;
        try {
            assertEntityShapeCompatible(rows, entityType);
        } catch (e) {
            return res.status(e.statusCode || 400).json({
                valid: 0,
                errors: 1,
                errorDetails: [{ row: -1, rowNumber: 0, message: e.message, data: null }],
                validRows: []
            });
        }
        const errors = [];
        const valid = [];
        (rows || []).forEach((r, i) => {
            const errs = [];
            if (entityType === 'customers' && !r.name) errs.push('Missing name');
            if (entityType === 'customers' && !r.mobile) errs.push('Missing mobile');
            if (errs.length > 0) errors.push({ row: i, errors: errs, data: r });
            else valid.push(r);
        });
        res.json({ valid: valid.length, errors: errors.length, errorDetails: errors, validRows: valid });
    });

    app.post('/api/smart-import/detect-new', requireAdmin, (req, res) => {
        try {
            const rows = req.body?.rows || [];
            const entityType = normalizeEntityType(req.body?.entityType);
            const existingRows = listExistingEntityRecords(entityType);
            const existingNameSet = new Set(existingRows.map((e) => normalizeForMatch(e?.name || '')));
            const existingIdentitySet = new Set(existingRows.map((e) => normalizeForMatch(e?.entityId || '')));
            const newEntities = (rows || []).filter((row) => {
                const name = normalizeForMatch(extractEntityName(entityType, row));
                const identity = normalizeForMatch(extractEntityIdentity(entityType, row));
                const hasName = name && existingNameSet.has(name);
                const hasIdentity = identity && existingIdentitySet.has(identity);
                return !(hasName || hasIdentity);
            });
            res.json({
                total: rows.length,
                existing: rows.length - newEntities.length,
                new: newEntities.length,
                newEntities,
                comparedAgainst: existingRows.length
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/smart-import/auto-create', requireAdmin, (req, res) => {
        try {
            const entities = req.body?.entities || [];
            const entityType = normalizeEntityType(req.body?.entityType);
            let created = 0;
            const pendingIds = [];
            const tx = db.transaction((rows) => {
                rows.forEach((entity, idx) => {
                    const pendingId = `PEND_${Date.now()}_${idx}`;
                    db.prepare(`
                        INSERT INTO smart_import_pending (
                            pending_id, entity_type, entity_name, payload_json, status, created_at, updated_at
                        )
                        VALUES (?, ?, ?, ?, 'PENDING_REVIEW', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                    `).run(
                        pendingId,
                        entityType,
                        extractEntityName(entityType, entity),
                        JSON.stringify(entity || {})
                    );
                    pendingIds.push(pendingId);
                    created++;
                });
            });
            tx(entities);
            res.json({ success: true, created, pendingIds });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/smart-import/detect-duplicates', requireAdmin, (req, res) => {
        try {
            const names = Array.isArray(req.body?.names) ? req.body.names : [];
            const entityType = normalizeEntityType(req.body?.entityType || 'customers');
            const threshold = Math.max(0, Math.min(1, toFinite(req.body?.threshold, 0.72)));
            const limit = Math.max(1, Math.min(10, Math.floor(toFinite(req.body?.limit, 3))));
            const existing = listExistingEntityRecords(entityType)
                .map((row) => String(row?.name || '').trim())
                .filter(Boolean);
            const uniqueInputs = Array.from(new Set(
                names.map((name) => String(name || '').trim()).filter(Boolean)
            ));
            const pairSet = new Set();
            const duplicates = [];
            const suggestions = [];

            uniqueInputs.forEach((input) => {
                const matches = findBestFuzzyMatches(input, existing, { threshold, limit });
                suggestions.push({
                    input,
                    matches: matches.map((m) => ({
                        existing: String(m.candidate),
                        similarity: Number(m.similarity.toFixed(4)),
                        score: Math.round(m.similarity * 100)
                    }))
                });
                matches.forEach((m) => {
                    const existingName = String(m.candidate);
                    if (!isFuzzyMatch(input, existingName) && fuzzyScore(input, existingName) < threshold) return;
                    const key = [normalizeForMatch(input), normalizeForMatch(existingName)].sort().join('|');
                    if (pairSet.has(key)) return;
                    pairSet.add(key);
                    const similarity = Number(m.similarity.toFixed(4));
                    duplicates.push({
                        input,
                        existing: existingName,
                        similarity,
                        score: Math.round(similarity * 100),
                        name1: input,
                        name2: existingName
                    });
                });
            });
            duplicates.sort((a, b) => Number(b.similarity || 0) - Number(a.similarity || 0));
            res.json({
                entityType,
                threshold,
                duplicates,
                suggestions,
                total: duplicates.length
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/smart-import/merge', requireAdmin, (req, res) => {
        try {
            const { sourceId, targetId, entityType } = req.body || {};
            const resolutionId = `RES_${Date.now()}`;
            db.prepare(`
                INSERT INTO smart_import_resolutions (resolution_id, row_index, resolution_json, created_by, created_at)
                VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
            `).run(
                resolutionId,
                -1,
                JSON.stringify({ action: 'MERGE', sourceId, targetId, entityType: normalizeEntityType(entityType) }),
                req.user?.email || 'system'
            );
            db.prepare(`
                UPDATE smart_import_pending
                SET status = 'MERGED', updated_at = CURRENT_TIMESTAMP
                WHERE pending_id = ?
            `).run(String(sourceId || ''));
            res.json({ success: true, merged: { from: sourceId, to: targetId, type: entityType }, resolutionId });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/smart-import/propagate-correction', requireAdmin, (req, res) => {
        try {
            const { oldName, newName, entityType } = req.body || {};
            if (!oldName || !newName) return res.status(400).json({ error: 'oldName and newName are required' });
            const normalized = normalizeEntityType(entityType);
            const tableMap = { customers: 'customers', products: 'products', areas: 'areas', suppliers: 'suppliers' };
            const table = tableMap[normalized];
            if (!table) return res.status(400).json({ error: `Unsupported entityType: ${entityType}` });

            const info = db.prepare(`
                UPDATE ${table}
                SET name = ?
                WHERE LOWER(name) = LOWER(?)
            `).run(String(newName), String(oldName));

            const pendingRows = db.prepare(`
                SELECT id, payload_json as payload
                FROM smart_import_pending
                WHERE entity_type = ?
                  AND (
                    LOWER(entity_name) = LOWER(?)
                    OR LOWER(COALESCE(payload_json, '')) LIKE LOWER(?)
                  )
            `).all(normalized, String(oldName), `%${String(oldName)}%`);

            let pendingPayloadUpdated = 0;
            const pendingTx = db.transaction((rows) => {
                rows.forEach((row) => {
                    const payload = (() => {
                        try { return JSON.parse(row.payload || '{}'); } catch (_e) { return {}; }
                    })();
                    const replaced = replaceInPayloadDeep(payload, String(oldName), String(newName));
                    db.prepare(`
                        UPDATE smart_import_pending
                        SET entity_name = CASE
                                WHEN LOWER(entity_name) = LOWER(?) THEN ?
                                ELSE entity_name
                            END,
                            payload_json = ?,
                            updated_at = CURRENT_TIMESTAMP
                        WHERE id = ?
                    `).run(
                        String(oldName),
                        String(newName),
                        JSON.stringify(replaced || {}),
                        Number(row.id)
                    );
                    pendingPayloadUpdated += 1;
                });
            });
            pendingTx(pendingRows);

            const resolutionId = `RES_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            db.prepare(`
                INSERT INTO smart_import_resolutions (resolution_id, row_index, resolution_json, created_by, created_at)
                VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
            `).run(
                resolutionId,
                -1,
                JSON.stringify({
                    action: 'PROPAGATE_NAME_CORRECTION',
                    entityType: normalized,
                    oldName: String(oldName),
                    newName: String(newName),
                    updatedRows: Number(info.changes || 0),
                    pendingPayloadUpdated
                }),
                req.user?.email || 'system'
            );

            res.json({
                success: true,
                updated: Number(info.changes || 0),
                pendingPayloadUpdated,
                resolutionId
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/smart-import/finalize/:id', requireAdmin, (req, res) => {
        try {
            const pendingId = String(req.params.id);
            const pending = db.prepare(`
                SELECT pending_id as pendingId, entity_type as entityType, payload_json as payload, status
                FROM smart_import_pending
                WHERE pending_id = ?
            `).get(pendingId);
            if (!pending) return res.status(404).json({ error: 'Pending entity not found' });

            const payload = JSON.parse(pending.payload || '{}');
            const result = commitEntityRow(pending.entityType, payload, 0, req.tenantId || 'CITY_DEFAULT');
            db.prepare(`
                UPDATE smart_import_pending
                SET status = ?, updated_at = CURRENT_TIMESTAMP, payload_json = ?
                WHERE pending_id = ?
            `).run(
                result && result.ok ? 'ACTIVE' : 'FAILED',
                JSON.stringify({
                    ...payload,
                    finalized: !!(result && result.ok),
                    finalizedEntityId: result ? result.id : null
                }),
                pendingId
            );
            res.json({ success: !!(result && result.ok), pendingId, result });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/smart-import/commit', requireAdmin, (req, res) => {
        try {
            const rows = req.body?.rows || [];
            const entityType = normalizeEntityType(req.body?.entityType);
            assertEntityShapeCompatible(rows, entityType);
            if (entityType === 'monthly_grid') {
                return res.status(400).json({ error: 'Use the Monthly Grid import flow for this file.' });
            }
            const fingerprint = createImportFingerprint({
                source: 'SMART_IMPORT',
                entityType,
                rows
            });
            const existingImport = db.prepare(`
                SELECT import_id as importId
                FROM import_history
                WHERE entity_type = ?
                  AND fingerprint = ?
                  AND status = 'COMPLETED'
                ORDER BY datetime(committed_at) DESC
                LIMIT 1
            `).get(entityType, fingerprint);
            if (existingImport) {
                return res.json({
                    success: true,
                    imported: 0,
                    skipped: rows.length,
                    importId: existingImport.importId,
                    entityType,
                    replay: true,
                    fingerprint
                });
            }

            const importId = `IMP${Date.now()}`;
            let imported = 0;
            let skipped = 0;

            const tx = db.transaction((list) => {
                list.forEach((row, idx) => {
                    const info = commitEntityRow(entityType, row, idx, req.tenantId || 'CITY_DEFAULT');
                    if (info && info.ok) imported++;
                    else skipped++;
                });
                db.prepare(`
                    INSERT INTO import_history (import_id, entity_type, source, fingerprint, row_count, status, details_json, committed_at)
                    VALUES (?, ?, 'SMART_IMPORT', ?, ?, 'COMPLETED', ?, CURRENT_TIMESTAMP)
                `).run(importId, entityType, fingerprint, imported, JSON.stringify({
                    requested: list.length,
                    imported,
                    skipped,
                    fingerprint
                }));
            });

            tx(rows);
            res.json({ success: true, imported, skipped, importId, entityType, replay: false, fingerprint });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/smart-import/preview', requireAdmin, (req, res) => {
        const { rows } = req.body;
        res.json({ preview: (rows || []).slice(0, 20), totalRows: (rows || []).length });
    });

    app.put('/api/smart-import/resolve-error/:index', requireAdmin, (req, res) => {
        try {
            const resolutionId = `RES_${Date.now()}_${req.params.index}`;
            db.prepare(`
                INSERT INTO smart_import_resolutions (resolution_id, row_index, resolution_json, created_by, created_at)
                VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
            `).run(
                resolutionId,
                Number(req.params.index),
                JSON.stringify(req.body || {}),
                req.user?.email || 'system'
            );
            res.json({ success: true, resolved: { index: req.params.index, resolution: req.body }, resolutionId });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/smart-import/bulk-resolve', requireAdmin, (req, res) => {
        try {
            const resolutions = req.body?.resolutions || [];
            let resolved = 0;
            const tx = db.transaction((items) => {
                items.forEach((item, idx) => {
                    const resolutionId = `RES_${Date.now()}_${idx}`;
                    db.prepare(`
                        INSERT INTO smart_import_resolutions (resolution_id, row_index, resolution_json, created_by, created_at)
                        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
                    `).run(
                        resolutionId,
                        Number(item.index ?? item.rowIndex ?? idx),
                        JSON.stringify(item),
                        req.user?.email || 'system'
                    );
                    resolved++;
                });
            });
            tx(resolutions);
            res.json({ success: true, resolved });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/smart-import/pending', requireAdmin, (req, res) => {
        try {
            const entityType = req.query.entityType ? normalizeEntityType(req.query.entityType) : '';
            const rows = db.prepare(`
                SELECT
                    pending_id as pendingId,
                    entity_type as entityType,
                    entity_name as name,
                    payload_json as payload,
                    status,
                    created_at as createdAt,
                    updated_at as updatedAt
                FROM smart_import_pending
                WHERE status = 'PENDING_REVIEW'
                  AND (? = '' OR entity_type = ?)
                ORDER BY datetime(created_at) DESC
            `).all(entityType, entityType);
            res.json(rows.map((r) => ({
                pendingId: r.pendingId,
                entityType: r.entityType,
                name: r.name || '',
                payload: JSON.parse(r.payload || '{}'),
                status: r.status,
                createdAt: r.createdAt,
                updatedAt: r.updatedAt
            })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/smart-import/history', requireAdmin, (req, res) => {
        try {
            const limit = Math.max(1, Number(req.query.limit || 50));
            const rows = db.prepare(`
                SELECT
                    import_id as importId,
                    entity_type as entityType,
                    row_count as rowCount,
                    status,
                    details_json as details,
                    committed_at as committedAt
                FROM import_history
                ORDER BY datetime(committed_at) DESC
                LIMIT ?
            `).all(limit);
            res.json(rows.map((r) => ({
                importId: r.importId,
                entityType: r.entityType,
                rowCount: Number(r.rowCount || 0),
                status: r.status,
                details: JSON.parse(r.details || '{}'),
                committedAt: r.committedAt
            })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.delete('/api/smart-import/history/:id', requireAdmin, (req, res) => {
        try {
            const id = String(req.params.id);
            const info = db.prepare(`
                DELETE FROM import_history
                WHERE import_id = ? OR CAST(id AS TEXT) = ?
            `).run(id, id);
            res.json({ success: true, removed: Number(info.changes || 0) });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerSmartImportRoutes };
