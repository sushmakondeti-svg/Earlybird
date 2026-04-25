'use strict';
const { isDeliveryRole } = require('../services/auth-runtime-utils');

/**
 * Billing Routes
 * Extracted from serve-local-v7.js to improve maintainability.
 *
 * Covers:
 *   POST /api/billing/generate                — generate monthly bills
 *   GET  /api/billing                         — list billing records
 *   POST /api/billing/payment                 — record payment
 *   GET  /api/billing/dues                    — get outstanding dues
 *   PUT  /api/billing/payments/:id/approve    — approve a payment
 *   PUT  /api/billing/close                   — close/lock a billing month
 *   PUT  /api/billing/reopen                  — reopen/unlock a billing month
 *   GET  /api/billing/locks                   — list locked months
 *   POST /api/billing/snapshot                — generate billing snapshot
 *   POST /api/delivery/collect-payment        — delivery boy collects payment
 *   POST /api/delivery/raise-request          — delivery boy raises a request
 */

function registerBillingRoutes({
    app,
    db,
    requireAdmin,
    requireRoles,
    billingService,
    ledgerService,
    monthLockService,
    outboxService,
    appendScopedAreaCondition,
    resolveScopedCustomer,
    sendError,
    defaultTenantId
}) {
    async function loadScopedCustomerContext(req, externalCustomerId) {
        const customerId = String(externalCustomerId || '').trim();
        if (!customerId) return null;
        const role = String(req.user?.role || '').toUpperCase();
        const actorEmail = String(req.user?.email || '').toLowerCase();
        const conditions = ['c.customer_id = ?'];
        const values = [customerId];
        appendScopedAreaCondition(req, conditions, 'c.area_id');
        if (isDeliveryRole(role) && actorEmail) {
            conditions.push("lower(COALESCE(du.email, '')) = ?");
            values.push(actorEmail);
        }
        if (role === 'MARKETING' && actorEmail) {
            conditions.push("lower(COALESCE(c.marketing_by, '')) = ?");
            values.push(actorEmail);
        }
        return await db.getAsync(`
            SELECT
                c.id as "customerPk",
                c.customer_id as "customerId",
                lower(COALESCE(c.marketing_by, '')) as "marketingBy",
                lower(COALESCE(du.email, '')) as "deliveryEmail"
            FROM customers c
            LEFT JOIN users du ON c.delivery_user_id = du.id
            WHERE ${conditions.join(' AND ')}
            LIMIT 1
        `, values);
    }
    if (!app || !db) {
        throw new Error('registerBillingRoutes requires app and db');
    }

    const generateMonthlyBillsForMonth = billingService.generateMonthlyBillsForMonth;

    // ── GENERATE MONTHLY BILLS ────────────────────────────────────

    app.post('/api/billing/generate', requireAdmin, async (req, res) => {
        try {
            const result = await generateMonthlyBillsForMonth(req.body?.month, {
                reconcileMissingCustomers: req.body?.reconcileMissingCustomers === true
            });
            res.json(result);
        } catch (e) {
            sendError(res, e);
        }
    });

    // ── LIST BILLING RECORDS ──────────────────────────────────────

    app.get('/api/billing', async (req, res) => {
        try {
            const { month, customerId, search, status } = req.query;
            const out = await billingService.listBilling({
                month,
                customerId,
                search,
                status,
                applyScope: (conditions) => appendScopedAreaCondition(req, conditions, 'c.area_id')
            });
            res.json(out);
        } catch (e) {
            sendError(res, e);
        }
    });

    // ── RECORD PAYMENT ────────────────────────────────────────────

    app.post('/api/billing/payment', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const {
                customerId,
                amount,
                method,
                notes,
                mode,
                reference,
                month,
                paymentDate,
                idempotencyKey
            } = req.body;
            const normalizedMode = mode || method || 'CASH';
            const normalizedReference = reference || notes || '';
            const result = await billingService.recordPaymentAndAllocate({
                scopedDb: req.db,
                customerId,
                amount,
                mode: normalizedMode,
                reference: normalizedReference,
                month,
                paymentDate,
                idempotencyKey,
                createdBy: req.user?.email || null,
                tenantId: req.tenantId || defaultTenantId
            });
            res.json(result);
        } catch (e) {
            if (e.statusCode) {
                return res.status(e.statusCode).json({ error: e.message });
            }
            console.error('Payment Record Error:', e);
            res.status(500).json({ error: 'Failed to record payment: ' + e.message });
        }
    });

    app.delete('/api/billing/payments/:id', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const result = await billingService.deletePaymentById({
                scopedDb: req.db,
                paymentId: req.params.id,
                actor: req.user?.email || null,
                tenantId: req.tenantId || defaultTenantId
            });
            res.json(result);
        } catch (e) {
            if (e.statusCode) {
                return res.status(e.statusCode).json({ error: e.message });
            }
            console.error('Payment Delete Error:', e);
            res.status(500).json({ error: 'Failed to delete payment: ' + e.message });
        }
    });

    // ── GET OUTSTANDING DUES ──────────────────────────────────────

    app.get('/api/billing/dues', async (req, res) => {
        try {
            const dues = await billingService.getBillingDues({
                applyScope: (conditions) => appendScopedAreaCondition(req, conditions, 'c.area_id')
            });
            res.json(dues);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── APPROVE PAYMENT ───────────────────────────────────────────

    app.put('/api/billing/payments/:id/approve', requireAdmin, async (req, res) => {
        try {
            const raw = String(req.params.id || '');
            const numericId = Number(raw.replace(/\D/g, ''));
            if (!Number.isInteger(numericId) || numericId <= 0) {
                return res.status(400).json({ error: 'Invalid payment id' });
            }

            const payment = await db.getAsync(`
                SELECT
                    p.id,
                    p.amount,
                    p.date,
                    p.method,
                    p.notes,
                    p.approved,
                    c.customer_id as "customerId"
                FROM payments p
                JOIN customers c ON p.customer_id = c.id
                WHERE p.id = ?
            `, [numericId]);
            if (!payment) return res.status(404).json({ error: 'Not found' });

            const paymentMonth = String(payment.date || '').slice(0, 7);
            if (await monthLockService.isMonthLocked(paymentMonth)) {
                return res.status(409).json({ error: `Payment approval blocked for locked month: ${paymentMonth}` });
            }

            await db.runAsync(`
                UPDATE payments
                SET approved = 1,
                    approved_by = ?,
                    approved_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `, [req.user?.email || 'admin@earlybird.com', numericId]);

            await ledgerService.ensurePaymentJournalByPaymentId(numericId, {
                tenantId: req.tenantId || defaultTenantId,
                actor: req.user?.email || 'admin@earlybird.com',
                source: 'BILLING_APPROVAL'
            });

            res.json({
                success: true,
                payment: {
                    paymentId: `PAY${payment.id}`,
                    customerId: payment.customerId,
                    amount: Number(payment.amount || 0),
                    date: payment.date,
                    mode: payment.method || null,
                    reference: payment.notes || '',
                    approved: true
                }
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── CLOSE BILLING MONTH ───────────────────────────────────────

    app.put('/api/billing/close', requireAdmin, async (req, res) => {
        try {
            const { month } = req.body;
            if (!month || !/^\d{4}-\d{2}$/.test(String(month))) {
                return res.status(400).json({ error: 'month is required in YYYY-MM format' });
            }
            const info = await db.runAsync(`
                UPDATE bills
                SET status = 'CLOSED'
                WHERE month = ?
            `, [String(month)]);
            await monthLockService.setMonthLock(String(month), true, {
                actor: req.user?.email || 'admin@earlybird.com',
                reason: 'Billing month closed'
            });
            res.json({ success: true, closed: Number(info.changes || 0), month: String(month), locked: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── REOPEN BILLING MONTH ──────────────────────────────────────

    app.put('/api/billing/reopen', requireAdmin, async (req, res) => {
        try {
            const { month } = req.body;
            if (!month || !/^\d{4}-\d{2}$/.test(String(month))) {
                return res.status(400).json({ error: 'month is required in YYYY-MM format' });
            }
            const info = await db.runAsync(`
                UPDATE bills
                SET status = CASE
                    WHEN COALESCE(balance, 0) <= 0 THEN 'PAID'
                    WHEN COALESCE(paid_amount, 0) > 0 THEN 'PARTIAL'
                    ELSE 'UNPAID'
                END
                WHERE month = ?
            `, [String(month)]);
            await monthLockService.setMonthLock(String(month), false, {
                actor: req.user?.email || 'admin@earlybird.com',
                reason: 'Billing month reopened'
            });
            res.json({ success: true, reopened: Number(info.changes || 0), month: String(month), locked: false });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── LIST MONTH LOCKS ──────────────────────────────────────────

    app.get('/api/billing/locks', requireAdmin, async (req, res) => {
        try {
            res.json(await monthLockService.listLocks());
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── GENERATE BILLING SNAPSHOT ─────────────────────────────────

    app.post('/api/billing/snapshot', requireAdmin, async (req, res) => {
        try {
            const m = String(req.body?.month || new Date().toISOString().slice(0, 7));
            if (!/^\d{4}-\d{2}$/.test(m)) {
                return res.status(400).json({ error: 'month must be YYYY-MM' });
            }
            await monthLockService.assertMonthWritable(m, 'Billing snapshot blocked for locked month');

            const rows = await db.allAsync(`
                SELECT
                    c.id as "customerPk",
                    c.customer_id as "customerId",
                    p.product_id as productId,
                    p.name as productName,
                    COALESCE(s.price, p.price, 0) as rate,
                    SUM(d.qty) as qty
                FROM deliveries d
                JOIN subscriptions s ON d.sub_id = s.id
                JOIN customers c ON s.customer_id = c.id
                LEFT JOIN products p ON s.product_id = p.id
                WHERE d.status = 'DONE'
                  AND substr(d.date, 1, 7) = ?
                GROUP BY c.id, c.customer_id, p.product_id, p.name, rate
                ORDER BY c.customer_id ASC
            `, [m]);

            const byCustomer = new Map();
            rows.forEach(r => {
                const key = r.customerId;
                if (!byCustomer.has(key)) {
                    byCustomer.set(key, {
                        customerPk: r.customerPk,
                        customerId: r.customerId,
                        month: m,
                        items: [],
                        total: 0
                    });
                }
                const rec = byCustomer.get(key);
                const qty = Number(r.qty || 0);
                const rate = Number(r.rate || 0);
                const amount = qty * rate;
                rec.items.push({
                    productId: r.productId,
                    name: r.productName || r.productId,
                    rate,
                    qty,
                    amount
                });
                rec.total += amount;
            });

            const entries = Array.from(byCustomer.values());
            await db.transactionAsync(async (tx) => {
                await db.runAsync('DELETE FROM billing_snapshots WHERE month = ?', [m], tx);
                for (const e of entries) {
                    await db.runAsync(`
                        INSERT INTO billing_snapshots (month, customer_id, snapshot_json, created_at)
                        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
                    `, [m, e.customerPk, JSON.stringify({
                        month: e.month,
                        customerId: e.customerId,
                        items: e.items,
                        total: e.total
                    })], tx);
                }
            });

            res.json({ success: true, month: m, customerCount: entries.length });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ── DELIVERY: COLLECT PAYMENT ─────────────────────────────────

    app.post('/api/delivery/collect-payment', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY', 'MARKETING']), async (req, res) => {
        try {
            const {
                customerId,
                amount,
                mode,
                method,
                reference,
                notes,
                month,
                paymentDate,
                idempotencyKey
            } = req.body || {};
            const resolvedCustomerId = String(customerId || '').trim();
            const parsedAmount = Number(amount);
            if (!resolvedCustomerId || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
                return res.status(400).json({ error: 'customerId and positive amount are required' });
            }
            const scopedCustomer = await resolveScopedCustomer(req, resolvedCustomerId);
            if (!scopedCustomer) {
                return res.status(404).json({ error: 'Customer not found' });
            }

            const role = String(req.user?.role || '').toUpperCase();
            const actorEmail = String(req.user?.email || '').toLowerCase();
            const customerRow = await db.getAsync(`
                SELECT
                    c.id as "customerPk",
                    c.customer_id as "customerId",
                    lower(COALESCE(c.marketing_by, '')) as "marketingBy",
                    lower(COALESCE(du.email, '')) as "deliveryEmail"
                FROM customers c
                LEFT JOIN users du ON c.delivery_user_id = du.id
                WHERE c.customer_id = ?
                LIMIT 1
            `, [resolvedCustomerId]);
            if (!customerRow || Number(customerRow.customerPk || customerRow.customerpk) !== Number(scopedCustomer.id)) {
                return res.status(404).json({ error: 'Customer not found' });
            }
            if (isDeliveryRole(role) && actorEmail && customerRow.deliveryEmail !== actorEmail) {
                return res.status(403).json({ error: 'Unauthorized: customer is not assigned to this delivery user' });
            }
            if (role === 'MARKETING' && actorEmail && customerRow.marketingBy && customerRow.marketingBy !== actorEmail) {
                return res.status(403).json({ error: 'Unauthorized: customer is not assigned to this marketing user' });
            }

            const resolvedMode = String(mode || method || 'CASH').toUpperCase();
            const resolvedReference = String(reference || notes || '').trim();
            const resolvedIdempotencyKey = String(idempotencyKey || '').trim() || [
                'DELIVERYCOLLECT',
                resolvedCustomerId,
                parsedAmount.toFixed(2),
                String(paymentDate || new Date().toISOString()).slice(0, 19),
                actorEmail || 'system'
            ].join(':');

            const result = await billingService.recordPaymentAndAllocate({
                scopedDb: req.db,
                customerId: resolvedCustomerId,
                amount: parsedAmount,
                mode: resolvedMode,
                reference: resolvedReference,
                month,
                paymentDate,
                idempotencyKey: resolvedIdempotencyKey,
                createdBy: req.user?.email || null,
                tenantId: req.tenantId || defaultTenantId
            });

            await db.runAsync(`
                INSERT INTO customer_notifications (
                    notification_id, tenant_id, customer_id, type, title, message, payload_json, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'UNREAD', CURRENT_TIMESTAMP)
            `, [
                `NTF${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                String(req.tenantId || defaultTenantId),
                Number(customerRow.customerPk || customerRow.customerpk),
                'PAYMENT_COLLECTED',
                'Payment received',
                `Received payment of ${parsedAmount.toFixed(2)} via ${resolvedMode}.`,
                JSON.stringify({
                    customerId: resolvedCustomerId,
                    amount: parsedAmount,
                    mode: resolvedMode,
                    reference: resolvedReference,
                    paymentId: result?.paymentId || null,
                    source: 'DELIVERY_COLLECTION',
                    actor: req.user?.email || null
                })
            ]);

            Promise.resolve(outboxService.enqueue({
                tenantId: String(req.tenantId || defaultTenantId),
                eventType: 'PAYMENT.COLLECTED',
                aggregateType: 'PAYMENT',
                aggregateId: String(result?.paymentId || resolvedIdempotencyKey),
                payload: {
                    customerId: resolvedCustomerId,
                    customerPk: Number(customerRow.customerPk || customerRow.customerpk),
                    amount: parsedAmount,
                    mode: resolvedMode,
                    reference: resolvedReference,
                    paymentId: result?.paymentId || null,
                    idempotencyKey: resolvedIdempotencyKey,
                    actor: req.user?.email || null,
                    correlationId: req.correlationId || null
                }
            })).catch((enqueueErr) => {
                console.error('[OUTBOX] Failed to enqueue PAYMENT.COLLECTED:', enqueueErr.message);
            });

            res.json({ success: true, source: 'DELIVERY_COLLECTION', ...result });
        } catch (e) {
            if (e.statusCode) {
                return res.status(e.statusCode).json({ error: e.message });
            }
            res.status(500).json({ error: e.message });
        }
    });

    // ── DELIVERY: RAISE REQUEST ───────────────────────────────────

    app.post('/api/delivery/raise-request', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY', 'MARKETING']), async (req, res) => {
        try {
            const body = req.body || {};
            const customerId = String(body.customerId || '').trim();
            if (!customerId) {
                return res.status(400).json({ error: 'customerId is required' });
            }
            const customerRow = await loadScopedCustomerContext(req, customerId);
            if (!customerRow) return res.status(404).json({ error: 'Customer not found' });

            const requestId = String(body.requestId || `REQ${Date.now()}`);
            const type = String(body.type || 'GENERAL').toUpperCase();
            const note = String(body.note || body.reason || body.notes || '').trim();
            const details = JSON.stringify(body.details || body.payload || body || {});
            const createdBy = req.user?.email || body.requestedBy || 'system';

            await db.runAsync(`
                INSERT INTO requests (
                    request_id, customer_id, type, details, status, created_by, note, meta_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, 'PENDING', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            `, [
                requestId,
                Number(customerRow.customerPk || customerRow.customerpk),
                type,
                details,
                createdBy,
                note,
                JSON.stringify({
                    source: 'DELIVERY',
                    requestedBy: createdBy,
                    correlationId: req.correlationId || null,
                    ...body.meta
                })
            ]);

            Promise.resolve(outboxService.enqueue({
                tenantId: String(req.tenantId || defaultTenantId),
                eventType: 'REQUEST.CREATED',
                aggregateType: 'REQUEST',
                aggregateId: requestId,
                payload: {
                    requestId,
                    customerId,
                    customerPk: Number(customerRow.customerPk || customerRow.customerpk),
                    type,
                    note,
                    actor: createdBy,
                    source: 'DELIVERY',
                    correlationId: req.correlationId || null
                }
            })).catch((enqueueErr) => {
                console.error('[OUTBOX] Failed to enqueue REQUEST.CREATED:', enqueueErr.message);
            });

            res.json({ success: true, requestId, source: 'DELIVERY' });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerBillingRoutes };
