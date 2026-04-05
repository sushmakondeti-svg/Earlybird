'use strict';

function registerWhatsappRoutesV2({
    app,
    db,
    requireAdmin,
    requireRoles,
    appendScopedAreaCondition
}) {
    if (!app) {
        throw new Error('registerWhatsappRoutesV2 requires app');
    }

    app.get('/api/whatsapp/templates', requireAdmin, (req, res) => {
        try {
            const rows = db.prepare(`
                SELECT
                    template_id as templateId,
                    name,
                    category,
                    language,
                    body,
                    status,
                    created_at as createdAt
                FROM whatsapp_templates
                ORDER BY datetime(created_at) DESC, id DESC
            `).all();

            if (!rows.length) {
                return res.json([
                    { name: 'bill_generated', language: 'en', body: 'Your bill for {{1}} is {{2}}. Please pay by {{3}}.', status: 'APPROVED' },
                    { name: 'delivery_completed', language: 'en', body: 'Milk delivered. Qty: {{1}}.', status: 'APPROVED' }
                ]);
            }

            res.json(rows.map(r => ({
                templateId: r.templateId || r.name,
                name: r.name,
                category: r.category || 'UTILITY',
                language: r.language || 'en',
                body: r.body || '',
                status: r.status || 'PENDING',
                createdAt: r.createdAt
            })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/whatsapp/send', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY', 'MARKETING']), (req, res) => {
        try {
            const rawPhone = String(req.body?.phone || req.body?.to || '').trim();
            const phone = rawPhone.replace(/[^0-9]/g, '');
            if (!phone) {
                return res.status(400).json({ error: 'phone/to is required' });
            }

            const templateName = String(req.body?.templateName || req.body?.template || '').trim();
            const rawMessage = req.body?.message;
            const message = typeof rawMessage === 'string' ? rawMessage.trim() : '';
            const hasTemplate = !!templateName;
            const hasMessage = !!message;
            if (!hasTemplate && !hasMessage) {
                return res.status(400).json({ error: 'Either templateName/template or message is required' });
            }

            const params = req.body?.params;
            const normalizedParams = Array.isArray(params)
                ? params.map((value) => String(value))
                : (params === undefined || params === null ? null : [String(params)]);

            const type = hasTemplate ? 'TEMPLATE' : 'TEXT';
            const messageId = `WA${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            const payload = {
                to: phone,
                phone,
                template: templateName || '',
                templateName: templateName || '',
                params: normalizedParams,
                message: hasMessage ? message : ''
            };

            db.prepare(`
                INSERT INTO whatsapp_messages (message_id, phone, type, payload_json, status, sent_at)
                VALUES (?, ?, ?, ?, 'SENT', CURRENT_TIMESTAMP)
            `).run(messageId, phone, type, JSON.stringify(payload));

            res.json({
                success: true,
                messageId,
                status: 'sent',
                type,
                to: phone,
                messages: [{ id: messageId }]
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/whatsapp/config', requireAdmin, (req, res) => {
        try {
            const existing = db.prepare('SELECT value FROM config WHERE key = ?').get('whatsapp');
            const current = existing?.value ? JSON.parse(existing.value) : {};
            const nextVal = { ...current, ...req.body };
            db.prepare(`
                INSERT INTO config (key, value, updated_at)
                VALUES ('whatsapp', ?, CURRENT_TIMESTAMP)
                ON CONFLICT(key) DO UPDATE SET
                    value = excluded.value,
                    updated_at = CURRENT_TIMESTAMP
            `).run(JSON.stringify(nextVal));
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/whatsapp/send-bill', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
        try {
            const { customerId, month } = req.body || {};
            const customer = db.prepare(`
                SELECT id, customer_id as customerId, name, mobile
                FROM customers
                WHERE customer_id = ?
                LIMIT 1
            `).get(String(customerId || ''));
            if (!customer) return res.status(404).json({ error: 'Customer not found' });

            const bill = db.prepare(`
                SELECT amount, balance, status
                FROM bills
                WHERE customer_id = ? AND month = ?
                ORDER BY id DESC
                LIMIT 1
            `).get(customer.id, String(month || ''));
            if (!bill) return res.status(404).json({ error: 'Bill not found' });

            const messageId = `WB${Date.now()}`;
            db.prepare(`
                INSERT INTO whatsapp_messages (message_id, phone, type, payload_json, status, sent_at)
                VALUES (?, ?, 'BILL', ?, 'SENT', CURRENT_TIMESTAMP)
            `).run(
                messageId,
                customer.mobile || '',
                JSON.stringify({
                    customerId: customer.customerId,
                    month,
                    amount: Number(bill.amount || 0),
                    balance: Number(bill.balance || 0)
                })
            );

            res.json({
                success: true,
                messageId,
                customer: customer.name,
                amount: Number(bill.amount || 0),
                balance: Number(bill.balance || 0),
                status: bill.status || 'UNPAID'
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/whatsapp/stats', requireAdmin, (req, res) => {
        try {
            const limit = Math.max(1, Number(req.query.limit || 0));
            if (limit > 0) {
                const rows = db.prepare(`
                    SELECT message_id as messageId, phone, type, payload_json as payload, status, sent_at as sentAt
                    FROM whatsapp_messages
                    ORDER BY datetime(sent_at) DESC, id DESC
                    LIMIT ?
                `).all(limit);
                const list = rows.map(r => {
                    let payload = {};
                    try { payload = JSON.parse(r.payload || '{}'); } catch (_e) { payload = {}; }
                    const paramsAsMessage = Array.isArray(payload.params)
                        ? payload.params.join(' ')
                        : (typeof payload.params === 'string' ? payload.params : '');
                    return {
                        messageId: r.messageId,
                        phone: r.phone,
                        to: r.phone,
                        type: r.type,
                        templateName: payload.template || payload.templateName || '',
                        message: payload.message || payload.caption || payload.note || paramsAsMessage || '',
                        status: r.status || 'SENT',
                        sentAt: r.sentAt,
                        timestamp: r.sentAt
                    };
                });
                return res.json(list);
            }

            const stats = db.prepare(`
                SELECT
                    COUNT(*) as sent,
                    SUM(CASE WHEN upper(status) = 'DELIVERED' THEN 1 ELSE 0 END) as delivered,
                    SUM(CASE WHEN upper(status) = 'READ' THEN 1 ELSE 0 END) as read,
                    SUM(CASE WHEN upper(status) = 'FAILED' THEN 1 ELSE 0 END) as failed
                FROM whatsapp_messages
            `).get();
            res.json({
                sent: Number(stats?.sent || 0),
                delivered: Number(stats?.delivered || 0),
                read: Number(stats?.read || 0),
                failed: Number(stats?.failed || 0)
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/whatsapp/send-media', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY', 'MARKETING']), (req, res) => {
        try {
            const rawTo = String(req.body?.to || req.body?.phone || '').trim();
            const to = rawTo.replace(/[^0-9]/g, '');
            if (!to) return res.status(400).json({ error: 'to/phone is required' });

            const mediaUrl = String(req.body?.mediaUrl || req.body?.url || '').trim();
            if (!mediaUrl) return res.status(400).json({ error: 'mediaUrl/url is required' });

            const caption = String(req.body?.caption || '');
            const messageId = `WAM${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            db.prepare(`
                INSERT INTO whatsapp_messages (message_id, phone, type, payload_json, status, sent_at)
                VALUES (?, ?, 'MEDIA', ?, 'SENT', CURRENT_TIMESTAMP)
            `).run(messageId, to, JSON.stringify({ to, phone: to, mediaUrl, caption }));
            res.json({ success: true, messageId, to });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/whatsapp/send-delivery-notification', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY']), (req, res) => {
        try {
            const customerId = String(req.body?.customerId || '');
            const deliveryDetails = req.body?.deliveryDetails || req.body || {};
            const customer = db.prepare(`
                SELECT customer_id as customerId, name, mobile
                FROM customers
                WHERE customer_id = ?
                LIMIT 1
            `).get(customerId);
            if (!customer) return res.status(404).json({ error: 'Customer not found' });

            const messageId = `WDN${Date.now()}`;
            db.prepare(`
                INSERT INTO whatsapp_messages (message_id, phone, type, payload_json, status, sent_at)
                VALUES (?, ?, 'DELIVERY', ?, 'SENT', CURRENT_TIMESTAMP)
            `).run(messageId, customer.mobile || '', JSON.stringify({ customerId, deliveryDetails }));
            res.json({ success: true, messageId, customer: customer.name });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/whatsapp/send-payment-confirmation', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY']), (req, res) => {
        try {
            const customerId = String(req.body?.customerId || '');
            const amount = Number(req.body?.amount || 0);
            const customer = db.prepare(`
                SELECT customer_id as customerId, name, mobile
                FROM customers
                WHERE customer_id = ?
                LIMIT 1
            `).get(customerId);
            if (!customer) return res.status(404).json({ error: 'Customer not found' });

            const messageId = `WPC${Date.now()}`;
            db.prepare(`
                INSERT INTO whatsapp_messages (message_id, phone, type, payload_json, status, sent_at)
                VALUES (?, ?, 'PAYMENT', ?, 'SENT', CURRENT_TIMESTAMP)
            `).run(messageId, customer.mobile || '', JSON.stringify({ customerId, amount }));
            res.json({ success: true, messageId, customer: customer.name, amount });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/whatsapp/send-overdue-reminder', requireAdmin, (req, res) => {
        try {
            const customerId = String(req.body?.customerId || '');
            const customer = db.prepare(`
                SELECT id, customer_id as customerId, name, mobile
                FROM customers
                WHERE customer_id = ?
                LIMIT 1
            `).get(customerId);
            if (!customer) return res.status(404).json({ error: 'Customer not found' });

            const due = db.prepare(`
                SELECT COALESCE(SUM(balance), 0) as totalDue
                FROM bills
                WHERE customer_id = ?
                  AND balance > 0
            `).get(customer.id);
            const totalDue = Number(due?.totalDue || 0);
            const messageId = `WOR${Date.now()}`;
            db.prepare(`
                INSERT INTO whatsapp_messages (message_id, phone, type, payload_json, status, sent_at)
                VALUES (?, ?, 'OVERDUE', ?, 'SENT', CURRENT_TIMESTAMP)
            `).run(messageId, customer.mobile || '', JSON.stringify({ customerId, totalDue }));

            res.json({ success: true, messageId, totalDue, customer: customer.name });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/whatsapp/bulk-send-bills', requireAdmin, (req, res) => {
        try {
            const month = String(req.body?.month || new Date().toISOString().slice(0, 7));
            const customerIds = Array.isArray(req.body?.customerIds) ? req.body.customerIds.map(String) : [];
            const minAmount = Number(req.body?.minAmount || 0);

            const conditions = ['b.month = ?'];
            const values = [month];
            if (customerIds.length) {
                conditions.push(`c.customer_id IN (${customerIds.map(() => '?').join(',')})`);
                values.push(...customerIds);
            }
            if (minAmount > 0) {
                conditions.push('COALESCE(b.balance, 0) >= ?');
                values.push(minAmount);
            }

            const rows = db.prepare(`
                SELECT
                    c.customer_id as customerId,
                    c.name as customerName,
                    c.mobile,
                    b.amount,
                    b.balance
                FROM bills b
                JOIN customers c ON b.customer_id = c.id
                WHERE ${conditions.join(' AND ')}
                ORDER BY b.balance DESC, c.name ASC
            `).all(...values);

            const results = [];
            const tx = db.transaction((items) => {
                for (const row of items) {
                    const msgId = `WBB${Date.now()}_${row.customerId}`;
                    db.prepare(`
                        INSERT INTO whatsapp_messages (message_id, phone, type, payload_json, status, sent_at)
                        VALUES (?, ?, 'BILL_BULK', ?, 'SENT', CURRENT_TIMESTAMP)
                    `).run(
                        msgId,
                        row.mobile || '',
                        JSON.stringify({
                            month,
                            customerId: row.customerId,
                            customerName: row.customerName,
                            amount: Number(row.amount || 0),
                            balance: Number(row.balance || 0)
                        })
                    );
                    results.push({
                        customerId: row.customerId,
                        customerName: row.customerName,
                        amount: Number(row.amount || 0),
                        balance: Number(row.balance || 0),
                        status: 'SENT',
                        msgId
                    });
                }
            });
            tx(rows);

            res.json({
                success: true,
                sent: results.length,
                failed: 0,
                skipped: 0,
                results
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/whatsapp/templates', requireAdmin, (req, res) => {
        try {
            const templateId = String(req.body?.templateId || `TPL${Date.now()}`);
            const name = String(req.body?.name || '').trim();
            if (!name) return res.status(400).json({ error: 'name is required' });
            const category = String(req.body?.category || 'UTILITY').toUpperCase();
            const language = String(req.body?.language || 'en');
            const body = String(req.body?.body || '');
            const status = String(req.body?.status || 'PENDING').toUpperCase();
            db.prepare(`
                INSERT INTO whatsapp_templates (template_id, name, category, language, body, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            `).run(templateId, name, category, language, body, status);
            res.json({ templateId, name, category, language, body, status, createdAt: new Date().toISOString() });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/whatsapp/templates/:id', requireAdmin, (req, res) => {
        try {
            const sets = [];
            const values = [];
            if (req.body?.name !== undefined) { sets.push('name = ?'); values.push(String(req.body.name || '').trim()); }
            if (req.body?.category !== undefined) { sets.push('category = ?'); values.push(String(req.body.category || 'UTILITY').toUpperCase()); }
            if (req.body?.language !== undefined) { sets.push('language = ?'); values.push(String(req.body.language || 'en')); }
            if (req.body?.body !== undefined) { sets.push('body = ?'); values.push(String(req.body.body || '')); }
            if (req.body?.status !== undefined) { sets.push('status = ?'); values.push(String(req.body.status || 'PENDING').toUpperCase()); }
            if (!sets.length) return res.status(400).json({ error: 'No fields to update' });

            const id = String(req.params.id);
            const info = db.prepare(`
                UPDATE whatsapp_templates
                SET ${sets.join(', ')}
                WHERE template_id = ? OR name = ?
            `).run(...values, id, id);
            if (!info.changes) return res.status(404).json({ error: 'Template not found' });

            const tpl = db.prepare(`
                SELECT template_id as templateId, name, category, language, body, status, created_at as createdAt
                FROM whatsapp_templates
                WHERE template_id = ? OR name = ?
                ORDER BY id DESC
                LIMIT 1
            `).get(id, id);
            res.json({ success: true, template: tpl });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.delete('/api/whatsapp/templates/:id', requireAdmin, (req, res) => {
        try {
            const id = String(req.params.id);
            const info = db.prepare(`
                DELETE FROM whatsapp_templates
                WHERE template_id = ? OR name = ?
            `).run(id, id);
            if (!info.changes) return res.status(404).json({ error: 'Template not found' });
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/whatsapp/templates/:id/status', requireAdmin, (req, res) => {
        try {
            const id = String(req.params.id);
            const tpl = db.prepare(`
                SELECT template_id as templateId, status
                FROM whatsapp_templates
                WHERE template_id = ? OR name = ?
                ORDER BY id DESC
                LIMIT 1
            `).get(id, id);
            if (!tpl) return res.status(404).json({ error: 'Template not found' });
            res.json({ templateId: tpl.templateId, status: tpl.status || 'APPROVED' });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerWhatsappRoutesV2 };
