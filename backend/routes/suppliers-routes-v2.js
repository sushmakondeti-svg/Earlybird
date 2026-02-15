'use strict';
const { createIdGenerator } = require('../services/id-generator');

function registerSuppliersRoutesV2({
    app,
    db,
    requireAdmin,
    requireRoles,
    appendScopedAreaCondition,
    getScopedAreaIds,
    mapSupplierRow
}) {
    if (!app) {
        throw new Error('registerSuppliersRoutesV2 requires app');
    }
    const idGenerator = createIdGenerator(db);

    app.get('/api/suppliers', requireRoles(['ADMIN', 'SUPPLIER']), (req, res) => {
        try {
            const rows = db.prepare(`
                SELECT
                    supplier_id as supplierId,
                    name,
                    mobile,
                    address,
                    COALESCE(products, '') as products,
                    COALESCE(payment_terms, 'COD') as paymentTerms,
                    status,
                    created_at as createdAt
                FROM suppliers
                ORDER BY name ASC
            `).all();
            res.json(rows.map(mapSupplierRow));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/suppliers', requireRoles(['ADMIN']), (req, res) => {
        try {
            const supplierId = idGenerator.nextSupplierId();
            const { name, mobile, address, products, paymentTerms, status, active } = req.body;
            if (!name) return res.status(400).json({ error: 'name is required' });

            const existing = db.prepare('SELECT id FROM suppliers WHERE supplier_id = ?').get(supplierId);
            if (existing) return res.status(400).json({ error: 'Supplier ID exists' });

            const derivedStatus = status
                ? String(status).toUpperCase()
                : (String(active || 'YES').toUpperCase() === 'NO' ? 'INACTIVE' : 'ACTIVE');

            db.prepare(`
                INSERT INTO suppliers (supplier_id, name, mobile, address, products, payment_terms, status)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(
                supplierId,
                name,
                mobile || null,
                address || null,
                products || '',
                paymentTerms || 'COD',
                derivedStatus
            );

            const inserted = db.prepare(`
                SELECT
                    supplier_id as supplierId,
                    name,
                    mobile,
                    address,
                    COALESCE(products, '') as products,
                    COALESCE(payment_terms, 'COD') as paymentTerms,
                    status,
                    created_at as createdAt
                FROM suppliers
                WHERE supplier_id = ?
            `).get(supplierId);

            res.json(mapSupplierRow(inserted));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/suppliers/supply', requireRoles(['ADMIN', 'SUPPLIER']), (req, res) => {
        try {
            const { supplierId, date, productId, qty, rate, cost, batchNo, quality, notes } = req.body;
            if (!supplierId || !productId) {
                return res.status(400).json({ error: 'supplierId and productId are required' });
            }

            const qtyNum = Number(qty || 0);
            if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
                return res.status(400).json({ error: 'qty must be a positive number' });
            }

            const supplier = db.prepare('SELECT id, supplier_id FROM suppliers WHERE supplier_id = ?').get(String(supplierId));
            if (!supplier) return res.status(404).json({ error: 'Supplier not found' });
            const product = db.prepare('SELECT id, product_id FROM products WHERE product_id = ?').get(String(productId));
            if (!product) return res.status(404).json({ error: 'Product not found' });

            let rateNum = Number(rate);
            let amountNum = 0;
            if (Number.isFinite(rateNum) && rateNum >= 0) {
                amountNum = qtyNum * rateNum;
            } else {
                amountNum = Number(cost || 0);
                rateNum = qtyNum > 0 ? (amountNum / qtyNum) : 0;
            }

            const logId = `SL_${Date.now()}`;
            const dateStr = String(date || new Date().toISOString().slice(0, 10)).slice(0, 10);
            const qualityValue = String(quality || 'GOOD').toUpperCase();
            const notesValue = notes ? String(notes) : '';
            const batchNoValue = batchNo ? String(batchNo) : '';
            const receivedBy = req.user && req.user.email ? req.user.email : null;

            db.prepare(`
                INSERT INTO supply_logs (
                    log_id, supplier_id, date, product_id, qty, cost, rate, amount, batch_no, quality, notes, received_by, timestamp
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            `).run(
                logId,
                supplier.id,
                dateStr,
                product.id,
                qtyNum,
                amountNum,
                rateNum,
                amountNum,
                batchNoValue || null,
                qualityValue,
                notesValue || null,
                receivedBy
            );

            res.json({
                logId,
                date: dateStr,
                supplierId: supplier.supplier_id,
                productId: product.product_id,
                qty: qtyNum,
                rate: Number(rateNum || 0),
                amount: Number(amountNum || 0),
                batchNo: batchNoValue,
                quality: qualityValue,
                notes: notesValue,
                receivedBy
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/suppliers/logs', requireRoles(['ADMIN', 'SUPPLIER']), (req, res) => {
        try {
            const { date, supplierId, productId, fromDate, toDate } = req.query;
            const conditions = [];
            const values = [];

            if (date) {
                conditions.push('date(sl.date) = date(?)');
                values.push(String(date));
            }
            if (fromDate) {
                conditions.push('date(sl.date) >= date(?)');
                values.push(String(fromDate));
            }
            if (toDate) {
                conditions.push('date(sl.date) <= date(?)');
                values.push(String(toDate));
            }
            if (supplierId) {
                conditions.push('s.supplier_id = ?');
                values.push(String(supplierId));
            }
            if (productId) {
                conditions.push('p.product_id = ?');
                values.push(String(productId));
            }

            const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
            const rows = db.prepare(`
                SELECT
                    sl.log_id as logId,
                    sl.date,
                    s.supplier_id as supplierId,
                    s.name as supplierName,
                    p.product_id as productId,
                    p.name as productName,
                    sl.qty,
                    COALESCE(sl.rate, CASE WHEN sl.qty > 0 THEN sl.cost / sl.qty ELSE 0 END) as rate,
                    COALESCE(sl.amount, sl.cost, 0) as amount,
                    sl.batch_no as batchNo,
                    COALESCE(sl.quality, 'GOOD') as quality,
                    COALESCE(sl.notes, '') as notes,
                    COALESCE(sl.received_by, '') as receivedBy,
                    sl.timestamp
                FROM supply_logs sl
                JOIN suppliers s ON sl.supplier_id = s.id
                LEFT JOIN products p ON sl.product_id = p.id
                ${where}
                ORDER BY date(sl.date) DESC, datetime(sl.timestamp) DESC, sl.id DESC
            `).all(...values);

            res.json(rows.map(r => ({
                ...r,
                qty: Number(r.qty || 0),
                rate: Number(r.rate || 0),
                amount: Number(r.amount || 0)
            })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/suppliers/stock', requireRoles(['ADMIN', 'SUPPLIER']), (req, res) => {
        try {
            const date = req.query.date ? String(req.query.date) : '';
            const month = String(req.query.month || new Date().toISOString().slice(0, 7));

            // Legacy compatibility for date-level stock endpoint.
            if (date) {
                const stockIn = db.prepare(`
                    SELECT COALESCE(SUM(qty), 0) as v
                    FROM supply_logs
                    WHERE date = ?
                `).get(date).v || 0;

                const stockOut = db.prepare(`
                    SELECT COALESCE(SUM(qty), 0) as v
                    FROM deliveries
                    WHERE date = ?
                      AND status IN ('DONE', 'PENDING')
                `).get(date).v || 0;

                return res.json({
                    date,
                    stockIn: Number(stockIn || 0),
                    stockOut: Number(stockOut || 0),
                    diff: Number(stockIn || 0) - Number(stockOut || 0)
                });
            }

            // Month-level product summary for supplier dashboard parity.
            const rows = db.prepare(`
                WITH supplied AS (
                    SELECT product_id, COALESCE(SUM(qty), 0) AS supplied
                    FROM supply_logs
                    WHERE substr(date, 1, 7) = ?
                    GROUP BY product_id
                ),
                delivered AS (
                    SELECT product_id, COALESCE(SUM(qty), 0) AS delivered
                    FROM deliveries
                    WHERE substr(date, 1, 7) = ?
                      AND status IN ('DONE', 'PENDING')
                    GROUP BY product_id
                )
                SELECT
                    p.product_id as productId,
                    p.name as productName,
                    COALESCE(p.unit, '') as unit,
                    COALESCE(p.price, 0) as price,
                    COALESCE(s.supplied, 0) as supplied,
                    COALESCE(d.delivered, 0) as delivered
                FROM products p
                LEFT JOIN supplied s ON s.product_id = p.id
                LEFT JOIN delivered d ON d.product_id = p.id
                ORDER BY p.name ASC
            `).all(month, month);

            res.json(rows.map(r => {
                const supplied = Number(r.supplied || 0);
                const delivered = Number(r.delivered || 0);
                return {
                    productId: r.productId,
                    productName: r.productName || r.productId || 'Unknown',
                    unit: r.unit || '',
                    price: Number(r.price || 0),
                    supplied,
                    delivered,
                    balance: supplied - delivered
                };
            }));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/suppliers/payments', requireRoles(['ADMIN', 'SUPPLIER']), (req, res) => {
        try {
            const month = String(req.query.month || new Date().toISOString().slice(0, 7));
            const supplierId = req.query.supplierId ? String(req.query.supplierId) : '';

            const rows = db.prepare(`
                WITH supply AS (
                    SELECT
                        supplier_id,
                        COUNT(*) AS entries,
                        COALESCE(SUM(qty), 0) AS totalQty,
                        COALESCE(SUM(COALESCE(amount, cost, 0)), 0) AS totalAmount
                    FROM supply_logs
                    WHERE substr(date, 1, 7) = ?
                    GROUP BY supplier_id
                ),
                paid AS (
                    SELECT
                        supplier_id,
                        COALESCE(SUM(amount), 0) AS paidAmount
                    FROM supplier_payments
                    WHERE substr(date, 1, 7) = ?
                    GROUP BY supplier_id
                )
                SELECT
                    s.supplier_id AS supplierId,
                    s.name,
                    s.mobile,
                    COALESCE(s.payment_terms, 'COD') AS paymentTerms,
                    COALESCE(sp.entries, 0) AS entries,
                    COALESCE(sp.totalQty, 0) AS totalQty,
                    COALESCE(sp.totalAmount, 0) AS totalAmount,
                    COALESCE(pd.paidAmount, 0) AS paidAmount
                FROM suppliers s
                LEFT JOIN supply sp ON sp.supplier_id = s.id
                LEFT JOIN paid pd ON pd.supplier_id = s.id
                WHERE (sp.entries IS NOT NULL OR pd.paidAmount IS NOT NULL)
                  AND (? = '' OR s.supplier_id = ?)
                ORDER BY totalAmount DESC, s.name ASC
            `).all(month, month, supplierId, supplierId);

            res.json(rows.map(r => ({
                supplierId: r.supplierId,
                name: r.name || '',
                mobile: r.mobile || '',
                paymentTerms: r.paymentTerms || 'COD',
                entries: Number(r.entries || 0),
                totalQty: Number(r.totalQty || 0),
                totalAmount: Number(r.totalAmount || 0),
                paidAmount: Number(r.paidAmount || 0),
                outstanding: Number(r.totalAmount || 0) - Number(r.paidAmount || 0)
            })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/suppliers/payments', requireRoles(['ADMIN', 'SUPPLIER']), (req, res) => {
        try {
            const { supplierId, amount, date, mode, notes } = req.body || {};
            if (!supplierId) return res.status(400).json({ error: 'supplierId is required' });

            const amountNum = Number(amount || 0);
            if (!Number.isFinite(amountNum) || amountNum <= 0) {
                return res.status(400).json({ error: 'amount must be a positive number' });
            }

            const supplier = db.prepare('SELECT id, supplier_id FROM suppliers WHERE supplier_id = ?').get(String(supplierId));
            if (!supplier) return res.status(404).json({ error: 'Supplier not found' });

            const paymentId = req.body.paymentId || `SP${Date.now()}`;
            const dateStr = String(date || new Date().toISOString().slice(0, 10)).slice(0, 10);
            const modeValue = String(mode || 'CASH').toUpperCase();
            const notesValue = notes ? String(notes) : '';
            const createdBy = req.user && req.user.email ? req.user.email : null;

            db.prepare(`
                INSERT INTO supplier_payments (payment_id, supplier_id, amount, date, mode, notes, created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(paymentId, supplier.id, amountNum, dateStr, modeValue, notesValue || null, createdBy);

            res.json({
                paymentId,
                supplierId: supplier.supplier_id,
                amount: amountNum,
                date: dateStr,
                mode: modeValue,
                notes: notesValue,
                createdBy
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/suppliers/:id', requireRoles(['ADMIN', 'SUPPLIER']), (req, res) => {
        try {
            const supplierId = String(req.params.id);
            const current = db.prepare(`
                SELECT
                    supplier_id as supplierId,
                    name,
                    mobile,
                    address,
                    COALESCE(products, '') as products,
                    COALESCE(payment_terms, 'COD') as paymentTerms,
                    status,
                    created_at as createdAt
                FROM suppliers
                WHERE supplier_id = ?
            `).get(supplierId);
            if (!current) return res.status(404).json({ error: 'Not found' });

            const updates = req.body || {};
            const fields = [];
            const values = [];
            const push = (column, value) => {
                fields.push(`${column} = ?`);
                values.push(value);
            };

            if (updates.name !== undefined) push('name', updates.name || '');
            if (updates.mobile !== undefined) push('mobile', updates.mobile || '');
            if (updates.address !== undefined) push('address', updates.address || '');
            if (updates.products !== undefined) push('products', updates.products || '');
            if (updates.paymentTerms !== undefined) push('payment_terms', updates.paymentTerms || 'COD');
            if (updates.status !== undefined) {
                push('status', String(updates.status || 'ACTIVE').toUpperCase());
            } else if (updates.active !== undefined) {
                push('status', String(updates.active).toUpperCase() === 'NO' ? 'INACTIVE' : 'ACTIVE');
            }

            if (fields.length > 0) {
                values.push(supplierId);
                db.prepare(`UPDATE suppliers SET ${fields.join(', ')} WHERE supplier_id = ?`).run(...values);
            }

            const updated = db.prepare(`
                SELECT
                    supplier_id as supplierId,
                    name,
                    mobile,
                    address,
                    COALESCE(products, '') as products,
                    COALESCE(payment_terms, 'COD') as paymentTerms,
                    status,
                    created_at as createdAt
                FROM suppliers
                WHERE supplier_id = ?
            `).get(supplierId);

            res.json({ success: true, supplier: mapSupplierRow(updated) });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerSuppliersRoutesV2 };
