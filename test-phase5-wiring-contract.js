#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'frontend', 'public');
const API_FILE = path.join(PUBLIC_DIR, 'js', 'api.js');
const SERVER_FILE = path.join(ROOT, 'backend', 'serve-local-v7.js');
const ROUTES_DIR = path.join(ROOT, 'backend', 'routes');

const API_CALL_REGEX = /\bAPI\.([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
const KIRANA_BRIDGE_REGEX = /\bR\(\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g;
const ROUTE_REGEX = /app\.(get|post|put|delete|patch)\(\s*(['"`])([^'"`]+)\2/g;

function walkFiles(dir, ext, acc = []) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walkFiles(fullPath, ext, acc);
            continue;
        }
        if (entry.isFile() && fullPath.toLowerCase().endsWith(ext)) {
            acc.push(fullPath);
        }
    }
    return acc;
}

function toPosixPath(filePath) {
    return filePath.replace(/\\/g, '/');
}

function normalizePath(input) {
    let value = String(input || '').trim();
    if (!value) return '/';

    value = value.replace(/^https?:\/\/[^/]+/i, '');
    if (!value) value = '/';

    if (!value.startsWith('/')) value = '/' + value;

    const queryIndex = value.indexOf('?');
    if (queryIndex >= 0) value = value.slice(0, queryIndex);

    value = value.replace(/\/{2,}/g, '/');
    if (value.length > 1 && value.endsWith('/')) value = value.slice(0, -1);

    return value;
}

function normalizeApiPath(pathValue) {
    let value = normalizePath(pathValue);
    if (!value.startsWith('/api/')) {
        if (value === '/api') return value;
        value = '/api' + value;
    }
    return normalizePath(value);
}

function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function routePathToRegex(routePath) {
    const normalized = normalizePath(routePath);
    const segments = normalized.split('/');
    const pattern = segments.map((segment, index) => {
        if (index === 0) return '';
        if (segment.startsWith(':')) return '[^/]+';
        if (segment === '*') return '.*';
        if (segment.includes('*')) return escapeRegex(segment).replace(/\\\*/g, '[^/]*');
        return escapeRegex(segment);
    }).join('/');
    return new RegExp('^' + pattern + '$');
}

function collectHtmlUsage() {
    const htmlFiles = walkFiles(PUBLIC_DIR, '.html')
        .map((filePath) => ({
            abs: filePath,
            rel: toPosixPath(path.relative(ROOT, filePath))
        }))
        .sort((a, b) => a.rel.localeCompare(b.rel));

    const methodToFiles = new Map();
    const filesWithUsage = new Set();

    for (const file of htmlFiles) {
        const text = fs.readFileSync(file.abs, 'utf8');
        const methods = new Set();

        for (const regex of [API_CALL_REGEX, KIRANA_BRIDGE_REGEX]) {
            regex.lastIndex = 0;
            let match = regex.exec(text);
            while (match) {
                methods.add(match[1]);
                match = regex.exec(text);
            }
        }

        if (!methods.size) continue;
        filesWithUsage.add(file.rel);

        for (const methodName of methods) {
            if (!methodToFiles.has(methodName)) methodToFiles.set(methodName, new Set());
            methodToFiles.get(methodName).add(file.rel);
        }
    }

    return {
        htmlFiles: htmlFiles.map((f) => f.rel),
        filesWithUsage,
        methodToFiles
    };
}

function parseBackendRoutes() {
    const routes = [];
    const sourceFiles = [SERVER_FILE];
    if (fs.existsSync(ROUTES_DIR)) {
        sourceFiles.push(...walkFiles(ROUTES_DIR, '.js'));
    }

    for (const sourceFile of sourceFiles) {
        const source = fs.readFileSync(sourceFile, 'utf8');
        ROUTE_REGEX.lastIndex = 0;
        let match = ROUTE_REGEX.exec(source);
        while (match) {
            const method = match[1].toUpperCase();
            const pathValue = normalizePath(match[3]);
            if (!pathValue.startsWith('/api/')) {
                match = ROUTE_REGEX.exec(source);
                continue;
            }

            routes.push({
                method,
                path: pathValue,
                regex: routePathToRegex(pathValue)
            });

            match = ROUTE_REGEX.exec(source);
        }
    }

    return routes;
}

function loadApiObject() {
    const source = fs.readFileSync(API_FILE, 'utf8');
    const context = {
        console,
        URLSearchParams,
        encodeURIComponent,
        decodeURIComponent,
        setTimeout,
        clearTimeout,
        fetch: async () => ({ ok: true, json: async () => ({}) }),
        window: {
            location: {
                hostname: 'localhost'
            }
        }
    };

    vm.createContext(context);
    vm.runInContext(source, context, { filename: API_FILE });

    const api = context.window && context.window.API;
    if (!api || typeof api !== 'object') {
        throw new Error('Failed to load API object from frontend/public/js/api.js');
    }
    return api;
}

function buildDummyArgs(fn) {
    const argc = Number.isFinite(fn.length) ? fn.length : 0;
    return Array.from({ length: Math.max(0, argc) }, (_, i) => `arg${i + 1}`);
}

async function captureMethodRoutes(api, methodName) {
    const captured = [];

    api.request = async function request(method, routePath) {
        captured.push({
            method: String(method || 'GET').toUpperCase(),
            path: String(routePath || '')
        });
        return [];
    };
    api.get = function get(routePath) { return this.request('GET', routePath); };
    api.post = function post(routePath, body) { return this.request('POST', routePath, body); };
    api.put = function put(routePath, body) { return this.request('PUT', routePath, body); };
    api.del = function del(routePath) { return this.request('DELETE', routePath); };

    const fn = api[methodName];
    if (typeof fn !== 'function') return [];

    try {
        const result = fn.apply(api, buildDummyArgs(fn));
        await Promise.resolve(result);
    } catch (_) {
        // Ignore invocation errors; route capture is best-effort.
    }
    await Promise.resolve();

    const unique = new Map();
    for (const call of captured) {
        const method = call.method === 'DEL' ? 'DELETE' : call.method;
        if (!['GET', 'POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) continue;
        const apiPath = normalizeApiPath(call.path);
        const key = `${method} ${apiPath}`;
        if (!unique.has(key)) {
            unique.set(key, { method, path: apiPath });
        }
    }

    return Array.from(unique.values());
}

function getSortedArray(setValue) {
    return Array.from(setValue).sort((a, b) => a.localeCompare(b));
}

async function main() {
    const { htmlFiles, filesWithUsage, methodToFiles } = collectHtmlUsage();
    const routes = parseBackendRoutes();
    const api = loadApiObject();

    const routesByMethod = new Map();
    for (const route of routes) {
        if (!routesByMethod.has(route.method)) routesByMethod.set(route.method, []);
        routesByMethod.get(route.method).push(route);
    }

    const kiranaPath = 'frontend/public/kirana.html';
    const kiranaExists = htmlFiles.includes(kiranaPath);
    const kiranaCovered = Array.from(methodToFiles.values()).some((fileSet) => fileSet.has(kiranaPath));

    const missingApiMethods = [];
    const unresolvedMethods = [];
    const missingRouteChecks = [];

    const methodNames = Array.from(methodToFiles.keys()).sort((a, b) => a.localeCompare(b));
    let endpointChecks = 0;

    for (const methodName of methodNames) {
        const fn = api[methodName];
        const files = getSortedArray(methodToFiles.get(methodName));

        if (typeof fn !== 'function') {
            missingApiMethods.push({ methodName, files });
            continue;
        }

        const capturedRoutes = await captureMethodRoutes(api, methodName);
        if (!capturedRoutes.length) {
            unresolvedMethods.push({ methodName, files });
            continue;
        }

        for (const call of capturedRoutes) {
            endpointChecks += 1;
            const candidates = routesByMethod.get(call.method) || [];
            const match = candidates.find((route) => route.regex.test(call.path));
            if (match) continue;

            const altMethods = Array.from(new Set(
                routes
                    .filter((route) => route.regex.test(call.path))
                    .map((route) => route.method)
            )).sort((a, b) => a.localeCompare(b));

            missingRouteChecks.push({
                apiMethod: methodName,
                files,
                method: call.method,
                path: call.path,
                altMethods
            });
        }
    }

    const hasFailures =
        (kiranaExists && !kiranaCovered) ||
        missingApiMethods.length > 0 ||
        unresolvedMethods.length > 0 ||
        missingRouteChecks.length > 0;

    if (hasFailures) {
        console.error('FAIL test-phase5-wiring-contract');

        if (kiranaExists && !kiranaCovered) {
            console.error(`- Kirana coverage missing: ${kiranaPath} has no captured API usage.`);
        }

        if (missingApiMethods.length) {
            console.error(`- Missing API methods in frontend/public/js/api.js (${missingApiMethods.length}):`);
            for (const item of missingApiMethods) {
                console.error(`  - ${item.methodName} | files: ${item.files.join(', ')}`);
            }
        }

        if (unresolvedMethods.length) {
            console.error(`- API methods that produced no route calls (${unresolvedMethods.length}):`);
            for (const item of unresolvedMethods) {
                console.error(`  - ${item.methodName} | files: ${item.files.join(', ')}`);
            }
        }

        if (missingRouteChecks.length) {
            console.error(`- Missing backend route contracts (${missingRouteChecks.length}):`);
            for (const item of missingRouteChecks) {
                const alt = item.altMethods.length ? ` | other methods: ${item.altMethods.join('/')}` : '';
                console.error(`  - ${item.apiMethod} -> ${item.method} ${item.path}${alt} | files: ${item.files.join(', ')}`);
            }
        }

        process.exit(1);
    }

    console.log('PASS test-phase5-wiring-contract');
    console.log(`- HTML files scanned: ${htmlFiles.length}`);
    console.log(`- HTML files with API usage: ${filesWithUsage.size}`);
    console.log(`- API methods referenced by UI: ${methodNames.length}`);
    console.log(`- Endpoint contract checks: ${endpointChecks}`);
    if (kiranaExists) {
        console.log(`- Kirana page included: ${kiranaPath}`);
    }
}

main().catch((error) => {
    console.error('FAIL test-phase5-wiring-contract');
    console.error(error && error.stack ? error.stack : String(error));
    process.exit(1);
});
