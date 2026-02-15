#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = __dirname;
const API_FILE = path.join(ROOT, 'frontend', 'public', 'js', 'api.js');
const SERVER_FILE = path.join(ROOT, 'backend', 'serve-local-v7.js');
const ROUTES_DIR = path.join(ROOT, 'backend', 'routes');
const FUNCTIONS_INDEX_FILE = path.join(ROOT, 'functions', 'index.js');
const FUNCTIONS_WHATSAPP_FILE = path.join(ROOT, 'functions', 'routes', 'whatsapp.js');

const ROUTE_REGEX = /app\.(get|post|put|delete|patch)\(\s*(['"`])([^'"`]+)\2/g;
const WHATSAPP_API_METHODS = [
    'getWaTemplates',
    'sendWaMessage',
    'sendWhatsAppMessage',
    'sendWhatsAppMedia',
    'sendDeliveryNotification',
    'sendPaymentConfirmation',
    'sendOverdueReminder',
    'bulkSendBills',
    'createWhatsAppTemplate',
    'deleteWhatsAppTemplate',
    'getTemplateStatus',
    'updateWhatsAppTemplate',
    'getWhatsAppNotifications'
];
const REQUIRED_CORE_ROUTES = [
    'GET /api/whatsapp/templates',
    'POST /api/whatsapp/send',
    'GET /api/whatsapp/stats'
];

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

async function main() {
    const routes = parseBackendRoutes();
    const routesByMethod = new Map();
    for (const route of routes) {
        if (!routesByMethod.has(route.method)) routesByMethod.set(route.method, []);
        routesByMethod.get(route.method).push(route);
    }
    const routeSet = new Set(routes.map((route) => `${route.method} ${route.path}`));

    const failures = [];

    for (const required of REQUIRED_CORE_ROUTES) {
        if (!routeSet.has(required)) {
            failures.push(`Missing core SQL WhatsApp route: ${required}`);
        }
    }

    const api = loadApiObject();
    let endpointChecks = 0;

    for (const methodName of WHATSAPP_API_METHODS) {
        const fn = api[methodName];
        if (typeof fn !== 'function') {
            failures.push(`Missing API method in frontend/public/js/api.js: ${methodName}`);
            continue;
        }

        const calls = await captureMethodRoutes(api, methodName);
        if (!calls.length) {
            failures.push(`API method produced no route call: ${methodName}`);
            continue;
        }

        for (const call of calls) {
            endpointChecks += 1;
            if (!call.path.startsWith('/api/whatsapp/')) {
                failures.push(`${methodName} resolved to non-whatsapp path: ${call.method} ${call.path}`);
                continue;
            }

            const candidates = routesByMethod.get(call.method) || [];
            const matched = candidates.some((route) => route.regex.test(call.path));
            if (!matched) {
                failures.push(`No SQL backend route for ${methodName}: ${call.method} ${call.path}`);
            }
        }
    }

    const functionsIndexSource = fs.readFileSync(FUNCTIONS_INDEX_FILE, 'utf8');
    if (/app\.use\(\s*['"`]\/api\/whatsapp/.test(functionsIndexSource)) {
        failures.push('functions/index.js mounts /api/whatsapp (dual-stack drift)');
    }

    const functionsWhatsappSource = fs.readFileSync(FUNCTIONS_WHATSAPP_FILE, 'utf8');
    if (/\brequire\(\s*['"]axios['"]\s*\)/.test(functionsWhatsappSource)) {
        failures.push('functions/routes/whatsapp.js still requires axios');
    }
    if (!/DEPRECATED/i.test(functionsWhatsappSource)) {
        failures.push('functions/routes/whatsapp.js missing explicit deprecation marker');
    }

    if (failures.length) {
        console.error('FAIL test-phase6-whatsapp-contract');
        failures.forEach((failure) => console.error(`- ${failure}`));
        process.exit(1);
    }

    console.log('PASS test-phase6-whatsapp-contract');
    console.log(`- WhatsApp API methods checked: ${WHATSAPP_API_METHODS.length}`);
    console.log(`- Endpoint contract checks: ${endpointChecks}`);
    console.log('- Canonical path lock: functions /api/whatsapp not mounted');
}

main().catch((error) => {
    console.error('FAIL test-phase6-whatsapp-contract');
    console.error(error && error.stack ? error.stack : String(error));
    process.exit(1);
});
