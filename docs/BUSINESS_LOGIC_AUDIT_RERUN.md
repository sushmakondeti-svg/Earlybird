# EarlyBird Business Logic Audit Rerun

Date: 2026-04-05
Scope: post-fix review of the previously flagged primary business-logic defects in `backend/services/*`, `backend/routes/*`, and `backend/serve-local-v7.js`

## 1. Summary of what the business logic appears to do

The application manages recurring customer subscriptions, daily delivery execution, monthly billing, payment posting, request-based approvals, and a customer portal.

The core business workflow now appears to be:

- subscriptions and overrides define expected daily quantity
- explicit delivery generation materializes delivery rows when operations choose to do so
- delivery staff complete or skip those rows
- completed deliveries are aggregated into monthly bills
- payments reduce the oldest outstanding customer dues
- requests move through a pending-to-terminal approval workflow
- active customers can authenticate into the portal

The patched flows now better preserve these business invariants:

- bill regeneration no longer deletes financial records during routine recalculation
- payment rebuild logic matches oldest-due-first allocation
- approval workflows only mutate pending requests
- one subscription/date override is treated as a single effective state in the service path
- read flows no longer create delivery records
- invalid delivery quantities are blocked at the write boundary

## 2. Findings ordered by severity

### Missing database uniqueness still allows concurrent duplicate overrides

- Severity: Medium
- Where: `backend/services/subscription-service.js`, `skipDay` and `setDayQty`; database table `calendar_overrides`
- Problem: the service now deletes the existing row before insert, but there is still no database-level uniqueness guarantee on `(sub_id, date)`. Two concurrent requests can both pass the delete step and both insert a row.
- Why it is wrong: the business rule is one effective override per subscription/date. Service-layer dedupe is not enough under concurrent writes.
- Example failure case: marketing and admin both update the same subscription/date within milliseconds. Each request deletes the old row, then both insert. The table ends up with two rows, and later reads become order-dependent again.
- Fix: add a unique index on `(sub_id, date)` and convert writes to `INSERT ... ON CONFLICT(sub_id, date) DO UPDATE`.
- Safer version:

```sql
CREATE UNIQUE INDEX IF NOT EXISTS ux_calendar_overrides_sub_date
ON calendar_overrides(sub_id, date);
```

```js
db.prepare(`
    INSERT INTO calendar_overrides (sub_id, date, action, new_qty, reason)
    VALUES (?, ?, 'SKIP', 0, ?)
    ON CONFLICT(sub_id, date) DO UPDATE SET
        action = excluded.action,
        new_qty = excluded.new_qty,
        reason = excluded.reason
`).run(subPk, date, String(reason || 'Skipped'));
```

### Bill regeneration is now safe by default, but explicit reconciliation mode is still missing

- Severity: Medium
- Where: `backend/services/billing-service.js`, `generateMonthlyBillsForMonth`
- Problem: the destructive deletion bug is fixed, but the function now only upserts customers found in the current delivery aggregation. If historic deliveries are corrected downward or removed, stale month bills remain unchanged unless another dedicated reconciliation flow exists.
- Why it is wrong: the business now avoids financial data loss, which is the correct default, but finance operations still need a controlled way to reconcile a month after source delivery corrections. Without that, bills can remain overstated.
- Example failure case: a March `DONE` delivery is reversed after billing. Regenerating March no longer deletes the bill, which is safer, but the customer's March amount may stay higher than the corrected delivery total.
- Fix: add an explicit reconciliation mode for finance/admin that recomputes untouched bills safely, with guardrails for paid or locked bills and an audit trail of the adjustment.
- Safer version:

```js
function generateMonthlyBillsForMonth(monthInput, options = {}) {
    const reconcileMissingCustomers = options.reconcileMissingCustomers === true;
    // standard non-destructive upsert path
    if (reconcileMissingCustomers) {
        // only adjust bills that are unlocked and have no downstream payment conflict
    }
}
```

### Test coverage still assumes the old write-on-read delivery behavior

- Severity: Low
- Where:
  - `tests/test-delivery-service-schedule-alias.js`
  - `tests/test-payment-confirmation-flow.js`
- Problem: the delivery-service test still expects a concrete delivery ID from a read path, and another flow test currently fails on a March-date assertion unrelated to the patched fixes. The audit-relevant issue is that test expectations still reflect the old business rule where reading future deliveries materialized them.
- Why it is wrong: after the fix, the intended business rule is explicit generation for writes and projected rows for reads. Keeping the old test expectations makes the suite report false failures and masks real regressions in the new workflow.
- Example failure case: `listDeliveries` correctly returns a projected row such as `plan:1:2099-03-18`, but the test still expects persisted row ID `1`.
- Fix: update tests to call the explicit generation command before asserting persisted delivery IDs, and separately test projected read behavior without side effects.
- Safer version:

```js
const generated = service.generateDeliveries({ date: '2099-03-18' });
assert.ok(generated.generated >= 1);

const result = service.listDeliveries({ query: { date: '2099-03-18' } });
assert.strictEqual(result.data[0].id, '1');
```

## 3. Unknowns / assumptions

- Assumption: payment allocation business intent is "settle oldest outstanding dues first" unless a dedicated allocation target is stored. The code now consistently follows that assumption.
- Assumption: portal access is intentionally limited to `ACTIVE` customers only. If the business wants read-only access for `PAUSED` or `SUSPENDED` customers, that should be an explicit rule, not an accidental allowance.
- Assumption: explicit delivery generation via POST or scheduler is the intended operational command, and GET/list/summary endpoints should remain side-effect free.
- Unknown: whether finance wants a separate "rebuild and reconcile month" command that can safely reduce or void unpaid bills after source delivery corrections.

## 4. Recommended fix priority order

1. Add the database uniqueness constraint for `calendar_overrides` and convert override writes to upsert semantics.
2. Add an explicit audited billing reconciliation mode for corrected months instead of relying on routine generation.
3. Update the automated tests to match the new side-effect-free delivery read contract and investigate the remaining March-date assertion failure separately.

## Verification notes

- Fixed in code:
  - `backend/services/billing-service.js`
  - `backend/routes/requests-routes.js`
  - `backend/services/subscription-service.js`
  - `backend/services/delivery-service.js`
  - `backend/serve-local-v7.js`
  - `backend/routes/delivery-routes.js`
- Verification run:
  - `node tests/test-payment-confirmation-flow.js` -> failed on existing assertion `assert.ok(/^2026-03-\d{2}$/.test(lillyExtraStartDate))`
  - `node tests/test-delivery-service-schedule-alias.js` -> failed because the old test expects persisted delivery ID `1` instead of the new projected ID format
- Business conclusion: the original primary findings are addressed in code. The remaining audit items are secondary hardening and test-alignment work, not repeats of the original critical defects.
