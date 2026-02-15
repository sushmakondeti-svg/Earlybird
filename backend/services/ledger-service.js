'use strict';

function isBankLikeMethod(method) {
    const raw = String(method || '').toUpperCase();
    return ['UPI', 'BANK', 'NEFT', 'IMPS', 'RTGS', 'CARD', 'ONLINE', 'GATEWAY'].some((token) => raw.includes(token));
}

function createLedgerService({ db, outboxService = null }) {
    function ensureBalanced(debit, credit) {
        return Math.abs(Number(debit || 0) - Number(credit || 0)) <= 0.0001;
    }

    function ensurePaymentJournalByPaymentId(paymentId, { tenantId = 'CITY_DEFAULT', actor = 'system', source = 'PAYMENT' } = {}) {
        const numericId = Number(paymentId);
        if (!Number.isInteger(numericId) || numericId <= 0) {
            return { success: false, skipped: true, reason: 'invalid_payment_id' };
        }

        const payment = db.prepare(`
            SELECT
                p.id,
                p.customer_id as customerPk,
                p.amount,
                p.date,
                p.method,
                p.notes,
                p.source,
                p.reference,
                p.approved,
                p.approved_by as approvedBy,
                c.customer_id as customerId
            FROM payments p
            JOIN customers c ON p.customer_id = c.id
            WHERE p.id = ?
            LIMIT 1
        `).get(numericId);

        if (!payment) {
            return { success: false, skipped: true, reason: 'payment_not_found' };
        }
        if (!Number(payment.approved)) {
            return { success: false, skipped: true, reason: 'payment_not_approved' };
        }

        const amount = Number(payment.amount || 0);
        if (!Number.isFinite(amount) || amount <= 0) {
            return { success: false, skipped: true, reason: 'invalid_payment_amount' };
        }

        const reference = `PAYMENT:${payment.id}`;
        const existing = db.prepare(`
            SELECT entry_id as entryId
            FROM journal_entries
            WHERE reference = ?
            LIMIT 1
        `).get(reference);
        if (existing) {
            return { success: true, idempotent: true, entryId: existing.entryId, paymentId: payment.id };
        }

        const debitAccount = isBankLikeMethod(payment.method) ? 'BANK' : 'CASH';
        const totalDebit = amount;
        const totalCredit = amount;
        if (!ensureBalanced(totalDebit, totalCredit)) {
            const err = new Error('Journal entry is not balanced');
            err.code = 'UNBALANCED_JOURNAL';
            throw err;
        }

        const entryId = `JRN${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const txDate = String(payment.date || new Date().toISOString()).slice(0, 10);
        const description = `Payment received from ${payment.customerId || payment.customerPk}`;
        const resolvedSource = String(source || payment.source || 'PAYMENT');
        const resolvedActor = String(payment.approvedBy || actor || 'system');

        const tx = db.transaction(() => {
            const info = db.prepare(`
                INSERT INTO journal_entries (
                    entry_id, tenant_id, reference, tx_date, description, source, metadata_json, created_by, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            `).run(
                entryId,
                String(tenantId || 'CITY_DEFAULT'),
                reference,
                txDate,
                description,
                resolvedSource,
                JSON.stringify({
                    paymentId: payment.id,
                    customerId: payment.customerId,
                    method: payment.method || null,
                    reference: payment.reference || payment.notes || null
                }),
                resolvedActor
            );
            const entryPk = Number(info.lastInsertRowid);

            const insertLine = db.prepare(`
                INSERT INTO journal_lines (
                    entry_pk, account_code, account_name, debit, credit,
                    customer_id, entity_type, entity_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `);
            insertLine.run(
                entryPk,
                debitAccount,
                debitAccount === 'BANK' ? 'Bank Account' : 'Cash Account',
                amount,
                0,
                payment.customerPk,
                'PAYMENT',
                String(payment.id)
            );
            insertLine.run(
                entryPk,
                'AR',
                'Accounts Receivable',
                0,
                amount,
                payment.customerPk,
                'PAYMENT',
                String(payment.id)
            );
        });
        tx();

        if (outboxService) {
            outboxService.enqueue({
                tenantId: String(tenantId || 'CITY_DEFAULT'),
                eventType: 'JOURNAL.POSTED',
                aggregateType: 'PAYMENT',
                aggregateId: String(payment.id),
                payload: {
                    entryId,
                    reference,
                    paymentId: payment.id,
                    customerId: payment.customerId,
                    amount
                }
            });
        }

        return { success: true, idempotent: false, entryId, paymentId: payment.id };
    }

    return {
        ensurePaymentJournalByPaymentId
    };
}

module.exports = {
    createLedgerService
};

