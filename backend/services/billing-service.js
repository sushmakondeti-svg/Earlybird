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

    function resolveBillStatus({ amount = 0, paidAmount = 0, balance = null } = {}) {
        const totalAmount = Math.max(0, Number(amount || 0));
        const totalPaid = Math.max(0, Number(paidAmount || 0));
        const totalBalance = balance === null || balance === undefined
            ? Math.max(totalAmount - totalPaid, 0)
            : Math.max(0, Number(balance || 0));
        if (totalBalance <= 0) return 'PAID';
        if (totalPaid > 0) return 'PARTIAL';
        return 'UNPAID';
    }

    function normalizePaymentId(paymentId) {
        const numericId = Number(String(paymentId || '').replace(/\D/g, ''));
        if (!Number.isInteger(numericId) || numericId <= 0) {
            const err = new Error('Invalid payment id');
            err.statusCode = 400;
            err.code = 'INVALID_PAYMENT_ID';
            throw err;
        }
        return numericId;
    }

    function rebuildCustomerBillAllocations(customerPk) {
        const numericCustomerPk = Number(customerPk || 0);
        if (!Number.isInteger(numericCustomerPk) || numericCustomerPk <= 0) {
            return { customerPk: null, billCount: 0, paymentCount: 0 };
        }

        const bills = db.prepare(`
            SELECT id, month, amount
            FROM bills
            WHERE customer_id = ?
            ORDER BY month ASC, id ASC
        `).all(numericCustomerPk).map((row) => ({
            id: Number(row.id || 0),
            month: String(row.month || ''),
            amount: Math.max(0, Number(row.amount || 0)),
            paidAmount: 0,
            balance: Math.max(0, Number(row.amount || 0))
        }));

        const payments = db.prepare(`
            SELECT id, amount, date
            FROM payments
            WHERE customer_id = ?
            ORDER BY datetime(date) ASC, id ASC
        `).all(numericCustomerPk).map((row) => ({
            id: Number(row.id || 0),
            amount: Math.max(0, Number(row.amount || 0)),
            date: String(row.date || '')
        }));

        payments.forEach((payment) => {
            let remaining = Math.max(0, Number(payment.amount || 0));
            if (!(remaining > 0)) return;
            for (const bill of bills) {
                if (remaining <= 0) break;
                const openBalance = Math.max(0, Number(bill.amount || 0) - Number(bill.paidAmount || 0));
                if (!(openBalance > 0)) continue;
                const deduct = Math.min(openBalance, remaining);
                bill.paidAmount = Math.max(0, Number(bill.paidAmount || 0)) + deduct;
                bill.balance = Math.max(0, Number(bill.amount || 0) - Number(bill.paidAmount || 0));
                remaining -= deduct;
            }
        });

        const updateBill = db.prepare(`
            UPDATE bills
            SET paid_amount = ?,
                balance = ?,
                status = ?
            WHERE id = ?
        `);
        bills.forEach((bill) => {
            const paidAmount = Math.max(0, Number(bill.paidAmount || 0));
            const balance = Math.max(0, Number(bill.balance !== undefined ? bill.balance : (bill.amount - paidAmount) || 0));
            const status = resolveBillStatus({ amount: bill.amount, paidAmount, balance });
            updateBill.run(paidAmount, balance, status, bill.id);
        });

        return {
            customerPk: numericCustomerPk,
            billCount: bills.length,
            paymentCount: payments.length
        };
    }

    function generateMonthlyBillsForMonth(monthInput, options = {}) {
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
                s.customer_id as "customerPk",
                c.customer_id as "customerId",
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

        const reconcileMissingCustomers = options && options.reconcileMissingCustomers === true;

        const syncBills = db.transaction((rows) => {
            const touchedCustomerPks = new Set();
            let reconciledMissing = 0;
            let skippedReconciliation = 0;

            rows.forEach(row => {
                const amount = Number(row.amount || 0);
                const qty = Number(row.totalQty || 0);
                touchedCustomerPks.add(Number(row.customerPk || 0));
                const existing = db.prepare('SELECT id, paid_amount FROM bills WHERE customer_id = ? AND month = ?')
                    .get(row.customerPk, month);

                if (existing) {
                    const paid = Number(existing.paid_amount || 0);
                    const balance = Math.max(amount - paid, 0);
                    const status = resolveBillStatus({ amount, paidAmount: paid, balance });
                    db.prepare(`
                        UPDATE bills
                        SET total_qty = ?, amount = ?, balance = ?, status = ?, generated_at = CURRENT_TIMESTAMP
                        WHERE id = ?
                    `).run(qty, amount, balance, status, existing.id);
                } else {
                    const status = resolveBillStatus({ amount, paidAmount: 0, balance: amount });
                    db.prepare(`
                        INSERT INTO bills (customer_id, month, total_qty, amount, paid_amount, balance, status)
                        VALUES (?, ?, ?, ?, 0, ?, ?)
                    `).run(row.customerPk, month, qty, amount, amount, status);
                }
            });

            if (reconcileMissingCustomers) {
                const existingBills = db.prepare(`
                    SELECT id, customer_id as customerPk, paid_amount
                    FROM bills
                    WHERE month = ?
                `).all(month);
                existingBills.forEach((bill) => {
                    const customerPk = Number(bill.customerPk || 0);
                    if (touchedCustomerPks.has(customerPk)) return;
                    const paidAmount = Math.max(0, Number(bill.paid_amount || 0));
                    if (paidAmount > 0) {
                        skippedReconciliation += 1;
                        return;
                    }
                    const amount = 0;
                    const balance = 0;
                    const status = resolveBillStatus({ amount, paidAmount: 0, balance });
                    db.prepare(`
                        UPDATE bills
                        SET total_qty = 0,
                            amount = 0,
                            balance = 0,
                            status = ?,
                            generated_at = CURRENT_TIMESTAMP
                        WHERE id = ?
                    `).run(status, bill.id);
                    reconciledMissing += 1;
                });
            }

            return { reconciledMissing, skippedReconciliation };
        });

        const reconciliation = syncBills(totals);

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
            reconciliation,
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
                c.customer_id as "customerId",
                c.name as "customerName"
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
            status: resolveBillStatus({ amount: r.amount, paidAmount: r.paid_amount, balance: r.balance }),
            generatedAt: r.generated_at
        }));
    }

    function resolvePaymentMonth({ month, paymentDate }) {
        const explicitMonth = String(month || '').trim();
        if (isValidBillingMonth(explicitMonth)) return explicitMonth;
        const rawDate = String(paymentDate || '').trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) return rawDate.slice(0, 7);
        if (/^\d{4}-\d{2}-\d{2}T/.test(rawDate)) return rawDate.slice(0, 7);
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
        console.log(`[BillingService] Recording payment for ${customerId}: Rs ${amount} (${mode || 'CASH'})`);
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
                ORDER BY month ASC
            `).all(cust.id);
            let remaining = parsedAmount;
            for (const b of unpaidBills) {
                if (remaining <= 0) break;
                const balance = Math.max(Number(b.amount || 0) - Number(b.paid_amount || 0), 0);
                const deduct = Math.min(balance, remaining);
                const newPaidAmount = Math.max(0, Number(b.paid_amount || 0)) + deduct;
                const newBalance = Math.max(balance - deduct, 0);
                const newStatus = resolveBillStatus({ amount: b.amount, paidAmount: newPaidAmount, balance: newBalance });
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

    function deletePaymentById({ scopedDb, paymentId, actor = null, tenantId = 'CITY_DEFAULT' } = {}) {
        const numericId = normalizePaymentId(paymentId);
        const payment = db.prepare(`
            SELECT
                p.id,
                p.customer_id as "customerPk",
                p.amount,
                p.date,
                p.method,
                p.notes,
                p.reference,
                p.approved,
                c.customer_id as "customerId",
                c.name as "customerName"
            FROM payments p
            JOIN customers c ON p.customer_id = c.id
            WHERE p.id = ?
            LIMIT 1
        `).get(numericId);
        if (!payment) {
            const err = new Error('Payment not found');
            err.statusCode = 404;
            err.code = 'PAYMENT_NOT_FOUND';
            throw err;
        }

        if (scopedDb && typeof scopedDb.getScopedCustomerByCustomerId === 'function') {
            const resolvedPaymentCustomerId = payment.customerId || payment.customerid || payment.customer_id || '';
            const resolvedPaymentCustomerPk = payment.customerPk || payment.customerpk || payment.customer_pk || 0;
            const scopedCustomer = scopedDb.getScopedCustomerByCustomerId(resolvedPaymentCustomerId);
            if (!scopedCustomer || Number(scopedCustomer.id || 0) !== Number(resolvedPaymentCustomerPk || 0)) {
                const err = new Error('Customer not found or access denied');
                err.statusCode = 403;
                err.code = 'PAYMENT_SCOPE_DENIED';
                throw err;
            }
        }

        const paymentMonth = resolvePaymentMonth({ paymentDate: payment.date });
        if (monthLockService) {
            const affectedMonths = db.prepare(`
                SELECT DISTINCT month
                FROM bills
                WHERE customer_id = ?
                  AND (
                      COALESCE(amount, 0) > 0
                      OR COALESCE(paid_amount, 0) > 0
                      OR COALESCE(balance, 0) > 0
                  )
                ORDER BY month ASC
            `).all(payment.customerPk).map((row) => String(row.month || '').trim()).filter(Boolean);
            const monthsToCheck = affectedMonths.length ? affectedMonths : [paymentMonth];
            monthsToCheck.forEach((monthValue) => {
                monthLockService.assertMonthWritable(monthValue, 'Payment delete blocked for locked month');
            });
        }

        const tx = db.transaction(() => {
            db.prepare(`
                DELETE FROM journal_lines
                WHERE entry_pk IN (
                    SELECT id FROM journal_entries WHERE reference = ?
                )
            `).run(`PAYMENT:${numericId}`);
            db.prepare('DELETE FROM journal_entries WHERE reference = ?').run(`PAYMENT:${numericId}`);
            const info = db.prepare('DELETE FROM payments WHERE id = ?').run(numericId);
            if (!Number(info.changes || 0)) {
                const err = new Error('Payment not found');
                err.statusCode = 404;
                err.code = 'PAYMENT_NOT_FOUND';
                throw err;
            }
            rebuildCustomerBillAllocations(payment.customerPk);
        });
        tx();

        return {
            success: true,
            paymentId: `PAY${payment.id}`,
            customerId: payment.customerId,
            customerName: payment.customerName || '',
            amount: Number(payment.amount || 0),
            date: payment.date,
            mode: payment.method || null,
            reference: payment.reference || payment.notes || '',
            deletedBy: actor || null,
            tenantId: tenantId || 'CITY_DEFAULT',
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
            const start = `${month}-01`;
            const [year, monthIndex] = String(month).split('-').map(Number);
            if (Number.isFinite(year) && Number.isFinite(monthIndex)) {
                const end = new Date(Date.UTC(year, monthIndex, 1)).toISOString().slice(0, 10);
                conditions.push('p.date >= ?');
                conditions.push('p.date < ?');
                values.push(start, end);
            }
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
                c.customer_id as "customerId",
                c.name as "customerName",
                a.area_id as "areaId",
                c.marketing_by as "marketingBy"
            FROM payments p
            JOIN customers c ON p.customer_id = c.id
            LEFT JOIN areas a ON c.area_id = a.id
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
                c.customer_id as "customerId",
                c.name as "customerName",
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
        deletePaymentById,
        rebuildCustomerBillAllocations,
        listPayments,
        getBillingDues
    };
}

module.exports = {
    createBillingService
};
