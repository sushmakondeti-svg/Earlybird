# Data Loading Optimization Implementation Plan

Generated: 2026-02-20
Scope: Implement latest audit findings from `artifacts/DATA\\\_LOADING\\\_DELAY\\\_AUDIT\\\_REPORT.md`

## 1\. Objective

Eliminate delayed data loading in mastersheet flows without changing UI design.

## 2\. Delivery Sequence and Time Estimates

## Phase 1: Enforce Pagination in Main Mastersheet (Highest Impact)

Work items:

* Update `platform/frontend/public/mastersheet.html` to call paged grid API (`\\\_s.page`, `\\\_s.pageSize`) instead of unbounded call.
* Align default page size for legacy/main mastersheet state in `platform/frontend/public/js/pages/mastersheet/state.js`.
* Verify pagination controls still work.

Estimate:

* Build: 3-4 hours
* Test + tuning: 1-2 hours
* Total: 0.5 day

## Phase 2: Remove Startup Double Refresh

Work items:

* Adjust live-sync startup in `platform/frontend/public/mastersheet.html` to avoid immediate duplicate grid/KPI load right after init.
* Introduce configurable startup delay (for example `LIVE\\\_SYNC\\\_START\\\_DELAY\\\_MS`).

Estimate:

* Build: 2-3 hours
* Test: 1 hour
* Total: 0.5 day

## Phase 3: Backfill Batch API (Performance Hardening)

Work items:

* Frontend: replace sequential backfill update loop in `platform/frontend/public/mastersheet.html` with single bulk submit call.
* Backend route: add bulk endpoint in `platform/backend/routes/mastersheet-routes.js`.
* Backend DB/service: add scoped bulk update method in `platform/backend/scoped-db.js` with transactional batching.

Estimate:

* Build: 6-8 hours
* Test + retry/edge handling: 3-4 hours
* Total: 1.5 days

## Phase 4: KPI Summary Query Parallelization

Work items:

* Refactor `getGridSummary` in `platform/backend/scoped-db.js` to run independent aggregates in parallel (`Promise.all`) while preserving response schema.

Estimate:

* Build: 3-4 hours
* Test: 1-2 hours
* Total: 0.5 day

## Phase 5: Auth/Role Bootstrap Latency Reduction

Work items:

* Add short-lived runtime cache for provider config in `platform/frontend/public/js/auth.js`.
* Reduce redundant role-check network calls in `platform/frontend/public/js/route-guard.js`.

Estimate:

* Build: 3-4 hours
* Test: 1 hour
* Total: 0.5 day

## Phase 6: Gates, Timing Validation, Final Report

Work items:

* Add/extend frontend checks for:

  * main mastersheet paged request usage
  * no immediate duplicate startup grid load

* Run gates:

  * `npm run test:frontend:routes`
  * `npm run test:frontend:guards`
  * `npm run test:frontend:mastersheet`
  * `npm run test:frontend:gate`

* Capture before/after timings and publish closeout report.

Estimate:

* Build: 2-3 hours
* Validation and reporting: 2-3 hours
* Total: 0.5 day

## 3\. Overall Timeline

Total engineering effort: 4.0 working days (single engineer)

Planned order:

1. Phase 1 (Day 1 AM)
2. Phase 2 (Day 1 PM)
3. Phase 3 (Day 2-3)
4. Phase 4 (Day 3 PM)
5. Phase 5 (Day 4 AM)
6. Phase 6 (Day 4 PM)

## 4\. Rollback Strategy

Feature flags (recommended):

* `USE\\\_MASTER\\\_GRID\\\_PAGINATION`
* `LIVE\\\_SYNC\\\_START\\\_DELAY\\\_MS`
* `USE\\\_BACKFILL\\\_BATCH\\\_API`

Rollback path:

* Disable affected flag(s) and redeploy config.
* No UI/CSS rollback needed.

## 5\. Acceptance Criteria

1. Main mastersheet first grid request is paginated and payload size is bounded.
2. No duplicate full grid/KPI fetch burst immediately after init.
3. Backfill throughput improves significantly versus sequential baseline.
4. Summary API response time improves or remains stable after refactor.
5. All frontend gate scripts pass.
