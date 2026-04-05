# Prompt

Instructions: Copy everything between the two `---` lines below and paste it directly into your AI app builder as a single prompt. Do not modify anything unless you intentionally want to change the stack or scope.

---

# EARLYBIRD v2.0 ONE-SHOT BUILD PROMPT

Build a production-grade milk delivery operations platform called **EarlyBird v2.0**.

This is not a demo. Build it as a real multi-role operations app with secure architecture and modular domain boundaries.

## PRIMARY GOAL

Create a full-stack platform for:

- customer onboarding
- recurring subscription scheduling
- daily delivery execution
- route tracking and ETA
- monthly billing and payment management
- customer requests and approvals
- supplier operations
- customer self-service portal
- ops-chat assisted workflow execution

## CORE ARCHITECTURAL RULES

1. One canonical frontend and one canonical backend only.
2. No Firebase Functions runtime.
3. No decoded-but-unverified JWT logic anywhere.
4. No SQL string interpolation for scope, filters, identifiers, or `IN (...)` clauses.
5. Tenant context is mandatory outside local development.
6. Portal login must use OTP or signed one-time link flow.
7. PostgreSQL is the production database and must use verified TLS.
8. Backend bootstrap files may compose modules only, not contain inline domain SQL.
9. Use strong TypeScript typing and schema validation across all request boundaries.
10. Every domain mutation must write audit metadata with correlation ID, actor, and tenant.

## TECH STACK

Use these exact technologies:

- Frontend: Next.js 14 App Router
- Language: TypeScript strict mode
- Styling: Tailwind CSS
- Backend: NestJS
- ORM: Prisma
- Database: PostgreSQL
- Cache/Queue: Redis
- Validation: Zod
- Background jobs: BullMQ
- Testing: Vitest and Playwright

## MONOREPO STRUCTURE

Create this monorepo:

```text
apps/
  web/
  api/
  worker/
packages/
  shared-types/
  shared-validation/
  shared-auth/
  shared-tenancy/
  domain-customers/
  domain-subscriptions/
  domain-deliveries/
  domain-billing/
  domain-requests/
  domain-self-service/
  domain-suppliers/
  domain-ops-chat/
infra/
  prisma/
  docker/
  scripts/
```

## REQUIRED DOMAINS

### Customers

Support:

- customer profile
- address
- area and sub-area assignment
- delivery staff assignment
- marketing owner
- contact fields
- balance fields
- lat/lng
- house photo metadata
- customer preferences

### Subscriptions

Support:

- active/inactive subscriptions
- product linkage
- default quantity
- schedule type
- shift
- structured schedule data
- pause date range
- skip single day
- single-day quantity override
- bulk calendar edits
- cost impact preview

### Deliveries

Support:

- daily materialized deliveries
- generation job from subscriptions
- route assignment
- route save/load
- mark done
- mark skipped
- quantity adjustments
- route progress events
- ETA read model
- delivery dashboard

Important:

- execution happens only against materialized deliveries
- projected deliveries may exist only as read models

### Billing

Support:

- monthly bill generation from completed deliveries
- bill locks by month
- payment recording
- payment approval
- payment deletion with safe rebuild
- dues view
- ledger and journal entries
- idempotency keys
- billing snapshots

### Requests and Approvals

Support:

- customer requests
- delivery-raised requests
- marketing-raised requests
- pause, stop, qty change, add product, dispute
- approve/reject
- payment resolution
- request counts
- request analytics

### Self-Service

Support:

- secure portal login via OTP or signed one-time link
- profile view
- pause/resume/skip commands
- support tickets
- payment intents
- autopay mandates
- customer notifications
- ETA lookup

### Suppliers

Support:

- supplier CRUD
- supply logs
- stock summaries
- supplier payment tracking

### Ops Chat

Support:

- inbox of operational messages
- preview action extraction
- direct execution for authorized users
- queue to approval workflow when ambiguous or unauthorized

## MULTITENANCY RULES

Implement real tenant-aware architecture:

- every core operational table includes `tenantId`
- tenant is resolved from verified token claims or trusted headers behind the gateway
- local development may use one default tenant
- staging and production must reject missing tenant context
- repositories automatically apply tenant filtering
- service logic cannot bypass tenant enforcement

## AUTH AND ROLE MODEL

Roles:

- ADMIN
- MARKETING
- DELIVERY
- SUPPLIER
- CUSTOMER

Requirements:

- verified JWT only
- no insecure development auth logic in production code paths
- route guards for roles
- area and customer ownership policies
- customer sessions limited to their own tenant and identity

## DATABASE DESIGN REQUIREMENTS

Create Prisma models for at least:

- Tenant
- User
- Area
- SubArea
- UserArea
- Customer
- CustomerPreference
- Product
- Subscription
- SubscriptionOverride
- Delivery
- SavedRoute
- RouteProgressEvent
- Bill
- Payment
- BillingSnapshot
- JournalEntry
- JournalLine
- Request
- Alert
- Supplier
- SupplyLog
- SupplierPayment
- CustomerPaymentIntent
- AutopayMandate
- CustomerNotification
- SupportTicket
- AuditLog
- OutboxEvent
- DeadLetterEvent
- SagaInstance

Every mutable operational record must include:

- `id`
- `tenantId`
- `createdAt`
- `updatedAt`

Create indexes for tenant/date access, customer queries, subscription queries, billing queries, delivery queries, request queues, and outbox processing.

## BACKEND MODULE DESIGN

The NestJS backend must use modules, controllers, services, and repositories.

Required modules:

- AuthModule
- TenancyModule
- CustomersModule
- SubscriptionsModule
- DeliveriesModule
- BillingModule
- RequestsModule
- SelfServiceModule
- SuppliersModule
- OpsChatModule
- AuditModule
- OutboxModule
- SchedulerModule
- HealthModule

Rules:

- controllers validate request DTOs
- services contain domain logic
- repositories contain persistence only
- repositories own tenant predicates
- global middleware assigns correlation IDs
- global exception filter standardizes API errors

## API REQUIREMENTS

Create REST endpoints for:

- auth session and user profile
- admin boot payload
- customers CRUD and preferences
- subscriptions CRUD, pause, skip, override, cost impact
- deliveries list, summary, generate, update, done, skip
- delivery dashboard, route progress, route save/load
- billing generate, list, dues, record payment, approve payment, delete payment, lock month, reopen month
- requests create, list pending, counts, approve, reject, resolve payment
- suppliers CRUD, supply logs, stock, payments
- self-service profile, pause, resume, skip, payment intents, autopay mandates, notifications, ETA
- ops-chat inbox, preview, execute, submit
- health, metrics, audit views for admins

## FRONTEND REQUIREMENTS

Create a polished responsive web app with:

- login shell
- role-aware navigation
- admin dashboard
- marketing onboarding workspace
- delivery dashboard and route execution page
- billing page
- request queue page
- supplier page
- customer portal/self-service page
- ops-chat page

Design requirements:

- desktop-first but mobile-safe
- clean professional look
- no generic purple theme
- use a warm logistics and operations visual system
- use cards, tables, filters, detail drawers, and status badges

## CUSTOMER PORTAL REQUIREMENTS

Required flow:

1. customer enters mobile or email
2. backend issues OTP or signed one-time challenge
3. customer verifies challenge
4. backend issues short-lived customer session token
5. customer may only access their own records

Do not use customer ID plus mobile equality check as authentication.

## OPS AND WORKER REQUIREMENTS

Create worker flows for:

- daily delivery generation
- monthly bill generation
- outbox event processing
- notification delivery
- retry with dead-letter handling

## OBSERVABILITY REQUIREMENTS

Include:

- structured logs
- correlation IDs
- audit log writes on mutations
- request duration metrics
- health endpoints
- worker processing stats

## SECURITY REQUIREMENTS

Must include:

- verified JWT auth
- CSRF protection for cookie or session mutation flows
- rate limiting
- strict input validation
- secure HTTP headers
- parameterized queries only through ORM or query builder
- verified PostgreSQL TLS config
- no secrets in frontend bundles
- no localStorage token storage for privileged sessions

## TESTING REQUIREMENTS

Generate tests for:

- auth verification
- tenant isolation
- onboarding flow
- delivery generation flow
- billing generation and payment allocation
- payment delete and rebuild safety
- request approval flow
- self-service portal flow
- ops-chat direct execute vs queued submit

## SEED DATA REQUIREMENTS

Provide realistic seed data for:

- 1 demo tenant
- admin user
- marketing user
- delivery user
- supplier user
- 20 customers across multiple areas and sub-areas
- products
- subscriptions
- sample deliveries
- sample bills and requests

## DELIVERABLE REQUIREMENTS

Generate:

- complete source code
- Prisma schema and migrations
- seed script
- Docker setup
- `.env.example`
- README with local run instructions
- architecture summary inside the repo
- test commands

## DO NOT DO THESE

- do not create Firebase Functions runtime
- do not create monolithic one-file backend logic
- do not use insecure decoded JWT parsing
- do not use SQL string building for scope filters
- do not store admin auth tokens in localStorage
- do not skip tenant-aware repository design

## FINAL OUTPUT EXPECTATION

Produce a coherent, production-style EarlyBird v2.0 codebase from scratch, not a prototype, and ensure the generated project structure, modules, roles, workflows, and security model match this prompt exactly.

---
