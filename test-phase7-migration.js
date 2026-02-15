const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { buildCanonicalSource } = require('./scripts/migrate-sheets');
const { runMigration } = require('./migrate-json-to-sql');

function main() {
    const root = __dirname;
    const stamp = Date.now();
    const workDir = path.join(root, 'data', 'tmp', 'test-runs', `tmp_phase7_${stamp}`);
    fs.mkdirSync(workDir, { recursive: true });

    const fixturePath = path.join(workDir, 'fixture-source.json');
    const canonicalPath = path.join(workDir, 'phase7-canonical.json');
    const mappingReportPath = path.join(workDir, 'phase7-mapping-report.json');
    const migrationDbPath = path.join(workDir, 'phase7-migration.db');
    const reconciliationPath = path.join(workDir, 'phase7-reconciliation-report.json');

    const fixture = {
        areas: [
            { areaId: 'A1', name: 'Alpha' }
        ],
        products: [
            { productId: 'P1', name: 'Milk', unit: 'L', price: 60 }
        ],
        users: [
            { uid: 'U1', email: 'admin@example.com', role: 'ADMIN', active: true, areas: 'A1' }
        ],
        customers: [
            { customerId: 'C1', name: 'Customer One', mobile: '9000000001', areaId: 'A1' },
            { customerId: 'C2', name: 'Customer Two', mobile: '9000000002', areaId: 'A1' }
        ],
        subscriptions: [
            { subId: 'S1', customerId: 'C1', productId: 'P1', qty: 1, status: 'ACTIVE' }
        ],
        deliveries: [
            { id: 'D1', date: '2026-02-14', customerId: 'C1', productId: 'P1', qty: 1, status: 'DONE' }
        ],
        calendarOverrides: [
            { subId: 'S1', date: '2026-02-15', action: 'SKIP', reason: 'Holiday' }
        ],
        requests: [
            { id: 'R1001', type: 'PAUSE', customerId: 'C1', details: 'pause for one day', status: 'PENDING' },
            { id: 'X2002', type: 'DISPUTE', customerId: 'C2', details: 'wrong qty', status: 'PENDING' }
        ],
        payments: [
            { paymentId: 'PAY1', customerId: 'C1', amount: 100, date: '2026-02-14', method: 'CASH' }
        ],
        bills: [
            { billId: 'B1', customerId: 'C1', month: '2026-02', totalQty: 10, amount: 600, paidAmount: 100, balance: 500, status: 'OPEN' }
        ],
        billingSnapshots: []
    };
    fs.writeFileSync(fixturePath, JSON.stringify(fixture, null, 2));

    const { canonical, report: mappingReport } = buildCanonicalSource(fixture, {
        sourceType: 'json',
        sourceLabel: fixturePath
    });
    fs.writeFileSync(canonicalPath, JSON.stringify(canonical, null, 2));
    fs.writeFileSync(mappingReportPath, JSON.stringify(mappingReport, null, 2));

    assert.ok(canonical.customers.every((row) => /^CUST_/.test(String(row.customerId))), 'Customer IDs should be canonicalized');
    assert.ok(canonical.subscriptions.every((row) => /^SUB_/.test(String(row.subId))), 'Subscription IDs should be canonicalized');
    assert.ok(canonical.requests.every((row) => /^(REQ|DSP)_/.test(String(row.requestId))), 'Request IDs should be canonicalized');
    assert.ok(mappingReport.idDomain.transformed.customer > 0, 'Customer IDs should show compatibility transforms');
    assert.ok(mappingReport.idDomain.transformed.subscription > 0, 'Subscription IDs should show compatibility transforms');
    assert.ok(mappingReport.idDomain.transformed.request > 0, 'Request IDs should show compatibility transforms');

    const runtimeReport = runMigration({
        input: canonicalPath,
        db: migrationDbPath,
        report: reconciliationPath,
        clear: true
    });
    assert.notStrictEqual(runtimeReport.status, 'FAIL', 'Phase 7 SQL migration should not fail');

    const report = JSON.parse(fs.readFileSync(reconciliationPath, 'utf8'));
    assert.notStrictEqual(report.status, 'FAIL', 'Reconciliation report should not fail');
    assert.strictEqual(report.hardFailures.length, 0, 'Hard failures should be zero');
    assert.strictEqual(report.idDomain.sqlInvalid.customer, 0, 'SQL customer ID domain invalid count should be 0');
    assert.strictEqual(report.idDomain.sqlInvalid.subscription, 0, 'SQL subscription ID domain invalid count should be 0');
    assert.strictEqual(report.idDomain.sqlInvalid.request, 0, 'SQL request ID domain invalid count should be 0');
    assert.strictEqual(report.billingConsistency.monthlyMismatches.length, 0, 'Billing monthly parity should match');
    assert.strictEqual(report.billingConsistency.missingSnapshotForBillRows, 0, 'Every bill should have a snapshot');
    assert.strictEqual(report.parityFailures.length, 0, 'Entity parity should be preserved');

    console.log('PASS: Phase 7 migration pipeline checks completed.');
}

main();
