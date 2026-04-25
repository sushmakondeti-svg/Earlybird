# EarlyBird Business Full-Stack Logic Audit

Date: 2026-04-05  
Scope: current backend business workflows after the payment-delete lock fix and request-approval concurrency fix

## 1. Summary of what the business logic appears to do

The platform manages a recurring milk delivery business with these core flows:

- subscriptions and calendar overrides define expected daily quantity
- deliveries are explicitly generated, then completed or skipped
- completed deliveries aggregate into monthly customer bills
- payments are recorded and allocated across open bills
- delivery, marketing, portal, and ops-chat flows create requests that admins approve or reject
- customer self-service and webhook flows create payment intents and autopay mandates

The major finance-period integrity issues previously identified are now improved. The main unresolved business risks are:

- payment-intent workflow records can still be mutated too freely
- billing reconciliation still encodes “zeroed out” as `PAID`
- portal session enforcement validates the token but trusts the route-supplied customer identity instead of deriving it from the session payload for downstream handlers

## 2. Findings ordered by severity

### Payment intent status can be rewritten arbitrarily without scope, transition, or payment linkage controls

- Severity: High
- Where: `backend/routes/customer-self-service-routes.js`, `app.put('/api/customer/self-service/payment-intents/:intentId/status'...)`
- Problem: `ADMIN`, `MARKETING`, `DELIVERY`, and `DELIVERY_BOY` can update any payment intent by raw `intentId`. The endpoint does not validate ownership/scope, allows arbitrary next statuses, and does not require a real payment record for finance-confirming states.
- Why it is wrong: payment intents are business workflow records tied to money movement. Letting broad operational roles overwrite them without a linked payment breaks auditability and can make the UI show paid or recorded intents when no payment exists.
- Example failure case: a delivery user learns an intent ID from logs or UI and sets it to `RECORDED` with a fabricated `paymentId`. Support now sees the customer as having completed the payment flow even though `payments` has no matching row.
- Fix: restrict status updates to scoped finance-capable actors, enforce an allowed transition graph, and require `paymentId` (validated against the payments table/customer) for finance-confirming statuses such as `RECORDED`, `SUCCESS`, or `CAPTURED`.
- Safer version:

```js
const allowedStatuses = new Set(['CREATED', 'FAILED', 'CANCELLED', 'RECORDED']);
const nextStatus = String(req.body?.status || '').toUpperCase();
if (!allowedStatuses.has(nextStatus)) {
    return res.status(400).json({ error: 'Invalid payment intent status' });
}

const row = db.prepare(`
    SELECT pi.id, pi.customer_id, pi.status, c.customer_id as customerId
    FROM customer_payment_intents pi
    JOIN customers c ON pi.customer_id = c.id
    WHERE pi.intent_id = ?
    LIMIT 1
`).get(intentId);

if (!row) return res.status(404).json({ error: 'Payment intent not found' });
if (!actorCanManageCustomer(req, row.customerId)) {
    return res.status(403).json({ error: 'Access denied' });
}

if (nextStatus === 'RECORDED') {
    const paymentId = Number(req.body?.paymentId || 0);
    const payment = db.prepare(`
        SELECT id
        FROM payments
        WHERE id = ? AND customer_id = ?
        LIMIT 1
    `).get(paymentId, row.customer_id);
    if (!payment) {
        return res.status(400).json({ error: 'Valid paymentId is required for RECORDED status' });
    }
}
```

### Billing reconciliation converts corrected zero-charge bills into `PAID`

- Severity: Medium
- Where: `backend/services/billing-service.js`, `generateMonthlyBillsForMonth`, `reconcileMissingCustomers` branch
- Problem: when reconciliation finds an untouched bill for a customer missing from the current monthly delivery aggregation, it sets `amount = 0` and `balance = 0`, then uses `resolveBillStatus`, which returns `PAID`.
- Why it is wrong: a zeroed or voided bill is not the same as a collected payment. Reporting that counts `PAID` bills will overstate collection performance and hide the fact that the bill was removed due to reconciliation rather than customer payment.
- Example failure case: a wrongly generated unpaid bill is later reconciled away. Finance dashboards and exports now classify it as paid revenue instead of a correction or void.
- Fix: use an explicit neutral terminal status such as `RECONCILED_ZERO` or `VOID`, and update reporting filters to handle that status distinctly from collected bills.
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

### Portal middleware verifies the token but does not bind downstream access to the token’s customer identity

- Severity: Medium
- Where:
  - `backend/services/portal-session-service.js`, `requirePortalSession`
  - portal routes in `backend/serve-local-v7.js`, especially `/api/portal/order`, `/api/portal/request`, and `/api/portal/payment-intents`
- Problem: the middleware validates that the token matches the `customerId` supplied in the route/body/query, but it does not replace downstream business identity with `req.portalAuth.customerId`. Handlers continue trusting user-supplied `customerId` fields in request bodies. This is safe only if every route consistently requires the same customerId in the path/body that was verified, but some routes rely entirely on body-provided customer IDs.
- Why it is wrong: the security model is overly implicit. If any portal route later forgets to supply the same customerId into `requirePortalSession`, or adds secondary customer-linked operations based on body fields, the code will look authenticated while still trusting mutable request payload identity. This is a business-logic risk because customer data and requests are meant to be bound to one portal session identity.
- Example failure case: a future portal endpoint accepts `{ customerId, targetCustomerId }` or reuses body identity inconsistently. The middleware validates one field, but the business write uses another, allowing cross-customer actions despite a valid session.
- Fix: after validation, derive the authoritative customer identity from the session and assign it to `req.portalCustomerId`; downstream portal handlers should ignore body/query customer IDs and use only the validated session identity.
- Safer version:

```js
function requirePortalSession(req, res, next) {
    const requestedCustomerId = String(req.params?.id || req.body?.customerId || req.query?.customerId || '').trim();
    // ...verify token...
    req.portalAuth = portalAuth;
    req.portalCustomerId = String(portalAuth.customerId);
    next();
}

// In portal handlers
const customerId = String(req.portalCustomerId || '');
```

## 3. Unknowns / assumptions

- Assumption: payment intents are intended to represent real finance workflow state, not just ad hoc UI progress markers.
- Assumption: finance wants corrected-to-zero bills distinguished from collected bills in reports.
- Assumption: portal identity should be single-customer and immutable for the duration of a portal session.

## 4. Recommended fix priority order

1. Lock down payment-intent status updates with scope validation, allowed transitions, and payment linkage.
2. Introduce a neutral reconciliation status such as `RECONCILED_ZERO` for zeroed bills.
3. Bind portal handlers to `req.portalAuth.customerId` instead of trusting request payload identity.
