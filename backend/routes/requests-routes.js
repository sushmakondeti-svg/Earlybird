'use strict';

const REQUEST_REASON_TAXONOMY = Object.freeze({
    PAUSE: ['Vacation', 'Festival', 'Traveling', 'Health', 'Other'],
    STOP: ['Moving out', 'Quality issue', 'Price issue', 'Switched provider', 'Other'],
    QTY_CHANGE: ['Family size change', 'Seasonal', 'Customer request', 'Other'],
    ADD_PRODUCT: ['Customer request', 'Upsell', 'Trial', 'Other'],
    DISPUTE: ['Wrong quantity', 'Not delivered', 'Quality issue', 'Double charged', 'Other']
});

const REQUEST_REASON_TYPE_ALIASES = Object.freeze({
    CHANGE: 'QTY_CHANGE',
    CANCEL: 'STOP',
    GENERAL: 'QTY_CHANGE'
});

const REQUEST_COUNTS_CACHE_TTL_MS = 15000;
const requestCountsCache = new Map();

function buildRequestScopeCacheKey(req) {
    const tenantId = String(req.tenantId || 'CITY_DEFAULT');
    const role = String(req.user?.role || 'ANON');
    const email = String(req.user?.email || 'anon');
    return `${tenantId}|${role}|${email}`;
}

function readRequestCountsCache(req) {
    const key = buildRequestScopeCacheKey(req);
    const entry = requestCountsCache.get(key);
    if (!entry) return null;
    if ((Date.now() - entry.at) > REQUEST_COUNTS_CACHE_TTL_MS) {
        requestCountsCache.delete(key);
        return null;
    }
    return entry.value;
}

function writeRequestCountsCache(req, value) {
    requestCountsCache.set(buildRequestScopeCacheKey(req), {
        at: Date.now(),
        value
    });
}

function clearRequestCountsCache() {
    requestCountsCache.clear();
}

function normalizeRequestReasonType(rawType) {
    const candidate = String(rawType || '').trim().toUpperCase();
    if (!candidate) return 'QTY_CHANGE';
    if (REQUEST_REASON_TAXONOMY[candidate]) return candidate;
    if (REQUEST_REASON_TYPE_ALIASES[candidate]) return REQUEST_REASON_TYPE_ALIASES[candidate];
    return 'QTY_CHANGE';
}

function safeParseJson(value) {
    if (!value || typeof value !== 'string') return null;
    try {
        return JSON.parse(value);
    } catch (_error) {
        return null;
    }
}

function normalizeRequestStatusFilter(rawStatus) {
    const candidate = String(rawStatus || '').trim().toUpperCase();
    if (!candidate) return 'PENDING';
    if (candidate === 'ALL') return '';
    return candidate;
}

function normalizeOptionalEmail(value) {
    return String(value || '').trim().toLowerCase();
}

function normalizeOptionalUpper(value) {
    return String(value || '').trim().toUpperCase();
}

function pickFirstNonEmpty(...values) {
    for (const value of values) {
        if (value === null || value === undefined) continue;
        const textValue = String(value).trim();
        if (textValue) return textValue;
    }
    return '';
}

function asObject(value) {
    return value && typeof value === 'object' ? value : {};
}

function extractPaymentActionDetails(rawDetails) {
    const details = asObject(safeParseJson(rawDetails));
    const payment = asObject(details.payment);
    const amountValue = details.amount !== undefined && details.amount !== null
        ? details.amount
        : payment.amount;
    const amount = Number(amountValue || 0);
    return {
        customerId: pickFirstNonEmpty(details.customerId, payment.customerId),
        amount: Number.isFinite(amount) ? amount : 0,
        method: pickFirstNonEmpty(details.method, payment.method, payment.mode, 'CASH'),
        notes: pickFirstNonEmpty(details.notes, payment.notes),
        month: pickFirstNonEmpty(details.month, payment.month),
        paymentDate: pickFirstNonEmpty(details.paymentDate, payment.paymentDate, payment.date)
    };
}

function toFiniteNumberOrNull(value) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function extractCustomerUpdateActionDetails(rawDetails) {
    const details = asObject(safeParseJson(rawDetails));
    const customerUpdate = asObject(details.customerUpdate);
    return {
        customerId: pickFirstNonEmpty(details.customerId, customerUpdate.customerId),
        name: pickFirstNonEmpty(details.name, customerUpdate.name),
        mobile: pickFirstNonEmpty(details.mobile, customerUpdate.mobile),
        address: pickFirstNonEmpty(details.address, customerUpdate.address),
        areaId: pickFirstNonEmpty(details.areaId, customerUpdate.areaId),
        subArea: pickFirstNonEmpty(details.subArea, customerUpdate.subArea),
        email: pickFirstNonEmpty(details.email, customerUpdate.email),
        lat: customerUpdate.lat !== undefined ? customerUpdate.lat : details.lat,
        lng: customerUpdate.lng !== undefined ? customerUpdate.lng : details.lng,
        fields: Array.isArray(customerUpdate.fields) ? customerUpdate.fields : []
    };
}

function extractOnboardingActionDetails(rawDetails) {
    const details = asObject(safeParseJson(rawDetails));
    const onboarding = asObject(details.onboarding);
    const area = asObject(details.area);
    const product = asObject(details.product);
    const qtyValue = onboarding.qty !== undefined && onboarding.qty !== null ? onboarding.qty : details.qty;
    return {
        customerId: pickFirstNonEmpty(details.customerId, onboarding.customerId),
        name: pickFirstNonEmpty(details.name, onboarding.name),
        mobile: pickFirstNonEmpty(details.mobile, onboarding.mobile),
        address: pickFirstNonEmpty(details.address, onboarding.address),
        areaId: pickFirstNonEmpty(details.areaId, onboarding.areaId, area.areaId),
        subArea: pickFirstNonEmpty(details.subArea, onboarding.subArea),
        productId: pickFirstNonEmpty(details.productId, onboarding.productId, product.productId),
        qty: Number(qtyValue || 0),
        startDate: pickFirstNonEmpty(details.startDate, onboarding.startDate),
        customerType: pickFirstNonEmpty(details.customerType, onboarding.customerType),
        email: pickFirstNonEmpty(details.email, onboarding.email),
        lat: onboarding.lat !== undefined ? onboarding.lat : details.lat,
        lng: onboarding.lng !== undefined ? onboarding.lng : details.lng
    };
}

function formatRequestLocalDate(date) {
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return '';
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0')
    ].join('-');
}

function normalizeRequestDateValue(raw) {
    const textValue = String(raw || '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(textValue) ? textValue : '';
}

function parseRequestIsoDate(value) {
    const normalized = normalizeRequestDateValue(value);
    if (!normalized) return null;
    const [year, month, day] = normalized.split('-').map(Number);
    const parsed = new Date(year, month - 1, day);
    if (!Number.isFinite(parsed.getTime())) return null;
    if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) return null;
    return parsed;
}

function enumerateRequestDates(startDate, endDate) {
    const startObj = parseRequestIsoDate(startDate);
    const endObj = parseRequestIsoDate(endDate || startDate);
    if (!startObj || !endObj || startObj > endObj) return [];
    const dates = [];
    for (let day = new Date(startObj.getFullYear(), startObj.getMonth(), startObj.getDate()); day <= endObj; day.setDate(day.getDate() + 1)) {
        dates.push(formatRequestLocalDate(day));
    }
    return dates;
}

function extractOpsSubscriptionActionDetails(rawDetails) {
    const details = asObject(safeParseJson(rawDetails));
    const selectedCustomer = asObject(details.selectedCustomer);
    const selectedSubscription = asObject(details.selectedSubscription);
    const product = asObject(details.product);
    const replacementProduct = asObject(details.replacementProduct);
    const quantityValue = details.quantity !== undefined && details.quantity !== null ? details.quantity : details.qty;
    const scheduleEntries = Array.isArray(details.scheduleEntries)
        ? details.scheduleEntries
            .map((row) => ({
                date: normalizeRequestDateValue(row && row.date),
                qty: Number(row && row.qty)
            }))
            .filter((row) => row.date && Number.isFinite(row.qty))
        : [];
    return {
        customerId: pickFirstNonEmpty(details.customerId, selectedCustomer.customerId),
        selectedSubscriptionId: pickFirstNonEmpty(details.subId, selectedSubscription.subId),
        selectedSubscriptionPk: toFiniteNumberOrNull(selectedSubscription.subPk),
        productId: pickFirstNonEmpty(details.productId, product.productId, selectedSubscription.productId),
        replacementProductId: pickFirstNonEmpty(details.replacementProductId, details.nextProductId, replacementProduct.productId),
        quantity: Number(quantityValue || 0),
        quantityMode: pickFirstNonEmpty(details.quantityMode, 'SET').toUpperCase(),
        startDate: normalizeRequestDateValue(details.startDate),
        endDate: normalizeRequestDateValue(details.endDate),
        scheduleType: pickFirstNonEmpty(details.scheduleType, details.pattern, details.mode),
        shift: pickFirstNonEmpty(details.shift),
        scheduleEntries,
        rawText: pickFirstNonEmpty(details.rawText, details.summary),
        summary: pickFirstNonEmpty(details.summary, details.note)
    };
}

function extractOrderActionDetails(rawDetails) {
    const details = asObject(safeParseJson(rawDetails));
    const selectedCustomer = asObject(details.selectedCustomer);
    const selectedOrder = asObject(details.selectedOrder);
    const orderItems = Array.isArray(details.orderItems)
        ? details.orderItems
            .map((item) => ({
                productId: pickFirstNonEmpty(item && item.productId),
                productName: pickFirstNonEmpty(item && item.productName),
                sourceText: pickFirstNonEmpty(item && item.sourceText),
                qty: Number(item && item.qty),
                unit: pickFirstNonEmpty(item && item.unit),
                rate: Number(item && item.rate)
            }))
            .filter((item) => Number.isFinite(item.qty) && item.qty > 0 && (item.productId || item.sourceText))
        : [];
    return {
        customerId: pickFirstNonEmpty(details.customerId, selectedCustomer.customerId),
        orderId: pickFirstNonEmpty(details.orderId, selectedOrder.orderId),
        orderStatus: pickFirstNonEmpty(details.orderStatus, details.status, selectedOrder.status),
        orderItems,
        rawText: pickFirstNonEmpty(details.rawText, details.summary),
        summary: pickFirstNonEmpty(details.summary, details.note)
    };
}

function enrichRequestRow(row) {
    const detailsData = row && row.detailsData && typeof row.detailsData === 'object'
        ? row.detailsData
        : safeParseJson(row && row.details);
    const metaData = row && row.metaData && typeof row.metaData === 'object'
        ? row.metaData
        : safeParseJson(row && row.metaJson);
    const selectedCustomer = asObject(detailsData && detailsData.selectedCustomer);
    const paymentData = asObject(detailsData && detailsData.payment);
    const onboardingData = asObject(detailsData && detailsData.onboarding);
    const areaData = asObject(detailsData && detailsData.area);
    const productData = asObject(detailsData && detailsData.product);

    const customerId = pickFirstNonEmpty(
        row.customerId,
        selectedCustomer.customerId,
        detailsData && detailsData.customerId,
        paymentData.customerId,
        metaData && metaData.customerId
    );
    const customerName = pickFirstNonEmpty(
        row.customerName,
        selectedCustomer.name,
        detailsData && detailsData.customerName,
        onboardingData.name,
        metaData && metaData.customerName
    );
    const areaId = pickFirstNonEmpty(
        row.areaId,
        selectedCustomer.areaId,
        areaData.areaId,
        onboardingData.areaId,
        metaData && metaData.areaId
    );
    const areaName = pickFirstNonEmpty(
        row.areaName,
        selectedCustomer.areaName,
        areaData.areaName,
        metaData && metaData.areaName
    );
    const deliveryUserId = normalizeOptionalEmail(pickFirstNonEmpty(
        row.deliveryUserId,
        selectedCustomer.deliveryUserId,
        metaData && metaData.deliveryUserId
    ));
    const marketingBy = normalizeOptionalEmail(pickFirstNonEmpty(
        row.marketingBy,
        selectedCustomer.marketingBy,
        metaData && metaData.marketingBy
    ));
    const productId = pickFirstNonEmpty(
        row.productId,
        detailsData && detailsData.productId,
        productData.productId,
        onboardingData.productId,
        paymentData.productId,
        metaData && metaData.productId
    );
    const productName = pickFirstNonEmpty(
        row.productName,
        productData.productName,
        onboardingData.productName,
        metaData && metaData.productName
    );
    const amount = Number(
        row.amount !== undefined && row.amount !== null
            ? row.amount
            : (detailsData && detailsData.amount !== undefined ? detailsData.amount : paymentData.amount)
    );

    return {
        id: row.requestId,
        requestId: row.requestId,
        type: row.type,
        status: row.status,
        details: row.details,
        detailsData,
        metaJson: row.metaJson || '',
        metaData,
        createdBy: row.createdBy,
        note: row.note || '',
        createdAt: row.createdAt,
        customerId,
        customerName,
        productId,
        productName,
        deliveryUserId,
        marketingBy,
        areaId,
        areaName,
        source: row.source,
        amount: Number.isFinite(amount) ? amount : 0,
        method: pickFirstNonEmpty(row.method, paymentData.method, paymentData.mode),
        paymentDate: pickFirstNonEmpty(row.paymentDate, paymentData.paymentDate, paymentData.date),
        month: pickFirstNonEmpty(row.month, paymentData.month)
    };
}

function registerRequestsRoutes({
    app,
    db,
    requireAdmin,
    requireRoles,
    getScopedAreaIds,
    resolveScopedCustomer,
    billingService,
    defaultTenantId,
    idGenerator,
    internalActionService
}) {
    if (!app || !db || !internalActionService) {
        throw new Error('registerRequestsRoutes requires app/db/internalActionService');
    }

    async function nextGeneratedCustomerId() {
        if (idGenerator && typeof idGenerator.nextCustomerId === 'function') return await idGenerator.nextCustomerId();
        return 'CHATCUST' + Date.now();
    }

    async function nextGeneratedSubscriptionId() {
        if (idGenerator && typeof idGenerator.nextSubscriptionId === 'function') return await idGenerator.nextSubscriptionId();
        return 'CHATSUB' + Date.now();
    }

    async function applyCustomerUpdateRequest(row) {
        const update = extractCustomerUpdateActionDetails(row && row.details);
        const externalCustomerId = pickFirstNonEmpty(update.customerId);
        const customerPk = await resolveRequestCustomerPk(row, externalCustomerId);
        return internalActionService.applyCustomerUpdate({
            customerPk,
            patch: update,
            returnCustomer: false
        });
    }

    async function applyOnboardingRequest(req, row) {
        const details = extractOnboardingActionDetails(row && row.details);
        return internalActionService.applyOnboarding({
            scopedDb: req.db,
            onboarding: {
                ...details,
                startDate: String(details.startDate || '').trim() || formatRequestLocalDate(new Date())
            },
            actorEmail: req.user?.email || ''
        });
    }

    async function resolveRequestCustomerPk(row, externalCustomerId) {
        let customerPk = row && row.customer_id !== undefined && row.customer_id !== null ? Number(row.customer_id) : null;
        if ((!customerPk || !Number.isFinite(customerPk)) && externalCustomerId) {
            const customerRow = await db.getAsync('SELECT id FROM customers WHERE customer_id = ? LIMIT 1', [externalCustomerId]);
            customerPk = customerRow ? Number(customerRow.id) : null;
        }
        if (!customerPk || !Number.isFinite(customerPk)) {
            throw new Error('Request is missing a valid customer reference');
        }
        return customerPk;
    }

    async function resolveRequestSubscription(row, requestType, action) {
        const customerPk = await resolveRequestCustomerPk(row, action.customerId);
        const rows = await db.allAsync(`
            SELECT
                s.id as "subPk",
                s.sub_id as "subId",
                COALESCE(p.product_id, '') as "productId",
                COALESCE(s.default_qty, 0) as "defaultQty",
                upper(COALESCE(s.status, 'ACTIVE')) as "status"
            FROM subscriptions s
            LEFT JOIN products p ON s.product_id = p.id
            WHERE s.customer_id = ?
              AND upper(COALESCE(s.status, 'ACTIVE')) NOT IN ('DELETED', 'INACTIVE')
            ORDER BY CASE upper(COALESCE(s.status, 'ACTIVE')) WHEN 'ACTIVE' THEN 0 WHEN 'PAUSED' THEN 1 WHEN 'STOPPED' THEN 2 ELSE 3 END, s.id ASC
        `, [customerPk]);
        const candidates = Array.isArray(rows) ? rows : [];
        if (action.selectedSubscriptionPk) {
            const matched = candidates.find((rowItem) => Number(rowItem.subPk) === Number(action.selectedSubscriptionPk));
            if (matched) return matched;
        }
        if (action.selectedSubscriptionId) {
            const matched = candidates.find((rowItem) => String(rowItem.subId || '') === String(action.selectedSubscriptionId));
            if (matched) return matched;
        }
        if (action.productId) {
            const productMatches = candidates.filter((rowItem) => String(rowItem.productId || '').toUpperCase() === String(action.productId || '').toUpperCase());
            if (productMatches.length === 1) return productMatches[0];
            if (requestType !== 'ADD_PRODUCT' && productMatches.length > 1) throw new Error('Multiple subscriptions matched the product for this request');
            if (requestType !== 'ADD_PRODUCT' && productMatches.length === 0) throw new Error('No subscription matched the requested product');
        }
        if (requestType === 'START') {
            const paused = candidates.filter((rowItem) => String(rowItem.status || '').toUpperCase() === 'PAUSED');
            if (paused.length === 1) return paused[0];
        }
        const activeish = candidates.filter((rowItem) => !['STOPPED', 'DELETED', 'INACTIVE'].includes(String(rowItem.status || '').toUpperCase()));
        if (activeish.length === 1) return activeish[0];
        if (candidates.length === 1) return candidates[0];
        if (requestType === 'ADD_PRODUCT') return null;
        throw new Error('Request could not resolve a single subscription. Mention the product in chat before approval.');
    }

    async function updateApprovedSubscriptionStatus(req, subId, subPk, status, reason) {
        if (req.db && typeof req.db.changeSubscriptionStatus === 'function') {
            return Promise.resolve(req.db.changeSubscriptionStatus(subId, status, reason));
        }
        await db.runAsync('UPDATE subscriptions SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [status, subPk]);
        return { success: true, subId, status };
    }

    async function applySubscriptionActionRequest(req, row, requestType) {
        const action = extractOpsSubscriptionActionDetails(row && row.details);
        const normalizedType = String(requestType || '').trim().toUpperCase();
        const today = formatRequestLocalDate(new Date());
        if (normalizedType === 'ADD_PRODUCT') {
            const customerPk = await resolveRequestCustomerPk(row, action.customerId);
            const customerRow = await db.getAsync('SELECT customer_id as "customerId" FROM customers WHERE id = ? LIMIT 1', [customerPk]);
            const productId = String(action.productId || '').trim();
            if (!productId) throw new Error('Add product request is missing productId');
            const productRow = await db.getAsync('SELECT id, price FROM products WHERE product_id = ? LIMIT 1', [productId]);
            if (!productRow) throw new Error('Invalid productId in add product request');
            const qty = Number(action.quantity || 0);
            const subId = await nextGeneratedSubscriptionId();
            const scheduleMap = Array.isArray(action.scheduleEntries) && action.scheduleEntries.length
                ? action.scheduleEntries.reduce((acc, item) => {
                    acc[item.date] = Number(item.qty || 0);
                    return acc;
                }, {})
                : null;
            await db.runAsync(`
                INSERT INTO subscriptions (
                    sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json,
                    shift, status, start_date, price, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'MORNING', 'ACTIVE', ?, ?, CURRENT_TIMESTAMP)
            `, [
                subId,
                customerPk,
                productRow.id,
                Number.isFinite(qty) && qty > 0 ? qty : 1,
                scheduleMap ? 'DAY_BY_DAY' : 'DAILY',
                scheduleMap ? JSON.stringify(scheduleMap) : null,
                action.startDate || today,
                Number(productRow.price || 0)
            ]);
            return { customerId: customerRow ? customerRow.customerId : action.customerId, subId };
        }

        const customerPk = await resolveRequestCustomerPk(row, action.customerId);
        return internalActionService.applySubscriptionAction({
            scopedDb: req.db,
            action: {
                ...action,
                intent: normalizedType,
                customerPk,
                today
            },
            actorEmail: req.user?.email || 'system'
        });
    }

    async function applyOrderActionRequest(req, row, requestType) {
        const action = extractOrderActionDetails(row && row.details);
        const normalizedType = String(requestType || '').trim().toUpperCase();
        let customerPk = row && row.customer_id !== undefined && row.customer_id !== null ? Number(row.customer_id) : null;
        if ((!customerPk || !Number.isFinite(customerPk)) && action.customerId) {
            const resolvedCustomerPk = await resolveRequestCustomerPk(row, action.customerId);
            customerPk = Number(resolvedCustomerPk || 0);
        }
        if (normalizedType === 'ORDER_CREATE') {
            return internalActionService.createOrder({
                customerPk: Number.isFinite(customerPk) && customerPk > 0 ? customerPk : null,
                customerId: action.customerId,
                items: action.orderItems,
                status: action.orderStatus || 'PENDING',
                source: 'OPS_CHAT_APPROVAL',
                rawText: action.rawText,
                summary: action.summary,
                actorEmail: req.user?.email || null,
                actorRole: req.user?.role || null,
                correlationId: req.correlationId || null,
                tenantId: req.tenantId || defaultTenantId
            });
        }
        if (normalizedType === 'ORDER_UPDATE') {
            return internalActionService.updateOrder({
                orderId: action.orderId,
                customerPk: Number.isFinite(customerPk) && customerPk > 0 ? customerPk : null,
                customerId: action.customerId,
                items: action.orderItems && action.orderItems.length ? action.orderItems : undefined,
                status: action.orderStatus || '',
                source: 'OPS_CHAT_APPROVAL',
                rawText: action.rawText,
                summary: action.summary,
                actorEmail: req.user?.email || null,
                actorRole: req.user?.role || null,
                correlationId: req.correlationId || null,
                tenantId: req.tenantId || defaultTenantId
            });
        }
        throw new Error('Unsupported order request type: ' + normalizedType);
    }
    app.get('/api/requests/reasons', (req, res) => {
        const requestedType = String(req.query.type || 'CHANGE').trim().toUpperCase();
        const normalizedType = normalizeRequestReasonType(requestedType);
        const reasons = REQUEST_REASON_TAXONOMY[normalizedType] || REQUEST_REASON_TAXONOMY.QTY_CHANGE;

        if (String(req.query.includeMeta || '').trim() === '1') {
            return res.json({
                requestedType: requestedType || 'CHANGE',
                type: normalizedType,
                reasons,
                aliases: REQUEST_REASON_TYPE_ALIASES
            });
        }
        res.json(reasons);
    });

    app.post('/api/requests/dispute', requireRoles(['ADMIN', 'MARKETING', 'CUSTOMER']), async (req, res) => {
        try {
            const body = req.body || {};
            const reqId = body.reqId || `DISP${Date.now()}`;
            const customerId = body.customerId ? String(body.customerId) : '';
            const scopedCustomer = customerId ? resolveScopedCustomer(req, customerId) : null;
            if (customerId && !scopedCustomer) {
                return res.status(404).json({ error: 'Customer not found' });
            }
            const customerPk = scopedCustomer ? scopedCustomer.id : null;
            const details = JSON.stringify({
                month: body.month || null,
                date: body.date || null,
                productId: body.productId || null,
                expectedQty: body.expectedQty || null,
                actualQty: body.actualQty || null,
                reason: body.reason || null,
                note: body.note || null,
                ...body
            });
            const createdBy = req.user?.email || customerId || 'CUSTOMER';

            await db.runAsync(`
                INSERT INTO change_requests (
                    request_id, customer_id, type, effective_date, details, status, created_by, note, meta_json, created_at, updated_at
                )
                VALUES (?, ?, 'DISPUTE', ?, ?, 'PENDING', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            `, [
                reqId,
                customerPk,
                body.date || null,
                details,
                createdBy,
                body.note || body.reason || '',
                JSON.stringify({
                    source: 'DISPUTE',
                    requestedBy: createdBy
                })
            ]);
            clearRequestCountsCache();

            res.json({
                reqId,
                type: 'DISPUTE',
                status: 'PENDING',
                createdAt: new Date().toISOString(),
                ...body
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/requests/pending', async (req, res) => {
        try {
            const type = req.query.type ? String(req.query.type).toUpperCase() : '';
            const status = normalizeRequestStatusFilter(req.query.status);
            const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
            const customerIdFilter = String(req.query.customerId || '').trim().toLowerCase();
            const deliveryUserFilter = normalizeOptionalEmail(req.query.deliveryUserId);
            const marketingFilter = normalizeOptionalEmail(req.query.marketingBy);
            const productIdFilter = normalizeOptionalUpper(req.query.productId);
            const page = Math.max(1, Number(req.query.page || 1));
            const limit = Math.max(1, Number(req.query.limit || 100));
            const shouldPaginate = !!(req.query.page || req.query.limit);
            const scopedAreaIds = getScopedAreaIds(req);
            if (Array.isArray(scopedAreaIds) && scopedAreaIds.length === 0) {
                if (shouldPaginate) return res.json({ total: 0, page, limit, requests: [] });
                return res.json([]);
            }
            const areaFilter = Array.isArray(scopedAreaIds) ? ` AND c.area_id IN (${scopedAreaIds.join(',')})` : '';

            const rows = await db.allAsync(`
                SELECT
                    'REQUEST' as source,
                    r.id as "dbId",
                    r.request_id as "requestId",
                    r.type as type,
                    r.status as status,
                    r.details as details,
                    r.meta_json as "metaJson",
                    r.created_by as "createdBy",
                    r.note as note,
                    r.created_at as "createdAt",
                    c.customer_id as "customerId",
                    c.name as "customerName",
                    lower(COALESCE(c.marketing_by, '')) as "marketingBy",
                    lower(COALESCE(du.email, '')) as "deliveryUserId",
                    COALESCE(a.area_id, '') as "areaId",
                    COALESCE(a.name, a.area_id, '') as "areaName"
                FROM requests r
                LEFT JOIN customers c ON r.customer_id = c.id
                LEFT JOIN areas a ON c.area_id = a.id
                LEFT JOIN users du ON c.delivery_user_id = du.id
                WHERE (? = '' OR UPPER(COALESCE(r.status, '')) = ?)
                  AND (? = '' OR UPPER(COALESCE(r.type, '')) = ?)
                  ${areaFilter}

                UNION ALL

                SELECT
                    'CHANGE_REQUEST' as source,
                    cr.id as "dbId",
                    cr.request_id as "requestId",
                    cr.type as type,
                    cr.status as status,
                    cr.details as details,
                    cr.meta_json as "metaJson",
                    cr.created_by as "createdBy",
                    cr.note as note,
                    cr.created_at as "createdAt",
                    c.customer_id as "customerId",
                    c.name as "customerName",
                    lower(COALESCE(c.marketing_by, '')) as "marketingBy",
                    lower(COALESCE(du.email, '')) as "deliveryUserId",
                    COALESCE(a.area_id, '') as "areaId",
                    COALESCE(a.name, a.area_id, '') as "areaName"
                FROM change_requests cr
                LEFT JOIN customers c ON cr.customer_id = c.id
                LEFT JOIN areas a ON c.area_id = a.id
                LEFT JOIN users du ON c.delivery_user_id = du.id
                WHERE (? = '' OR UPPER(COALESCE(cr.status, '')) = ?)
                  AND (? = '' OR UPPER(COALESCE(cr.type, '')) = ?)
                  ${areaFilter}
                ORDER BY "createdAt" DESC, "requestId" DESC
            `, [status, status, type, type, status, status, type, type]);

            let all = rows.map((row) => enrichRequestRow(row));

            if (customerIdFilter) {
                all = all.filter((row) => String(row.customerId || '').toLowerCase().includes(customerIdFilter));
            }
            if (deliveryUserFilter) {
                all = all.filter((row) => normalizeOptionalEmail(row.deliveryUserId) === deliveryUserFilter);
            }
            if (marketingFilter) {
                all = all.filter((row) => normalizeOptionalEmail(row.marketingBy) === marketingFilter);
            }
            if (productIdFilter) {
                all = all.filter((row) => normalizeOptionalUpper(row.productId) === productIdFilter);
            }

            if (search) {
                all = all.filter((row) => [
                    row.requestId,
                    row.type,
                    row.status,
                    row.createdBy,
                    row.customerId,
                    row.customerName,
                    row.productId,
                    row.productName,
                    row.deliveryUserId,
                    row.marketingBy,
                    row.areaId,
                    row.areaName,
                    row.note,
                    row.details,
                    row.source
                ].some((value) => String(value || '').toLowerCase().includes(search)));
            }

            if (shouldPaginate) {
                const total = all.length;
                const sliced = all.slice((page - 1) * limit, page * limit);
                return res.json({ total, page, limit, requests: sliced });
            }

            res.json(all);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/requests/:id/approve', requireAdmin, async (req, res) => {
        try {
            const requestId = String(req.params.id);
            const note = req.body?.adminNote || req.body?.note || '';
            const claimForApproval = (table) => db.runAsync(`
                UPDATE ${table}
                SET status = 'PROCESSING',
                    reviewed_by = ?,
                    reviewed_at = CURRENT_TIMESTAMP,
                    note = COALESCE(NULLIF(?, ''), note),
                    updated_at = CURRENT_TIMESTAMP
                WHERE (request_id = ? OR CAST(id AS TEXT) = ?)
                  AND UPPER(COALESCE(status, '')) = 'PENDING'
            `, [req.user.email, note, requestId, requestId]);
            const loadClaimed = (table) => db.getAsync(`
                SELECT t.*, c.customer_id as "externalCustomerId"
                FROM ${table} t
                LEFT JOIN customers c ON t.customer_id = c.id
                WHERE (t.request_id = ? OR CAST(t.id AS TEXT) = ?)
                  AND UPPER(COALESCE(t.status, '')) = 'PROCESSING'
                LIMIT 1
            `, [requestId, requestId]);
            const finalizeApproval = (table) => db.runAsync(`
                UPDATE ${table}
                SET status = 'APPROVED',
                    note = COALESCE(NULLIF(?, ''), note),
                    updated_at = CURRENT_TIMESTAMP
                WHERE (request_id = ? OR CAST(id AS TEXT) = ?)
                  AND UPPER(COALESCE(status, '')) = 'PROCESSING'
            `, [note, requestId, requestId]);
            const markApprovalFailed = (table, errorMessage) => db.runAsync(`
                UPDATE ${table}
                SET status = 'FAILED',
                    note = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE (request_id = ? OR CAST(id AS TEXT) = ?)
                  AND UPPER(COALESCE(status, '')) = 'PROCESSING'
            `, [String(errorMessage || 'Approval failed'), requestId, requestId]);

            let source = 'requests';
            let claimInfo = await claimForApproval('requests');
            if (!claimInfo.changes) {
                claimInfo = await claimForApproval('change_requests');
                source = 'change_requests';
            }
            if (!claimInfo.changes) {
                return res.status(409).json({ error: 'Request not found, already processed, or currently being processed' });
            }

            const claimedRequest = await loadClaimed(source);
            if (!claimedRequest) {
                return res.status(409).json({ error: 'Request could not be loaded after approval claim' });
            }

            try {
                const pendingType = String(claimedRequest.type || '').trim().toUpperCase();
                if (source === 'requests' && pendingType === 'PAYMENT_UPDATE') {
                    try {
                        const paymentAction = extractPaymentActionDetails(claimedRequest.details);
                        if (paymentAction.amount > 0 && paymentAction.customerId) {
                            await billingService.recordPaymentAndAllocate({
                                scopedDb: req.db,
                                customerId: paymentAction.customerId,
                                amount: paymentAction.amount,
                                mode: paymentAction.method || 'CASH',
                                reference: (paymentAction.notes || '') + ' (via generic approval)',
                                month: paymentAction.month || null,
                                paymentDate: paymentAction.paymentDate || null,
                                idempotencyKey: requestId,
                                createdBy: req.user.email,
                                tenantId: req.tenantId || defaultTenantId
                            });
                            console.log(`[Requests] Automatically recorded payment for approved request ${requestId} via generic approve route`);
                        }
                    } catch (recordErr) {
                        console.warn(`[Requests] Auto-record for payment request ${requestId} skipped/failed:`, recordErr.message);
                    }
                }
                if (source === 'requests' && pendingType === 'CUSTOMER_UPDATE') {
                    await applyCustomerUpdateRequest(claimedRequest);
                }
                if (source === 'requests' && (pendingType === 'ONBOARD_CUSTOMER' || pendingType === 'TRIAL_ONBOARD')) {
                    await applyOnboardingRequest(req, claimedRequest);
                }
                if (source === 'requests' && ['ORDER_CREATE', 'ORDER_UPDATE'].includes(pendingType)) {
                    await applyOrderActionRequest(req, claimedRequest, pendingType);
                }
                if (['PAUSE', 'START', 'STOP', 'SKIP_DAY', 'QTY_CHANGE', 'DAY_BY_DAY', 'ADD_PRODUCT', 'DELETE_SUBSCRIPTION', 'RESTORE_SUBSCRIPTION', 'SHIFT_CHANGE', 'PRODUCT_REPLACE', 'MODE_CHANGE'].includes(pendingType)) {
                    await applySubscriptionActionRequest(req, claimedRequest, pendingType);
                }

                const finalizeInfo = await finalizeApproval(source);
                if (!finalizeInfo.changes) {
                    await markApprovalFailed(source, 'Approval finalization failed after processing');
                    return res.status(409).json({ error: 'Request approval finalization failed' });
                }
            } catch (approvalError) {
                await markApprovalFailed(source, `Approval failed: ${String(approvalError.message || approvalError)}`);
                throw approvalError;
            }

            clearRequestCountsCache();
            res.json({ success: true, source, requestId });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/requests/:id/reject', requireAdmin, async (req, res) => {
        try {
            const requestId = String(req.params.id);
            const reason = req.body?.reason || 'Rejected';

            const applyReject = (table) => db.runAsync(`
                UPDATE ${table}
                SET status = 'REJECTED',
                    reviewed_by = ?,
                    reviewed_at = CURRENT_TIMESTAMP,
                    note = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE (request_id = ? OR CAST(id AS TEXT) = ?)
                  AND UPPER(COALESCE(status, '')) = 'PENDING'
            `, [req.user.email, reason, requestId, requestId]);

            let info = await applyReject('requests');
            let source = 'requests';
            if (!info.changes) {
                info = await applyReject('change_requests');
                source = 'change_requests';
            }
            if (!info.changes) return res.status(404).json({ error: 'Request not found' });

            clearRequestCountsCache();
            res.json({ success: true, source, requestId });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
    app.put('/api/requests/:id/resolve-payment', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const requestId = String(req.params.id || '').trim();
            const note = String(req.body?.note || 'Payment recorded and verified').trim();
            if (!requestId) return res.status(400).json({ error: 'Request id is required' });

            // 1. Fetch the request to get payment details if we need to record it
            const request = await db.getAsync(`
                SELECT * FROM requests 
                WHERE (request_id = ? OR CAST(id AS TEXT) = ?)
                  AND UPPER(COALESCE(type, '')) = 'PAYMENT_UPDATE'
                  AND status = 'PENDING'
            `, [requestId, requestId]);

            if (request) {
                // Perform record only if request is still PENDING to avoid duplicates
                try {
                    const paymentAction = extractPaymentActionDetails(request.details);
                    if (paymentAction.amount > 0 && paymentAction.customerId) {
                        await billingService.recordPaymentAndAllocate({
                            scopedDb: req.db,
                            customerId: paymentAction.customerId,
                            amount: paymentAction.amount,
                            mode: paymentAction.method || 'CASH',
                            reference: (paymentAction.notes || '') + ' (via request approval)',
                            month: paymentAction.month || null,
                            paymentDate: paymentAction.paymentDate || null,
                            idempotencyKey: requestId, // Use requestId as idempotency key to prevent double recording
                            createdBy: req.user.email,
                            tenantId: req.tenantId || defaultTenantId
                        });
                        console.log(`[Requests] Automatically recorded payment for approved request ${requestId}`);
                    }
                } catch (recordErr) {
                    console.warn(`[Requests] Auto-record for request ${requestId} skipped/failed:`, recordErr.message);
                }
            }

            const info = await db.runAsync(`
                UPDATE requests
                SET status = 'APPROVED',
                    reviewed_by = ?,
                    reviewed_at = CURRENT_TIMESTAMP,
                    note = COALESCE(NULLIF(?, ''), note),
                    updated_at = CURRENT_TIMESTAMP
                WHERE (request_id = ? OR CAST(id AS TEXT) = ?)
                  AND UPPER(COALESCE(type, '')) = 'PAYMENT_UPDATE'
                  AND UPPER(COALESCE(status, '')) = 'PENDING'
            `, [req.user.email, note, requestId, requestId]);

            if (!info.changes) return res.status(404).json({ error: 'Payment update request not found or already processed' });
            clearRequestCountsCache();
            res.json({ success: true, requestId, status: 'APPROVED' });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/marketing/requests', async (req, res) => {
        try {
            const email = req.user?.email || '';
            const search = req.query.search ? String(req.query.search).toLowerCase().trim() : '';
            const scopedAreaIds = getScopedAreaIds(req);
            if (Array.isArray(scopedAreaIds) && scopedAreaIds.length === 0) {
                return res.json([]);
            }
            const areaFilter = Array.isArray(scopedAreaIds) ? ` AND c.area_id IN (${scopedAreaIds.join(',')})` : '';
            const rows = await db.allAsync(`
                SELECT
                    request_id as "requestId",
                    type,
                    status,
                    details,
                    note,
                    created_by as "requestedBy",
                    created_at as "createdAt"
                FROM requests
                LEFT JOIN customers c ON requests.customer_id = c.id
                WHERE created_by = ?
                  ${areaFilter}
                ORDER BY datetime(created_at) DESC, request_id DESC
            `, [email]);
            let myReqs = rows.map(r => ({
                requestId: r.requestId,
                type: r.type,
                status: r.status,
                details: r.details,
                note: r.note || '',
                requestedBy: r.requestedBy,
                createdAt: r.createdAt
            }));
            if (search) {
                myReqs = myReqs.filter(r =>
                    String(r.requestId || '').toLowerCase().includes(search) ||
                    String(r.type || '').toLowerCase().includes(search) ||
                    String(r.status || '').toLowerCase().includes(search) ||
                    String(r.details || '').toLowerCase().includes(search)
                );
            }
            res.json(myReqs);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/requests/pending-counts', async (req, res) => {
        try {
            const cached = readRequestCountsCache(req);
            if (cached) return res.json(cached);

            const scopedAreaIds = getScopedAreaIds(req);
            if (Array.isArray(scopedAreaIds) && scopedAreaIds.length === 0) {
                return res.json({ total: 0, byType: {} });
            }
            const areaFilter = Array.isArray(scopedAreaIds) ? ` AND c.area_id IN (${scopedAreaIds.join(',')})` : '';
            const rows = await db.allAsync(`
                SELECT type, COUNT(*) as c
                FROM (
                    SELECT r.type
                    FROM requests r
                    LEFT JOIN customers c ON r.customer_id = c.id
                    WHERE r.status = 'PENDING'
                      ${areaFilter}
                    UNION ALL
                    SELECT cr.type
                    FROM change_requests cr
                    LEFT JOIN customers c ON cr.customer_id = c.id
                    WHERE cr.status = 'PENDING'
                      ${areaFilter}
                )
                GROUP BY type
            `);
            const byType = {};
            let total = 0;
            rows.forEach(r => {
                const c = Number(r.c || 0);
                byType[r.type || 'UNKNOWN'] = c;
                total += c;
            });
            const payload = { total, byType };
            writeRequestCountsCache(req, payload);
            res.json(payload);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerRequestsRoutes };










