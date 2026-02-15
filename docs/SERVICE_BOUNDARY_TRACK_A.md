# Track A Service Boundary Map

## Purpose

This document captures the runtime module boundaries after Track A hardening and split work.

## Core Runtime

- Runtime entrypoint: `earlybirdrealapp/backend/serve-local-v7.js`
- DB layer: `earlybirdrealapp/backend/database.js`
- Route modules under `earlybirdrealapp/backend/routes/*`
- Domain/cross-cutting services under `earlybirdrealapp/backend/services/*`

## Domain Services

- `billing-service.js`: billing generation, payment apply/approve, month-aware billing operations.
- `subscription-service.js`: subscription CRUD/update helpers and pricing impact calculations.
- `delivery-service.js`: delivery reads/generation helpers and operational delivery actions.
- `reconciliation-service.js`: statement parse/match/apply/summary flows.
- `month-lock-service.js`: centralized financial lock checks and reopen/close helpers.

## Hardening Services

- `api-hardening.js`: correlation IDs, class-based rate limiting, write payload validation, parser error normalization.
- `import-fingerprint.js`: deterministic payload fingerprinting for replay-safe imports.
- `validation-utils.js`: reusable payload validation/normalization helpers.
- `error-normalizer.js`: consistent error response mapping.
- `scoped-query-utils.js`: scoped entity resolution helpers for area-bound access control.
- `auth-runtime-utils.js`: JWT payload parsing and user hydration helpers.
- `portal-session-service.js`: portal session token creation and verification.
- `cors-allowlist.js`: environment-aware allowlist resolution.

## Route Modules

- `import-export-routes.js`
- `smart-import-routes.js`
- `reconciliation-routes.js`
- `trigger-routes.js`
- `attendance-routes.js`
- `alerts-routes.js`
- `analytics-routes.js`
- `requests-routes.js`
- `qr-routes.js`
- `backup-admin-routes.js`
- `system-error-routes.js`
- `fallback-routes.js`

## Integration Contract

- `serve-local-v7.js` owns API wiring, global middleware, auth guards, and scheduler bootstrap.
- Route modules own endpoint registration and local handler composition.
- Services own data mutation/query logic and cross-route invariants.
- DB constraints backstop API invariants:
  - payment idempotency key uniqueness
  - reconciliation apply fingerprint uniqueness
  - import fingerprint uniqueness
  - audit correlation ID persistence

## Regression Baseline

- Post-split/closure gates passing:
  - `test:release:full-gate`
  - `test:tracka:hardening`
  - `test:phase10:baseline`

