'use strict';

const QRCode = require('qrcode');

function registerQrRoutes({ app, db, requireRoles, resolveScopedCustomer }) {
    if (!app || !db || typeof requireRoles !== 'function' || typeof resolveScopedCustomer !== 'function') {
        throw new Error('registerQrRoutes requires app, db, requireRoles, and resolveScopedCustomer');
    }

    app.get('/api/qr/image', async (req, res) => {
        try {
            const rawData = String(req.query?.data || '').trim();
            const rawUrl = String(req.query?.url || '').trim();
            const size = Math.max(100, Math.min(1200, Number(req.query?.size || 400) || 400));
            let qrPayload = rawData;
            if (!qrPayload && rawUrl) {
                try {
                    const parsedUrl = new URL(rawUrl);
                    qrPayload = String(parsedUrl.searchParams.get('chl') || '').trim();
                } catch (_e) {
                    qrPayload = '';
                }
            }
            if (!qrPayload) {
                return res.status(400).json({ error: 'QR data is required' });
            }

            const png = await QRCode.toBuffer(qrPayload, {
                type: 'png',
                width: size,
                margin: 1,
                errorCorrectionLevel: 'M'
            });
            res.setHeader('Content-Type', 'image/png');
            res.setHeader('Cache-Control', 'public, max-age=300');
            res.send(png);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/qr/config', (req, res) => {
        try {
            const row = db.prepare('SELECT value FROM config WHERE key = ?').get('qr');
            const cfg = row?.value ? JSON.parse(row.value) : {};
            const vpa = String(cfg.upiVpa || cfg.vpa || 'earlybird@upi');
            const merchantName = String(cfg.upiPayeeName || cfg.merchantName || 'EarlyBird Dairy');
            const merchantCode = String(cfg.upiMerchantCode || cfg.merchantCode || '');
            const currency = String(cfg.currency || 'INR');
            res.json({
                upiVpa: vpa,
                upiPayeeName: merchantName,
                upiMerchantCode: merchantCode,
                vpa,
                merchantName,
                merchantCode,
                currency
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/qr/upi-link', requireRoles(['ADMIN', 'MARKETING', 'CUSTOMER']), (req, res) => {
        try {
            const { customerId, amount, note } = req.body || {};
            if (customerId) {
                const scopedCustomer = resolveScopedCustomer(req, String(customerId));
                if (!scopedCustomer) {
                    return res.status(404).json({ error: 'Customer not found' });
                }
            }
            const row = db.prepare('SELECT value FROM config WHERE key = ?').get('qr');
            const cfg = row?.value ? JSON.parse(row.value) : {};
            const vpa = String(cfg.upiVpa || cfg.vpa || 'earlybird@upi');
            const payeeName = String(cfg.upiPayeeName || cfg.merchantName || 'EarlyBird');
            const link = `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent(payeeName)}&tn=${encodeURIComponent(note || customerId)}${amount ? `&am=${Number(amount)}` : ''}`;
            res.json({ upiLink: link, link, customerId, amount: Number(amount || 0) });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/qr/generate', requireRoles(['ADMIN', 'MARKETING', 'CUSTOMER']), (req, res) => {
        try {
            const { customerId, amount, month } = req.body || {};
            if (customerId) {
                const scopedCustomer = resolveScopedCustomer(req, String(customerId));
                if (!scopedCustomer) {
                    return res.status(404).json({ error: 'Customer not found' });
                }
            }
            const row = db.prepare('SELECT value FROM config WHERE key = ?').get('qr');
            const cfg = row?.value ? JSON.parse(row.value) : {};
            const vpa = String(cfg.upiVpa || cfg.vpa || 'earlybird@upi');
            const payeeName = String(cfg.upiPayeeName || cfg.merchantName || 'EarlyBird');
            const monthStr = String(month || new Date().toISOString().slice(0, 7));
            const note = `${customerId}_${monthStr}`;
            const upiLink = `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent(payeeName)}&tn=${encodeURIComponent(note)}${amount ? `&am=${Number(amount)}` : ''}`;
            const qrUrl = `https://chart.googleapis.com/chart?cht=qr&chs=300x300&chl=${encodeURIComponent(upiLink)}&choe=UTF-8`;
            res.json({
                qrImageUrl: qrUrl,
                qrData: qrUrl,
                upiLink,
                customerId,
                amount: Number(amount || 0),
                month: monthStr
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/qr/customer/:id', (req, res) => {
        try {
            const scopedCustomer = resolveScopedCustomer(req, String(req.params.id));
            if (!scopedCustomer) {
                return res.status(404).json({ error: 'Customer not found' });
            }

            const row = db.prepare('SELECT value FROM config WHERE key = ?').get('qr');
            const cfg = row?.value ? JSON.parse(row.value) : {};
            const vpa = String(cfg.upiVpa || cfg.vpa || 'earlybird@upi');
            const payeeName = String(cfg.upiPayeeName || cfg.merchantName || 'EarlyBird');
            const cust = db.prepare(`
                SELECT customer_id as customerId, name
                FROM customers
                WHERE id = ?
                LIMIT 1
            `).get(scopedCustomer.id);
            const note = `${cust?.customerId || req.params.id}_${cust?.name || ''}`.replace(/[^a-zA-Z0-9_]/g, '');
            const upiLink = `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent(payeeName)}&tn=${encodeURIComponent(note)}`;
            const qrUrl = `https://chart.googleapis.com/chart?cht=qr&chs=400x400&chl=${encodeURIComponent(upiLink)}&choe=UTF-8`;
            res.json({
                qrImageUrl: qrUrl,
                qrData: qrUrl,
                upiLink,
                customerId: cust?.customerId || String(req.params.id),
                customerName: cust?.name || ''
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/qr/bulk', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
        try {
            const requestedCustomerIds = Array.isArray(req.body?.customerIds) ? req.body.customerIds.map(String) : [];
            const scopedCustomerIds = [];
            const seen = new Set();
            requestedCustomerIds.forEach((customerId) => {
                const scopedCustomer = resolveScopedCustomer(req, customerId);
                if (!scopedCustomer || !scopedCustomer.customer_id) return;
                if (seen.has(scopedCustomer.customer_id)) return;
                seen.add(scopedCustomer.customer_id);
                scopedCustomerIds.push(scopedCustomer.customer_id);
            });

            const row = db.prepare('SELECT value FROM config WHERE key = ?').get('qr');
            const cfg = row?.value ? JSON.parse(row.value) : {};
            const vpa = String(cfg.upiVpa || cfg.vpa || 'earlybird@upi');
            const payeeName = String(cfg.upiPayeeName || cfg.merchantName || 'EarlyBird');
            const month = new Date().toISOString().slice(0, 7);

            const bills = scopedCustomerIds.length
                ? db.prepare(`
                    SELECT c.customer_id as customerId, c.name as customerName, COALESCE(b.balance, 0) as amount
                    FROM customers c
                    LEFT JOIN bills b ON b.customer_id = c.id AND b.month = ?
                    WHERE c.customer_id IN (${scopedCustomerIds.map(() => '?').join(',')})
                `).all(month, ...scopedCustomerIds)
                : [];

            const codes = bills.map(b => {
                const amount = Number(b.amount || 0);
                const upiLink = `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent(payeeName)}&tn=${b.customerId}_${month}${amount ? `&am=${amount}` : ''}`;
                return {
                    customerId: b.customerId,
                    customerName: b.customerName || b.customerId,
                    amount,
                    qrImageUrl: `https://chart.googleapis.com/chart?cht=qr&chs=300x300&chl=${encodeURIComponent(upiLink)}`,
                    qrData: `https://chart.googleapis.com/chart?cht=qr&chs=300x300&chl=${encodeURIComponent(upiLink)}`,
                    upiLink
                };
            });
            res.json({ month, codes, results: codes, total: codes.length });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerQrRoutes };
