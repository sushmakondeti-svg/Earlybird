# Data Loading Optimization Implementation Plan

Generated: 2026-02-20
Last Updated: 2026-02-20
Scope: Implement latest audit findings from `artifacts/DATA_LOADING_DELAY_AUDIT_REPORT.md` in active app paths (`frontend/`, `backend/`).

## 1. Objective

Remove delayed data loading behavior in mastersheet flows without changing frontend visual design/style.

## 2. Status Snapshot (as of 2026-02-20)

- Phase 1: Completed
- Phase 2: Completed
- Phase 3: Completed
- Phase 4: Completed
- Phase 5: Completed
- Phase 6: Completed

## 3. Completed Work (Implemented)

## Phase 1: Enforce Pagination in Main Mastersheet

Delivered:
- Main grid request uses paged API calls from mastersheet state (`_s.page`, `_s.pageSize`).

Evidence:
- `frontend/public/mastersheet.html`

## Phase 2: Remove Startup Double Refresh

Delivered:
- Current mastersheet init path triggers one initial `loadGrid()` + `loadKPIs()` cycle and does not include the old immediate live-sync first tick pattern from legacy code.

Evidence:
- `frontend/public/mastersheet.html`

## Phase 3: Backfill Batch API (Performance Hardening)

Delivered:
- Added scoped bulk backfill method with validation and transactional option.
- Added backend endpoint for bulk backfill.
- Replaced row-by-row client updates with a single bulk submission flow.

Evidence:
- `backend/scoped-db.js`
- `backend/serve-local-v7.js`
- `frontend/public/js/api.js`
- `frontend/public/mastersheet.html`

## Phase 4: KPI Summary Query Optimization

Delivered:
- Reworked `getGridSummary` to execute scoped KPI aggregation in one SQL statement (CTE-based) instead of multiple sequential query calls.
- Preserved response contract fields used by KPI cards.

Evidence:
- `backend/scoped-db.js`

## Phase 5: Auth/Role Bootstrap Latency Reduction

Delivered:
- Added short-lived role/session cache + inflight dedupe in API client to reduce repeated startup auth calls.
- Added auth-cache invalidation hooks on token/user state changes.
- Fixed mastersheet role bootstrap so admin-only backfill is correctly available to admins.

Evidence:
- `frontend/public/js/api.js`
- `frontend/public/js/auth.js`
- `frontend/public/mastersheet.html`

## 4. Phase 6 Closeout (Completed)

Delivered:
- Added runtime benchmark harness for data-loading paths.
- Captured summary and backfill before/after style measurements.
- Published benchmark output artifact and latest pointer.
- Completed syntax and backend gate checks after implementation.

Evidence:
- Benchmark script: `scripts/benchmark-data-loading.js`
- Latest benchmark output: `artifacts/data-loading-benchmark.latest.json`
- Timestamped benchmark output: `artifacts/data-loading-benchmark-1771554403313.json`

Checks run:
- `node --check backend/scoped-db.js`
- `node --check backend/database.js`
- `node --check frontend/public/js/api.js`
- `node --check frontend/public/js/auth.js`
- `node --check scripts/benchmark-data-loading.js`
- `npm.cmd run check:phase4`
- `npm.cmd run test:release:full-gate`

## 5. Timeline Status

- Remaining engineering effort for this plan: 0 days
- Plan completion date: 2026-02-20

## 6. Rollback Strategy

Rollback path:
- Revert new bulk backfill call usage in `frontend/public/mastersheet.html`.
- Disable/remove `/api/mastersheet/backfill` route and `backfillDeliveryLogs` method if required.
- Keep UI/CSS unchanged; no design rollback required.

## 7. Acceptance Criteria

1. Main mastersheet first grid request remains paginated and bounded.
2. No duplicate full grid/KPI fetch burst in startup warm-up window.
3. Backfill runtime materially improves versus row-by-row calls.
4. Summary API latency improves or remains stable after query optimization.
5. Validation gates pass and final report is published.
