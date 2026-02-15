const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const fs = require('fs');
const path = require('path');
const admin = require('firebase-admin');
const { db, initDb } = require('./database');
const ScopedDb = require('./scoped-db');
const { runDailyGeneration, generateDeliveriesForDate } = require('./generation');
const { createBillingService } = require('./services/billing-service');
const { createSubscriptionService } = require('./services/subscription-service');
const { createDeliveryService } = require('./services/delivery-service');
const { createReconciliationService } = require('./services/reconciliation-service');
const { createMonthLockService } = require('./services/month-lock-service');
const { createScopedQueryUtils } = require('./services/scoped-query-utils');
const { normalizeStringList, normalizeCustomerPreferencesPatch } = require('./services/validation-utils');
const { sendError } = require('./services/error-normalizer');
const { resolveCorsAllowlist } = require('./services/cors-allowlist');
const { createPortalSessionService } = require('./services/portal-session-service');
const { parseJwt, hydrateUserFromPayload } = require('./services/auth-runtime-utils');
const { createTenantContextService } = require('./services/tenant-context-service');
const { createOutboxService } = require('./services/outbox-service');
const { createLedgerService } = require('./services/ledger-service');
const { createSagaOrchestratorService } = require('./services/saga-orchestrator-service');
const { createOutboxWorkerService } = require('./services/outbox-worker-service');
const { createCsrfProtectionService } = require('./services/csrf-protection');
const { createResponseCacheService } = require('./services/response-cache-service');
const {
    createCorrelationMiddleware,
    createRateLimitMiddleware,
    createMutationValidationMiddleware,
    createBodyParserErrorMiddleware,
    sendApiError
} = require('./services/api-hardening');
const { createImportFingerprint } = require('./services/import-fingerprint');
const { createIdGenerator } = require('./services/id-generator');
const { registerSystemErrorRoutes } = require('./routes/system-error-routes');
const { registerFallbackRoutes } = require('./routes/fallback-routes');
const { registerImportExportRoutes } = require('./routes/import-export-routes');
const { registerTriggerRoutes } = require('./routes/trigger-routes');
const { registerReconciliationRoutes } = require('./routes/reconciliation-routes');
const { registerSmartImportRoutes } = require('./routes/smart-import-routes');
const { registerAttendanceRoutes } = require('./routes/attendance-routes');
const { registerAlertsRoutes } = require('./routes/alerts-routes');
const { registerAnalyticsRoutes } = require('./routes/analytics-routes');
const { registerRequestsRoutes } = require('./routes/requests-routes');
const { registerQrRoutes } = require('./routes/qr-routes');
const { registerBackupAdminRoutes } = require('./routes/backup-admin-routes');
const { registerSubscriptionTemplateRoutes } = require('./routes/subscription-template-routes.js');
const { registerSuppliersRoutesV2 } = require('./routes/suppliers-routes-v2.js');
const { registerWhatsappRoutesV2 } = require('./routes/whatsapp-routes-v2.js');
const { registerTrackingDeliveryRoutes } = require('./routes/tracking-delivery-routes.js');
const { registerCustomerSelfServiceRoutes } = require('./routes/customer-self-service-routes.js');
const {
    createScheduler,
    DEFAULT_TRIGGER_TIMEZONE,
    DEFAULT_TRIGGER_SCHEDULES,
    isValidCronExpression
} = require('./scheduler');
const { isFuzzyMatch } = require('./utils');
const ROOT_DIR = path.resolve(__dirname, '..');
const FRONTEND_PUBLIC_DIR = path.join(ROOT_DIR, 'frontend', 'public');
const DATA_DIR = path.join(ROOT_DIR, 'data');

const app = express();

// Health Check (Must be before all middleware to avoid DB locks)
app.get('/health', (req, res) => res.status(200).send('OK'));
app.get('/api/health', (req, res) => res.status(200).send('OK'));

const correlationMiddleware = createCorrelationMiddleware();
const rateLimitMiddleware = createRateLimitMiddleware();
const mutationValidationMiddleware = createMutationValidationMiddleware();
const bodyParserErrorMiddleware = createBodyParserErrorMiddleware();
const corsAllowlist = resolveCorsAllowlist();
const tenantContextService = createTenantContextService();
const {
    attachTenantContext,
    defaultTenantId
} = tenantContextService;
app.use(correlationMiddleware);
app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false
}));
app.use(cors({
    origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (corsAllowlist.has(origin)) return callback(null, true);
        return callback(null, false);
    },
    credentials: true
}));
app.use(express.json({ limit: process.env.EARLYBIRD_API_JSON_LIMIT || '512kb' }));
app.use(bodyParserErrorMiddleware);
app.use(attachTenantContext);
// Serve static files from 'public' directory
app.use(express.static(FRONTEND_PUBLIC_DIR));

// Initialize DB on startup
initDb();
const monthLockService = createMonthLockService({ db });
const idGenerator = createIdGenerator(db);
const outboxService = createOutboxService({ db });
const sagaOrchestratorService = createSagaOrchestratorService({ db, defaultTenantId });
const outboxEventHandlers = sagaOrchestratorService.getHandlers();
const outboxWorkerService = createOutboxWorkerService({
    outboxService,
    handlers: outboxEventHandlers
});
const ledgerService = createLedgerService({ db, outboxService });
const billingService = createBillingService({ db, monthLockService, ledgerService });
const subscriptionService = createSubscriptionService({ db });
const deliveryService = createDeliveryService({
    db,
    runGenerationForDate: generateDeliveriesForDate
});
const reconciliationService = createReconciliationService({ db, monthLockService, ledgerService, outboxService });
const scopedQueryUtils = createScopedQueryUtils({ db });
const {
    getScopedAreaIds,
    buildAreaScopeCondition,
    appendScopedAreaCondition,
    resolveScopedCustomer,
    resolveScopedSubscription,
    resolveScopedDelivery,
    resolveScopedAlert
} = scopedQueryUtils;

let firebaseAuthReady = false;
try {
    if (!admin.apps.length) admin.initializeApp();
    firebaseAuthReady = true;
} catch (e) {
    console.warn('[AUTH] Firebase Admin init failed, secure token verification unavailable:', e.message);
}

const allowInsecureDevJwt =
    process.env.ALLOW_INSECURE_DEV_JWT === '1';
const portalSessionService = createPortalSessionService();
const { createPortalSessionToken, requirePortalSession } = portalSessionService;

// Middleware: Authenticate
async function authenticate(req, res, next) {
    const authHeader = req.headers.authorization;
    req.authMeta = { mode: 'guest' };

    if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        let payload = null;

        if (firebaseAuthReady) {
            try {
                payload = await admin.auth().verifyIdToken(token);
                req.authMeta.mode = 'firebase_verified';
            } catch (e) {
                if (!allowInsecureDevJwt) {
                    return res.status(401).json({ error: 'Invalid token' });
                }
                payload = parseJwt(token);
                req.authMeta.mode = 'dev_insecure_jwt';
            }
        } else if (allowInsecureDevJwt) {
            payload = parseJwt(token);
            req.authMeta.mode = 'dev_insecure_jwt';
        }

        const user = hydrateUserFromPayload(payload, db);
        if (user) {
            req.user = user;
        }
    }

    // Default guest role if no token
    if (!req.user) req.user = { role: 'GUEST' };

    // Attach Scoped DB instance
    req.db = new ScopedDb(req.user, { tenantId: req.tenantId || defaultTenantId });
    next();
}

app.use(authenticate); // Apply globally
app.use(rateLimitMiddleware);

const responseCacheService = createResponseCacheService({
    enabled: process.env.ENABLE_API_RESPONSE_CACHE !== '0',
    defaultTtlMs: Number(process.env.EARLYBIRD_API_CACHE_TTL_MS || 15000),
    maxEntries: Number(process.env.EARLYBIRD_API_CACHE_MAX_ENTRIES || 500),
    pathRules: [
        { pathRegex: /^\/api\/mastersheet\/grid$/, ttlMs: 8000 },
        { pathRegex: /^\/api\/mastersheet\/summary$/, ttlMs: 8000 },
        { pathRegex: /^\/api\/analytics(\/|$)/, ttlMs: 15000 },
        { pathRegex: /^\/api\/deliveries\/summary$/, ttlMs: 8000 },
        { pathRegex: /^\/api\/billing$/, ttlMs: 8000 },
        { pathRegex: /^\/api\/reconciliation\/(summary|recent)$/, ttlMs: 12000 },
        { pathRegex: /^\/api\/customers$/, ttlMs: 5000 }
    ]
});
app.use(responseCacheService.invalidateOnMutationMiddleware);
app.use(responseCacheService.readMiddleware);

// Middleware: Require Admin
const requireAdmin = (req, res, next) => {
    if (!req.user || req.user.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Unauthorized: Admin access required' });
    }
    next();
};

const requireAuth = (req, res, next) => {
    if (!req.user || !req.user.email || req.user.role === 'GUEST') {
        return res.status(401).json({ error: 'Authentication required' });
    }
    next();
};

const requireRoles = (roles) => (req, res, next) => {
    const role = String(req.user?.role || '').toUpperCase();
    const allowed = new Set((roles || []).map(r => String(r).toUpperCase()));
    if (!allowed.has(role)) {
        return res.status(403).json({ error: `Unauthorized: roles allowed = ${Array.from(allowed).join(', ')}` });
    }
    next();
};

function resolveAccessibleCustomerForPreferences(req, customerId) {
    const role = String(req.user?.role || '').toUpperCase();
    const externalCustomerId = String(customerId || '').trim();
    if (!externalCustomerId) return null;

    if (role === 'CUSTOMER') {
        const identity = String(req.user?.email || '').toLowerCase().trim();
        if (!identity) return null;
        return db.prepare(`
            SELECT id, customer_id as customerId
            FROM customers
            WHERE customer_id = ?
              AND (
                lower(COALESCE(email, '')) = ?
                OR COALESCE(mobile, '') = ?
              )
            LIMIT 1
        `).get(externalCustomerId, identity, identity);
    }

    return resolveScopedCustomer(req, externalCustomerId);
}

function mapCustomerPreferencesRow(row, customerId) {
    let allergies = [];
    let preferredProducts = [];
    try { allergies = row?.allergies_json ? JSON.parse(row.allergies_json) : []; } catch (_e) { allergies = []; }
    try { preferredProducts = row?.preferred_products_json ? JSON.parse(row.preferred_products_json) : []; } catch (_e) { preferredProducts = []; }

    return {
        customerId: String(customerId || ''),
        familySize: row?.family_size === null || row?.family_size === undefined ? null : Number(row.family_size),
        dietType: row?.diet_type ? String(row.diet_type).toUpperCase() : null,
        allergies: normalizeStringList(allergies),
        tasteNotes: row?.taste_notes ? String(row.taste_notes) : '',
        preferredShift: row?.preferred_shift ? String(row.preferred_shift).toUpperCase() : null,
        preferredProducts: normalizeStringList(preferredProducts),
        updatedBy: row?.updated_by || null,
        createdAt: row?.created_at || null,
        updatedAt: row?.updated_at || null
    };
}

const PUBLIC_MUTATION_ALLOWLIST = [
    /^\/api\/portal\/login$/,
    /^\/api\/portal\/order$/,
    /^\/api\/portal\/request$/,
    /^\/api\/webhooks\/payments$/
];
const csrfProtectionService = createCsrfProtectionService({
    publicMutationAllowlist: PUBLIC_MUTATION_ALLOWLIST
});
const {
    csrfProtectionMiddleware,
    csrfTokenHandler
} = csrfProtectionService;

app.use((req, res, next) => {
    if (!req.path.startsWith('/api')) return next();
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();

    if (PUBLIC_MUTATION_ALLOWLIST.some((rule) => rule.test(req.path))) {
        return next();
    }

    if (!req.user || req.user.role === 'GUEST' || !req.user.email) {
        return res.status(401).json({ error: 'Authentication required for write operations' });
    }
    next();
});

app.use(csrfProtectionMiddleware);
app.use(mutationValidationMiddleware);

function inferAuditEntity(pathname) {
    const p = String(pathname || '');
    if (p.includes('/customers')) return 'customer';
    if (p.includes('/subscriptions')) return 'subscription';
    if (p.includes('/deliveries')) return 'delivery';
    if (p.includes('/billing')) return 'billing';
    if (p.includes('/payments')) return 'payment';
    if (p.includes('/areas')) return 'area';
    if (p.includes('/products')) return 'product';
    if (p.includes('/users')) return 'user';
    if (p.includes('/suppliers')) return 'supplier';
    if (p.includes('/requests')) return 'request';
    if (p.includes('/whatsapp')) return 'whatsapp';
    if (p.includes('/backup')) return 'backup';
    if (p.includes('/config')) return 'config';
    if (p.includes('/portal')) return 'portal';
    return 'system';
}

app.use((req, res, next) => {
    if (!req.path.startsWith('/api')) return next();
    if (!['POST', 'PUT', 'DELETE'].includes(req.method)) return next();

    const payload = req.body || {};
    const entity = inferAuditEntity(req.path);
    const entityId =
        req.params?.id ||
        payload.customerId ||
        payload.subId ||
        payload.deliveryId ||
        payload.requestId ||
        payload.templateId ||
        null;

    res.on('finish', () => {
        if (res.statusCode >= 400) return;
        try {
            const auditId = `AUD${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            db.prepare(`
                INSERT INTO audit_log (
                    audit_id, tenant_id, user_email, user_role, method, path, correlation_id, entity, entity_id, payload_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            `).run(
                auditId,
                req.tenantId || defaultTenantId,
                req.user?.email || null,
                req.user?.role || 'GUEST',
                req.method,
                req.path,
                req.correlationId || null,
                entity,
                entityId ? String(entityId) : null,
                JSON.stringify(payload || {})
            );
        } catch (e) {
            console.error('[AUDIT] Failed to persist audit log:', e.message);
        }
    });
    next();
});


// AUTH: Session
app.get('/api/auth/session', (req, res) => {
    if (!req.user || req.user.role === 'GUEST' || !req.user.email) {
        return res.status(401).json({ user: null, role: 'GUEST' });
    }
    res.json({ user: req.user, role: req.user.role });
});

app.get('/api/auth/csrf-token', requireAuth, (req, res) => {
    csrfTokenHandler(req, res);
});

app.get('/api/auth/user-map', requireAdmin, (req, res) => {
    try {
        const rows = db.prepare('SELECT email, role FROM users WHERE active = 1').all();
        const map = {};
        rows.forEach(u => { map[u.email] = u.role; });
        res.json(map);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/auth/check-role', requireAuth, (req, res) => {
    const { role } = req.body;
    if (!req.user) return res.json({ allowed: false });
    const allowed = req.user.role === 'ADMIN' || req.user.role === role;
    res.json({ allowed });
});

// [REMOVED] Duplicate check-permission stub


app.post('/api/auth/invalidate-cache', requireAdmin, (req, res) => {
    res.json({ success: true });
});

app.get('/api/health', (req, res) => {
    try {
        const stats = {
            status: 'OK',
            uptime: Math.round(process.uptime()),
            memory: process.memoryUsage(),
            db: {
                customers: db.prepare('SELECT COUNT(*) as count FROM customers').get().count,
                deliveries: db.prepare('SELECT COUNT(*) as count FROM deliveries').get().count,
                subscriptions: db.prepare('SELECT COUNT(*) as count FROM subscriptions').get().count,
                bills: db.prepare('SELECT COUNT(*) as count FROM bills').get().count,
                payments: db.prepare('SELECT COUNT(*) as count FROM payments').get().count,
            },
            outbox: outboxService.getStats(),
            saga: sagaOrchestratorService.getStats(),
            outboxWorker: outboxWorkerService.status(),
            timestamp: new Date().toISOString()
        };
        res.json(stats);
    } catch (e) {
        res.status(500).json({ status: 'ERROR', error: e.message });
    }
});

app.get('/api/admin/outbox/stats', requireAdmin, (req, res) => {
    try {
        const stats = outboxService.getStats();
        res.json({
            success: true,
            tenantId: req.tenantId || defaultTenantId,
            worker: outboxWorkerService.status(),
            saga: sagaOrchestratorService.getStats(),
            ...stats
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/admin/cache/stats', requireAdmin, (req, res) => {
    try {
        res.json({
            success: true,
            tenantId: req.tenantId || defaultTenantId,
            cache: responseCacheService.getStats()
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/admin/cache/clear', requireAdmin, (req, res) => {
    try {
        const reason = String(req.body?.reason || `manual:${req.user?.email || 'admin'}`);
        const result = responseCacheService.clear(reason);
        res.json({
            success: true,
            tenantId: req.tenantId || defaultTenantId,
            ...result
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/admin/outbox/process', requireAdmin, (req, res) => {
    try {
        const limit = Number(req.body?.limit || 100);
        const result = outboxService.processPending({
            limit,
            workerId: outboxWorkerService.status().workerId,
            handlers: outboxEventHandlers
        });
        res.json({
            success: true,
            tenantId: req.tenantId || defaultTenantId,
            ...result
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/admin/outbox/worker', requireAdmin, (req, res) => {
    try {
        res.json({
            success: true,
            tenantId: req.tenantId || defaultTenantId,
            worker: outboxWorkerService.status(),
            outbox: outboxService.getStats(),
            saga: sagaOrchestratorService.getStats()
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/admin/outbox/worker/run', requireAdmin, (req, res) => {
    try {
        const source = String(req.body?.source || 'admin_manual');
        const result = outboxWorkerService.runOnce(source);
        res.json({
            success: true,
            tenantId: req.tenantId || defaultTenantId,
            result
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/admin/sagas', requireAdmin, (req, res) => {
    try {
        const limit = Number(req.query?.limit || 50);
        res.json({
            success: true,
            tenantId: req.tenantId || defaultTenantId,
            stats: sagaOrchestratorService.getStats(),
            recent: sagaOrchestratorService.listRecent(limit)
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.use((req, res, next) => {
    const role = String(req.user?.role || 'GUEST');
    const actor = String(req.user?.email || req.ip || 'anonymous');
    const tenant = String(req.tenantId || defaultTenantId);
    console.log(
        `[REQ] id=${req.correlationId || '-'} method=${req.method} path=${req.url} tenant=${tenant} role=${role} actor=${actor}`
    );
    next();
});
const PORT = 5016;

// 7. WHATSAPP INTEGRATION (Moved to Top)


const SQLITE_DB_FILE = path.join(DATA_DIR, 'earlybird.db');
const SQL_BACKUP_DIR = path.join(DATA_DIR, 'backups');
const LOG_DIR = path.join(DATA_DIR, 'logs');
fs.mkdirSync(LOG_DIR, { recursive: true });
const LOG_FILE = path.join(LOG_DIR, 'debug.log');

console.log("LOG FILE PATH:", LOG_FILE);


function log(msg) {
    const line = `[${new Date().toISOString()}] ${msg}\n`;
    console.log(msg);
    fs.appendFile(LOG_FILE, line, (err) => {
        if (err) {
            console.error('[LOG] Failed to append debug log:', err.message);
        }
    });
}

app.use((req, res, next) => {
    log(`[REQUEST] ${req.method} ${req.url}`);
    next();
});

// ═══════════════════════════════════════════════════════════════
function mapSupplierRow(row) {
    const status = String(row.status || 'ACTIVE').toUpperCase();
    return {
        supplierId: row.supplierId,
        name: row.name || '',
        mobile: row.mobile || '',
        address: row.address || '',
        products: row.products || '',
        paymentTerms: row.paymentTerms || 'COD',
        status,
        active: status === 'ACTIVE' ? 'YES' : 'NO',
        createdAt: row.createdAt,
        createdOn: row.createdAt
    };
}

// 6. SUPPLIERS (Moved to Top)





// 1. GRID 
app.get('/api/mastersheet/grid', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const month = req.query.month || new Date().toISOString().slice(0, 7);
        const gridData = req.db.getGridData(month, req.query);
        res.json(gridData);
    } catch (e) {
        console.error('Grid Fetch Error:', e);
        res.status(500).json({ error: 'Failed to fetch grid data' });
    }
});

app.get('/api/mastersheet/summary', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const month = req.query.month || new Date().toISOString().slice(0, 7);
        const summary = req.db.getGridSummary(month);
        res.json(summary);
    } catch (e) {
        console.error('Summary Fetch Error:', e);
        res.status(500).json({ error: 'Failed to fetch summary data' });
    }
});

app.put('/api/mastersheet/cell', requireAdmin, (req, res) => {
    try {
        const { customerId, date, qty, productId, subscriptionId } = req.body;
        const parsedQty = parseFloat(qty);
        const today = new Date().toISOString().slice(0, 10);
        if (!customerId || !date || !Number.isFinite(parsedQty)) {
            return res.status(400).json({ error: 'customerId, date, and numeric qty are required' });
        }

        const subConditions = [
            's.customer_id = (SELECT id FROM customers WHERE customer_id = ?)',
            "s.status IN ('ACTIVE','PAUSED')"
        ];
        const subValues = [customerId];

        if (subscriptionId) {
            subConditions.push('s.sub_id = ?');
            subValues.push(String(subscriptionId));
        } else if (productId) {
            subConditions.push('p.product_id = ?');
            subValues.push(String(productId));
        }

        const sub = db.prepare(`
            SELECT s.id, s.sub_id, p.product_id as productId
            FROM subscriptions s
            JOIN products p ON s.product_id = p.id
            WHERE ${subConditions.join(' AND ')}
            ORDER BY s.id ASC
            LIMIT 1
        `).get(...subValues);
        if (!sub) return res.status(404).json({ error: 'Active subscription not found' });

        if (date > today) {
            // Future date -> Create/Update Override
            req.db.setOverride(sub.sub_id, date, parsedQty === 0 ? 'SKIP' : 'QTY_CHANGE', parsedQty);
        } else {
            // Past/Today -> Create/Update Delivery
            const existing = db.prepare('SELECT id FROM deliveries WHERE sub_id = ? AND date = ?').get(sub.id, date);
            if (existing) {
                db.prepare('UPDATE deliveries SET qty = ?, status = ? WHERE id = ?')
                    .run(parsedQty, parsedQty > 0 ? 'DONE' : 'SKIPPED', existing.id);
            } else {
                db.prepare(`
                    INSERT INTO deliveries (sub_id, customer_id, product_id, shift, date, qty, status)
                    VALUES (?, (SELECT customer_id FROM subscriptions WHERE id = ?), (SELECT product_id FROM subscriptions WHERE id = ?), (SELECT shift FROM subscriptions WHERE id = ?), ?, ?, ?)
                `).run(sub.id, sub.id, sub.id, sub.id, date, parsedQty, parsedQty > 0 ? 'DONE' : 'SKIPPED');
            }
        }
        res.json({ success: true, subscriptionId: sub.sub_id, productId: sub.productId });
    } catch (e) {
        console.error('Cell Update Error:', e);
        res.status(500).json({ error: 'Failed to update cell' });
    }
});

// Helper: Generic Search
function applySearch(items, fields, query) {
    if (!query) return items;
    const q = query.toLowerCase();
    return items.filter(item =>
        fields.some(f => (item[f] || '').toString().toLowerCase().includes(q))
    );
}

// 2. CUSTOMERS
app.get('/api/customers', (req, res) => {
    try {
        const result = req.db.getCustomers(req.query);
        res.json(result);
    } catch (e) {
        console.error('Customer Fetch Error:', e);
        res.status(500).json({ error: 'Failed to fetch customers' });
    }
});

// 1.6 OVERDUE CUSTOMERS (must be before /:id)
app.get('/api/customers/overdue', (req, res) => {
    try {
        const result = req.db.getOverdueCustomers();
        res.json(result);
    } catch (e) {
        console.error('Overdue Fetch Error:', e);
        res.status(500).json({ error: 'Failed to fetch overdue customers' });
    }
});

app.get('/api/customers/:id', requireAuth, (req, res) => {
    try {
        const role = String(req.user?.role || '').toUpperCase();
        const email = String(req.user?.email || '').toLowerCase();
        const scopedCustomer = resolveScopedCustomer(req, req.params.id);
        if (!scopedCustomer) return res.status(404).json({ error: 'Not found' });

        const conditions = ['c.id = ?'];
        const values = [scopedCustomer.id];

        if (role === 'DELIVERY') {
            conditions.push('lower(du.email) = ?');
            values.push(email);
        } else if (role === 'MARKETING') {
            conditions.push('lower(c.marketing_by) = ?');
            values.push(email);
        }

        const customer = db.prepare(`
            SELECT
                c.id as customerPk,
                c.customer_id as customerId,
                c.name,
                c.mobile,
                c.address,
                a.area_id as areaId,
                c.sub_area as subArea,
                du.email as deliveryUserId,
                c.marketing_by as marketingBy,
                c.payment_mode as paymentMode,
                c.status,
                COALESCE(c.prev_balance, 0) as prevBalance,
                COALESCE(c.balance, 0) as balance,
                c.lat,
                c.lng,
                c.house_photo_url as housePhotoUrl,
                c.email,
                c.created_at as createdAt,
                c.updated_at as updatedAt
            FROM customers c
            LEFT JOIN areas a ON c.area_id = a.id
            LEFT JOIN users du ON c.delivery_user_id = du.id
            WHERE ${conditions.join(' AND ')}
            LIMIT 1
        `).get(...values);

        if (!customer) return res.status(404).json({ error: 'Not found' });

        const subscriptions = db.prepare(`
            SELECT
                s.sub_id as subId,
                c.customer_id as customerId,
                p.product_id as productId,
                s.default_qty as qty,
                s.schedule_type as pattern,
                s.schedule_json as schedule,
                s.shift,
                s.status,
                s.start_date as startDate,
                s.price
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
            WHERE c.id = ?
            ORDER BY s.id DESC
        `).all(scopedCustomer.id).map(s => ({
            ...s,
            qty: Number(s.qty || 0),
            price: Number(s.price || 0)
        }));

        res.json({
            ...customer,
            prevBalance: Number(customer.prevBalance || 0),
            balance: Number(customer.balance || 0),
            lat: customer.lat === null ? null : Number(customer.lat),
            lng: customer.lng === null ? null : Number(customer.lng),
            subscriptions
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/customers', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const result = req.db.createCustomer(req.body);
        res.json(result);
    } catch (e) {
        console.error('Create Customer Error:', e);
        res.status(500).json({ error: 'Failed to create customer: ' + e.message });
    }
});

// 1.4 UPDATE CUSTOMER
app.put('/api/customers/:id', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const role = String(req.user?.role || '').toUpperCase();
        const email = String(req.user?.email || '').toLowerCase();
        const accessConditions = ['c.customer_id = ?'];
        const accessValues = [String(req.params.id)];

        if (role === 'MARKETING') {
            accessConditions.push('lower(c.marketing_by) = ?');
            accessValues.push(email);
        }

        const existing = db.prepare(`
            SELECT c.id
            FROM customers c
            LEFT JOIN users du ON c.delivery_user_id = du.id
            WHERE ${accessConditions.join(' AND ')}
            LIMIT 1
        `).get(...accessValues);
        if (!existing) return res.status(404).json({ error: 'Not found' });

        const sets = [];
        const values = [];
        const body = req.body || {};

        if (body.name !== undefined) { sets.push('name = ?'); values.push(String(body.name || '').trim()); }
        if (body.mobile !== undefined) { sets.push('mobile = ?'); values.push(String(body.mobile || '').trim()); }
        if (body.address !== undefined) { sets.push('address = ?'); values.push(String(body.address || '').trim()); }
        if (body.subArea !== undefined) { sets.push('sub_area = ?'); values.push(body.subArea ? String(body.subArea).trim() : null); }
        if (body.marketingBy !== undefined) { sets.push('marketing_by = ?'); values.push(body.marketingBy ? String(body.marketingBy).toLowerCase() : null); }
        if (body.paymentMode !== undefined) { sets.push('payment_mode = ?'); values.push(body.paymentMode ? String(body.paymentMode).toUpperCase() : null); }
        if (body.status !== undefined) { sets.push('status = ?'); values.push(body.status ? String(body.status).toUpperCase() : 'ACTIVE'); }
        if (body.prevBalance !== undefined || body.initialBalance !== undefined) {
            sets.push('prev_balance = ?');
            values.push(Number(body.prevBalance ?? body.initialBalance ?? 0));
        }
        if (body.balance !== undefined) { sets.push('balance = ?'); values.push(Number(body.balance || 0)); }
        if (body.lat !== undefined) { sets.push('lat = ?'); values.push(body.lat === null ? null : Number(body.lat)); }
        if (body.lng !== undefined) { sets.push('lng = ?'); values.push(body.lng === null ? null : Number(body.lng)); }
        if (body.housePhotoUrl !== undefined) { sets.push('house_photo_url = ?'); values.push(body.housePhotoUrl ? String(body.housePhotoUrl) : null); }
        if (body.email !== undefined) { sets.push('email = ?'); values.push(body.email ? String(body.email).toLowerCase() : null); }

        if (body.areaId !== undefined) {
            let areaPk = null;
            if (body.areaId) {
                const area = db.prepare('SELECT id FROM areas WHERE area_id = ?').get(String(body.areaId));
                if (!area) return res.status(400).json({ error: 'Invalid areaId' });
                areaPk = area.id;
            }
            sets.push('area_id = ?');
            values.push(areaPk);
        }

        if (body.deliveryUserId !== undefined) {
            let deliveryPk = null;
            if (body.deliveryUserId) {
                const duser = db.prepare(`
                    SELECT id
                    FROM users
                    WHERE email = ? OR uid = ?
                    LIMIT 1
                `).get(String(body.deliveryUserId), String(body.deliveryUserId));
                if (!duser) return res.status(400).json({ error: 'Invalid deliveryUserId' });
                deliveryPk = duser.id;
            }
            sets.push('delivery_user_id = ?');
            values.push(deliveryPk);
        }

        if (!sets.length) {
            return res.status(400).json({ error: 'No valid fields to update' });
        }

        if (body.subArea !== undefined && body.subArea) {
            const explicitAreaPk = body.areaId
                ? (db.prepare('SELECT id FROM areas WHERE area_id = ?').get(String(body.areaId))?.id || null)
                : null;
            const currentAreaPk = db.prepare('SELECT area_id as areaPk FROM customers WHERE id = ?').get(existing.id)?.areaPk || null;
            const effectiveAreaPk = explicitAreaPk || currentAreaPk;
            if (effectiveAreaPk) {
                const effectiveAreaId = db.prepare('SELECT area_id FROM areas WHERE id = ?').get(effectiveAreaPk)?.area_id || null;
                if (effectiveAreaId) {
                    ensureSubAreaRecord(effectiveAreaPk, effectiveAreaId, String(body.subArea).trim());
                }
            }
        }

        sets.push('updated_at = CURRENT_TIMESTAMP');
        values.push(existing.id);
        db.prepare(`UPDATE customers SET ${sets.join(', ')} WHERE id = ?`).run(...values);

        const updated = db.prepare(`
            SELECT
                c.customer_id as customerId,
                c.name,
                c.mobile,
                c.address,
                a.area_id as areaId,
                c.sub_area as subArea,
                du.email as deliveryUserId,
                c.marketing_by as marketingBy,
                c.payment_mode as paymentMode,
                c.status,
                COALESCE(c.prev_balance, 0) as prevBalance,
                COALESCE(c.balance, 0) as balance,
                c.lat,
                c.lng,
                c.house_photo_url as housePhotoUrl,
                c.email,
                c.created_at as createdAt,
                c.updated_at as updatedAt
            FROM customers c
            LEFT JOIN areas a ON c.area_id = a.id
            LEFT JOIN users du ON c.delivery_user_id = du.id
            WHERE c.id = ?
        `).get(existing.id);

        res.json({
            ...updated,
            prevBalance: Number(updated.prevBalance || 0),
            balance: Number(updated.balance || 0),
            lat: updated.lat === null ? null : Number(updated.lat),
            lng: updated.lng === null ? null : Number(updated.lng)
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 1.5 DELETE CUSTOMER
app.delete('/api/customers/:id', requireAdmin, (req, res) => {
    try {
        const customer = db.prepare('SELECT id FROM customers WHERE customer_id = ?').get(String(req.params.id));
        if (!customer) return res.status(404).json({ error: 'Not found' });

        const tx = db.transaction((customerPk) => {
            db.prepare('DELETE FROM requests WHERE customer_id = ?').run(customerPk);
            db.prepare('DELETE FROM change_requests WHERE customer_id = ?').run(customerPk);
            db.prepare('DELETE FROM portal_orders WHERE customer_id = ?').run(customerPk);
            db.prepare('DELETE FROM customers WHERE id = ?').run(customerPk);
        });
        tx(customer.id);

        res.json({ success: true, message: 'Customer and related data deleted' });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});



// 1.7 CUSTOMER LEDGER
app.get('/api/customers/:id/ledger', async (req, res) => {
    try {
        const payments = req.db.getCustomerLedger(req.params.id);
        res.json(payments);
    } catch (e) {
        console.error('Ledger Fetch Error:', e);
        res.status(500).json({ error: 'Failed to fetch ledger' });
    }
});

// 1.8 SAVE CUSTOMER LOCATION
app.put('/api/customers/:id/location', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY']), (req, res) => {
    try {
        const customer = resolveScopedCustomer(req, req.params.id);
        if (!customer) return res.status(404).json({ error: 'Not found' });

        const info = db.prepare(`
            UPDATE customers
            SET lat = ?, lng = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(
            req.body.lat === null ? null : Number(req.body.lat),
            req.body.lng === null ? null : Number(req.body.lng),
            customer.id
        );
        if (!info.changes) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true, productId });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 2.5 SUBSCRIPTIONS
app.get('/api/subscriptions', requireAuth, (req, res) => {
    try {
        const rows = subscriptionService.listSubscriptions({
            query: req.query,
            applyScope: (conditions) => appendScopedAreaCondition(req, conditions, 'c.area_id')
        });
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/subscriptions', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const result = req.db.addSubscription(req.body);
        res.json(result);
    } catch (e) {
        console.error('Subscription Create Error:', e);
        res.status(500).json({ error: e.message });
    }
});

app.put('/api/subscriptions/:id/status', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const result = req.db.changeSubscriptionStatus(req.params.id, req.body.status, req.body.reason);
        res.json(result);
    } catch (e) {
        console.error('Sub Status Error:', e);
        res.status(500).json({ error: e.message });
    }
});

// 2.6 UPDATE SUBSCRIPTION (Qty/Product)
app.put('/api/subscriptions/:id', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const sub = resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Subscription not found' });
        const updated = subscriptionService.updateSubscription({
            subPk: sub.id,
            body: req.body
        });
        res.json(updated);
    } catch (e) {
        sendError(res, e);
    }
});

// 2.7 SUBSCRIPTION TEMPLATES
const DEFAULT_SUBSCRIPTION_TEMPLATES = [
    {
        id: 'T1',
        templateId: 'T1',
        name: 'Daily 1L',
        description: '',
        productId: 'P1',
        qty: 1,
        pattern: 'DAILY',
        items: [{ productId: 'P1', productName: 'P1', defaultQty: 1, shift: 'MORNING', pattern: 'DAILY', sortOrder: 0 }]
    },
    {
        id: 'T2',
        templateId: 'T2',
        name: 'Alternate Day 500ml',
        description: '',
        productId: 'P2',
        qty: 0.5,
        pattern: 'ALTERNATE',
        items: [{ productId: 'P2', productName: 'P2', defaultQty: 0.5, shift: 'MORNING', pattern: 'ALTERNATE', sortOrder: 0 }]
    },
    {
        id: 'T3',
        templateId: 'T3',
        name: 'Weekend Only 1L',
        description: '',
        productId: 'P1',
        qty: 1,
        pattern: 'WEEKEND',
        items: [{ productId: 'P1', productName: 'P1', defaultQty: 1, shift: 'MORNING', pattern: 'WEEKEND', sortOrder: 0 }]
    }
];

function parseProductsJson(payload) {
    if (payload === undefined || payload === null || payload === '') return [];
    if (Array.isArray(payload)) return payload;
    if (typeof payload === 'string') {
        try {
            const parsed = JSON.parse(payload);
            return Array.isArray(parsed) ? parsed : [];
        } catch (_e) {
            const err = new Error('productsJson must be valid JSON array');
            err.statusCode = 400;
            throw err;
        }
    }
    return [];
}

function hasTemplateItemPayload(body = {}) {
    return body.items !== undefined
        || body.products !== undefined
        || body.productsJson !== undefined
        || body.productId !== undefined
        || body.qty !== undefined
        || body.pattern !== undefined
        || body.shift !== undefined;
}

function collectTemplateItemPayload(body = {}) {
    const items = [];
    if (Array.isArray(body.items)) items.push(...body.items);
    if (Array.isArray(body.products)) items.push(...body.products);
    items.push(...parseProductsJson(body.productsJson));

    if (!items.length && hasTemplateItemPayload(body)) {
        items.push({
            productId: body.productId,
            defaultQty: body.defaultQty !== undefined ? body.defaultQty : body.qty,
            qty: body.qty,
            pattern: body.pattern,
            shift: body.shift
        });
    }
    return items;
}

function normalizeTemplateItems(rawItems = []) {
    if (!Array.isArray(rawItems) || !rawItems.length) return [];
    return rawItems.map((raw, idx) => {
        const productId = String(raw?.productId || raw?.id || '').trim();
        if (!productId) {
            const err = new Error(`items[${idx}].productId is required`);
            err.statusCode = 400;
            throw err;
        }
        const prod = db.prepare(`
            SELECT id, product_id as productId, name
            FROM products
            WHERE product_id = ?
            LIMIT 1
        `).get(productId);
        if (!prod) {
            const err = new Error(`Invalid productId: ${productId}`);
            err.statusCode = 400;
            throw err;
        }

        const qtyRaw = raw?.defaultQty ?? raw?.qty ?? raw?.quantity ?? 1;
        const defaultQty = Number(qtyRaw);
        if (!Number.isFinite(defaultQty) || defaultQty <= 0) {
            const err = new Error(`items[${idx}].defaultQty must be a positive number`);
            err.statusCode = 400;
            throw err;
        }

        const shift = String(raw?.shift || 'MORNING').toUpperCase();
        const pattern = String(raw?.pattern || raw?.schedule || 'DAILY').toUpperCase();
        const sortOrderRaw = Number(raw?.sortOrder);
        const sortOrder = Number.isInteger(sortOrderRaw) ? sortOrderRaw : idx;

        return {
            productPk: prod.id,
            productId: prod.productId,
            productName: prod.name || prod.productId,
            defaultQty,
            shift,
            pattern,
            sortOrder
        };
    });
}

function toTemplateProductsJson(items = []) {
    return JSON.stringify(items.map((item) => ({
        productId: item.productId,
        productName: item.productName || item.productId,
        defaultQty: Number(item.defaultQty || 0),
        shift: String(item.shift || 'MORNING').toUpperCase(),
        pattern: String(item.pattern || 'DAILY').toUpperCase()
    })));
}

function getSubscriptionTemplateBundles() {
    const templates = db.prepare(`
        SELECT
            st.id as templatePk,
            st.template_id as templateId,
            st.name,
            COALESCE(st.description, '') as description,
            COALESCE(p.product_id, st.product_ref) as legacyProductId,
            st.qty as legacyQty,
            st.pattern as legacyPattern,
            st.created_at as createdAt,
            st.updated_at as updatedAt
        FROM subscription_templates st
        LEFT JOIN products p ON st.product_id = p.id
        ORDER BY datetime(st.created_at) DESC, st.id DESC
    `).all();

    if (!templates.length) {
        return DEFAULT_SUBSCRIPTION_TEMPLATES.map((tpl) => ({
            ...tpl,
            productsJson: toTemplateProductsJson(tpl.items),
            createdAt: null,
            updatedAt: null
        }));
    }

    const templatePkList = templates.map((t) => Number(t.templatePk)).filter((n) => Number.isInteger(n) && n > 0);
    const inClause = templatePkList.join(',');
    const itemRows = templatePkList.length
        ? db.prepare(`
            SELECT
                ti.template_pk as templatePk,
                COALESCE(p.product_id, ti.product_ref) as productId,
                COALESCE(p.name, ti.product_ref, '') as productName,
                ti.default_qty as defaultQty,
                ti.shift,
                ti.pattern,
                ti.sort_order as sortOrder
            FROM subscription_template_items ti
            LEFT JOIN products p ON ti.product_id = p.id
            WHERE ti.template_pk IN (${inClause})
            ORDER BY ti.template_pk ASC, ti.sort_order ASC, ti.id ASC
        `).all()
        : [];

    const byTemplatePk = new Map();
    itemRows.forEach((row) => {
        const key = Number(row.templatePk);
        if (!byTemplatePk.has(key)) byTemplatePk.set(key, []);
        byTemplatePk.get(key).push({
            productId: row.productId || null,
            productName: row.productName || row.productId || '',
            defaultQty: Number(row.defaultQty || 0),
            shift: String(row.shift || 'MORNING').toUpperCase(),
            pattern: String(row.pattern || 'DAILY').toUpperCase(),
            sortOrder: Number(row.sortOrder || 0)
        });
    });

    return templates.map((tpl) => {
        const templatePk = Number(tpl.templatePk);
        const items = byTemplatePk.get(templatePk) || [];
        const fallbackProductId = tpl.legacyProductId ? String(tpl.legacyProductId) : null;
        if (!items.length && fallbackProductId) {
            items.push({
                productId: fallbackProductId,
                productName: fallbackProductId,
                defaultQty: Number(tpl.legacyQty || 0),
                shift: 'MORNING',
                pattern: String(tpl.legacyPattern || 'DAILY').toUpperCase(),
                sortOrder: 0
            });
        }

        const first = items[0] || null;
        return {
            id: tpl.templateId,
            templateId: tpl.templateId,
            name: tpl.name,
            description: tpl.description || '',
            productId: first ? first.productId : fallbackProductId,
            qty: first ? Number(first.defaultQty || 0) : Number(tpl.legacyQty || 0),
            pattern: first ? String(first.pattern || 'DAILY').toUpperCase() : String(tpl.legacyPattern || 'DAILY').toUpperCase(),
            items,
            productsJson: toTemplateProductsJson(items),
            createdAt: tpl.createdAt,
            updatedAt: tpl.updatedAt
        };
    });
}

function getSubscriptionTemplateBundleById(templateId) {
    const target = String(templateId || '').trim();
    if (!target) return null;
    const bundles = getSubscriptionTemplateBundles();
    return bundles.find((b) => String(b.templateId) === target || String(b.id) === target) || null;
}

app.get('/api/subscriptions/templates', (req, res) => {
    try {
        res.json(getSubscriptionTemplateBundles());
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/subscriptions/templates/apply', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const { customerId, templateId } = req.body || {};
        if (!customerId || !templateId) {
            return res.status(400).json({ error: 'customerId and templateId are required' });
        }

        const tmpl = getSubscriptionTemplateBundleById(templateId);
        if (!tmpl || !Array.isArray(tmpl.items) || !tmpl.items.length) {
            return res.status(404).json({ error: 'Template not found' });
        }

        const customer = resolveScopedCustomer(req, String(customerId));
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        const created = [];
        const applyTx = db.transaction((items) => {
            items.forEach((item, idx) => {
                const product = db.prepare('SELECT id FROM products WHERE product_id = ?').get(String(item.productId));
                if (!product) {
                    const err = new Error(`Template product not found in products master: ${item.productId}`);
                    err.statusCode = 400;
                    throw err;
                }

                const subId = idGenerator.nextSubscriptionId();
                const qty = Number(item.defaultQty || 0);
                const pattern = String(item.pattern || 'DAILY').toUpperCase();
                const shift = String(item.shift || 'MORNING').toUpperCase();

                db.prepare(`
                    INSERT INTO subscriptions (
                        sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json, shift, status, start_date
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)
                `).run(
                    subId,
                    customer.id,
                    product.id,
                    qty,
                    pattern,
                    null,
                    shift,
                    new Date().toISOString().slice(0, 10)
                );

                created.push({
                    subId,
                    productId: String(item.productId),
                    qty,
                    pattern,
                    shift,
                    status: 'ACTIVE'
                });
            });
        });
        applyTx(tmpl.items);

        const first = created[0] || {};
        res.json({
            success: true,
            customerId: String(customerId),
            templateId: String(tmpl.templateId),
            createdCount: created.length,
            createdSubscriptions: created,
            subId: first.subId || null,
            productId: first.productId || null,
            qty: Number(first.qty || 0),
            pattern: first.pattern || 'DAILY',
            status: first.status || 'ACTIVE'
        });
    } catch (e) {
        res.status(e.statusCode || 500).json({ error: e.message });
    }
});

// 3. COMMON
app.get('/api/products', (req, res) => {
    try {
        const products = db.prepare('SELECT * FROM products').all();
        res.json(products.map(p => ({ ...p, productId: p.product_id })));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/products/active', (req, res) => {
    try {
        const products = db.prepare(`
            SELECT *
            FROM products
            WHERE upper(COALESCE(status, 'ACTIVE')) = 'ACTIVE'
            ORDER BY name ASC
        `).all();
        res.json(products.map(p => ({ ...p, productId: p.product_id })));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

function normalizeSubAreaList(input) {
    const raw = Array.isArray(input)
        ? input
        : String(input || '').split(/[\n,]/g);
    const out = [];
    const seen = new Set();
    raw.forEach((item) => {
        const value = String(item || '').trim();
        if (!value) return;
        const key = value.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        out.push(value);
    });
    return out;
}

function ensureSubAreaRecord(areaPk, areaId, name) {
    const normalized = String(name || '').trim();
    if (!areaPk || !normalized) return null;

    const existing = db.prepare(`
        SELECT sub_area_id as subAreaId, name
        FROM sub_areas
        WHERE area_id = ?
          AND lower(name) = lower(?)
        LIMIT 1
    `).get(areaPk, normalized);
    if (existing) return { subAreaId: existing.subAreaId, name: existing.name };

    let subAreaId = idGenerator.nextSubAreaId();
    while (db.prepare('SELECT id FROM sub_areas WHERE sub_area_id = ?').get(subAreaId)) {
        subAreaId = idGenerator.nextSubAreaId();
    }

    db.prepare(`
        INSERT INTO sub_areas (sub_area_id, area_id, name, created_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    `).run(subAreaId, areaPk, normalized);

    return { subAreaId, name: normalized };
}

function syncAreaSubAreas(areaPk, areaId, rawSubAreas) {
    if (rawSubAreas === undefined) return;
    const desired = normalizeSubAreaList(rawSubAreas);
    const desiredSet = new Set(desired.map((s) => s.toLowerCase()));
    const existing = db.prepare(`
        SELECT id, sub_area_id as subAreaId, name
        FROM sub_areas
        WHERE area_id = ?
        ORDER BY name ASC
    `).all(areaPk);

    // Remove stale sub-areas for this area.
    existing.forEach((row) => {
        if (!desiredSet.has(String(row.name || '').toLowerCase())) {
            db.prepare('DELETE FROM sub_areas WHERE id = ?').run(row.id);
        }
    });

    // Upsert desired sub-areas.
    desired.forEach((name) => ensureSubAreaRecord(areaPk, areaId, name));
}

app.get('/api/areas', requireRoles(['ADMIN', 'DELIVERY', 'MARKETING']), (req, res) => {
    try {
        const areaIds = getScopedAreaIds(req);
        let query = 'SELECT * FROM areas';
        if (Array.isArray(areaIds)) {
            if (!areaIds.length) return res.json([]);
            query += ` WHERE id IN (${areaIds.join(',')})`;
        }
        const areas = db.prepare(query).all();
        const areaPks = areas.map((a) => a.id);
        const byArea = new Map();
        if (areaPks.length) {
            const subRows = db.prepare(`
                SELECT area_id as areaPk, sub_area_id as subAreaId, name
                FROM sub_areas
                WHERE area_id IN (${areaPks.join(',')})
                ORDER BY name ASC
            `).all();
            subRows.forEach((row) => {
                if (!byArea.has(row.areaPk)) byArea.set(row.areaPk, []);
                byArea.get(row.areaPk).push({
                    subAreaId: row.subAreaId,
                    name: row.name
                });
            });
        }
        res.json(areas.map(a => {
            const items = byArea.get(a.id) || [];
            return {
                ...a,
                areaId: a.area_id,
                subAreas: items.map((it) => it.name),
                subAreaItems: items
            };
        }));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
app.get('/api/users', requireAdmin, (req, res) => {
    try {
        const users = db.prepare(`
            SELECT uid, email, role, active
            FROM users
            ORDER BY email ASC
        `).all().map(u => ({
            ...u,
            status: u.active ? 'ACTIVE' : 'INACTIVE'
        }));
        res.json(users);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/users/me', requireAuth, (req, res) => {
    try {
        const email = String(req.user?.email || '').toLowerCase();
        const row = db.prepare(`
            SELECT uid, email, name, role, active
            FROM users
            WHERE lower(email) = ?
            LIMIT 1
        `).get(email);

        const merged = {
            uid: row?.uid || req.user?.uid || null,
            email: row?.email || req.user?.email || null,
            name: row?.name || req.user?.name || '',
            role: String(row?.role || req.user?.role || 'CUSTOMER').toUpperCase(),
            active: row ? !!row.active : true
        };
        res.json({
            ...merged,
            status: merged.active ? 'ACTIVE' : 'INACTIVE'
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/users/role', requireAuth, (req, res) => {
    try {
        const email = String(req.user?.email || '').toLowerCase();
        const row = db.prepare('SELECT role FROM users WHERE lower(email) = ? LIMIT 1').get(email);
        const role = String(row?.role || req.user?.role || 'CUSTOMER').toUpperCase();
        res.json({ role });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
app.get('/api/config', requireAdmin, (req, res) => {
    try {
        const rows = db.prepare('SELECT key, value FROM config').all();
        const cfg = {};
        rows.forEach(r => {
            try {
                cfg[r.key] = r.value ? JSON.parse(r.value) : null;
            } catch (_e) {
                cfg[r.key] = r.value;
            }
        });
        res.json(cfg);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// CONFIG: saveAllConfig compatibility (bulk key-value upsert)
app.put('/api/config', requireAdmin, (req, res) => {
    try {
        const payload = (req.body && typeof req.body === 'object' && !Array.isArray(req.body))
            ? req.body
            : {};
        const entries = Object.entries(payload).filter(([key]) => String(key || '').trim().length > 0);
        const upsert = db.prepare(`
            INSERT INTO config (key, value, updated_at)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(key) DO UPDATE SET
                value = excluded.value,
                updated_at = CURRENT_TIMESTAMP
        `);
        const tx = db.transaction((rows) => {
            rows.forEach(([key, value]) => {
                const textValue = typeof value === 'string' ? value : JSON.stringify(value);
                upsert.run(String(key), textValue);
            });
        });
        tx(entries);
        res.json({ success: true, updated: entries.length });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 3.1 REAL ANALYTICS
app.get('/api/analytics', (req, res) => {
    try {
        const monthStr = req.query.month || new Date().toISOString().slice(0, 7);
        const todayStr = req.query.date || new Date().toISOString().slice(0, 10);

        const customerConditions = [];
        appendScopedAreaCondition(req, customerConditions, 'c.area_id');
        const customerWhere = customerConditions.length ? `WHERE ${customerConditions.join(' AND ')}` : '';

        const activeConditions = [`UPPER(COALESCE(s.status, 'ACTIVE')) = 'ACTIVE'`];
        appendScopedAreaCondition(req, activeConditions, 'c.area_id');
        const activeWhere = activeConditions.length ? `WHERE ${activeConditions.join(' AND ')}` : '';

        const billedConditions = [];
        appendScopedAreaCondition(req, billedConditions, 'c.area_id');
        const billedWhere = billedConditions.length ? `WHERE ${billedConditions.join(' AND ')}` : '';

        const monthBilledConditions = ['b.month = ?'];
        appendScopedAreaCondition(req, monthBilledConditions, 'c.area_id');
        const monthBilledWhere = monthBilledConditions.length ? `WHERE ${monthBilledConditions.join(' AND ')}` : '';

        const collectedConditions = [];
        appendScopedAreaCondition(req, collectedConditions, 'c.area_id');
        const collectedWhere = collectedConditions.length ? `WHERE ${collectedConditions.join(' AND ')}` : '';

        const todayDeliveryConditions = ['d.date = ?'];
        appendScopedAreaCondition(req, todayDeliveryConditions, 'c.area_id');
        const todayDeliveryWhere = todayDeliveryConditions.length ? `WHERE ${todayDeliveryConditions.join(' AND ')}` : '';

        const totalDeliveryConditions = [];
        appendScopedAreaCondition(req, totalDeliveryConditions, 'c.area_id');
        const totalDeliveryWhere = totalDeliveryConditions.length ? `WHERE ${totalDeliveryConditions.join(' AND ')}` : '';

        const totalCustomers = Number(db.prepare(`
            SELECT COUNT(*) as count
            FROM customers c
            ${customerWhere}
        `).get().count || 0);

        const activeCustomers = Number(db.prepare(`
            SELECT COUNT(DISTINCT c.customer_id) as count
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            ${activeWhere}
        `).get().count || 0);

        const totalBilled = Number(db.prepare(`
            SELECT COALESCE(SUM(b.amount), 0) as v
            FROM bills b
            JOIN customers c ON b.customer_id = c.id
            ${billedWhere}
        `).get().v || 0);

        const totalCollected = Number(db.prepare(`
            SELECT COALESCE(SUM(p.amount), 0) as v
            FROM payments p
            JOIN customers c ON p.customer_id = c.id
            ${collectedWhere}
        `).get().v || 0);

        const thisMonthBilled = Number(db.prepare(`
            SELECT COALESCE(SUM(b.amount), 0) as v
            FROM bills b
            JOIN customers c ON b.customer_id = c.id
            ${monthBilledWhere}
        `).get(monthStr).v || 0);

        const todayCounts = db.prepare(`
            SELECT
                COUNT(*) as total,
                SUM(CASE WHEN d.status = 'DONE' THEN 1 ELSE 0 END) as done
            FROM deliveries d
            LEFT JOIN subscriptions s ON d.sub_id = s.id
            LEFT JOIN customers c ON COALESCE(d.customer_id, s.customer_id) = c.id
            ${todayDeliveryWhere}
        `).get(todayStr) || {};

        const totalDeliveries = Number(db.prepare(`
            SELECT COUNT(*) as count
            FROM deliveries d
            LEFT JOIN subscriptions s ON d.sub_id = s.id
            LEFT JOIN customers c ON COALESCE(d.customer_id, s.customer_id) = c.id
            ${totalDeliveryWhere}
        `).get().count || 0);

        res.json({
            customers: {
                total: totalCustomers,
                active: activeCustomers
            },
            revenue: {
                totalBilled,
                totalCollected,
                outstanding: totalBilled - totalCollected,
                thisMonth: thisMonthBilled
            },
            deliveries: {
                today: Number(todayCounts.total || 0),
                todayDone: Number(todayCounts.done || 0),
                total: totalDeliveries
            }
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 3.2 REAL MARKETING DASHBOARD
app.get('/api/marketing/dashboard', (req, res) => {
    try {
        const totalConditions = [];
        appendScopedAreaCondition(req, totalConditions, 'c.area_id');
        const totalWhere = totalConditions.length ? `WHERE ${totalConditions.join(' AND ')}` : '';

        const activeConditions = [`UPPER(COALESCE(s.status, 'ACTIVE')) = 'ACTIVE'`];
        appendScopedAreaCondition(req, activeConditions, 'c.area_id');
        const activeWhere = activeConditions.length ? `WHERE ${activeConditions.join(' AND ')}` : '';

        const recentConditions = [`datetime(c.created_at) >= datetime('now', '-30 day')`];
        appendScopedAreaCondition(req, recentConditions, 'c.area_id');
        const recentWhere = recentConditions.length ? `WHERE ${recentConditions.join(' AND ')}` : '';

        const totalCustomers = Number(db.prepare(`
            SELECT COUNT(*) as count
            FROM customers c
            ${totalWhere}
        `).get().count || 0);

        const activeCustomers = Number(db.prepare(`
            SELECT COUNT(DISTINCT c.id) as count
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            ${activeWhere}
        `).get().count || 0);

        const recentCustomers = db.prepare(`
            SELECT
                c.customer_id as customerId,
                c.name,
                c.mobile,
                c.status,
                c.created_at as createdAt
            FROM customers c
            ${recentWhere}
            ORDER BY datetime(c.created_at) DESC
            LIMIT 10
        `).all();

        res.json({
            totalCustomers,
            activeCustomers,
            recentCustomers
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/marketing/onboard', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const body = req.body || {};
        const name = String(body.name || '').trim();
        const mobile = String(body.mobile || '').trim();
        if (!name || !mobile) {
            return res.status(400).json({ error: 'name and mobile are required' });
        }

        let areaPk = null;
        if (body.areaId) {
            const area = db.prepare('SELECT id FROM areas WHERE area_id = ?').get(String(body.areaId));
            if (!area) return res.status(400).json({ error: 'Invalid areaId' });
            areaPk = area.id;
        }

        let deliveryUserPk = null;
        if (body.deliveryUserId) {
            const duser = db.prepare(`
                SELECT id
                FROM users
                WHERE email = ? OR uid = ?
                LIMIT 1
            `).get(String(body.deliveryUserId), String(body.deliveryUserId));
            if (!duser) return res.status(400).json({ error: 'Invalid deliveryUserId' });
            deliveryUserPk = duser.id;
        }

        const customerId = idGenerator.nextCustomerId();
        const nowIso = new Date().toISOString();
        const today = nowIso.slice(0, 10);
        const paymentMode = body.paymentMode ? String(body.paymentMode).toUpperCase() : 'CASH';
        const marketingBy = String(body.marketingBy || req.user?.email || '').toLowerCase() || null;
        const status = body.status ? String(body.status).toUpperCase() : 'ACTIVE';
        const initialBalance = Number(body.initialBalance ?? body.prevBalance ?? body.balance ?? 0);
        if (!Number.isFinite(initialBalance)) {
            return res.status(400).json({ error: 'Invalid balance value' });
        }

        const subscriptions = [];
        if (Array.isArray(body.products) && body.products.length) {
            body.products.forEach((p) => {
                subscriptions.push({
                    productId: p.productId,
                    qty: p.qty ?? p.defaultQty,
                    shift: p.shift,
                    scheduleType: p.scheduleType ?? p.pattern,
                    schedule: p.schedule,
                    startDate: p.startDate,
                    price: p.price
                });
            });
        } else if (body.productId) {
            subscriptions.push({
                productId: body.productId,
                qty: body.qty ?? body.defaultQty,
                shift: body.shift,
                scheduleType: body.scheduleType ?? body.pattern,
                schedule: body.schedule,
                startDate: body.startDate,
                price: body.price
            });
        }

        let preferencesPatch = {};
        if (body.preferences && typeof body.preferences === 'object' && !Array.isArray(body.preferences)) {
            preferencesPatch = normalizeCustomerPreferencesPatch(body.preferences);
        } else {
            preferencesPatch = normalizeCustomerPreferencesPatch(body);
        }
        const onboardingPreferences = {
            familySize: preferencesPatch.familySize ?? null,
            dietType: preferencesPatch.dietType ?? null,
            allergies: preferencesPatch.allergies ?? [],
            tasteNotes: preferencesPatch.tasteNotes ?? '',
            preferredShift: preferencesPatch.preferredShift ?? null,
            preferredProducts: preferencesPatch.preferredProducts ?? []
        };
        const shouldPersistPreferences = Object.keys(preferencesPatch).length > 0;

        const createOnboard = db.transaction((payload) => {
            if (payload.areaPk && payload.subArea) {
                ensureSubAreaRecord(payload.areaPk, payload.areaId, payload.subArea);
            }
            const insertCustomer = db.prepare(`
                INSERT INTO customers (
                    customer_id, name, mobile, address, area_id, sub_area,
                    delivery_user_id, marketing_by, payment_mode, status,
                    prev_balance, balance, lat, lng, house_photo_url, email,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            insertCustomer.run(
                payload.customerId,
                payload.name,
                payload.mobile,
                payload.address,
                payload.areaPk,
                payload.subArea,
                payload.deliveryUserPk,
                payload.marketingBy,
                payload.paymentMode,
                payload.status,
                payload.initialBalance,
                payload.initialBalance,
                payload.lat,
                payload.lng,
                payload.housePhotoUrl,
                payload.email,
                payload.nowIso,
                payload.nowIso
            );

            const customerPk = db.prepare('SELECT id FROM customers WHERE customer_id = ?').get(payload.customerId)?.id;
            if (!customerPk) throw new Error('Failed to create customer');

            if (payload.shouldPersistPreferences) {
                db.prepare(`
                    INSERT INTO customer_preferences (
                        customer_id,
                        family_size,
                        diet_type,
                        allergies_json,
                        taste_notes,
                        preferred_shift,
                        preferred_products_json,
                        updated_by,
                        created_at,
                        updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                    ON CONFLICT(customer_id) DO UPDATE SET
                        family_size = excluded.family_size,
                        diet_type = excluded.diet_type,
                        allergies_json = excluded.allergies_json,
                        taste_notes = excluded.taste_notes,
                        preferred_shift = excluded.preferred_shift,
                        preferred_products_json = excluded.preferred_products_json,
                        updated_by = excluded.updated_by,
                        updated_at = CURRENT_TIMESTAMP
                `).run(
                    customerPk,
                    payload.preferences.familySize,
                    payload.preferences.dietType,
                    JSON.stringify(payload.preferences.allergies || []),
                    payload.preferences.tasteNotes || '',
                    payload.preferences.preferredShift,
                    JSON.stringify(payload.preferences.preferredProducts || []),
                    String(payload.updatedBy || 'SYSTEM')
                );
            }

            const insertSubscription = db.prepare(`
                INSERT INTO subscriptions (
                    sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json,
                    shift, status, start_date, price, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            `);
            const subIds = [];
            payload.subscriptions.forEach((s, idx) => {
                if (!s.productId) return;
                const product = db.prepare('SELECT id FROM products WHERE product_id = ?').get(String(s.productId));
                if (!product) throw new Error(`Invalid productId: ${s.productId}`);

                const qty = Number(s.qty ?? 1);
                if (!Number.isFinite(qty) || qty < 0) throw new Error(`Invalid qty for productId ${s.productId}`);

                const subId = idGenerator.nextSubscriptionId();
                const scheduleType = String(s.scheduleType || 'DAILY').toUpperCase();
                const scheduleJson = s.schedule ? JSON.stringify(s.schedule) : null;
                const shift = String(s.shift || 'MORNING').toUpperCase();
                const startDate = s.startDate ? String(s.startDate) : payload.today;
                const price = s.price === undefined || s.price === null || s.price === ''
                    ? null
                    : Number(s.price);
                if (price !== null && !Number.isFinite(price)) {
                    throw new Error(`Invalid price for productId ${s.productId}`);
                }

                insertSubscription.run(
                    subId,
                    customerPk,
                    product.id,
                    qty,
                    scheduleType,
                    scheduleJson,
                    shift,
                    'ACTIVE',
                    startDate,
                    price
                );
                subIds.push(subId);
            });

            return { customerId: payload.customerId, subIds };
        });

        const result = createOnboard({
            customerId,
            name,
            mobile,
            address: body.address ? String(body.address) : '',
            areaPk,
            areaId: body.areaId ? String(body.areaId) : null,
            subArea: body.subArea ? String(body.subArea).trim() : null,
            deliveryUserPk,
            marketingBy,
            paymentMode,
            status,
            initialBalance,
            lat: body.lat === undefined || body.lat === null || body.lat === '' ? null : Number(body.lat),
            lng: body.lng === undefined || body.lng === null || body.lng === '' ? null : Number(body.lng),
            housePhotoUrl: body.housePhotoUrl ? String(body.housePhotoUrl) : null,
            email: body.email ? String(body.email).toLowerCase() : null,
            nowIso,
            today,
            subscriptions,
            preferences: onboardingPreferences,
            shouldPersistPreferences,
            updatedBy: req.user?.email || null
        });

        res.status(201).json({
            success: true,
            customerId: result.customerId,
            subId: result.subIds[0] || null,
            subIds: result.subIds
        });
    } catch (e) {
        if (String(e.message || '').includes('UNIQUE constraint failed')) {
            return res.status(409).json({ error: 'Customer already exists' });
        }
        res.status(e.statusCode || 500).json({ error: e.message });
    }
});

// 5. BILLING (New Module)
const isValidBillingMonth = billingService.isValidBillingMonth;
const getPreviousMonthStr = billingService.getPreviousMonthStr;
const generateMonthlyBillsForMonth = billingService.generateMonthlyBillsForMonth;

app.post('/api/billing/generate', requireAdmin, (req, res) => {
    try {
        const result = generateMonthlyBillsForMonth(req.body?.month);
        res.json(result);
    } catch (e) {
        sendError(res, e);
    }
});

app.get('/api/billing', (req, res) => {
    try {
        const { month, customerId, search, status } = req.query;
        const out = billingService.listBilling({
            month,
            customerId,
            search,
            status,
            applyScope: (conditions) => appendScopedAreaCondition(req, conditions, 'c.area_id')
        });
        res.json(out);
    } catch (e) {
        sendError(res, e);
    }
});

app.post('/api/billing/payment', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const {
            customerId,
            amount,
            method,
            notes,
            mode,
            reference,
            month,
            paymentDate,
            idempotencyKey
        } = req.body;
        const normalizedMode = mode || method || 'CASH';
        const normalizedReference = reference || notes || '';
        const result = billingService.recordPaymentAndAllocate({
            scopedDb: req.db,
            customerId,
            amount,
            mode: normalizedMode,
            reference: normalizedReference,
            month,
            paymentDate,
            idempotencyKey,
            createdBy: req.user?.email || null,
            tenantId: req.tenantId || defaultTenantId
        });
        res.json(result);
    } catch (e) {
        if (e.statusCode) {
            return res.status(e.statusCode).json({ error: e.message });
        }
        console.error('Payment Record Error:', e);
        res.status(500).json({ error: 'Failed to record payment: ' + e.message });
    }
});

// 4. DELIVERIES
app.get('/api/deliveries', (req, res) => {
    try {
        const result = deliveryService.listDeliveries({
            query: req.query,
            applyScope: (conditions) => appendScopedAreaCondition(req, conditions, 'c.area_id')
        });
        res.json(result.data);
    } catch (e) {
        sendError(res, e);
    }
});

app.get('/api/deliveries/summary', (req, res) => {
    try {
        const summary = deliveryService.summarizeDeliveries({
            date: req.query?.date,
            applyScope: (conditions) => appendScopedAreaCondition(req, conditions, 'c.area_id')
        });
        res.json(summary);
    } catch (e) {
        sendError(res, e);
    }
});

app.post('/api/deliveries/generate', requireRoles(['ADMIN', 'DELIVERY']), (req, res) => {
    try {
        const result = deliveryService.generateDeliveries({
            date: req.body?.date
        });
        res.json(result);
    } catch (e) {
        sendError(res, e);
    }
});

// DELIVERIES: Create Manual (Single Time Product)
app.post('/api/deliveries', requireRoles(['ADMIN', 'DELIVERY', 'MARKETING']), (req, res) => {
    try {
        const { customerId, productId, date, qty, notes } = req.body;
        if (!customerId || !productId || !date) {
            return res.status(400).json({ error: 'customerId, productId, and date are required' });
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
            return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
        }

        const areaIds = getScopedAreaIds(req);
        if (Array.isArray(areaIds) && areaIds.length === 0) {
            return res.status(404).json({ error: 'No subscription found for this customer/product' });
        }
        const scopedClause = Array.isArray(areaIds) ? ` AND c.area_id IN (${areaIds.join(',')})` : '';

        const sub = db.prepare(`
            SELECT
                s.id as subPk,
                s.sub_id as subId,
                s.shift as shift,
                c.id as customerPk,
                p.id as productPk
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            JOIN products p ON s.product_id = p.id
            WHERE c.customer_id = ? AND p.product_id = ?
              ${scopedClause}
            ORDER BY CASE s.status WHEN 'ACTIVE' THEN 0 WHEN 'PAUSED' THEN 1 ELSE 2 END, s.id DESC
            LIMIT 1
        `).get(customerId, productId);

        if (!sub) {
            return res.status(404).json({ error: 'No subscription found for this customer/product' });
        }

        const parsedQty = Number(qty || 0);
        const insert = db.prepare(`
            INSERT INTO deliveries (sub_id, customer_id, product_id, shift, date, qty, status, notes)
            VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?)
        `).run(
            sub.subPk,
            sub.customerPk,
            sub.productPk,
            sub.shift || 'MORNING',
            String(date),
            Number.isFinite(parsedQty) ? parsedQty : 0,
            notes || 'Manual Entry'
        );

        res.json({
            id: String(insert.lastInsertRowid),
            deliveryId: String(insert.lastInsertRowid),
            date: String(date),
            customerId,
            productId,
            qty: Number.isFinite(parsedQty) ? parsedQty : 0,
            shift: sub.shift || 'MORNING',
            status: 'PENDING',
            notes: notes || 'Manual Entry',
            subId: sub.subId
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// SUBSCRIPTION OVERRIDES (Aligned with frontend api.js)
app.post('/api/subscriptions/:id/override', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const sub = resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Subscription not found' });
        const result = subscriptionService.upsertOverride({
            subPk: sub.id,
            date: req.body?.date,
            action: req.body?.action,
            newQty: req.body?.newQty,
            reason: req.body?.reason
        });
        res.json(result);
    } catch (e) {
        sendError(res, e);
    }
});

app.post('/api/subscriptions/:id/pause-range', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const sub = resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Subscription not found' });
        const result = subscriptionService.pauseRange({
            subPk: sub.id,
            startDate: req.body?.startDate,
            endDate: req.body?.endDate,
            reason: req.body?.reason
        });
        res.json(result);
    } catch (e) {
        sendError(res, e);
    }
});

app.put('/api/subscriptions/:id/day-qty', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const sub = resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Subscription not found' });
        const result = subscriptionService.setDayQty({
            subPk: sub.id,
            date: req.body?.date,
            qty: req.body?.qty,
            reason: req.body?.reason
        });
        res.json(result);
    } catch (e) {
        sendError(res, e);
    }
});

app.delete('/api/subscriptions/:id/override/:date', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const { id, date } = req.params;
        const sub = resolveScopedSubscription(req, id);
        if (!sub) return res.status(404).json({ error: 'Subscription not found' });

        const changes = subscriptionService.deleteOverride({ subPk: sub.id, date });
        if (!changes) return res.status(404).json({ error: 'No override found' });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/areas', requireRoles(['ADMIN']), (req, res) => {
    try {
        const { name, shifts, subAreas } = req.body;
        if (!name) return res.status(400).json({ error: 'name is required' });
        const areaId = idGenerator.nextAreaId();
        const exists = db.prepare('SELECT id FROM areas WHERE area_id = ?').get(areaId);
        if (exists) return res.status(400).json({ error: 'Area ID exists' });

        const result = db.prepare('INSERT INTO areas (area_id, name, shifts) VALUES (?, ?, ?)').run(
            areaId,
            name,
            shifts ? JSON.stringify(shifts) : null
        );
        const areaPk = Number(result.lastInsertRowid || 0);
        if (areaPk) {
            syncAreaSubAreas(areaPk, areaId, subAreas);
        }
        res.json({ success: true, areaId, subAreas: normalizeSubAreaList(subAreas) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.put('/api/areas/:id', requireRoles(['ADMIN']), (req, res) => {
    try {
        const { name, shifts, subAreas } = req.body;
        const area = db.prepare('SELECT id, area_id as areaId FROM areas WHERE area_id = ?').get(req.params.id);
        if (!area) return res.status(404).json({ error: 'Area not found' });

        db.prepare(`
            UPDATE areas
            SET
                name = COALESCE(?, name),
                shifts = CASE WHEN ? IS NULL THEN shifts ELSE ? END
            WHERE id = ?
        `).run(name || null, shifts === undefined ? null : 1, shifts ? JSON.stringify(shifts) : null, area.id);
        syncAreaSubAreas(area.id, area.areaId, subAreas);
        res.json({ success: true, areaId: area.areaId, subAreas: normalizeSubAreaList(subAreas) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/users', requireAdmin, (req, res) => {
    try {
        const { email, name, role, uid, status } = req.body;
        if (!email) return res.status(400).json({ error: 'email is required' });
        const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
        if (exists) return res.status(400).json({ error: 'User email exists' });

        db.prepare(`
            INSERT INTO users (uid, email, name, role, active)
            VALUES (?, ?, ?, ?, ?)
        `).run(
            uid || null,
            email,
            name || null,
            String(role || 'CUSTOMER').toUpperCase(),
            String(status || 'ACTIVE').toUpperCase() === 'ACTIVE' ? 1 : 0
        );
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.put('/api/users/:email', requireAdmin, (req, res) => {
    try {
        const { name, role, status } = req.body;
        const user = db.prepare('SELECT id FROM users WHERE email = ?').get(req.params.email);
        if (!user) return res.status(404).json({ error: 'User not found' });

        db.prepare(`
            UPDATE users
            SET
                name = COALESCE(?, name),
                role = COALESCE(?, role),
                active = CASE
                    WHEN ? IS NULL THEN active
                    WHEN upper(?) = 'ACTIVE' THEN 1
                    ELSE 0
                END
            WHERE id = ?
        `).run(
            name || null,
            role ? String(role).toUpperCase() : null,
            status || null,
            status || '',
            user.id
        );
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
app.post('/api/products', requireRoles(['ADMIN']), (req, res) => {
    try {
        const { name, unit, price, category, status } = req.body;
        if (!name) return res.status(400).json({ error: 'name is required' });
        const productId = idGenerator.nextProductId();
        const exists = db.prepare('SELECT id FROM products WHERE product_id = ?').get(productId);
        if (exists) return res.status(400).json({ error: 'Product ID exists' });

        db.prepare(`
            INSERT INTO products (product_id, name, unit, price, status, category)
            VALUES (?, ?, ?, ?, ?, ?)
        `).run(
            productId,
            name,
            unit || null,
            Number(price || 0),
            String(status || 'ACTIVE').toUpperCase(),
            category || 'General'
        );
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.put('/api/products/:id', requireRoles(['ADMIN']), (req, res) => {
    try {
        const { name, unit, price, status, category } = req.body;
        const p = db.prepare('SELECT id FROM products WHERE product_id = ?').get(req.params.id);
        if (!p) return res.status(404).json({ error: 'Product not found' });

        db.prepare(`
            UPDATE products
            SET
                name = COALESCE(?, name),
                unit = COALESCE(?, unit),
                price = CASE WHEN ? IS NULL THEN price ELSE ? END,
                status = COALESCE(?, status),
                category = COALESCE(?, category)
            WHERE id = ?
        `).run(
            name || null,
            unit || null,
            price === undefined ? null : 1,
            price === undefined ? null : Number(price),
            status ? String(status).toUpperCase() : null,
            category || null,
            p.id
        );
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.put('/api/deliveries/:id/done', requireRoles(['ADMIN', 'DELIVERY']), (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: 'Invalid delivery id' });
        }
        const delivery = resolveScopedDelivery(req, id);
        if (!delivery) return res.status(404).json({ error: 'Delivery not found' });

        const qtyProvided = req.body.qty !== undefined && req.body.qty !== null;
        const qty = qtyProvided ? Number(req.body.qty) : null;
        if (qtyProvided && !Number.isFinite(qty)) {
            return res.status(400).json({ error: 'Invalid qty value' });
        }

        const info = qtyProvided
            ? db.prepare(`
                UPDATE deliveries
                SET status = 'DONE',
                    qty = ?,
                    notes = COALESCE(?, notes),
                    done_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).run(qty, req.body.notes || null, delivery.id)
            : db.prepare(`
                UPDATE deliveries
                SET status = 'DONE',
                    notes = COALESCE(?, notes),
                    done_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).run(req.body.notes || null, delivery.id);

        if (!info.changes) return res.status(404).json({ error: 'Delivery not found' });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.put('/api/deliveries/:id/skip', requireRoles(['ADMIN', 'DELIVERY']), (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: 'Invalid delivery id' });
        }
        const delivery = resolveScopedDelivery(req, id);
        if (!delivery) return res.status(404).json({ error: 'Delivery not found' });

        const info = db.prepare(`
            UPDATE deliveries
            SET status = 'SKIPPED',
                notes = COALESCE(?, notes)
            WHERE id = ?
        `).run(req.body.reason || req.body.notes || 'Skipped', delivery.id);
        if (!info.changes) return res.status(404).json({ error: 'Delivery not found' });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/marketing/request', requireRoles(['ADMIN', 'MARKETING', 'CUSTOMER']), (req, res) => {
    try {
        const body = req.body || {};
        const requestId = body.requestId || `REQ${Date.now()}`;
        const type = String(body.type || 'GENERAL').toUpperCase();
        const customerId = body.customerId ? String(body.customerId) : '';
        const scopedCustomer = customerId ? resolveScopedCustomer(req, customerId) : null;
        if (customerId && !scopedCustomer) {
            return res.status(404).json({ error: 'Customer not found' });
        }
        const customerPk = scopedCustomer ? scopedCustomer.id : null;
        const createdBy = (req.user && req.user.email) ? req.user.email : (body.requestedBy || 'system');
        const details = JSON.stringify(body.details || body.payload || body || {});
        const note = body.note || body.reason || '';

        db.prepare(`
            INSERT INTO requests (request_id, customer_id, type, details, status, created_by, note, meta_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'PENDING', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        `).run(requestId, customerPk, type, details, createdBy, note, JSON.stringify({
            requestedBy: createdBy,
            source: 'MARKETING',
            ...body.meta
        }));

        res.json({ success: true, requestId });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 8. TRACKING & GEOLOCATION (New Module)


// 4.5 ROUTE OPTIMIZATION
app.post('/api/deliveries/optimize', requireRoles(['ADMIN', 'DELIVERY', 'MARKETING']), (req, res) => {
    try {
        const date = String(req.body?.date || new Date().toISOString().slice(0, 10));
        const areaId = req.body?.areaId ? String(req.body.areaId) : '';
        const role = String(req.user?.role || '').toUpperCase();
        const userEmail = String(req.user?.email || '').toLowerCase();
        const conditions = [];
        const values = [date];

        if (areaId) {
            conditions.push('a.area_id = ?');
            values.push(areaId);
        }
        if (role === 'DELIVERY' && userEmail) {
            conditions.push('lower(du.email) = ?');
            values.push(userEmail);
        } else if (role === 'MARKETING' && userEmail) {
            conditions.push('lower(c.marketing_by) = ?');
            values.push(userEmail);
        }
        appendScopedAreaCondition(req, conditions, 'c.area_id');

        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const rows = db.prepare(`
            SELECT
                c.customer_id as customerId,
                c.name,
                c.address,
                c.sub_area as subAreaId,
                MAX(CASE WHEN d.id IS NOT NULL THEN 1 ELSE 0 END) as hasDelivery
            FROM customers c
            LEFT JOIN areas a ON c.area_id = a.id
            LEFT JOIN users du ON c.delivery_user_id = du.id
            LEFT JOIN deliveries d
                ON d.customer_id = c.id
               AND d.date = ?
               AND d.status = 'PENDING'
            ${where}
            GROUP BY c.id, c.customer_id, c.name, c.address, c.sub_area
            ORDER BY c.sub_area ASC, c.name ASC
        `).all(...values);

        const customers = rows.map((r, idx) => ({
            customerId: r.customerId,
            name: r.name || '',
            address: r.address || '',
            subAreaId: r.subAreaId || '',
            hasDelivery: Number(r.hasDelivery || 0) > 0,
            sequence: idx + 1
        }));

        res.json({
            date,
            areaId: areaId || null,
            count: customers.length,
            total: customers.length,
            customers,
            route: customers
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 4.6 SAVE & GET ROUTES


// 5.5 PAYMENT HISTORY
app.get('/api/payments', (req, res) => {
    try {
        const { customerId, month, search, method, mode, reference } = req.query;
        const rows = billingService.listPayments({
            customerId,
            month,
            search,
            mode: mode || method,
            reference,
            applyScope: (conditions) => appendScopedAreaCondition(req, conditions, 'c.area_id')
        });
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 5.6 CALCULATE DUES
app.get('/api/billing/dues', (req, res) => {
    try {
        const dues = billingService.getBillingDues({
            applyScope: (conditions) => appendScopedAreaCondition(req, conditions, 'c.area_id')
        });
        res.json(dues);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// [DEDUP] mastersheet/summary — primary definition at line 291

// MASTERSHEET EXPORT (CSV)
app.get('/api/mastersheet/export', requireAdmin, (req, res) => {
    try {
        const month = req.query.month || new Date().toISOString().slice(0, 7);
        const [y, m] = month.split('-').map(Number);
        const daysInMonth = new Date(y, m, 0).getDate();
        const customerConditions = [];
        appendScopedAreaCondition(req, customerConditions, 'c.area_id');
        const customerWhere = customerConditions.length ? `WHERE ${customerConditions.join(' AND ')}` : '';
        const customers = db.prepare(`
            SELECT
                c.customer_id as customerId,
                c.name as customerName,
                COALESCE((
                    SELECT p2.name
                    FROM subscriptions s2
                    JOIN products p2 ON s2.product_id = p2.id
                    WHERE s2.customer_id = c.id AND s2.status = 'ACTIVE'
                    ORDER BY s2.id DESC
                    LIMIT 1
                ), '') as productName
            FROM customers c
            ${customerWhere}
            ORDER BY c.name ASC
        `).all();
        const deliveryConditions = ["d.status = 'DONE'", 'd.date LIKE ?'];
        const deliveryValues = [`${month}%`];
        appendScopedAreaCondition(req, deliveryConditions, 'c.area_id');
        const rows = db.prepare(`
            SELECT
                c.customer_id as customerId,
                d.date as date,
                SUM(COALESCE(d.qty, 0)) as qty
            FROM deliveries d
            JOIN customers c ON d.customer_id = c.id
            WHERE ${deliveryConditions.join(' AND ')}
            GROUP BY c.customer_id, d.date
        `).all(...deliveryValues);

        const qtyMap = new Map();
        rows.forEach(r => qtyMap.set(`${r.customerId}|${r.date}`, Number(r.qty || 0)));

        let csv = 'Customer,Product';
        for (let d = 1; d <= daysInMonth; d++) csv += `,Day ${d}`;
        csv += ',Total\n';
        customers.forEach(c => {
            let total = 0;
            csv += `"${String(c.customerName || '').replace(/"/g, '""')}","${String(c.productName || '').replace(/"/g, '""')}"`;
            for (let d = 1; d <= daysInMonth; d++) {
                const dateStr = `${month}-${String(d).padStart(2, '0')}`;
                const qty = Number(qtyMap.get(`${c.customerId}|${dateStr}`) || 0);
                total += qty;
                csv += `,${qty}`;
            }
            csv += `,${total}\n`;
        });

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename=mastersheet_${month}.csv`);
        res.send(csv);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// HEATMAP DATA

// WHATSAPP: SEND BILL MESSAGE

// WHATSAPP STATS

// SUPPLIER PAYMENTS


// ═══════════════════════════════════════════════════════════════
// BATCH 1: AUTH, CUSTOMER EXTRAS, SUBSCRIPTION CALENDAR, DELIVERY BOY, BILLING
// ═══════════════════════════════════════════════════════════════

// [DEDUP] auth/session — primary definition at line 79
// [DEDUP] auth/user-map — primary definition at line 84
// [DEDUP] auth/check-role — primary definition at line 91
// AUTH: requirePermission check
app.post('/api/auth/check-permission', requireAuth, (req, res) => {
    const permission = String(req.body?.permission || '').trim().toUpperCase();
    const role = String(req.user?.role || 'GUEST').toUpperCase();
    const PERMS = { ADMIN: ['*'], MARKETING: ['CUSTOMER_VIEW', 'CUSTOMER_EDIT', 'SUBSCRIPTION_MANAGE', 'PAYMENT_VIEW'], DELIVERY: ['DELIVERY_VIEW', 'DELIVERY_UPDATE'], SUPPLIER: ['SUPPLIER_VIEW'], CUSTOMER: ['SELF_VIEW'] };
    const perms = PERMS[role] || [];
    res.json({ allowed: !!permission && (perms.includes('*') || perms.includes(permission)), role, permission });
});
// AUTH: requireAreaAccess
app.post('/api/auth/check-area', requireAuth, (req, res) => {
    const role = String(req.user?.role || 'GUEST').toUpperCase();
    const areaId = String(req.body?.areaId || '').trim();
    if (!areaId) return res.json({ allowed: false, role, areaId: null });
    if (role === 'ADMIN') return res.json({ allowed: true, role, areaId });

    const area = db.prepare('SELECT id FROM areas WHERE area_id = ?').get(areaId);
    if (!area) return res.json({ allowed: false, role, areaId });

    const assignedAreaIds = req.db.getAssignedAreaIds();
    const scopedIds = Array.isArray(assignedAreaIds) ? assignedAreaIds : [];
    const allowed = scopedIds.includes(area.id);
    res.json({ allowed, role, areaId });
});
// [DEDUP] auth/invalidate-cache — primary definition at line 101

// CUSTOMER: uploadHousePhoto
app.post('/api/customers/:id/photo', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'CUSTOMER']), (req, res) => {
    try {
        const scopedCustomer = resolveScopedCustomer(req, req.params.id);
        if (!scopedCustomer) return res.status(404).json({ error: 'Not found' });

        const photoUrl = req.body.photoUrl || req.body.photoData || 'https://placeholder.com/house.jpg';
        const info = db.prepare(`
            UPDATE customers
            SET house_photo_url = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(String(photoUrl), scopedCustomer.id);
        if (!info.changes) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true, photoId: `PH${Date.now()}`, photoUrl: String(photoUrl) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// CUSTOMER: getCustomerLocation
app.get('/api/customers/:id/location', (req, res) => {
    try {
        const scopedCustomer = resolveScopedCustomer(req, req.params.id);
        if (!scopedCustomer) return res.status(404).json({ error: 'Not found' });

        const cust = db.prepare(`
            SELECT customer_id as customerId, lat, lng
            FROM customers
            WHERE id = ?
            LIMIT 1
        `).get(scopedCustomer.id);
        if (!cust) return res.status(404).json({ error: 'Not found' });
        res.json({
            customerId: cust.customerId,
            lat: cust.lat === null ? 17.385 : Number(cust.lat),
            lng: cust.lng === null ? 78.4867 : Number(cust.lng)
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// CUSTOMER: getMyCustomers
app.get('/api/customers/mine', (req, res) => {
    try {
        const role = String(req.user?.role || '').toUpperCase();
        const userEmail = String(req.user?.email || '').toLowerCase();
        const conditions = [];
        const values = [];
        if (role === 'DELIVERY') {
            conditions.push('lower(du.email) = ?');
            values.push(userEmail);
        } else if (role === 'MARKETING') {
            conditions.push('lower(c.marketing_by) = ?');
            values.push(userEmail);
        } else if (role === 'CUSTOMER' && userEmail) {
            conditions.push('(lower(c.email) = ? OR c.mobile = ?)');
            values.push(userEmail, userEmail);
        }
        appendScopedAreaCondition(req, conditions, 'c.area_id');

        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const rows = db.prepare(`
            SELECT
                c.customer_id as customerId,
                c.name,
                c.mobile,
                c.address,
                a.area_id as areaId,
                c.sub_area as subArea,
                c.marketing_by as marketingBy,
                c.status,
                COALESCE(c.balance, 0) as balance
            FROM customers c
            LEFT JOIN users du ON c.delivery_user_id = du.id
            LEFT JOIN areas a ON c.area_id = a.id
            ${where}
            ORDER BY datetime(c.updated_at) DESC, c.id DESC
            LIMIT 50
        `).all(...values);
        res.json(rows.map(r => ({ ...r, balance: Number(r.balance || 0) })));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// CUSTOMER: getCustomerPreferences
app.get('/api/customers/:id/preferences', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'CUSTOMER']), (req, res) => {
    try {
        const scopedCustomer = resolveAccessibleCustomerForPreferences(req, req.params.id);
        if (!scopedCustomer) return res.status(404).json({ error: 'Not found' });

        const row = db.prepare(`
            SELECT
                family_size,
                diet_type,
                allergies_json,
                taste_notes,
                preferred_shift,
                preferred_products_json,
                updated_by,
                created_at,
                updated_at
            FROM customer_preferences
            WHERE customer_id = ?
            LIMIT 1
        `).get(scopedCustomer.id);

        res.json(mapCustomerPreferencesRow(row || null, req.params.id));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// CUSTOMER: updateCustomerPreferences
app.put('/api/customers/:id/preferences', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'CUSTOMER']), (req, res) => {
    try {
        const scopedCustomer = resolveAccessibleCustomerForPreferences(req, req.params.id);
        if (!scopedCustomer) return res.status(404).json({ error: 'Not found' });

        const patch = normalizeCustomerPreferencesPatch(req.body || {});
        if (!Object.keys(patch).length) {
            return res.status(400).json({ error: 'No preferences fields provided' });
        }

        const currentRow = db.prepare(`
            SELECT
                family_size,
                diet_type,
                allergies_json,
                taste_notes,
                preferred_shift,
                preferred_products_json,
                updated_by,
                created_at,
                updated_at
            FROM customer_preferences
            WHERE customer_id = ?
            LIMIT 1
        `).get(scopedCustomer.id);
        const current = mapCustomerPreferencesRow(currentRow || null, req.params.id);
        const next = {
            familySize: patch.familySize !== undefined ? patch.familySize : current.familySize,
            dietType: patch.dietType !== undefined ? patch.dietType : current.dietType,
            allergies: patch.allergies !== undefined ? patch.allergies : current.allergies,
            tasteNotes: patch.tasteNotes !== undefined ? patch.tasteNotes : current.tasteNotes,
            preferredShift: patch.preferredShift !== undefined ? patch.preferredShift : current.preferredShift,
            preferredProducts: patch.preferredProducts !== undefined ? patch.preferredProducts : current.preferredProducts
        };
        const updatedBy = String(req.user?.email || req.user?.role || 'SYSTEM');

        db.prepare(`
            INSERT INTO customer_preferences (
                customer_id,
                family_size,
                diet_type,
                allergies_json,
                taste_notes,
                preferred_shift,
                preferred_products_json,
                updated_by,
                created_at,
                updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            ON CONFLICT(customer_id) DO UPDATE SET
                family_size = excluded.family_size,
                diet_type = excluded.diet_type,
                allergies_json = excluded.allergies_json,
                taste_notes = excluded.taste_notes,
                preferred_shift = excluded.preferred_shift,
                preferred_products_json = excluded.preferred_products_json,
                updated_by = excluded.updated_by,
                updated_at = CURRENT_TIMESTAMP
        `).run(
            scopedCustomer.id,
            next.familySize,
            next.dietType,
            JSON.stringify(next.allergies || []),
            next.tasteNotes || '',
            next.preferredShift,
            JSON.stringify(next.preferredProducts || []),
            updatedBy
        );

        const updatedRow = db.prepare(`
            SELECT
                family_size,
                diet_type,
                allergies_json,
                taste_notes,
                preferred_shift,
                preferred_products_json,
                updated_by,
                created_at,
                updated_at
            FROM customer_preferences
            WHERE customer_id = ?
            LIMIT 1
        `).get(scopedCustomer.id);

        res.json(mapCustomerPreferencesRow(updatedRow || null, req.params.id));
    } catch (e) {
        res.status(e.statusCode || 500).json({ error: e.message });
    }
});

// CUSTOMER: clearAllCustomerData
app.delete('/api/customers/clear-all', requireAdmin, (req, res) => {
    try {
        const count = db.prepare('SELECT COUNT(*) as c FROM customers').get().c || 0;
        const tx = db.transaction(() => {
            db.prepare('DELETE FROM calendar_overrides').run();
            db.prepare('DELETE FROM deliveries').run();
            db.prepare('DELETE FROM subscriptions').run();
            db.prepare('DELETE FROM payments').run();
            db.prepare('DELETE FROM bills').run();
            db.prepare('DELETE FROM requests').run();
            db.prepare('DELETE FROM change_requests').run();
            db.prepare('DELETE FROM portal_orders').run();
            db.prepare('DELETE FROM customers').run();
        });
        tx();
        res.json({ success: true, clearedCustomers: Number(count || 0) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// [DEDUP] customers/:id/ledger — primary definition at line 417

// CUSTOMER PORTAL: apiLogin
app.post('/api/portal/login', (req, res) => {
    try {
        const loginSecret = String(req.body?.mobile || req.body?.token || '').trim();
        const customerId = String(req.body?.customerId || '').trim();
        if (!customerId || !loginSecret) {
            return res.status(400).json({ error: 'customerId and token/mobile are required' });
        }
        const cust = db.prepare(`
            SELECT
                c.customer_id as customerId,
                c.name,
                c.mobile,
                c.address,
                c.status,
                COALESCE(c.balance, 0) as balance,
                c.house_photo_url as housePhotoUrl
            FROM customers c
            WHERE c.customer_id = ?
            LIMIT 1
        `).get(customerId);
        if (!cust) return res.status(401).json({ error: 'Invalid credentials' });
        const providedMobile = loginSecret.replace(/[^0-9]/g, '');
        const expectedMobile = String(cust.mobile || '').replace(/[^0-9]/g, '');
        if (!providedMobile || !expectedMobile || providedMobile !== expectedMobile) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        const portalToken = createPortalSessionToken(cust.customerId);
        res.json({
            success: true,
            token: portalToken,
            portalToken,
            customer: { ...cust, balance: Number(cust.balance || 0) }
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// CUSTOMER PORTAL: apiGetHistory
app.get('/api/portal/history/:id', requirePortalSession, (req, res) => {
    try {
        const rows = db.prepare(`
            SELECT
                d.id as deliveryId,
                c.customer_id as customerId,
                p.product_id as productId,
                p.name as productName,
                d.date,
                d.qty,
                d.status,
                d.notes
            FROM deliveries d
            JOIN customers c ON d.customer_id = c.id
            LEFT JOIN products p ON d.product_id = p.id
            WHERE c.customer_id = ?
              AND d.status = 'DONE'
            ORDER BY d.date DESC, d.id DESC
            LIMIT 30
        `).all(String(req.params.id));
        res.json(rows.map(r => ({ ...r, qty: Number(r.qty || 0) })));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// CUSTOMER PORTAL: apiPlaceOrder
app.post('/api/portal/order', requirePortalSession, (req, res) => {
    try {
        const customerId = String(req.body?.customerId || '').trim();
        if (!customerId) return res.status(400).json({ error: 'customerId is required' });
        const customer = db.prepare('SELECT id FROM customers WHERE customer_id = ?').get(customerId);
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        const orderId = `ORD${Date.now()}`;
        const status = String(req.body?.status || 'PENDING').toUpperCase();
        db.prepare(`
            INSERT INTO portal_orders (order_id, customer_id, status, payload_json, created_at)
            VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
        `).run(orderId, customer.id, status, JSON.stringify(req.body || {}));

        res.json({
            orderId,
            status,
            createdAt: new Date().toISOString(),
            ...req.body
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// CUSTOMER PORTAL: apiCreateRequest
app.post('/api/portal/request', requirePortalSession, (req, res) => {
    try {
        const customerId = String(req.body?.customerId || '').trim();
        if (!customerId) return res.status(400).json({ error: 'customerId is required' });
        const customer = db.prepare('SELECT id FROM customers WHERE customer_id = ?').get(customerId);
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        const requestId = `REQ${Date.now()}`;
        db.prepare(`
            INSERT INTO requests (
                request_id, customer_id, type, details, status, created_by, created_at, updated_at, meta_json
            ) VALUES (?, ?, ?, ?, 'PENDING', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?)
        `).run(
            requestId,
            customer.id,
            String(req.body?.type || 'GENERAL').toUpperCase(),
            String(req.body?.details || req.body?.notes || req.body?.message || ''),
            'PORTAL',
            JSON.stringify({ source: 'PORTAL', payload: req.body || {} })
        );

        res.json({
            requestId,
            customerId,
            type: String(req.body?.type || 'GENERAL').toUpperCase(),
            status: 'PENDING',
            source: 'PORTAL',
            createdAt: new Date().toISOString()
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// SUBSCRIPTION: updateSubscriptionSchedule
app.put('/api/subscriptions/:id/schedule', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const sub = resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Not found' });
        const result = subscriptionService.updateSubscriptionSchedule({ subPk: sub.id, body: req.body });
        res.json(result);
    } catch (e) {
        sendError(res, e);
    }
});
// [DEDUP] subscriptions/:id/override — primary definition at line 771
// [DEDUP] subscriptions/:id/skip-day kept below (only definition)
app.post('/api/subscriptions/:id/skip-day', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const sub = resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Not found' });
        const result = subscriptionService.skipDay({
            subPk: sub.id,
            subId: req.params.id,
            date: String(req.body?.date || ''),
            reason: req.body?.reason
        });
        res.json(result);
    } catch (e) {
        sendError(res, e);
    }
});
// [DEDUP] subscriptions/:id/pause-range — primary definition at line 782
// SUBSCRIPTION: bulkCalendarUpdate
app.post('/api/subscriptions/:id/bulk-update', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const sub = resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Not found' });
        const result = subscriptionService.bulkUpdate({
            subPk: sub.id,
            updates: req.body?.updates || []
        });
        res.json(result);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// SUBSCRIPTION: getCustomerCalendar
app.get('/api/subscriptions/calendar/:customerId', (req, res) => {
    const { month } = req.query;
    try {
        const role = String(req.user?.role || '').toUpperCase();
        if (!['ADMIN', 'DELIVERY', 'MARKETING'].includes(role)) {
            return res.status(403).json({ error: 'Unauthorized: calendar access denied' });
        }

        const calendar = req.db.getCustomerCalendar(req.params.customerId, month);
        const disputesByDate = {};
        const cust = resolveScopedCustomer(req, req.params.customerId);
        if (cust) {
            const monthKey = calendar.month;
            const requestRows = db.prepare(`
                SELECT
                    type,
                    status,
                    COALESCE(details, '') as note,
                    substr(COALESCE(effective_date, created_at), 1, 10) as eventDate
                FROM change_requests
                WHERE customer_id = ?
                  AND substr(COALESCE(effective_date, created_at), 1, 7) = ?
                UNION ALL
                SELECT
                    type,
                    status,
                    COALESCE(details, '') as note,
                    substr(created_at, 1, 10) as eventDate
                FROM requests
                WHERE customer_id = ?
                  AND substr(created_at, 1, 7) = ?
            `).all(cust.id, monthKey, cust.id, monthKey);

            requestRows.forEach(r => {
                const dateStr = r.eventDate;
                if (!dateStr) return;
                if (!disputesByDate[dateStr]) disputesByDate[dateStr] = [];
                disputesByDate[dateStr].push({
                    type: r.type || 'REQUEST',
                    status: r.status || 'PENDING',
                    note: r.note || ''
                });
            });
        }

        calendar.days = (calendar.days || []).map(day => ({
            ...day,
            disputes: disputesByDate[day.date] || day.disputes || []
        }));

        res.json(calendar);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// [DEDUP] subscriptions/:id/override/:date DELETE — primary definition at line 815
// [DEDUP] subscriptions/:id/day-qty PUT — primary definition at line 804

// SUBSCRIPTION: computeCostImpact
app.post('/api/subscriptions/:id/cost-impact', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const scopedSub = resolveScopedSubscription(req, req.params.id);
        if (!scopedSub) return res.status(404).json({ error: 'Not found' });
        const result = subscriptionService.computeCostImpact({
            subPk: scopedSub.id,
            action: req.body?.action,
            dates: req.body?.dates,
            newQty: req.body?.newQty
        });
        res.json(result);
    } catch (e) {
        sendError(res, e);
    }
});

// DELIVERY BOY: getMyRoute

// DELIVERY BOY: markAllDeliveriesDone

// DELIVERY BOY: updateDeliveryQty

// DELIVERY BOY: getMyDashboardStats

// DELIVERY BOY: getMyDutyStatus

// DELIVERY BOY: getMyPendingBills

// DELIVERY BOY: getMyNotifications
// DELIVERY BOY: getMyActivityLog
// DELIVERY: cleanupFutureDeliveries

// [DEDUP] billing/generate — primary definition at line 556
// [DEDUP] billing/payment — primary definition at line 639

// BILLING: approvePayment
app.put('/api/billing/payments/:id/approve', requireAdmin, (req, res) => {
    try {
        const raw = String(req.params.id || '');
        const numericId = Number(raw.replace(/\D/g, ''));
        if (!Number.isInteger(numericId) || numericId <= 0) return res.status(400).json({ error: 'Invalid payment id' });

        const payment = db.prepare(`
            SELECT
                p.id,
                p.amount,
                p.date,
                p.method,
                p.notes,
                p.approved,
                c.customer_id as customerId
            FROM payments p
            JOIN customers c ON p.customer_id = c.id
            WHERE p.id = ?
        `).get(numericId);
        if (!payment) return res.status(404).json({ error: 'Not found' });
        const paymentMonth = String(payment.date || '').slice(0, 7);
        if (monthLockService.isMonthLocked(paymentMonth)) {
            return res.status(409).json({ error: `Payment approval blocked for locked month: ${paymentMonth}` });
        }

        db.prepare(`
            UPDATE payments
            SET approved = 1,
                approved_by = ?,
                approved_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(req.user?.email || 'admin@earlybird.com', numericId);

        ledgerService.ensurePaymentJournalByPaymentId(numericId, {
            tenantId: req.tenantId || defaultTenantId,
            actor: req.user?.email || 'admin@earlybird.com',
            source: 'BILLING_APPROVAL'
        });

        res.json({
            success: true,
            payment: {
                paymentId: `PAY${payment.id}`,
                customerId: payment.customerId,
                amount: Number(payment.amount || 0),
                date: payment.date,
                mode: payment.method || null,
                reference: payment.notes || '',
                approved: true
            }
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// BILLING: closeMonthlyBill
app.put('/api/billing/close', requireAdmin, (req, res) => {
    try {
        const { month } = req.body;
        if (!month || !/^\d{4}-\d{2}$/.test(String(month))) {
            return res.status(400).json({ error: 'month is required in YYYY-MM format' });
        }
        const info = db.prepare(`
            UPDATE bills
            SET status = 'CLOSED'
            WHERE month = ?
        `).run(String(month));
        monthLockService.setMonthLock(String(month), true, {
            actor: req.user?.email || 'admin@earlybird.com',
            reason: 'Billing month closed'
        });
        res.json({ success: true, closed: Number(info.changes || 0), month: String(month), locked: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// BILLING: reopenMonthlyBill (explicit unlock flow)
app.put('/api/billing/reopen', requireAdmin, (req, res) => {
    try {
        const { month } = req.body;
        if (!month || !/^\d{4}-\d{2}$/.test(String(month))) {
            return res.status(400).json({ error: 'month is required in YYYY-MM format' });
        }
        const info = db.prepare(`
            UPDATE bills
            SET status = CASE WHEN COALESCE(balance, 0) <= 0 THEN 'PAID' ELSE 'UNPAID' END
            WHERE month = ?
        `).run(String(month));
        monthLockService.setMonthLock(String(month), false, {
            actor: req.user?.email || 'admin@earlybird.com',
            reason: 'Billing month reopened'
        });
        res.json({ success: true, reopened: Number(info.changes || 0), month: String(month), locked: false });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// BILLING: month lock status
app.get('/api/billing/locks', requireAdmin, (req, res) => {
    try {
        res.json(monthLockService.listLocks());
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// BILLING: generateBillingSnapshot
app.post('/api/billing/snapshot', requireAdmin, (req, res) => {
    try {
        const m = String(req.body?.month || new Date().toISOString().slice(0, 7));
        if (!/^\d{4}-\d{2}$/.test(m)) {
            return res.status(400).json({ error: 'month must be YYYY-MM' });
        }
        monthLockService.assertMonthWritable(m, 'Billing snapshot blocked for locked month');

        const rows = db.prepare(`
            SELECT
                c.id as customerPk,
                c.customer_id as customerId,
                p.product_id as productId,
                p.name as productName,
                COALESCE(s.price, p.price, 0) as rate,
                SUM(d.qty) as qty
            FROM deliveries d
            JOIN subscriptions s ON d.sub_id = s.id
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
            WHERE d.status = 'DONE'
              AND substr(d.date, 1, 7) = ?
            GROUP BY c.id, c.customer_id, p.product_id, p.name, rate
            ORDER BY c.customer_id ASC
        `).all(m);

        const byCustomer = new Map();
        rows.forEach(r => {
            const key = r.customerId;
            if (!byCustomer.has(key)) {
                byCustomer.set(key, {
                    customerPk: r.customerPk,
                    customerId: r.customerId,
                    month: m,
                    items: [],
                    total: 0
                });
            }
            const rec = byCustomer.get(key);
            const qty = Number(r.qty || 0);
            const rate = Number(r.rate || 0);
            const amount = qty * rate;
            rec.items.push({
                productId: r.productId,
                name: r.productName || r.productId,
                rate,
                qty,
                amount
            });
            rec.total += amount;
        });

        const persist = db.transaction((entries) => {
            db.prepare('DELETE FROM billing_snapshots WHERE month = ?').run(m);
            const ins = db.prepare(`
                INSERT INTO billing_snapshots (month, customer_id, snapshot_json, created_at)
                VALUES (?, ?, ?, CURRENT_TIMESTAMP)
            `);
            entries.forEach(e => {
                ins.run(m, e.customerPk, JSON.stringify({
                    month: e.month,
                    customerId: e.customerId,
                    items: e.items,
                    total: e.total
                }));
            });
        });
        const entries = Array.from(byCustomer.values());
        persist(entries);

        res.json({ success: true, month: m, customerCount: entries.length });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ═══════════════════════════════════════════════════════════════
// BATCH 2: MASTERSHEET, MASTER DATA, CONFIG, ROUTES, WHATSAPP, TRACKING, SUPPLIER
// ═══════════════════════════════════════════════════════════════

// MASTERSHEET: exportInExcelFormat
app.get('/api/mastersheet/export-excel', requireAdmin, (req, res) => {
    try {
        const month = req.query.month || new Date().toISOString().slice(0, 7);
        const customerConditions = [];
        appendScopedAreaCondition(req, customerConditions, 'c.area_id');
        const customerWhere = customerConditions.length ? `WHERE ${customerConditions.join(' AND ')}` : '';
        const customers = db.prepare(`
            SELECT
                c.customer_id as customerId,
                c.name,
                c.mobile,
                c.address,
                a.area_id as areaId,
                c.sub_area as subArea,
                COALESCE(c.balance, 0) as balance,
                c.status
            FROM customers c
            LEFT JOIN areas a ON c.area_id = a.id
            ${customerWhere}
            ORDER BY c.name ASC
        `).all();
        const deliveryConditions = ['d.date LIKE ?'];
        const deliveryValues = [`${month}%`];
        appendScopedAreaCondition(req, deliveryConditions, 'c.area_id');
        const deliveries = db.prepare(`
            SELECT
                d.id as deliveryId,
                c.customer_id as customerId,
                p.product_id as productId,
                d.date,
                d.qty,
                d.status,
                d.shift
            FROM deliveries d
            JOIN customers c ON d.customer_id = c.id
            LEFT JOIN products p ON d.product_id = p.id
            WHERE ${deliveryConditions.join(' AND ')}
            ORDER BY d.date ASC, d.id ASC
        `).all(...deliveryValues);
        const products = db.prepare(`
            SELECT product_id as productId, name, unit, price, status, category
            FROM products
            ORDER BY name ASC
        `).all();

        const data = {
            month,
            customers: customers.map(c => ({ ...c, balance: Number(c.balance || 0) })),
            deliveries: deliveries.map(d => ({ ...d, qty: Number(d.qty || 0) })),
            products: products.map(p => ({ ...p, price: Number(p.price || 0) }))
        };
        res.json({ format: 'json-excel', data, downloadUrl: `/api/mastersheet/export?month=${month}` });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// MASTER DATA: deleteArea
app.delete('/api/areas/:id', requireAdmin, (req, res) => {
    try {
        const info = db.prepare('DELETE FROM areas WHERE area_id = ?').run(String(req.params.id));
        if (!info.changes) return res.status(404).json({ error: 'Area not found' });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// MASTER DATA: addSubArea
app.post('/api/subareas', requireAdmin, (req, res) => {
    try {
        const areaId = String(req.body?.areaId || '').trim();
        const name = String(req.body?.name || req.body?.subAreaName || '').trim();
        if (!areaId || !name) return res.status(400).json({ error: 'areaId and name are required' });
        const area = db.prepare('SELECT id FROM areas WHERE area_id = ?').get(areaId);
        if (!area) return res.status(404).json({ error: 'Area not found' });

        const created = ensureSubAreaRecord(area.id, areaId, name);
        const subAreaId = created?.subAreaId || idGenerator.nextSubAreaId();

        res.json({
            subAreaId,
            areaId,
            name: created?.name || name,
            createdAt: new Date().toISOString()
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
app.get('/api/subareas', requireRoles(['ADMIN', 'DELIVERY', 'MARKETING']), (req, res) => {
    try {
        const areaId = req.query.areaId ? String(req.query.areaId) : '';
        const conditions = [];
        const values = [];
        if (areaId) {
            conditions.push('a.area_id = ?');
            values.push(areaId);
        }
        appendScopedAreaCondition(req, conditions, 'a.id');
        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const rows = db.prepare(`
            SELECT
                sa.sub_area_id as subAreaId,
                a.area_id as areaId,
                sa.name,
                sa.created_at as createdAt
            FROM sub_areas sa
            JOIN areas a ON sa.area_id = a.id
            ${where}
            ORDER BY a.area_id ASC, sa.name ASC
        `).all(...values);
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// [DEDUP] products/:id PUT — primary definition at line 873
// [REMOVED] Superseded by RBAC-protected toggle at 2299


// CONFIG: getConfigValue
app.get('/api/config/:key', requireAdmin, (req, res) => {
    try {
        const row = db.prepare('SELECT value FROM config WHERE key = ?').get(req.params.key);
        let value = null;
        if (row && row.value !== null && row.value !== undefined) {
            try {
                value = JSON.parse(row.value);
            } catch (_e) {
                value = row.value;
            }
        }
        res.json({ key: req.params.key, value });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// CONFIG: setConfigValue
app.put('/api/config/:key', requireAdmin, (req, res) => {
    try {
        const payload = req.body?.value;
        const asText = typeof payload === 'string' ? payload : JSON.stringify(payload);
        db.prepare(`
            INSERT INTO config (key, value, updated_at)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(key) DO UPDATE SET
                value = excluded.value,
                updated_at = CURRENT_TIMESTAMP
        `).run(req.params.key, asText);
        res.json({ success: true, key: req.params.key, value: payload });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// CONFIG: getAdminInitData
app.get('/api/admin/init-data', requireAdmin, (req, res) => {
    try {
        const counts = {
            customers: db.prepare('SELECT COUNT(*) as c FROM customers').get().c || 0,
            subscriptions: db.prepare('SELECT COUNT(*) as c FROM subscriptions').get().c || 0,
            products: db.prepare('SELECT COUNT(*) as c FROM products').get().c || 0,
            areas: db.prepare('SELECT COUNT(*) as c FROM areas').get().c || 0,
            users: db.prepare('SELECT COUNT(*) as c FROM users').get().c || 0,
            deliveryUsers: db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'DELIVERY' AND active = 1`).get().c || 0
        };
        res.json(counts);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// CONFIG: getDeliveryUsers
app.get('/api/users/delivery', requireRoles(['ADMIN', 'MARKETING']), (req, res) => {
    try {
        const rows = db.prepare(`
            SELECT uid, email, name, role, active
            FROM users
            WHERE role = 'DELIVERY' AND active = 1
            ORDER BY email ASC
        `).all();
        res.json(rows.map(u => ({ ...u, status: u.active ? 'ACTIVE' : 'INACTIVE' })));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// CONFIG: getMarketingUsers
app.get('/api/users/marketing', requireAdmin, (req, res) => {
    try {
        const rows = db.prepare(`
            SELECT uid, email, name, role, active
            FROM users
            WHERE role = 'MARKETING' AND active = 1
            ORDER BY email ASC
        `).all();
        res.json(rows.map(u => ({ ...u, status: u.active ? 'ACTIVE' : 'INACTIVE' })));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ROUTE: getRouteAnalytics
// ROUTE: assignDeliveryBoyToArea

// [DEDUP] whatsapp/send — primary definition at line 141
// WHATSAPP: sendWhatsAppMedia
// WHATSAPP: sendDeliveryNotification
// WHATSAPP: sendPaymentConfirmation
// WHATSAPP: sendOverdueReminder
// WHATSAPP: bulkSendBills
// WHATSAPP: createWhatsAppTemplate
// WHATSAPP: deleteWhatsAppTemplate
// WHATSAPP: getTemplateStatus

// TRACKING: getMyDeliveryBoyLocation
// TRACKING: getLocationHistory
// TRACKING: getTrackingConfig
// TRACKING: isDeliveryBoyNearby

// SUPPLIER: updateSupplier

// IMPORT/EXPORT extras
function csvEscapeCell(value) {
    const raw = value === undefined || value === null ? '' : String(value);
    if (/[",\n]/.test(raw)) return `"${raw.replace(/"/g, '""')}"`;
    return raw;
}

function rowsToCsv(rows, fields) {
    const header = fields.join(',');
    if (!rows || !rows.length) return header;
    const lines = rows.map((row) => fields.map((field) => csvEscapeCell(row[field])).join(','));
    return [header, ...lines].join('\n');
}

function parseCsvText(csvText) {
    const text = String(csvText || '').replace(/\r/g, '').trim();
    if (!text) return [];

    const parseLine = (line) => {
        const values = [];
        let current = '';
        let inQuotes = false;
        for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            const next = line[i + 1];
            if (ch === '"' && inQuotes && next === '"') {
                current += '"';
                i++;
                continue;
            }
            if (ch === '"') {
                inQuotes = !inQuotes;
                continue;
            }
            if (ch === ',' && !inQuotes) {
                values.push(current);
                current = '';
                continue;
            }
            current += ch;
        }
        values.push(current);
        return values;
    };

    const lines = text.split('\n').filter((line) => line.trim().length > 0);
    if (lines.length < 2) return [];

    const headers = parseLine(lines[0]).map((h) => String(h || '').trim());
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
        const values = parseLine(lines[i]);
        const row = {};
        headers.forEach((h, idx) => {
            if (h) row[h] = (values[idx] ?? '').trim();
        });
        if (Object.keys(row).length) rows.push(row);
    }
    return rows;
}

function normalizeImportExportType(type) {
    return String(type || '').trim().toUpperCase();
}

function resolveImportExportSheetName(type) {
    const map = {
        CUSTOMERS: 'customers',
        SUBSCRIPTIONS: 'subscriptions',
        PRODUCTS: 'products',
        AREAS: 'areas',
        USERS: 'users',
        SUPPLIERS: 'suppliers',
        DELIVERIES: 'deliveries',
        PAYMENTS: 'payments',
        BILLS: 'bills'
    };
    return map[normalizeImportExportType(type)] || null;
}

function buildExportPayloadByType(type, scopedAreaIds = null) {
    const normalized = normalizeImportExportType(type);
    const areaScope = buildAreaScopeCondition(scopedAreaIds, 'c.area_id');

    if (normalized === 'CUSTOMERS') {
        const conditions = [];
        if (areaScope) conditions.push(areaScope);
        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

        const rows = db.prepare(`
            SELECT
                c.customer_id as customerId,
                c.name,
                c.mobile,
                c.address,
                a.area_id as areaId,
                c.sub_area as subArea,
                c.status,
                c.marketing_by as marketingBy,
                c.payment_mode as paymentMode
            FROM customers c
            LEFT JOIN areas a ON c.area_id = a.id
            ${where}
            ORDER BY c.id DESC
        `).all();
        return {
            rows,
            fields: ['customerId', 'name', 'mobile', 'address', 'areaId', 'subArea', 'status', 'marketingBy', 'paymentMode'],
            filename: 'customers.csv'
        };
    }

    if (normalized === 'SUBSCRIPTIONS') {
        const conditions = [];
        if (areaScope) conditions.push(areaScope);
        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

        const rows = db.prepare(`
            SELECT
                s.sub_id as subId,
                c.customer_id as customerId,
                p.product_id as productId,
                s.status,
                s.default_qty as defaultQty,
                s.shift,
                s.start_date as startDate,
                s.schedule_type as scheduleType,
                s.price
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
            ${where}
            ORDER BY s.id DESC
        `).all();
        return {
            rows,
            fields: ['subId', 'customerId', 'productId', 'status', 'defaultQty', 'shift', 'startDate', 'scheduleType', 'price'],
            filename: 'subscriptions.csv'
        };
    }

    if (normalized === 'PRODUCTS') {
        const rows = db.prepare(`
            SELECT
                product_id as productId,
                name,
                unit,
                price,
                category,
                status
            FROM products
            ORDER BY name ASC
        `).all();
        return {
            rows,
            fields: ['productId', 'name', 'unit', 'price', 'category', 'status'],
            filename: 'products.csv'
        };
    }

    if (normalized === 'AREAS') {
        const rows = db.prepare(`
            SELECT
                a.area_id as areaId,
                a.name,
                a.shifts,
                COALESCE(GROUP_CONCAT(sa.name, ', '), '') as subAreas
            FROM areas
            a
            LEFT JOIN sub_areas sa ON sa.area_id = a.id
            GROUP BY a.id, a.area_id, a.name, a.shifts
            ORDER BY a.name ASC
        `).all();
        return {
            rows,
            fields: ['areaId', 'name', 'shifts', 'subAreas'],
            filename: 'areas.csv'
        };
    }

    if (normalized === 'DELIVERIES') {
        const conditions = [`date(d.date) >= date('now', '-30 day')`];
        if (areaScope) conditions.push(areaScope);

        const rows = db.prepare(`
            SELECT
                d.date,
                c.customer_id as customerId,
                p.product_id as productId,
                d.qty,
                d.status,
                d.shift,
                COALESCE(u.email, '') as deliveryUser
            FROM deliveries d
            LEFT JOIN customers c ON d.customer_id = c.id
            LEFT JOIN products p ON d.product_id = p.id
            LEFT JOIN users u ON c.delivery_user_id = u.id
            WHERE ${conditions.join(' AND ')}
            ORDER BY date(d.date) DESC, d.id DESC
        `).all();
        return {
            rows,
            fields: ['date', 'customerId', 'productId', 'qty', 'status', 'shift', 'deliveryUser'],
            filename: 'deliveries.csv'
        };
    }

    return null;
}

function importSheetData(sheetName, data) {
    const tableMap = {
        customers: 'customers',
        subscriptions: 'subscriptions',
        products: 'products',
        areas: 'areas',
        users: 'users',
        suppliers: 'suppliers',
        deliveries: 'deliveries',
        payments: 'payments',
        bills: 'bills'
    };
    const table = tableMap[String(sheetName || '').toLowerCase()];
    if (!table) {
        const err = new Error(`Unsupported sheetName: ${sheetName}`);
        err.statusCode = 400;
        throw err;
    }
    if (!Array.isArray(data)) {
        const err = new Error('data[] is required');
        err.statusCode = 400;
        throw err;
    }

    const toSnake = (k) => String(k).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
    const alias = {
        customerid: 'customer_id',
        customer_id: 'customer_id',
        productid: 'product_id',
        product_id: 'product_id',
        subid: 'sub_id',
        sub_id: 'sub_id',
        areaid: 'area_id',
        area_id: 'area_id',
        deliveryuserid: 'delivery_user_id',
        delivery_user_id: 'delivery_user_id',
        paidamount: 'paid_amount',
        paid_amount: 'paid_amount',
        totalqty: 'total_qty',
        total_qty: 'total_qty',
        prevbalance: 'prev_balance',
        prev_balance: 'prev_balance',
        paymentterms: 'payment_terms',
        payment_terms: 'payment_terms',
        housephotourl: 'house_photo_url',
        house_photo_url: 'house_photo_url',
        schedulejson: 'schedule_json',
        schedule_json: 'schedule_json',
        scheduletype: 'schedule_type',
        schedule_type: 'schedule_type',
        startdate: 'start_date',
        start_date: 'start_date'
    };

    const tableCols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
    const tableSet = new Set(tableCols);
    const importFingerprint = createImportFingerprint({
        source: 'IMPORT_EXPORT',
        entityType: table,
        rows: data
    });

    const existingImport = db.prepare(`
        SELECT
            import_id as importId,
            row_count as rowCount,
            status,
            details_json as detailsJson
        FROM import_history
        WHERE entity_type = ?
          AND fingerprint = ?
          AND status = 'COMPLETED'
        ORDER BY datetime(committed_at) DESC
        LIMIT 1
    `).get(table, importFingerprint);
    if (existingImport) {
        return {
            importId: existingImport.importId,
            entity: table,
            requestedRows: data.length,
            inserted: 0,
            skipped: data.length,
            replay: true,
            fingerprint: importFingerprint
        };
    }

    const resolveFk = (targetTable, targetColumn, incoming) => {
        if (incoming === undefined || incoming === null || incoming === '') return null;
        if (Number.isInteger(Number(incoming))) return Number(incoming);
        const row = db.prepare(`SELECT id FROM ${targetTable} WHERE ${targetColumn} = ?`).get(String(incoming));
        return row ? row.id : null;
    };

    const existingNames = table === 'customers'
        ? db.prepare('SELECT name FROM customers').all().map(r => String(r.name || ''))
        : [];

    let inserted = 0;
    let skipped = 0;

    const singleConflictMap = {
        areas: ['area_id'],
        products: ['product_id'],
        users: ['email'],
        suppliers: ['supplier_id'],
        customers: ['customer_id'],
        subscriptions: ['sub_id']
    };

    function buildInsertStatement(finalCols) {
        const placeholders = finalCols.map(() => '?').join(', ');
        let conflictCols = null;

        if (table === 'bills' && finalCols.includes('customer_id') && finalCols.includes('month')) {
            conflictCols = ['customer_id', 'month'];
        } else if (singleConflictMap[table]) {
            const required = singleConflictMap[table];
            if (required.every((c) => finalCols.includes(c))) {
                conflictCols = required;
            }
        }

        if (!conflictCols) {
            return db.prepare(`INSERT INTO ${table} (${finalCols.join(', ')}) VALUES (${placeholders})`);
        }

        const updateCols = finalCols.filter((c) =>
            c !== 'id' &&
            c !== 'created_at' &&
            !conflictCols.includes(c)
        );
        if (!updateCols.length) {
            return db.prepare(`
                INSERT INTO ${table} (${finalCols.join(', ')})
                VALUES (${placeholders})
                ON CONFLICT(${conflictCols.join(', ')}) DO NOTHING
            `);
        }

        const assignments = updateCols.map((c) => `${c} = excluded.${c}`).join(', ');
        return db.prepare(`
            INSERT INTO ${table} (${finalCols.join(', ')})
            VALUES (${placeholders})
            ON CONFLICT(${conflictCols.join(', ')}) DO UPDATE SET
                ${assignments}
        `);
    }

    const tx = db.transaction((rows) => {
        rows.forEach((raw, idx) => {
            const normalized = {};
            let areaSubAreaNames = [];
            Object.entries(raw || {}).forEach(([key, val]) => {
                const snake = toSnake(key);
                const col = alias[snake] || snake;
                normalized[col] = val;
            });

            if (table === 'customers') {
                if (normalized.name) {
                    const dup = existingNames.find(n => isFuzzyMatch(n, String(normalized.name)));
                    if (dup) {
                        skipped++;
                        return;
                    }
                }
                if (!normalized.customer_id) normalized.customer_id = idGenerator.nextCustomerId();
                if (normalized.area_id !== undefined) {
                    normalized.area_id = resolveFk('areas', 'area_id', normalized.area_id);
                }
                if (normalized.delivery_user_id !== undefined) {
                    normalized.delivery_user_id = resolveFk('users', 'email', normalized.delivery_user_id);
                }
            }

            if (table === 'subscriptions') {
                if (!normalized.sub_id) normalized.sub_id = idGenerator.nextSubscriptionId();
                normalized.customer_id = resolveFk('customers', 'customer_id', normalized.customer_id);
                normalized.product_id = resolveFk('products', 'product_id', normalized.product_id);
                if (!normalized.customer_id || !normalized.product_id) {
                    skipped++;
                    return;
                }
            }

            if (table === 'deliveries') {
                normalized.sub_id = resolveFk('subscriptions', 'sub_id', normalized.sub_id);
                normalized.customer_id = resolveFk('customers', 'customer_id', normalized.customer_id);
                normalized.product_id = resolveFk('products', 'product_id', normalized.product_id);
                if (!normalized.sub_id || !normalized.date) {
                    skipped++;
                    return;
                }
            }

            if (table === 'payments') {
                normalized.customer_id = resolveFk('customers', 'customer_id', normalized.customer_id);
                if (!normalized.customer_id || !normalized.amount) {
                    skipped++;
                    return;
                }
                normalized.date = normalized.date || new Date().toISOString();
                const paymentMonth = String(normalized.date).slice(0, 7);
                monthLockService.assertMonthWritable(paymentMonth, 'Payments import blocked for locked month');
                normalized.method = normalized.method || normalized.mode || 'CASH';
                normalized.reference = normalized.reference || normalized.ref || '';
            }

            if (table === 'bills') {
                normalized.customer_id = resolveFk('customers', 'customer_id', normalized.customer_id);
                if (!normalized.customer_id || !normalized.month) {
                    skipped++;
                    return;
                }
                normalized.month = monthLockService.normalizeMonth(normalized.month);
                if (!normalized.month) {
                    skipped++;
                    return;
                }
                monthLockService.assertMonthWritable(normalized.month, 'Bills import blocked for locked month');
            }

            if (table === 'areas' && !normalized.area_id) {
                normalized.area_id = idGenerator.nextAreaId();
            }
            if (table === 'areas') {
                areaSubAreaNames = normalizeSubAreaList(
                    normalized.subAreas ||
                    normalized.subareas ||
                    normalized.sub_area ||
                    normalized.sub_areas ||
                    ''
                );
                delete normalized.subAreas;
                delete normalized.subareas;
                delete normalized.sub_area;
                delete normalized.sub_areas;
            }
            if (table === 'products' && !normalized.product_id) {
                normalized.product_id = idGenerator.nextProductId();
            }
            if (table === 'suppliers' && !normalized.supplier_id) {
                normalized.supplier_id = idGenerator.nextSupplierId();
            }
            if (table === 'users' && normalized.active !== undefined) {
                normalized.active = String(normalized.active).toUpperCase() === 'FALSE' ? 0 : 1;
            }

            const finalCols = Object.keys(normalized).filter(c => tableSet.has(c));
            if (!finalCols.length) {
                skipped++;
                return;
            }

            const stmt = buildInsertStatement(finalCols);
            stmt.run(...finalCols.map(c => normalized[c]));
            if (table === 'areas' && normalized.area_id) {
                const area = db.prepare('SELECT id, area_id as areaId FROM areas WHERE area_id = ?').get(String(normalized.area_id));
                if (area) {
                    syncAreaSubAreas(area.id, area.areaId, areaSubAreaNames);
                }
            }
            inserted++;
        });
    });

    tx(data);

    const importId = `IMP${Date.now()}`;
    db.prepare(`
        INSERT INTO import_history (import_id, entity_type, source, fingerprint, row_count, status, details_json, committed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `).run(importId, table, 'IMPORT_EXPORT', importFingerprint, inserted, 'COMPLETED', JSON.stringify({
        requestedRows: data.length,
        inserted,
        skipped,
        fingerprint: importFingerprint
    }));

    return {
        importId,
        entity: table,
        requestedRows: data.length,
        inserted,
        skipped,
        replay: false,
        fingerprint: importFingerprint
    };
}

registerImportExportRoutes({
    app,
    db,
    requireAdmin,
    getScopedAreaIds,
    buildAreaScopeCondition,
    buildExportPayloadByType,
    rowsToCsv,
    normalizeImportExportType,
    resolveImportExportSheetName,
    parseCsvText,
    importSheetData
});


// TEMPLATE SERVICE: createSubTemplate

// TEMPLATE SERVICE: updateSubTemplate

// TEMPLATE SERVICE: deleteSubTemplate

// ═══════════════════════════════════════════════════════════════
// BATCH 3a: ALERTS, ANALYTICS, REQUESTS & APPROVALS
// ═══════════════════════════════════════════════════════════════

function getCustomerPkFromExternalId(customerId) {
    if (!customerId) return null;
    const row = db.prepare('SELECT id FROM customers WHERE customer_id = ?').get(String(customerId));
    return row ? row.id : null;
}

function createSqlAlert({ type, category, customerId = null, data = {}, status = 'UNREAD', alertId = null }) {
    const resolvedAlertId = alertId || `ALR${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const customerPk = getCustomerPkFromExternalId(customerId);
    db.prepare(`
        INSERT INTO alerts (alert_id, type, category, customer_id, data_json, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `).run(
        resolvedAlertId,
        type || 'GENERIC',
        category || 'GENERAL',
        customerPk,
        JSON.stringify(data || {}),
        status || 'UNREAD'
    );
    return resolvedAlertId;
}

function isoDate(input = new Date()) {
    return new Date(input).toISOString().slice(0, 10);
}

function currentMonthStr(input = new Date()) {
    return new Date(input).toISOString().slice(0, 7);
}

const TRIGGER_CONFIG_KEY = 'trigger_scheduler_config_v1';
const schedulerRunByToken = new Map();

function buildDefaultTriggerSchedulerConfig() {
    return {
        enabled: true,
        timezone: DEFAULT_TRIGGER_TIMEZONE,
        schedules: { ...DEFAULT_TRIGGER_SCHEDULES }
    };
}

function isValidTimezone(tz) {
    const timezone = String(tz || '').trim();
    if (!timezone) return false;
    try {
        Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date());
        return true;
    } catch (_e) {
        return false;
    }
}

function validateTriggerSchedulerConfig(config) {
    if (!isValidTimezone(config.timezone)) {
        const err = new Error(`Invalid timezone: ${config.timezone}`);
        err.code = 'INVALID_TIMEZONE';
        throw err;
    }

    Object.entries(config.schedules || {}).forEach(([name, expression]) => {
        if (!Object.prototype.hasOwnProperty.call(DEFAULT_TRIGGER_SCHEDULES, name)) return;
        if (!isValidCronExpression(expression)) {
            const err = new Error(`Invalid cron expression for ${name}: ${expression}`);
            err.code = 'INVALID_CRON';
            throw err;
        }
    });
}

function normalizeTriggerSchedulerConfig(value) {
    const defaults = buildDefaultTriggerSchedulerConfig();
    const next = {
        enabled: value?.enabled !== false,
        timezone: defaults.timezone,
        schedules: { ...defaults.schedules }
    };

    if (typeof value?.timezone === 'string' && value.timezone.trim()) {
        next.timezone = value.timezone.trim();
    }

    if (value && typeof value.schedules === 'object' && value.schedules) {
        Object.keys(defaults.schedules).forEach((name) => {
            const candidate = value.schedules[name];
            if (candidate === undefined || candidate === null) return;
            const expr = String(candidate).trim();
            if (!expr) return;
            next.schedules[name] = expr;
        });
    }

    validateTriggerSchedulerConfig(next);
    return next;
}

function mergeTriggerSchedulerConfig(currentConfig, patch = {}) {
    const base = normalizeTriggerSchedulerConfig(currentConfig || buildDefaultTriggerSchedulerConfig());
    const merged = {
        enabled: base.enabled,
        timezone: base.timezone,
        schedules: { ...base.schedules }
    };

    if (Object.prototype.hasOwnProperty.call(patch, 'enabled')) {
        merged.enabled = patch.enabled !== false;
    }
    if (typeof patch.timezone === 'string' && patch.timezone.trim()) {
        merged.timezone = patch.timezone.trim();
    }
    if (patch && typeof patch.schedules === 'object' && patch.schedules) {
        Object.keys(DEFAULT_TRIGGER_SCHEDULES).forEach((name) => {
            if (!Object.prototype.hasOwnProperty.call(patch.schedules, name)) return;
            const candidate = patch.schedules[name];
            if (candidate === undefined || candidate === null) return;
            const expr = String(candidate).trim();
            if (!expr) return;
            merged.schedules[name] = expr;
        });
    }

    validateTriggerSchedulerConfig(merged);
    return merged;
}

function loadPersistedTriggerSchedulerConfig() {
    const defaults = buildDefaultTriggerSchedulerConfig();
    try {
        const row = db.prepare('SELECT value FROM config WHERE key = ?').get(TRIGGER_CONFIG_KEY);
        if (!row || !row.value) return defaults;
        const parsed = JSON.parse(row.value);
        return mergeTriggerSchedulerConfig(defaults, parsed || {});
    } catch (e) {
        console.warn('[TRIGGERS] Failed to load persisted trigger config, using defaults:', e.message);
        return defaults;
    }
}

function persistTriggerSchedulerConfig(config) {
    const normalized = normalizeTriggerSchedulerConfig(config);
    db.prepare(`
        INSERT INTO config (key, value, updated_at)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(key) DO UPDATE SET
            value = excluded.value,
            updated_at = CURRENT_TIMESTAMP
    `).run(TRIGGER_CONFIG_KEY, JSON.stringify(normalized));
}

function hasTriggerBlueprintChanged(before, after) {
    if (!before || !after) return true;
    if (before.timezone !== after.timezone) return true;
    return Object.keys(DEFAULT_TRIGGER_SCHEDULES).some(
        (name) => String(before.schedules?.[name] || '') !== String(after.schedules?.[name] || '')
    );
}

function encodeSchedulerResult(value) {
    try {
        const encoded = JSON.stringify(value ?? null);
        if (encoded.length <= 20000) return encoded;
        return JSON.stringify({ truncated: true, preview: encoded.slice(0, 20000) });
    } catch (_e) {
        return JSON.stringify({ nonSerializable: true });
    }
}

function markSchedulerRunComplete(runId, payload = {}) {
    db.prepare(`
        UPDATE scheduler_runs
        SET status = ?,
            finished_at = ?,
            duration_ms = ?,
            error_message = ?,
            result_json = ?
        WHERE run_id = ?
    `).run(
        payload.status || 'FAILED',
        payload.finishedAt || new Date().toISOString(),
        Number(payload.durationMs || 0),
        payload.error ? String(payload.error) : null,
        encodeSchedulerResult(payload.result),
        runId
    );
}

function recordSchedulerRunStart(payload = {}) {
    const runId = `SCH${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    db.prepare(`
        INSERT INTO scheduler_runs (
            run_id, job_name, source, status, started_at
        ) VALUES (?, ?, ?, 'RUNNING', ?)
    `).run(
        runId,
        String(payload.name || ''),
        String(payload.source || 'manual'),
        payload.startedAt || new Date().toISOString()
    );
    return runId;
}

function buildTriggerScheduler(config) {
    const effectiveConfig = normalizeTriggerSchedulerConfig(config);
    return createScheduler({
        handlers: {
            MORNING_6AM: runMorningAutomation,
            MID_MORNING_8AM: runMidMorningAutomation,
            EVENING_8PM: runEveningAutomation,
            MONTHLY_1ST: runMonthlyAutomation,
            AUTO_BACKUP_2AM: runAutoBackupAutomation
        },
        schedules: effectiveConfig.schedules,
        timezone: effectiveConfig.timezone,
        hooks: {
            onStart: (payload) => {
                try {
                    const runId = recordSchedulerRunStart(payload);
                    schedulerRunByToken.set(payload.runToken, runId);
                } catch (e) {
                    console.error('[TRIGGERS] Failed to record scheduler start:', e.message);
                }
            },
            onSuccess: (payload) => {
                try {
                    const runId = schedulerRunByToken.get(payload.runToken);
                    if (!runId) return;
                    markSchedulerRunComplete(runId, {
                        status: 'SUCCESS',
                        finishedAt: payload.finishedAt,
                        durationMs: payload.durationMs,
                        result: payload.result
                    });
                } catch (e) {
                    console.error('[TRIGGERS] Failed to record scheduler success:', e.message);
                } finally {
                    schedulerRunByToken.delete(payload.runToken);
                }
            },
            onFailure: (payload) => {
                try {
                    const runId = schedulerRunByToken.get(payload.runToken);
                    if (!runId) return;
                    markSchedulerRunComplete(runId, {
                        status: 'FAILED',
                        finishedAt: payload.finishedAt,
                        durationMs: payload.durationMs,
                        error: payload.error
                    });
                } catch (e) {
                    console.error('[TRIGGERS] Failed to record scheduler failure:', e.message);
                } finally {
                    schedulerRunByToken.delete(payload.runToken);
                }
            },
            onSkipped: (payload) => {
                try {
                    const runId = `SCH${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
                    db.prepare(`
                        INSERT INTO scheduler_runs (
                            run_id, job_name, source, status, started_at, finished_at, duration_ms, error_message
                        ) VALUES (?, ?, ?, 'SKIPPED', ?, ?, 0, ?)
                    `).run(
                        runId,
                        String(payload.name || ''),
                        String(payload.source || 'manual'),
                        payload.at || new Date().toISOString(),
                        payload.at || new Date().toISOString(),
                        String(payload.reason || 'already_running')
                    );
                } catch (e) {
                    console.error('[TRIGGERS] Failed to record scheduler skip:', e.message);
                }
            }
        }
    });
}

function createSummaryAlert(summaryType, data) {
    return createSqlAlert({
        type: 'SUMMARY',
        category: 'ADMIN',
        data: {
            summaryType,
            ...data
        }
    });
}

function runDailyAttendanceAutomation(dateStr = isoDate()) {
    const row = db.prepare(`
        SELECT
            COUNT(DISTINCT CASE WHEN type = 'START' THEN user_email END) as startedUsers,
            SUM(CASE WHEN type = 'START' THEN 1 ELSE 0 END) as startEvents,
            SUM(CASE WHEN type = 'END' THEN 1 ELSE 0 END) as endEvents
        FROM duty_logs
        WHERE date = ?
    `).get(dateStr) || {};

    return {
        date: dateStr,
        startedUsers: Number(row.startedUsers || 0),
        startEvents: Number(row.startEvents || 0),
        endEvents: Number(row.endEvents || 0)
    };
}

function getDailyMorningSummary(dateStr = isoDate(), scopedAreaIds = null) {
    const dateValue = String(dateStr || '').trim() || isoDate();
    const areaScope = buildAreaScopeCondition(scopedAreaIds, 'c.area_id');

    const deliveryConditions = ['d.date = ?'];
    if (areaScope) deliveryConditions.push(areaScope);
    const d = db.prepare(`
        SELECT
            COUNT(*) as totalDeliveries,
            SUM(CASE WHEN d.status = 'PENDING' THEN 1 ELSE 0 END) as pendingDeliveries
        FROM deliveries d
        LEFT JOIN subscriptions s ON d.sub_id = s.id
        LEFT JOIN customers c ON COALESCE(d.customer_id, s.customer_id) = c.id
        WHERE ${deliveryConditions.join(' AND ')}
    `).get(dateValue) || {};

    const overdueConditions = ['b.balance > 0'];
    if (areaScope) overdueConditions.push(areaScope);
    const overdueCustomers = db.prepare(`
        SELECT COUNT(DISTINCT c.customer_id) as c
        FROM bills b
        JOIN customers c ON b.customer_id = c.id
        WHERE ${overdueConditions.join(' AND ')}
    `).get().c || 0;

    const activeSubConditions = [`UPPER(COALESCE(s.status, 'ACTIVE')) = 'ACTIVE'`];
    if (areaScope) activeSubConditions.push(areaScope);
    const activeSubscriptions = db.prepare(`
        SELECT COUNT(*) as c
        FROM subscriptions s
        JOIN customers c ON s.customer_id = c.id
        WHERE ${activeSubConditions.join(' AND ')}
    `).get().c || 0;

    return {
        date: dateValue,
        totalDeliveries: Number(d.totalDeliveries || 0),
        pendingDeliveries: Number(d.pendingDeliveries || 0),
        overdueCustomers: Number(overdueCustomers || 0),
        activeSubscriptions: Number(activeSubscriptions || 0)
    };
}

function getDailyEveningSummary(dateStr = isoDate(), scopedAreaIds = null) {
    const dateValue = String(dateStr || '').trim() || isoDate();
    const conditions = ['d.date = ?'];
    const areaScope = buildAreaScopeCondition(scopedAreaIds, 'c.area_id');
    if (areaScope) conditions.push(areaScope);

    const row = db.prepare(`
        SELECT
            COUNT(*) as total,
            SUM(CASE WHEN d.status = 'DONE' THEN 1 ELSE 0 END) as completed,
            SUM(CASE WHEN d.status = 'DONE' THEN d.qty ELSE 0 END) as totalQtyDelivered
        FROM deliveries d
        LEFT JOIN subscriptions s ON d.sub_id = s.id
        LEFT JOIN customers c ON COALESCE(d.customer_id, s.customer_id) = c.id
        WHERE ${conditions.join(' AND ')}
    `).get(dateValue) || {};

    const total = Number(row.total || 0);
    const completed = Number(row.completed || 0);
    return {
        date: dateValue,
        completed,
        pending: total - completed,
        totalQtyDelivered: Number(row.totalQtyDelivered || 0)
    };
}

function getMonthlyRevenueSummary(month = currentMonthStr(), scopedAreaIds = null) {
    const monthValue = String(month || '').trim() || currentMonthStr();
    const conditions = ['b.month = ?'];
    const areaScope = buildAreaScopeCondition(scopedAreaIds, 'c.area_id');
    if (areaScope) conditions.push(areaScope);

    const row = db.prepare(`
        SELECT
            COALESCE(SUM(b.amount), 0) as totalBilled,
            COALESCE(SUM(b.paid_amount), 0) as totalCollected,
            COALESCE(SUM(b.balance), 0) as outstanding,
            COUNT(*) as customerCount
        FROM bills b
        JOIN customers c ON b.customer_id = c.id
        WHERE ${conditions.join(' AND ')}
    `).get(monthValue) || {};

    return {
        month: monthValue,
        totalBilled: Number(row.totalBilled || 0),
        totalCollected: Number(row.totalCollected || 0),
        outstanding: Number(row.outstanding || 0),
        customerCount: Number(row.customerCount || 0)
    };
}

function getHourInTimezone(timezone) {
    try {
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone: timezone,
            hour: '2-digit',
            hour12: false
        }).formatToParts(new Date());
        const hourPart = parts.find(p => p.type === 'hour');
        const hourNum = Number(hourPart?.value || NaN);
        if (Number.isInteger(hourNum) && hourNum >= 0 && hourNum <= 23) {
            return hourNum;
        }
    } catch (_e) {
        // Fallback below.
    }
    return new Date().getHours();
}

function hasAlertForDay(type, dayStr, keyValues = {}) {
    const clauses = ['type = ?', 'substr(created_at, 1, 10) = ?'];
    const values = [String(type || ''), String(dayStr || '')];

    Object.entries(keyValues || {}).forEach(([k, v]) => {
        clauses.push('data_json LIKE ?');
        values.push(`%\"${String(k)}\":\"${String(v)}\"%`);
    });

    const row = db.prepare(`
        SELECT alert_id as alertId
        FROM alerts
        WHERE ${clauses.join(' AND ')}
        LIMIT 1
    `).get(...values);
    return !!row;
}

function triggerHighBalanceAlerts(thresholdInput = 1000) {
    const threshold = Number(thresholdInput || 1000);
    const overdue = db.prepare(`
        SELECT c.customer_id as customerId, b.balance, b.month
        FROM bills b
        JOIN customers c ON b.customer_id = c.id
        WHERE b.balance > ?
    `).all(threshold);

    const tx = db.transaction((rows) => {
        rows.forEach(b => {
            createSqlAlert({
                type: 'HIGH_BALANCE',
                category: 'FINANCIAL',
                customerId: b.customerId,
                data: { balance: Number(b.balance || 0), month: b.month }
            });
        });
    });
    tx(overdue);

    return { success: true, generated: overdue.length, threshold };
}

function triggerOverdue40Alerts() {
    const overdue = db.prepare(`
        SELECT c.customer_id as customerId, b.balance, b.month
        FROM bills b
        JOIN customers c ON b.customer_id = c.id
        WHERE b.balance > 0
          AND (julianday('now') - julianday(b.month || '-01')) > 40
    `).all();
    const tx = db.transaction((rows) => {
        rows.forEach(b => {
            createSqlAlert({
                type: 'OVERDUE_40',
                category: 'FINANCIAL',
                customerId: b.customerId,
                data: { balance: Number(b.balance || 0), month: b.month }
            });
        });
    });
    tx(overdue);
    return { success: true, generated: overdue.length };
}

function triggerConsecutiveMissesAlerts() {
    const rows = db.prepare(`
        SELECT
            c.customer_id as customerId,
            d.date as date,
            d.status as status
        FROM deliveries d
        JOIN subscriptions s ON d.sub_id = s.id
        JOIN customers c ON s.customer_id = c.id
        WHERE d.date >= date('now', '-45 day')
        ORDER BY c.customer_id ASC, d.date DESC, d.id DESC
    `).all();

    const grouped = new Map();
    rows.forEach(r => {
        if (!grouped.has(r.customerId)) grouped.set(r.customerId, []);
        const list = grouped.get(r.customerId);
        if (list.length < 3) list.push(r.status);
    });

    let generated = 0;
    const tx = db.transaction(() => {
        grouped.forEach((statuses, customerId) => {
            if (statuses.length >= 3 && statuses.every(st => st === 'SKIPPED' || st === 'CANCELLED')) {
                createSqlAlert({
                    type: 'CONSECUTIVE_MISS',
                    category: 'OPERATIONAL',
                    customerId,
                    data: { statuses }
                });
                generated++;
            }
        });
    });
    tx();

    return { success: true, generated };
}

function triggerDeliveryDelayedAlert() {
    const today = isoDate();
    const timezone = String(triggerSchedulerConfig?.timezone || DEFAULT_TRIGGER_TIMEZONE || 'Asia/Kolkata');
    const nowHour = getHourInTimezone(timezone);
    const cutoffHour = {
        MORNING: 7,
        EVENING: 17
    };

    const candidates = db.prepare(`
        SELECT
            u.email as userEmail,
            UPPER(COALESCE(d.shift, 'MORNING')) as shift,
            COUNT(*) as assignedStops
        FROM users u
        JOIN customers c ON c.delivery_user_id = u.id
        JOIN deliveries d ON d.customer_id = c.id
        WHERE d.date = ?
          AND UPPER(COALESCE(d.status, 'PENDING')) NOT IN ('SKIPPED', 'CANCELLED')
          AND u.active = 1
          AND UPPER(COALESCE(u.role, '')) IN ('DELIVERY', 'DELIVERY_BOY')
        GROUP BY u.email, UPPER(COALESCE(d.shift, 'MORNING'))
    `).all(today);

    const dutyRows = db.prepare(`
        SELECT user_email as userEmail
        FROM duty_logs
        WHERE date = ?
          AND UPPER(type) = 'START'
    `).all(today);
    const startedUsers = new Set(
        dutyRows.map(r => String(r.userEmail || '').trim().toLowerCase()).filter(Boolean)
    );

    const delayedUsers = [];
    let generated = 0;
    const tx = db.transaction((rows) => {
        rows.forEach((row) => {
            const shift = String(row.shift || 'MORNING').toUpperCase();
            const userEmail = String(row.userEmail || '').trim();
            if (!userEmail) return;
            const shouldCheck = Object.prototype.hasOwnProperty.call(cutoffHour, shift);
            if (!shouldCheck) return;
            if (nowHour < cutoffHour[shift]) return;

            const key = userEmail.toLowerCase();
            if (startedUsers.has(key)) return;
            if (hasAlertForDay('DELIVERY_DELAYED', today, { date: today, user: key, shift })) return;

            createSqlAlert({
                type: 'DELIVERY_DELAYED',
                category: 'OPERATIONAL',
                data: {
                    date: today,
                    user: key,
                    shift,
                    cutoffHour: cutoffHour[shift],
                    currentHour: nowHour,
                    timezone,
                    assignedStops: Number(row.assignedStops || 0)
                }
            });
            generated++;
            delayedUsers.push({
                user: key,
                shift,
                assignedStops: Number(row.assignedStops || 0)
            });
        });
    });
    tx(candidates);

    return {
        success: true,
        generated,
        date: today,
        timezone,
        currentHour: nowHour,
        checkedInUsers: startedUsers.size,
        candidates: candidates.length,
        delayedUsers
    };
}

function triggerLowStockAlerts(options = {}) {
    const dateStr = String(options.date || isoDate());
    const thresholdPct = Number(options.thresholdPct || 80);
    const thresholdRatio = Math.max(1, Math.min(100, thresholdPct)) / 100;

    const rows = db.prepare(`
        SELECT
            p.product_id as productId,
            p.name as name,
            COALESCE(p.stock_qty, 0) as stockQty,
            COALESCE(SUM(d.qty), 0) as demandQty
        FROM products p
        LEFT JOIN deliveries d
            ON (
                d.product_id = p.id
                OR d.sub_id IN (
                    SELECT s.id
                    FROM subscriptions s
                    WHERE s.product_id = p.id
                )
            )
           AND d.date = ?
           AND COALESCE(d.qty, 0) > 0
           AND UPPER(COALESCE(d.status, 'PENDING')) NOT IN ('SKIPPED', 'CANCELLED')
        GROUP BY p.id, p.product_id, p.name, p.stock_qty
    `).all(dateStr);

    let generated = 0;
    const matched = [];
    const tx = db.transaction((list) => {
        list.forEach(r => {
            const stockQty = Number(r.stockQty || 0);
            const demandQty = Number(r.demandQty || 0);
            if (stockQty <= 0) return;
            if (demandQty <= 0) return;
            if (demandQty < (stockQty * thresholdRatio)) return;
            if (hasAlertForDay('LOW_STOCK', dateStr, { date: dateStr, productId: String(r.productId || '') })) return;

            createSqlAlert({
                type: 'LOW_STOCK',
                category: 'SUPPLY',
                data: {
                    date: dateStr,
                    productId: r.productId,
                    name: r.name,
                    stockQty,
                    demandQty,
                    thresholdPct: Math.round(thresholdRatio * 100),
                    demandPct: stockQty > 0 ? Number(((demandQty / stockQty) * 100).toFixed(1)) : 0
                }
            });
            generated++;
            matched.push({
                productId: r.productId,
                name: r.name,
                stockQty,
                demandQty
            });
        });
    });
    tx(rows);
    return {
        success: true,
        generated,
        date: dateStr,
        thresholdPct: Math.round(thresholdRatio * 100),
        scannedProducts: rows.length,
        matched
    };
}

function runMorningAutomation() {
    const generation = runDailyGeneration();
    const summary = getDailyMorningSummary();
    const lowStock = triggerLowStockAlerts();
    const alertId = createSummaryAlert('MORNING', {
        ...summary,
        totalCreated: Number(generation?.totalCreated || 0),
        lowStockGenerated: Number(lowStock?.generated || 0)
    });
    return { generation, summary, lowStock, alertId };
}

function runMidMorningAutomation() {
    const delayed = triggerDeliveryDelayedAlert();
    return { delayed };
}

function runEveningAutomation() {
    const summary = getDailyEveningSummary();
    const consecutiveMisses = triggerConsecutiveMissesAlerts();
    const highBalance = triggerHighBalanceAlerts(1000);
    const overdue40 = triggerOverdue40Alerts();
    const attendance = runDailyAttendanceAutomation();
    const alertId = createSummaryAlert('EVENING', {
        ...summary,
        highBalanceGenerated: Number(highBalance?.generated || 0),
        overdue40Generated: Number(overdue40?.generated || 0),
        consecutiveMissesGenerated: Number(consecutiveMisses?.generated || 0),
        attendance
    });
    return { summary, consecutiveMisses, highBalance, overdue40, attendance, alertId };
}

function runMonthlyAutomation() {
    const targetMonth = getPreviousMonthStr(new Date());
    const billing = generateMonthlyBillsForMonth(targetMonth);
    const revenue = getMonthlyRevenueSummary(targetMonth);
    const alertId = createSummaryAlert('MONTHLY', {
        month: targetMonth,
        ...revenue,
        generatedBills: Number(billing?.generated || 0)
    });
    return { month: targetMonth, billing, revenue, alertId };
}

function runAutoBackupAutomation() {
    const label = `Auto_${new Date().toISOString().replace(/[:.]/g, '-')}`;
    const backup = createSqliteBackup(label, 'AUTO');
    return { backup };
}

let triggerSchedulerConfig = loadPersistedTriggerSchedulerConfig();
let triggerScheduler = buildTriggerScheduler(triggerSchedulerConfig);

registerAlertsRoutes({
    app,
    db,
    requireAdmin,
    requireAuth,
    requireRoles,
    appendScopedAreaCondition,
    resolveScopedAlert,
    resolveScopedCustomer,
    getScopedAreaIds,
    createSqlAlert,
    triggerHighBalanceAlerts,
    triggerOverdue40Alerts,
    triggerConsecutiveMissesAlerts,
    triggerDeliveryDelayedAlert,
    triggerLowStockAlerts,
    getDailyMorningSummary,
    getDailyEveningSummary,
    getMonthlyRevenueSummary
});

function getTriggerSchedulerApiConfig() {
    const normalized = normalizeTriggerSchedulerConfig(triggerSchedulerConfig);
    return {
        enabled: normalized.enabled !== false,
        timezone: normalized.timezone,
        schedules: { ...normalized.schedules }
    };
}

function resolveTriggerJobName(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;

    const direct = raw.toUpperCase();
    if (Object.prototype.hasOwnProperty.call(DEFAULT_TRIGGER_SCHEDULES, direct)) {
        return direct;
    }

    const key = raw.toLowerCase();
    const aliases = {
        'morning': 'MORNING_6AM',
        'morning_6am': 'MORNING_6AM',
        'mid-morning': 'MID_MORNING_8AM',
        'mid_morning_8am': 'MID_MORNING_8AM',
        'evening': 'EVENING_8PM',
        'evening_8pm': 'EVENING_8PM',
        'monthly': 'MONTHLY_1ST',
        'monthly_1st': 'MONTHLY_1ST',
        'backup': 'AUTO_BACKUP_2AM',
        'auto_backup_2am': 'AUTO_BACKUP_2AM'
    };
    return aliases[key] || null;
}

async function setupTriggerScheduler(payload = {}) {
    const runStartup = payload.runStartup === true;
    const persist = payload.persist !== false;
    const nextConfig = mergeTriggerSchedulerConfig(triggerSchedulerConfig, payload || {});

    const statusBefore = triggerScheduler.status();
    const wasEnabled = Boolean(statusBefore.enabled);
    const blueprintChanged = hasTriggerBlueprintChanged(triggerSchedulerConfig, nextConfig);

    if (blueprintChanged) {
        try {
            triggerScheduler.stop();
        } catch (_e) {
            // No-op.
        }
        triggerScheduler = buildTriggerScheduler(nextConfig);
    }

    let status = null;
    if (nextConfig.enabled === false) {
        status = triggerScheduler.stop();
    } else {
        status = triggerScheduler.start();
    }

    triggerSchedulerConfig = nextConfig;
    if (persist) {
        persistTriggerSchedulerConfig(triggerSchedulerConfig);
    }

    let startupRun = null;
    if (!wasEnabled && nextConfig.enabled !== false && runStartup) {
        startupRun = await triggerScheduler.runNow('MORNING_6AM', 'setup');
    }

    return {
        success: true,
        enabled: nextConfig.enabled !== false,
        persisted: persist,
        config: getTriggerSchedulerApiConfig(),
        startupRun,
        status
    };
}

registerTriggerRoutes({
    app,
    db,
    requireAdmin,
    setupTriggerScheduler,
    getTriggerSchedulerApiConfig,
    resolveTriggerJobName,
    getSchedulerStatus: () => triggerScheduler.status(),
    runSchedulerNow: (jobName, source) => triggerScheduler.runNow(jobName, source)
});
registerAnalyticsRoutes({
    app,
    db,
    appendScopedAreaCondition
});

registerRequestsRoutes({
    app,
    db,
    requireAdmin,
    requireRoles,
    getScopedAreaIds,
    resolveScopedCustomer
});

// RECONCILIATION: detectBankFormat
registerReconciliationRoutes({
    app,
    requireAdmin,
    reconciliationService,
    sendError,
    appendScopedAreaCondition
});

registerSmartImportRoutes({
    app,
    db,
    requireAdmin,
    isFuzzyMatch,
    monthLockService
});
registerQrRoutes({
    app,
    db,
    requireRoles,
    resolveScopedCustomer
});

function sqlitePathForSql(filePath) {
    return String(filePath || '').replace(/\\/g, '/').replace(/'/g, "''");
}

function createSqliteBackup(label, type = 'MANUAL') {
    fs.mkdirSync(SQL_BACKUP_DIR, { recursive: true });
    const backupId = `BK${Date.now()}`;
    const safeLabel = String(label || `Backup_${new Date().toISOString().slice(0, 10)}`).replace(/[^a-zA-Z0-9_\-]/g, '_');
    const filename = `${backupId}_${safeLabel}.sqlite`;
    const filepath = path.join(SQL_BACKUP_DIR, filename);

    try {
        db.pragma('wal_checkpoint(TRUNCATE)');
    } catch (_) {
        // No-op: older SQLite builds may not support this pragma call path.
    }

    const quotedPath = sqlitePathForSql(filepath);
    db.exec(`VACUUM INTO '${quotedPath}'`);
    const stats = fs.statSync(filepath);

    db.prepare(`
        INSERT INTO backups (backup_id, label, filename, size, type, created_at)
        VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `).run(backupId, safeLabel, filename, Number(stats.size || 0), type);

    return { backupId, label: safeLabel, filename, size: Number(stats.size || 0), type };
}

function restoreSqliteBackup(filepath) {
    const quotedPath = sqlitePathForSql(filepath);
    const mainTables = db.prepare(`
        SELECT name
        FROM sqlite_master
        WHERE type = 'table'
          AND name NOT LIKE 'sqlite_%'
    `).all().map(r => r.name);

    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`ATTACH DATABASE '${quotedPath}' AS bkp`);
    try {
        const backupTables = new Set(
            db.prepare(`
                SELECT name
                FROM bkp.sqlite_master
                WHERE type = 'table'
                  AND name NOT LIKE 'sqlite_%'
            `).all().map(r => r.name)
        );
        const tx = db.transaction(() => {
            mainTables.forEach((table) => {
                if (table === 'backups') return;
                if (!backupTables.has(table)) return;

                const mainCols = db.prepare(`PRAGMA main.table_info(${table})`).all().map(c => c.name);
                const bkpCols = db.prepare(`PRAGMA bkp.table_info(${table})`).all().map(c => c.name);
                const bkpSet = new Set(bkpCols);
                const common = mainCols.filter(c => bkpSet.has(c));
                if (!common.length) return;

                const cols = common.map(c => `"${String(c).replace(/"/g, '""')}"`).join(', ');
                db.exec(`DELETE FROM "${table}"`);
                db.exec(`INSERT INTO "${table}" (${cols}) SELECT ${cols} FROM bkp."${table}"`);
            });
        });
        tx();
    } finally {
        try { db.exec('DETACH DATABASE bkp'); } catch (_) { }
        db.exec('PRAGMA foreign_keys = ON');
    }
}

registerAttendanceRoutes({
    app,
    db,
    requireAdmin,
    requireRoles
});

registerBackupAdminRoutes({
    app,
    db,
    requireAdmin,
    runAutoBackupAutomation,
    createSqliteBackup,
    restoreSqliteBackup,
    sqlBackupDir: SQL_BACKUP_DIR
});

registerSubscriptionTemplateRoutes({
    app,
    db,
    requireRoles,
    getSubscriptionTemplateBundles,
    hasTemplateItemPayload,
    collectTemplateItemPayload,
    normalizeTemplateItems,
    toTemplateProductsJson,
    getSubscriptionTemplateBundleById
});

registerSuppliersRoutesV2({
    app,
    db,
    requireAdmin,
    requireRoles,
    appendScopedAreaCondition,
    getScopedAreaIds,
    mapSupplierRow
});

registerWhatsappRoutesV2({
    app,
    db,
    requireAdmin,
    requireRoles,
    appendScopedAreaCondition
});

registerTrackingDeliveryRoutes({
    app,
    db,
    requireAdmin,
    requireRoles,
    appendScopedAreaCondition,
    resolveScopedCustomer,
    resolveScopedDelivery,
    getScopedAreaIds
});

registerCustomerSelfServiceRoutes({
    app,
    db,
    requireRoles,
    billingService,
    ScopedDb,
    defaultTenantId
});

// Health Check (Must be before static/fallback)
app.get('/health', (req, res) => res.status(200).send('OK'));
app.get('/api/health', (req, res) => res.status(200).send('OK'));

registerSystemErrorRoutes({ app, db, requireAdmin });


app.use(express.static(FRONTEND_PUBLIC_DIR));
registerFallbackRoutes({ app, frontendPublicDir: FRONTEND_PUBLIC_DIR });

const ENABLE_TRIGGER_AUTOSTART = process.env.ENABLE_TRIGGER_AUTOSTART !== '0';
const RUN_STARTUP_MORNING_AUTOMATION = process.env.RUN_STARTUP_MORNING_AUTOMATION !== '0';
const ENABLED_BY_CONFIG = triggerSchedulerConfig.enabled !== false;
const ENABLE_OUTBOX_WORKER_AUTOSTART = process.env.ENABLE_OUTBOX_WORKER_AUTOSTART !== '0';

if (ENABLE_OUTBOX_WORKER_AUTOSTART) {
    try {
        const workerStatus = outboxWorkerService.start();
        log(`[OUTBOX] Worker started (${workerStatus.workerId})`);
    } catch (e) {
        console.error('[OUTBOX] Failed to start worker:', e.message);
    }
} else {
    log('[OUTBOX] Worker auto-start disabled by ENABLE_OUTBOX_WORKER_AUTOSTART=0');
}

if (ENABLE_TRIGGER_AUTOSTART && ENABLED_BY_CONFIG) {
    try {
        const status = triggerScheduler.start();
        log(`[TRIGGERS] Scheduler started (${status.jobCount} jobs)`);
    } catch (e) {
        console.error('[TRIGGERS] Failed to start scheduler:', e.message);
    }

    if (RUN_STARTUP_MORNING_AUTOMATION) {
        triggerScheduler
            .runNow('MORNING_6AM', 'startup')
            .then(() => log('[TRIGGERS] Startup morning automation completed'))
            .catch((e) => console.error('[TRIGGERS] Startup morning automation failed:', e.message));
    }
} else {
    if (!ENABLE_TRIGGER_AUTOSTART) {
        log('[TRIGGERS] Auto-start disabled by ENABLE_TRIGGER_AUTOSTART=0');
    } else {
        log('[TRIGGERS] Auto-start disabled by persisted trigger config');
    }
}


if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`🚀 v3 SERVER on ${PORT} [${Date.now()}]`);
    });
}

module.exports = { app };






