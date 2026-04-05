# EarlyBird Business Logic Audit

Date: 2026-04-05
Scope: active runtime and linked business modules in `backend/serve-local-v7.js`, `backend/services/*`, and `backend/routes/*`

## 1. Summary of what the business logic appears to do

The platform manages recurring milk delivery operations across admin, marketing, delivery, supplier, and customer-facing flows.

Primary business flows visible in code:

- marketing/admin onboard customers and create recurring subscriptions
- subscriptions drive daily delivery materialization or projection
- delivery staff complete or skip deliveries and can raise operational requests
- completed deliveries are aggregated into monthly bills
- payments can be recorded directly or via request approval
- customer self-service and portal flows create requests, payment intents, autopay mandates, and ETA reads
- ops-chat can preview or queue business actions that later route through approval logic

The most important business invariants appear to be:

- one customer can have multiple subscriptions
- a subscription/date should have one effective override state
- delivered quantity drives monthly billing
- payments must update bill balances safely and consistently
- approval workflows should not double-apply or silently reverse completed states
- read operations should not mutate operational state unless clearly intentional

## 2. Findings ordered by severity

### Bill regeneration can delete valid month records when there are zero completed deliveries

- Severity: Critical
- Where: `backend/services/billing-service.js`, `generateMonthlyBillsForMonth`, especially lines `165-174`
- Problem: when `rows.length === 0`, the function executes `DELETE FROM bills WHERE month = ?`. That removes every bill for the month, including bills that may already have payments, approvals, snapshots, exports, or deliberate zero-delivery records. The same function also deletes any bill for the month not present in the latest aggregation set.
- Why it is wrong: monthly bill regeneration should be a controlled recomputation of billing facts, not a destructive wipe of financial records. If deliveries are missing because of data lag, status mismatch, or a temporary import issue, the system can erase bill history for the entire month.
- Example failure case: March bills were generated and partially paid. Later, an operator regenerates March after a delivery data issue made all March deliveries non-`DONE`. The function sees zero rows and deletes all March bills. Payments remain, but the bill ledger and dues view become inconsistent.
- Fix: never hard-delete month bills during routine generation. Instead:
  - upsert bill totals for customers found in aggregation
  - mark absent customers as zero-usage candidates only if no payments, no approvals, and an explicit destructive mode is enabled
  - require an explicit `forceReplace` or `rebuildMode` flag for destructive cleanup
- Safer version:

```js
function generateMonthlyBillsForMonth(monthInput, options = {}) {
    const forceReplace = options.forceReplace === true;
    // ...load totals...

    const syncBills = db.transaction((rows) => {
        const touchedCustomerIds = new Set();

        rows.forEach((row) => {
            touchedCustomerIds.add(Number(row.customerPk));
            const existing = db.prepare(`
                SELECT id, paid_amount, balance
                FROM bills
                WHERE customer_id = ? AND month = ?
            `).get(row.customerPk, month);

            // upsert only
            // never delete here
        });

        if (forceReplace) {
            // only soft-close zero-usage untouched bills that have no payment history
            db.prepare(`
                UPDATE bills
                SET total_qty = 0,
                    amount = CASE WHEN COALESCE(paid_amount, 0) > 0 THEN amount ELSE 0 END,
                    balance = CASE WHEN COALESCE(paid_amount, 0) > 0 THEN balance ELSE 0 END,
                    status = CASE
                        WHEN COALESCE(paid_amount, 0) > 0 THEN status
                        ELSE 'UNPAID'
                    END
                WHERE month = ?
                  AND customer_id NOT IN (${Array.from(touchedCustomerIds).map(() => '?').join(',') || 'NULL'})
            `).run(month, ...Array.from(touchedCustomerIds));
        }
    });
}
```

### Late payments are allocated to current/future bills instead of oldest outstanding dues

- Severity: High
- Where: `backend/services/billing-service.js`, `rebuildCustomerBillAllocations`, lines `67-79`
- Problem: allocation skips any bill with `bill.month < paymentMonth`. That means a payment recorded in April will not settle an unpaid March bill during rebuild. The direct allocation path in `recordPaymentAndAllocate` uses a different rule and allocates oldest unpaid bills first, so the system has two conflicting payment-allocation models.
- Why it is wrong: overdue dues should normally be settled before current/future bills unless the business explicitly supports prepaid month-tagged credit. The rebuild path should be logically equivalent to the initial allocation path; otherwise bill balances change depending on whether they were rebuilt.
- Example failure case: customer owes `2026-03` bill Rs 500 and makes a payment on `2026-04-02`. Direct allocation may apply the payment to March. Later a payment deletion or rebuild runs, and March is skipped because `2026-03 < 2026-04`, causing the same customer to appear overdue again.
- Fix: choose one rule and enforce it in both paths. If business intent is “settle oldest open dues first,” remove the month-based skip. If business intent is “explicit month payment,” store an allocation target and honor it consistently in both direct and rebuild flows.
- Safer version:

```js
payments.forEach((payment) => {
    let remaining = Math.max(0, Number(payment.amount || 0));
    if (!(remaining > 0)) return;

    for (const bill of bills) {
        if (remaining <= 0) break;
        const openBalance = Math.max(0, Number(bill.amount || 0) - Number(bill.paidAmount || 0));
        if (!(openBalance > 0)) continue;

        const deduct = Math.min(openBalance, remaining);
        bill.paidAmount += deduct;
        bill.balance = Math.max(0, Number(bill.amount || 0) - Number(bill.paidAmount || 0));
        remaining -= deduct;
    }
});
```

### Approved and rejected request states can be overwritten by unrelated endpoints

- Severity: High
- Where:
  - `backend/routes/requests-routes.js`, `app.put('/api/requests/:id/reject'...)`, lines `834-842`
  - `backend/routes/requests-routes.js`, `app.put('/api/requests/:id/resolve-payment'...)`, lines `896-905`
- Problem: the generic reject route updates requests and change requests without checking that the current status is `PENDING`. The resolve-payment route records a payment only when the request is still pending, but it then updates any `PAYMENT_UPDATE` request to `APPROVED` without requiring `status = 'PENDING'`.
- Why it is wrong: terminal workflow states should be immutable unless there is an explicit reopen/reversal operation. The current logic allows:
  - approved requests to be later rejected
  - rejected payment requests to be later marked approved without actually recording the payment
- Example failure case: admin rejects a `PAYMENT_UPDATE` request due to mismatch. Later a marketing user calls `resolve-payment` on the same request ID. The request status becomes `APPROVED`, but because the fetch step only records payments for pending requests, no payment is actually inserted. Status says approved; money was never posted.
- Fix: all approve/reject/resolve endpoints must include `AND status = 'PENDING'` in the write path. If reversals are needed, add a dedicated reopen/reverse endpoint with audit reason and compensating logic.
- Safer version:

```js
const applyReject = (table) => db.runAsync(`
    UPDATE ${table}
    SET status = 'REJECTED',
        reviewed_by = ?,
        reviewed_at = CURRENT_TIMESTAMP,
        note = ?,
        updated_at = CURRENT_TIMESTAMP
    WHERE (request_id = ? OR CAST(id AS TEXT) = ?)
      AND status = 'PENDING'
`, [req.user.email, reason, requestId, requestId]);

const info = await db.runAsync(`
    UPDATE requests
    SET status = 'APPROVED',
        reviewed_by = ?,
        reviewed_at = CURRENT_TIMESTAMP,
        note = COALESCE(NULLIF(?, ''), note),
        updated_at = CURRENT_TIMESTAMP
    WHERE (request_id = ? OR CAST(id AS TEXT) = ?)
      AND UPPER(COALESCE(type, '')) = 'PAYMENT_UPDATE'
      AND status = 'PENDING'
`, [req.user.email, note, requestId, requestId]);
```

### `skipDay` creates duplicate overrides for the same subscription/date

- Severity: High
- Where: `backend/services/subscription-service.js`, `skipDay`, lines `285-307`
- Problem: `skipDay` inserts a new `calendar_overrides` row without deleting or replacing an existing one for the same `sub_id` and `date`. Other override paths such as `setDayQty`, `pauseRange`, and `bulkUpdate` explicitly delete existing rows first.
- Why it is wrong: the business model implies one effective override per subscription/date. Duplicates create non-deterministic reads because projected delivery logic loads all rows for the date and stores one row per subscription in a `Map`, effectively letting “last row wins” depend on query ordering.
- Example failure case: customer first pauses a day, then support uses skip-day for the same date, then marketing sets a qty override. Multiple rows exist for one date. The delivery projection may show skip today, qty tomorrow, or whatever row happened to be returned last.
- Fix:
  - make `skipDay` use the same delete-then-insert pattern as `setDayQty`
  - add a unique index on `(sub_id, date)` to enforce the invariant at the database level
- Safer version:

```js
function skipDay({ subPk, subId, date, reason }) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) {
        const err = new Error('date is required in YYYY-MM-DD format');
        err.statusCode = 400;
        throw err;
    }

    db.prepare('DELETE FROM calendar_overrides WHERE sub_id = ? AND date = ?').run(subPk, String(date));
    db.prepare(`
        INSERT INTO calendar_overrides (sub_id, date, action, new_qty, reason)
        VALUES (?, ?, 'SKIP', 0, ?)
    `).run(subPk, String(date), String(reason || 'Skipped'));

    return { success: true, override: { subId: String(subId || ''), date, qty: 0, type: 'SKIP' } };
}
```

### Delivery read endpoints mutate live business state by auto-generating deliveries

- Severity: High
- Where:
  - `backend/services/delivery-service.js`, `ensureConcreteDeliveriesForDate`, lines `195-205`
  - `backend/services/delivery-service.js`, `listDeliveries`, lines `380+`
  - `backend/services/delivery-service.js`, `summarizeDeliveries`, lines `419+`
- Problem: GET-style list and summary operations call `ensureConcreteDeliveriesForDate`, which can generate and persist new delivery rows for future dates if none exist yet.
- Why it is wrong: read paths are not expected to create operational records. This causes hidden workflow side effects:
  - listing future deliveries becomes a write operation
  - non-admin users with read access can trigger materialization
  - repeated UI reads can race with scheduler jobs
  - preview/reporting requests can become execution events
- Example failure case: a marketing user opens tomorrow’s delivery page to preview work. The GET request materializes tomorrow’s delivery rows before route planning or before an admin intentionally runs generation. Another job later runs official generation and now clashes with existing rows or silently skips missing recalculation.
- Fix:
  - remove generation side effects from read paths
  - require explicit command endpoint or scheduler job for delivery generation
  - if a projected preview is needed, return projected rows without persisting them
- Safer version:

```js
function listDeliveries({ query = {}, applyScope }) {
    const queryParts = buildActualDeliveryQueryParts(query, applyScope);
    const rows = db.prepare(queryParts.selectSql).all(...queryParts.values).map(mapDeliveryRow);
    if (rows.length || !queryParts.normalizedDate || query.start || query.end) {
        return { paged: false, data: rows };
    }
    return { paged: false, data: listProjectedDeliveries({ query, applyScope }) };
}

function generateDeliveriesCommand({ date, shift, actorRole }) {
    // explicit POST command only
}
```

### Inactive customers can still log into the customer portal

- Severity: Medium
- Where: `backend/serve-local-v7.js`, `app.post('/api/portal/login'...)`, lines `3757-3790`
- Problem: portal login loads customer `status` but never checks it before issuing a valid portal session token.
- Why it is wrong: inactive, stopped, suspended, or archived customers should usually not get a live portal session. At minimum, the status handling should match the business rule used elsewhere for active customers.
- Example failure case: a customer is deactivated after repeated non-payment or service discontinuation. They can still log into the portal using their mobile number and access summary, requests, and payment-intent flows.
- Fix: reject portal login for non-active customer statuses unless the business explicitly allows read-only access for specific states.
- Safer version:

```js
if (String(cust.status || '').toUpperCase() !== 'ACTIVE') {
    return res.status(403).json({ error: 'Portal access is disabled for this customer status' });
}
```

### Delivery mutations allow invalid or negative quantities

- Severity: Medium
- Where:
  - `backend/serve-local-v7.js`, `app.post('/api/deliveries'...)`, lines `2634-2644`
  - `backend/serve-local-v7.js`, `app.put('/api/deliveries/:id/done'...)`, lines `2878-2892`
  - `backend/services/subscription-service.js`, `setDayQty`, line `221`
- Problem: quantity values are coerced to numbers but not constrained to valid business ranges. Negative values can be inserted as manual deliveries, and a delivery can be marked `DONE` with `qty <= 0`.
- Why it is wrong: a completed delivery with negative quantity or zero quantity violates the physical business event. Negative quantities also distort billing, analytics, and stock demand.
- Example failure case: a mobile client bug submits `qty = -2` to mark a delivery done. The row is saved as `DONE` with `qty = -2`, reducing billed quantity and possibly reducing product demand reports.
- Fix:
  - enforce `qty > 0` for `DONE`
  - enforce `qty >= 0` for overrides
  - for manual delivery creation, reject negative quantities and convert `0` into explicit skip/cancel semantics instead of a pending delivery
- Safer version:

```js
const parsedQty = Number(req.body.qty);
if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
    return res.status(400).json({ error: 'qty must be a positive number' });
}

await db.runAsync(`
    UPDATE deliveries
    SET status = 'DONE',
        qty = ?,
        notes = COALESCE(?, notes),
        done_at = CURRENT_TIMESTAMP
    WHERE id = ?
`, [parsedQty, req.body.notes || null, delivery.id]);
```

## 3. Unknowns / assumptions

- I am assuming the intended billing rule is “customer payments settle oldest outstanding dues first unless the system explicitly supports prepaid month-specific credits.” If prepaid credits are intentional, the current code still needs an explicit allocation target so rebuild and direct application behave identically.
- I am assuming monthly bill regeneration is meant to be non-destructive unless an operator explicitly requests a destructive rebuild.
- I am assuming request statuses `APPROVED` and `REJECTED` are terminal and should not be overwritten by generic endpoints.
- I am assuming one subscription/date should have exactly one effective override state.
- I am assuming delivery list and summary endpoints are read paths and should not materialize deliveries as a side effect.
- I am assuming portal access should be restricted to active customers unless a defined read-only inactive state exists.

## 4. Recommended fix priority order

1. Stop destructive bill deletion in `generateMonthlyBillsForMonth`.
2. Unify payment allocation rules between direct payment recording and rebuild.
3. Lock approval/rejection/resolve-payment transitions to `PENDING` only.
4. Make override writes idempotent and add uniqueness for `(sub_id, date)`.
5. Remove delivery generation side effects from GET/read endpoints.
6. Enforce customer status before issuing portal sessions.
7. Validate quantity ranges consistently across delivery and override mutations.
