# Phase 10 Baseline Certification (A7a)

Date: 2026-02-15T01:19:47.450Z
Commit SHA: UNKNOWN

## 1. Baseline Status

- Evidence package ready: **YES**
- Dependency audit status: **PASS** (total=0, critical=0, high=0, moderate=0, low=0)
- Backup/restore drill: **PASS**

## 2. Security Baseline Scan

- Total routes detected (line-level): 94
- Mutating routes detected: 52
- Mutating decorator-unguarded routes: 3
- Insecure JWT fallback signal present: false
- Public mutation allowlist present: true
- Hardening middleware present:
  - helmet: true
  - rate-limit: true
  - csrf: true

## 3. Baseline Load Profile (Critical Routes)

|Route|Endpoint|Requests|Concurrency|Error Rate|Throughput (req/s)|P95 (ms)|P99 (ms)|
|---|---|---:|---:|---:|---:|---:|---:|
|auth.users.me|GET /users/me|150|10|0%|1200.76|13.53|14.32|
|billing.list|GET /billing?month=2026-02&customerId=CUST_P10_1771118386385|150|10|0%|1159.32|14.22|15.44|
|deliveries.list|GET /deliveries?date=2026-02-15&customerId=CUST_P10_1771118386385|150|10|0%|1139.35|13.56|16.03|
|requests.pending|GET /requests/pending|150|10|0%|1158.71|19.59|23.49|

## 4. Backup/Restore Drill

- Backup ID: BK1771118387397
- Restored from backup: BK1771118387397
- Safety backup created: BK1771118387421
- Post-backup mutation rolled back: true
- Base state preserved: true

## 5. Artifacts

- JSON evidence: `data/reports/phase10-baseline-certification.latest.json`
- Markdown summary: `PHASE10_BASELINE_CERTIFICATION.md`
