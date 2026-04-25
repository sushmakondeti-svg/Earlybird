'use strict';

const crypto = require('crypto');

function registerCustomerSelfServiceRoutes({
    app,
    db,
    requireRoles,
    billingService,
    ScopedDb,
    defaultTenantId = 'CITY_DEFAULT'
}) {
    if (!app || !db || !requireRoles || !billingService || !ScopedDb) {
        throw new Error('registerCustomerSelfServiceRoutes requires app/db/requireRoles/billingService/ScopedDb');
    }

    const mk = (prefix) => `${prefix}${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const roleOf = (req) => String(req.user?.role || '').toUpperCase();
    const identityOf = (req) => String(req.user?.email || req.user?.mobile || '').trim().toLowerCase();
    const clampLimit = (value, fallback = 50, min = 1, max = 200) => {
        const num = Number(value);
        if (!Number.isFinite(num)) return fallback;
        return Math.max(min, Math.min(max, Math.floor(num)));
    };
    const parseJson = (value, fallback = {}) => {
        try {
            if (value === undefined || value === null || value === '') return fallback;
            return JSON.parse(value);
        } catch (_e) {
            return fallback;
        }
    };
    const isCustomerIdentity = (identity, row) => {
        const email = String(row?.email || '').trim().toLowerCase();
        const mobile = String(row?.mobile || '').trim().toLowerCase();
        return identity && (identity === email || identity === mobile);
    };
    const normalizeText = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    const tokenSet = (value) => new Set(normalizeText(value).split(' ').filter(Boolean));
    const scoreProductMatch = (query, productName) => {
        const q = normalizeText(query);
        const p = normalizeText(productName);
        if (!q || !p) return 0;
        if (q === p) return 100;
        if (p.includes(q)) return 90;
        if (q.includes(p)) return 80;

        const qTokens = tokenSet(q);
        const pTokens = tokenSet(p);
        if (!qTokens.size || !pTokens.size) return 0;

        let overlap = 0;
        qTokens.forEach((token) => {
            if (pTokens.has(token)) {
                overlap += 1;
                return;
            }
            for (const pToken of pTokens) {
                if (pToken.startsWith(token) || token.startsWith(pToken)) {
                    overlap += 0.6;
                    break;
                }
            }
        });

        const base = Math.round((overlap / Math.max(qTokens.size, pTokens.size)) * 100);
        return Math.max(0, Math.min(95, base));
    };

    function resolveCustomer(req) {
        const role = roleOf(req);
        const explicitCustomerId = String(req.body?.customerId || req.query?.customerId || '').trim();
        if (role === 'CUSTOMER') {
            const identity = identityOf(req);
            if (!identity) return null;
            if (explicitCustomerId) {
                return db.prepare(`
                    SELECT id, customer_id as customerId, name, email, mobile, address
                    FROM customers
                    WHERE customer_id = ?
                      AND (lower(COALESCE(email, '')) = ? OR lower(COALESCE(mobile, '')) = ?)
                    LIMIT 1
                `).get(explicitCustomerId, identity, identity);
            }
            return db.prepare(`
                SELECT id, customer_id as customerId, name, email, mobile, address
                FROM customers
                WHERE lower(COALESCE(email, '')) = ? OR lower(COALESCE(mobile, '')) = ?
                ORDER BY id ASC LIMIT 1
            `).get(identity, identity);
        }
        if (explicitCustomerId) {
            return db.prepare(`
                SELECT id, customer_id as customerId, name, email, mobile, address
                FROM customers WHERE customer_id = ? LIMIT 1
            `).get(explicitCustomerId);
        }
        return null;
    }

    function resolveOwnedSubscription(req, subId) {
        const row = db.prepare(`
            SELECT s.id as subPk, s.sub_id as subId, c.id as customerPk, c.customer_id as customerId, c.email, c.mobile
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            WHERE s.sub_id = ?
            LIMIT 1
        `).get(String(subId || ''));
        if (!row) return null;
        if (roleOf(req) === 'CUSTOMER' && !isCustomerIdentity(identityOf(req), row)) return null;
        return row;
    }

    function resolveOwnedMandate(req, mandateId) {
        const row = db.prepare(`
            SELECT
                m.id as mandatePk,
                m.mandate_id as mandateId,
                m.status,
                m.metadata_json as metadataJson,
                c.id as customerPk,
                c.customer_id as customerId,
                c.email,
                c.mobile
            FROM autopay_mandates m
            JOIN customers c ON m.customer_id = c.id
            WHERE m.mandate_id = ?
            LIMIT 1
        `).get(String(mandateId || ''));
        if (!row) return null;
        if (roleOf(req) === 'CUSTOMER' && !isCustomerIdentity(identityOf(req), row)) return null;
        return row;
    }

    function notify(customerPk, req, type, title, message, payload = {}) {
        if (!customerPk) return;
        db.prepare(`
            INSERT INTO customer_notifications (
                notification_id, tenant_id, customer_id, type, title, message, payload_json, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'UNREAD', CURRENT_TIMESTAMP)
        `).run(
            mk('NTF_'),
            String(req.tenantId || defaultTenantId),
            Number(customerPk),
            String(type || 'INFO'),
            String(title || ''),
            String(message || ''),
            JSON.stringify(payload || {})
        );
    }

    app.get('/api/customer/self-service/profile', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const customer = resolveCustomer(req);
            if (!customer) return res.status(404).json({ error: 'Customer not found' });
            res.json(customer);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/customer/self-service/subscriptions/:id/pause', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const sub = resolveOwnedSubscription(req, req.params.id);
            if (!sub) return res.status(404).json({ error: 'Subscription not found or access denied' });
            const startDate = String(req.body?.startDate || '');
            const endDate = String(req.body?.endDate || '');
            if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
                return res.status(400).json({ error: 'startDate and endDate must be YYYY-MM-DD' });
            }
            if (new Date(endDate) < new Date(startDate)) {
                return res.status(400).json({ error: 'endDate must be on/after startDate' });
            }
            const reason = String(req.body?.reason || 'Paused by customer');
            const days = [];
            for (let d = new Date(startDate); d <= new Date(endDate); d.setDate(d.getDate() + 1)) {
                days.push(d.toISOString().slice(0, 10));
            }
            const tx = db.transaction(() => {
                const upsert = db.prepare(`
                    INSERT INTO calendar_overrides (sub_id, date, action, new_qty, reason)
                    VALUES (?, ?, 'PAUSE', NULL, ?)
                    ON CONFLICT(sub_id, date) DO UPDATE SET
                        action = excluded.action,
                        new_qty = excluded.new_qty,
                        reason = excluded.reason
                `);
                days.forEach((date) => { upsert.run(sub.subPk, date, reason); });
                db.prepare('UPDATE subscriptions SET status = ? WHERE id = ?').run('PAUSED', sub.subPk);
            });
            tx();
            notify(sub.customerPk, req, 'SUBSCRIPTION_PAUSED', 'Subscription paused', `Paused ${sub.subId} (${startDate} to ${endDate})`, { subId: sub.subId, startDate, endDate });
            res.json({ success: true, subId: sub.subId, status: 'PAUSED', days: days.length });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/customer/self-service/subscriptions/:id/resume', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const sub = resolveOwnedSubscription(req, req.params.id);
            if (!sub) return res.status(404).json({ error: 'Subscription not found or access denied' });
            const resumeDate = String(req.body?.resumeDate || new Date().toISOString().slice(0, 10));
            db.prepare('UPDATE subscriptions SET status = ? WHERE id = ?').run('ACTIVE', sub.subPk);
            db.prepare(`DELETE FROM calendar_overrides WHERE sub_id = ? AND action = 'PAUSE' AND date >= ?`).run(sub.subPk, resumeDate);
            notify(sub.customerPk, req, 'SUBSCRIPTION_RESUMED', 'Subscription resumed', `Resumed ${sub.subId} from ${resumeDate}`, { subId: sub.subId, resumeDate });
            res.json({ success: true, subId: sub.subId, status: 'ACTIVE', resumeDate });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/customer/self-service/subscriptions/:id/skip-day', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const sub = resolveOwnedSubscription(req, req.params.id);
            if (!sub) return res.status(404).json({ error: 'Subscription not found or access denied' });
            const date = String(req.body?.date || '');
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
            const reason = String(req.body?.reason || 'Skipped by customer');
            db.prepare(`
                INSERT INTO calendar_overrides (sub_id, date, action, new_qty, reason)
                VALUES (?, ?, 'SKIP', 0, ?)
                ON CONFLICT(sub_id, date) DO UPDATE SET
                    action = excluded.action,
                    new_qty = excluded.new_qty,
                    reason = excluded.reason
            `).run(sub.subPk, date, reason);
            notify(sub.customerPk, req, 'SUBSCRIPTION_SKIP_DAY', 'Delivery skipped', `Skipped on ${date}`, { subId: sub.subId, date });
            res.json({ success: true, subId: sub.subId, date, action: 'SKIP' });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/customer/self-service/address-change', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const customer = resolveCustomer(req);
            if (!customer) return res.status(404).json({ error: 'Customer not found' });
            const address = String(req.body?.address || '').trim();
            if (!address) return res.status(400).json({ error: 'address is required' });
            const requestId = mk('REQ_ADR_');
            db.prepare(`
                INSERT INTO requests (request_id, customer_id, type, details, status, created_by, created_at, updated_at)
                VALUES (?, ?, 'ADDRESS_CHANGE', ?, 'PENDING', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            `).run(requestId, customer.id, JSON.stringify({ oldAddress: customer.address || '', newAddress: address, source: 'CUSTOMER_SELF_SERVICE' }), req.user?.email || 'self-service');
            notify(customer.id, req, 'ADDRESS_CHANGE_REQUESTED', 'Address change requested', 'Your request was submitted.', { requestId, address });
            res.json({ success: true, requestId, status: 'PENDING' });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/customer/self-service/tickets', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const customer = resolveCustomer(req);
            if (!customer) return res.status(404).json({ error: 'Customer not found' });
            const subject = String(req.body?.subject || '').trim();
            const description = String(req.body?.description || '').trim();
            if (!subject || !description) return res.status(400).json({ error: 'subject and description are required' });
            const ticketId = mk('TKT_');
            db.prepare(`
                INSERT INTO support_tickets (
                    ticket_id, tenant_id, customer_id, category, subject, description, priority, status, metadata_json, created_by, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            `).run(
                ticketId,
                String(req.tenantId || defaultTenantId),
                customer.id,
                String(req.body?.category || 'GENERAL').toUpperCase(),
                subject,
                description,
                String(req.body?.priority || 'MEDIUM').toUpperCase(),
                JSON.stringify(req.body?.metadata || {}),
                req.user?.email || 'self-service'
            );
            res.json({ success: true, ticketId, status: 'OPEN' });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/customer/self-service/tickets', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const customer = resolveCustomer(req);
            if (roleOf(req) === 'CUSTOMER' && !customer) return res.status(404).json({ error: 'Customer not found' });
            const where = customer ? 'WHERE st.customer_id = ?' : '';
            const rows = db.prepare(`
                SELECT st.ticket_id as ticketId, c.customer_id as customerId, st.category, st.subject, st.priority, st.status, st.created_at as createdAt, st.updated_at as updatedAt
                FROM support_tickets st
                LEFT JOIN customers c ON st.customer_id = c.id
                ${where}
                ORDER BY datetime(st.updated_at) DESC, st.id DESC
                LIMIT 200
            `).all(...(customer ? [customer.id] : []));
            res.json(rows);
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/customer/self-service/payment-intents', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const role = roleOf(req);
            let customer = resolveCustomer(req);
            const requestedCustomerId = String(req.body?.customerId || '').trim();
            if (!customer && role !== 'CUSTOMER' && requestedCustomerId) {
                customer = db.prepare('SELECT id, customer_id as customerId FROM customers WHERE customer_id = ? LIMIT 1').get(requestedCustomerId);
            }
            if (!customer) return res.status(404).json({ error: 'Customer not found' });
            const amount = Number(req.body?.amount || 0);
            if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'amount must be a positive number' });
            const intentId = mk('PINT_');
            db.prepare(`
                INSERT INTO customer_payment_intents (
                    intent_id, tenant_id, customer_id, month, amount, currency, provider, status, metadata_json, created_by, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'CREATED', ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            `).run(
                intentId,
                String(req.tenantId || defaultTenantId),
                customer.id,
                String(req.body?.month || new Date().toISOString().slice(0, 7)),
                amount,
                String(req.body?.currency || 'INR').toUpperCase(),
                String(req.body?.provider || req.body?.method || 'UPI').toUpperCase(),
                JSON.stringify(req.body?.metadata || {}),
                req.user?.email || 'self-service'
            );
            res.json({ success: true, intentId, status: 'CREATED' });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/customer/self-service/payment-intents', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const role = roleOf(req);
            let customer = resolveCustomer(req);
            const requestedCustomerId = String(req.query?.customerId || '').trim();
            if (!customer && role !== 'CUSTOMER' && requestedCustomerId) {
                customer = db.prepare('SELECT id, customer_id as customerId FROM customers WHERE customer_id = ? LIMIT 1').get(requestedCustomerId);
            }
            if (role === 'CUSTOMER' && !customer) return res.status(404).json({ error: 'Customer not found' });
            const where = customer ? 'WHERE pi.customer_id = ?' : '';
            const rows = db.prepare(`
                SELECT pi.intent_id as intentId, c.customer_id as customerId, pi.month, pi.amount, pi.currency, pi.provider, pi.status, pi.metadata_json as metadataJson, pi.created_at as createdAt
                FROM customer_payment_intents pi
                LEFT JOIN customers c ON pi.customer_id = c.id
                ${where}
                ORDER BY datetime(pi.created_at) DESC, pi.id DESC
                LIMIT 200
            `).all(...(customer ? [customer.id] : [])).map((r) => ({ ...r, amount: Number(r.amount || 0), metadata: parseJson(r.metadataJson, {}) }));
            res.json(rows);
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.put('/api/customer/self-service/payment-intents/:intentId/status', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY']), (req, res) => {
        try {
            const intentId = String(req.params?.intentId || '').trim();
            if (!intentId) return res.status(400).json({ error: 'intentId is required' });
            const row = db.prepare(`
                SELECT pi.id, pi.intent_id as intentId, pi.metadata_json as metadataJson, c.customer_id as customerId
                FROM customer_payment_intents pi
                LEFT JOIN customers c ON pi.customer_id = c.id
                WHERE pi.intent_id = ?
                LIMIT 1
            `).get(intentId);
            if (!row) return res.status(404).json({ error: 'Payment intent not found' });
            const metadata = parseJson(row.metadataJson, {});
            const nextStatus = String(req.body?.status || 'RECORDED').toUpperCase();
            metadata.recording = {
                paymentId: req.body?.paymentId || null,
                amount: Number(req.body?.amount || 0) || null,
                method: req.body?.method || null,
                notes: req.body?.notes || null,
                recordedBy: req.user?.email || null,
                recordedAt: new Date().toISOString()
            };
            db.prepare(`
                UPDATE customer_payment_intents
                SET status = ?, metadata_json = ?, updated_at = CURRENT_TIMESTAMP
                WHERE intent_id = ?
            `).run(nextStatus, JSON.stringify(metadata), intentId);
            res.json({ success: true, intentId, customerId: row.customerId || null, status: nextStatus, metadata });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/customer/self-service/autopay/mandates', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const customer = resolveCustomer(req);
            if (!customer) return res.status(404).json({ error: 'Customer not found' });
            const maxAmount = Number(req.body?.maxAmount || 0);
            if (!Number.isFinite(maxAmount) || maxAmount <= 0) return res.status(400).json({ error: 'maxAmount must be a positive number' });
            const mandateId = mk('MDT_');
            db.prepare(`
                INSERT INTO autopay_mandates (
                    mandate_id, tenant_id, customer_id, provider, vpa, max_amount, frequency, status, start_date, metadata_json, created_by, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            `).run(
                mandateId,
                String(req.tenantId || defaultTenantId),
                customer.id,
                String(req.body?.provider || 'UPI').toUpperCase(),
                req.body?.vpa ? String(req.body.vpa) : null,
                maxAmount,
                String(req.body?.frequency || 'MONTHLY').toUpperCase(),
                req.body?.startDate ? String(req.body.startDate) : null,
                JSON.stringify(req.body?.metadata || {}),
                req.user?.email || 'self-service'
            );
            res.json({ success: true, mandateId, status: 'PENDING' });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/customer/self-service/autopay/mandates', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const customer = resolveCustomer(req);
            if (roleOf(req) === 'CUSTOMER' && !customer) return res.status(404).json({ error: 'Customer not found' });
            const where = customer ? 'WHERE m.customer_id = ?' : '';
            const rows = db.prepare(`
                SELECT
                    m.mandate_id as mandateId,
                    c.customer_id as customerId,
                    m.provider,
                    m.vpa,
                    m.max_amount as maxAmount,
                    m.frequency,
                    m.status,
                    m.start_date as startDate,
                    m.end_date as endDate,
                    m.last_charge_at as lastChargeAt,
                    m.last_charge_status as lastChargeStatus,
                    m.activated_at as activatedAt,
                    m.revoked_at as revokedAt,
                    m.created_at as createdAt
                FROM autopay_mandates m
                LEFT JOIN customers c ON m.customer_id = c.id
                ${where}
                ORDER BY datetime(m.created_at) DESC, m.id DESC
                LIMIT 200
            `).all(...(customer ? [customer.id] : [])).map((r) => ({ ...r, maxAmount: Number(r.maxAmount || 0) }));
            res.json(rows);
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.put('/api/customer/self-service/autopay/mandates/:id/activate', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const mandate = resolveOwnedMandate(req, req.params.id);
            if (!mandate) return res.status(404).json({ error: 'Mandate not found or access denied' });
            if (String(mandate.status || '').toUpperCase() === 'REVOKED') {
                return res.status(400).json({ error: 'Revoked mandate cannot be reactivated' });
            }
            db.prepare(`
                UPDATE autopay_mandates
                SET status = 'ACTIVE',
                    activated_at = COALESCE(activated_at, CURRENT_TIMESTAMP),
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).run(mandate.mandatePk);
            notify(mandate.customerPk, req, 'AUTOPAY_MANDATE_ACTIVE', 'Autopay mandate activated', `Mandate ${mandate.mandateId} is active.`, { mandateId: mandate.mandateId });
            res.json({ success: true, mandateId: mandate.mandateId, status: 'ACTIVE' });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.put('/api/customer/self-service/autopay/mandates/:id/revoke', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const mandate = resolveOwnedMandate(req, req.params.id);
            if (!mandate) return res.status(404).json({ error: 'Mandate not found or access denied' });
            const reason = String(req.body?.reason || '').trim();
            const metadata = parseJson(mandate.metadataJson, {});
            if (reason) metadata.revocationReason = reason;
            metadata.revokedBy = req.user?.email || roleOf(req) || 'SYSTEM';
            db.prepare(`
                UPDATE autopay_mandates
                SET status = 'REVOKED',
                    revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP),
                    updated_at = CURRENT_TIMESTAMP,
                    metadata_json = ?
                WHERE id = ?
            `).run(JSON.stringify(metadata), mandate.mandatePk);
            notify(mandate.customerPk, req, 'AUTOPAY_MANDATE_REVOKED', 'Autopay mandate revoked', `Mandate ${mandate.mandateId} was revoked.`, { mandateId: mandate.mandateId, reason });
            res.json({ success: true, mandateId: mandate.mandateId, status: 'REVOKED' });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/webhooks/payments', (req, res) => {
        try {
            const eventId = String(req.body?.eventId || req.body?.id || mk('WEV_'));
            const signature = String(req.headers['x-webhook-signature'] || '');
            const secret = String(process.env.EARLYBIRD_PAYMENTS_WEBHOOK_SECRET || '');
            if (secret) {
                const expected = crypto.createHmac('sha256', secret).update(JSON.stringify(req.body || {})).digest('hex');
                const signatureBuf = Buffer.from(signature, 'utf8');
                const expectedBuf = Buffer.from(expected, 'utf8');
                if (!signature || signatureBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(signatureBuf, expectedBuf)) {
                    return res.status(401).json({ error: 'Invalid webhook signature' });
                }
            }
            try {
                db.prepare(`
                    INSERT INTO payment_webhook_events (external_event_id, tenant_id, provider, event_type, signature, payload_json, status, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, 'RECEIVED', CURRENT_TIMESTAMP)
                `).run(
                    eventId,
                    String(req.tenantId || defaultTenantId),
                    String(req.body?.provider || 'PAYMENT_GATEWAY').toUpperCase(),
                    String(req.body?.eventType || req.body?.type || 'UNKNOWN'),
                    signature || null,
                    JSON.stringify(req.body || {})
                );
            } catch (e) {
                if (String(e.message || '').toLowerCase().includes('unique')) return res.json({ success: true, duplicate: true, eventId });
                throw e;
            }

            const status = String(req.body?.status || '').toUpperCase();
            const successEvent = ['SUCCESS', 'CAPTURED', 'PAID', 'COMPLETED'].includes(status) || /success|captured|paid|completed/i.test(String(req.body?.eventType || req.body?.type || ''));
            if (!successEvent) {
                const mandateId = String(req.body?.mandateId || '');
                if (mandateId) {
                    db.prepare(`
                        UPDATE autopay_mandates
                        SET last_charge_at = CURRENT_TIMESTAMP,
                            last_charge_status = ?,
                            updated_at = CURRENT_TIMESTAMP
                        WHERE mandate_id = ?
                    `).run(status || 'IGNORED', mandateId);
                }
                db.prepare(`UPDATE payment_webhook_events SET status = 'IGNORED', processed_at = CURRENT_TIMESTAMP WHERE external_event_id = ?`).run(eventId);
                return res.json({ success: true, eventId, processed: false });
            }

            let customerId = String(req.body?.customerId || '');
            const mandateId = String(req.body?.mandateId || '');
            let mandateRow = null;
            if (mandateId) {
                mandateRow = db.prepare(`
                    SELECT m.id as mandatePk, m.status, c.id as customerPk, c.customer_id as customerId
                    FROM autopay_mandates m
                    JOIN customers c ON m.customer_id = c.id
                    WHERE m.mandate_id = ?
                    LIMIT 1
                `).get(mandateId);
                if (!customerId && mandateRow) customerId = String(mandateRow.customerId || '');
            }
            if (mandateRow && String(mandateRow.status || '').toUpperCase() === 'REVOKED') {
                db.prepare(`
                    UPDATE payment_webhook_events
                    SET status = 'FAILED', processing_error = ?, processed_at = CURRENT_TIMESTAMP
                    WHERE external_event_id = ?
                `).run('mandate revoked', eventId);
                db.prepare(`
                    UPDATE autopay_mandates
                    SET last_charge_at = CURRENT_TIMESTAMP,
                        last_charge_status = 'REJECTED_REVOKED',
                        updated_at = CURRENT_TIMESTAMP
                    WHERE mandate_id = ?
                `).run(mandateId);
                return res.json({ success: true, eventId, processed: false, reason: 'mandate revoked' });
            }
            const amount = Number(req.body?.amount || req.body?.paymentAmount || 0);
            if (!customerId || !Number.isFinite(amount) || amount <= 0) {
                db.prepare(`UPDATE payment_webhook_events SET status = 'FAILED', processing_error = ?, processed_at = CURRENT_TIMESTAMP WHERE external_event_id = ?`).run('invalid payload', eventId);
                return res.json({ success: true, eventId, processed: false, reason: 'invalid payload' });
            }

            const tenantId = String(req.tenantId || defaultTenantId);
            const scopedDb = new ScopedDb({ role: 'ADMIN', email: 'webhook@earlybird.local' }, { tenantId });
            const payment = billingService.recordPaymentAndAllocate({
                scopedDb,
                customerId,
                amount,
                mode: String(req.body?.provider || 'AUTOPAY').toUpperCase(),
                reference: String(req.body?.transactionId || req.body?.reference || mandateId || ''),
                month: String(req.body?.month || new Date().toISOString().slice(0, 7)),
                paymentDate: String(req.body?.paymentDate || new Date().toISOString().slice(0, 10)),
                idempotencyKey: `WEBHOOK:${eventId}`,
                createdBy: 'WEBHOOK',
                tenantId
            });
            if (mandateId) {
                db.prepare(`
                    UPDATE autopay_mandates
                    SET status = CASE WHEN status = 'PENDING' THEN 'ACTIVE' ELSE status END,
                        activated_at = CASE WHEN status = 'PENDING' AND activated_at IS NULL THEN CURRENT_TIMESTAMP ELSE activated_at END,
                        last_charge_at = CURRENT_TIMESTAMP,
                        last_charge_status = 'SUCCESS',
                        updated_at = CURRENT_TIMESTAMP
                    WHERE mandate_id = ?
                `).run(mandateId);
            }
            if (mandateRow?.customerPk) {
                notify(
                    mandateRow.customerPk,
                    req,
                    'AUTOPAY_CHARGE_SUCCESS',
                    'Autopay payment received',
                    `Received autopay of ${amount.toFixed(2)} for ${customerId}.`,
                    { eventId, mandateId: mandateId || null, amount, customerId }
                );
            }
            db.prepare(`UPDATE payment_webhook_events SET status = 'PROCESSED', processed_at = CURRENT_TIMESTAMP WHERE external_event_id = ?`).run(eventId);
            res.json({ success: true, eventId, processed: true, payment });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/delivery/route-progress', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY']), (req, res) => {
        try {
            const customerId = String(req.body?.customerId || '');
            if (!customerId) return res.status(400).json({ error: 'customerId is required' });
            const customer = db.prepare(`SELECT id, customer_id as customerId FROM customers WHERE customer_id = ? LIMIT 1`).get(customerId);
            if (!customer) return res.status(404).json({ error: 'Customer not found' });
            const progressId = mk('RPG_');
            const etaMinutes = req.body?.etaMinutes !== undefined ? Number(req.body.etaMinutes) : null;
            db.prepare(`
                INSERT INTO route_progress_events (
                    progress_id, tenant_id, customer_id, delivery_id, driver_email, progress_status, eta_minutes, note, lat, lng, event_time, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            `).run(
                progressId,
                String(req.tenantId || defaultTenantId),
                customer.id,
                Number.isFinite(Number(req.body?.deliveryId)) ? Number(req.body.deliveryId) : null,
                req.user?.email || null,
                String(req.body?.progressStatus || 'EN_ROUTE').toUpperCase(),
                Number.isFinite(etaMinutes) ? Math.max(0, Math.round(etaMinutes)) : null,
                req.body?.note ? String(req.body.note) : null,
                Number.isFinite(Number(req.body?.lat)) ? Number(req.body.lat) : null,
                Number.isFinite(Number(req.body?.lng)) ? Number(req.body.lng) : null
            );
            const normalizedEta = Number.isFinite(etaMinutes) ? Math.max(0, Math.round(etaMinutes)) : null;
            const progressStatus = String(req.body?.progressStatus || 'EN_ROUTE').toUpperCase();
            const etaMessage = normalizedEta === null
                ? `Driver status: ${progressStatus}.`
                : `Driver status: ${progressStatus}. ETA ${normalizedEta} min.`;
            notify(customer.id, req, 'ETA_UPDATE', 'Delivery status update', etaMessage, {
                progressId,
                customerId: customer.customerId,
                progressStatus,
                etaMinutes: normalizedEta
            });
            res.json({ success: true, progressId, customerId: customer.customerId });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/customer/self-service/eta', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const customer = resolveCustomer(req);
            if (!customer) return res.status(404).json({ error: 'Customer not found' });
            const latest = db.prepare(`
                SELECT progress_id as progressId, progress_status as progressStatus, eta_minutes as etaMinutes, note, event_time as updatedAt
                FROM route_progress_events
                WHERE customer_id = ?
                ORDER BY datetime(event_time) DESC, id DESC
                LIMIT 1
            `).get(customer.id);
            if (!latest) return res.json({ customerId: customer.customerId, etaAvailable: false, status: 'UNKNOWN' });
            const eta = latest.etaMinutes === null || latest.etaMinutes === undefined ? null : Number(latest.etaMinutes);
            res.json({
                customerId: customer.customerId,
                etaAvailable: true,
                progressId: latest.progressId,
                status: latest.progressStatus || 'EN_ROUTE',
                etaMinutes: Number.isFinite(eta) ? Math.max(0, eta) : null,
                expectedAt: Number.isFinite(eta) ? new Date(Date.now() + Math.max(0, eta) * 60000).toISOString() : null,
                note: latest.note || '',
                updatedAt: latest.updatedAt
            });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.get('/api/customer/self-service/notifications', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const role = roleOf(req);
            const customer = resolveCustomer(req);
            if (role === 'CUSTOMER' && !customer) return res.status(404).json({ error: 'Customer not found' });
            const limit = clampLimit(req.query?.limit, 50, 1, 200);
            const status = String(req.query?.status || '').toUpperCase();
            const where = [];
            const values = [];
            if (customer) {
                where.push('n.customer_id = ?');
                values.push(customer.id);
            }
            if (status === 'UNREAD' || status === 'READ') {
                where.push('UPPER(COALESCE(n.status, \'UNREAD\')) = ?');
                values.push(status);
            }
            const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
            const rows = db.prepare(`
                SELECT
                    n.notification_id as notificationId,
                    c.customer_id as customerId,
                    n.type,
                    n.title,
                    n.message,
                    n.payload_json as payloadJson,
                    n.status,
                    n.created_at as createdAt,
                    n.read_at as readAt
                FROM customer_notifications n
                LEFT JOIN customers c ON n.customer_id = c.id
                ${whereSql}
                ORDER BY datetime(n.created_at) DESC, n.id DESC
                LIMIT ?
            `).all(...values, limit).map((row) => ({
                notificationId: row.notificationId,
                customerId: row.customerId || null,
                type: row.type || 'INFO',
                title: row.title || '',
                message: row.message || '',
                payload: parseJson(row.payloadJson, {}),
                status: row.status || 'UNREAD',
                createdAt: row.createdAt || null,
                readAt: row.readAt || null
            }));
            const unreadWhere = [];
            const unreadValues = [];
            if (customer) {
                unreadWhere.push('customer_id = ?');
                unreadValues.push(customer.id);
            }
            unreadWhere.push("UPPER(COALESCE(status, 'UNREAD')) = 'UNREAD'");
            const unreadWhereSql = unreadWhere.length ? `WHERE ${unreadWhere.join(' AND ')}` : '';
            const unreadCount = Number(db.prepare(`
                SELECT COUNT(*) as c
                FROM customer_notifications
                ${unreadWhereSql}
            `).get(...unreadValues)?.c || 0);
            res.json({ items: rows, unreadCount, total: rows.length });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.put('/api/customer/self-service/notifications/read-all', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const role = roleOf(req);
            const customer = resolveCustomer(req);
            if (role === 'CUSTOMER' && !customer) return res.status(404).json({ error: 'Customer not found' });
            if (role !== 'CUSTOMER' && !customer) {
                return res.status(400).json({ error: 'customerId is required for non-customer bulk updates' });
            }
            const info = db.prepare(`
                UPDATE customer_notifications
                SET status = 'READ',
                    read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
                WHERE customer_id = ?
                  AND UPPER(COALESCE(status, 'UNREAD')) = 'UNREAD'
            `).run(customer.id);
            res.json({ success: true, updated: Number(info?.changes || 0), customerId: customer.customerId });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.put('/api/customer/self-service/notifications/:id/read', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const notificationId = String(req.params?.id || '').trim();
            if (!notificationId) return res.status(400).json({ error: 'notification id is required' });
            const row = db.prepare(`
                SELECT n.id, n.notification_id as notificationId, n.status, n.customer_id as customerPk, c.customer_id as customerId, c.email, c.mobile
                FROM customer_notifications n
                LEFT JOIN customers c ON n.customer_id = c.id
                WHERE n.notification_id = ?
                LIMIT 1
            `).get(notificationId);
            if (!row) return res.status(404).json({ error: 'Notification not found' });
            if (roleOf(req) === 'CUSTOMER' && !isCustomerIdentity(identityOf(req), row)) {
                return res.status(404).json({ error: 'Notification not found' });
            }
            db.prepare(`
                UPDATE customer_notifications
                SET status = 'READ',
                    read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
                WHERE notification_id = ?
            `).run(notificationId);
            res.json({ success: true, notificationId, status: 'READ', customerId: row.customerId || null });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/customer/self-service/search/voice', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const customer = resolveCustomer(req);
            if (!customer) return res.status(404).json({ error: 'Customer not found' });
            const query = String(req.body?.query || '').trim();
            if (!query) return res.status(400).json({ error: 'query is required' });
            const limit = Math.max(1, Math.min(20, Number(req.body?.limit || 8)));
            const products = db.prepare(`SELECT product_id as productId, name, unit, price, category FROM products WHERE COALESCE(status, 'ACTIVE') != 'INACTIVE'`).all();
            const items = products
                .map((p) => ({ ...p, score: scoreProductMatch(query, p.name || '') }))
                .filter((p) => p.score > 0)
                .sort((a, b) => b.score - a.score)
                .slice(0, limit)
                .map((p) => ({ ...p, price: Number(p.price || 0) }));
            db.prepare(`INSERT INTO voice_search_events (event_id, tenant_id, customer_id, query, match_count, created_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`).run(mk('VSE_'), String(req.tenantId || defaultTenantId), customer.id, query, items.length);
            res.json({ success: true, query, totalMatches: items.length, items });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post('/api/customer/self-service/orders/ocr', requireRoles(['CUSTOMER', 'ADMIN', 'MARKETING']), (req, res) => {
        try {
            const customer = resolveCustomer(req);
            if (!customer) return res.status(404).json({ error: 'Customer not found' });
            const text = String(req.body?.ocrText || req.body?.rawText || req.body?.text || (Array.isArray(req.body?.lines) ? req.body.lines.join('\\n') : '')).trim();
            if (!text) return res.status(400).json({ error: 'ocrText/rawText/text is required' });
            const lines = text.split(/\\r?\\n/).map((s) => s.trim()).filter(Boolean);
            const products = db.prepare(`SELECT product_id as productId, name, unit, price FROM products WHERE COALESCE(status, 'ACTIVE') != 'INACTIVE'`).all();
            const items = lines.map((line) => {
                const m = line.match(/^(.+?)\\s+(\\d+(?:\\.\\d+)?)\\s*([a-zA-Z]*)$/);
                const label = m ? String(m[1]).trim() : line;
                const qty = m ? Number(m[2]) : 1;
                let best = null;
                products.forEach((p) => {
                    const score = scoreProductMatch(label, p.name || '');
                    if (!best || score > best.score) best = { ...p, score };
                });
                return {
                    sourceText: label,
                    qty,
                    productId: best && best.score >= 40 ? best.productId : null,
                    productName: best && best.score >= 40 ? best.name : null,
                    unit: m && m[3] ? String(m[3]).toUpperCase() : (best?.unit || ''),
                    rate: best && best.score >= 40 ? Number(best.price || 0) : 0,
                    confidence: best ? best.score : 0
                };
            });
            let orderId = null;
            if (req.body?.createOrder === true) {
                orderId = mk('ORD_OCR_');
                db.prepare(`INSERT INTO portal_orders (order_id, customer_id, status, payload_json, created_at) VALUES (?, ?, 'PENDING', ?, CURRENT_TIMESTAMP)`).run(orderId, customer.id, JSON.stringify({ customerId: customer.customerId, source: 'OCR', items, submittedAt: new Date().toISOString() }));
            }
            const ingestionId = mk('OCR_');
            db.prepare(`INSERT INTO ocr_order_ingestions (ingestion_id, tenant_id, customer_id, raw_text, parsed_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`).run(ingestionId, String(req.tenantId || defaultTenantId), customer.id, text, JSON.stringify({ items, orderId }), orderId ? 'ORDER_CREATED' : 'PARSED');
            res.json({ success: true, ingestionId, status: orderId ? 'ORDER_CREATED' : 'PARSED', orderId, items });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });
}

module.exports = { registerCustomerSelfServiceRoutes };

