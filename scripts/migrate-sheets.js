#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { normalizeSourceData } = require('./phase7-normalize');

const CSV_ENTITY_MAP = {
    areas: 'areas',
    products: 'products',
    users: 'users',
    customers: 'customers',
    subscriptions: 'subscriptions',
    dailydeliveries: 'deliveries',
    deliveries: 'deliveries',
    calendaroverrides: 'calendarOverrides',
    changerequests: 'changeRequests',
    requests: 'requests',
    payments: 'payments',
    monthlybills: 'bills',
    bills: 'bills',
    billingsnapshots: 'billingSnapshots'
};

function normalizeToken(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '');
}

function parseArgs(argv) {
    const args = {
        inputDir: path.join(__dirname, 'data'),
        inputJson: '',
        output: path.resolve(__dirname, '..', 'data', 'phase7-canonical-source.json'),
        report: path.resolve(__dirname, '..', 'data', 'reports', 'phase7-sheet-mapping-report.json')
    };

    for (let i = 0; i < argv.length; i += 1) {
        const arg = String(argv[i] || '');
        const next = String(argv[i + 1] || '');
        if (arg === '--input-dir' && next) {
            args.inputDir = path.resolve(next);
            i += 1;
        } else if (arg === '--input-json' && next) {
            args.inputJson = path.resolve(next);
            i += 1;
        } else if (arg === '--output' && next) {
            args.output = path.resolve(next);
            i += 1;
        } else if (arg === '--report' && next) {
            args.report = path.resolve(next);
            i += 1;
        }
    }
    return args;
}

function parseCsv(filePath) {
    const content = fs.readFileSync(filePath, 'utf8');
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < content.length; i += 1) {
        const ch = content[i];
        const next = content[i + 1];

        if (ch === '"') {
            if (inQuotes && next === '"') {
                cell += '"';
                i += 1;
            } else {
                inQuotes = !inQuotes;
            }
            continue;
        }

        if (ch === ',' && !inQuotes) {
            row.push(cell);
            cell = '';
            continue;
        }

        if ((ch === '\n' || ch === '\r') && !inQuotes) {
            if (ch === '\r' && next === '\n') i += 1;
            row.push(cell);
            cell = '';
            const hasAnyValue = row.some((value) => String(value || '').trim() !== '');
            if (hasAnyValue) rows.push(row);
            row = [];
            continue;
        }

        cell += ch;
    }

    if (cell.length || row.length) {
        row.push(cell);
        const hasAnyValue = row.some((value) => String(value || '').trim() !== '');
        if (hasAnyValue) rows.push(row);
    }

    if (rows.length < 2) return [];
    const headers = rows[0].map((h, idx) => {
        const clean = String(h || '').replace(/^\uFEFF/, '').trim();
        return clean || `col_${idx + 1}`;
    });

    return rows.slice(1).map((values) => {
        const out = {};
        headers.forEach((header, idx) => {
            out[header] = String(values[idx] || '').trim();
        });
        return out;
    });
}

function readJson(filePath) {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
}

function ensureDirForFile(filePath) {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function loadRawFromCsvDirectory(inputDir) {
    const files = fs.readdirSync(inputDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.csv'))
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b));

    const raw = {
        areas: [],
        products: [],
        users: [],
        customers: [],
        subscriptions: [],
        deliveries: [],
        calendarOverrides: [],
        changeRequests: [],
        requests: [],
        payments: [],
        bills: [],
        billingSnapshots: []
    };

    const fileMap = [];
    files.forEach((name) => {
        const base = normalizeToken(path.basename(name, '.csv'));
        const entity = CSV_ENTITY_MAP[base];
        const fullPath = path.join(inputDir, name);
        const rows = parseCsv(fullPath);
        if (!entity) {
            fileMap.push({ file: name, entity: 'SKIPPED', rows: rows.length });
            return;
        }
        raw[entity] = raw[entity].concat(rows);
        fileMap.push({ file: name, entity, rows: rows.length });
    });

    return { raw, fileMap, files };
}

function buildCanonicalSource(rawSource, options = {}) {
    return normalizeSourceData(rawSource, options);
}

function runCli(argv = process.argv.slice(2)) {
    const args = parseArgs(argv);
    let rawSource = {};
    let fileMap = [];
    let inputMode = 'csv';

    if (args.inputJson) {
        inputMode = 'json';
        rawSource = readJson(args.inputJson);
    } else {
        const loaded = loadRawFromCsvDirectory(args.inputDir);
        rawSource = loaded.raw;
        fileMap = loaded.fileMap;
    }

    const { canonical, report } = buildCanonicalSource(rawSource, {
        sourceType: inputMode === 'json' ? 'json' : 'sheets-csv',
        sourceLabel: inputMode === 'json' ? args.inputJson : args.inputDir
    });

    const mappingReport = {
        ...report,
        generatedBy: 'scripts/migrate-sheets.js',
        mode: inputMode,
        outputFile: args.output,
        inputJson: inputMode === 'json' ? args.inputJson : null,
        inputDir: inputMode === 'csv' ? args.inputDir : null,
        files: fileMap
    };

    ensureDirForFile(args.output);
    ensureDirForFile(args.report);
    fs.writeFileSync(args.output, JSON.stringify(canonical, null, 2));
    fs.writeFileSync(args.report, JSON.stringify(mappingReport, null, 2));

    console.log('PASS phase7-migrate-sheets');
    console.log(`- Mode: ${inputMode}`);
    console.log(`- Canonical output: ${args.output}`);
    console.log(`- Mapping report: ${args.report}`);
    console.log(`- Customers: ${canonical.customers.length}`);
    console.log(`- Subscriptions: ${canonical.subscriptions.length}`);
    console.log(`- Requests: ${canonical.requests.length}`);
    console.log(`- Bills: ${canonical.bills.length}`);
    console.log(`- Billing snapshots: ${canonical.billingSnapshots.length}`);
}

if (require.main === module) {
    try {
        runCli();
    } catch (error) {
        console.error('FAIL phase7-migrate-sheets');
        console.error(error && error.stack ? error.stack : String(error));
        process.exit(1);
    }
}

module.exports = {
    parseCsv,
    buildCanonicalSource,
    runCli
};
