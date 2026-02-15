function createBillingService({ db, monthLockService = null, ledgerService = null }) {
    function isValidBillingMonth(month) {
        return /^\d{4}-\d{2}$/.test(String(month || '').trim());
    }

    function getPreviousMonthStr(baseDate = new Date()) {
        const d = new Date(baseDate.getTime());
        d.setDate(1);
        d.setMonth(d.getMonth() - 1);
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        return `${yyyy}-${mm}`;
    }

    function generateMonthlyBillsForMonth(monthInput) {
        const month = String(monthInput || '').trim();
        if (!isValidBillingMonth(month)) {
            const err = new Error('Month required in YYYY-MM format');
            err.code = 'INVALID_MONTH';
            throw err;
        }
        if (monthLockService) {
            monthLockService.assertMonthWritable(month, 'Billing generation blocked for locked month');
        }

        const [yy, mm] = month.split('-').map(Number);
        const monthStart = `${month}-01`;
        const monthEnd = new Date(yy, mm, 0).toISOString().slice(0, 10);

        const totals = db.prepare(`
            SELECT
                s.customer_id as customerPk,
                c.customer_id as customerId,
                COUNT(*) as deliveries,
                COALESCE(SUM(d.qty), 0) as totalQty,
                COALESCE(SUM(d.qty * COALESCE(s.price, p.price, 0)), 0) as amount
            FROM deliveries d
            JOIN subscriptions s ON d.sub_id = s.id
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
            WHERE d.status = 'DONE'
              AND d.date >= ?
              AND d.date <= ?
            GROUP BY s.customer_id, c.customer_id
        `).all(monthStart, monthEnd);

        const syncBills = db.transaction((rows) => {
            const kept = new Set();

            rows.forEach(row => {
                const amount = Number(row.amount || 0);
                const qty = Number(row.totalQty || 0);
                const existing = db.prepare('SELECT id, paid_amount FROM bills WHERE customer_id = ? AND month = ?')
                    .get(row.customerPk, month);

                if (existing) {
                    const paid = Number(existing.paid_amount || 0);
                    const balance = Math.max(amount - paid, 0);
                    const status = balance <= 0 ? 'PAID' : 'UNPAID';
                    db.prepare(`
                        UPDATE bills
                        SET total_qty = ?, amount = ?, balance = ?, status = ?, generated_at = CURRENT_TIMESTAMP
                        WHERE id = ?
                    `).run(qty, amount, balance, status, existing.id);
                    kept.add(existing.id);
                } else {
                    const status = amount <= 0 ? 'PAID' : 'UNPAID';
                    const info = db.prepare(`
                        INSERT INTO bills (customer_id, month, total_qty, amount, paid_amount, balance, status)
                        VALUES (?, ?, ?, ?, 0, ?, ?)
                    `).run(row.customerPk, month, qty, amount, amount, status);
                    kept.add(Number(info.lastInsertRowid));
                }
            });

            if (rows.length === 0) {
                db.prepare('DELETE FROM bills WHERE month = ?').run(month);
            } else {
                const keepList = Array.from(kept);
                const placeholders = keepList.map(() => '?').join(',');
                db.prepare(`
                    DELETE FROM bills
                    WHERE month = ?
                      AND id NOT IN (${placeholders})
                `).run(month, ...keepList);
            }
        });

        syncBills(totals);

        const totalDeliveriesInDb = db.prepare('SELECT COUNT(*) as c FROM deliveries').get().c || 0;
        const foundDeliveriesForMonth = db.prepare(`
            SELECT COUNT(*) as c
            FROM deliveries
            WHERE status = 'DONE' AND date >= ? AND date <= ?
        `).get(monthStart, monthEnd).c || 0;

        return {
            success: true,
            month,
            count: totals.length,
            debug: {
                monthRequested: month,
                totalDeliveriesInDb,
                foundDeliveriesForMonth
            }
        };
    }

    function listBilling({ month, customerId, search, status, applyScope }) {
        const conditions = [];
        const values = [];

        if (month) {
            conditions.push('b.month = ?');
            values.push(month);
        }
        if (customerId) {
            conditions.push('c.customer_id = ?');
            values.push(customerId);
        }
        if (status) {
            const wanted = String(status).toUpperCase();
            if (wanted === 'PAID') {
                conditions.push('b.balance <= 0');
            } else if (wanted === 'PENDING' || wanted === 'UNPAID') {
                conditions.push('b.balance > 0');
            } else {
                conditions.push('upper(b.status) = ?');
                values.push(wanted);
            }
        }
        if (search) {
            const s = `%${String(search).trim()}%`;
            conditions.push('(c.name LIKE ? OR c.customer_id LIKE ? OR CAST(b.id AS TEXT) LIKE ? OR CAST(b.amount AS TEXT) LIKE ?)');
            values.push(s, s, s, s);
        }
        if (typeof applyScope === 'function') {
            applyScope(conditions);
        }

        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const rows = db.prepare(`
            SELECT
                b.id,
                b.month,
                b.total_qty,
                b.amount,
                b.paid_amount,
                b.balance,
                b.status,
                b.generated_at,
                c.customer_id as customerId,
                c.name as customerName
            FROM bills b
            JOIN customers c ON b.customer_id = c.id
            ${where}
            ORDER BY b.month DESC, c.name ASC
        `).all(...values);

        return rows.map(r => ({
            billId: `B${r.id}`,
            customerId: r.customerId,
            customerName: r.customerName,
            month: r.month,
            totalQty: Number(r.total_qty || 0),
            amount: Number(r.amount || 0),
            paidAmount: Number(r.paid_amount || 0),
            balance: Number(r.balance || 0),
            status: Number(r.balance || 0) <= 0 ? 'PAID' : 'PENDING',
            generatedAt: r.generated_at
        }));
    }

    function resolvePaymentMonth({ month, paymentDate }) {
        const explicitMonth = String(month || '').trim();
        if (isValidBillingMonth(explicitMonth)) return explicitMonth;
        const rawDate = String(paymentDate || '').trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) return rawDate.slice(0, 7);
        return new Date().toISOString().slice(0, 7);
    }

    function recordPaymentAndAllocate({
        scopedDb,
        customerId,
        amount,
        mode,
        reference,
        month,
        paymentDate,
        idempotencyKey,
        createdBy,
        tenantId = 'CITY_DEFAULT'
    }) {
        const parsedAmount = parseFloat(amount);
        if (!customerId || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
            const err = new Error('Invalid payment payload');
            err.statusCode = 400;
            throw err;
        }

        const paymentMonth = resolvePaymentMonth({ month, paymentDate });
        if (monthLockService) {
            monthLockService.assertMonthWritable(paymentMonth, 'Payment blocked for locked month');
        }

        const normalizedMode = mode || 'CASH';
        const normalizedReference = reference || '';
        const result = scopedDb.recordPayment(customerId, parsedAmount, normalizedMode, normalizedReference, {
            idempotencyKey: idempotencyKey || null,
            paymentDate: paymentDate || null,
            source: 'BILLING',
            reference: normalizedReference,
            approvedBy: createdBy || null,
            tenantId: tenantId || 'CITY_DEFAULT'
        });

        if (ledgerService && result?.paymentId) {
            ledgerService.ensurePaymentJournalByPaymentId(result.paymentId, {
                tenantId: tenantId || 'CITY_DEFAULT',
                actor: createdBy || 'system',
                source: 'BILLING'
            });
        }

        if (result?.idempotent) {
            return {
                ...result,
                month: paymentMonth
            };
        }

        const cust = db.prepare('SELECT id FROM customers WHERE customer_id = ?').get(customerId);
        if (cust) {
            const unpaidBills = db.prepare(`
                SELECT *
                FROM bills
                WHERE customer_id = ?
                  AND status != 'PAID'
                  AND month >= ?
                ORDER BY month ASC
            `).all(cust.id, paymentMonth);
            let remaining = parsedAmount;
            for (const b of unpaidBills) {
                if (remaining <= 0) break;
                const balance = b.amount - b.paid_amount;
                const deduct = Math.min(balance, remaining);
                const newBalance = balance - deduct;
                const newStatus = newBalance <= 0 ? 'PAID' : b.status;
                db.prepare(
                    'UPDATE bills SET paid_amount = paid_amount + ?, balance = ?, status = ? WHERE id = ?'
                ).run(deduct, newBalance, newStatus, b.id);
                remaining -= deduct;
            }
        }

        return {
            ...result,
            month: paymentMonth
        };
    }

    function listPayments({ customerId, month, search, mode, reference, applyScope }) {
        const conditions = [];
        const values = [];

        if (customerId) {
            conditions.push('c.customer_id = ?');
            values.push(customerId);
        }
        if (month) {
            conditions.push('substr(p.date, 1, 7) = ?');
            values.push(month);
        }
        if (mode) {
            conditions.push('upper(COALESCE(p.method, "")) = ?');
            values.push(String(mode).toUpperCase());
        }
        if (reference) {
            conditions.push('p.notes LIKE ?');
            values.push(`%${String(reference).trim()}%`);
        }
        if (search) {
            const s = `%${String(search).trim()}%`;
            conditions.push('(CAST(p.id AS TEXT) LIKE ? OR c.name LIKE ? OR c.customer_id LIKE ? OR p.method LIKE ? OR p.notes LIKE ?)');
            values.push(s, s, s, s, s);
        }
        if (typeof applyScope === 'function') {
            applyScope(conditions);
        }

        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const rows = db.prepare(`
            SELECT
                p.id,
                p.amount,
                p.date,
                p.method,
                p.notes,
                c.customer_id as customerId,
                c.name as customerName
            FROM payments p
            JOIN customers c ON p.customer_id = c.id
            ${where}
            ORDER BY datetime(p.date) DESC, p.id DESC
        `).all(...values);

        return rows.map(r => ({
            paymentId: `PAY${r.id}`,
            customerId: r.customerId,
            customerName: r.customerName,
            amount: Number(r.amount || 0),
            date: r.date,
            method: r.method || null,
            notes: r.notes || '',
            mode: r.method || null,
            reference: r.notes || ''
        }));
    }

    function getBillingDues({ applyScope }) {
        const conditions = ['b.balance > 0'];
        if (typeof applyScope === 'function') {
            applyScope(conditions);
        }
        const whereClause = `WHERE ${conditions.join(' AND ')}`;
        const totalDue = db.prepare(`
            SELECT COALESCE(SUM(b.balance), 0) as v
            FROM bills b
            JOIN customers c ON b.customer_id = c.id
            ${whereClause}
        `).get().v || 0;
        const rows = db.prepare(`
            SELECT
                c.customer_id as customerId,
                c.name as customerName,
                COALESCE(SUM(b.balance), 0) as totalDue,
                COUNT(*) as months
            FROM bills b
            JOIN customers c ON b.customer_id = c.id
            ${whereClause}
            GROUP BY c.customer_id, c.name
            ORDER BY totalDue DESC
        `).all();

        return {
            totalDue: Number(totalDue || 0),
            customerCount: rows.length,
            customers: rows.map(r => ({
                customerId: r.customerId,
                customerName: r.customerName,
                totalDue: Number(r.totalDue || 0),
                months: Number(r.months || 0)
            }))
        };
    }

    return {
        isValidBillingMonth,
        getPreviousMonthStr,
        generateMonthlyBillsForMonth,
        listBilling,
        recordPaymentAndAllocate,
        listPayments,
        getBillingDues
    };
}

module.exports = {
    createBillingService
};
