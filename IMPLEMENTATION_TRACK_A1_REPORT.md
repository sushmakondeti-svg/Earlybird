# Implementation Report - Track A.1

## Baseline
- Report date: February 15, 2026
- Planned start: February 15, 2026
- Objective: implement customer-facing growth features immediately after Track A hardening closure.

## Scope (Track A.1)
- Include:
  - customer self-service app foundations (PWA/mobile APIs)
  - self-service subscription controls (pause/resume/skip-day)
  - address change workflow
  - customer ticketing
  - payment initiation and autopay mandate flows
  - webhook-driven payment reconciliation
  - real ETA tracking and customer notifications
  - voice search for listing/order assist
  - OCR-based listing/order ingestion (MVP parser path)

## Phase Plan
| Phase | Description | Duration | Planned Dates | Status |
|---|---|---:|---|---|
| A1.1 | Self-Service Operations + Ticketing + Voice/OCR Assist | 12 working days | Feb 15, 2026 - Mar 2, 2026 | COMPLETED |
| A1.2 | ETA, Route Progress, and Customer Notification Layer | 8 working days | Mar 3, 2026 - Mar 12, 2026 | IN_PROGRESS |
| A1.3 | Autopay Mandates + Webhook Reconciliation + Safety Gates | 10 working days | Mar 13, 2026 - Mar 26, 2026 | IN_PROGRESS |

## Execution Log
- 2026-02-15: Track A.1 opened by reclassification from Track B.
  - Moved these workstreams from Track B into Track A.1:
    - customer self-service app
    - ETA/POD and customer notifications
    - autopay + webhook reconciliation + dunning base
    - voice search
    - OCR-based listing/order flow
  - Implementation started for backend route and DB foundations.
- 2026-02-15: A1.1 implementation baseline completed.
  - Added customer self-service backend route module:
    - subscription pause/resume/skip-day
    - address change request workflow
    - support tickets
    - payment intents
    - autopay mandate create/list
    - voice search and OCR order parsing/creation
  - Added data model tables and indexes for tickets, payment intents, mandates, payment webhooks, ETA progress, notifications, voice events, OCR ingestions.
  - Added frontend API client methods for all A1.1/A1.2/A1.3 endpoints.
- 2026-02-15: Test and hardening gates executed and passing after fixes.
  - Fixed undefined matcher in voice/OCR flow by adding `scoreProductMatch`.
  - Allowed signed payment webhook path in public mutation allowlist to avoid guest-write block for webhook integration.
  - Passing suites:
    - `npm run test:a1.1:self-service`
    - `npm run test:a2:financial-safety`
    - `npm run test:a3:api-hardening`
    - `npm run test:a4:import-safety`
    - `npm run test:phase8:api-contract`
    - `npm run test:phase8:rbac`
    - `npm run test:phase8:smoke`
    - `npm run test:phase8:runtime-freeze`
    - `npm run test:a1:gate`
- 2026-02-15: A1.2/A1.3 balance-work progress delivered.
  - Added customer notification APIs for self-service feed and read acknowledgements:
    - `GET /api/customer/self-service/notifications`
    - `PUT /api/customer/self-service/notifications/:id/read`
    - `PUT /api/customer/self-service/notifications/read-all`
  - Enhanced route-progress notifications to include status + ETA message context.
  - Added autopay mandate lifecycle endpoints:
    - `PUT /api/customer/self-service/autopay/mandates/:id/activate`
    - `PUT /api/customer/self-service/autopay/mandates/:id/revoke`
  - Enhanced webhook reconciliation flow:
    - mandate revoked-state rejection handling
    - mandate last-charge status/timestamp persistence
    - automatic pending->active transition after successful charge
    - customer notification emission on successful autopay charge
  - Extended self-service gate test coverage for:
    - webhook idempotent duplicate retry behavior
    - mandate lifecycle transitions
    - notification fetch/read/read-all flows

## Definition of Done (Track A.1)
- Customers can self-serve pause/resume/skip-day, address changes, and support tickets via authenticated app APIs.
- ETA status and notification feed are available per customer for active delivery windows.
- Autopay mandate lifecycle is supported with webhook reconciliation and idempotent financial posting.
- Voice search and OCR-assisted order ingestion are available as production-safe APIs with auditability.
