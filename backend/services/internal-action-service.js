'use strict';

function compactText(value) {
    return String(value || '').trim();
}

function toFiniteNumberOrNull(value) {
    if (value === null || value === undefined || value === '') return null;
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
}

function normalizeUpper(value, fallback = '') {
    const normalized = compactText(value).toUpperCase();
    return normalized || fallback;
}

function normalizeCustomerValue(value, options = {}) {
    const {
        lower = false,
        upper = false,
        nullable = false,
        trim = true
    } = options;
    if (value === undefined) return undefined;
    if (value === null) return nullable ? null : '';
    let normalized = trim ? String(value).trim() : String(value);
    if (!normalized && nullable) return null;
    if (lower) normalized = normalized.toLowerCase();
    if (upper) normalized = normalized.toUpperCase();
    return normalized;
}

function normalizeOnboardingStatus(rawStatus) {
    const normalized = normalizeUpper(rawStatus);
    if (normalized === 'TRIAL') return 'TRIAL';
    if (normalized === 'ACTIVE') return 'ACTIVE';
    if (!normalized || normalized === 'REGULAR') return 'REGULAR';
    return normalized;
}

function createInternalActionService({
    db,
    outboxService = null,
    ensureSubAreaRecord = null,
    defaultTenantId = 'CITY_DEFAULT',
    subscriptionService = null
}) {
    if (!db) throw new Error('createInternalActionService requires db');

    let subscriptionColumnsPromise = null;

    async function getSubscriptionColumns() {
        if (!subscriptionColumnsPromise) {
            subscriptionColumnsPromise = db.allAsync('PRAGMA table_info(subscriptions)')
                .then((rows) => new Set((Array.isArray(rows) ? rows : []).map((row) => String(row && row.name || '').toLowerCase()).filter(Boolean)))
                .catch(() => new Set());
        }
        return subscriptionColumnsPromise;
    }

    async function resolveArea(areaId) {
        const normalizedAreaId = compactText(areaId);
        if (!normalizedAreaId) return { areaPk: null, areaId: '' };
        const area = await db.getAsync(`
            SELECT id as "areaPk", area_id as "areaId"
            FROM areas
            WHERE area_id = ?
            LIMIT 1
        `, [normalizedAreaId]);
        if (!area) throw new Error('Invalid areaId');
        return {
            areaPk: Number(area.areaPk),
            areaId: String(area.areaId || normalizedAreaId)
        };
    }

    async function resolveDeliveryUser(deliveryUserId) {
        const normalizedDeliveryUserId = compactText(deliveryUserId);
        if (!normalizedDeliveryUserId) return null;
        const deliveryUser = await db.getAsync(`
            SELECT id as "deliveryPk"
            FROM users
            WHERE email = ? OR uid = ?
            LIMIT 1
        `, [normalizedDeliveryUserId, normalizedDeliveryUserId]);
        if (!deliveryUser) throw new Error('Invalid deliveryUserId');
        return Number(deliveryUser.deliveryPk);
    }

    async function readCustomer(customerPk) {
        return db.getAsync(`
            SELECT
                c.customer_id as "customerId",
                c.name,
                c.mobile,
                c.address,
                COALESCE(a.area_id, '') as "areaId",
                COALESCE(c.sub_area, '') as "subArea",
                COALESCE(du.email, '') as "deliveryUserId",
                COALESCE(c.marketing_by, '') as "marketingBy",
                COALESCE(c.payment_mode, '') as "paymentMode",
                COALESCE(c.status, '') as status,
                COALESCE(c.prev_balance, 0) as "prevBalance",
                COALESCE(c.balance, 0) as balance,
                c.lat,
                c.lng,
                c.house_photo_url as "housePhotoUrl",
                c.email,
                c.created_at as "createdAt",
                c.updated_at as "updatedAt"
            FROM customers c
            LEFT JOIN areas a ON c.area_id = a.id
            LEFT JOIN users du ON c.delivery_user_id = du.id
            WHERE c.id = ?
            LIMIT 1
        `, [customerPk]);
    }

    function normalizeCustomerPatch(patch = {}) {
        const body = patch && typeof patch === 'object' ? patch : {};
        const normalized = {};
        const updatedFields = [];

        const push = (field, value) => {
            if (value === undefined) return;
            normalized[field] = value;
            updatedFields.push(field);
        };

        push('name', normalizeCustomerValue(body.name));
        push('mobile', normalizeCustomerValue(body.mobile));
        push('address', normalizeCustomerValue(body.address));
        push('subArea', normalizeCustomerValue(body.subArea, { nullable: true }));
        push('marketingBy', normalizeCustomerValue(body.marketingBy, { lower: true, nullable: true }));
        push('paymentMode', normalizeCustomerValue(body.paymentMode, { upper: true, nullable: true }));
        if (Object.prototype.hasOwnProperty.call(body, 'status')) {
            push('status', normalizeCustomerValue(body.status, { upper: true }) || 'ACTIVE');
        }
        if (Object.prototype.hasOwnProperty.call(body, 'prevBalance') || Object.prototype.hasOwnProperty.call(body, 'initialBalance')) {
            const prevBalance = Number(body.prevBalance ?? body.initialBalance ?? 0);
            if (!Number.isFinite(prevBalance)) throw new Error('Invalid prevBalance');
            push('prevBalance', prevBalance);
        }
        if (Object.prototype.hasOwnProperty.call(body, 'balance')) {
            const balance = Number(body.balance || 0);
            if (!Number.isFinite(balance)) throw new Error('Invalid balance');
            push('balance', balance);
        }
        if (Object.prototype.hasOwnProperty.call(body, 'lat')) {
            push('lat', body.lat === null ? null : toFiniteNumberOrNull(body.lat));
        }
        if (Object.prototype.hasOwnProperty.call(body, 'lng')) {
            push('lng', body.lng === null ? null : toFiniteNumberOrNull(body.lng));
        }
        push('housePhotoUrl', normalizeCustomerValue(body.housePhotoUrl, { nullable: true, trim: false }));
        push('email', normalizeCustomerValue(body.email, { lower: true, nullable: true }));
        if (Object.prototype.hasOwnProperty.call(body, 'areaId')) {
            push('areaId', compactText(body.areaId));
        }
        if (Object.prototype.hasOwnProperty.call(body, 'deliveryUserId')) {
            push('deliveryUserId', compactText(body.deliveryUserId));
        }
        return { payload: normalized, updatedFields };
    }

    async function ensureSubAreaIfNeeded({ customerPk, areaPk = null, areaId = '', subArea }) {
        const normalizedSubArea = compactText(subArea);
        if (!normalizedSubArea || typeof ensureSubAreaRecord !== 'function') return;
        let effectiveAreaPk = areaPk;
        let effectiveAreaId = areaId;
        if (!effectiveAreaPk) {
            const current = await db.getAsync(`
                SELECT a.id as "areaPk", a.area_id as "areaId"
                FROM customers c
                LEFT JOIN areas a ON c.area_id = a.id
                WHERE c.id = ?
                LIMIT 1
            `, [customerPk]);
            effectiveAreaPk = current ? Number(current.areaPk) : null;
            effectiveAreaId = current ? String(current.areaId || '') : '';
        }
        if (!effectiveAreaPk || !effectiveAreaId) return;
        await Promise.resolve(ensureSubAreaRecord(effectiveAreaPk, effectiveAreaId, normalizedSubArea));
    }

    function toLocalIsoDate(date) {
        if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return '';
        return [
            date.getFullYear(),
            String(date.getMonth() + 1).padStart(2, '0'),
            String(date.getDate()).padStart(2, '0')
        ].join('-');
    }

    function parseIsoDate(value) {
        const textValue = compactText(value);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(textValue)) return null;
        const [year, month, day] = textValue.split('-').map(Number);
        const parsed = new Date(year, month - 1, day);
        if (!Number.isFinite(parsed.getTime())) return null;
        if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) return null;
        return parsed;
    }

    function enumerateDateRange(startDate, endDate) {
        const start = parseIsoDate(startDate);
        const end = parseIsoDate(endDate || startDate);
        if (!start || !end || start > end) return [];
        const rows = [];
        for (let cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate()); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
            rows.push(toLocalIsoDate(cursor));
        }
        return rows;
    }

    function safeParseJson(value, fallback = {}) {
        if (!value || typeof value !== 'string') return fallback;
        try {
            const parsed = JSON.parse(value);
            return parsed && typeof parsed === 'object' ? parsed : fallback;
        } catch (_error) {
            return fallback;
        }
    }

    function normalizeOrderStatus(rawStatus, fallback = 'PENDING') {
        const normalized = normalizeUpper(rawStatus, fallback);
        if (normalized === 'NEW') return 'PENDING';
        return normalized || fallback;
    }

    function normalizeShift(rawShift, fallback = 'MORNING') {
        const normalized = normalizeUpper(rawShift, fallback);
        return ['MORNING', 'EVENING'].includes(normalized) ? normalized : fallback;
    }

    function normalizeScheduleType(rawType, fallback = 'DAILY') {
        const normalized = normalizeUpper(rawType, fallback);
        if (normalized === 'REGULAR') return 'DAILY';
        if (normalized === 'IRREGULAR') return 'CUSTOM';
        if (normalized === 'ONE-TIME') return 'ONE_TIME';
        return normalized || fallback;
    }

    function buildScheduleMap(scheduleEntries = []) {
        if (!Array.isArray(scheduleEntries) || !scheduleEntries.length) return null;
        const rows = scheduleEntries
            .map((row) => ({
                date: compactText(row && row.date),
                qty: Number(row && row.qty)
            }))
            .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && Number.isFinite(row.qty));
        if (!rows.length) return null;
        return rows.reduce((acc, row) => {
            acc[row.date] = row.qty;
            return acc;
        }, {});
    }

    async function resolveCustomerReference({ customerPk = null, customerId = '' }) {
        let resolvedCustomerPk = Number(customerPk);
        let resolvedCustomerId = compactText(customerId);

        if (!Number.isFinite(resolvedCustomerPk) || resolvedCustomerPk <= 0) {
            if (!resolvedCustomerId) throw new Error('Customer reference is required');
            const row = await db.getAsync(`
                SELECT id as "customerPk", customer_id as "customerId"
                FROM customers
                WHERE customer_id = ?
                LIMIT 1
            `, [resolvedCustomerId]);
            if (!row) throw new Error('Customer not found');
            resolvedCustomerPk = Number(row.customerPk);
            resolvedCustomerId = String(row.customerId || resolvedCustomerId);
        } else if (!resolvedCustomerId) {
            const row = await db.getAsync(`
                SELECT customer_id as "customerId"
                FROM customers
                WHERE id = ?
                LIMIT 1
            `, [resolvedCustomerPk]);
            if (!row) throw new Error('Customer not found');
            resolvedCustomerId = String(row.customerId || '');
        }

        return {
            customerPk: resolvedCustomerPk,
            customerId: resolvedCustomerId
        };
    }

    async function loadSubscriptionCandidates(customerPk, { includeDeleted = false } = {}) {
        const numericCustomerPk = Number(customerPk);
        if (!Number.isFinite(numericCustomerPk) || numericCustomerPk <= 0) return [];
        const subscriptionColumns = await getSubscriptionColumns();
        const deletedAtSelect = subscriptionColumns.has('deleted_at') ? 's.deleted_at as "deletedAt"' : 'NULL as "deletedAt"';
        let sql = `
            SELECT
                s.id as "subPk",
                s.sub_id as "subId",
                s.customer_id as "customerPk",
                c.customer_id as "customerId",
                COALESCE(p.product_id, '') as "productId",
                COALESCE(p.name, p.product_id, '') as "productName",
                COALESCE(s.default_qty, 0) as "defaultQty",
                upper(COALESCE(s.status, 'ACTIVE')) as "status",
                upper(COALESCE(s.schedule_type, 'DAILY')) as "scheduleType",
                upper(COALESCE(s.shift, 'MORNING')) as shift,
                ${deletedAtSelect}
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
            WHERE s.customer_id = ?
        `;
        if (!includeDeleted) {
            sql += " AND upper(COALESCE(s.status, 'ACTIVE')) NOT IN ('DELETED', 'INACTIVE')";
        }
        sql += " ORDER BY CASE upper(COALESCE(s.status, 'ACTIVE')) WHEN 'ACTIVE' THEN 0 WHEN 'PAUSED' THEN 1 WHEN 'STOPPED' THEN 2 WHEN 'DELETED' THEN 3 ELSE 4 END, s.id ASC";
        const rows = await db.allAsync(sql, [numericCustomerPk]);
        return Array.isArray(rows) ? rows.map((row) => ({
            subPk: Number(row.subPk || 0),
            subId: String(row.subId || ''),
            customerPk: Number(row.customerPk || numericCustomerPk),
            customerId: String(row.customerId || ''),
            productId: String(row.productId || ''),
            productName: String(row.productName || ''),
            defaultQty: Number(row.defaultQty || 0),
            status: String(row.status || 'ACTIVE').toUpperCase(),
            scheduleType: String(row.scheduleType || 'DAILY').toUpperCase(),
            shift: normalizeShift(row.shift || 'MORNING'),
            deletedAt: row.deletedAt || null
        })) : [];
    }

    async function resolveSubscriptionRecord({
        subscriptionPk = null,
        subscriptionId = '',
        customerPk = null,
        customerId = '',
        productId = '',
        includeDeleted = false,
        preferDeleted = false,
        preferPaused = false
    } = {}) {
        let resolvedCustomerPk = Number(customerPk);
        let resolvedCustomerId = compactText(customerId);
        if ((!Number.isFinite(resolvedCustomerPk) || resolvedCustomerPk <= 0) && resolvedCustomerId) {
            const customerRef = await resolveCustomerReference({ customerId: resolvedCustomerId });
            resolvedCustomerPk = customerRef.customerPk;
            resolvedCustomerId = customerRef.customerId;
        }

        const numericSubscriptionPk = Number(subscriptionPk);
        const normalizedSubscriptionId = compactText(subscriptionId);
        const normalizedProductId = compactText(productId).toUpperCase();
        const subscriptionColumns = await getSubscriptionColumns();
        const deletedAtSelect = subscriptionColumns.has('deleted_at') ? 's.deleted_at as "deletedAt"' : 'NULL as "deletedAt"';

        if (Number.isFinite(numericSubscriptionPk) && numericSubscriptionPk > 0) {
            const row = await db.getAsync(`
                SELECT
                    s.id as "subPk",
                    s.sub_id as "subId",
                    s.customer_id as "customerPk",
                    c.customer_id as "customerId",
                    COALESCE(p.product_id, '') as "productId",
                    COALESCE(p.name, p.product_id, '') as "productName",
                    COALESCE(s.default_qty, 0) as "defaultQty",
                    upper(COALESCE(s.status, 'ACTIVE')) as "status",
                    upper(COALESCE(s.schedule_type, 'DAILY')) as "scheduleType",
                    upper(COALESCE(s.shift, 'MORNING')) as shift,
                    ${deletedAtSelect}
                FROM subscriptions s
                JOIN customers c ON s.customer_id = c.id
                LEFT JOIN products p ON s.product_id = p.id
                WHERE s.id = ?
                LIMIT 1
            `, [numericSubscriptionPk]);
            if (row) {
                if (!includeDeleted && ['DELETED', 'INACTIVE'].includes(String(row.status || '').toUpperCase())) {
                    throw new Error('Subscription is not active');
                }
                return {
                    subPk: Number(row.subPk || 0),
                    subId: String(row.subId || ''),
                    customerPk: Number(row.customerPk || 0),
                    customerId: String(row.customerId || ''),
                    productId: String(row.productId || ''),
                    productName: String(row.productName || ''),
                    defaultQty: Number(row.defaultQty || 0),
                    status: String(row.status || 'ACTIVE').toUpperCase(),
                    scheduleType: String(row.scheduleType || 'DAILY').toUpperCase(),
                    shift: normalizeShift(row.shift || 'MORNING'),
                    deletedAt: row.deletedAt || null
                };
            }
        }

        if (normalizedSubscriptionId) {
            const row = await db.getAsync(`
                SELECT
                    s.id as "subPk",
                    s.sub_id as "subId",
                    s.customer_id as "customerPk",
                    c.customer_id as "customerId",
                    COALESCE(p.product_id, '') as "productId",
                    COALESCE(p.name, p.product_id, '') as "productName",
                    COALESCE(s.default_qty, 0) as "defaultQty",
                    upper(COALESCE(s.status, 'ACTIVE')) as "status",
                    upper(COALESCE(s.schedule_type, 'DAILY')) as "scheduleType",
                    upper(COALESCE(s.shift, 'MORNING')) as shift,
                    ${deletedAtSelect}
                FROM subscriptions s
                JOIN customers c ON s.customer_id = c.id
                LEFT JOIN products p ON s.product_id = p.id
                WHERE s.sub_id = ?
                LIMIT 1
            `, [normalizedSubscriptionId]);
            if (row) {
                if (!includeDeleted && ['DELETED', 'INACTIVE'].includes(String(row.status || '').toUpperCase())) {
                    throw new Error('Subscription is not active');
                }
                return {
                    subPk: Number(row.subPk || 0),
                    subId: String(row.subId || ''),
                    customerPk: Number(row.customerPk || 0),
                    customerId: String(row.customerId || ''),
                    productId: String(row.productId || ''),
                    productName: String(row.productName || ''),
                    defaultQty: Number(row.defaultQty || 0),
                    status: String(row.status || 'ACTIVE').toUpperCase(),
                    scheduleType: String(row.scheduleType || 'DAILY').toUpperCase(),
                    shift: normalizeShift(row.shift || 'MORNING'),
                    deletedAt: row.deletedAt || null
                };
            }
        }

        if (!Number.isFinite(resolvedCustomerPk) || resolvedCustomerPk <= 0) {
            throw new Error('Subscription reference is missing a valid customer');
        }

        const candidates = await loadSubscriptionCandidates(resolvedCustomerPk, { includeDeleted });
        if (!candidates.length) throw new Error('No subscription found for the customer');

        if (normalizedProductId) {
            const matches = candidates.filter((row) => String(row.productId || '').toUpperCase() === normalizedProductId);
            if (matches.length === 1) return matches[0];
            if (matches.length > 1) throw new Error('Multiple subscriptions matched the requested product');
        }

        if (preferDeleted) {
            const deletedMatches = candidates.filter((row) => ['DELETED', 'INACTIVE'].includes(String(row.status || '').toUpperCase()));
            if (deletedMatches.length === 1) return deletedMatches[0];
            if (deletedMatches.length > 1) throw new Error('Multiple deleted subscriptions matched the customer');
        }

        if (preferPaused) {
            const pausedMatches = candidates.filter((row) => String(row.status || '').toUpperCase() === 'PAUSED');
            if (pausedMatches.length === 1) return pausedMatches[0];
        }

        const activeish = candidates.filter((row) => !['STOPPED', 'DELETED', 'INACTIVE'].includes(String(row.status || '').toUpperCase()));
        if (activeish.length === 1) return activeish[0];
        if (candidates.length === 1) return candidates[0];
        throw new Error('Subscription could not be resolved uniquely');
    }

    async function changeSubscriptionStatus(scopedDb, subId, subPk, status, reason) {
        const nextStatus = normalizeUpper(status);
        if (scopedDb && typeof scopedDb.changeSubscriptionStatus === 'function') {
            return Promise.resolve(scopedDb.changeSubscriptionStatus(subId, nextStatus, reason));
        }
        await db.runAsync('UPDATE subscriptions SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [nextStatus, subPk]);
        return { success: true, subId, status: nextStatus, reason: String(reason || '') };
    }

    async function applySubscriptionAction({ scopedDb = null, action = {}, actorEmail = '' }) {
        if (!subscriptionService) throw new Error('Subscription service unavailable');
        const intent = normalizeUpper(action.intent);
        if (!intent) throw new Error('Subscription action intent is required');
        const today = /^\d{4}-\d{2}-\d{2}$/.test(String(action.today || '')) ? String(action.today) : toLocalIsoDate(new Date());
        const includeDeleted = intent === 'RESTORE_SUBSCRIPTION';
        const subscription = action.subscription && Number(action.subscription.subPk || 0) > 0
            ? action.subscription
            : await resolveSubscriptionRecord({
                subscriptionPk: action.selectedSubscriptionPk,
                subscriptionId: action.selectedSubscriptionId,
                customerPk: action.customerPk,
                customerId: action.customerId,
                productId: action.productId,
                includeDeleted,
                preferDeleted: intent === 'RESTORE_SUBSCRIPTION',
                preferPaused: intent === 'START'
            });
        const reason = compactText(action.summary || action.rawText || action.reason || ('Internal action ' + intent));

        if (intent === 'PAUSE') {
            const start = compactText(action.startDate) || today;
            const end = compactText(action.endDate) || start;
            const result = await Promise.resolve(subscriptionService.pauseRange({
                subPk: subscription.subPk,
                startDate: start,
                endDate: end,
                reason
            }));
            if (start <= today && end >= today) {
                await changeSubscriptionStatus(scopedDb, subscription.subId, subscription.subPk, 'PAUSED', reason);
            }
            return { subId: subscription.subId, customerId: subscription.customerId, action: intent, startDate: start, endDate: end, count: Number(result && result.count || 0) };
        }

        if (intent === 'START') {
            const resumeDate = compactText(action.startDate) || today;
            await db.runAsync("DELETE FROM calendar_overrides WHERE sub_id = ? AND action IN ('PAUSE', 'STOP') AND date >= ?", [subscription.subPk, resumeDate]);
            await changeSubscriptionStatus(scopedDb, subscription.subId, subscription.subPk, 'ACTIVE', reason);
            return { subId: subscription.subId, customerId: subscription.customerId, action: intent, resumeDate };
        }

        if (intent === 'STOP') {
            const stopDate = compactText(action.startDate) || today;
            await db.runAsync(`
                INSERT INTO calendar_overrides (sub_id, date, action, new_qty, reason)
                VALUES (?, ?, ?, NULL, ?)
                ON CONFLICT(sub_id, date) DO UPDATE SET
                    action = excluded.action,
                    new_qty = excluded.new_qty,
                    reason = excluded.reason
            `, [subscription.subPk, stopDate, 'STOP', reason]);
            if (stopDate <= today) {
                await changeSubscriptionStatus(scopedDb, subscription.subId, subscription.subPk, 'STOPPED', reason);
            }
            return { subId: subscription.subId, customerId: subscription.customerId, action: intent, stopDate, scheduled: stopDate > today };
        }

        if (intent === 'SKIP_DAY') {
            const skipDate = compactText(action.startDate) || today;
            const result = await Promise.resolve(subscriptionService.skipDay({
                subPk: subscription.subPk,
                subId: subscription.subId,
                date: skipDate,
                reason
            }));
            return { subId: subscription.subId, customerId: subscription.customerId, action: intent, skipDate, result };
        }

        if (intent === 'DAY_BY_DAY') {
            const schedule = buildScheduleMap(action.scheduleEntries);
            if (!schedule) throw new Error('Day-by-day action requires schedule entries');
            const firstQty = Object.values(schedule)[0];
            const updated = await Promise.resolve(subscriptionService.updateSubscriptionSchedule({
                subPk: subscription.subPk,
                body: {
                    scheduleType: 'DAY_BY_DAY',
                    schedule,
                    defaultQty: Number.isFinite(Number(action.quantity)) ? Number(action.quantity) : Number(firstQty || subscription.defaultQty || 0)
                }
            }));
            return { subId: subscription.subId, customerId: subscription.customerId, action: intent, updated };
        }

        if (intent === 'QTY_CHANGE') {
            const quantity = Number(action.quantity);
            if (!Number.isFinite(quantity)) throw new Error('Quantity change requires quantity');
            const mode = normalizeUpper(action.quantityMode, 'SET');
            const dates = enumerateDateRange(action.startDate, action.endDate || action.startDate);
            if (dates.length) {
                const baseQty = Number(subscription.defaultQty || 0);
                const updates = dates.map((date) => {
                    let nextQty = quantity;
                    if (mode === 'INCREASE') nextQty = baseQty + quantity;
                    if (mode === 'REDUCE') nextQty = Math.max(0, baseQty - quantity);
                    return { date, action: 'QTY_CHANGE', qty: nextQty, reason };
                });
                const result = await Promise.resolve(subscriptionService.bulkUpdate({ subPk: subscription.subPk, updates }));
                return {
                    subId: subscription.subId,
                    customerId: subscription.customerId,
                    productId: subscription.productId,
                    productName: subscription.productName,
                    action: intent,
                    count: Number(result && result.count || updates.length),
                    quantityMode: mode,
                    requestedQty: quantity,
                    previousQty: baseQty,
                    effectiveQty: Number(updates[0] && updates[0].qty || 0),
                    startDate: dates[0] || '',
                    endDate: dates[dates.length - 1] || dates[0] || '',
                    dates
                };
            }
            let targetQty = quantity;
            const baseQty = Number(subscription.defaultQty || 0);
            if (mode === 'INCREASE') targetQty = baseQty + quantity;
            if (mode === 'REDUCE') targetQty = Math.max(0, baseQty - quantity);
            const updated = await Promise.resolve(subscriptionService.updateSubscription({
                subPk: subscription.subPk,
                body: { qty: targetQty }
            }));
            return {
                subId: subscription.subId,
                customerId: subscription.customerId,
                productId: subscription.productId,
                productName: subscription.productName,
                action: intent,
                qty: targetQty,
                previousQty: baseQty,
                effectiveQty: targetQty,
                quantityMode: mode,
                requestedQty: quantity,
                updated
            };
        }

        if (intent === 'SHIFT_CHANGE') {
            const nextShift = normalizeShift(action.shift, '');
            if (!nextShift) throw new Error('Shift change requires MORNING or EVENING');
            const updated = await Promise.resolve(subscriptionService.updateSubscription({
                subPk: subscription.subPk,
                body: { shift: nextShift }
            }));
            return { subId: subscription.subId, customerId: subscription.customerId, action: intent, shift: nextShift, updated };
        }

        if (intent === 'PRODUCT_REPLACE') {
            const nextProductId = compactText(action.replacementProductId || action.nextProductId);
            if (!nextProductId) throw new Error('Product replace requires replacementProductId');
            const updated = await Promise.resolve(subscriptionService.updateSubscription({
                subPk: subscription.subPk,
                body: { productId: nextProductId }
            }));
            return { subId: subscription.subId, customerId: subscription.customerId, action: intent, productId: nextProductId, updated };
        }

        if (intent === 'MODE_CHANGE') {
            const nextScheduleType = normalizeScheduleType(action.scheduleType || action.pattern || action.mode, 'DAILY');
            const schedule = buildScheduleMap(action.scheduleEntries);
            if (nextScheduleType === 'DAY_BY_DAY' && !schedule) {
                throw new Error('Day-by-day mode change requires schedule entries');
            }
            const defaultQty = Number.isFinite(Number(action.quantity))
                ? Number(action.quantity)
                : (schedule ? Number(Object.values(schedule)[0] || subscription.defaultQty || 0) : Number(subscription.defaultQty || 0));
            const updated = await Promise.resolve(subscriptionService.updateSubscriptionSchedule({
                subPk: subscription.subPk,
                body: {
                    scheduleType: nextScheduleType,
                    schedule: schedule || null,
                    defaultQty
                }
            }));
            return { subId: subscription.subId, customerId: subscription.customerId, action: intent, scheduleType: nextScheduleType, updated };
        }

        if (intent === 'DELETE_SUBSCRIPTION') {
            const subscriptionColumns = await getSubscriptionColumns();
            const sets = [];
            const values = [];
            if (subscriptionColumns.has('deleted_at')) sets.push('deleted_at = CURRENT_TIMESTAMP');
            if (subscriptionColumns.has('deleted_by')) {
                sets.push('deleted_by = ?');
                values.push(compactText(actorEmail) || 'SYSTEM');
            }
            sets.push("status = 'DELETED'");
            sets.push('updated_at = CURRENT_TIMESTAMP');
            values.push(subscription.subPk);
            await db.runAsync(`UPDATE subscriptions SET ${sets.join(', ')} WHERE id = ?`, values);
            return { subId: subscription.subId, customerId: subscription.customerId, action: intent, status: 'DELETED' };
        }

        if (intent === 'RESTORE_SUBSCRIPTION') {
            const subscriptionColumns = await getSubscriptionColumns();
            const sets = [];
            if (subscriptionColumns.has('deleted_at')) sets.push('deleted_at = NULL');
            if (subscriptionColumns.has('deleted_by')) sets.push('deleted_by = NULL');
            sets.push("status = 'ACTIVE'");
            sets.push('updated_at = CURRENT_TIMESTAMP');
            await db.runAsync(`UPDATE subscriptions SET ${sets.join(', ')} WHERE id = ?`, [subscription.subPk]);
            return { subId: subscription.subId, customerId: subscription.customerId, action: intent, status: 'ACTIVE' };
        }

        throw new Error('Unsupported subscription action: ' + intent);
    }

    async function resolveOrderRecord({ orderId = '', customerPk = null, customerId = '' } = {}) {
        const normalizedOrderId = compactText(orderId);
        if (normalizedOrderId) {
            const row = await db.getAsync(`
                SELECT
                    po.id as "orderPk",
                    po.order_id as "orderId",
                    po.status,
                    po.payload_json as "payloadJson",
                    po.customer_id as "customerPk",
                    c.customer_id as "customerId"
                FROM portal_orders po
                JOIN customers c ON po.customer_id = c.id
                WHERE po.order_id = ?
                LIMIT 1
            `, [normalizedOrderId]);
            if (!row) throw new Error('Order not found');
            return {
                orderPk: Number(row.orderPk || 0),
                orderId: String(row.orderId || normalizedOrderId),
                customerPk: Number(row.customerPk || 0),
                customerId: String(row.customerId || ''),
                status: normalizeOrderStatus(row.status, 'PENDING'),
                payload: safeParseJson(row.payloadJson, {})
            };
        }

        const customerRef = await resolveCustomerReference({ customerPk, customerId });
        const row = await db.getAsync(`
            SELECT
                po.id as "orderPk",
                po.order_id as "orderId",
                po.status,
                po.payload_json as "payloadJson",
                po.customer_id as "customerPk",
                c.customer_id as "customerId"
            FROM portal_orders po
            JOIN customers c ON po.customer_id = c.id
            WHERE po.customer_id = ?
            ORDER BY CASE upper(COALESCE(po.status, 'PENDING'))
                WHEN 'PENDING' THEN 0
                WHEN 'NEW' THEN 0
                WHEN 'CONFIRMED' THEN 1
                WHEN 'PACKED' THEN 2
                WHEN 'DELIVERED' THEN 3
                WHEN 'CANCELLED' THEN 4
                ELSE 5
            END, datetime(po.created_at) DESC, po.id DESC
            LIMIT 1
        `, [customerRef.customerPk]);
        if (!row) throw new Error('Order not found');
        return {
            orderPk: Number(row.orderPk || 0),
            orderId: String(row.orderId || ''),
            customerPk: Number(row.customerPk || customerRef.customerPk),
            customerId: String(row.customerId || customerRef.customerId),
            status: normalizeOrderStatus(row.status, 'PENDING'),
            payload: safeParseJson(row.payloadJson, {})
        };
    }

    async function updateOrder({
        orderId = '',
        customerPk = null,
        customerId = '',
        items,
        status = '',
        source = 'INTERNAL',
        rawText = '',
        summary = '',
        actorEmail = null,
        actorRole = null,
        correlationId = null,
        tenantId = defaultTenantId,
        extraPayload = {}
    }) {
        const existing = await resolveOrderRecord({ orderId, customerPk, customerId });
        const nextStatus = normalizeOrderStatus(status || existing.status, existing.status || 'PENDING');
        const payload = {
            ...(existing.payload && typeof existing.payload === 'object' ? existing.payload : {}),
            ...(extraPayload && typeof extraPayload === 'object' ? extraPayload : {}),
            customerId: existing.customerId,
            source,
            rawText,
            summary,
            items: items !== undefined ? (Array.isArray(items) ? items : []) : (Array.isArray(existing.payload && existing.payload.items) ? existing.payload.items : []),
            updatedAt: new Date().toISOString(),
            updatedBy: actorEmail || null,
            updatedRole: actorRole || null,
            correlationId: correlationId || existing.payload?.correlationId || null
        };

        await db.runAsync('UPDATE portal_orders SET status = ?, payload_json = ? WHERE id = ?', [
            nextStatus,
            JSON.stringify(payload),
            existing.orderPk
        ]);

        if (outboxService && typeof outboxService.enqueue === 'function') {
            const eventType = nextStatus === 'CANCELLED' ? 'ORDER.CANCELLED' : 'ORDER.UPDATED';
            Promise.resolve(outboxService.enqueue({
                tenantId: String(tenantId || defaultTenantId),
                eventType,
                aggregateType: 'ORDER',
                aggregateId: existing.orderId,
                payload: {
                    orderId: existing.orderId,
                    customerId: existing.customerId,
                    customerPk: existing.customerPk,
                    status: nextStatus,
                    items: payload.items,
                    actor: actorEmail || null,
                    correlationId: correlationId || null
                }
            })).catch((error) => {
                console.error('[OUTBOX] Failed to enqueue ' + eventType + ':', error.message || error);
            });
        }

        return {
            orderId: existing.orderId,
            status: nextStatus,
            customerId: existing.customerId,
            customerPk: existing.customerPk,
            payload
        };
    }
    async function applyCustomerUpdate({ customerPk, patch = {}, returnCustomer = true }) {
        const numericCustomerPk = Number(customerPk);
        if (!Number.isFinite(numericCustomerPk) || numericCustomerPk <= 0) {
            throw new Error('Customer update requires a valid customerPk');
        }
        const { payload, updatedFields } = normalizeCustomerPatch(patch);
        if (!updatedFields.length) throw new Error('No valid fields to update');

        const sets = [];
        const values = [];

        if (Object.prototype.hasOwnProperty.call(payload, 'name')) {
            sets.push('name = ?');
            values.push(payload.name);
        }
        if (Object.prototype.hasOwnProperty.call(payload, 'mobile')) {
            sets.push('mobile = ?');
            values.push(payload.mobile);
        }
        if (Object.prototype.hasOwnProperty.call(payload, 'address')) {
            sets.push('address = ?');
            values.push(payload.address);
        }
        if (Object.prototype.hasOwnProperty.call(payload, 'subArea')) {
            sets.push('sub_area = ?');
            values.push(payload.subArea);
        }
        if (Object.prototype.hasOwnProperty.call(payload, 'marketingBy')) {
            sets.push('marketing_by = ?');
            values.push(payload.marketingBy);
        }
        if (Object.prototype.hasOwnProperty.call(payload, 'paymentMode')) {
            sets.push('payment_mode = ?');
            values.push(payload.paymentMode);
        }
        if (Object.prototype.hasOwnProperty.call(payload, 'status')) {
            sets.push('status = ?');
            values.push(payload.status);
        }
        if (Object.prototype.hasOwnProperty.call(payload, 'prevBalance')) {
            sets.push('prev_balance = ?');
            values.push(payload.prevBalance);
        }
        if (Object.prototype.hasOwnProperty.call(payload, 'balance')) {
            sets.push('balance = ?');
            values.push(payload.balance);
        }
        if (Object.prototype.hasOwnProperty.call(payload, 'lat')) {
            sets.push('lat = ?');
            values.push(payload.lat);
        }
        if (Object.prototype.hasOwnProperty.call(payload, 'lng')) {
            sets.push('lng = ?');
            values.push(payload.lng);
        }
        if (Object.prototype.hasOwnProperty.call(payload, 'housePhotoUrl')) {
            sets.push('house_photo_url = ?');
            values.push(payload.housePhotoUrl);
        }
        if (Object.prototype.hasOwnProperty.call(payload, 'email')) {
            sets.push('email = ?');
            values.push(payload.email);
        }

        let resolvedAreaPk = null;
        let resolvedAreaId = '';
        if (Object.prototype.hasOwnProperty.call(payload, 'areaId')) {
            const area = await resolveArea(payload.areaId);
            resolvedAreaPk = area.areaPk;
            resolvedAreaId = area.areaId;
            sets.push('area_id = ?');
            values.push(resolvedAreaPk);
        }

        if (Object.prototype.hasOwnProperty.call(payload, 'deliveryUserId')) {
            const deliveryPk = await resolveDeliveryUser(payload.deliveryUserId);
            sets.push('delivery_user_id = ?');
            values.push(deliveryPk);
        }

        await ensureSubAreaIfNeeded({
            customerPk: numericCustomerPk,
            areaPk: resolvedAreaPk,
            areaId: resolvedAreaId,
            subArea: payload.subArea
        });

        sets.push('updated_at = CURRENT_TIMESTAMP');
        values.push(numericCustomerPk);
        await db.runAsync(`UPDATE customers SET ${sets.join(', ')} WHERE id = ?`, values);

        if (!returnCustomer) {
            return { updatedFields, customer: null };
        }

        const customer = await readCustomer(numericCustomerPk);
        return {
            updatedFields,
            customer: customer
                ? {
                    ...customer,
                    prevBalance: Number(customer.prevBalance || 0),
                    balance: Number(customer.balance || 0),
                    lat: customer.lat === null ? null : Number(customer.lat),
                    lng: customer.lng === null ? null : Number(customer.lng)
                }
                : null
        };
    }

    async function applyOnboarding({ scopedDb, onboarding = {}, actorEmail = '' }) {
        if (!scopedDb || typeof scopedDb.createCustomer !== 'function' || typeof scopedDb.addSubscription !== 'function') {
            throw new Error('Onboarding service unavailable');
        }

        const name = compactText(onboarding.name);
        const mobileDigits = String(onboarding.mobile || '').replace(/\D+/g, '').slice(-10);
        const areaId = compactText(onboarding.areaId);
        const productId = compactText(onboarding.productId);
        const qty = Number(onboarding.qty || 0);
        if (!name || mobileDigits.length !== 10 || !areaId || !productId || !Number.isFinite(qty) || qty <= 0) {
            throw new Error('Onboarding request details are incomplete');
        }

        const customerStatus = normalizeOnboardingStatus(onboarding.customerType || onboarding.status);
        const createdCustomer = await Promise.resolve(scopedDb.createCustomer({
            name,
            mobile: mobileDigits,
            address: compactText(onboarding.address),
            areaId,
            initialBalance: 0,
            paymentMode: normalizeUpper(onboarding.paymentMode, 'CASH'),
            subArea: compactText(onboarding.subArea),
            deliveryUserId: compactText(onboarding.deliveryUserId) || null,
            marketingBy: compactText(onboarding.marketingBy) || compactText(actorEmail) || null,
            status: customerStatus,
            lat: toFiniteNumberOrNull(onboarding.lat),
            lng: toFiniteNumberOrNull(onboarding.lng),
            email: normalizeCustomerValue(onboarding.email, { lower: true, nullable: true })
        }));

        const scheduleEntries = Array.isArray(onboarding.scheduleEntries) ? onboarding.scheduleEntries.filter((row) => row && row.date) : [];
        const schedule = scheduleEntries.length
            ? scheduleEntries.reduce((acc, row) => {
                acc[String(row.date)] = Number(row.qty || 0);
                return acc;
            }, {})
            : null;

        const subResult = await Promise.resolve(scopedDb.addSubscription({
            customerId: createdCustomer.customerId,
            productId,
            defaultQty: qty,
            shift: compactText(onboarding.shift) || 'MORNING',
            startDate: compactText(onboarding.startDate) || null,
            scheduleType: schedule ? 'DAY_BY_DAY' : (compactText(onboarding.scheduleType) || 'DAILY'),
            schedule
        }));

        return {
            customerId: createdCustomer.customerId,
            customer: createdCustomer,
            subId: subResult && subResult.subId ? subResult.subId : null
        };
    }

    async function createOrder({
        customerPk = null,
        customerId = '',
        items = [],
        status = 'NEW',
        source = 'INTERNAL',
        rawText = '',
        summary = '',
        actorEmail = null,
        actorRole = null,
        correlationId = null,
        tenantId = defaultTenantId,
        extraPayload = {}
    }) {
        const customerRef = await resolveCustomerReference({ customerPk, customerId });
        const resolvedCustomerPk = customerRef.customerPk;
        const resolvedCustomerId = customerRef.customerId;

        let orderId = 'ORD' + Date.now();
        while (await db.getAsync('SELECT 1 as present FROM portal_orders WHERE order_id = ? LIMIT 1', [orderId])) {
            orderId = 'ORD' + Date.now() + String(Math.floor(Math.random() * 10));
        }

        const normalizedStatus = normalizeOrderStatus(status, 'PENDING');
        const payload = {
            ...(extraPayload && typeof extraPayload === 'object' ? extraPayload : {}),
            customerId: resolvedCustomerId,
            source,
            rawText,
            summary,
            items: Array.isArray(items) ? items : [],
            submittedAt: new Date().toISOString(),
            requestedBy: actorEmail || null,
            requestedRole: actorRole || null,
            correlationId: correlationId || null
        };

        await db.runAsync(`
            INSERT INTO portal_orders (order_id, customer_id, status, payload_json, created_at)
            VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
        `, [orderId, resolvedCustomerPk, normalizedStatus, JSON.stringify(payload)]);

        if (outboxService && typeof outboxService.enqueue === 'function') {
            Promise.resolve(outboxService.enqueue({
                tenantId: String(tenantId || defaultTenantId),
                eventType: 'ORDER.PLACED',
                aggregateType: 'ORDER',
                aggregateId: orderId,
                payload: {
                    orderId,
                    customerId: resolvedCustomerId,
                    customerPk: resolvedCustomerPk,
                    source,
                    items: Array.isArray(items) ? items : [],
                    actor: actorEmail || null,
                    correlationId: correlationId || null
                }
            })).catch((error) => {
                console.error('[OUTBOX] Failed to enqueue ORDER.PLACED:', error.message || error);
            });
        }

        return {
            orderId,
            status: normalizedStatus,
            customerId: resolvedCustomerId,
            customerPk: resolvedCustomerPk,
            payload
        };
    }

    return {
        normalizeCustomerPatch,
        applyCustomerUpdate,
        applyOnboarding,
        applySubscriptionAction,
        createOrder,
        updateOrder
    };
}
module.exports = {
    createInternalActionService
};



