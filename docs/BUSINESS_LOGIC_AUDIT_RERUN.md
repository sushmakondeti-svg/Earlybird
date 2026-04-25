# EarlyBird Business Logic Audit Rerun

Date: 2026-04-05
Scope: post-fix review of the originally flagged primary findings plus the follow-up hardening work completed in this pass

## 1. Summary of what the business logic appears to do

The application handles recurring subscriptions, delivery planning and execution, monthly billing, payment allocation, request-driven approvals, and portal/self-service flows.

Current business workflow after fixes:

- subscriptions and overrides define expected quantity for a date
- read endpoints return actual deliveries when present and projected deliveries when not
- delivery generation is an explicit command, not a side effect of reads
- completed deliveries aggregate into monthly bills
- payments settle oldest outstanding dues first
- request approval, rejection, and payment resolution only mutate pending requests
- portal access is limited to active customers
- override writes now converge on one effective row per subscription/date

## 2. Findings ordered by severity

No open findings were discovered in the originally flagged primary scope after the fixes and verification run.

The previously flagged items are now resolved in code:

- destructive monthly bill deletion was removed from routine generation
- bill rebuild allocation now follows oldest-due-first logic consistently
- request reject/approve/resolve paths are restricted to `PENDING` transitions
- `skipDay` no longer creates duplicate logical overrides
- delivery list/summary reads no longer materialize records
- portal login now rejects non-`ACTIVE` customers
- invalid manual delivery and done quantities are rejected
- `setDayQty` now rejects negative override quantities
- `calendar_overrides(sub_id, date)` is now protected by a unique index and upsert-style writes in the main override paths
- a guarded reconciliation option now exists for month bill cleanup without restoring destructive default behavior

## 3. Unknowns / assumptions

- Assumption: payment allocation business intent is "settle oldest outstanding dues first" unless a future feature adds explicit targeted payment allocation.
- Assumption: portal access should remain `ACTIVE`-only. If the business wants read-only suspended access later, that should be added as an explicit rule.
- Assumption: explicit billing reconciliation is an admin/finance action and should not be the default behavior of monthly generation.

## 4. Recommended fix priority order

No remaining high-priority fixes in the audited primary scope.

Recommended next engineering work:

1. Add targeted regression tests for billing reconciliation edge cases with partially paid stale bills.
2. Add a small API contract note for `/api/billing/generate` documenting `reconcileMissingCustomers`.
3. Add concurrency tests around calendar override writes if the team expects heavy simultaneous admin activity.

## Verification notes

Code paths updated:

- `backend/services/billing-service.js`
- `backend/routes/billing-routes.js`
- `backend/serve-local-v7.js`
- `backend/services/subscription-service.js`
- `backend/database.js`
- `backend/routes/customer-self-service-routes.js`
- `backend/services/internal-action-service.js`
- `backend/services/monthly-grid-import-service.js`
- `backend/scoped-db.js`
- `tests/test-delivery-service-schedule-alias.js`
- `tests/test-payment-confirmation-flow.js`

Verification run:

- `node tests/test-delivery-service-schedule-alias.js` -> passed
- `node tests/test-payment-confirmation-flow.js` -> passed

Business conclusion:

The originally flagged primary findings are fixed, the follow-up balance fixes are complete, and the rerun audit does not leave any open issues in that audited scope.
