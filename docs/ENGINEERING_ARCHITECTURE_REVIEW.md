# EarlyBird Engineering Architecture Review

Date: 2026-04-05
Repo: `earlybirdrealapp`

## Executive Summary

EarlyBird is a milk delivery operations platform with:

- a static multi-role frontend in `frontend/public/*`
- a Node/Express API
- a relational persistence layer running on SQLite locally and PostgreSQL in cloud mode

The true application runtime is the Cloud Run shape:

- launcher: `server.js`
- canonical runtime: `backend/serve-local-v7.js`
- route modules: `backend/routes/*`
- domain and platform services: `backend/services/*`

The `functions/` tree is still present, but it is now a narrower legacy deployment path, not the complete system boundary.

The codebase is feature-rich and operationally serious. The primary engineering issue is architectural drift:

- one oversized runtime file still owns too much business logic
- two deployment/runtime stories coexist
- multitenancy is introduced but not enforced consistently
- several active security and data-boundary defects remain in the live path

## What The Application Does

Core product areas visible in code:

- customer onboarding and master data
- subscription scheduling and overrides
- daily delivery generation and completion
- monthly billing and payment allocation
- requests and approval workflows
- route planning, tracking, and ETA
- WhatsApp operations support
- smart import and reconciliation
- customer portal and self-service

Frontend role routing is defined in `frontend/public/js/route-manifest.js:19-40`.

## Canonical Runtime Topology

### Active runtime

`server.js` only starts the app. `backend/serve-local-v7.js` is the real composition root.

Important runtime anchors in `backend/serve-local-v7.js`:

- env loading: `6-29`
- tenant context middleware: `154`
- auth middleware: `295`
- response cache read middleware: `318`
- admin boot endpoint: `1627-1696`
- onboarding endpoint: `2002+`
- billing endpoints: `2317-2394`
- delivery endpoints: `2561-3051`
- portal endpoints: `3757+`
- self-service route registration: `6365-6373`
- static fallback registration: `6378-6379`

### Legacy runtime

`functions/index.js` still mounts a Firebase Functions Express app, but it is not the full production surface anymore.

## Architectural Layers

### Presentation layer

- static HTML pages
- shared JS bootstrap/auth/api helpers
- route access contract in `frontend/public/js/route-manifest.js`

### API composition layer

`backend/serve-local-v7.js` currently owns:

- middleware
- auth guards
- service construction
- many inline endpoints
- route module registration
- scheduler bootstrap

This file is still the effective monolith.

### Domain services

Main reusable services:

- `billing-service.js`
- `delivery-service.js`
- `subscription-service.js`
- `reconciliation-service.js`
- `month-lock-service.js`
- `ledger-service.js`
- `internal-action-service.js`
- `outbox-service.js`
- `saga-orchestrator-service.js`

### Cross-cutting platform services

- `api-hardening.js`
- `csrf-protection.js`
- `cors-allowlist.js`
- `response-cache-service.js`
- `tenant-context-service.js`
- `auth-runtime-utils.js`
- `scoped-query-utils.js`
- `error-normalizer.js`

## Main Workflows

### 1. Admin boot

Primary endpoint: `backend/serve-local-v7.js:1627-1696`

Behavior:

1. Resolve scoped areas for the current user.
2. Load areas and products.
3. Hydrate sub-area data.
4. Load users only for admin role.
5. Return one boot payload for back-office pages.

This is effectively the composition API for admin and marketing UX.

### 2. Customer onboarding

Primary endpoint: `backend/serve-local-v7.js:2002+`

Behavior:

1. Validate `name` and `mobile`.
2. Resolve or generate `customerId`.
3. Resolve `areaId` and delivery assignment.
4. Normalize `marketingBy`, `paymentMode`, and opening balance.
5. Build subscription payloads from selected products.
6. Persist customer and downstream records.

This workflow is foundational because deliveries, billing, and portal identity all depend on it.

### 3. Subscriptions and schedule control

Service: `backend/services/subscription-service.js`

Capabilities:

- list subscriptions
- update quantity/product/schedule
- pause range
- skip day
- single-day override
- bulk calendar updates
- cost impact calculation

### 4. Deliveries

Endpoints:

- `backend/serve-local-v7.js:2561-2598`
- `backend/routes/tracking-delivery-routes.js:204-248`
- `backend/routes/tracking-delivery-routes.js:415-438`

Service: `backend/services/delivery-service.js`

Behavior:

1. Load concrete deliveries from `deliveries`.
2. If a target date has no concrete rows, auto-generate if allowed.
3. If still empty, compute projected deliveries from subscriptions and overrides.
4. Expose route, dashboard, and tracking views for ops roles.
5. Feed customer ETA from route progress events.

The projected-vs-materialized model is useful, but it makes delivery semantics less obvious than a strictly materialized workflow.

### 5. Billing and payments

Endpoints: `backend/serve-local-v7.js:2317-2394`
Service: `backend/services/billing-service.js`

Behavior:

1. Aggregate `DONE` deliveries into monthly bills.
2. Upsert bills for the requested month.
3. Record payments through scoped DB logic.
4. Optionally create ledger journals.
5. Allocate payment amounts across unpaid bills.
6. Rebuild allocations if a payment is deleted.

### 6. Portal and self-service

Portal login:

- `backend/serve-local-v7.js:3757-3790`

Self-service routes:

- profile: `backend/routes/customer-self-service-routes.js:152-160`
- payment intents: `277-357`
- autopay mandates: `361-455`
- ETA: `619-642`

This is the most trust-sensitive user boundary in the product.

### 7. Ops chat

Routes:

- inbox: `backend/routes/ops-chat-routes.js:2990-2996`
- preview: `2999-3005`
- execute: `3008-3043`
- submit: `3047-3064`

Ops chat parses messages into action plans, then either executes actions directly or queues pending requests.

## Data And Deployment Model

`backend/database.js` abstracts SQLite and PostgreSQL. This is pragmatic for migration, but it also means the services are largely written against SQLite semantics first and adapted later.

Schema families visible in the bootstrap:

- identity and scope: `users`, `areas`, `user_areas`, `sub_areas`
- customer domain: `customers`, `customer_preferences`, `subscriptions`, `calendar_overrides`
- delivery domain: `deliveries`, `tracking_logs`, `saved_routes`, `route_progress_events`
- finance domain: `payments`, `bills`, `journal_entries`, `journal_lines`
- workflow domain: `requests`, `change_requests`, `alerts`, `portal_orders`
- reliability domain: `audit_log`, `scheduler_runs`, `outbox_events`, `dead_letter_events`, `saga_instances`
- self-service domain: `customer_payment_intents`, `autopay_mandates`, `customer_notifications`, `support_tickets`

## Engineering Strengths

- The feature model is coherent and maps to real delivery operations.
- Route splitting has started and is directionally correct.
- Hardening work exists: CSRF, response caching, rate limiting, correlation IDs.
- The codebase contains real operational primitives: outbox, saga, ledger, month lock.
- Self-service and ETA flows are already productized, not just placeholder code.

## Structural Weaknesses

### Runtime monolith

`backend/serve-local-v7.js` still contains too much direct SQL and business orchestration.

### Dual runtime ambiguity

The repo still tells two stories:

- Cloud Run canonical runtime
- Firebase Functions legacy runtime

### Partial multitenancy

Tenant context is attached early, but tenant filtering is not systemic across services and persistence.

### SQLite-first cloud behavior

PostgreSQL support is a compatibility layer, not a native-first repository implementation.

## Prioritized Fixes With Exact Locations

### Priority 0

1. Remove unverified JWT fallback and trust in token role claims.
   Locations:
   - `backend/services/auth-runtime-utils.js:6-15`
   - `backend/services/auth-runtime-utils.js:57-61`
   - auth behavior in `backend/serve-local-v7.js:240-279`
   Fix:
   - never use decoded-but-unverified JWT payloads for auth or role
   - disable insecure fallback outside explicit local-only development mode

2. Eliminate SQL string interpolation for scoped area conditions.
   Locations:
   - `backend/services/scoped-query-utils.js:8-17`
   - `backend/services/scoped-query-utils.js:43-50`
   - `backend/serve-local-v7.js:1639`
   - `backend/serve-local-v7.js:1650-1655`
   - `backend/serve-local-v7.js:2612`
   Fix:
   - return parameterized scope fragments, not raw SQL text

3. Enforce PostgreSQL TLS certificate validation.
   Locations:
   - `backend/database.js:27-35`
   - `backend/database.js:154-160`
   Fix:
   - remove `rejectUnauthorized: false`
   - fail startup when secure DB config is missing

### Priority 1

4. Make tenant filtering mandatory in billing and delivery services.
   Locations:
   - `backend/services/billing-service.js`
   - `backend/services/delivery-service.js`
   - `backend/services/tenant-context-service.js:20-38`
   Fix:
   - thread `tenantId` through service contracts and repository queries
   - stop relying on silent default tenant fallback in non-local environments

5. Replace weak customer portal authentication and query-token link sharing.
   Locations:
   - `backend/serve-local-v7.js:3757-3790`
   - `backend/serve-local-v7.js:3836-3844`
   Fix:
   - move to OTP or one-time exchange flow
   - add dedicated rate limiting and audit logging

### Priority 2

6. Finish extracting inline business domains from `backend/serve-local-v7.js`.
   High-value blocks:
   - `1627-1696`
   - `2002+`
   - `2317-2394`
   - `2561-3051`
   - `3757-4438`

7. Split the frontend API façade by bounded context.
   Location:
   - `frontend/public/js/api.js`

8. Declare one canonical production runtime and demote or remove the Firebase Functions path.
   Locations:
   - `server.js`
   - `backend/serve-local-v7.js`
   - `functions/index.js`
   - `README.md`

## Recommended Target Architecture

Target state:

- `backend/serve-local-v7.js` becomes composition-only
- each domain owns routes/controllers, service logic, and repository/query logic
- tenant and scope enforcement moves into shared repository primitives
- one production runtime story is documented and enforced

Suggested bounded contexts:

- customers
- subscriptions
- deliveries
- billing
- requests
- self-service
- ops-chat
- admin/platform

## Refactor Sequence

### Phase A

- secure auth boundary
- parameterize scope SQL
- enforce DB TLS
- harden portal auth

### Phase B

- make tenant propagation explicit and testable
- add service/repository tenant contracts

### Phase C

- extract remaining inline runtime domains
- reduce `serve-local-v7.js` to app composition

### Phase D

- remove deployment ambiguity
- document the canonical runtime in README and release process

## Final Assessment

EarlyBird is not an immature app. It is a transitional platform with strong domain depth and incomplete architectural convergence.

The fastest path to a safer and more maintainable system is not more feature work. It is disciplined consolidation around:

- one auth truth
- one runtime truth
- one multitenant data strategy
- one clear decomposition boundary
