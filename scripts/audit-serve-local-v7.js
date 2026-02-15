#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE_FILE = path.join(ROOT, 'backend', 'serve-local-v7.js');
const REPORT_JSON = path.join(ROOT, 'data', 'reports', 'serve-local-v7-audit.json');
const REPORT_MD = path.join(ROOT, 'docs', 'SERVE_LOCAL_V7_AUDIT.md');

function readSource() {
    return fs.readFileSync(SOURCE_FILE, 'utf8');
}

function collectFunctions(lines) {
    const rows = [];
    const fnDecl = /^\s*(async\s+)?function\s+([A-Za-z0-9_]+)\s*\(/;
    const arrowDecl = /^\s*(?:const|let|var)\s+([A-Za-z0-9_]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/;

    lines.forEach((line, idx) => {
        let m = line.match(fnDecl);
        if (m) {
            rows.push({
                line: idx + 1,
                name: String(m[2]),
                type: m[1] ? 'async function' : 'function'
            });
            return;
        }
        m = line.match(arrowDecl);
        if (m) {
            rows.push({
                line: idx + 1,
                name: String(m[1]),
                type: 'arrow function'
            });
        }
    });

    return rows;
}

function collectRoutes(lines) {
    const rows = [];
    const routeRegex = /app\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/;
    lines.forEach((line, idx) => {
        const m = line.match(routeRegex);
        if (!m) return;
        const method = String(m[1] || '').toUpperCase();
        const routePath = String(m[2] || '');
        const normalized = routePath.startsWith('/api/')
            ? routePath.slice('/api/'.length)
            : routePath.replace(/^\//, '');
        const topGroup = normalized.split('/')[0] || 'root';
        rows.push({
            line: idx + 1,
            method,
            path: routePath,
            topGroup
        });
    });
    return rows;
}

function buildSplitCandidates(routes) {
    const bucket = new Map();
    routes.forEach((route) => {
        const key = route.topGroup;
        if (!bucket.has(key)) bucket.set(key, []);
        bucket.get(key).push(route);
    });

    const candidates = [];
    for (const [topGroup, rows] of bucket.entries()) {
        if (rows.length < 4) continue;
        const sorted = rows.slice().sort((a, b) => a.line - b.line);
        candidates.push({
            group: topGroup,
            routes: rows.length,
            firstLine: sorted[0].line,
            lastLine: sorted[sorted.length - 1].line,
            proposedModule: `backend/routes/${topGroup}-routes.js`
        });
    }

    return candidates.sort((a, b) => b.routes - a.routes);
}

function toMarkdown(report) {
    const fnRows = report.functions
        .map((f) => `|${f.name}|${f.type}|${f.line}|`)
        .join('\n');
    const routeRows = report.routes
        .map((r) => `|${r.method}|${r.path}|${r.topGroup}|${r.line}|`)
        .join('\n');
    const splitRows = report.splitCandidates
        .map((s) => `|${s.group}|${s.routes}|${s.firstLine}|${s.lastLine}|${s.proposedModule}|`)
        .join('\n');

    return `# serve-local-v7 Audit

Generated: ${report.generatedAt}
Source: \`backend/serve-local-v7.js\`
Total lines: ${report.totalLines}
Function declarations: ${report.functions.length}
Route declarations: ${report.routes.length}

## Split Candidates

|Group|Routes|First Line|Last Line|Proposed Module|
|---|---:|---:|---:|---|
${splitRows || '|none|0|0|0|n/a|'}

## Functions (Name + Line)

|Name|Type|Line|
|---|---|---:|
${fnRows || '|none|n/a|0|'}

## Routes (Method + Path + Line)

|Method|Path|Top Group|Line|
|---|---|---|---:|
${routeRows || '|none|n/a|n/a|0|'}
`;
}

function main() {
    const source = readSource();
    const lines = source.split(/\r?\n/);
    const functions = collectFunctions(lines);
    const routes = collectRoutes(lines);
    const splitCandidates = buildSplitCandidates(routes);

    const report = {
        generatedAt: new Date().toISOString(),
        source: 'backend/serve-local-v7.js',
        totalLines: lines.length,
        functions,
        routes,
        splitCandidates
    };

    fs.mkdirSync(path.dirname(REPORT_JSON), { recursive: true });
    fs.mkdirSync(path.dirname(REPORT_MD), { recursive: true });
    fs.writeFileSync(REPORT_JSON, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    fs.writeFileSync(REPORT_MD, toMarkdown(report), 'utf8');

    console.log('PASS audit-serve-local-v7');
    console.log(`- Functions: ${functions.length}`);
    console.log(`- Routes: ${routes.length}`);
    console.log(`- JSON: ${path.relative(ROOT, REPORT_JSON)}`);
    console.log(`- Markdown: ${path.relative(ROOT, REPORT_MD)}`);
}

main();

