const { fuzzyScore, normalizeForMatch } = require('../utils');

function createReconciliationService({ db, monthLockService = null, ledgerService = null, outboxService = null }) {
    function readCustomerCorrectionAliases() {
        const rows = db.prepare(`
            SELECT resolution_json as resolutionJson
            FROM smart_import_resolutions
            WHERE resolution_json IS NOT NULL
            ORDER BY id DESC
            LIMIT 1000
        `).all();
        const aliases = [];
        rows.forEach((row) => {
            try {
                const payload = JSON.parse(row.resolutionJson || '{}');
                const action = String(payload.action || '').toUpperCase();
                const entityType = String(payload.entityType || '').toLowerCase();
                if (action !== 'PROPAGATE_NAME_CORRECTION') return;
                if (entityType !== 'customers') return;
                const oldName = String(payload.oldName || '').trim();
                const newName = String(payload.newName || '').trim();
                if (!oldName || !newName) return;
                aliases.push({ alias: oldName, canonical: newName });
            } catch (_e) {
                // Ignore malformed payloads.
            }
        });
        return aliases;
    }

    function buildDescriptionCandidates(text) {
        const normalized = normalizeForMatch(text);
        if (!normalized) return [];
        const tokens = normalized.split(' ').filter(Boolean);
        const candidates = new Set([normalized]);
        for (let size = 1; size <= Math.min(4, tokens.length); size++) {
            for (let i = 0; i <= tokens.length - size; i++) {
                const phrase = tokens.slice(i, i + size).join(' ');
                if (phrase.length >= 3) candidates.add(phrase);
            }
        }
        return Array.from(candidates);
    }

    function bestDescriptionSimilarity(customerName, descriptionText) {
        const target = normalizeForMatch(customerName);
        if (!target) return 0;
        const haystack = normalizeForMatch(descriptionText);
        if (!haystack) return 0;
        if (haystack.includes(target)) return 0.9;
        const candidates = buildDescriptionCandidates(haystack);
        let best = 0;
        candidates.forEach((candidate) => {
            const score = fuzzyScore(target, candidate);
            if (score > best) best = score;
        });
        return best;
    }

    function detectFormat({ headers }) {
        const formats = {
            SBI: ['Txn Date', 'Description', 'Ref No./Cheque No.', 'Debit', 'Credit', 'Balance'],
            HDFC: ['Date', 'Narration', 'Chq./Ref.No.', 'Value Dt', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
            ICICI: ['S No.', 'Value Date', 'Transaction Date', 'Cheque Number', 'Transaction Remarks', 'Withdrawal Amount (INR )', 'Deposit Amount (INR )', 'Balance (INR )']
        };

        let detected = 'UNKNOWN';
        Object.entries(formats).forEach(([bank, cols]) => {
            if (headers && cols.some(c => headers.includes(c))) detected = bank;
        });
        return {
            format: detected,
            confidence: detected !== 'UNKNOWN' ? 0.9 : 0.1
        };
    }

    function parseStatement({ data, format }) {
        const rows = (data || []).map((r, i) => {
            const amount = Number(r.amount || r['Deposit Amt.'] || r.Credit || r['Deposit Amount (INR )'] || 0);
            return {
                rowIndex: i,
                date: r.date || r['Txn Date'] || r['Value Date'] || '',
                description: r.description || r.Narration || r['Transaction Remarks'] || '',
                amount: Number(amount || 0),
                ref: r.ref || r['Chq./Ref.No.'] || r['Ref No./Cheque No.'] || r['Cheque Number'] || '',
                type: amount > 0 ? 'CREDIT' : 'DEBIT'
            };
        });

        return {
            format: format || 'AUTO',
            totalRows: rows.length,
            credits: rows.filter(r => r.type === 'CREDIT').length,
            debits: rows.filter(r => r.type === 'DEBIT').length,
            rows
        };
    }

    function matchPayments({ transactions }) {
        const customers = db.prepare(`
            SELECT customer_id as customerId, name, mobile
            FROM customers
            WHERE UPPER(COALESCE(status, 'ACTIVE')) != 'INACTIVE'
        `).all();
        const aliases = readCustomerCorrectionAliases();

        const byMobile = new Map();
        const byName = [];
        const byCustomerId = [];
        customers.forEach(c => {
            const mobileDigits = String(c.mobile || '').replace(/\D/g, '');
            if (mobileDigits.length >= 10) byMobile.set(mobileDigits.slice(-10), c);
            if (c.name) byName.push({ key: normalizeForMatch(c.name), value: c, source: 'NAME' });
            if (c.customerId) byCustomerId.push({ key: String(c.customerId).toLowerCase(), value: c });
        });
        aliases.forEach((alias) => {
            const key = normalizeForMatch(alias.alias);
            if (!key) return;
            const customer = customers.find((c) => normalizeForMatch(c.name) === normalizeForMatch(alias.canonical));
            if (!customer) return;
            byName.push({ key, value: customer, source: 'ALIAS' });
        });

        const matched = [];
        const unmatched = [];
        (transactions || []).forEach((t, index) => {
            const descriptionText = `${t.description || ''} ${t.note || ''}`;
            const combined = `${descriptionText} ${t.ref || ''}`.toLowerCase();
            const combinedNormalized = normalizeForMatch(combined);
            let found = null;
            let confidence = 0;
            let matchType = 'UNMATCHED';
            let matchedAlias = null;

            const idMatch = byCustomerId.find(c => c.key && combined.includes(c.key));
            if (idMatch) {
                found = idMatch.value;
                confidence = 0.95;
                matchType = 'CUST_ID';
            }

            if (!found) {
                const matches = [];
                const digitsOnly = combined.replace(/\D/g, '');
                if (digitsOnly.length >= 10) {
                    for (let i = 0; i <= digitsOnly.length - 10; i++) {
                        matches.push(digitsOnly.slice(i, i + 10));
                    }
                }
                const mobileHit = matches.find((m) => byMobile.has(m));
                if (mobileHit) {
                    found = byMobile.get(mobileHit);
                    confidence = 0.9;
                    matchType = 'MOBILE';
                }
            }

            if (!found) {
                let best = null;
                byName.forEach((candidate) => {
                    if (!candidate.key || candidate.key.length < 3) return;
                    let score = 0;
                    if (combinedNormalized.includes(candidate.key)) {
                        score = 0.88;
                    } else {
                        score = bestDescriptionSimilarity(candidate.key, descriptionText);
                    }
                    if (!best || score > best.score) {
                        best = { candidate, score };
                    }
                });
                if (best && best.score >= 0.62) {
                    found = best.candidate.value;
                    confidence = Math.max(0.62, Math.min(0.9, best.score));
                    matchType = best.candidate.source === 'ALIAS' ? 'NAME_ALIAS' : 'NAME_FUZZY';
                    matchedAlias = best.candidate.source === 'ALIAS' ? best.candidate.key : null;
                }
            }

            const tx = {
                transIndex: index,
                date: t.date || '',
                amount: Number(t.amount || 0),
                ref: t.ref || '',
                note: t.note || t.description || ''
            };

            if (found) {
                matched.push({
                    ...tx,
                    customerId: found.customerId,
                    customerName: found.name || '',
                    confidence,
                    matchType,
                    matchedAlias
                });
            } else {
                unmatched.push({ ...tx, confidence: 0, matchType: 'UNMATCHED' });
            }
        });

        const total = (transactions || []).length || 0;
        return {
            matched,
            unmatched,
            matchRate: total > 0 ? Math.round((matched.length / total) * 100) : 0,
            summary: { total, matched: matched.length, unmatched: unmatched.length }
        };
    }

    function buildApplyFingerprint({ importId, customerId, amount, date, ref }) {
        const normalizedAmount = Number(amount || 0).toFixed(4);
        const normalizedDate = String(date || '').slice(0, 10);
        const normalizedRef = String(ref || '').trim().toUpperCase();
        return [String(importId), String(customerId), normalizedAmount, normalizedDate, normalizedRef].join('|');
    }

    function applyReconciledPayments({ payments, importId, month, createdBy, tenantId = 'CITY_DEFAULT' }) {
        const sourcePayments = payments || [];
        const resolvedImportId = importId || `REC_${Date.now()}`;
        const firstRowDateMonth = sourcePayments[0]?.date ? String(sourcePayments[0].date).slice(0, 7) : '';
        const resolvedMonth = month || firstRowDateMonth || new Date().toISOString().slice(0, 7);
        const resolvedCreatedBy = createdBy || 'system';
        const resolvedTenantId = String(tenantId || 'CITY_DEFAULT');
        let applied = 0;
        let skipped = 0;
        let idempotentSkips = 0;
        let amount = 0;

        if (monthLockService) {
            monthLockService.assertMonthWritable(resolvedMonth, 'Reconciliation apply blocked for locked month');
        }

        const tx = db.transaction((rows) => {
            rows.forEach((p, index) => {
                const customerId = String(p.customerId || '');
                const amountNum = Number(p.amount || 0);
                if (!customerId || !Number.isFinite(amountNum) || amountNum <= 0) {
                    skipped++;
                    return;
                }

                const cust = db.prepare(`
                    SELECT id, customer_id
                    FROM customers
                    WHERE customer_id = ?
                `).get(customerId);
                if (!cust) {
                    skipped++;
                    return;
                }

                const fingerprint = buildApplyFingerprint({
                    importId: resolvedImportId,
                    customerId,
                    amount: amountNum,
                    date: p.date || null,
                    ref: p.ref || p.transactionRef || ''
                });
                const existingByFingerprint = db.prepare(`
                    SELECT id
                    FROM reconciliation_matches
                    WHERE apply_fingerprint = ?
                    LIMIT 1
                `).get(fingerprint);
                if (existingByFingerprint) {
                    skipped++;
                    idempotentSkips++;
                    return;
                }

                const paymentIdempotencyKey = `RECON:${fingerprint}`;
                const existingPayment = db.prepare(`
                    SELECT id
                    FROM payments
                    WHERE idempotency_key = ?
                    LIMIT 1
                `).get(paymentIdempotencyKey);
                let paymentPk = existingPayment ? Number(existingPayment.id) : null;

                if (!paymentPk) {
                    const payInfo = db.prepare(`
                        INSERT INTO payments (
                            customer_id, amount, date, method, notes, source, reference, approved, approved_by, approved_at, idempotency_key, tenant_id
                        )
                        VALUES (?, ?, ?, ?, ?, 'RECONCILIATION', ?, 1, ?, CURRENT_TIMESTAMP, ?, ?)
                    `).run(
                        cust.id,
                        amountNum,
                        p.date || new Date().toISOString(),
                        p.mode || 'BANK_TRANSFER',
                        p.note || 'Reconciliation payment',
                        p.ref || p.transactionRef || '',
                        resolvedCreatedBy,
                        paymentIdempotencyKey,
                        resolvedTenantId
                    );
                    paymentPk = Number(payInfo.lastInsertRowid);
                }

                if (ledgerService && paymentPk) {
                    ledgerService.ensurePaymentJournalByPaymentId(paymentPk, {
                        tenantId: resolvedTenantId,
                        actor: resolvedCreatedBy,
                        source: 'RECONCILIATION'
                    });
                }

                db.prepare(`
                    INSERT INTO reconciliation_matches (
                        recon_id, import_id, row_index, txn_date, ref, note, amount, customer_id,
                        match_type, confidence, status, payment_id, apply_fingerprint, created_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'APPLIED', ?, ?, CURRENT_TIMESTAMP)
                `).run(
                    `RM_${Date.now()}_${index}`,
                    resolvedImportId,
                    Number(p.transIndex ?? index),
                    p.date || null,
                    p.ref || p.transactionRef || '',
                    p.note || '',
                    amountNum,
                    cust.id,
                    p.matchType || 'AUTO',
                    Number(p.confidence || 1),
                    paymentPk,
                    fingerprint
                );

                applied++;
                amount += amountNum;
            });

            db.prepare(`
                INSERT INTO reconciliation_runs (import_id, month, status, summary_json, created_by, created_at)
                VALUES (?, ?, 'COMPLETED', ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(import_id) DO UPDATE SET
                    month = excluded.month,
                    status = excluded.status,
                    summary_json = excluded.summary_json,
                    created_by = excluded.created_by
            `).run(
                resolvedImportId,
                resolvedMonth,
                JSON.stringify({ total: rows.length, applied, skipped, idempotentSkips, amount }),
                resolvedCreatedBy
            );

            if (outboxService) {
                outboxService.enqueue({
                    tenantId: resolvedTenantId,
                    eventType: 'RECONCILIATION.APPLIED',
                    aggregateType: 'RECONCILIATION',
                    aggregateId: resolvedImportId,
                    payload: {
                        importId: resolvedImportId,
                        month: resolvedMonth,
                        total: rows.length,
                        applied,
                        skipped,
                        idempotentSkips,
                        amount
                    }
                });
            }
        });

        tx(sourcePayments);
        return {
            success: true,
            importId: resolvedImportId,
            total: sourcePayments.length,
            applied,
            skipped,
            idempotentSkips,
            amount
        };
    }

    function manualMatch({ transactionRef, customerId, amount }) {
        return {
            success: true,
            matched: {
                ref: transactionRef,
                customerId,
                amount
            }
        };
    }

    function getSummary({ month, applyScope }) {
        const resolvedMonth = month || new Date().toISOString().slice(0, 7);
        const conditions = [
            `rm.status = 'APPLIED'`,
            `substr(COALESCE(rm.txn_date, rm.created_at), 1, 7) = ?`
        ];
        const values = [resolvedMonth];
        if (typeof applyScope === 'function') {
            applyScope(conditions);
        }

        const row = db.prepare(`
            SELECT COUNT(*) as total, COALESCE(SUM(rm.amount), 0) as amount
            FROM reconciliation_matches rm
            LEFT JOIN customers c ON rm.customer_id = c.id
            WHERE ${conditions.join(' AND ')}
        `).get(...values);

        return {
            month: resolvedMonth,
            total: Number(row.total || 0),
            amount: Number(row.amount || 0)
        };
    }

    function getRecent({ limit, applyScope }) {
        const safeLimit = Math.max(1, Number(limit || 50));
        const conditions = ['rm.import_id IS NOT NULL'];
        if (typeof applyScope === 'function') {
            applyScope(conditions);
        }

        const rows = db.prepare(`
            SELECT
                rm.import_id as importId,
                COUNT(*) as count,
                COALESCE(SUM(rm.amount), 0) as totalAmount,
                MAX(rm.created_at) as date
            FROM reconciliation_matches rm
            LEFT JOIN customers c ON rm.customer_id = c.id
            WHERE ${conditions.join(' AND ')}
            GROUP BY rm.import_id
            ORDER BY datetime(date) DESC
            LIMIT ?
        `).all(safeLimit);

        return rows.map(r => ({
            importId: r.importId,
            count: Number(r.count || 0),
            totalAmount: Number(r.totalAmount || 0),
            date: r.date
        }));
    }

    function exportUnmatchedCsv({ unmatched }) {
        let csv = 'Date,Description,Amount,Ref\n';
        (unmatched || []).forEach(t => {
            csv += `"${t.date}","${t.description}",${t.amount},"${t.ref}"\n`;
        });
        return csv;
    }

    return {
        detectFormat,
        parseStatement,
        matchPayments,
        applyReconciledPayments,
        manualMatch,
        getSummary,
        getRecent,
        exportUnmatchedCsv
    };
}

module.exports = {
    createReconciliationService
};
