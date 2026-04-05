# EarlyBird Engineering Architecture Review v2.0

Date: 2026-04-05
Scope: target-state architecture after applying all prioritized fixes from the initial review
System: `earlybirdrealapp`

## 1. Purpose

This document is the corrected architecture baseline for EarlyBird after the previously identified priority fixes are considered mandatory design constraints.

It is not a description of the current transitional codebase.

It is the engineering-grade target architecture that the product should converge to.

## 2. v2.0 Architectural Principles

EarlyBird v2.0 is governed by these non-negotiable rules:

1. One runtime truth.
   The production system has one canonical backend runtime and one canonical frontend runtime.

2. Verified identity only.
   No decoded-but-unverified token payload may influence authentication, authorization, tenancy, or role assignment.

3. Explicit tenant isolation.
   Tenant context is mandatory in non-local environments and enforced in repositories, not left to optional route logic.

4. Parameterized persistence only.
   No SQL interpolation for scope filters, identifiers, or dynamic search conditions.

5. Composition over monolith.
   The app bootstrap file wires modules only. It does not contain domain SQL or business orchestration.

6. Customer trust boundary hardening.
   Portal and self-service authentication use OTP or signed one-time tokens, not customer ID plus mobile matching.

7. Native cloud posture.
   PostgreSQL is treated as a first-class production store with verified TLS and explicit migrations.

## 3. v2.0 Canonical Platform Shape

### 3.1 Production deployment model

- Frontend: web application for admin, marketing, delivery, supplier, and customer roles
- Backend: single canonical API service
- Database: PostgreSQL
- Cache/queue support: Redis
- Object storage: house photos, branding assets, exports, backups
- Observability: structured logs, request correlation, metrics, audit logs

### 3.2 Runtime truth

The Firebase Functions path is removed from the canonical architecture. If retained at all, it is explicitly marked legacy and excluded from release ownership.

The production runtime becomes:

- frontend application
- backend API
- worker/scheduler processes

No parallel runtime with overlapping route ownership is allowed.

## 4. Recommended v2.0 System Architecture

### 4.1 Frontend

Recommended target:

- Next.js 14 App Router
- TypeScript strict mode
- Tailwind CSS
- role-aware route protection
- domain-separated data clients

Frontend domains:

- admin operations
- marketing onboarding
- delivery execution
- supplier operations
- customer self-service
- shared shell, auth, and notifications

### 4.2 Backend

Recommended target:

- Node.js 20+
- NestJS or modular Express with strict controller/service/repository separation
- TypeScript strict mode
- PostgreSQL with Prisma or Drizzle ORM for repository safety
- Redis for cache, queue coordination, rate limiting, idempotency helpers

Backend execution units:

- API service
- worker service for outbox, saga, notifications
- scheduler service for daily and monthly jobs

### 4.3 Persistence

Canonical database is PostgreSQL only for production.

SQLite may exist only for local smoke/dev mode and must not define production semantics.

Every operational table includes:

- `tenant_id`
- `created_at`
- `updated_at`
- immutable business key where appropriate
- indexes for role and workflow access patterns

## 5. Target Codebase Structure

```text
earlybird-v2/
  apps/
    web/
    api/
    worker/
  packages/
    domain-customers/
    domain-subscriptions/
    domain-deliveries/
    domain-billing/
    domain-requests/
    domain-self-service/
    domain-ops-chat/
    domain-suppliers/
    platform-auth/
    platform-tenancy/
    platform-db/
    platform-events/
    platform-observability/
    shared-types/
    shared-validation/
  infra/
    migrations/
    docker/
    ci/
```

## 6. Bounded Contexts

### 6.1 Customers

Responsibilities:

- customer profile
- address and geolocation
- house photo metadata
- marketing ownership
- delivery ownership
- customer preferences

### 6.2 Subscriptions

Responsibilities:

- recurring product schedules
- pause windows
- daily overrides
- skip days
- schedule pricing inputs

### 6.3 Deliveries

Responsibilities:

- daily materialization
- route assignment
- route progress
- status updates
- exceptions and delivery telemetry

Rule:

- projected deliveries may exist as read-model calculations, but execution always happens against materialized rows.

### 6.4 Billing

Responsibilities:

- monthly bill generation
- payment recording
- payment approval
- allocation rules
- locks and reopen/close behavior
- journals and financial audit trail

### 6.5 Requests and Approvals

Responsibilities:

- customer requests
- ops-submitted requests
- approval lifecycle
- payment dispute workflow
- request analytics

### 6.6 Self-Service

Responsibilities:

- secure portal sessions
- pause/resume/skip actions
- support tickets
- payment intents
- autopay mandates
- customer notifications
- ETA reads

### 6.7 Ops Chat

Responsibilities:

- parse structured intents from free-text messages
- preview actions
- direct execution with policy checks
- fallback queueing into requests

### 6.8 Suppliers

Responsibilities:

- supply logs
- stock snapshots
- supplier payments
- kirana/supplier access model

## 7. v2.0 Request Lifecycle

### 7.1 Authentication

Allowed production auth sources:

- verified Firebase ID token
- verified OIDC/JWT from configured identity provider
- signed one-time portal session token issued by backend

Forbidden:

- decoded JWT payloads without signature verification
- role claims trusted directly from unverified client tokens

### 7.2 Authorization

Authorization order:

1. identity verification
2. tenant resolution
3. role policy evaluation
4. area/customer ownership policy
5. repository-level tenant predicate enforcement

### 7.3 Multitenancy

Rules:

- tenant header or trusted tenant claim is mandatory outside local development
- default tenant fallback is forbidden in staging/production
- all repositories inject tenant predicates automatically
- cross-tenant reads and writes are rejected centrally

## 8. v2.0 Data Safety Rules

### 8.1 SQL safety

Required:

- placeholder-based parameterization for all values
- allowlisted identifier expansion only where unavoidable
- repository helpers for `IN (...)` clause construction

Forbidden:

- `join(',')` inside SQL strings
- route handlers assembling dynamic scope clauses manually

### 8.2 Financial correctness

Required:

- payment idempotency keys
- immutable ledger references
- tenant-safe bill/payment allocation
- month locks enforced in service and repository layers
- approval trail for payment corrections and deletions

### 8.3 Portal safety

Required:

- OTP login or signed single-use link exchange
- short-lived session tokens
- no query-string bearer-style session tokens
- rate limiting and fraud logging for portal auth

## 9. v2.0 Workflow Design

### 9.1 Admin boot workflow

Target design:

- dedicated read-model endpoint
- backed by cached domain query service
- invalidated by area, user, product, and sub-area mutations

### 9.2 Customer onboarding workflow

Target design:

- controller validates command payload
- customer service creates customer aggregate
- subscription service creates initial schedules
- audit event emitted
- optional welcome notification queued through outbox

### 9.3 Delivery workflow

Target design:

1. scheduler materializes deliveries for service date
2. route planner assigns delivery workload
3. delivery app updates concrete delivery rows only
4. route progress events update ETA read model
5. billing consumes only finalized delivery facts

### 9.4 Billing workflow

Target design:

1. monthly job creates bill snapshot from delivery facts
2. payment commands are idempotent
3. approval policy is explicit for sensitive payment paths
4. allocation rules are deterministic and replayable
5. all mutations write audit log plus ledger entry where required

### 9.5 Self-service workflow

Target design:

1. portal login through OTP or one-time link
2. customer session mapped to one tenant and one customer identity
3. self-service commands create domain events
4. policy engine decides whether direct apply or approval queue is required

### 9.6 Ops chat workflow

Target design:

1. parse input into structured intent candidates
2. policy check each intended action
3. executable actions run through command handlers
4. ambiguous or blocked actions become approval requests
5. all actions keep correlation and audit metadata

## 10. Security Corrections Integrated Into v2.0

### 10.1 Auth correction

Replaces the old insecure design:

- remove unverified JWT parsing from auth decisions
- remove token-claim role trust without verification
- require verified issuer, audience, expiry, and signature

### 10.2 Scope query correction

Replaces raw scope interpolation with:

- repository helper for scoped placeholders
- tenant and area predicates composed by infrastructure layer

### 10.3 Database transport correction

Replaces insecure PostgreSQL connection config with:

- verified TLS certificate chain
- environment validation that fails fast

### 10.4 Portal correction

Replaces weak portal login with:

- OTP-based phone verification or one-time signed email/SMS link
- short TTL sessions
- no query token exposure

### 10.5 Runtime correction

Replaces oversized runtime file with:

- bootstrap-only app entry
- domain route registration
- no inline SQL in app bootstrap

## 11. Observability and Operations

v2.0 requires:

- structured JSON logs
- request correlation IDs
- audit log for all mutations
- metrics for delivery generation, payment recording, request approvals, worker retries
- dead-letter visibility for failed outbox/saga events
- deployment health checks and readiness checks

## 12. Testing Strategy

### 12.1 Required test layers

- unit tests for domain services
- repository tests for tenant and scope enforcement
- API contract tests
- end-to-end workflow tests
- security regression tests for auth, portal, scoping, and payment flows

### 12.2 Required critical-path scenarios

- onboarding to first delivery
- delivery completion to bill generation
- payment record, approve, delete, and rebuild
- customer self-service pause request
- ops chat direct execute vs queued approval
- tenant boundary rejection tests

## 13. Release Gates

Production release requires all of the following:

1. auth verification tests passing
2. tenant isolation tests passing
3. payment safety tests passing
4. portal auth tests passing
5. API contract tests passing
6. worker/outbox retry tests passing

## 14. Migration Plan From Current State

### Phase 1

- freeze legacy runtime growth
- document Cloud Run API path as temporary canonical runtime
- remove insecure auth fallback
- patch SQL scope interpolation
- enforce PostgreSQL TLS

### Phase 2

- add explicit tenant columns and predicates everywhere required
- move remaining inline route logic out of bootstrap file
- separate read models from command handlers

### Phase 3

- migrate frontend to domain-separated client architecture
- replace monolithic browser API client
- harden customer portal authentication

### Phase 4

- decommission legacy runtime path
- ship v2.0 architecture as the only supported production model

## 15. Final v2.0 Assessment

EarlyBird v2.0 is a secure, modular, multitenant delivery operations platform with:

- one runtime truth
- one verified identity model
- one explicit data isolation model
- one clear separation between bootstrap, domain logic, and persistence

That is the standard the product should now be built to.
