# Compatibility Path Map

This file tracks canonical paths after structure cleanup while preserving backward compatibility.

## Runtime/Route Split Map

`backend/serve-local-v7.js` now delegates to route modules:

- `backend/routes/import-export-routes.js`
- `backend/routes/trigger-routes.js`
- `backend/routes/reconciliation-routes.js`
- `backend/routes/smart-import-routes.js`
- `backend/routes/attendance-routes.js`
- `backend/routes/alerts-routes.js`
- `backend/routes/analytics-routes.js`
- `backend/routes/requests-routes.js`
- `backend/routes/qr-routes.js`
- `backend/routes/backup-admin-routes.js`
- `backend/routes/system-error-routes.js`
- `backend/routes/fallback-routes.js`

Contract tests scan both `backend/serve-local-v7.js` and `backend/routes/**/*.js`.

## File Move Map

- `backup_Auto_2026-02-12T23-23-14-473Z.json` -> `data/backups/legacy/backup_Auto_2026-02-12T23-23-14-473Z.json`
- `backup_Manual_2026-02-12.json` -> `data/backups/legacy/backup_Manual_2026-02-12.json`
- `db-schema.txt` -> `docs/schema/db-schema.txt`
- `diag-filter.js` -> `scripts/diagnostics/diag-filter.js`
- `verify-db.js` -> `scripts/diagnostics/verify-db.js`
- `simple-marketing-test.js` -> `scripts/sandbox/simple-marketing-test.js`
- `simple-server.js` -> `scripts/sandbox/simple-server.js`

## Root Compatibility Wrappers

The following root-level files remain as lightweight wrappers to avoid breaking old commands:

- `diag-filter.js`
- `verify-db.js`
- `simple-marketing-test.js`
- `simple-server.js`

`db-schema.txt` remains at root as a compatibility note pointing to the canonical schema doc path.

## Data Layout

Historical test-run temp directories moved from `data/tmp_*` to:

- `data/tmp/test-runs/*`

Core regression suites now write new temp DB artifacts directly under:

- `data/tmp/test-runs/*`

Generated logs and diagnostics are canonicalized at:

- `data/logs/*`
- `data/reports/diagnostics/*`

Runtime debug logging path canonicalized from root `debug.log` to:

- `data/logs/debug.log`
