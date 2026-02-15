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

function normalizeRequestReasonType(rawType) {
    const candidate = String(rawType || '').trim().toUpperCase();
    if (!candidate) return 'QTY_CHANGE';
    if (REQUEST_REASON_TAXONOMY[candidate]) return candidate;
    if (REQUEST_REASON_TYPE_ALIASES[candidate]) return REQUEST_REASON_TYPE_ALIASES[candidate];
    return 'QTY_CHANGE';
}

function registerRequestsRoutes({
    app,
    db,
    requireAdmin,
    requireRoles,
    getScopedAreaIds,
    resolveScopedCustomer
}) {
    if (!app || !db) {
        throw new Error('registerRequestsRoutes requires app and db');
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

    app.post('/api/requests/dispute', requireRoles(['ADMIN', 'MARKETING', 'CUSTOMER']), (req, res) => {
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

            db.prepare(`
                INSERT INTO change_requests (
                    request_id, customer_id, type, effective_date, details, status, created_by, note, meta_json, created_at, updated_at
                )
                VALUES (?, ?, 'DISPUTE', ?, ?, 'PENDING', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            `).run(reqId, customerPk, body.date || null, details, createdBy, body.note || body.reason || '', JSON.stringify({
                source: 'DISPUTE',
                requestedBy: createdBy
            }));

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

    app.get('/api/requests/pending', (req, res) => {
        try {
            const type = req.query.type ? String(req.query.type).toUpperCase() : '';
            const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';
            const page = Math.max(1, Number(req.query.page || 1));
            const limit = Math.max(1, Number(req.query.limit || 100));
            const shouldPaginate = !!(req.query.page || req.query.limit);
            const scopedAreaIds = getScopedAreaIds(req);
            if (Array.isArray(scopedAreaIds) && scopedAreaIds.length === 0) {
                if (shouldPaginate) return res.json({ total: 0, page, limit, requests: [] });
                return res.json([]);
            }
            const areaFilter = Array.isArray(scopedAreaIds) ? ` AND c.area_id IN (${scopedAreaIds.join(',')})` : '';

            const rows = db.prepare(`
                SELECT
                    'REQUEST' as source,
                    r.id as dbId,
                    r.request_id as requestId,
                    r.type as type,
                    r.status as status,
                    r.details as details,
                    r.created_by as createdBy,
                    r.note as note,
                    r.created_at as createdAt,
                    c.customer_id as customerId
                FROM requests r
                LEFT JOIN customers c ON r.customer_id = c.id
                WHERE r.status = 'PENDING'
                  AND (? = '' OR UPPER(COALESCE(r.type, '')) = ?)
                  ${areaFilter}

                UNION ALL

                SELECT
                    'CHANGE_REQUEST' as source,
                    cr.id as dbId,
                    cr.request_id as requestId,
                    cr.type as type,
                    cr.status as status,
                    cr.details as details,
                    cr.created_by as createdBy,
                    cr.note as note,
                    cr.created_at as createdAt,
                    c.customer_id as customerId
                FROM change_requests cr
                LEFT JOIN customers c ON cr.customer_id = c.id
                WHERE cr.status = 'PENDING'
                  AND (? = '' OR UPPER(COALESCE(cr.type, '')) = ?)
                  ${areaFilter}
                ORDER BY createdAt DESC, requestId DESC
            `).all(type, type, type, type);

            let all = rows.map(r => ({
                id: r.requestId,
                requestId: r.requestId,
                type: r.type,
                status: r.status,
                details: r.details,
                createdBy: r.createdBy,
                note: r.note || '',
                createdAt: r.createdAt,
                customerId: r.customerId || '',
                source: r.source
            }));

            if (search) {
                all = all.filter(r =>
                    String(r.requestId || '').toLowerCase().includes(search) ||
                    String(r.type || '').toLowerCase().includes(search) ||
                    String(r.status || '').toLowerCase().includes(search) ||
                    String(r.createdBy || '').toLowerCase().includes(search) ||
                    String(r.customerId || '').toLowerCase().includes(search) ||
                    String(r.details || '').toLowerCase().includes(search)
                );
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

    app.put('/api/requests/:id/approve', requireAdmin, (req, res) => {
        try {
            const requestId = String(req.params.id);
            const note = req.body?.adminNote || req.body?.note || '';

            const applyApproval = (table) => db.prepare(`
                UPDATE ${table}
                SET status = 'APPROVED',
                    reviewed_by = ?,
                    reviewed_at = CURRENT_TIMESTAMP,
                    note = COALESCE(NULLIF(?, ''), note),
                    updated_at = CURRENT_TIMESTAMP
                WHERE request_id = ? OR CAST(id AS TEXT) = ?
            `).run(req.user.email, note, requestId, requestId);

            let info = applyApproval('requests');
            let source = 'requests';
            if (!info.changes) {
                info = applyApproval('change_requests');
                source = 'change_requests';
            }
            if (!info.changes) return res.status(404).json({ error: 'Request not found' });

            res.json({ success: true, source, requestId });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/requests/:id/reject', requireAdmin, (req, res) => {
        try {
            const requestId = String(req.params.id);
            const reason = req.body?.reason || 'Rejected';

            const applyReject = (table) => db.prepare(`
                UPDATE ${table}
                SET status = 'REJECTED',
                    reviewed_by = ?,
                    reviewed_at = CURRENT_TIMESTAMP,
                    note = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE request_id = ? OR CAST(id AS TEXT) = ?
            `).run(req.user.email, reason, requestId, requestId);

            let info = applyReject('requests');
            let source = 'requests';
            if (!info.changes) {
                info = applyReject('change_requests');
                source = 'change_requests';
            }
            if (!info.changes) return res.status(404).json({ error: 'Request not found' });

            res.json({ success: true, source, requestId });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/marketing/requests', (req, res) => {
        try {
            const email = req.user?.email || '';
            const search = req.query.search ? String(req.query.search).toLowerCase().trim() : '';
            const scopedAreaIds = getScopedAreaIds(req);
            if (Array.isArray(scopedAreaIds) && scopedAreaIds.length === 0) {
                return res.json([]);
            }
            const areaFilter = Array.isArray(scopedAreaIds) ? ` AND c.area_id IN (${scopedAreaIds.join(',')})` : '';
            const rows = db.prepare(`
                SELECT
                    request_id as requestId,
                    type,
                    status,
                    details,
                    note,
                    created_by as requestedBy,
                    created_at as createdAt
                FROM requests
                LEFT JOIN customers c ON requests.customer_id = c.id
                WHERE created_by = ?
                  ${areaFilter}
                ORDER BY datetime(created_at) DESC, request_id DESC
            `).all(email);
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

    app.get('/api/requests/pending-counts', (req, res) => {
        try {
            const scopedAreaIds = getScopedAreaIds(req);
            if (Array.isArray(scopedAreaIds) && scopedAreaIds.length === 0) {
                return res.json({ total: 0, byType: {} });
            }
            const areaFilter = Array.isArray(scopedAreaIds) ? ` AND c.area_id IN (${scopedAreaIds.join(',')})` : '';
            const rows = db.prepare(`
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
            `).all();
            const byType = {};
            let total = 0;
            rows.forEach(r => {
                const c = Number(r.c || 0);
                byType[r.type || 'UNKNOWN'] = c;
                total += c;
            });
            res.json({ total, byType });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerRequestsRoutes };
