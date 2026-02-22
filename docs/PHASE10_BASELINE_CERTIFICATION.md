# Phase 10 Baseline Certification (A7a)

Date: 2026-02-15T04:20:14.131Z
Commit SHA: 9bd0ad232ee439f0124bbb38b6be97499230bbce

## 1. Baseline Status

- Evidence package ready: **YES**
- Dependency audit status: **PASS** (total=0, critical=0, high=0, moderate=0, low=0)
- Backup/restore drill: **PASS**

## 2. Security Baseline Scan

- Total routes detected (line-level): 96
- Mutating routes detected: 53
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
|auth.users.me|GET /users/me|150|10|0%|759.8|16.38|17.12|
|billing.list|GET /billing?month=2026-02&customerId=CUST_P10_1771129211585|150|10|0%|2182.55|6.35|6.4|
|deliveries.list|GET /deliveries?date=2026-02-15&customerId=CUST_P10_1771129211585|150|10|0%|544.42|50.61|57.7|
|requests.pending|GET /requests/pending|150|10|0%|440.23|105.04|107.66|

## 4. Backup/Restore Drill

- Backup ID: BK1771129214038
- Restored from backup: BK1771129214038
- Safety backup created: BK1771129214069
- Post-backup mutation rolled back: true
- Base state preserved: true

## 5. Artifacts

- JSON evidence: `data/reports/phase10-baseline-certification.latest.json`
- Markdown summary: `PHASE10_BASELINE_CERTIFICATION.md`
