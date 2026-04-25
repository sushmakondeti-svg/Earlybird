# EarlyBird Business Logic Audit

Date: 2026-04-05  
Scope: current business flows in `backend/services/*`, `backend/routes/*`, and `backend/serve-local-v7.js`

## 1. Summary of what the business logic appears to do

The system appears to run a recurring-subscription milk delivery business with these main flows:

- customers and subscriptions define the standing product schedule
- overrides adjust or suppress delivery behavior for specific dates
- deliveries are either generated from subscriptions or entered manually, then moved through `PENDING`, `DONE`, or `SKIPPED`
- completed deliveries roll into monthly bills
- payments reduce outstanding bills
- requests and ops-chat actions let staff create business changes that admins approve or reject
- portal and self-service endpoints let customers review service, create requests, create payment intents, and manage autopay mandates

Primary business invariants implied by the code:

- payment deletion must not silently mutate locked historical finance periods
- approval flows must be single-apply and resistant to duplicate side effects
- payment-intent and autopay state should reflect real financial execution, not arbitrary status edits
- reconciliation should not transform “no charges” into “paid” unless that is explicitly intended

## 2. Findings ordered by severity

### Payment deletion can rewrite older locked months without checking them

- Severity: High
- Where: `backend/services/billing-service.js`, `deletePaymentById`, especially the `affectedMonths` query and subsequent `rebuildCustomerBillAllocations`
- Problem: the delete path checks month locks only for bill months `>= paymentMonth`, where `paymentMonth` is derived from the payment date. After the recent oldest-due-first allocation change, a payment made in April can settle a March bill. Deleting that payment will rebuild March balances, but March is not lock-checked because it is older than April.
- Why it is wrong: finance month locks are supposed to freeze historical periods. The current logic can still reopen older balances indirectly by deleting a later payment that had been allocated backward to overdue months.
- Example failure case: a customer pays on `2026-04-02`, and the payment settles an unpaid `2026-03` bill. March is closed. An admin deletes the April payment. The code checks April and later months only, then rebuilds allocations and changes the March bill even though March was locked.
- Fix: when deleting a payment, determine the full set of bill months for that customer that can be affected by reallocation, including months earlier than the payment month. The safe rule is to check every bill month for that customer with nonzero amount or payment history before rebuilding.
- Safer version:

```js
const affectedMonths = db.prepare(`
    SELECT DISTINCT month
    FROM bills
    WHERE customer_id = ?
      AND (amount > 0 OR paid_amount > 0 OR balance > 0)
    ORDER BY month ASC
`).all(payment.customerPk).map((row) => String(row.month || '').trim()).filter(Boolean);

affectedMonths.forEach((monthValue) => {
    monthLockService.assertMonthWritable(monthValue, 'Payment delete blocked for locked month');
});
```

### Request approval applies business side effects before it wins the state transition

- Severity: High
- Where: `backend/routes/requests-routes.js`, `app.put('/api/requests/:id/approve'...)`
- Problem: the handler loads a pending request, applies the business action first (`recordPaymentAndAllocate`, onboarding, order creation, subscription mutation), and only afterward updates the request row to `APPROVED`. Two concurrent approvers can both read the same request as pending and both execute side effects before one loses the final status update race.
- Why it is wrong: request approval is intended to be a one-time transition. Applying side effects before atomically claiming the request allows duplicate customer creation, duplicate order creation, duplicate subscription changes, or duplicate operational mutations. Payment approval is somewhat protected by idempotency on request ID, but the other action types are not uniformly protected.
- Example failure case: two admins approve the same `ADD_PRODUCT` or `ORDER_CREATE` request within a second. Both fetch the request while it is still `PENDING`. Both apply the business action. Only one update to `APPROVED` succeeds, but the side effect has already happened twice.
- Fix: first claim the request atomically with a compare-and-swap update to a transient state such as `PROCESSING`, then apply the side effect, then move it to `APPROVED`. If the side effect fails, move it back to `PENDING` or to `FAILED` with an audit note. If changing schema is undesirable, wrap the claim and the effect in one transaction and fail closed when the claim update changes zero rows.
- Safer version:

```js
const claim = await db.runAsync(`
    UPDATE requests
    SET status = 'PROCESSING',
        reviewed_by = ?,
        reviewed_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP
    WHERE (request_id = ? OR CAST(id AS TEXT) = ?)
      AND UPPER(COALESCE(status, '')) = 'PENDING'
`, [req.user.email, requestId, requestId]);

if (!claim.changes) {
    return res.status(409).json({ error: 'Request is already being processed or has been handled' });
}

try {
    await applyBusinessAction();
    await db.runAsync(`
        UPDATE requests
        SET status = 'APPROVED',
            note = COALESCE(NULLIF(?, ''), note),
            updated_at = CURRENT_TIMESTAMP
        WHERE (request_id = ? OR CAST(id AS TEXT) = ?)
          AND status = 'PROCESSING'
    `, [note, requestId, requestId]);
} catch (e) {
    await db.runAsync(`
        UPDATE requests
        SET status = 'FAILED',
            note = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE (request_id = ? OR CAST(id AS TEXT) = ?)
          AND status = 'PROCESSING'
    `, [String(e.message || 'Approval failed'), requestId, requestId]);
    throw e;
}
```

### Payment intent status can be rewritten arbitrarily without scope or transition checks

- Severity: High
- Where: `backend/routes/customer-self-service-routes.js`, `app.put('/api/customer/self-service/payment-intents/:intentId/status'...)`
- Problem: the endpoint lets `ADMIN`, `MARKETING`, `DELIVERY`, and `DELIVERY_BOY` update any payment intent by `intentId`. It does not scope the record to the actor, does not validate the next status, and does not require evidence that a real payment was posted. It simply overwrites `status` and appends ad hoc metadata.
- Why it is wrong: payment intents are financial workflow records. Allowing broad roles to mark any intent as `RECORDED`, `SUCCESS`, `FAILED`, or any arbitrary status without matching payment journal logic breaks auditability and lets operational users falsify finance state.
- Example failure case: a delivery user learns an intent ID and marks it `RECORDED` with a fabricated payment ID. The customer service team now sees the intent as resolved even though no payment exists in `payments`.
- Fix: enforce actor scope, restrict status transitions to a small allowed graph, and only allow finance-confirming statuses when linked to a real payment record or verified webhook result.
- Safer version:

```js
const allowedStatuses = new Set(['CREATED', 'PENDING', 'FAILED', 'CANCELLED']);
const financeStatuses = new Set(['RECORDED', 'SUCCESS', 'CAPTURED']);
const nextStatus = String(req.body?.status || '').toUpperCase();

if (!allowedStatuses.has(nextStatus) && !financeStatuses.has(nextStatus)) {
    return res.status(400).json({ error: 'Invalid payment intent status' });
}

const row = db.prepare(`
    SELECT pi.id, pi.intent_id as intentId, pi.customer_id, pi.status, pi.metadata_json as metadataJson, c.customer_id as customerId
    FROM customer_payment_intents pi
    JOIN customers c ON pi.customer_id = c.id
    WHERE pi.intent_id = ?
    LIMIT 1
`).get(intentId);

const scopedCustomer = resolveCustomer(req);
if (roleOf(req) !== 'ADMIN' && roleOf(req) !== 'MARKETING') {
    if (!scopedCustomer || Number(scopedCustomer.id) !== Number(row.customer_id)) {
        return res.status(403).json({ error: 'Access denied' });
    }
}

if (financeStatuses.has(nextStatus) && !req.body?.paymentId) {
    return res.status(400).json({ error: 'paymentId is required for finance-confirming statuses' });
}
```

### Reconciliation converts zero-charge bills into `PAID` rather than a neutral terminal state

- Severity: Medium
- Where: `backend/services/billing-service.js`, `generateMonthlyBillsForMonth`, `reconcileMissingCustomers` branch
- Problem: when reconciliation finds a month bill for a customer missing from the latest aggregation and with no payments, it sets `amount = 0`, `balance = 0`, then calls `resolveBillStatus`. That returns `PAID`.
- Why it is wrong: “nothing to bill after reconciliation” is not the same business event as “customer paid the bill.” Marking it `PAID` makes downstream reporting overstate collections and hides that the bill was zeroed or voided by reconciliation rather than settled by cash.
- Example failure case: a customer had an unpaid generated bill due to a temporary delivery error. After reconciliation, the amount is reset to zero and status becomes `PAID`. Finance dashboards now count it as collected instead of voided/cancelled/zero-usage.
- Fix: introduce an explicit neutral status such as `VOID`, `RECONCILED_ZERO`, or `UNBILLED`, and set that status directly in the reconciliation branch instead of routing through `resolveBillStatus`.
- Safer version:

```js
db.prepare(`
    UPDATE bills
    SET total_qty = 0,
        amount = 0,
        balance = 0,
        status = 'RECONCILED_ZERO',
        generated_at = CURRENT_TIMESTAMP
    WHERE id = ?
`).run(bill.id);
```

## 3. Unknowns / assumptions

- Assumption: deleting a payment should respect all locked months whose balances can change after reallocation, not just months on or after the payment date.
- Assumption: request approval should be exactly-once from a business perspective even if multiple admins click approve concurrently.
- Assumption: payment-intent status is intended to represent a real finance workflow and should not be manually mutable to arbitrary values by delivery roles.
- Unknown: whether finance wants a dedicated neutral bill status such as `VOID` or `RECONCILED_ZERO`, or whether there is already reporting logic that expects a different token.

## 4. Recommended fix priority order

1. Fix payment deletion lock coverage in `deletePaymentById` so historical locked months cannot be rewritten through reallocation.
2. Make request approval claim the request before applying side effects, or add a `PROCESSING` state with fail-safe rollback behavior.
3. Lock down payment-intent status updates with scope checks, allowed transitions, and payment linkage requirements.
4. Replace reconciliation-to-`PAID` with an explicit neutral status for zeroed bills.
