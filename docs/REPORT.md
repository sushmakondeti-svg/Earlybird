# Project Overview
EarlyBird is a dairy operations platform being migrated from Google Apps Script (`GAS/`) to a Node.js + SQLite app (`earlybirdrealapp/`) with feature parity and better scalability.

This report is the session handoff source of truth for current implementation status.

# Application Architecture
- Legacy system:
  - `GAS/*.gs` (business logic)
  - `GAS/*.html` (role-specific UIs)
- Real app runtime:
  - API server: `earlybirdrealapp/serve-local-v7.js`
  - Scoped query layer: `earlybirdrealapp/scoped-db.js`
  - DB bootstrap/schema: `earlybirdrealapp/database.js`
  - Delivery generation engine: `earlybirdrealapp/generation.js`
  - Frontend: `earlybirdrealapp/public/*.html`, `earlybirdrealapp/public/js/api.js`
- Persistence model (current):
  - SQLite only (`earlybirdrealapp/data/earlybird.db`)
  - Legacy `readDb()/writeDb()` JSON path removed from `serve-local-v7.js`

# Track A.1 Balance Work (this session)
- Added self-service customer notification APIs in `earlybirdrealapp/backend/routes/customer-self-service-routes.js`:
  - `GET /api/customer/self-service/notifications`
  - `PUT /api/customer/self-service/notifications/:id/read`
  - `PUT /api/customer/self-service/notifications/read-all`
- Added autopay mandate lifecycle APIs:
  - `PUT /api/customer/self-service/autopay/mandates/:id/activate`
  - `PUT /api/customer/self-service/autopay/mandates/:id/revoke`
- Enhanced autopay webhook handling:
  - mandate revoked-state rejection
  - mandate last-charge status persistence
  - pending->active transition on successful capture
  - customer notification emission on successful charge
- Added frontend client support in `earlybirdrealapp/frontend/public/js/api.js` for the new notification and mandate lifecycle endpoints.
- Expanded self-service test coverage in `earlybirdrealapp/test-a1-1-self-service.js` for webhook duplicate handling, mandate lifecycle transitions, and notification read flows.

# A6-A8 Stream Progress (this session)
- Implemented Phase 6 Smart Import/Reconciliation hardening in:
  - `earlybirdrealapp/backend/utils.js`
  - `earlybirdrealapp/backend/routes/smart-import-routes.js`
  - `earlybirdrealapp/backend/services/reconciliation-service.js`
- Hardening upgrades delivered:
  - richer fuzzy scoring utilities and ranked match helpers
  - `detect-new` resilience for entity types without direct `name` column access
  - duplicate detection output now includes ranked suggestions + numeric similarity/score
  - correction propagation now updates pending payload JSON and writes resolution audit rows
  - reconciliation matching now supports correction-alias matching + stronger fuzzy name matching + robust phone extraction
- Added dedicated Phase 6 hardening regression script:
  - `earlybirdrealapp/test-phase6-import-reconciliation-hardening.js`
- Updated npm scripts:
  - added `test:phase6:import-recon-hardening`
  - extended `test:phase6:release-gate` to include import/reconciliation hardening
- Validation executed:
  - `node --check` passed for all changed backend files + new test
  - `node test-phase6-whatsapp-contract.js` passed
  - `node test-phase6-whatsapp-runtime.js` passed
  - `node test-phase6-import-reconciliation-hardening.js` passed
  - `node test-a4-import-safety.js` regression passed after Phase 6 changes
- Implemented Phase 7 caching/performance baseline in:
  - `earlybirdrealapp/backend/services/response-cache-service.js`
  - `earlybirdrealapp/backend/serve-local-v7.js`
  - `earlybirdrealapp/test-phase7-caching-performance.js`
  - `earlybirdrealapp/package.json` (new phase7 cache scripts)
- Phase 7 behavior delivered:
  - route-scoped response cache for selected heavy GET APIs (mastersheet, analytics, billing, deliveries summary, reconciliation summary/recent)
  - automatic cache invalidation after successful API mutations
  - explicit `noCache=1` bypass support
  - admin observability/control endpoints:
    - `GET /api/admin/cache/stats`
    - `POST /api/admin/cache/clear`
- Additional validation executed:
  - `node test-phase7-caching-performance.js` passed
  - `node test-phase7-migration.js` passed
  - `node test-phase8-smoke.js` regression passed after cache middleware integration

# Completed Work (Verified)
## Phase 0 + Phase 1 (completed earlier, retained)
- Duplicate route cleanup, wiring fixes, payment field compatibility, calendar/pending-bills parity fixes.
- Key frontend/backend fixes remain in place in:
  - `earlybirdrealapp/serve-local-v7.js`
  - `earlybirdrealapp/public/customer.html`
  - `earlybirdrealapp/public/delivery.html`
  - `earlybirdrealapp/public/alerts.html`
  - `earlybirdrealapp/public/js/api.js`
  - `earlybirdrealapp/scoped-db.js`

## Phase 2 (now completed end-to-end)
### 2.3 + 2.4 + 2.5 (already completed in prior session segment)
- Requests/analytics deep, import-export/backup, smart-import/reconciliation SQL migration completed.

### 2.6 residual migration (completed in this session)
All previously JSON-backed residual routes in `earlybirdrealapp/serve-local-v7.js` are now SQL-backed:
- Customers/subscriptions residuals:
  - `GET /api/customers/:id`
  - `PUT /api/customers/:id`
  - `DELETE /api/customers/:id`
  - `PUT /api/customers/:id/location`
  - `PUT /api/subscriptions/:id`
  - `GET /api/subscriptions/templates`
  - `POST /api/subscriptions/templates/apply`
- Route/mastersheet residuals:
  - `POST /api/deliveries/optimize`
  - `GET /api/mastersheet/export`
  - `GET /api/mastersheet/export-excel`
- Customer extras + portal:
  - `POST /api/customers/:id/photo`
  - `GET /api/customers/:id/location`
  - `GET /api/customers/mine`
  - `DELETE /api/customers/clear-all`
  - `POST /api/portal/login`
  - `GET /api/portal/history/:id`
  - `POST /api/portal/order`
  - `POST /api/portal/request`
- Subscription calendar residuals:
  - `PUT /api/subscriptions/:id/schedule`
  - `POST /api/subscriptions/:id/skip-day`
  - `POST /api/subscriptions/:id/bulk-update`
- Delivery helper residuals:
  - `GET /api/delivery/notifications`
  - `GET /api/delivery/activity-log`
- Master-data residuals:
  - `DELETE /api/areas/:id`
  - `POST /api/subareas`
  - `GET /api/subareas`
- WhatsApp residuals:
  - `POST /api/whatsapp/send-bill`
  - `POST /api/whatsapp/send-delivery-notification`
  - `POST /api/whatsapp/send-payment-confirmation`
  - `POST /api/whatsapp/send-overdue-reminder`
  - `POST /api/whatsapp/bulk-send-bills`
  - `POST /api/whatsapp/templates`
  - `PUT /api/whatsapp/templates/:id` (new, missing before)
  - `DELETE /api/whatsapp/templates/:id`
  - `GET /api/whatsapp/templates/:id/status`
  - `GET /api/whatsapp/stats` (now supports list mode via `?limit=`)
  - Frontend compatibility update: `earlybirdrealapp/public/js/api.js` now sends `minAmount` in `bulkSendBills(month, minAmount)`.
- Subscription template residuals:
  - `POST /api/subscription-templates`
  - `PUT /api/subscription-templates/:id`
  - `DELETE /api/subscription-templates/:id`
- QR/UPI residuals:
  - `GET /api/qr/config`
  - `POST /api/qr/upi-link`
  - `POST /api/qr/generate`
  - `GET /api/qr/customer/:id`
  - `POST /api/qr/bulk`
- Admin/error residuals:
  - `GET /api/admin/daily-monitor`
  - `PUT /api/users/:id/toggle`
  - `GET /api/errors/check`
  - `POST /api/errors/log`
  - `GET /api/errors/report`
  - `DELETE /api/errors/clear-old`

### Phase 2 schema + migration updates in `earlybirdrealapp/database.js`
- Added/initialized SQL tables:
  - `sub_areas`
  - `subscription_templates`
  - `portal_orders`
  - `audit_log`
- Added indexes for new operational paths:
  - `idx_sub_areas_area`
  - `idx_sub_templates_name`
  - `idx_portal_orders_customer`
  - `idx_whatsapp_messages_sent`
  - `idx_audit_log_time`
  - `idx_audit_log_user`
- Added/ensured columns:
  - `customers.balance`
  - `customers.updated_at`
  - `customers.house_photo_id`
  - `subscriptions.updated_at`
- DB constraints/settings:
  - `PRAGMA foreign_keys = ON`

### Phase 2 hard evidence
- `readDb()/writeDb()` inventory in `earlybirdrealapp/serve-local-v7.js`: zero usages.
- Route duplicate scan in `earlybirdrealapp/serve-local-v7.js`: zero duplicate method+path keys.

## Phase 3 (core completed in this session)
### Auth and RBAC hardening in `earlybirdrealapp/serve-local-v7.js`
- Auth middleware upgraded:
  - Firebase token verification path (`admin.auth().verifyIdToken`) when available.
  - Controlled dev fallback (`ALLOW_INSECURE_DEV_JWT` or non-production).
- Added middleware:
  - `requireAuth`
  - `requireRoles([...])`
- Expanded role-guarding on sensitive endpoints (customer updates, template CRUD, sub-area/area destructive actions, etc.).

### Audit logging
- Added write-operation audit middleware (POST/PUT/DELETE) writing to `audit_log`.
- Activity endpoint now SQL-backed from audit records.

### Data isolation/scoping reinforcement
- Role-aware scoping applied to residual routes where needed (delivery/marketing/customer-specific access paths).

## Phase 4 (automation/cron, completed in this session)
### Scheduler hardening + persistence
- `earlybirdrealapp/scheduler.js` upgraded with:
  - job lifecycle hooks (`onStart`, `onSuccess`, `onFailure`, `onSkipped`)
  - exported cron validator (`isValidCronExpression`)
  - GAS-parity monthly default schedule change to `10:00` (`MONTHLY_1ST = '0 10 1 * *'`)
- `earlybirdrealapp/database.js` schema extended with `scheduler_runs` + indexes:
  - `idx_scheduler_runs_started`
  - `idx_scheduler_runs_job_started`
- `earlybirdrealapp/serve-local-v7.js` now persists trigger config in SQL `config` key:
  - `trigger_scheduler_config_v1`
  - persisted fields: `enabled`, `timezone`, `schedules`

### Trigger APIs expanded
- Existing APIs preserved and upgraded:
  - `POST /api/triggers/setup` now supports persisted config updates (`enabled`, `timezone`, `schedules`, `runStartup`, `persist`)
  - `GET /api/triggers/status` now includes active config payload
- New APIs:
  - `GET /api/triggers/config`
  - `PUT /api/triggers/config`
  - `GET /api/triggers/history` (supports `limit`, `job`, `status`, `source`)
- Frontend API client additions in `earlybirdrealapp/public/js/api.js`:
  - `getTriggerConfig()`
  - `updateTriggerConfig(data)`
  - `getTriggerHistory(params)`

### Automation behavior parity upgrades
- Morning/evening/monthly scheduler jobs now create `SUMMARY` alerts in SQL.
- Evening automation now includes attendance aggregation (`runDailyAttendanceAutomation`) for parity with GAS `dailyAttendanceRun`.
- Startup behavior now respects both:
  - env toggle `ENABLE_TRIGGER_AUTOSTART`
  - persisted scheduler config `enabled`
- Delivery-delay parity upgrade in `earlybirdrealapp/serve-local-v7.js`:
  - replaced coarse `pending > 10` check with duty-start/cutoff logic by shift (`MORNING >= 7`, `EVENING >= 17`)
  - uses active delivery users assigned to today’s deliveries
  - emits structured `DELIVERY_DELAYED` alert payload (`date`, `user`, `shift`, `assignedStops`, `timezone`, `currentHour`)
  - same-day dedupe guard for identical user+shift alerts
- Low-stock parity upgrade in `earlybirdrealapp/serve-local-v7.js`:
  - now compares today demand vs product stock, matching GAS intent
  - supports optional threshold override via `POST /api/alerts/trigger/low-stock` body (`thresholdPct`, `date`)
  - same-day dedupe guard for identical product alerts
- Schema support in `earlybirdrealapp/database.js`:
  - added/ensured `products.stock_qty` column for stock-demand checks

### Trigger UI/Admin controls
- `earlybirdrealapp/public/alerts.html` trigger panel now includes:
  - scheduler config editor (enabled, timezone, per-job cron expressions)
  - manual run selector for any trigger job
  - scheduler run history table with filters (`job`, `status`, `limit`)
  - manual low-stock options (`date`, `thresholdPct`) wired into trigger execution
  - filter-driven history refresh and improved trigger-panel UX flow
- `earlybirdrealapp/public/js/api.js`:
  - `triggerLowStock(options)` now accepts optional body payload

## Phase 5 (implementation started in this session)
### 5.1 Grid row-logic parity (completed)
- Updated `earlybirdrealapp/scoped-db.js` `getGridData(month, params)` to align more closely with GAS row behavior:
  - schedule-aware expected qty logic (`DAILY`, `WEEKDAYS`, `CUSTOM`/`DAY_BY_DAY`)
  - `start_date` gating for pre-subscription days
  - override precedence with explicit skip/pause handling
  - `MISSED` status for past expected-but-missing deliveries
  - row totals now sum computed day quantities (not only `DONE` rows)

### 5.2 MasterSheet KPI/billing parity (completed)
- Updated `earlybirdrealapp/scoped-db.js`:
  - `getGridData()` now enriches each row using month bill data (`monthPaid`, `balance`) and customer `prev_balance`
  - `getGridSummary()` now returns missing KPI fields used by frontend:
    - `monthPaid`
    - `overdueCount`

### 5.3 Override UX parity (in progress)
- Already completed before this interruption:
  - mastersheet inline edit passes `productId` + `subscriptionId` from grid row to backend
  - `/api/mastersheet/cell` resolves correct subscription for updates (no first-active-sub fallback issue)
- In-progress edits from latest interrupted session:
  - `earlybirdrealapp/scoped-db.js`
    - grid day payload now includes override metadata fields (`reason`, `expectedQty`) in `getGridData()`
  - `earlybirdrealapp/public/js/api.js`
    - `editDayQty(id, date, qty, reason)` now sends optional `reason`
  - `earlybirdrealapp/public/mastersheet.html`
    - grid day cells now show richer metadata tooltip (status/expected/override/reason) and override dot marker
    - added day-override modal scaffold with actions: `QTY_CHANGE`, `SKIP`, `PAUSE`, `CLEAR_OVERRIDE`
    - calendar rendering is being upgraded to make day/product entries clickable for override editing
- Remaining to mark `5.3` complete:
  - finish/clean calendar override UX in `public/mastersheet.html` (text/icon cleanup + final UI polish)
  - add/confirm required styles in `public/css/mastersheet.css` for new calendar/override classes
  - run syntax + runtime smoke validation for these latest changes

### 5.4 Future projection + export parity (pending)
- Remaining:
  - finalize future projection semantics to exactly mirror GAS edge-cases
  - align export field set/order with legacy mastersheet outputs where mismatches remain

## Validation run (this session)
- Syntax checks passed:
  - `node --check earlybirdrealapp/serve-local-v7.js`
  - `node --check earlybirdrealapp/database.js`
  - `node --check earlybirdrealapp/scoped-db.js`
  - `node --check earlybirdrealapp/generation.js`
- Additional syntax checks passed for Phase 4 edits:
  - `node --check earlybirdrealapp/scheduler.js`
  - `node --check earlybirdrealapp/public/js/api.js`
  - inline script syntax check passed for `earlybirdrealapp/public/alerts.html`
- Additional syntax checks passed for Phase 5 edits:
  - `node --check earlybirdrealapp/scoped-db.js`
- Phase 4 runtime smoke tests passed against local server (`:5016`) with admin JWT payload:
  - `GET /api/triggers/status`
  - `GET /api/triggers/config`
  - `PUT /api/triggers/config`
  - `POST /api/triggers/run/morning`
  - `POST /api/triggers/run/backup`
  - `GET /api/triggers/history?limit=5`
  - `POST /api/alerts/trigger/delivery-delayed` (new parity response shape)
  - `POST /api/alerts/trigger/low-stock` (threshold/date-aware parity response)
  - `POST /api/triggers/run/MID_MORNING_8AM`
  - `GET /api/triggers/history?limit=5&job=MID_MORNING_8AM`
- Phase 5 runtime smoke tests passed against local server (`:5016`) with admin JWT payload:
  - `GET /api/mastersheet/grid?month=2026-02&page=1&pageSize=5`
  - `GET /api/mastersheet/summary?month=2026-02`
  - Verified grid row payload contains `monthPaid` + `balance`
  - Verified summary payload contains `monthPaid` + `overdueCount`
  - `PUT /api/mastersheet/cell` with `{ customerId, date, qty, productId, subscriptionId }`
  - Verified grid row now includes `productId` + `subscriptionId`
- Sanity scans passed:
  - duplicate method+path route scan in `serve-local-v7.js`: `NO_DUPLICATE_METHOD_PATH_ROUTES`
  - `readDb()/writeDb()` scan in `serve-local-v7.js`: zero usages
- Runtime smoke tests passed against live local server (`:5016`) with admin JWT payload:
  - health, optimize, mastersheet export-excel
  - whatsapp template CRUD + status + stats list
  - subscription template CRUD + subscription template list
  - QR config/link/generate/bulk
  - admin daily monitor
  - errors log/check/report
  - delivery notifications/activity
- DB verification:
  - SQLite table count now `36` (includes new Phase 2/3 operational tables).
- Existing scripts:
  - `test-filter-logic.js` runs and returns expected diagnostic output.
  - `test-deliveries.js` and `test-suppliers.js` are integration scripts targeting separate ports (`5009`, `5012`) and are not valid pass/fail indicators for this `serve-local-v7.js` runtime.

### Validation status for latest interrupted 5.3 edits
- Not yet re-validated after the most recent interrupted edits in:
  - `earlybirdrealapp/public/mastersheet.html`
  - `earlybirdrealapp/public/js/api.js`
  - `earlybirdrealapp/scoped-db.js`
- Required before closing `5.3`:
  - `node --check earlybirdrealapp/public/js/api.js`
  - `node --check earlybirdrealapp/scoped-db.js`
  - inline script syntax check for `earlybirdrealapp/public/mastersheet.html`
  - targeted runtime smoke for calendar override flows (`skip`, `pause`, `qty change`, `clear override`)

# Current Stage Snapshot
- Current verified stage:
  - Phase 0: complete
  - Phase 1: complete
  - Phase 2: complete (including 2.6 residual closure)
  - Phase 3: core complete (auth, RBAC, area/user scoping reinforcement, audit log middleware)
  - Phase 4: complete (scheduler persistence/history + API controls + trigger admin UI + delivery-delay/low-stock parity completed)
  - Phase 5: started (`5.1` complete, `5.2` complete, `5.3` in progress, `5.4` pending)
- Current active frontier:
  - Continue Phase 5 by stabilizing and validating `5.3` first, then move to `5.4`, then Phase 6.

Usage reference note:
- Personal Codex usage cannot be read directly from this runtime.
- Check: `https://chatgpt.com/codex/settings/usage`.

# Pending Implementation Phases
Phase 4 note:
- Status: complete.
- Follow-up refinements may still happen opportunistically, but they are no longer a phase gate.

## Phase 5: MasterSheet Grid Full Parity
- Goal: GAS-equivalent row logic, future projections, override UX parity.
- Files/modules:
  - `earlybirdrealapp/scoped-db.js`
  - `earlybirdrealapp/serve-local-v7.js` (`/api/mastersheet/*`)
  - `earlybirdrealapp/public/mastersheet.html`
  - `earlybirdrealapp/public/css/mastersheet.css`
  - parity reference: `GAS/MasterSheetData.gs`, `GAS/MasterData.gs`
- Sub-phase tracker:
  - `5.1` Grid row-logic parity: `COMPLETED`
  - `5.2` KPI/billing parity for mastersheet: `COMPLETED`
  - `5.3` Override UX parity: `IN_PROGRESS`
  - `5.4` Future projection + export parity: `PENDING`

## Phase 6: Smart Import/Reconciliation Hardening
- Goal: stronger fuzzy matching and correction propagation parity.
- Files/modules:
  - `earlybirdrealapp/utils.js`
  - `earlybirdrealapp/serve-local-v7.js` (`/api/smart-import/*`, `/api/reconciliation/*`)
  - `earlybirdrealapp/public/smart-import.html`
  - `earlybirdrealapp/public/reconciliation.html`
  - parity reference: `GAS/SmartImportService.gs`, `GAS/ReconciliationService.gs`

## Phase 7: Caching and Performance
- Goal: lower latency under high concurrency.
- Files/modules:
  - `earlybirdrealapp/serve-local-v7.js` (cache middleware)
  - `earlybirdrealapp/scoped-db.js` (heavy query optimization)
  - `earlybirdrealapp/database.js` (index/query tuning)
  - `earlybirdrealapp/package.json` (cache/compression)

## Phase 8: Architecture Refactor
- Goal: split monolith and isolate service layers.
- Files/modules:
  - Extract from `earlybirdrealapp/serve-local-v7.js` into route/service modules
  - Reuse/align with `earlybirdrealapp/functions/routes/*.js` patterns where practical

## Phase 9: Testing and Health
- Goal: formal automated regression suite.
- Files/modules:
  - `earlybirdrealapp/test-*.js` modernization
  - add framework config in `earlybirdrealapp/package.json`
  - expand health/system diagnostics in `earlybirdrealapp/serve-local-v7.js`

## Phase 10: Production Hardening
- Goal: production readiness and operational controls.
- Files/modules:
  - `earlybirdrealapp/serve-local-v7.js` (salary endpoint, rate limiting, CORS policy)
  - deployment configs (`Dockerfile`, Firebase/Cloud Run configs)
  - portal parity UI with `GAS/external_portal/index.html`

# Execution Rules for Future Codex Sessions
1. File placement rule (mandatory): create any new project files only under `earlybirdrealapp/`.
2. Treat SQLite as the only backend source of truth for `serve-local-v7.js`; do not reintroduce JSON persistence.
3. Keep strict DONE vs TODO separation in this report.
4. Use role-safe route changes by default (`requireAuth` / `requireRoles` as needed).
5. Preserve audit logging behavior for POST/PUT/DELETE flows.
6. Run validation after substantial changes:
   - `node --check` on edited files
   - targeted runtime smoke tests on modified endpoints
7. Update this `earlybirdrealapp/REPORT.md` at the end of each substantial session.

# How to Resume Work
1. Open `earlybirdrealapp/REPORT.md` first, then verify live code state.
2. Start exactly at Phase `5.3` stabilization:
   - open `earlybirdrealapp/public/mastersheet.html`
   - finish the in-progress calendar override UX wiring and cleanup
   - ensure new override/day-cell UI classes are finalized in `earlybirdrealapp/public/css/mastersheet.css`
3. Re-run mandatory checks for latest `5.3` edits:
   - `node --check earlybirdrealapp/public/js/api.js`
   - `node --check earlybirdrealapp/scoped-db.js`
   - inline script syntax check for `earlybirdrealapp/public/mastersheet.html`
   - runtime smoke for override actions (`skip`, `pause`, `qty change`, `clear`)
4. After successful validation, update this report:
   - set `5.3` to `COMPLETED`
   - move active work to `5.4` (future projection + export parity)
5. Keep all new backend changes in:
   - `earlybirdrealapp/serve-local-v7.js`
   - `earlybirdrealapp/database.js`
   - `earlybirdrealapp/scoped-db.js`
6. For each completed sub-step:
   - run syntax checks,
   - run endpoint smoke checks,
   - update this report with exact routes/files changed.
7. Before ending a session, re-run:
   - duplicate route scan,
   - `readDb()/writeDb()` scan (should remain zero in `serve-local-v7.js`),
   - quick admin-auth smoke checks.
8. Reminder: manually open and verify `earlybirdrealapp/public/alerts.html` trigger config + trigger history interactions after deploy.
