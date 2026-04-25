# EarlyBird Business Logic Audit

Date: 2026-04-05  
Scope: current business flows after the payment-deletion lock fix

## 1. Summary of what the business logic appears to do

The platform runs recurring milk-delivery operations with these core business flows:

- subscriptions and per-day overrides define expected service
- deliveries are generated explicitly, then completed or skipped
- completed deliveries aggregate into monthly customer bills
- payments reduce outstanding balances
- requests and ops-chat actions route business changes through approval
- portal and self-service flows expose payment intents, requests, and autopay mandate management

The payment-deletion lock issue is now fixed in the billing service. The main unresolved risks are in approval concurrency, payment-intent workflow integrity, and billing reconciliation semantics.

## 2. Findings ordered by severity

### Request approval applies business side effects before it atomically claims the request

- Severity: High
- Where: `backend/routes/requests-routes.js`, `app.put('/api/requests/:id/approve'...)`
- Problem: the handler loads a pending request, executes the underlying business action first, and only afterward updates the request row to `APPROVED`. Under concurrent admin approvals, two actors can both read the same request as pending and both run side effects before one loses the final status update race.
- Why it is wrong: approval should be exactly-once at the business level. The current sequence can duplicate onboarding, orders, subscription changes, and other non-idempotent actions even if only one status write succeeds.
- Example failure case: two admins approve the same `ORDER_CREATE` request. Both execute `applyOrderActionRequest`. Only one final `APPROVED` update wins, but two orders are created.
- Fix: atomically claim the request first with `PENDING -> PROCESSING`, then execute the business action, then mark `APPROVED`. On failure, move the row to `FAILED` or back to `PENDING` with an audit note.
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
    return res.status(409).json({ error: 'Request is already being processed or handled' });
}

await applyBusinessAction();
await db.runAsync(`
    UPDATE requests
    SET status = 'APPROVED',
        note = COALESCE(NULLIF(?, ''), note),
        updated_at = CURRENT_TIMESTAMP
    WHERE (request_id = ? OR CAST(id AS TEXT) = ?)
      AND status = 'PROCESSING'
`, [note, requestId, requestId]);
```

### Payment intent status can be rewritten arbitrarily without scope or transition validation

- Severity: High
- Where: `backend/routes/customer-self-service-routes.js`, `app.put('/api/customer/self-service/payment-intents/:intentId/status'...)`
- Problem: `ADMIN`, `MARKETING`, `DELIVERY`, and `DELIVERY_BOY` can update any payment intent by `intentId`. The endpoint does not scope the record to the actor, does not validate allowed next statuses, and does not require a linked payment record for finance-confirming states.
- Why it is wrong: payment intents are finance workflow records. Allowing broad roles to overwrite them with arbitrary statuses breaks auditability and lets operational users create false finance state.
- Example failure case: a delivery user marks another customer’s intent as `RECORDED` with a fabricated `paymentId`. The business UI now shows the intent as settled even though no payment exists in `payments`.
- Fix: enforce actor scope, restrict the allowed status graph, and require a real linked payment or verified webhook result before setting statuses such as `RECORDED`, `SUCCESS`, or `CAPTURED`.
- Safer version:

```js
const allowedStatuses = new Set(['CREATED', 'PENDING', 'FAILED', 'CANCELLED', 'RECORDED']);
const nextStatus = String(req.body?.status || '').toUpperCase();
if (!allowedStatuses.has(nextStatus)) {
    return res.status(400).json({ error: 'Invalid payment intent status' });
}

if (nextStatus === 'RECORDED' && !req.body?.paymentId) {
    return res.status(400).json({ error: 'paymentId is required when recording a payment intent' });
}
```

### Billing reconciliation zeroes bills but marks them as `PAID`

- Severity: Medium
- Where: `backend/services/billing-service.js`, `generateMonthlyBillsForMonth`, `reconcileMissingCustomers` branch
- Problem: when reconciliation finds a missing-customer bill with no payments, it sets `amount = 0` and `balance = 0`, then derives status through `resolveBillStatus`, which returns `PAID`.
- Why it is wrong: a bill reduced to zero through reconciliation is not a collected payment. Reporting and ledger interpretation can mistake a voided or corrected bill for revenue collected from the customer.
- Example failure case: a wrongly generated unpaid bill is later reconciled to zero. Dashboards counting `PAID` bills overstate collections instead of showing that the charge was removed.
- Fix: introduce an explicit neutral status such as `RECONCILED_ZERO` or `VOID`, and set it directly in the reconciliation branch rather than reusing settlement logic.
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

- Assumption: approval should be exactly-once from a business perspective, not merely “first status update wins.”
- Assumption: payment intents are intended to reflect real finance workflow state and should not be free-form operational flags.
- Unknown: whether finance wants the neutral zeroed-bill state named `VOID`, `RECONCILED_ZERO`, or another reporting-specific token.

## 4. Recommended fix priority order

1. Make request approval claim the request before any side effect executes.
2. Lock down payment-intent status updates with scope, allowed transitions, and payment linkage.
3. Replace reconciliation-to-`PAID` with an explicit neutral status for zeroed bills.
