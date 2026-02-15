#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = __dirname;
const API_FILE = path.join(ROOT, 'frontend', 'public', 'js', 'api.js');
const SERVER_FILE = path.join(ROOT, 'backend', 'serve-local-v7.js');
const ROUTES_DIR = path.join(ROOT, 'backend', 'routes');

const ROUTE_REGEX = /app\.(get|post|put|delete|patch)\(\s*(['"`])([^'"`]+)\2/g;
const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'DELETE', 'PATCH']);
const API_INTERNAL_METHODS = new Set(['setToken', 'request', 'get', 'post', 'put', 'del']);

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
            const routePath = normalizePath(match[3]);
            if (!routePath.startsWith('/api/')) {
                match = ROUTE_REGEX.exec(source);
                continue;
            }

            routes.push({
                method,
                path: routePath,
                regex: routePathToRegex(routePath)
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
    } catch (_e) {
        // Best-effort capture: keep route calls even if method body throws after calling request().
    }

    const unique = new Map();
    for (const call of captured) {
        const method = call.method === 'DEL' ? 'DELETE' : call.method;
        if (!HTTP_METHODS.has(method)) continue;
        const pathValue = normalizeApiPath(call.path);
        const key = `${method} ${pathValue}`;
        if (!unique.has(key)) {
            unique.set(key, { method, path: pathValue });
        }
    }
    return Array.from(unique.values());
}

function main() {
    return run().catch((error) => {
        console.error('FAIL test-phase8-api-contract');
        console.error(error && error.stack ? error.stack : String(error));
        process.exitCode = 1;
    });
}

async function run() {
    const routes = parseBackendRoutes();
    const routesByMethod = new Map();
    for (const route of routes) {
        if (!routesByMethod.has(route.method)) routesByMethod.set(route.method, []);
        routesByMethod.get(route.method).push(route);
    }

    const api = loadApiObject();
    const apiMethodNames = Object.keys(api)
        .filter((name) => typeof api[name] === 'function' && !API_INTERNAL_METHODS.has(name))
        .sort((a, b) => a.localeCompare(b));

    const unresolvedMethods = [];
    const missingRoutes = [];
    let routeChecks = 0;

    for (const methodName of apiMethodNames) {
        const calls = await captureMethodRoutes(api, methodName);
        if (!calls.length) {
            unresolvedMethods.push(methodName);
            continue;
        }

        for (const call of calls) {
            routeChecks += 1;
            const candidates = routesByMethod.get(call.method) || [];
            const matched = candidates.some((route) => route.regex.test(call.path));
            if (matched) continue;

            missingRoutes.push({
                apiMethod: methodName,
                method: call.method,
                path: call.path
            });
        }
    }

    if (unresolvedMethods.length || missingRoutes.length) {
        console.error('FAIL test-phase8-api-contract');
        if (unresolvedMethods.length) {
            console.error(`- API methods with no captured route calls (${unresolvedMethods.length}):`);
            unresolvedMethods.forEach((name) => console.error(`  - ${name}`));
        }
        if (missingRoutes.length) {
            console.error(`- Missing backend route contracts (${missingRoutes.length}):`);
            missingRoutes.forEach((item) => {
                console.error(`  - ${item.apiMethod} -> ${item.method} ${item.path}`);
            });
        }
        process.exit(1);
    }

    console.log('PASS test-phase8-api-contract');
    console.log(`- API methods checked: ${apiMethodNames.length}`);
    console.log(`- Route contracts checked: ${routeChecks}`);
    console.log(`- Backend routes parsed: ${routes.length}`);
}

main();
