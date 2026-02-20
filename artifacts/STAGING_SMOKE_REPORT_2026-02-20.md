# Staging Smoke Report - 2026-02-20

## Scope
- Branch: `claude/earlybird-audit-fixes`
- Commit: `cd39d92`
- Firebase project: `earlybird-df5af`
- Staging channel URL: `https://earlybird-df5af--staging-kw9o7689.web.app`
- Deploy timestamp: `2026-02-20 08:41:00 +05:30` (channel metadata)
- Report generated: `2026-02-20 08:46:57 +05:30`

## Deployment Status
- Result: `PASS`
- Command: `firebase.cmd hosting:channel:deploy staging --expires 7d --project earlybird-df5af`
- Notes:
  - Channel created and released successfully.
  - Channel expiry: `2026-02-27 08:41:00 +05:30`

## Reachability Check
- Result: `PASS`
- Command: `Invoke-WebRequest https://earlybird-df5af--staging-kw9o7689.web.app`
- HTTP status: `200`

## Smoke Test Gate
- Result: `PASS`
- Command: `npm.cmd run test:phase8:smoke`
- Coverage highlights:
  - Marketing onboarding
  - Delivery generation/completion
  - Billing generation/payment/approval
  - Request approval
  - Trigger run (`MORNING_6AM`)

## Data Loading Benchmark
- Result: `PASS`
- Command: `node scripts/benchmark-data-loading.js`
- Summary endpoint DB avg (legacy): `2.85 ms`
- Summary endpoint DB avg (optimized): `2.79 ms`
- Summary improvement: `+2.11%`
- Backfill DB avg (legacy sequential): `11.94 ms`
- Backfill DB avg (bulk): `12.74 ms`
- Backfill DB improvement: `-6.70%`
- Backfill API avg (legacy sequential cell updates): `116.50 ms`
- Backfill API avg (bulk endpoint): `12.55 ms`
- Backfill API improvement: `+89.23%`
- Benchmark artifact:
  - `artifacts/data-loading-benchmark.latest.json`
  - `artifacts/data-loading-benchmark-1771557211328.json`

## Full Release Gate (Post-Deploy)
- Result: `PASS`
- Completed at: `2026-02-20 08:48:10 +05:30`
- Command: `npm.cmd run test:release:full-gate`
- Included checks:
  - `check:phase4` (syntax checks for server modules)
  - `test:phase5:wiring-contract`
  - `test:phase6:release-gate`
  - `test:phase7:migration`
  - `test:phase8:release-gate`
- Key metrics captured:
  - Phase 5 API/UI contract checks: `139`
  - Phase 6 WhatsApp contract checks: `13`
  - Phase 8 API contracts checked: `244`
  - Phase 8 backend routes parsed: `264`
  - Phase 8 privileged RBAC route checks: `38`

## Conclusion
- Staging deployment is live and reachable.
- Functional smoke gate passed.
- Data loading API path shows major improvement in bulk backfill operations.
- Full release gate passed after staging deploy.
