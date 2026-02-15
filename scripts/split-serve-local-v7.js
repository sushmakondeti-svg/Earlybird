#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE_FILE = path.join(ROOT, 'backend', 'serve-local-v7.js');

const SPLIT_GROUPS = {
    tracking_delivery: {
        output: 'backend/routes/tracking-delivery-routes.js',
        registerName: 'registerTrackingDeliveryRoutes',
        routePrefixes: [
            '/api/tracking',
            '/api/routes',
            '/api/delivery/my-route',
            '/api/delivery/dashboard',
            '/api/delivery/duty-status',
            '/api/delivery/pending-bills',
            '/api/delivery/notifications',
            '/api/delivery/activity-log',
            '/api/deliveries/mark-all-done',
            '/api/deliveries/:id/qty',
            '/api/deliveries/cleanup'
        ],
        context: [
            'app',
            'db',
            'requireAdmin',
            'requireRoles',
            'appendScopedAreaCondition',
            'resolveScopedCustomer',
            'resolveScopedDelivery',
            'getScopedAreaIds'
        ]
    },
    suppliers: {
        output: 'backend/routes/suppliers-routes-v2.js',
        registerName: 'registerSuppliersRoutesV2',
        routePrefixes: [
            '/api/suppliers'
        ],
        context: [
            'app',
            'db',
            'requireAdmin',
            'requireRoles',
            'appendScopedAreaCondition',
            'getScopedAreaIds',
            'mapSupplierRow'
        ]
    },
    whatsapp: {
        output: 'backend/routes/whatsapp-routes-v2.js',
        registerName: 'registerWhatsappRoutesV2',
        routePrefixes: [
            '/api/whatsapp'
        ],
        context: [
            'app',
            'db',
            'requireAdmin',
            'requireRoles',
            'appendScopedAreaCondition'
        ]
    },
    subscription_templates: {
        output: 'backend/routes/subscription-template-routes.js',
        registerName: 'registerSubscriptionTemplateRoutes',
        routePrefixes: [
            '/api/subscription-templates'
        ],
        context: [
            'app',
            'db',
            'requireRoles',
            'getSubscriptionTemplateBundles',
            'hasTemplateItemPayload',
            'collectTemplateItemPayload',
            'normalizeTemplateItems',
            'toTemplateProductsJson',
            'getSubscriptionTemplateBundleById'
        ]
    }
};

function parseArgs(argv) {
    const args = {
        apply: false,
        force: false,
        groups: []
    };
    argv.forEach((arg) => {
        if (arg === '--apply') args.apply = true;
        else if (arg === '--force') args.force = true;
        else if (arg.startsWith('--group=')) {
            const list = arg.slice('--group='.length).split(',').map((x) => x.trim()).filter(Boolean);
            args.groups.push(...list);
        }
    });
    if (!args.groups.length) {
        args.groups = Object.keys(SPLIT_GROUPS);
    }
    return args;
}

function buildLineOffsets(source) {
    const offsets = [0];
    for (let i = 0; i < source.length; i++) {
        if (source[i] === '\n') offsets.push(i + 1);
    }
    return offsets;
}

function lineNumberAt(offsets, index) {
    let lo = 0;
    let hi = offsets.length - 1;
    while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        const val = offsets[mid];
        if (val <= index) lo = mid + 1;
        else hi = mid - 1;
    }
    return hi + 1;
}

function findCallEnd(source, openParenIndex) {
    let parenDepth = 0;
    let quote = null;
    let escape = false;
    let inLineComment = false;
    let inBlockComment = false;

    for (let i = openParenIndex; i < source.length; i++) {
        const ch = source[i];
        const next = source[i + 1];

        if (inLineComment) {
            if (ch === '\n') inLineComment = false;
            continue;
        }
        if (inBlockComment) {
            if (ch === '*' && next === '/') {
                inBlockComment = false;
                i++;
            }
            continue;
        }
        if (quote) {
            if (escape) {
                escape = false;
                continue;
            }
            if (ch === '\\') {
                escape = true;
                continue;
            }
            if (ch === quote) {
                quote = null;
            }
            continue;
        }

        if (ch === '/' && next === '/') {
            inLineComment = true;
            i++;
            continue;
        }
        if (ch === '/' && next === '*') {
            inBlockComment = true;
            i++;
            continue;
        }
        if (ch === '\'' || ch === '"' || ch === '`') {
            quote = ch;
            continue;
        }
        if (ch === '(') {
            parenDepth++;
            continue;
        }
        if (ch === ')') {
            parenDepth--;
            if (parenDepth === 0) {
                let end = i + 1;
                while (end < source.length && /\s/.test(source[end])) end++;
                if (source[end] === ';') end++;
                if (source[end] === '\r' && source[end + 1] === '\n') end += 2;
                else if (source[end] === '\n') end += 1;
                return end;
            }
        }
    }

    throw new Error(`Unable to find call end from index ${openParenIndex}`);
}

function collectRouteBlocks(source) {
    const offsets = buildLineOffsets(source);
    const routeRegex = /app\.(get|post|put|patch|delete)\(\s*(['"`])([^'"`]+)\2/gm;
    const blocks = [];
    let match;
    while ((match = routeRegex.exec(source)) !== null) {
        const start = match.index;
        const method = String(match[1]).toUpperCase();
        const routePath = String(match[3]);
        const openParenIndex = source.indexOf('(', start);
        const end = findCallEnd(source, openParenIndex);
        blocks.push({
            start,
            end,
            method,
            path: routePath,
            startLine: lineNumberAt(offsets, start),
            endLine: lineNumberAt(offsets, Math.max(start, end - 1)),
            text: source.slice(start, end)
        });
    }
    return blocks;
}

function matchesPrefix(routePath, prefixes) {
    return prefixes.some((prefix) => String(routePath || '').startsWith(String(prefix)));
}

function indentBlock(text, spaces = 4) {
    const pad = ' '.repeat(spaces);
    return text
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((line) => (line.length ? pad + line : line))
        .join('\n');
}

function buildModuleContent(groupSpec, blocks) {
    const contextLines = groupSpec.context.join(',\n    ');
    const body = blocks.map((block) => indentBlock(block.text.trimEnd(), 4)).join('\n\n');
    return `'use strict';

function ${groupSpec.registerName}({
    ${contextLines}
}) {
    if (!app) {
        throw new Error('${groupSpec.registerName} requires app');
    }

${body}
}

module.exports = { ${groupSpec.registerName} };
`;
}

function insertImport(source, importLine) {
    if (source.includes(importLine.trim())) return source;

    const importRegex = /const \{ register[A-Za-z0-9_]+Routes[^}]*\} = require\('\.\/routes\/[^']+'\);\r?\n/g;
    let lastMatch = null;
    let m;
    while ((m = importRegex.exec(source)) !== null) {
        lastMatch = m;
    }
    if (lastMatch) {
        return source.slice(0, lastMatch.index + lastMatch[0].length) + importLine + source.slice(lastMatch.index + lastMatch[0].length);
    }

    const lastRequireRegex = /^const .*require\(.*\);\r?\n/gm;
    let lastRequire = null;
    while ((m = lastRequireRegex.exec(source)) !== null) {
        lastRequire = m;
    }
    if (lastRequire) {
        return source.slice(0, lastRequire.index + lastRequire[0].length) + importLine + source.slice(lastRequire.index + lastRequire[0].length);
    }
    return importLine + source;
}

function insertRegisterCall(source, registerCallBlock) {
    if (source.includes(registerCallBlock.trim())) return source;
    const marker = 'registerSystemErrorRoutes({ app, db, requireAdmin });';
    const markerIndex = source.indexOf(marker);
    if (markerIndex >= 0) {
        return source.slice(0, markerIndex) + registerCallBlock + source.slice(markerIndex);
    }

    const moduleMarker = 'module.exports = { app };';
    const moduleIndex = source.indexOf(moduleMarker);
    if (moduleIndex >= 0) {
        return source.slice(0, moduleIndex) + registerCallBlock + source.slice(moduleIndex);
    }
    return source + '\n' + registerCallBlock;
}

function main() {
    const args = parseArgs(process.argv.slice(2));
    const source = fs.readFileSync(SOURCE_FILE, 'utf8');
    const routeBlocks = collectRouteBlocks(source);

    const selectedGroups = args.groups.map((groupName) => {
        const spec = SPLIT_GROUPS[groupName];
        if (!spec) {
            throw new Error(`Unknown group "${groupName}". Known groups: ${Object.keys(SPLIT_GROUPS).join(', ')}`);
        }
        return { name: groupName, spec };
    });

    const extraction = [];
    selectedGroups.forEach(({ name, spec }) => {
        const blocks = routeBlocks.filter((block) => matchesPrefix(block.path, spec.routePrefixes));
        extraction.push({ name, spec, blocks });
    });

    extraction.forEach((item) => {
        const lines = item.blocks.length
            ? `${item.blocks[0].startLine}-${item.blocks[item.blocks.length - 1].endLine}`
            : 'n/a';
        console.log(`[PLAN] ${item.name}: routes=${item.blocks.length} lines=${lines} output=${item.spec.output}`);
    });

    if (!args.apply) {
        console.log('Dry run only. Re-run with --apply to generate modules and patch backend/serve-local-v7.js');
        return;
    }

    const allBlocks = extraction.flatMap((item) => item.blocks.map((block) => ({
        ...block,
        groupName: item.name
    })));

    const seen = new Set();
    allBlocks.forEach((block) => {
        const key = `${block.start}:${block.end}`;
        if (seen.has(key)) {
            throw new Error(`Overlapping extraction block detected at lines ${block.startLine}-${block.endLine}`);
        }
        seen.add(key);
    });

    let nextSource = source;
    const sortedForRemoval = allBlocks.slice().sort((a, b) => b.start - a.start);
    sortedForRemoval.forEach((block) => {
        nextSource = nextSource.slice(0, block.start) + nextSource.slice(block.end);
    });

    extraction.forEach(({ name, spec, blocks }) => {
        if (!blocks.length) {
            console.log(`[SKIP] ${name}: no matching routes`);
            return;
        }

        const modulePath = path.join(ROOT, spec.output);
        if (fs.existsSync(modulePath) && !args.force) {
            throw new Error(`Refusing to overwrite existing module without --force: ${spec.output}`);
        }
        fs.mkdirSync(path.dirname(modulePath), { recursive: true });
        fs.writeFileSync(modulePath, buildModuleContent(spec, blocks), 'utf8');

        const importLine = `const { ${spec.registerName} } = require('./routes/${path.basename(spec.output)}');\n`;
        nextSource = insertImport(nextSource, importLine);

        const registerCall = `${spec.registerName}({\n    ${spec.context.join(',\n    ')}\n});\n\n`;
        nextSource = insertRegisterCall(nextSource, registerCall);
        console.log(`[WRITE] ${spec.output} (${blocks.length} routes)`);
    });

    fs.writeFileSync(SOURCE_FILE, nextSource, 'utf8');
    console.log('[DONE] Patched backend/serve-local-v7.js');
}

main();
