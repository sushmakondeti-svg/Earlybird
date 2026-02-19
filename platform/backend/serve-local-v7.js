const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const fs = require('fs');
const path = require('path');
const admin = require('firebase-admin');

function loadEnvFromDotEnv() {
    const envPath = path.join(__dirname, '..', '.env');
    try {
        if (!fs.existsSync(envPath)) return;
        const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
        for (const line of lines) {
            const trimmed = String(line || '').trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            const eq = trimmed.indexOf('=');
            if (eq <= 0) continue;
            const key = trimmed.slice(0, eq).trim();
            if (process.env[key]) continue;
            const rawValue = trimmed.slice(eq + 1).trim();
            process.env[key] = rawValue.replace(/^"(.*)"$/, '$1');
        }
    } catch (_e) {
        console.warn('[ENV] Failed to load .env file:', _e.message);
    }
}
loadEnvFromDotEnv();

const { validateEnv } = require('./validate-env');
validateEnv(console);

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
const { getSupabaseRuntimeConfig, verifySupabaseAccessToken } = require('./services/supabase-auth-runtime-utils');
const { createTenantContextService } = require('./services/tenant-context-service');
const { createOutboxService } = require('./services/outbox-service');
const { createLedgerService } = require('./services/ledger-service');
const { createSagaOrchestratorService } = require('./services/saga-orchestrator-service');
const { createOutboxWorkerService } = require('./services/outbox-worker-service');
const { createCsrfProtectionService } = require('./services/csrf-protection');
const { createResponseCacheService } = require('./services/response-cache-service');
const { createDeliveryClarificationRequest } = require('./services/delivery-clarification-service');
const {
    createCorrelationMiddleware,
    createRateLimitMiddleware,
    createMutationValidationMiddleware,
    createBodyParserErrorMiddleware
} = require('./services/api-hardening');
const { createImportFingerprint } = require('./services/import-fingerprint');
const { createIdGenerator } = require('./services/id-generator');
const { getCustomerTrustMap } = require('./services/customer-trust-service');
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
const { registerCommissionRoutes } = require('./routes/commission-routes');
const { registerUserAdminRoutes } = require('./routes/user-admin-routes');
const { registerBackupAdminRoutes } = require('./routes/backup-admin-routes');
const { registerSubscriptionTemplateRoutes } = require('./routes/subscription-template-routes.js');
const { registerSuppliersRoutesV2 } = require('./routes/suppliers-routes-v2.js');
const { registerWhatsappRoutesV2 } = require('./routes/whatsapp-routes-v2.js');
const { registerTrackingDeliveryRoutes } = require('./routes/tracking-delivery-routes.js');
const { registerCustomerSelfServiceRoutes } = require('./routes/customer-self-service-routes.js');
const { registerBotRoutes } = require('./routes/bot-routes.js');
const { requireBotKey } = require('./middleware/bot-auth');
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
const IS_POSTGRES = process.env.USE_POSTGRES === 'true';

const app = express();
app.disable('x-powered-by');

// Health Check (Must be before all middleware to avoid DB locks)
app.get('/health', (req, res) => {
    if (!res.getHeader('x-correlation-id')) {
        res.setHeader('x-correlation-id', `health_${Date.now()}`);
    }
    res.status(200).send('OK');
});
app.get('/api/health', (req, res) => {
    if (!res.getHeader('x-correlation-id')) {
        res.setHeader('x-correlation-id', `health_${Date.now()}`);
    }
    res.status(200).send('OK');
});

app.use((req, res, next) => {
    if (!req.path.startsWith('/api')) return next();
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'"
    );
    next();
});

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
const TRACKING_RETENTION_LIMIT = Math.max(1000, Number(process.env.TRACKING_RETENTION_LIMIT || 50000));
const TRACKING_RETENTION_RUN_MINUTES = Math.max(1, Number(process.env.TRACKING_RETENTION_RUN_MINUTES || 15));
const INTEGRATION_CUTOVER_CONFIG_KEY = 'integration_cutover_v1';

function parseJsonSafe(raw, fallback = {}) {
    try {
        if (!raw) return fallback;
        if (typeof raw === 'object') return raw;
        return JSON.parse(String(raw));
    } catch (_e) {
        return fallback;
    }
}

function normalizeIntegrationCutoverConfig(raw = {}) {
    const cfg = raw && typeof raw === 'object' ? raw : {};
    const enabled = cfg.enabled === true;
    const envLegacyWritesDisabled = process.env.BOT_DISABLE_LEGACY_WRITES === '1';
    const disableLegacyWrites = envLegacyWritesDisabled || cfg.disableLegacyWrites === true;
    const mode = String(cfg.mode || (enabled ? 'BOT_PRIMARY' : 'LEGACY')).trim().toUpperCase() || 'LEGACY';
    return {
        enabled,
        mode,
        disableLegacyWrites,
        note: String(cfg.note || '').trim() || '',
        updatedAt: cfg.updatedAt || null,
        updatedBy: cfg.updatedBy || null,
        source: envLegacyWritesDisabled ? 'ENV_OR_CONFIG' : 'CONFIG'
    };
}

async function loadIntegrationCutoverConfig() {
    const row = await db.getAsync('SELECT value FROM config WHERE key = ?', [INTEGRATION_CUTOVER_CONFIG_KEY]);
    return normalizeIntegrationCutoverConfig(parseJsonSafe(row?.value, {}));
}

async function saveIntegrationCutoverConfig(patch = {}, actor = 'system') {
    const current = await loadIntegrationCutoverConfig();
    const next = normalizeIntegrationCutoverConfig({
        ...current,
        ...(patch && typeof patch === 'object' ? patch : {}),
        updatedAt: new Date().toISOString(),
        updatedBy: actor
    });
    await db.runAsync(`
        INSERT INTO config (key, value, updated_at)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(key) DO UPDATE SET
            value = excluded.value,
            updated_at = CURRENT_TIMESTAMP
    `, [INTEGRATION_CUTOVER_CONFIG_KEY, JSON.stringify(next)]);
    return next;
}

async function cleanupTrackingLogs(limit = TRACKING_RETENTION_LIMIT) {
    const safeLimit = Math.max(1000, Number(limit || TRACKING_RETENTION_LIMIT));
    const info = await db.runAsync(`
        DELETE FROM tracking_logs
        WHERE id NOT IN (
            SELECT id
            FROM tracking_logs
            ORDER BY datetime(timestamp) DESC, id DESC
            LIMIT ?
        )
    `, [safeLimit]);
    return {
        success: true,
        retained: safeLimit,
        removed: Number(info?.changes || 0)
    };
}

async function ensureDeliveryUniquenessForPostgres() {
    if (!IS_POSTGRES) return { skipped: true };
    await db.runAsync(`
        DELETE FROM deliveries d
        USING deliveries d2
        WHERE d.sub_id = d2.sub_id
          AND d.date = d2.date
          AND d.id < d2.id
    `);
    await db.runAsync(`
        CREATE UNIQUE INDEX IF NOT EXISTS uq_deliveries_sub_date
        ON deliveries(sub_id, date)
    `);
    return { success: true };
}

let firebaseAuthReady = false;
try {
    if (!admin.apps.length) admin.initializeApp();
    firebaseAuthReady = true;
} catch (e) {
    console.warn('[AUTH] Firebase Admin init failed, secure token verification unavailable:', e.message);
}

const allowInsecureDevJwt =
    process.env.ALLOW_INSECURE_DEV_JWT === '1';
const supabaseAuthConfig = getSupabaseRuntimeConfig();
if (supabaseAuthConfig.configured) {
    console.log('[AUTH] Supabase token verification configured:', supabaseAuthConfig.url);
}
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
            } catch (_e) {
                const supabasePayload = await verifySupabaseAccessToken(token);
                if (supabasePayload) {
                    payload = supabasePayload;
                    req.authMeta.mode = 'supabase_verified';
                } else if (!allowInsecureDevJwt) {
                    return res.status(401).json({ error: 'Invalid token' });
                } else {
                    payload = parseJwt(token);
                    req.authMeta.mode = 'dev_insecure_jwt';
                }
            }
        } else {
            const supabasePayload = await verifySupabaseAccessToken(token);
            if (supabasePayload) {
                payload = supabasePayload;
                req.authMeta.mode = 'supabase_verified';
            } else if (allowInsecureDevJwt) {
                payload = parseJwt(token);
                req.authMeta.mode = 'dev_insecure_jwt';
            }
        }

        const user = await hydrateUserFromPayload(payload, db);
        if (user) {
            req.user = user;
        }
    }

    // Default guest role if no token
    if (!req.user) req.user = { role: 'GUEST' };

    // Attach Scoped DB instance
    req.db = new ScopedDb(req.user, { tenantId: req.tenantId || defaultTenantId });
    try {
        req.scopedAreaIds = await req.db.getAssignedAreaIds();
    } catch (_e) {
        req.scopedAreaIds = [];
    }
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
    if (!req.user || String(req.user.role || '').toUpperCase() !== 'ADMIN') {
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

function isMarketingUser(req) {
    return String(req.user?.role || '').toUpperCase() === 'MARKETING';
}

function approvalRequestId(prefix = 'APR') {
    return `${prefix}${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function queueMarketingApprovalRequest({
    req,
    type,
    customerPk = null,
    note = '',
    details = {},
    proposal = {}
}) {
    const requestId = approvalRequestId('REQ');
    const createdBy = String(req.user?.email || '').toLowerCase() || 'marketing';
    const summary = typeof details === 'string' ? details : JSON.stringify(details || {});
    const meta = {
        workflow: 'MARKETING_APPROVAL',
        source: 'MARKETING',
        action: String(type || '').toUpperCase(),
        createdBy,
        proposal: proposal || {}
    };

    await db.runAsync(`
        INSERT INTO requests (
            request_id, customer_id, type, details, status, created_by, note, meta_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'PENDING', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `, [
        requestId,
        customerPk,
        String(type || 'DATA_CHANGE').toUpperCase(),
        summary,
        createdBy,
        String(note || ''),
        JSON.stringify(meta)
    ]);

    return requestId;
}

function appendScopedCustomerAccessCondition(req, conditions, options = {}) {
    const areaColumn = options.areaColumn || 'c.area_id';
    const ownerColumn = options.ownerColumn || 'c.marketing_by';
    const role = String(req.user?.role || '').toUpperCase();
    if (role === 'MARKETING') {
        const actor = String(req.user?.email || '').toLowerCase().trim();
        if (!actor) {
            conditions.push('1=0');
            return;
        }
        conditions.push(`lower(COALESCE(${ownerColumn}, '')) = '${actor.replace(/'/g, "''")}'`);
        return;
    }
    appendScopedAreaCondition(req, conditions, areaColumn);
}

async function resolveAccessibleCustomerForPreferences(req, customerId) {
    const role = String(req.user?.role || '').toUpperCase();
    const externalCustomerId = String(customerId || '').trim();
    if (!externalCustomerId) return null;

    if (role === 'CUSTOMER') {
        const identity = String(req.user?.email || '').toLowerCase().trim();
        if (!identity) return null;
        return await db.getAsync(`
            SELECT id, customer_id as customerId
            FROM customers
            WHERE customer_id = ?
              AND (
                lower(COALESCE(email, '')) = ?
                OR COALESCE(mobile, '') = ?
              )
            LIMIT 1
        `, [externalCustomerId, identity, identity]);
    }

    return resolveScopedCustomer(req, externalCustomerId);
}

function mapCustomerPreferencesRow(row, customerId) {
    let allergies;
    try {
        allergies = row?.allergies_json ? JSON.parse(row.allergies_json) : [];
    } catch (_e) {
        allergies = [];
    }
    let preferredProducts;
    try {
        preferredProducts = row?.preferred_products_json ? JSON.parse(row.preferred_products_json) : [];
    } catch (_e) {
        preferredProducts = [];
    }
    let contactNumbers;
    try {
        contactNumbers = row?.contact_numbers_json ? JSON.parse(row.contact_numbers_json) : [];
    } catch (_e) {
        contactNumbers = [];
    }

    return {
        customerId: String(customerId || ''),
        familySize: row?.family_size === null || row?.family_size === undefined ? null : Number(row.family_size),
        dietType: row?.diet_type ? String(row.diet_type).toUpperCase() : null,
        allergies: normalizeStringList(allergies),
        tasteNotes: row?.taste_notes ? String(row.taste_notes) : '',
        preferredShift: row?.preferred_shift ? String(row.preferred_shift).toUpperCase() : null,
        preferredProducts: normalizeStringList(preferredProducts),
        contactNumbers: normalizeStringList(contactNumbers),
        updatedBy: row?.updated_by || null,
        createdAt: row?.created_at || null,
        updatedAt: row?.updated_at || null
    };
}

const PUBLIC_MUTATION_ALLOWLIST = [
    /^\/api\/portal\/login$/,
    /^\/api\/portal\/share-auth$/,
    /^\/api\/portal\/order$/,
    /^\/api\/portal\/request$/,
    /^\/api\/webhooks\/payments$/,
    /^\/api\/bot(\/|$)/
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

    res.on('finish', async () => {
        if (res.statusCode >= 400) return;
        try {
            const auditId = `AUD${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            await db.runAsync(`
                INSERT INTO audit_log (
                    audit_id, tenant_id, user_email, user_role, method, path, correlation_id, entity, entity_id, payload_json, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            `, [auditId,
                req.tenantId || defaultTenantId,
                req.user?.email || null,
                req.user?.role || 'GUEST',
                req.method,
                req.path,
                req.correlationId || null,
                entity,
                entityId ? String(entityId) : null,
                JSON.stringify(payload || {})]);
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

app.get('/api/auth/user-map', requireAdmin, async (req, res) => {
    try {
        const rows = await db.allAsync('SELECT email, role FROM users WHERE active = 1');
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

app.get('/api/health', async (req, res) => {
    try {
        const customersRow = await db.getAsync('SELECT COUNT(*) as count FROM customers');
        const deliveriesRow = await db.getAsync('SELECT COUNT(*) as count FROM deliveries');
        const subscriptionsRow = await db.getAsync('SELECT COUNT(*) as count FROM subscriptions');
        const billsRow = await db.getAsync('SELECT COUNT(*) as count FROM bills');
        const paymentsRow = await db.getAsync('SELECT COUNT(*) as count FROM payments');
        const stats = {
            status: 'OK',
            uptime: Math.round(process.uptime()),
            memory: process.memoryUsage(),
            db: {
                customers: Number(customersRow?.count || 0),
                deliveries: Number(deliveriesRow?.count || 0),
                subscriptions: Number(subscriptionsRow?.count || 0),
                bills: Number(billsRow?.count || 0),
                payments: Number(paymentsRow?.count || 0),
            },
            outbox: await outboxService.getStats(),
            saga: await sagaOrchestratorService.getStats(),
            outboxWorker: outboxWorkerService.status(),
            timestamp: new Date().toISOString()
        };
        res.json(stats);
    } catch (e) {
        res.status(500).json({ status: 'ERROR', error: e.message });
    }
});

app.get('/api/admin/outbox/stats', requireAdmin, async (req, res) => {
    try {
        const stats = await outboxService.getStats();
        res.json({
            success: true,
            tenantId: req.tenantId || defaultTenantId,
            worker: outboxWorkerService.status(),
            saga: await sagaOrchestratorService.getStats(),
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

app.post('/api/admin/outbox/process', requireAdmin, async (req, res) => {
    try {
        const limit = Number(req.body?.limit || 100);
        const result = await outboxService.processPending({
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

app.get('/api/admin/outbox/worker', requireAdmin, async (req, res) => {
    try {
        res.json({
            success: true,
            tenantId: req.tenantId || defaultTenantId,
            worker: outboxWorkerService.status(),
            outbox: await outboxService.getStats(),
            saga: await sagaOrchestratorService.getStats()
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/admin/outbox/worker/run', requireAdmin, async (req, res) => {
    try {
        const source = String(req.body?.source || 'admin_manual');
        const result = await outboxWorkerService.runOnce(source);
        res.json({
            success: true,
            tenantId: req.tenantId || defaultTenantId,
            result
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/admin/integration/cutover', requireAdmin, async (req, res) => {
    try {
        const config = await loadIntegrationCutoverConfig();
        res.json({
            success: true,
            tenantId: req.tenantId || defaultTenantId,
            config
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.put('/api/admin/integration/cutover', requireAdmin, async (req, res) => {
    try {
        const patch = {};
        if (Object.prototype.hasOwnProperty.call(req.body || {}, 'enabled')) {
            patch.enabled = req.body.enabled === true;
        }
        if (Object.prototype.hasOwnProperty.call(req.body || {}, 'disableLegacyWrites')) {
            patch.disableLegacyWrites = req.body.disableLegacyWrites === true;
        }
        if (Object.prototype.hasOwnProperty.call(req.body || {}, 'mode')) {
            patch.mode = String(req.body.mode || '').trim().toUpperCase();
        }
        if (Object.prototype.hasOwnProperty.call(req.body || {}, 'note')) {
            patch.note = String(req.body.note || '');
        }
        const actor = String(req.user?.email || 'admin');
        const config = await saveIntegrationCutoverConfig(patch, actor);
        res.json({
            success: true,
            tenantId: req.tenantId || defaultTenantId,
            config
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/admin/tracking/cleanup', requireAdmin, async (req, res) => {
    try {
        const limit = Number(req.body?.limit || TRACKING_RETENTION_LIMIT);
        const result = await cleanupTrackingLogs(limit);
        res.json({
            ...result,
            tenantId: req.tenantId || defaultTenantId
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/admin/sagas', requireAdmin, async (req, res) => {
    try {
        const limit = Number(req.query?.limit || 50);
        res.json({
            success: true,
            tenantId: req.tenantId || defaultTenantId,
            stats: await sagaOrchestratorService.getStats(),
            recent: await sagaOrchestratorService.listRecent(limit)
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
app.get('/api/mastersheet/grid', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const month = req.query.month || new Date().toISOString().slice(0, 7);
        const gridData = await req.db.getGridData(month, req.query);
        res.json(gridData);
    } catch (e) {
        console.error('Grid Fetch Error:', e);
        res.status(500).json({ error: 'Failed to fetch grid data' });
    }
});

app.get('/api/mastersheet/summary', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const month = req.query.month || new Date().toISOString().slice(0, 7);
        const overdueDays = Number(req.query?.overdueDays || 40);
        const summary = await req.db.getGridSummary(month, {
            overdueDays: Number.isFinite(overdueDays) ? overdueDays : 40
        });
        res.json(summary);
    } catch (e) {
        console.error('Summary Fetch Error:', e);
        res.status(500).json({ error: 'Failed to fetch summary data' });
    }
});

app.put('/api/mastersheet/cell', requireAdmin, async (req, res) => {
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

        const sub = await db.getAsync(`
            SELECT s.id, s.sub_id, p.product_id as productId
            FROM subscriptions s
            JOIN products p ON s.product_id = p.id
            WHERE ${subConditions.join(' AND ')}
            ORDER BY s.id ASC
            LIMIT 1
        `, [...subValues]);
        if (!sub) return res.status(404).json({ error: 'Active subscription not found' });

        if (date > today) {
            // Future date -> Create/Update Override
            await req.db.setOverride(sub.sub_id, date, parsedQty === 0 ? 'SKIP' : 'QTY_CHANGE', parsedQty);
        } else {
            // Past/Today -> Create/Update Delivery
            const existing = await db.getAsync('SELECT id FROM deliveries WHERE sub_id = ? AND date = ?', [sub.id, date]);
            if (existing) {
                await db.runAsync('UPDATE deliveries SET qty = ?, status = ? WHERE id = ?', [parsedQty, parsedQty > 0 ? 'DONE' : 'SKIPPED', existing.id]);
            } else {
                await db.runAsync(`
                    INSERT INTO deliveries (sub_id, customer_id, product_id, shift, date, qty, status)
                    VALUES (?, (SELECT customer_id FROM subscriptions WHERE id = ?), (SELECT product_id FROM subscriptions WHERE id = ?), (SELECT shift FROM subscriptions WHERE id = ?), ?, ?, ?)
                `, [sub.id, sub.id, sub.id, sub.id, date, parsedQty, parsedQty > 0 ? 'DONE' : 'SKIPPED']);
            }
        }
        res.json({ success: true, subscriptionId: sub.sub_id, productId: sub.productId });
    } catch (e) {
        console.error('Cell Update Error:', e);
        res.status(500).json({ error: 'Failed to update cell' });
    }
});

// 2. CUSTOMERS
app.get('/api/customers', requireAuth, async (req, res) => {
    try {
        const result = await req.db.getCustomers(req.query);
        res.json(result);
    } catch (e) {
        console.error('Customer Fetch Error:', e);
        res.status(500).json({ error: 'Failed to fetch customers' });
    }
});

// 1.6 OVERDUE CUSTOMERS (must be before /:id)
app.get('/api/customers/overdue', requireAuth, async (req, res) => {
    try {
        const minDays = Number(req.query?.minDays || req.query?.overdueDays || 40);
        const result = await req.db.getOverdueCustomers({
            minDays: Number.isFinite(minDays) ? minDays : 40
        });
        res.json(result);
    } catch (e) {
        console.error('Overdue Fetch Error:', e);
        res.status(500).json({ error: 'Failed to fetch overdue customers' });
    }
});

app.get('/api/customers/trust', requireAuth, async (req, res) => {
    try {
        const result = await req.db.getCustomerTrustScores(req.query || {});
        res.json(result);
    } catch (e) {
        console.error('Customer Trust Fetch Error:', e);
        res.status(500).json({ error: 'Failed to fetch customer trust scores' });
    }
});

app.get('/api/customers/:id', requireAuth, async (req, res) => {
    try {
        const role = String(req.user?.role || '').toUpperCase();
        const email = String(req.user?.email || '').toLowerCase();
        const scopedCustomer = await resolveScopedCustomer(req, req.params.id);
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

        const customer = await db.getAsync(`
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
        `, [...values]);

        if (!customer) return res.status(404).json({ error: 'Not found' });

        const pickSubField = (row, ...keys) => {
            for (const key of keys) {
                if (row && row[key] !== undefined && row[key] !== null) return row[key];
            }
            return null;
        };

        const subscriptions = (await db.allAsync(`
            SELECT
                s.id as subPk,
                s.sub_id as subId,
                c.customer_id as customerId,
                COALESCE(p.product_id, CAST(s.product_id AS TEXT)) as productId,
                COALESCE(p.name, COALESCE(p.product_id, CAST(s.product_id AS TEXT))) as productName,
                s.default_qty as qty,
                s.default_qty as defaultQty,
                s.schedule_type as pattern,
                s.schedule_json as schedule,
                s.shift,
                s.status,
                s.start_date as startDate,
                s.price
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p
              ON (s.product_id = p.id OR CAST(s.product_id AS TEXT) = CAST(p.product_id AS TEXT))
            WHERE c.id = ?
            ORDER BY s.id DESC
        `, [scopedCustomer.id])).map(s => ({
            subPk: Number(pickSubField(s, 'subPk', 'subpk', 'id') || 0) || null,
            subId: String(pickSubField(s, 'subId', 'subid', 'sub_id') || ''),
            customerId: String(pickSubField(s, 'customerId', 'customerid', 'customer_id') || customer.customerId || ''),
            productId: String(pickSubField(s, 'productId', 'productid', 'product_id') || ''),
            productName: String(pickSubField(s, 'productName', 'productname', 'product_name') || pickSubField(s, 'productId', 'productid', 'product_id') || ''),
            qty: Number(pickSubField(s, 'qty', 'default_qty') || 0),
            defaultQty: Number(pickSubField(s, 'defaultQty', 'defaultqty', 'default_qty', 'qty') || 0),
            pattern: String(pickSubField(s, 'pattern', 'schedule_type') || 'DAILY'),
            schedule: pickSubField(s, 'schedule', 'schedule_json'),
            shift: String(pickSubField(s, 'shift') || 'MORNING'),
            status: String(pickSubField(s, 'status') || 'ACTIVE').toUpperCase(),
            startDate: pickSubField(s, 'startDate', 'startdate', 'start_date') || null,
            price: Number(pickSubField(s, 'price') || 0)
        }));
        const trustMap = await getCustomerTrustMap(db, [Number(scopedCustomer.id)], {
            lookbackDays: Number(req.query?.trustLookbackDays || 45)
        });
        const trust = trustMap.get(Number(scopedCustomer.id)) || null;

        res.json({
            ...customer,
            prevBalance: Number(customer.prevBalance || 0),
            balance: Number(customer.balance || 0),
            lat: customer.lat === null ? null : Number(customer.lat),
            lng: customer.lng === null ? null : Number(customer.lng),
            trustScore: trust ? Number(trust.trustScore) : null,
            trustBucket: trust ? String(trust.trustBucket) : null,
            trustLabel: trust ? String(trust.trustLabel) : null,
            trustSignals: trust ? trust.factors : null,
            trustReasons: trust ? trust.reasons : null,
            collectionPriority: trust ? String(trust.collectionPriority || '') : null,
            collectionAction: trust ? String(trust.collectionAction || '') : null,
            followUpDays: trust ? Number(trust.followUpDays || 0) : null,
            trustPolicy: trust ? trust.policy : null,
            subscriptions
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/customers', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const payload = { ...(req.body || {}) };
        const role = String(req.user?.role || '').toUpperCase();
        const actorEmail = String(req.user?.email || '').toLowerCase().trim();
        if (role === 'MARKETING' && !payload.marketingBy) {
            payload.marketingBy = actorEmail || null;
        }

        if (role === 'MARKETING') {
            const stagedCustomer = {
                customerId: payload.customerId ? String(payload.customerId).trim() : null,
                name: payload.name ? String(payload.name).trim() : '',
                mobile: payload.mobile ? String(payload.mobile).trim() : '',
                address: payload.address ? String(payload.address) : '',
                areaId: payload.areaId ? String(payload.areaId) : null,
                subArea: payload.subArea ? String(payload.subArea).trim() : null,
                deliveryUserId: payload.deliveryUserId ? String(payload.deliveryUserId) : null,
                marketingBy: actorEmail || null,
                status: payload.status ? String(payload.status).toUpperCase() : 'ACTIVE',
                paymentMode: payload.paymentMode ? String(payload.paymentMode).toUpperCase() : 'CASH',
                initialBalance: Number(payload.initialBalance ?? payload.prevBalance ?? payload.balance ?? 0) || 0,
                lat: payload.lat === null || payload.lat === undefined || payload.lat === '' ? null : Number(payload.lat),
                lng: payload.lng === null || payload.lng === undefined || payload.lng === '' ? null : Number(payload.lng),
                housePhotoUrl: payload.housePhotoUrl ? String(payload.housePhotoUrl) : null,
                email: payload.email ? String(payload.email).toLowerCase() : null
            };

            if (!stagedCustomer.name || !stagedCustomer.mobile) {
                return res.status(400).json({ error: 'name and mobile are required' });
            }
            const mobileRe = /^[6-9]\d{9}$/;
            if (!mobileRe.test(String(stagedCustomer.mobile || ''))) {
                return res.status(400).json({ error: 'mobile must be a valid 10-digit Indian number starting with 6-9' });
            }

            const stagedSubscriptions = Array.isArray(payload.subscriptions)
                ? payload.subscriptions
                    .filter((s) => s && s.productId)
                    .map((s) => ({
                        productId: String(s.productId),
                        defaultQty: Number.isFinite(Number(s.defaultQty ?? s.qty))
                            ? Math.max(0, Number(s.defaultQty ?? s.qty))
                            : 1,
                        shift: String(s.shift || 'MORNING').toUpperCase(),
                        startDate: s.startDate ? String(s.startDate) : null,
                        scheduleType: String(s.scheduleType || 'DAILY').toUpperCase(),
                        scheduleJson: s.scheduleJson !== undefined ? s.scheduleJson : (s.schedule !== undefined ? s.schedule : null),
                        price: s.price === undefined || s.price === null || s.price === '' ? null : Number(s.price)
                    }))
                : [];

            const requestId = await queueMarketingApprovalRequest({
                req,
                type: 'CUSTOMER_CREATE',
                note: 'Customer onboarding pending admin approval',
                details: {
                    kind: 'CUSTOMER_CREATE',
                    name: stagedCustomer.name,
                    mobile: stagedCustomer.mobile,
                    areaId: stagedCustomer.areaId,
                    subscriptionCount: stagedSubscriptions.length
                },
                proposal: {
                    customer: stagedCustomer,
                    subscriptions: stagedSubscriptions
                }
            });

            return res.status(202).json({
                success: true,
                pendingApproval: true,
                requestId,
                customerId: stagedCustomer.customerId || `PENDING_${requestId}`
            });
        }

        const result = await req.db.createCustomer(payload);
        res.json(result);
    } catch (e) {
        console.error('Create Customer Error:', e);
        res.status(500).json({ error: 'Failed to create customer: ' + e.message });
    }
});

// 1.4 UPDATE CUSTOMER
app.put('/api/customers/:id', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const role = String(req.user?.role || '').toUpperCase();
        const email = String(req.user?.email || '').toLowerCase();
        const accessConditions = ['c.customer_id = ?'];
        const accessValues = [String(req.params.id)];

        if (role === 'MARKETING') {
            accessConditions.push('lower(c.marketing_by) = ?');
            accessValues.push(email);
        }

        const existing = await db.getAsync(`
            SELECT c.id
            FROM customers c
            LEFT JOIN users du ON c.delivery_user_id = du.id
            WHERE ${accessConditions.join(' AND ')}
            LIMIT 1
        `, [...accessValues]);
        if (!existing) return res.status(404).json({ error: 'Not found' });

        const body = req.body || {};
        if (role === 'MARKETING') {
            const proposalPatch = {};
            const patchableFields = [
                'name', 'mobile', 'address', 'areaId', 'subArea', 'deliveryUserId', 'marketingBy',
                'paymentMode', 'status', 'prevBalance', 'initialBalance', 'balance',
                'lat', 'lng', 'housePhotoUrl', 'email'
            ];
            patchableFields.forEach((key) => {
                if (body[key] !== undefined) proposalPatch[key] = body[key];
            });
            if (!Object.keys(proposalPatch).length) {
                return res.status(400).json({ error: 'No valid fields to update' });
            }

            const requestId = await queueMarketingApprovalRequest({
                req,
                type: 'CUSTOMER_UPDATE',
                customerPk: existing.id,
                note: 'Customer update pending admin approval',
                details: {
                    kind: 'CUSTOMER_UPDATE',
                    customerId: String(req.params.id),
                    fields: Object.keys(proposalPatch)
                },
                proposal: {
                    customerId: String(req.params.id),
                    patch: proposalPatch
                }
            });

            return res.status(202).json({
                success: true,
                pendingApproval: true,
                requestId,
                customerId: String(req.params.id)
            });
        }

        const sets = [];
        const values = [];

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
                const area = await db.getAsync('SELECT id FROM areas WHERE area_id = ?', [String(body.areaId)]);
                if (!area) return res.status(400).json({ error: 'Invalid areaId' });
                areaPk = area.id;
            }
            sets.push('area_id = ?');
            values.push(areaPk);
        }

        if (body.deliveryUserId !== undefined) {
            let deliveryPk = null;
            if (body.deliveryUserId) {
                const duser = await db.getAsync(`
                    SELECT id
                    FROM users
                    WHERE email = ? OR uid = ?
                    LIMIT 1
                `, [String(body.deliveryUserId), String(body.deliveryUserId)]);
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
                ? (await db.getAsync('SELECT id FROM areas WHERE area_id = ?', [String(body.areaId)])?.id || null)
                : null;
            const currentAreaPk = await db.getAsync('SELECT area_id as areaPk FROM customers WHERE id = ?', [existing.id])?.areaPk || null;
            const effectiveAreaPk = explicitAreaPk || currentAreaPk;
            if (effectiveAreaPk) {
                const effectiveAreaId = await db.getAsync('SELECT area_id FROM areas WHERE id = ?', [effectiveAreaPk])?.area_id || null;
                if (effectiveAreaId) {
                    await ensureSubAreaRecord(effectiveAreaPk, effectiveAreaId, String(body.subArea).trim());
                }
            }
        }

        sets.push('updated_at = CURRENT_TIMESTAMP');
        values.push(existing.id);
        await db.runAsync(`UPDATE customers SET ${sets.join(', ')} WHERE id = ?`, [...values]);

        const updated = await db.getAsync(`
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
        `, [existing.id]);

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
app.delete('/api/customers/:id', requireAdmin, async (req, res) => {
    try {
        const customer = await db.getAsync('SELECT id FROM customers WHERE customer_id = ?', [String(req.params.id)]);
        if (!customer) return res.status(404).json({ error: 'Not found' });

        await db.transactionAsync(async (tx) => {
            await db.runAsync('DELETE FROM requests WHERE customer_id = ?', [customer.id], tx);
            await db.runAsync('DELETE FROM change_requests WHERE customer_id = ?', [customer.id], tx);
            await db.runAsync('DELETE FROM portal_orders WHERE customer_id = ?', [customer.id], tx);
            await db.runAsync('DELETE FROM customers WHERE id = ?', [customer.id], tx);
        });

        res.json({ success: true, message: 'Customer and related data deleted' });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});



// 1.7 CUSTOMER LEDGER
app.get('/api/customers/:id/ledger', requireAuth, async (req, res) => {
    try {
        const payments = await req.db.getCustomerLedger(req.params.id);
        res.json(payments);
    } catch (e) {
        console.error('Ledger Fetch Error:', e);
        res.status(500).json({ error: 'Failed to fetch ledger' });
    }
});

// 1.8 SAVE CUSTOMER LOCATION
app.put('/api/customers/:id/location', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY']), async (req, res) => {
    try {
        const customer = await resolveScopedCustomer(req, req.params.id);
        if (!customer) return res.status(404).json({ error: 'Not found' });

        if (isMarketingUser(req)) {
            const lat = req.body?.lat === null ? null : Number(req.body?.lat);
            const lng = req.body?.lng === null ? null : Number(req.body?.lng);
            const requestId = await queueMarketingApprovalRequest({
                req,
                type: 'CUSTOMER_UPDATE',
                customerPk: customer.id,
                note: 'Customer location update pending admin approval',
                details: {
                    kind: 'CUSTOMER_LOCATION_UPDATE',
                    customerId: String(req.params.id)
                },
                proposal: {
                    customerId: String(req.params.id),
                    patch: { lat, lng }
                }
            });
            return res.status(202).json({ success: true, pendingApproval: true, requestId, customerId: String(req.params.id) });
        }

        const info = await db.runAsync(`
            UPDATE customers
            SET lat = ?, lng = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [req.body.lat === null ? null : Number(req.body.lat),
            req.body.lng === null ? null : Number(req.body.lng),
            customer.id]);
        if (!info.changes) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true, customerId: String(req.params.id) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 2.5 SUBSCRIPTIONS
app.get('/api/subscriptions', requireAuth, async (req, res) => {
    try {
        const rows = await subscriptionService.listSubscriptions({
            query: req.query,
            applyScope: (conditions) => appendScopedAreaCondition(req, conditions, 'c.area_id')
        });
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/subscriptions', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        // Validate schedule_json if provided
        const rawScheduleJson = (req.body || {}).scheduleJson ?? (req.body || {}).schedule_json;
        if (rawScheduleJson !== undefined && rawScheduleJson !== null && rawScheduleJson !== '') {
            try {
                const parsed = typeof rawScheduleJson === 'string' ? JSON.parse(rawScheduleJson) : rawScheduleJson;
                if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
                    return res.status(400).json({ error: 'schedule_json must be a valid JSON object' });
                }
            } catch {
                return res.status(400).json({ error: 'schedule_json must be valid JSON' });
            }
        }

        if (isMarketingUser(req)) {
            const payload = req.body || {};
            const customerId = String(payload.customerId || '').trim();
            if (!customerId) return res.status(400).json({ error: 'customerId is required' });
            const scopedCustomer = await resolveScopedCustomer(req, customerId);
            if (!scopedCustomer) return res.status(404).json({ error: 'Customer not found or access denied' });
            const requestedSchedule = payload.scheduleJson !== undefined ? payload.scheduleJson : payload.schedule;

            const requestId = await queueMarketingApprovalRequest({
                req,
                type: 'SUBSCRIPTION_CREATE',
                customerPk: scopedCustomer.id,
                note: 'Subscription create pending admin approval',
                details: {
                    kind: 'SUBSCRIPTION_CREATE',
                    customerId,
                    productId: payload.productId ? String(payload.productId) : null,
                    shift: payload.shift ? String(payload.shift).toUpperCase() : 'MORNING'
                },
                proposal: {
                    customerId,
                    payload: {
                        customerId,
                        productId: payload.productId ? String(payload.productId) : null,
                        defaultQty: Number.isFinite(Number(payload.defaultQty ?? payload.qty))
                            ? Math.max(0, Number(payload.defaultQty ?? payload.qty))
                            : 1,
                        shift: String(payload.shift || 'MORNING').toUpperCase(),
                        startDate: payload.startDate ? String(payload.startDate) : null,
                        scheduleType: String(payload.scheduleType || 'DAILY').toUpperCase(),
                        scheduleJson: requestedSchedule !== undefined ? requestedSchedule : null,
                        price: payload.price === undefined || payload.price === null || payload.price === '' ? null : Number(payload.price)
                    }
                }
            });

            return res.status(202).json({
                success: true,
                pendingApproval: true,
                requestId
            });
        }

        const result = await req.db.addSubscription(req.body);
        res.json(result);
    } catch (e) {
        console.error('Subscription Create Error:', e);
        res.status(500).json({ error: e.message });
    }
});

app.put('/api/subscriptions/:id/status', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const effectiveDate = req.body?.effectiveDate ? String(req.body.effectiveDate).slice(0, 10) : null;
        if (isMarketingUser(req)) {
            const scopedSub = await resolveScopedSubscription(req, req.params.id);
            if (!scopedSub) return res.status(404).json({ error: 'Subscription not found or access denied' });
            const nextStatus = String(req.body?.status || '').trim().toUpperCase();
            if (!nextStatus) return res.status(400).json({ error: 'status is required' });

            const requestId = await queueMarketingApprovalRequest({
                req,
                type: 'SUBSCRIPTION_STATUS_CHANGE',
                note: 'Subscription status change pending admin approval',
                details: {
                    kind: 'SUBSCRIPTION_STATUS_CHANGE',
                    subId: String(req.params.id),
                    status: nextStatus,
                    effectiveDate
                },
                proposal: {
                    subId: String(req.params.id),
                    status: nextStatus,
                    reason: req.body?.reason ? String(req.body.reason) : '',
                    effectiveDate
                }
            });

            return res.status(202).json({
                success: true,
                pendingApproval: true,
                requestId,
                subId: String(req.params.id),
                status: nextStatus,
                effectiveDate
            });
        }

        const result = await req.db.changeSubscriptionStatus(
            req.params.id,
            req.body.status,
            req.body.reason,
            { effectiveDate }
        );
        res.json(result);
    } catch (e) {
        console.error('Sub Status Error:', e);
        res.status(500).json({ error: e.message });
    }
});

// 2.6 UPDATE SUBSCRIPTION (Qty/Product)
app.put('/api/subscriptions/:id', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const sub = await resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Subscription not found' });

        if (isMarketingUser(req)) {
            const patch = { ...(req.body || {}) };
            if (!Object.keys(patch).length) {
                return res.status(400).json({ error: 'No fields to update' });
            }
            const requestId = await queueMarketingApprovalRequest({
                req,
                type: 'SUBSCRIPTION_UPDATE',
                note: 'Subscription update pending admin approval',
                details: {
                    kind: 'SUBSCRIPTION_UPDATE',
                    subId: String(req.params.id),
                    fields: Object.keys(patch)
                },
                proposal: {
                    subId: String(req.params.id),
                    patch
                }
            });
            return res.status(202).json({ success: true, pendingApproval: true, requestId, subId: String(req.params.id) });
        }

        const updated = await subscriptionService.updateSubscription({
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

async function normalizeTemplateItems(rawItems = []) {
    if (!Array.isArray(rawItems) || !rawItems.length) return [];
    const items = [];
    for (let idx = 0; idx < rawItems.length; idx += 1) {
        const raw = rawItems[idx];
        const productId = String(raw?.productId || raw?.id || '').trim();
        if (!productId) {
            const err = new Error(`items[${idx}].productId is required`);
            err.statusCode = 400;
            throw err;
        }
        const prod = await db.getAsync(`
            SELECT id, product_id as productId, name
            FROM products
            WHERE product_id = ?
            LIMIT 1
        `, [productId]);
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

        items.push({
            productPk: prod.id,
            productId: prod.productId,
            productName: prod.name || prod.productId,
            defaultQty,
            shift,
            pattern,
            sortOrder
        });
    }
    return items;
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

async function getSubscriptionTemplateBundles() {
    const templates = await db.allAsync(`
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
    `);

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
        ? await db.allAsync(`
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
        `)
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

async function getSubscriptionTemplateBundleById(templateId) {
    const target = String(templateId || '').trim();
    if (!target) return null;
    const bundles = await getSubscriptionTemplateBundles();
    return bundles.find((b) => String(b.templateId) === target || String(b.id) === target) || null;
}

app.get('/api/subscriptions/templates', requireAuth, async (req, res) => {
    try {
        res.json(await getSubscriptionTemplateBundles());
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/subscriptions/templates/apply', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const { customerId, templateId } = req.body || {};
        if (!customerId || !templateId) {
            return res.status(400).json({ error: 'customerId and templateId are required' });
        }

        const tmpl = await getSubscriptionTemplateBundleById(templateId);
        if (!tmpl || !Array.isArray(tmpl.items) || !tmpl.items.length) {
            return res.status(404).json({ error: 'Template not found' });
        }

        const customer = await resolveScopedCustomer(req, String(customerId));
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        const created = [];
        await db.transactionAsync(async (tx) => {
            const assignedUsers = new Set();
            for (let idx = 0; idx < tmpl.items.length; idx += 1) {
                const item = tmpl.items[idx];
                const product = await db.getAsync('SELECT id FROM products WHERE product_id = ?', [String(item.productId)], tx);
                if (!product) {
                    const err = new Error(`Template product not found in products master: ${item.productId}`);
                    err.statusCode = 400;
                    throw err;
                }

                const subId = await idGenerator.nextSubscriptionId();
                const qty = Number(item.defaultQty || 0);
                const pattern = String(item.pattern || 'DAILY').toUpperCase();
                const shift = String(item.shift || 'MORNING').toUpperCase();

                await db.runAsync(`
                    INSERT INTO subscriptions (
                        sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json, shift, status, start_date
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)
                `, [subId,
                    customer.id,
                    product.id,
                    qty,
                    pattern,
                    null,
                    shift,
                    new Date().toISOString().slice(0, 10)], tx);

                const insertedSub = await db.getAsync('SELECT id FROM subscriptions WHERE sub_id = ? LIMIT 1', [subId], tx);
                const autoDeliveryUser = await resolveAreaProductDeliveryAssignee({
                    areaPk: customer.area_id,
                    productPk: product.id,
                    tx
                });
                if (insertedSub?.id && Number.isInteger(Number(autoDeliveryUser)) && Number(autoDeliveryUser) > 0) {
                    await ensureSubscriptionDeliveryAssignment({
                        subPk: insertedSub.id,
                        deliveryUserPk: Number(autoDeliveryUser),
                        assignedBy: String(req.user?.email || 'SYSTEM'),
                        tx
                    });
                    assignedUsers.add(Number(autoDeliveryUser));
                }

                created.push({
                    subId,
                    productId: String(item.productId),
                    qty,
                    pattern,
                    shift,
                    status: 'ACTIVE'
                });
            }

            if (assignedUsers.size === 1) {
                const oneUser = Number(Array.from(assignedUsers)[0]);
                await db.runAsync(`
                    UPDATE customers
                    SET delivery_user_id = ?, updated_at = CURRENT_TIMESTAMP
                    WHERE id = ? AND (delivery_user_id IS NULL OR delivery_user_id = 0)
                `, [oneUser, customer.id], tx);
            }
        });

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
app.get('/api/products', requireAuth, async (req, res) => {
    try {
        const products = await db.allAsync('SELECT * FROM products');
        res.json(products.map(p => ({ ...p, productId: p.product_id })));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/products/active', requireAuth, async (req, res) => {
    try {
        const products = await db.allAsync(`
            SELECT *
            FROM products
            WHERE upper(COALESCE(status, 'ACTIVE')) = 'ACTIVE'
            ORDER BY name ASC
        `);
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

async function ensureSubAreaRecord(areaPk, areaId, name) {
    const normalized = String(name || '').trim();
    if (!areaPk || !normalized) return null;

    const existing = await db.getAsync(`
        SELECT sub_area_id as subAreaId, name
        FROM sub_areas
        WHERE area_id = ?
          AND lower(name) = lower(?)
        LIMIT 1
    `, [areaPk, normalized]);
    if (existing) return { subAreaId: existing.subAreaId, name: existing.name };

    let subAreaId = await idGenerator.nextSubAreaId();
    while (await db.getAsync('SELECT id FROM sub_areas WHERE sub_area_id = ?', [subAreaId])) {
        subAreaId = await idGenerator.nextSubAreaId();
    }

    await db.runAsync(`
        INSERT INTO sub_areas (sub_area_id, area_id, name, created_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    `, [subAreaId, areaPk, normalized]);

    return { subAreaId, name: normalized };
}

async function syncAreaSubAreas(areaPk, areaId, rawSubAreas) {
    if (rawSubAreas === undefined) return;
    const desired = normalizeSubAreaList(rawSubAreas);
    const desiredSet = new Set(desired.map((s) => s.toLowerCase()));
    const existing = await db.allAsync(`
        SELECT id, sub_area_id as subAreaId, name
        FROM sub_areas
        WHERE area_id = ?
        ORDER BY name ASC
    `, [areaPk]);

    // Remove stale sub-areas for this area.
    for (const row of existing) {
        if (!desiredSet.has(String(row.name || '').toLowerCase())) {
            await db.runAsync('DELETE FROM sub_areas WHERE id = ?', [row.id]);
        }
    }

    // Upsert desired sub-areas.
    for (const name of desired) {
        await ensureSubAreaRecord(areaPk, areaId, name);
    }
}

async function resolveAreaProductDeliveryAssignee({ areaPk, productPk, tx = null }) {
    const areaIdNum = Number(areaPk || 0);
    const productIdNum = Number(productPk || 0);
    if (!Number.isInteger(areaIdNum) || areaIdNum <= 0) return null;
    if (!Number.isInteger(productIdNum) || productIdNum <= 0) return null;

    const specific = await db.getAsync(`
        SELECT apda.delivery_user_id as userId
        FROM area_product_delivery_assignments apda
        JOIN users u ON u.id = apda.delivery_user_id
        WHERE apda.area_id = ?
          AND apda.product_id = ?
          AND upper(COALESCE(u.role, '')) = 'DELIVERY'
          AND COALESCE(u.active, TRUE) = TRUE
        LIMIT 1
    `, [areaIdNum, productIdNum], tx);
    if (specific?.userId) return Number(specific.userId);

    const fallback = await db.getAsync(`
        SELECT aa.user_id as userId
        FROM area_assignments aa
        JOIN users u ON u.id = aa.user_id
        WHERE aa.area_id = ?
          AND upper(COALESCE(u.role, '')) = 'DELIVERY'
          AND COALESCE(u.active, TRUE) = TRUE
        LIMIT 1
    `, [areaIdNum], tx);
    if (fallback?.userId) return Number(fallback.userId);

    return null;
}

async function ensureSubscriptionDeliveryAssignment({
    subPk,
    deliveryUserPk,
    assignedBy = null,
    tx = null
}) {
    const subscriptionId = Number(subPk || 0);
    const userId = Number(deliveryUserPk || 0);
    if (!Number.isInteger(subscriptionId) || subscriptionId <= 0) return false;
    if (!Number.isInteger(userId) || userId <= 0) return false;

    await db.runAsync(`
        INSERT INTO subscription_delivery_assignments (
            subscription_id, delivery_user_id, assigned_by, assigned_at, updated_at
        ) VALUES (?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT(subscription_id) DO UPDATE SET
            delivery_user_id = excluded.delivery_user_id,
            assigned_by = excluded.assigned_by,
            updated_at = CURRENT_TIMESTAMP
    `, [subscriptionId, userId, assignedBy || null], tx);
    return true;
}

app.get('/api/areas', requireRoles(['ADMIN', 'DELIVERY', 'MARKETING']), async (req, res) => {
    try {
        const areaIds = getScopedAreaIds(req);
        let query = 'SELECT * FROM areas';
        if (Array.isArray(areaIds)) {
            if (!areaIds.length) return res.json([]);
            query += ` WHERE id IN (${areaIds.join(',')})`;
        }
        const areas = await db.allAsync(query);
        const areaPks = areas.map((a) => a.id);
        const byArea = new Map();
        if (areaPks.length) {
            const subRows = await db.allAsync(`
                SELECT area_id as areaPk, sub_area_id as subAreaId, name
                FROM sub_areas
                WHERE area_id IN (${areaPks.join(',')})
                ORDER BY name ASC
            `);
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
app.get('/api/users', requireAdmin, async (req, res) => {
    try {
        const userRows = await db.allAsync(`
            SELECT uid, email, role, active
            FROM users
            ORDER BY email ASC
        `);
        const users = userRows.map(u => ({
            ...u,
            status: u.active ? 'ACTIVE' : 'INACTIVE'
        }));
        res.json(users);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/users/me', requireAuth, async (req, res) => {
    try {
        const email = String(req.user?.email || '').toLowerCase();
        const row = await db.getAsync(`
            SELECT uid, email, name, role, active
            FROM users
            WHERE lower(email) = ?
            LIMIT 1
        `, [email]);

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

app.get('/api/users/role', requireAuth, async (req, res) => {
    try {
        const email = String(req.user?.email || '').toLowerCase();
        const row = await db.getAsync('SELECT role FROM users WHERE lower(email) = ? LIMIT 1', [email]);
        const role = String(row?.role || req.user?.role || 'CUSTOMER').toUpperCase();
        res.json({ role });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
app.get('/api/config', requireAdmin, async (req, res) => {
    try {
        const rows = await db.allAsync('SELECT key, value FROM config');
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
app.put('/api/config', requireAdmin, async (req, res) => {
    try {
        const payload = (req.body && typeof req.body === 'object' && !Array.isArray(req.body))
            ? req.body
            : {};
        const entries = Object.entries(payload).filter(([key]) => String(key || '').trim().length > 0);
        await db.transactionAsync(async (tx) => {
            for (const [key, value] of entries) {
                const textValue = typeof value === 'string' ? value : JSON.stringify(value);
                await db.runAsync(`
                    INSERT INTO config (key, value, updated_at)
                    VALUES (?, ?, CURRENT_TIMESTAMP)
                    ON CONFLICT(key) DO UPDATE SET
                        value = excluded.value,
                        updated_at = CURRENT_TIMESTAMP
                `, [String(key), textValue], tx);
            }
        });
        res.json({ success: true, updated: entries.length });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 3.1 REAL ANALYTICS
app.get('/api/analytics', requireAuth, async (req, res) => {
    try {
        const monthStr = req.query.month || new Date().toISOString().slice(0, 7);
        const todayStr = req.query.date || new Date().toISOString().slice(0, 10);

        const customerConditions = [];
        appendScopedCustomerAccessCondition(req, customerConditions, { areaColumn: 'c.area_id', ownerColumn: 'c.marketing_by' });
        const customerWhere = customerConditions.length ? `WHERE ${customerConditions.join(' AND ')}` : '';

        const activeConditions = [`UPPER(COALESCE(s.status, 'ACTIVE')) = 'ACTIVE'`];
        appendScopedCustomerAccessCondition(req, activeConditions, { areaColumn: 'c.area_id', ownerColumn: 'c.marketing_by' });
        const activeWhere = activeConditions.length ? `WHERE ${activeConditions.join(' AND ')}` : '';

        const billedConditions = [];
        appendScopedCustomerAccessCondition(req, billedConditions, { areaColumn: 'c.area_id', ownerColumn: 'c.marketing_by' });
        const billedWhere = billedConditions.length ? `WHERE ${billedConditions.join(' AND ')}` : '';

        const monthBilledConditions = ['b.month = ?'];
        appendScopedCustomerAccessCondition(req, monthBilledConditions, { areaColumn: 'c.area_id', ownerColumn: 'c.marketing_by' });
        const monthBilledWhere = monthBilledConditions.length ? `WHERE ${monthBilledConditions.join(' AND ')}` : '';

        const collectedConditions = [];
        appendScopedCustomerAccessCondition(req, collectedConditions, { areaColumn: 'c.area_id', ownerColumn: 'c.marketing_by' });
        const collectedWhere = collectedConditions.length ? `WHERE ${collectedConditions.join(' AND ')}` : '';

        const todayDeliveryConditions = ['d.date = ?'];
        appendScopedCustomerAccessCondition(req, todayDeliveryConditions, { areaColumn: 'c.area_id', ownerColumn: 'c.marketing_by' });
        const todayDeliveryWhere = todayDeliveryConditions.length ? `WHERE ${todayDeliveryConditions.join(' AND ')}` : '';

        const totalDeliveryConditions = [];
        appendScopedCustomerAccessCondition(req, totalDeliveryConditions, { areaColumn: 'c.area_id', ownerColumn: 'c.marketing_by' });
        const totalDeliveryWhere = totalDeliveryConditions.length ? `WHERE ${totalDeliveryConditions.join(' AND ')}` : '';

        const totalCustomersRow = await db.getAsync(`
            SELECT COUNT(*) as count
            FROM customers c
            ${customerWhere}
        `);
        const totalCustomers = Number(totalCustomersRow?.count || 0);

        const activeCustomersRow = await db.getAsync(`
            SELECT COUNT(DISTINCT c.customer_id) as count
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            ${activeWhere}
        `);
        const activeCustomers = Number(activeCustomersRow?.count || 0);

        const totalBilledRow = await db.getAsync(`
            SELECT COALESCE(SUM(b.amount), 0) as v
            FROM bills b
            JOIN customers c ON b.customer_id = c.id
            ${billedWhere}
        `);
        const totalBilled = Number(totalBilledRow?.v || 0);

        const totalCollectedRow = await db.getAsync(`
            SELECT COALESCE(SUM(p.amount), 0) as v
            FROM payments p
            JOIN customers c ON p.customer_id = c.id
            ${collectedWhere}
        `);
        const totalCollected = Number(totalCollectedRow?.v || 0);

        const thisMonthBilledRow = await db.getAsync(`
            SELECT COALESCE(SUM(b.amount), 0) as v
            FROM bills b
            JOIN customers c ON b.customer_id = c.id
            ${monthBilledWhere}
        `, [monthStr]);
        const thisMonthBilled = Number(thisMonthBilledRow?.v || 0);

        const todayCounts = await db.getAsync(`
            SELECT
                COUNT(*) as total,
                SUM(CASE WHEN d.status = 'DONE' THEN 1 ELSE 0 END) as done
            FROM deliveries d
            LEFT JOIN subscriptions s ON d.sub_id = s.id
            LEFT JOIN customers c ON COALESCE(d.customer_id, s.customer_id) = c.id
            ${todayDeliveryWhere}
        `, [todayStr]) || {};

        const totalDeliveriesRow = await db.getAsync(`
            SELECT COUNT(*) as count
            FROM deliveries d
            LEFT JOIN subscriptions s ON d.sub_id = s.id
            LEFT JOIN customers c ON COALESCE(d.customer_id, s.customer_id) = c.id
            ${totalDeliveryWhere}
        `);
        const totalDeliveries = Number(totalDeliveriesRow?.count || 0);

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
app.get('/api/marketing/dashboard', requireAuth, async (req, res) => {
    try {
        const totalConditions = [];
        appendScopedCustomerAccessCondition(req, totalConditions, { areaColumn: 'c.area_id', ownerColumn: 'c.marketing_by' });
        const totalWhere = totalConditions.length ? `WHERE ${totalConditions.join(' AND ')}` : '';

        const activeConditions = [`UPPER(COALESCE(s.status, 'ACTIVE')) = 'ACTIVE'`];
        appendScopedCustomerAccessCondition(req, activeConditions, { areaColumn: 'c.area_id', ownerColumn: 'c.marketing_by' });
        const activeWhere = activeConditions.length ? `WHERE ${activeConditions.join(' AND ')}` : '';

        const recentConditions = [`datetime(c.created_at) >= datetime('now', '-30 day')`];
        appendScopedCustomerAccessCondition(req, recentConditions, { areaColumn: 'c.area_id', ownerColumn: 'c.marketing_by' });
        const recentWhere = recentConditions.length ? `WHERE ${recentConditions.join(' AND ')}` : '';

        const totalCustomersRow = await db.getAsync(`
            SELECT COUNT(*) as count
            FROM customers c
            ${totalWhere}
        `);
        const totalCustomers = Number(totalCustomersRow?.count || 0);

        const activeCustomersRow = await db.getAsync(`
            SELECT COUNT(DISTINCT c.id) as count
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            ${activeWhere}
        `);
        const activeCustomers = Number(activeCustomersRow?.count || 0);

        const recentCustomers = await db.allAsync(`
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
        `);

        res.json({
            totalCustomers,
            activeCustomers,
            recentCustomers
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/marketing/onboard', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const body = req.body || {};
        const name = String(body.name || '').trim();
        const mobile = String(body.mobile || '').trim();
        if (!name || !mobile) {
            return res.status(400).json({ error: 'name and mobile are required' });
        }

        const requestedCustomerId = String(body.customerId || '').trim();
        const customerId = requestedCustomerId || await idGenerator.nextCustomerId();
        const existingCustomer = await db.getAsync('SELECT id FROM customers WHERE customer_id = ?', [customerId]);
        if (existingCustomer) {
            return res.status(409).json({ error: 'Customer already exists' });
        }

        let areaPk = null;
        if (body.areaId) {
            const area = await db.getAsync('SELECT id FROM areas WHERE area_id = ?', [String(body.areaId)]);
            if (!area) return res.status(400).json({ error: 'Invalid areaId' });
            areaPk = area.id;
        }

        let deliveryUserPk = null;
        if (body.deliveryUserId) {
            const duser = await db.getAsync(`
                SELECT id
                FROM users
                WHERE email = ? OR uid = ?
                LIMIT 1
            `, [String(body.deliveryUserId), String(body.deliveryUserId)]);
            if (!duser) return res.status(400).json({ error: 'Invalid deliveryUserId' });
            deliveryUserPk = duser.id;
        }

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

        let resolvedOnboardingDeliveryUserPk = deliveryUserPk;
        if (!resolvedOnboardingDeliveryUserPk && areaPk && subscriptions.length) {
            const autoCandidates = new Set();
            for (let idx = 0; idx < subscriptions.length; idx += 1) {
                const s = subscriptions[idx];
                if (!s || !s.productId) continue;
                const product = await db.getAsync('SELECT id FROM products WHERE product_id = ?', [String(s.productId)]);
                if (!product?.id) continue;
                const autoUserId = await resolveAreaProductDeliveryAssignee({
                    areaPk,
                    productPk: product.id
                });
                if (Number.isInteger(autoUserId) && autoUserId > 0) {
                    autoCandidates.add(Number(autoUserId));
                }
            }
            if (autoCandidates.size === 1) {
                resolvedOnboardingDeliveryUserPk = Number(Array.from(autoCandidates)[0]);
            }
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
            preferredProducts: preferencesPatch.preferredProducts ?? [],
            contactNumbers: preferencesPatch.contactNumbers ?? []
        };
        const shouldPersistPreferences = Object.keys(preferencesPatch).length > 0;

        const payload = {
            customerId,
            name,
            mobile,
            address: body.address ? String(body.address) : '',
            areaPk,
            areaId: body.areaId ? String(body.areaId) : null,
            subArea: body.subArea ? String(body.subArea).trim() : null,
            deliveryUserPk: resolvedOnboardingDeliveryUserPk,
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
        };

        const result = await db.transactionAsync(async (tx) => {
            if (payload.areaPk && payload.subArea) {
                await ensureSubAreaRecord(payload.areaPk, payload.areaId, payload.subArea);
            }

            await db.runAsync(`
                INSERT INTO customers (
                    customer_id, name, mobile, address, area_id, sub_area,
                    delivery_user_id, marketing_by, payment_mode, status,
                    prev_balance, balance, lat, lng, house_photo_url, email,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [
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
            ], tx);

            const customerPkRow = await db.getAsync('SELECT id FROM customers WHERE customer_id = ?', [payload.customerId], tx);
            const customerPk = customerPkRow?.id;
            if (!customerPk) throw new Error('Failed to create customer');

            if (payload.shouldPersistPreferences) {
                await db.runAsync(`
                    INSERT INTO customer_preferences (
                        customer_id,
                        family_size,
                        diet_type,
                        allergies_json,
                        taste_notes,
                        preferred_shift,
                        preferred_products_json,
                        contact_numbers_json,
                        updated_by,
                        created_at,
                        updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                    ON CONFLICT(customer_id) DO UPDATE SET
                        family_size = excluded.family_size,
                        diet_type = excluded.diet_type,
                        allergies_json = excluded.allergies_json,
                        taste_notes = excluded.taste_notes,
                        preferred_shift = excluded.preferred_shift,
                        preferred_products_json = excluded.preferred_products_json,
                        contact_numbers_json = excluded.contact_numbers_json,
                        updated_by = excluded.updated_by,
                        updated_at = CURRENT_TIMESTAMP
                `, [
                    customerPk,
                    payload.preferences.familySize,
                    payload.preferences.dietType,
                    JSON.stringify(payload.preferences.allergies || []),
                    payload.preferences.tasteNotes || '',
                    payload.preferences.preferredShift,
                    JSON.stringify(payload.preferences.preferredProducts || []),
                    JSON.stringify(payload.preferences.contactNumbers || []),
                    String(payload.updatedBy || 'SYSTEM')
                ], tx);
            }

            const subIds = [];
            const subAssignedUsers = new Set();
            for (let idx = 0; idx < payload.subscriptions.length; idx += 1) {
                const s = payload.subscriptions[idx];
                if (!s.productId) continue;
                const product = await db.getAsync('SELECT id FROM products WHERE product_id = ?', [String(s.productId)], tx);
                if (!product) throw new Error(`Invalid productId: ${s.productId}`);

                const qty = Number(s.qty ?? 1);
                if (!Number.isFinite(qty) || qty < 0) throw new Error(`Invalid qty for productId ${s.productId}`);

                const subId = await idGenerator.nextSubscriptionId();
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

                await db.runAsync(`
                    INSERT INTO subscriptions (
                        sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json,
                        shift, status, start_date, price, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                `, [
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
                ], tx);
                subIds.push(subId);

                const insertedSub = await db.getAsync('SELECT id FROM subscriptions WHERE sub_id = ? LIMIT 1', [subId], tx);
                const effectiveSubDeliveryUser = payload.deliveryUserPk
                    || await resolveAreaProductDeliveryAssignee({
                        areaPk: payload.areaPk,
                        productPk: product.id,
                        tx
                    });
                if (insertedSub?.id && Number.isInteger(Number(effectiveSubDeliveryUser)) && Number(effectiveSubDeliveryUser) > 0) {
                    await ensureSubscriptionDeliveryAssignment({
                        subPk: insertedSub.id,
                        deliveryUserPk: Number(effectiveSubDeliveryUser),
                        assignedBy: String(payload.updatedBy || payload.marketingBy || 'SYSTEM'),
                        tx
                    });
                    subAssignedUsers.add(Number(effectiveSubDeliveryUser));
                }
            }

            if (!payload.deliveryUserPk && subAssignedUsers.size === 1) {
                const fallbackDeliveryUser = Number(Array.from(subAssignedUsers)[0]);
                await db.runAsync(`
                    UPDATE customers
                    SET delivery_user_id = ?, updated_at = CURRENT_TIMESTAMP
                    WHERE id = ? AND (delivery_user_id IS NULL OR delivery_user_id = 0)
                `, [fallbackDeliveryUser, customerPk], tx);
            }

            return { customerId: payload.customerId, subIds };
        });

        res.status(201).json({
            success: true,
            customerId: result.customerId,
            subId: result.subIds[0] || null,
            subIds: result.subIds
        });
    } catch (e) {
        const isSqliteUnique = String(e.message || '').includes('UNIQUE constraint failed');
        const isPostgresUnique = String(e?.code || '') === '23505';
        if (isSqliteUnique || isPostgresUnique) {
            return res.status(409).json({ error: 'Customer already exists' });
        }
        res.status(e.statusCode || 500).json({ error: e.message });
    }
});

// 5. BILLING (New Module)
const getPreviousMonthStr = billingService.getPreviousMonthStr;
const generateMonthlyBillsForMonth = billingService.generateMonthlyBillsForMonth;

app.post('/api/billing/generate', requireAdmin, async (req, res) => {
    try {
        const result = await generateMonthlyBillsForMonth(req.body?.month);
        Promise.resolve(outboxService.enqueue({
            tenantId: String(req.tenantId || defaultTenantId),
            eventType: 'BILLING.GENERATED',
            aggregateType: 'BILLING',
            aggregateId: String(result?.month || req.body?.month || ''),
            payload: {
                month: result?.month || req.body?.month || null,
                count: Number(result?.count || 0),
                actor: req.user?.email || null,
                correlationId: req.correlationId || null
            }
        })).catch((enqueueErr) => {
            console.error('[OUTBOX] Failed to enqueue BILLING.GENERATED:', enqueueErr.message);
        });
        res.json(result);
    } catch (e) {
        sendError(res, e);
    }
});

app.get('/api/billing', requireAuth, async (req, res) => {
    try {
        const { month, customerId, search, status } = req.query;
        const out = await billingService.listBilling({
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

app.post('/api/billing/payment', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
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
        const result = await billingService.recordPaymentAndAllocate({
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

app.post('/api/delivery/collect-payment', requireRoles(['ADMIN', 'DELIVERY', 'MARKETING']), async (req, res) => {
    try {
        const {
            customerId,
            amount,
            mode,
            method,
            reference,
            notes,
            month,
            paymentDate,
            idempotencyKey
        } = req.body || {};
        const resolvedCustomerId = String(customerId || '').trim();
        const parsedAmount = Number(amount);
        if (!resolvedCustomerId || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
            return res.status(400).json({ error: 'customerId and positive amount are required' });
        }
        const scopedCustomer = await resolveScopedCustomer(req, resolvedCustomerId);
        if (!scopedCustomer) {
            return res.status(404).json({ error: 'Customer not found' });
        }

        const role = String(req.user?.role || '').toUpperCase();
        const actorEmail = String(req.user?.email || '').toLowerCase();
        const customerRow = await db.getAsync(`
            SELECT
                c.id as customerPk,
                c.customer_id as customerId,
                lower(COALESCE(c.marketing_by, '')) as marketingBy,
                lower(COALESCE(du.email, '')) as deliveryEmail
            FROM customers c
            LEFT JOIN users du ON c.delivery_user_id = du.id
            WHERE c.customer_id = ?
            LIMIT 1
        `, [resolvedCustomerId]);
        if (!customerRow || Number(customerRow.customerPk) !== Number(scopedCustomer.id)) {
            return res.status(404).json({ error: 'Customer not found' });
        }
        if (role === 'DELIVERY' && actorEmail && customerRow.deliveryEmail !== actorEmail) {
            return res.status(403).json({ error: 'Unauthorized: customer is not assigned to this delivery user' });
        }
        if (role === 'MARKETING' && actorEmail && customerRow.marketingBy && customerRow.marketingBy !== actorEmail) {
            return res.status(403).json({ error: 'Unauthorized: customer is not assigned to this marketing user' });
        }

        const resolvedMode = String(mode || method || 'CASH').toUpperCase();
        const resolvedReference = String(reference || notes || '').trim();
        const resolvedIdempotencyKey = String(idempotencyKey || '').trim() || [
            'DELIVERYCOLLECT',
            resolvedCustomerId,
            parsedAmount.toFixed(2),
            String(paymentDate || new Date().toISOString()).slice(0, 19),
            actorEmail || 'system'
        ].join(':');

        const result = await billingService.recordPaymentAndAllocate({
            scopedDb: req.db,
            customerId: resolvedCustomerId,
            amount: parsedAmount,
            mode: resolvedMode,
            reference: resolvedReference,
            month,
            paymentDate,
            idempotencyKey: resolvedIdempotencyKey,
            createdBy: req.user?.email || null,
            tenantId: req.tenantId || defaultTenantId
        });

        await db.runAsync(`
            INSERT INTO customer_notifications (
                notification_id, tenant_id, customer_id, type, title, message, payload_json, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'UNREAD', CURRENT_TIMESTAMP)
        `, [
            `NTF${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            String(req.tenantId || defaultTenantId),
            Number(customerRow.customerPk),
            'PAYMENT_COLLECTED',
            'Payment received',
            `Received payment of ${parsedAmount.toFixed(2)} via ${resolvedMode}.`,
            JSON.stringify({
                customerId: resolvedCustomerId,
                amount: parsedAmount,
                mode: resolvedMode,
                reference: resolvedReference,
                paymentId: result?.paymentId || null,
                source: 'DELIVERY_COLLECTION',
                actor: req.user?.email || null
            })
        ]);

        Promise.resolve(outboxService.enqueue({
            tenantId: String(req.tenantId || defaultTenantId),
            eventType: 'PAYMENT.COLLECTED',
            aggregateType: 'PAYMENT',
            aggregateId: String(result?.paymentId || resolvedIdempotencyKey),
            payload: {
                customerId: resolvedCustomerId,
                customerPk: Number(customerRow.customerPk),
                amount: parsedAmount,
                mode: resolvedMode,
                reference: resolvedReference,
                paymentId: result?.paymentId || null,
                idempotencyKey: resolvedIdempotencyKey,
                actor: req.user?.email || null,
                correlationId: req.correlationId || null
            }
        })).catch((enqueueErr) => {
            console.error('[OUTBOX] Failed to enqueue PAYMENT.COLLECTED:', enqueueErr.message);
        });

        res.json({
            success: true,
            source: 'DELIVERY_COLLECTION',
            ...result
        });
    } catch (e) {
        if (e.statusCode) {
            return res.status(e.statusCode).json({ error: e.message });
        }
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/delivery/raise-request', requireRoles(['ADMIN', 'DELIVERY', 'MARKETING']), async (req, res) => {
    try {
        const body = req.body || {};
        const customerId = String(body.customerId || '').trim();
        if (!customerId) {
            return res.status(400).json({ error: 'customerId is required' });
        }
        const scopedCustomer = await resolveScopedCustomer(req, customerId);
        if (!scopedCustomer) return res.status(404).json({ error: 'Customer not found' });
        const role = String(req.user?.role || '').toUpperCase();
        const actorEmail = String(req.user?.email || '').toLowerCase();
        const customerRow = await db.getAsync(`
            SELECT
                c.id as customerPk,
                c.customer_id as customerId,
                lower(COALESCE(c.marketing_by, '')) as marketingBy,
                lower(COALESCE(du.email, '')) as deliveryEmail
            FROM customers c
            LEFT JOIN users du ON c.delivery_user_id = du.id
            WHERE c.customer_id = ?
            LIMIT 1
        `, [customerId]);
        if (!customerRow || Number(customerRow.customerPk) !== Number(scopedCustomer.id)) {
            return res.status(404).json({ error: 'Customer not found' });
        }
        if (role === 'DELIVERY' && actorEmail && customerRow.deliveryEmail !== actorEmail) {
            return res.status(403).json({ error: 'Unauthorized: customer is not assigned to this delivery user' });
        }
        if (role === 'MARKETING' && actorEmail && customerRow.marketingBy && customerRow.marketingBy !== actorEmail) {
            return res.status(403).json({ error: 'Unauthorized: customer is not assigned to this marketing user' });
        }

        const requestId = String(body.requestId || `REQ${Date.now()}`);
        const type = String(body.type || 'GENERAL').toUpperCase();
        const note = String(body.note || body.reason || body.notes || '').trim();
        const details = JSON.stringify(body.details || body.payload || body || {});
        const sourceLabel = String(req.user?.role || body.source || 'MARKETING').toUpperCase();
        const createdBy = req.user?.email || body.requestedBy || 'system';

        await db.runAsync(`
            INSERT INTO requests (
                request_id, customer_id, type, details, status, created_by, note, meta_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'PENDING', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        `, [
            requestId,
            Number(customerRow.customerPk),
            type,
            details,
            createdBy,
            note,
            JSON.stringify({
                source: sourceLabel,
                requestedBy: createdBy,
                correlationId: req.correlationId || null,
                ...body.meta
            })
        ]);

        Promise.resolve(outboxService.enqueue({
            tenantId: String(req.tenantId || defaultTenantId),
            eventType: 'REQUEST.CREATED',
            aggregateType: 'REQUEST',
            aggregateId: requestId,
            payload: {
                requestId,
                customerId,
                customerPk: Number(customerRow.customerPk),
                type,
                note,
                actor: createdBy,
                source: sourceLabel,
                correlationId: req.correlationId || null
            }
        })).catch((enqueueErr) => {
            console.error('[OUTBOX] Failed to enqueue REQUEST.CREATED:', enqueueErr.message);
        });

        res.json({ success: true, requestId, source: sourceLabel });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 4. DELIVERIES
app.get('/api/deliveries', requireAuth, async (req, res) => {
    try {
        const result = await deliveryService.listDeliveries({
            query: req.query,
            applyScope: (conditions) => appendScopedCustomerAccessCondition(req, conditions, { areaColumn: 'c.area_id', ownerColumn: 'c.marketing_by' })
        });
        res.json(result.data);
    } catch (e) {
        sendError(res, e);
    }
});

app.get('/api/deliveries/summary', requireAuth, async (req, res) => {
    try {
        const summary = await deliveryService.summarizeDeliveries({
            date: req.query?.date,
            shift: req.query?.shift,
            customerId: req.query?.customerId,
            deliveryUserId: req.query?.deliveryUserId || req.query?.userId,
            areaId: req.query?.areaId,
            productId: req.query?.productId,
            marketingBy: req.query?.marketingBy,
            search: req.query?.search,
            status: req.query?.status,
            applyScope: (conditions) => appendScopedCustomerAccessCondition(req, conditions, { areaColumn: 'c.area_id', ownerColumn: 'c.marketing_by' })
        });
        res.json(summary);
    } catch (e) {
        sendError(res, e);
    }
});

app.post('/api/deliveries/generate', requireRoles(['ADMIN', 'DELIVERY']), async (req, res) => {
    try {
        const result = await deliveryService.generateDeliveries({
            date: req.body?.date
        });
        res.json(result);
    } catch (e) {
        sendError(res, e);
    }
});

// DELIVERIES: Create Manual (Single Time Product)
app.post('/api/deliveries', requireRoles(['ADMIN', 'DELIVERY', 'MARKETING']), async (req, res) => {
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

        const sub = await db.getAsync(`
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
        `, [customerId, productId]);

        if (!sub) {
            return res.status(404).json({ error: 'No subscription found for this customer/product' });
        }

        const parsedQty = Number(qty || 0);
        const insert = await db.runAsync(`
            INSERT INTO deliveries (sub_id, customer_id, product_id, shift, date, qty, status, notes)
            VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?)
        `, [sub.subPk,
            sub.customerPk,
            sub.productPk,
            sub.shift || 'MORNING',
            String(date),
            Number.isFinite(parsedQty) ? parsedQty : 0,
            notes || 'Manual Entry']);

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
app.post('/api/subscriptions/:id/override', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const sub = await resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Subscription not found' });
        const result = await subscriptionService.upsertOverride({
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

app.post('/api/subscriptions/:id/pause-range', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const sub = await resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Subscription not found' });
        const result = await subscriptionService.pauseRange({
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

app.put('/api/subscriptions/:id/day-qty', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const sub = await resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Subscription not found' });
        const result = await subscriptionService.setDayQty({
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

app.delete('/api/subscriptions/:id/override/:date', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const { id, date } = req.params;
        const sub = await resolveScopedSubscription(req, id);
        if (!sub) return res.status(404).json({ error: 'Subscription not found' });

        const changes = await subscriptionService.deleteOverride({ subPk: sub.id, date });
        if (!changes) return res.status(404).json({ error: 'No override found' });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/areas', requireRoles(['ADMIN']), async (req, res) => {
    try {
        const { areaId: requestedAreaIdRaw, name, shifts, subAreas } = req.body || {};
        if (!name) return res.status(400).json({ error: 'name is required' });
        const requestedAreaId = String(requestedAreaIdRaw || '').trim();
        const areaId = requestedAreaId || await idGenerator.nextAreaId();
        const exists = await db.getAsync('SELECT id FROM areas WHERE area_id = ?', [areaId]);
        if (exists) return res.status(400).json({ error: 'Area ID exists' });

        const result = await db.runAsync('INSERT INTO areas (area_id, name, shifts) VALUES (?, ?, ?)', [areaId,
            name,
            shifts ? JSON.stringify(shifts) : null]);
        const areaPk = Number(result.lastInsertRowid || 0);
        if (areaPk) {
            await syncAreaSubAreas(areaPk, areaId, subAreas);
        }
        res.json({ success: true, areaId, subAreas: normalizeSubAreaList(subAreas) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.put('/api/areas/:id', requireRoles(['ADMIN']), async (req, res) => {
    try {
        const { name, shifts, subAreas } = req.body;
        const area = await db.getAsync('SELECT id, area_id as areaId FROM areas WHERE area_id = ?', [req.params.id]);
        if (!area) return res.status(404).json({ error: 'Area not found' });

        await db.runAsync(`
            UPDATE areas
            SET
                name = COALESCE(?, name),
                shifts = CASE WHEN ? IS NULL THEN shifts ELSE ? END
            WHERE id = ?
        `, [name || null, shifts === undefined ? null : 1, shifts ? JSON.stringify(shifts) : null, area.id]);
        await syncAreaSubAreas(area.id, area.areaId, subAreas);
        res.json({ success: true, areaId: area.areaId, subAreas: normalizeSubAreaList(subAreas) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/users', requireAdmin, async (req, res) => {
    try {
        const { email, name, role, uid, status } = req.body;
        if (!email) return res.status(400).json({ error: 'email is required' });
        const exists = await db.getAsync('SELECT id FROM users WHERE email = ?', [email]);
        if (exists) return res.status(400).json({ error: 'User email exists' });

        await db.runAsync(`
            INSERT INTO users (uid, email, name, role, active)
            VALUES (?, ?, ?, ?, ?)
        `, [uid || null,
            email,
            name || null,
            String(role || 'CUSTOMER').toUpperCase(),
            String(status || 'ACTIVE').toUpperCase() === 'ACTIVE' ? 1 : 0]);
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.put('/api/users/:email', requireAdmin, async (req, res) => {
    try {
        const { name, role, status } = req.body;
        const user = await db.getAsync('SELECT id FROM users WHERE email = ?', [req.params.email]);
        if (!user) return res.status(404).json({ error: 'User not found' });

        await db.runAsync(`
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
        `, [name || null,
            role ? String(role).toUpperCase() : null,
            status || null,
            status || '',
            user.id]);
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
app.post('/api/products', requireRoles(['ADMIN']), async (req, res) => {
    try {
        const { productId: requestedProductIdRaw, name, unit, price, category, status } = req.body || {};
        if (!name) return res.status(400).json({ error: 'name is required' });
        const requestedProductId = String(requestedProductIdRaw || '').trim();
        const productId = requestedProductId || await idGenerator.nextProductId();
        const exists = await db.getAsync('SELECT id FROM products WHERE product_id = ?', [productId]);
        if (exists) return res.status(400).json({ error: 'Product ID exists' });

        await db.runAsync(`
            INSERT INTO products (product_id, name, unit, price, status, category)
            VALUES (?, ?, ?, ?, ?, ?)
        `, [productId,
            name,
            unit || null,
            Number(price || 0),
            String(status || 'ACTIVE').toUpperCase(),
            category || 'General']);
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.put('/api/products/:id', requireRoles(['ADMIN']), async (req, res) => {
    try {
        const { name, unit, price, status, category } = req.body;
        const p = await db.getAsync('SELECT id FROM products WHERE product_id = ?', [req.params.id]);
        if (!p) return res.status(404).json({ error: 'Product not found' });

        await db.runAsync(`
            UPDATE products
            SET
                name = COALESCE(?, name),
                unit = COALESCE(?, unit),
                price = CASE WHEN ? IS NULL THEN price ELSE ? END,
                status = COALESCE(?, status),
                category = COALESCE(?, category)
            WHERE id = ?
        `, [name || null,
            unit || null,
            price === undefined ? null : 1,
            price === undefined ? null : Number(price),
            status ? String(status).toUpperCase() : null,
            category || null,
            p.id]);
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.put('/api/deliveries/:id/done', requireRoles(['ADMIN', 'DELIVERY']), async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: 'Invalid delivery id' });
        }
        const delivery = await resolveScopedDelivery(req, id);
        if (!delivery) return res.status(404).json({ error: 'Delivery not found' });

        const beforeRow = await db.getAsync(`
            SELECT
                d.id as deliveryId,
                d.date,
                d.status as previousStatus,
                COALESCE(d.shift, s.shift, 'MORNING') as shift,
                c.id as customerPk,
                c.customer_id as customerId,
                c.name as customerName,
                COALESCE(du_day.email, du_sub.email, du.email, '') as deliveryBoyEmail,
                COALESCE(p.product_id, CAST(s.product_id AS TEXT)) as productId,
                COALESCE(p.name, COALESCE(p.product_id, CAST(s.product_id AS TEXT))) as productName
            FROM deliveries d
            JOIN subscriptions s ON d.sub_id = s.id
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN delivery_assignment_overrides dao
              ON dao.subscription_id = s.id
             AND substr(CAST(dao.date AS TEXT), 1, 10) = substr(CAST(d.date AS TEXT), 1, 10)
            LEFT JOIN subscription_delivery_assignments sda ON sda.subscription_id = s.id
            LEFT JOIN users du_day ON du_day.id = dao.delivery_user_id
            LEFT JOIN users du_sub ON du_sub.id = sda.delivery_user_id
            LEFT JOIN users du ON c.delivery_user_id = du.id
            LEFT JOIN products p
              ON (s.product_id = p.id OR CAST(s.product_id AS TEXT) = CAST(p.product_id AS TEXT))
            WHERE d.id = ?
            LIMIT 1
        `, [delivery.id]);
        if (!beforeRow) return res.status(404).json({ error: 'Delivery not found' });

        const qtyProvided = req.body.qty !== undefined && req.body.qty !== null;
        const qty = qtyProvided ? Number(req.body.qty) : null;
        if (qtyProvided && !Number.isFinite(qty)) {
            return res.status(400).json({ error: 'Invalid qty value' });
        }

        const info = qtyProvided
            ? await db.runAsync(`
                UPDATE deliveries
                SET status = 'DONE',
                    qty = ?,
                    notes = COALESCE(?, notes),
                    done_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `, [qty, req.body.notes || null, delivery.id])
            : await db.runAsync(`
                UPDATE deliveries
                SET status = 'DONE',
                    notes = COALESCE(?, notes),
                    done_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `, [req.body.notes || null, delivery.id]);

        if (!info.changes) return res.status(404).json({ error: 'Delivery not found' });

        const row = await db.getAsync(`
            SELECT
                d.id as deliveryPk,
                d.date,
                d.qty,
                d.status,
                d.notes,
                COALESCE(d.shift, s.shift, 'MORNING') as shift,
                c.id as customerPk,
                c.customer_id as customerId,
                c.name as customerName,
                COALESCE(du_day.email, du_sub.email, du.email, '') as deliveryBoyEmail,
                COALESCE(p.product_id, CAST(s.product_id AS TEXT)) as productId,
                COALESCE(p.name, COALESCE(p.product_id, CAST(s.product_id AS TEXT))) as productName
            FROM deliveries d
            JOIN subscriptions s ON d.sub_id = s.id
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN delivery_assignment_overrides dao
              ON dao.subscription_id = s.id
             AND substr(CAST(dao.date AS TEXT), 1, 10) = substr(CAST(d.date AS TEXT), 1, 10)
            LEFT JOIN subscription_delivery_assignments sda ON sda.subscription_id = s.id
            LEFT JOIN users du_day ON du_day.id = dao.delivery_user_id
            LEFT JOIN users du_sub ON du_sub.id = sda.delivery_user_id
            LEFT JOIN users du ON c.delivery_user_id = du.id
            LEFT JOIN products p
              ON (s.product_id = p.id OR CAST(s.product_id AS TEXT) = CAST(p.product_id AS TEXT))
            WHERE d.id = ?
            LIMIT 1
        `, [delivery.id]);

        let clarificationRequestId = null;
        const role = String(req.user?.role || '').toUpperCase();
        const shouldRequestClarification = role === 'ADMIN' && req.body?.requestClarification !== false;
        if (shouldRequestClarification && row) {
            const todayIso = new Date().toISOString().slice(0, 10);
            const deliveryDate = String(beforeRow?.date || row.date || '').slice(0, 10);
            const previousStatus = String(beforeRow?.previousStatus || '').toUpperCase();
            if (deliveryDate === todayIso && previousStatus === 'PENDING') {
                clarificationRequestId = await createDeliveryClarificationRequest({
                    db,
                    actorEmail: req.user?.email || 'admin',
                    note: req.body?.clarificationNote || req.body?.clarificationReason || req.body?.notes || '',
                    source: 'ADMIN_CONFIRMATION',
                    delivery: {
                        deliveryId: row.deliveryPk,
                        date: row.date,
                        shift: row.shift,
                        customerPk: row.customerPk,
                        customerId: row.customerId,
                        customerName: row.customerName,
                        deliveryBoyEmail: row.deliveryBoyEmail,
                        productId: row.productId,
                        productName: row.productName,
                        previousStatus
                    }
                });
            }
        }

        if (row) {
            Promise.resolve(outboxService.enqueue({
                tenantId: String(req.tenantId || defaultTenantId),
                eventType: 'DELIVERY.DONE',
                aggregateType: 'DELIVERY',
                aggregateId: String(row.deliveryPk),
                payload: {
                    deliveryId: String(row.deliveryPk),
                    customerPk: Number(row.customerPk || 0) || null,
                    customerId: row.customerId || null,
                    date: row.date,
                    shift: row.shift || 'MORNING',
                    qty: Number(row.qty || 0),
                    productId: row.productId || null,
                    notes: row.notes || '',
                    actor: req.user?.email || null,
                    correlationId: req.correlationId || null
                }
            })).catch((enqueueErr) => {
                console.error('[OUTBOX] Failed to enqueue DELIVERY.DONE:', enqueueErr.message);
            });
        }

        res.json({
            success: true,
            clarificationRequested: !!clarificationRequestId,
            clarificationRequestId: clarificationRequestId || null
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.put('/api/deliveries/:id/skip', requireRoles(['ADMIN', 'DELIVERY']), async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ error: 'Invalid delivery id' });
        }
        const delivery = await resolveScopedDelivery(req, id);
        if (!delivery) return res.status(404).json({ error: 'Delivery not found' });

        const info = await db.runAsync(`
            UPDATE deliveries
            SET status = 'SKIPPED',
                notes = COALESCE(?, notes)
            WHERE id = ?
        `, [req.body.reason || req.body.notes || 'Skipped', delivery.id]);
        if (!info.changes) return res.status(404).json({ error: 'Delivery not found' });

        const row = await db.getAsync(`
            SELECT
                d.id as deliveryPk,
                d.date,
                d.qty,
                d.status,
                d.notes,
                COALESCE(d.shift, s.shift, 'MORNING') as shift,
                c.id as customerPk,
                c.customer_id as customerId,
                p.product_id as productId
            FROM deliveries d
            JOIN subscriptions s ON d.sub_id = s.id
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
            WHERE d.id = ?
            LIMIT 1
        `, [delivery.id]);

        if (row) {
            Promise.resolve(outboxService.enqueue({
                tenantId: String(req.tenantId || defaultTenantId),
                eventType: 'DELIVERY.SKIPPED',
                aggregateType: 'DELIVERY',
                aggregateId: String(row.deliveryPk),
                payload: {
                    deliveryId: String(row.deliveryPk),
                    customerPk: Number(row.customerPk || 0) || null,
                    customerId: row.customerId || null,
                    date: row.date,
                    shift: row.shift || 'MORNING',
                    qty: Number(row.qty || 0),
                    productId: row.productId || null,
                    reason: req.body.reason || req.body.notes || 'Skipped',
                    actor: req.user?.email || null,
                    correlationId: req.correlationId || null
                }
            })).catch((enqueueErr) => {
                console.error('[OUTBOX] Failed to enqueue DELIVERY.SKIPPED:', enqueueErr.message);
            });
        }

        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/marketing/request', requireRoles(['ADMIN', 'MARKETING', 'CUSTOMER', 'DELIVERY']), async (req, res) => {
    try {
        const body = req.body || {};
        const requestId = body.requestId || `REQ${Date.now()}`;
        const type = String(body.type || 'GENERAL').toUpperCase();
        const customerId = body.customerId ? String(body.customerId) : '';
        const scopedCustomer = customerId ? await resolveScopedCustomer(req, customerId) : null;
        if (customerId && !scopedCustomer) {
            return res.status(404).json({ error: 'Customer not found' });
        }
        const customerPk = scopedCustomer ? scopedCustomer.id : null;
        const createdBy = (req.user && req.user.email) ? req.user.email : (body.requestedBy || 'system');
        const sourceLabel = String(req.user?.role || body.source || 'MARKETING').toUpperCase();
        const details = JSON.stringify(body.details || body.payload || body || {});
        const note = body.note || body.reason || '';

        await db.runAsync(`
            INSERT INTO requests (request_id, customer_id, type, details, status, created_by, note, meta_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'PENDING', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        `, [requestId, customerPk, type, details, createdBy, note, JSON.stringify({
            requestedBy: createdBy,
            source: sourceLabel,
            ...body.meta
        })]);

        res.json({ success: true, requestId });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 8. TRACKING & GEOLOCATION (New Module)


// 4.5 ROUTE OPTIMIZATION
app.post('/api/deliveries/optimize', requireRoles(['ADMIN', 'DELIVERY', 'MARKETING']), async (req, res) => {
    try {
        const date = String(req.body?.date || new Date().toISOString().slice(0, 10));
        const shift = req.body?.shift ? String(req.body.shift).toUpperCase() : '';
        const areaId = req.body?.areaId ? String(req.body.areaId) : '';
        const role = String(req.user?.role || '').toUpperCase();
        const userEmail = String(req.user?.email || '').toLowerCase();
        const conditions = [];
        const values = [date];
        let deliveryShiftClause = '';
        if (shift) {
            deliveryShiftClause = ` AND UPPER(COALESCE(d.shift, 'MORNING')) = ?`;
            values.push(shift);
        }

        if (areaId) {
            conditions.push('a.area_id = ?');
            values.push(areaId);
        }
        if (role === 'DELIVERY' && userEmail) {
            conditions.push("lower(COALESCE(du_day.email, du_sub.email, du.email, '')) = ?");
            values.push(userEmail);
        } else if (role === 'MARKETING' && userEmail) {
            conditions.push('lower(c.marketing_by) = ?');
            values.push(userEmail);
        }
        appendScopedAreaCondition(req, conditions, 'c.area_id');

        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const rows = await db.allAsync(`
            SELECT
                c.id as customerPk,
                c.customer_id as customerId,
                c.name,
                c.address,
                c.sub_area as subAreaId,
                c.lat as lat,
                c.lng as lng,
                MAX(CASE WHEN d.id IS NOT NULL THEN 1 ELSE 0 END) as hasDelivery
            FROM customers c
            LEFT JOIN areas a ON c.area_id = a.id
            LEFT JOIN users du ON c.delivery_user_id = du.id
            LEFT JOIN deliveries d
                ON d.customer_id = c.id
               AND d.date = ?
               AND d.status = 'PENDING'
               ${deliveryShiftClause}
            LEFT JOIN subscriptions s ON s.id = d.sub_id
            LEFT JOIN delivery_assignment_overrides dao
              ON dao.subscription_id = s.id
             AND substr(CAST(dao.date AS TEXT), 1, 10) = substr(CAST(d.date AS TEXT), 1, 10)
            LEFT JOIN subscription_delivery_assignments sda ON sda.subscription_id = s.id
            LEFT JOIN users du_day ON du_day.id = dao.delivery_user_id
            LEFT JOIN users du_sub ON du_sub.id = sda.delivery_user_id
            ${where}
            GROUP BY c.id, c.customer_id, c.name, c.address, c.sub_area, c.lat, c.lng
            ORDER BY c.sub_area ASC, c.name ASC
        `, [...values]);

        const pendingCustomers = rows
            .filter((r) => Number(r.hasDelivery || 0) > 0)
            .map((r) => ({
                customerPk: Number(r.customerPk || 0) || null,
                customerId: r.customerId,
                name: r.name || '',
                address: r.address || '',
                subAreaId: r.subAreaId || '',
                lat: r.lat === null || r.lat === undefined ? null : Number(r.lat),
                lng: r.lng === null || r.lng === undefined ? null : Number(r.lng),
                hasDelivery: true
            }));

        const fallbackCustomers = rows
            .filter((r) => Number(r.hasDelivery || 0) <= 0)
            .map((r) => ({
                customerPk: Number(r.customerPk || 0) || null,
                customerId: r.customerId,
                name: r.name || '',
                address: r.address || '',
                subAreaId: r.subAreaId || '',
                lat: r.lat === null || r.lat === undefined ? null : Number(r.lat),
                lng: r.lng === null || r.lng === undefined ? null : Number(r.lng),
                hasDelivery: false
            }));

        const requestedDriverId = String(req.body?.driverId || req.body?.deliveryUser || '').trim().toLowerCase();
        const driverIdForLocation = role === 'DELIVERY'
            ? userEmail
            : (requestedDriverId || userEmail || '');
        let driverLat = Number(req.body?.driverLat);
        let driverLng = Number(req.body?.driverLng);
        if (!Number.isFinite(driverLat) || !Number.isFinite(driverLng)) {
            if (driverIdForLocation) {
                const lastLocation = await db.getAsync(`
                    SELECT lat, lng
                    FROM tracking_logs
                    WHERE lower(driver_id) = ?
                    ORDER BY datetime(timestamp) DESC, id DESC
                    LIMIT 1
                `, [driverIdForLocation]);
                if (lastLocation) {
                    driverLat = Number(lastLocation.lat);
                    driverLng = Number(lastLocation.lng);
                }
            }
        }

        const hasDriverLocation = Number.isFinite(driverLat) && Number.isFinite(driverLng);

        const doneRows = driverIdForLocation
            ? await db.allAsync(`
                SELECT d.done_at as doneAt
                FROM deliveries d
                JOIN customers c ON d.customer_id = c.id
                LEFT JOIN subscriptions s ON s.id = d.sub_id
                LEFT JOIN delivery_assignment_overrides dao
                  ON dao.subscription_id = s.id
                 AND substr(CAST(dao.date AS TEXT), 1, 10) = substr(CAST(d.date AS TEXT), 1, 10)
                LEFT JOIN subscription_delivery_assignments sda ON sda.subscription_id = s.id
                LEFT JOIN users du_day ON du_day.id = dao.delivery_user_id
                LEFT JOIN users du_sub ON du_sub.id = sda.delivery_user_id
                LEFT JOIN users du ON c.delivery_user_id = du.id
                WHERE d.status = 'DONE'
                  AND d.done_at IS NOT NULL
                  AND d.done_at >= datetime('now', '-30 day')
                  AND lower(COALESCE(du_day.email, du_sub.email, du.email, '')) = ?
                ORDER BY datetime(d.done_at) ASC, d.id ASC
            `, [driverIdForLocation])
            : [];
        let totalGapMinutes = 0;
        let gapCount = 0;
        for (let i = 1; i < doneRows.length; i += 1) {
            const prev = new Date(doneRows[i - 1].doneAt).getTime();
            const curr = new Date(doneRows[i].doneAt).getTime();
            if (!Number.isFinite(prev) || !Number.isFinite(curr) || curr <= prev) continue;
            const minutes = (curr - prev) / 60000;
            if (minutes > 0 && minutes <= 120) {
                totalGapMinutes += minutes;
                gapCount += 1;
            }
        }
        const historicalAvgStopMinutes = gapCount > 0
            ? Number((totalGapMinutes / gapCount).toFixed(2))
            : 3;

        const customerStopHistory = await db.allAsync(`
            SELECT
                c.customer_id as customerId,
                AVG(CASE
                    WHEN d.qty >= 5 THEN 4.5
                    WHEN d.qty >= 3 THEN 3.5
                    WHEN d.qty >= 1 THEN 2.5
                    ELSE 2
                END) as avgStopMinutes
            FROM deliveries d
            JOIN customers c ON d.customer_id = c.id
            WHERE d.status = 'DONE'
              AND d.done_at IS NOT NULL
              AND d.done_at >= datetime('now', '-45 day')
            GROUP BY c.customer_id
        `);
        const stopMinutesByCustomerId = new Map(
            customerStopHistory.map((row) => [
                String(row.customerId || ''),
                Number(row.avgStopMinutes || historicalAvgStopMinutes)
            ])
        );

        function haversineKm(aLat, aLng, bLat, bLng) {
            const toRad = (v) => (v * Math.PI) / 180;
            const R = 6371;
            const dLat = toRad(bLat - aLat);
            const dLng = toRad(bLng - aLng);
            const aa =
                Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat))
                * Math.sin(dLng / 2) * Math.sin(dLng / 2);
            const c = 2 * Math.atan2(Math.sqrt(aa), Math.sqrt(1 - aa));
            return R * c;
        }

        function nearestNeighborSequence(candidates, startLat, startLng) {
            if (!candidates.length) return [];
            if (!Number.isFinite(startLat) || !Number.isFinite(startLng)) {
                return candidates
                    .slice()
                    .sort((a, b) =>
                        String(a.subAreaId || '').localeCompare(String(b.subAreaId || ''))
                        || String(a.name || '').localeCompare(String(b.name || ''))
                    );
            }

            const remaining = candidates.slice();
            const ordered = [];
            let curLat = startLat;
            let curLng = startLng;

            while (remaining.length) {
                let bestIndex = 0;
                let bestDistance = Number.POSITIVE_INFINITY;
                for (let i = 0; i < remaining.length; i += 1) {
                    const item = remaining[i];
                    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) continue;
                    const dist = haversineKm(curLat, curLng, item.lat, item.lng);
                    if (dist < bestDistance) {
                        bestDistance = dist;
                        bestIndex = i;
                    }
                }
                const [next] = remaining.splice(bestIndex, 1);
                ordered.push(next);
                if (Number.isFinite(next.lat) && Number.isFinite(next.lng)) {
                    curLat = next.lat;
                    curLng = next.lng;
                }
            }
            return ordered;
        }

        const orderedPending = nearestNeighborSequence(pendingCustomers, driverLat, driverLng);
        const orderedFallback = nearestNeighborSequence(fallbackCustomers, driverLat, driverLng);
        const ordered = [...orderedPending, ...orderedFallback];

        let runningEta = 0;
        let prevLat = hasDriverLocation ? driverLat : null;
        let prevLng = hasDriverLocation ? driverLng : null;
        const travelMinPerKm = 4.0;
        const route = ordered.map((item, idx) => {
            let distanceFromPrevKm = 0;
            if (
                Number.isFinite(prevLat) && Number.isFinite(prevLng)
                && Number.isFinite(item.lat) && Number.isFinite(item.lng)
            ) {
                distanceFromPrevKm = haversineKm(prevLat, prevLng, item.lat, item.lng);
            }
            const travelMinutes = Number((distanceFromPrevKm * travelMinPerKm).toFixed(1));
            const stopMinutes = Number(
                (stopMinutesByCustomerId.get(String(item.customerId || '')) || historicalAvgStopMinutes).toFixed(1)
            );
            runningEta += Math.max(1, Math.round(travelMinutes + stopMinutes));
            if (Number.isFinite(item.lat) && Number.isFinite(item.lng)) {
                prevLat = item.lat;
                prevLng = item.lng;
            }
            return {
                customerId: item.customerId,
                customerPk: item.customerPk,
                name: item.name,
                address: item.address,
                subAreaId: item.subAreaId,
                lat: item.lat,
                lng: item.lng,
                hasDelivery: item.hasDelivery,
                sequence: idx + 1,
                distanceFromPrevKm: Number(distanceFromPrevKm.toFixed(2)),
                travelMinutes,
                historicalStopMinutes: stopMinutes,
                predictedEtaMinutes: runningEta
            };
        });

        res.json({
            date,
            shift: shift || null,
            areaId: areaId || null,
            count: route.length,
            total: route.length,
            customers: route,
            route,
            model: {
                driverId: driverIdForLocation || null,
                hasDriverLocation,
                driverLocation: hasDriverLocation ? { lat: driverLat, lng: driverLng } : null,
                historicalAvgStopMinutes,
                travelMinPerKm
            }
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/delivery/eta-model/stats', requireRoles(['ADMIN', 'DELIVERY', 'MARKETING']), async (req, res) => {
    try {
        const days = Math.max(1, Math.min(90, Number(req.query?.days || 30)));
        const role = String(req.user?.role || '').toUpperCase();
        const actorEmail = String(req.user?.email || '').toLowerCase();
        const requestedDriver = String(req.query?.driverId || '').trim().toLowerCase();
        const targetDriver = role === 'DELIVERY' ? actorEmail : (requestedDriver || '');

        const conditions = [`d.status = 'DONE'`, `d.done_at IS NOT NULL`, `d.done_at >= datetime('now', '-' || ? || ' day')`];
        const values = [String(days)];
        if (targetDriver) {
            conditions.push("lower(COALESCE(du_day.email, du_sub.email, du.email, '')) = ?");
            values.push(targetDriver);
        }
        appendScopedAreaCondition(req, conditions, 'c.area_id');

        const rows = await db.allAsync(`
            SELECT
                lower(COALESCE(du_day.email, du_sub.email, du.email, 'unassigned')) as driverId,
                d.done_at as doneAt
            FROM deliveries d
            JOIN customers c ON d.customer_id = c.id
            LEFT JOIN subscriptions s ON s.id = d.sub_id
            LEFT JOIN delivery_assignment_overrides dao
              ON dao.subscription_id = s.id
             AND substr(CAST(dao.date AS TEXT), 1, 10) = substr(CAST(d.date AS TEXT), 1, 10)
            LEFT JOIN subscription_delivery_assignments sda ON sda.subscription_id = s.id
            LEFT JOIN users du_day ON du_day.id = dao.delivery_user_id
            LEFT JOIN users du_sub ON du_sub.id = sda.delivery_user_id
            LEFT JOIN users du ON c.delivery_user_id = du.id
            WHERE ${conditions.join(' AND ')}
            ORDER BY lower(COALESCE(du_day.email, du_sub.email, du.email, 'unassigned')) ASC, datetime(d.done_at) ASC
        `, values);

        const statsByDriver = new Map();
        for (const row of rows) {
            const driverId = String(row.driverId || 'unassigned');
            if (!statsByDriver.has(driverId)) {
                statsByDriver.set(driverId, {
                    driverId,
                    samples: 0,
                    totalGapMinutes: 0,
                    previousDoneAt: null
                });
            }
            const bucket = statsByDriver.get(driverId);
            const ts = new Date(row.doneAt).getTime();
            const prev = bucket.previousDoneAt ? new Date(bucket.previousDoneAt).getTime() : null;
            if (Number.isFinite(prev) && Number.isFinite(ts) && ts > prev) {
                const gap = (ts - prev) / 60000;
                if (gap > 0 && gap <= 120) {
                    bucket.samples += 1;
                    bucket.totalGapMinutes += gap;
                }
            }
            bucket.previousDoneAt = row.doneAt;
        }

        const drivers = Array.from(statsByDriver.values())
            .map((bucket) => ({
                driverId: bucket.driverId,
                samples: Number(bucket.samples || 0),
                avgGapMinutes: bucket.samples > 0 ? Number((bucket.totalGapMinutes / bucket.samples).toFixed(2)) : null
            }))
            .sort((a, b) => String(a.driverId).localeCompare(String(b.driverId)));

        res.json({
            success: true,
            days,
            driverCount: drivers.length,
            drivers
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 4.6 SAVE & GET ROUTES


// 5.5 PAYMENT HISTORY
app.get('/api/payments', requireAuth, async (req, res) => {
    try {
        const { customerId, month, search, method, mode, reference } = req.query;
        const rows = await billingService.listPayments({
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
app.get('/api/billing/dues', requireAuth, async (req, res) => {
    try {
        const dues = await billingService.getBillingDues({
            applyScope: (conditions) => appendScopedAreaCondition(req, conditions, 'c.area_id')
        });
        res.json(dues);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// [DEDUP] mastersheet/summary — primary definition at line 291

// MASTERSHEET EXPORT (CSV)
app.get('/api/mastersheet/export', requireAdmin, async (req, res) => {
    try {
        const month = req.query.month || new Date().toISOString().slice(0, 7);
        const [y, m] = month.split('-').map(Number);
        const daysInMonth = new Date(y, m, 0).getDate();
        const customerConditions = [];
        appendScopedAreaCondition(req, customerConditions, 'c.area_id');
        const customerWhere = customerConditions.length ? `WHERE ${customerConditions.join(' AND ')}` : '';
        const customers = await db.allAsync(`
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
        `);
        const deliveryConditions = ["d.status = 'DONE'", 'CAST(d.date AS TEXT) LIKE ?'];
        const deliveryValues = [`${month}%`];
        appendScopedAreaCondition(req, deliveryConditions, 'c.area_id');
        const rows = await db.allAsync(`
            SELECT
                c.customer_id as customerId,
                d.date as date,
                SUM(COALESCE(d.qty, 0)) as qty
            FROM deliveries d
            JOIN customers c ON d.customer_id = c.id
            WHERE ${deliveryConditions.join(' AND ')}
            GROUP BY c.customer_id, d.date
        `, [...deliveryValues]);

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
app.post('/api/auth/check-area', requireAuth, async (req, res) => {
    const role = String(req.user?.role || 'GUEST').toUpperCase();
    const areaId = String(req.body?.areaId || '').trim();
    if (!areaId) return res.json({ allowed: false, role, areaId: null });
    if (role === 'ADMIN') return res.json({ allowed: true, role, areaId });

    const area = await db.getAsync('SELECT id FROM areas WHERE area_id = ?', [areaId]);
    if (!area) return res.json({ allowed: false, role, areaId });

    const assignedAreaIds = await req.db.getAssignedAreaIds();
    const scopedIds = Array.isArray(assignedAreaIds) ? assignedAreaIds : [];
    const allowed = scopedIds.includes(area.id);
    res.json({ allowed, role, areaId });
});
// [DEDUP] auth/invalidate-cache — primary definition at line 101

// CUSTOMER: uploadHousePhoto
app.post('/api/customers/:id/photo', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'CUSTOMER']), async (req, res) => {
    try {
        const scopedCustomer = await resolveScopedCustomer(req, req.params.id);
        if (!scopedCustomer) return res.status(404).json({ error: 'Not found' });

        const photoUrl = req.body.photoUrl || req.body.photoData || 'https://placeholder.com/house.jpg';
        const info = await db.runAsync(`
            UPDATE customers
            SET house_photo_url = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [String(photoUrl), scopedCustomer.id]);
        if (!info.changes) return res.status(404).json({ error: 'Not found' });
        res.json({ success: true, photoId: `PH${Date.now()}`, photoUrl: String(photoUrl) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// CUSTOMER: getCustomerLocation
app.get('/api/customers/:id/location', requireAuth, async (req, res) => {
    try {
        const scopedCustomer = await resolveScopedCustomer(req, req.params.id);
        if (!scopedCustomer) return res.status(404).json({ error: 'Not found' });

        const cust = await db.getAsync(`
            SELECT customer_id as customerId, lat, lng
            FROM customers
            WHERE id = ?
            LIMIT 1
        `, [scopedCustomer.id]);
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
app.get('/api/customers/mine', requireAuth, async (req, res) => {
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
        const rows = await db.allAsync(`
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
        `, [...values]);
        res.json(rows.map(r => ({ ...r, balance: Number(r.balance || 0) })));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// CUSTOMER: getCustomerPreferences
app.get('/api/customers/:id/preferences', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'CUSTOMER']), async (req, res) => {
    try {
        const scopedCustomer = await resolveAccessibleCustomerForPreferences(req, req.params.id);
        if (!scopedCustomer) return res.status(404).json({ error: 'Not found' });

        const row = await db.getAsync(`
            SELECT
                family_size,
                diet_type,
                allergies_json,
                taste_notes,
                preferred_shift,
                preferred_products_json,
                contact_numbers_json,
                updated_by,
                created_at,
                updated_at
            FROM customer_preferences
            WHERE customer_id = ?
            LIMIT 1
        `, [scopedCustomer.id]);

        res.json(mapCustomerPreferencesRow(row || null, req.params.id));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// CUSTOMER: updateCustomerPreferences
app.put('/api/customers/:id/preferences', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'CUSTOMER']), async (req, res) => {
    try {
        const scopedCustomer = await resolveAccessibleCustomerForPreferences(req, req.params.id);
        if (!scopedCustomer) return res.status(404).json({ error: 'Not found' });

        const patch = normalizeCustomerPreferencesPatch(req.body || {});
        if (!Object.keys(patch).length) {
            return res.status(400).json({ error: 'No preferences fields provided' });
        }

        const currentRow = await db.getAsync(`
            SELECT
                family_size,
                diet_type,
                allergies_json,
                taste_notes,
                preferred_shift,
                preferred_products_json,
                contact_numbers_json,
                updated_by,
                created_at,
                updated_at
            FROM customer_preferences
            WHERE customer_id = ?
            LIMIT 1
        `, [scopedCustomer.id]);
        const current = mapCustomerPreferencesRow(currentRow || null, req.params.id);
        const next = {
            familySize: patch.familySize !== undefined ? patch.familySize : current.familySize,
            dietType: patch.dietType !== undefined ? patch.dietType : current.dietType,
            allergies: patch.allergies !== undefined ? patch.allergies : current.allergies,
            tasteNotes: patch.tasteNotes !== undefined ? patch.tasteNotes : current.tasteNotes,
            preferredShift: patch.preferredShift !== undefined ? patch.preferredShift : current.preferredShift,
            preferredProducts: patch.preferredProducts !== undefined ? patch.preferredProducts : current.preferredProducts,
            contactNumbers: patch.contactNumbers !== undefined ? patch.contactNumbers : current.contactNumbers
        };
        const updatedBy = String(req.user?.email || req.user?.role || 'SYSTEM');

        await db.runAsync(`
            INSERT INTO customer_preferences (
                customer_id,
                family_size,
                diet_type,
                allergies_json,
                taste_notes,
                preferred_shift,
                preferred_products_json,
                contact_numbers_json,
                updated_by,
                created_at,
                updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            ON CONFLICT(customer_id) DO UPDATE SET
                family_size = excluded.family_size,
                diet_type = excluded.diet_type,
                allergies_json = excluded.allergies_json,
                taste_notes = excluded.taste_notes,
                preferred_shift = excluded.preferred_shift,
                preferred_products_json = excluded.preferred_products_json,
                contact_numbers_json = excluded.contact_numbers_json,
                updated_by = excluded.updated_by,
                updated_at = CURRENT_TIMESTAMP
        `, [scopedCustomer.id,
            next.familySize,
            next.dietType,
            JSON.stringify(next.allergies || []),
            next.tasteNotes || '',
            next.preferredShift,
            JSON.stringify(next.preferredProducts || []),
            JSON.stringify(next.contactNumbers || []),
            updatedBy]);

        const updatedRow = await db.getAsync(`
            SELECT
                family_size,
                diet_type,
                allergies_json,
                taste_notes,
                preferred_shift,
                preferred_products_json,
                contact_numbers_json,
                updated_by,
                created_at,
                updated_at
            FROM customer_preferences
            WHERE customer_id = ?
            LIMIT 1
        `, [scopedCustomer.id]);

        res.json(mapCustomerPreferencesRow(updatedRow || null, req.params.id));
    } catch (e) {
        res.status(e.statusCode || 500).json({ error: e.message });
    }
});

// CUSTOMER: clearAllCustomerData
app.delete('/api/customers/clear-all', requireAdmin, async (req, res) => {
    try {
        const countRow = await db.getAsync('SELECT COUNT(*) as c FROM customers');
        const count = Number(countRow?.c || 0);
        await db.transactionAsync(async (tx) => {
            await db.runAsync('DELETE FROM calendar_overrides', [], tx);
            await db.runAsync('DELETE FROM deliveries', [], tx);
            await db.runAsync('DELETE FROM subscriptions', [], tx);
            await db.runAsync('DELETE FROM payments', [], tx);
            await db.runAsync('DELETE FROM bills', [], tx);
            await db.runAsync('DELETE FROM requests', [], tx);
            await db.runAsync('DELETE FROM change_requests', [], tx);
            await db.runAsync('DELETE FROM portal_orders', [], tx);
            await db.runAsync('DELETE FROM customers', [], tx);
        });
        res.json({ success: true, clearedCustomers: Number(count || 0) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// [DEDUP] customers/:id/ledger — primary definition at line 417

function normalizePortalMonth(value) {
    const raw = String(value || '').trim();
    if (/^\d{4}-\d{2}$/.test(raw)) return raw;
    return new Date().toISOString().slice(0, 7);
}

function normalizePortalQrNote(value, fallback = 'EARLYBIRD') {
    const raw = String(value || '').trim();
    const token = (raw || fallback)
        .replace(/[^a-zA-Z0-9_ -]/g, '')
        .replace(/\s+/g, '_')
        .slice(0, 80);
    return token || fallback;
}

function normalizePortalTxnRef(value, fallback = 'EBREF') {
    const raw = String(value || '').trim().toUpperCase();
    const token = (raw || fallback)
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 18);
    return token || fallback;
}

function normalizePortalIntentNote(value, fallback = 'EBPAY') {
    const raw = String(value || '').trim();
    const token = (raw || fallback)
        .replace(/[^a-zA-Z0-9 -]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 20);
    return token || fallback;
}

function normalizePortalUpiPayeeName(value, fallback = 'EarlyBird') {
    const raw = String(value || '').trim();
    const token = (raw || fallback)
        .replace(/[^a-zA-Z0-9 ._-]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 28);
    return token || fallback;
}

function buildPortalShortTxnRef(customerId, month) {
    const monthToken = String(month || '').replace(/\D+/g, '').slice(-4) || '0000';
    const seed = `${String(customerId || '').toUpperCase()}|${monthToken}`;
    let hash = 7;
    for (let i = 0; i < seed.length; i += 1) {
        hash = (hash * 31 + seed.charCodeAt(i)) % 2176782336; // 36^6
    }
    const hashToken = Math.abs(hash).toString(36).toUpperCase().padStart(6, '0').slice(0, 6);
    return normalizePortalTxnRef(`EB${monthToken}${hashToken}`, 'EBREF');
}

function normalizePortalUpiVpa(value) {
    return String(value || '').trim().toLowerCase();
}

function isPortalPlaceholderUpiVpa(value) {
    const vpa = normalizePortalUpiVpa(value);
    return !vpa || vpa === 'earlybird@upi' || vpa === 'test@upi';
}

function shouldIncludePortalQrAmount() {
    return String(process.env.EARLYBIRD_QR_INCLUDE_AMOUNT || '0').trim() === '1';
}

function buildPortalUpiLink({ vpa, payeeName, note, amount, transactionRef }) {
    const normalizedVpa = normalizePortalUpiVpa(vpa) || 'earlybird@upi';
    const normalizedRef = normalizePortalTxnRef(transactionRef || note || 'EBREF');
    const normalizedNote = normalizePortalIntentNote(note, 'EBPAY');
    const normalizedPayeeName = normalizePortalUpiPayeeName(payeeName, 'EarlyBird');
    const params = [
        `pa=${encodeURIComponent(normalizedVpa)}`,
        `pn=${encodeURIComponent(normalizedPayeeName)}`,
        `tr=${encodeURIComponent(normalizedRef)}`,
        `tn=${encodeURIComponent(normalizedNote)}`,
        'cu=INR'
    ];
    if (shouldIncludePortalQrAmount()) {
        const parsedAmount = Number(amount || 0);
        if (Number.isFinite(parsedAmount) && parsedAmount > 0) params.push(`am=${parsedAmount}`);
    }
    return `upi://pay?${params.join('&')}`;
}

function buildPortalQrImageUrl(upiLink, size = 360) {
    const normalizedSize = Math.max(120, Math.min(1000, Number(size) || 360));
    const text = encodeURIComponent(String(upiLink || ''));
    const provider = String(process.env.EARLYBIRD_QR_PROVIDER || 'quickchart').trim().toLowerCase();
    if (provider === 'qrserver') {
        return `https://api.qrserver.com/v1/create-qr-code/?size=${normalizedSize}x${normalizedSize}&data=${text}`;
    }
    if (provider === 'google') {
        return `https://chart.googleapis.com/chart?cht=qr&chs=${normalizedSize}x${normalizedSize}&chl=${text}&choe=UTF-8`;
    }
    return `https://quickchart.io/qr?text=${text}&size=${normalizedSize}`;
}

async function readPortalQrConfig() {
    const qrRow = await db.getAsync('SELECT value FROM config WHERE key = ?', ['qr']);
    let qrCfg = {};
    try {
        qrCfg = qrRow?.value ? JSON.parse(qrRow.value) : {};
    } catch (_e) {
        qrCfg = {};
    }
    const upiVpaRow = await db.getAsync('SELECT value FROM config WHERE key = ?', ['UPI_VPA']);
    const upiPayeeRow = await db.getAsync('SELECT value FROM config WHERE key = ?', ['UPI_PAYEE_NAME']);
    return {
        upiVpa: normalizePortalUpiVpa(qrCfg.upiVpa || qrCfg.vpa || upiVpaRow?.value || 'earlybird@upi'),
        upiPayeeName: String(qrCfg.upiPayeeName || qrCfg.merchantName || upiPayeeRow?.value || 'EarlyBird Dairy').trim()
    };
}

function resolvePortalOrigin(req) {
    const forwardedProtoRaw = String(req.headers['x-forwarded-proto'] || '').trim();
    const proto = forwardedProtoRaw ? forwardedProtoRaw.split(',')[0].trim() : (req.protocol || 'https');
    const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').trim();
    return host ? `${proto}://${host}` : '';
}

function normalizePortalShareMobile(value) {
    const digits = String(value || '').replace(/\D+/g, '');
    if (!digits) return '';
    return digits.length <= 10 ? digits : digits.slice(-10);
}

function normalizePortalShareAreaId(value) {
    return String(value || '').trim().toUpperCase();
}

function buildPortalShareAreaCandidates(...values) {
    const out = [];
    values.forEach((value) => {
        const normalized = normalizePortalShareAreaId(value);
        if (!normalized) return;
        if (out.includes(normalized)) return;
        out.push(normalized);
    });
    return out;
}

function toPortalShareNameSlug(value) {
    const base = String(value || '').trim().toLowerCase();
    const slug = base
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40);
    return slug || 'customer';
}

app.get('/api/portal/share-link/:id', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY']), async (req, res) => {
    try {
        const customerId = String(req.params.id || '').trim();
        if (!customerId) return res.status(400).json({ error: 'customerId is required' });
        const scopedCustomer = await resolveScopedCustomer(req, customerId);
        if (!scopedCustomer) return res.status(404).json({ error: 'Customer not found or access denied' });

        const month = normalizePortalMonth(req.query?.month);
        const customer = await db.getAsync(`
            SELECT
                c.customer_id as customerId,
                c.name,
                c.mobile,
                c.area_id as areaKey,
                a.id as areaPk,
                a.area_id as areaId,
                a.name as areaName
            FROM customers c
            LEFT JOIN areas a ON c.area_id = a.id
            WHERE c.id = ?
            LIMIT 1
        `, [scopedCustomer.id]);
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        const shareName = toPortalShareNameSlug(customer.name || customerId);
        const shareMobile = normalizePortalShareMobile(customer.mobile);
        const shareAreaCandidates = buildPortalShareAreaCandidates(
            customer.areaId,
            customer.areaKey,
            customer.areaPk,
            customer.areaName
        );
        const shareAreaId = shareAreaCandidates[0] || '';
        const ttlMs = Math.max(10 * 60 * 1000, Number(process.env.PORTAL_SHARE_LINK_TTL_MS || (30 * 24 * 60 * 60 * 1000)));
        const portalToken = createPortalSessionToken(customerId, { ttlMs });
        const origin = resolvePortalOrigin(req);
        let url = '';
        let mode = 'compact';
        if (shareMobile && shareAreaId) {
            const query = new URLSearchParams();
            query.set('custid', customerId);
            query.set('name', shareName);
            query.set('mobile', shareMobile);
            query.set('areaid', shareAreaId);
            query.set('month', month);
            url = `${origin}/customer-summary.html?${query.toString()}`;
        } else {
            mode = 'legacy';
            url = `${origin}/customer-summary.html?` + new URLSearchParams({
                customerId,
                month,
                portalToken
            }).toString();
        }

        res.json({
            success: true,
            customerId,
            month,
            mode,
            share: {
                name: shareName,
                mobile: shareMobile,
                areaId: shareAreaId,
                areaCandidates: shareAreaCandidates
            },
            portalToken: mode === 'legacy' ? portalToken : undefined,
            url,
            expiresAt: new Date(Date.now() + ttlMs).toISOString()
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/portal/share-auth', async (req, res) => {
    try {
        const customerId = String(
            req.body?.customerId
            || req.body?.custid
            || req.query?.customerId
            || req.query?.custid
            || ''
        ).trim();
        if (!customerId) return res.status(400).json({ error: 'customerId is required' });

        const month = normalizePortalMonth(req.body?.month || req.query?.month);
        const inputMobile = normalizePortalShareMobile(req.body?.mobile || req.query?.mobile || '');
        const inputAreaId = normalizePortalShareAreaId(req.body?.areaId || req.body?.areaid || req.query?.areaId || req.query?.areaid || '');
        if (!inputMobile || !inputAreaId) {
            return res.status(400).json({ error: 'mobile and areaId are required' });
        }

        const customer = await db.getAsync(`
            SELECT
                c.customer_id as customerId,
                c.name,
                c.mobile,
                c.area_id as areaKey,
                a.id as areaPk,
                a.area_id as areaId,
                a.name as areaName
            FROM customers c
            LEFT JOIN areas a ON c.area_id = a.id
            WHERE c.customer_id = ?
            LIMIT 1
        `, [customerId]);
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        const expectedMobile = normalizePortalShareMobile(customer.mobile);
        const expectedAreaIds = buildPortalShareAreaCandidates(
            customer.areaId,
            customer.areaKey,
            customer.areaPk,
            customer.areaName
        );
        if (!expectedMobile || inputMobile !== expectedMobile) {
            return res.status(401).json({ error: 'Invalid customer mobile for shared link' });
        }
        if (!expectedAreaIds.length || !expectedAreaIds.includes(inputAreaId)) {
            return res.status(401).json({ error: 'Invalid area for shared link' });
        }

        const ttlMs = Math.max(10 * 60 * 1000, Number(process.env.PORTAL_SHARE_LINK_TTL_MS || (30 * 24 * 60 * 60 * 1000)));
        const portalToken = createPortalSessionToken(customerId, { ttlMs });
        return res.json({
            success: true,
            customerId,
            month,
            token: portalToken,
            portalToken,
            expiresAt: new Date(Date.now() + ttlMs).toISOString()
        });
    } catch (e) {
        return res.status(500).json({ error: e.message });
    }
});

app.get('/api/portal/month-summary/:id', requirePortalSession, async (req, res) => {
    try {
        const customerId = String(req.params.id || '').trim();
        if (!customerId) return res.status(400).json({ error: 'customerId is required' });
        const month = normalizePortalMonth(req.query?.month);

        const adminScopedDb = new ScopedDb(
            { role: 'ADMIN', email: 'portal-share@earlybird.local' },
            { tenantId: req.tenantId || defaultTenantId }
        );
        const calendar = await adminScopedDb.getCustomerCalendar(customerId, month);
        const customer = await db.getAsync(`
            SELECT id, customer_id as customerId, name, mobile, address
            FROM customers
            WHERE customer_id = ?
            LIMIT 1
        `, [customerId]);
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        const bill = await db.getAsync(`
            SELECT
                COALESCE(SUM(amount), 0) as amount,
                COALESCE(SUM(paid_amount), 0) as paidAmount,
                COALESCE(SUM(balance), 0) as balance
            FROM bills
            WHERE customer_id = ?
              AND month = ?
        `, [customer.id, calendar.month]);
        const round2 = (value) => Math.round(Number(value || 0) * 100) / 100;
        const monthSummary = calendar.summary || {};
        const billingSummary = monthSummary.billing || {};
        const tentativeAmount = round2(Number(billingSummary.tentativeAmount ?? monthSummary.totalCost ?? 0));
        const billedAmount = round2(Number(billingSummary.billedAmount ?? bill?.amount ?? 0));
        const paidAmount = round2(Number(billingSummary.paidAmount ?? bill?.paidAmount ?? 0));
        const billedDueAmount = round2(Math.max(billedAmount - paidAmount, 0));
        const unbilledAmount = round2(Number(billingSummary.unbilledAmount ?? Math.max(tentativeAmount - billedAmount, 0)));
        const pendingAmount = round2(
            Number(billingSummary.pendingAmount ?? (billedDueAmount + Math.max(unbilledAmount, 0)))
        );
        const billStatus = pendingAmount <= 0 ? 'PAID' : (billedAmount > 0 ? 'UNPAID' : 'UNBILLED');

        const qrCfg = await readPortalQrConfig();
        const qrNote = normalizePortalIntentNote(`${customerId} ${String(customer.name || '').trim()}`, customerId || 'EBPAY');
        const qrTxnRef = buildPortalShortTxnRef(customerId, calendar.month || month);
        const payableAmount = pendingAmount;
        const upiLink = buildPortalUpiLink({
            vpa: qrCfg.upiVpa,
            payeeName: qrCfg.upiPayeeName,
            note: qrNote,
            amount: payableAmount,
            transactionRef: qrTxnRef
        });

        res.json({
            success: true,
            customer: {
                customerId: String(customer.customerId || customerId),
                name: customer.name || '',
                mobile: customer.mobile || '',
                address: customer.address || ''
            },
            month: calendar.month,
            summary: calendar.summary || {},
            days: Array.isArray(calendar.days) ? calendar.days : [],
            bill: {
                amount: billedAmount,
                billedAmount,
                tentativeAmount,
                unbilledAmount,
                paidAmount,
                billedDueAmount,
                pendingAmount,
                balance: pendingAmount,
                status: String(billStatus).toUpperCase()
            },
            qr: {
                upiLink,
                qrImageUrl: buildPortalQrImageUrl(upiLink, 360),
                note: qrNote,
                vpa: qrCfg.upiVpa || '',
                payeeName: qrCfg.upiPayeeName || '',
                transactionRef: qrTxnRef,
                mode: 'INTENT_PRIMARY',
                placeholderVpa: isPortalPlaceholderUpiVpa(qrCfg.upiVpa)
            }
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// CUSTOMER PORTAL: apiLogin
app.post('/api/portal/login', async (req, res) => {
    try {
        const loginSecret = String(req.body?.mobile || req.body?.token || '').trim();
        const customerId = String(req.body?.customerId || '').trim();
        if (!customerId || !loginSecret) {
            return res.status(400).json({ error: 'customerId and token/mobile are required' });
        }
        const cust = await db.getAsync(`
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
        `, [customerId]);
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
app.get('/api/portal/history/:id', requirePortalSession, async (req, res) => {
    try {
        const rows = await db.allAsync(`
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
        `, [String(req.params.id)]);
        res.json(rows.map(r => ({ ...r, qty: Number(r.qty || 0) })));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// CUSTOMER PORTAL: apiPlaceOrder
app.post('/api/portal/order', requirePortalSession, async (req, res) => {
    try {
        const customerId = String(req.body?.customerId || '').trim();
        if (!customerId) return res.status(400).json({ error: 'customerId is required' });
        const customer = await db.getAsync('SELECT id FROM customers WHERE customer_id = ?', [customerId]);
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        const orderId = `ORD${Date.now()}`;
        const status = String(req.body?.status || 'NEW').toUpperCase();
        const payload = {
            ...(req.body || {}),
            customerId,
            submittedAt: new Date().toISOString(),
            source: 'PORTAL'
        };
        await db.runAsync(`
            INSERT INTO portal_orders (order_id, customer_id, status, payload_json, created_at)
            VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
        `, [orderId, customer.id, status, JSON.stringify(payload)]);

        Promise.resolve(outboxService.enqueue({
            tenantId: String(req.tenantId || defaultTenantId),
            eventType: 'ORDER.PLACED',
            aggregateType: 'ORDER',
            aggregateId: orderId,
            payload: {
                orderId,
                customerId,
                customerPk: customer.id,
                source: 'PORTAL',
                items: Array.isArray(req.body?.items) ? req.body.items : [],
                actor: req.user?.email || null,
                correlationId: req.correlationId || null
            }
        })).catch((e) => {
            console.error('[OUTBOX] Failed to enqueue ORDER.PLACED (portal):', e.message);
        });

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

app.get('/api/orders', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY']), async (req, res) => {
    try {
        const status = String(req.query?.status || '').trim().toUpperCase();
        const limit = Math.max(1, Math.min(500, Number(req.query?.limit || 100)));
        const conditions = [];
        const values = [];
        if (status) {
            conditions.push('UPPER(COALESCE(po.status, \'PENDING\')) = ?');
            values.push(status);
        }
        appendScopedAreaCondition(req, conditions, 'c.area_id');
        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const rows = await db.allAsync(`
            SELECT
                po.order_id as orderId,
                po.status,
                po.payload_json as payloadJson,
                po.created_at as createdAt,
                c.customer_id as customerId,
                c.name as customerName
            FROM portal_orders po
            JOIN customers c ON po.customer_id = c.id
            ${where}
            ORDER BY datetime(po.created_at) DESC, po.id DESC
            LIMIT ?
        `, [...values, limit]);
        res.json(rows.map((row) => {
            let payload;
            try {
                payload = row.payloadJson ? JSON.parse(row.payloadJson) : {};
            } catch (_e) {
                payload = {};
            }
            return {
                orderId: row.orderId,
                status: row.status || 'PENDING',
                customerId: row.customerId || payload.customerId || null,
                customerName: row.customerName || '',
                source: payload.source || 'PORTAL',
                payload,
                createdAt: row.createdAt
            };
        }));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// CUSTOMER PORTAL: apiCreateRequest
app.post('/api/portal/request', requirePortalSession, async (req, res) => {
    try {
        const customerId = String(req.body?.customerId || '').trim();
        if (!customerId) return res.status(400).json({ error: 'customerId is required' });
        const customer = await db.getAsync('SELECT id FROM customers WHERE customer_id = ?', [customerId]);
        if (!customer) return res.status(404).json({ error: 'Customer not found' });

        const requestId = `REQ${Date.now()}`;
        const requestSource = String(req.body?.requestSource || req.body?.source || 'PORTAL').trim().toUpperCase() || 'PORTAL';
        await db.runAsync(`
            INSERT INTO requests (
                request_id, customer_id, type, details, status, created_by, created_at, updated_at, meta_json
            ) VALUES (?, ?, ?, ?, 'PENDING', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?)
        `, [requestId,
            customer.id,
            String(req.body?.type || 'GENERAL').toUpperCase(),
            String(req.body?.details || req.body?.notes || req.body?.message || ''),
            requestSource,
            JSON.stringify({ source: requestSource, payload: req.body || {} })]);

        res.json({
            requestId,
            customerId,
            type: String(req.body?.type || 'GENERAL').toUpperCase(),
            status: 'PENDING',
            source: requestSource,
            createdAt: new Date().toISOString()
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// SUBSCRIPTION: updateSubscriptionSchedule
app.put('/api/subscriptions/:id/schedule', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const sub = await resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Not found' });
        const result = await subscriptionService.updateSubscriptionSchedule({ subPk: sub.id, body: req.body });
        res.json(result);
    } catch (e) {
        sendError(res, e);
    }
});
// [DEDUP] subscriptions/:id/override — primary definition at line 771
// [DEDUP] subscriptions/:id/skip-day kept below (only definition)
app.post('/api/subscriptions/:id/skip-day', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const sub = await resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Not found' });
        const result = await subscriptionService.skipDay({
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
app.post('/api/subscriptions/:id/bulk-update', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const sub = await resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Not found' });
        const result = await subscriptionService.bulkUpdate({
            subPk: sub.id,
            updates: req.body?.updates || []
        });
        res.json(result);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// SUBSCRIPTION: getCustomerCalendar
app.get('/api/subscriptions/calendar/:customerId', async (req, res) => {
    const { month } = req.query;
    try {
        const role = String(req.user?.role || '').toUpperCase();
        if (!['ADMIN', 'DELIVERY', 'MARKETING', 'CUSTOMER'].includes(role)) {
            return res.status(403).json({ error: 'Unauthorized: calendar access denied' });
        }

        const cust = await resolveAccessibleCustomerForPreferences(req, req.params.customerId);
        if (!cust) {
            return res.status(404).json({ error: 'Customer not found or access denied' });
        }
        const calendar = await req.db.getCustomerCalendar(req.params.customerId, month);
        const disputesByDate = {};
        const monthKey = calendar.month;
        const requestRows = await db.allAsync(`
            SELECT
                type,
                status,
                COALESCE(details, '') as note,
                substr(CAST(COALESCE(effective_date, created_at) AS TEXT), 1, 10) as eventDate
            FROM change_requests
            WHERE customer_id = ?
              AND substr(CAST(COALESCE(effective_date, created_at) AS TEXT), 1, 7) = ?
            UNION ALL
            SELECT
                type,
                status,
                COALESCE(details, '') as note,
                substr(CAST(created_at AS TEXT), 1, 10) as eventDate
            FROM requests
            WHERE customer_id = ?
              AND substr(CAST(created_at AS TEXT), 1, 7) = ?
        `, [cust.id, monthKey, cust.id, monthKey]);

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
app.put('/api/subscriptions/:id/delivery-assignee', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const sub = await resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Not found' });

        const requestedRef = String(req.body?.deliveryUserId || req.body?.deliveryUser || req.body?.userId || '').trim();
        const actorEmail = String(req.user?.email || '').trim().toLowerCase() || null;

        if (!requestedRef) {
            await db.runAsync('DELETE FROM subscription_delivery_assignments WHERE subscription_id = ?', [sub.id]);
            return res.json({ success: true, subId: sub.sub_id, assignmentScope: 'CUSTOMER_DEFAULT', assignedDeliveryUser: null });
        }

        const user = await db.getAsync(`
            SELECT id, uid, email, name
            FROM users
            WHERE (lower(email) = lower(?) OR uid = ?)
              AND upper(role) = 'DELIVERY'
              AND COALESCE(active, TRUE) = TRUE
            LIMIT 1
        `, [requestedRef, requestedRef]);
        if (!user) return res.status(404).json({ error: 'Active delivery user not found' });

        await db.runAsync(`
            INSERT INTO subscription_delivery_assignments (
                subscription_id, delivery_user_id, assigned_by, assigned_at, updated_at
            ) VALUES (?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            ON CONFLICT(subscription_id) DO UPDATE SET
                delivery_user_id = excluded.delivery_user_id,
                assigned_by = excluded.assigned_by,
                updated_at = CURRENT_TIMESTAMP
        `, [sub.id, user.id, actorEmail]);

        res.json({
            success: true,
            subId: sub.sub_id,
            assignmentScope: 'SUBSCRIPTION_DEFAULT',
            assignedDeliveryUser: user.email,
            assignedDeliveryName: user.name || user.email,
            assignedDeliveryUid: user.uid || null
        });
    } catch (e) {
        sendError(res, e);
    }
});

app.get('/api/auth/providers', (_req, res) => {
    const supabaseConfig = getSupabaseRuntimeConfig();
    const preferredProvider = String(
        process.env.EARLYBIRD_AUTH_PROVIDER
        || (supabaseConfig.configured ? 'SUPABASE' : 'FIREBASE')
    ).toUpperCase();
    res.json({
        preferredProvider,
        firebase: {
            configured: Boolean(firebaseAuthReady)
        },
        supabase: {
            configured: Boolean(supabaseConfig.configured),
            url: supabaseConfig.url || null,
            issuer: supabaseConfig.issuer || null,
            audience: supabaseConfig.audience || null,
            publishableKey: supabaseConfig.publishableKey || null,
            requiredConfig: [
                'SUPABASE_URL',
                'SUPABASE_PUBLISHABLE_KEY'
            ]
        }
    });
});

app.get('/api/auth/supabase/health', async (_req, res) => {
    const supabaseConfig = getSupabaseRuntimeConfig();
    if (!supabaseConfig.configured) {
        return res.json({
            configured: false,
            reachable: false,
            reason: 'SUPABASE_URL is not configured'
        });
    }

    try {
        const response = await fetch(supabaseConfig.jwksUrl, {
            method: 'GET',
            headers: supabaseConfig.publishableKey
                ? { apikey: supabaseConfig.publishableKey }
                : {}
        });
        let keyCount = null;
        try {
            const payload = await response.json();
            if (Array.isArray(payload?.keys)) {
                keyCount = payload.keys.length;
            }
        } catch (_e) {
            keyCount = null;
        }
        return res.json({
            configured: true,
            reachable: response.ok,
            status: response.status,
            url: supabaseConfig.url,
            issuer: supabaseConfig.issuer,
            jwksUrl: supabaseConfig.jwksUrl,
            keyCount
        });
    } catch (e) {
        return res.json({
            configured: true,
            reachable: false,
            url: supabaseConfig.url,
            issuer: supabaseConfig.issuer,
            jwksUrl: supabaseConfig.jwksUrl,
            error: e?.message || String(e)
        });
    }
});

app.put('/api/subscriptions/:id/delivery-assignee/day', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const sub = await resolveScopedSubscription(req, req.params.id);
        if (!sub) return res.status(404).json({ error: 'Not found' });

        const date = String(req.body?.date || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
        }
        const requestedRef = String(req.body?.deliveryUserId || req.body?.deliveryUser || req.body?.userId || '').trim();
        const actorEmail = String(req.user?.email || '').trim().toLowerCase() || null;

        if (!requestedRef) {
            await db.runAsync('DELETE FROM delivery_assignment_overrides WHERE subscription_id = ? AND date = ?', [sub.id, date]);
            return res.json({ success: true, subId: sub.sub_id, date, assignmentScope: 'FALLBACK', assignedDeliveryUser: null });
        }

        const user = await db.getAsync(`
            SELECT id, uid, email, name
            FROM users
            WHERE (lower(email) = lower(?) OR uid = ?)
              AND upper(role) = 'DELIVERY'
              AND COALESCE(active, TRUE) = TRUE
            LIMIT 1
        `, [requestedRef, requestedRef]);
        if (!user) return res.status(404).json({ error: 'Active delivery user not found' });

        await db.runAsync(`
            INSERT INTO delivery_assignment_overrides (
                subscription_id, date, delivery_user_id, assigned_by, assigned_at, updated_at
            ) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            ON CONFLICT(subscription_id, date) DO UPDATE SET
                delivery_user_id = excluded.delivery_user_id,
                assigned_by = excluded.assigned_by,
                updated_at = CURRENT_TIMESTAMP
        `, [sub.id, date, user.id, actorEmail]);

        res.json({
            success: true,
            subId: sub.sub_id,
            date,
            assignmentScope: 'DAY_OVERRIDE',
            assignedDeliveryUser: user.email,
            assignedDeliveryName: user.name || user.email,
            assignedDeliveryUid: user.uid || null
        });
    } catch (e) {
        sendError(res, e);
    }
});

app.post('/api/subscriptions/:id/cost-impact', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const scopedSub = await resolveScopedSubscription(req, req.params.id);
        if (!scopedSub) return res.status(404).json({ error: 'Not found' });
        const result = await subscriptionService.computeCostImpact({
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
app.put('/api/billing/payments/:id/approve', requireAdmin, async (req, res) => {
    try {
        const raw = String(req.params.id || '');
        const numericId = Number(raw.replace(/\D/g, ''));
        if (!Number.isInteger(numericId) || numericId <= 0) return res.status(400).json({ error: 'Invalid payment id' });

        const payment = await db.getAsync(`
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
        `, [numericId]);
        if (!payment) return res.status(404).json({ error: 'Not found' });
        const paymentMonth = String(payment.date || '').slice(0, 7);
        if (await monthLockService.isMonthLocked(paymentMonth)) {
            return res.status(409).json({ error: `Payment approval blocked for locked month: ${paymentMonth}` });
        }

        await db.runAsync(`
            UPDATE payments
            SET approved = TRUE,
                approved_by = ?,
                approved_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [req.user?.email || 'admin@earlybird.com', numericId]);

        await ledgerService.ensurePaymentJournalByPaymentId(numericId, {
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
app.put('/api/billing/close', requireAdmin, async (req, res) => {
    try {
        const { month } = req.body;
        if (!month || !/^\d{4}-\d{2}$/.test(String(month))) {
            return res.status(400).json({ error: 'month is required in YYYY-MM format' });
        }
        const info = await db.runAsync(`
            UPDATE bills
            SET status = 'CLOSED'
            WHERE month = ?
        `, [String(month)]);
        await monthLockService.setMonthLock(String(month), true, {
            actor: req.user?.email || 'admin@earlybird.com',
            reason: 'Billing month closed'
        });
        res.json({ success: true, closed: Number(info.changes || 0), month: String(month), locked: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// BILLING: reopenMonthlyBill (explicit unlock flow)
app.put('/api/billing/reopen', requireAdmin, async (req, res) => {
    try {
        const { month } = req.body;
        if (!month || !/^\d{4}-\d{2}$/.test(String(month))) {
            return res.status(400).json({ error: 'month is required in YYYY-MM format' });
        }
        const info = await db.runAsync(`
            UPDATE bills
            SET status = CASE WHEN COALESCE(balance, 0) <= 0 THEN 'PAID' ELSE 'UNPAID' END
            WHERE month = ?
        `, [String(month)]);
        await monthLockService.setMonthLock(String(month), false, {
            actor: req.user?.email || 'admin@earlybird.com',
            reason: 'Billing month reopened'
        });
        res.json({ success: true, reopened: Number(info.changes || 0), month: String(month), locked: false });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// BILLING: month lock status
app.get('/api/billing/locks', requireAdmin, async (req, res) => {
    try {
        res.json(await monthLockService.listLocks());
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
function normalizeBillingMonthInput(value) {
    const month = String(value || '').trim();
    if (/^\d{4}-\d{2}$/.test(month)) return month;
    return '';
}

function monthWindowBounds(month) {
    const [year, monthIndex] = String(month).split('-').map(Number);
    const start = `${month}-01`;
    const end = new Date(Date.UTC(year, monthIndex, 1)).toISOString().slice(0, 10);
    return { start, end };
}

function safeParseJsonObject(raw, fallback = {}) {
    if (!raw) return fallback;
    try {
        const parsed = JSON.parse(String(raw));
        return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch (_e) {
        return fallback;
    }
}

async function generateBillingSnapshotForMonth(month, { enforceWritable = true } = {}) {
    if (enforceWritable) {
        await monthLockService.assertMonthWritable(month, 'Billing snapshot blocked for locked month');
    }

    const rows = await db.allAsync(`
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
          AND substr(CAST(d.date AS TEXT), 1, 7) = ?
        GROUP BY c.id, c.customer_id, p.product_id, p.name, rate
        ORDER BY c.customer_id ASC
    `, [month]);

    const byCustomer = new Map();
    rows.forEach((r) => {
        const key = r.customerId;
        if (!byCustomer.has(key)) {
            byCustomer.set(key, {
                customerPk: r.customerPk,
                customerId: r.customerId,
                month,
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

    const entries = Array.from(byCustomer.values());
    await db.transactionAsync(async (tx) => {
        await db.runAsync('DELETE FROM billing_snapshots WHERE month = ?', [month], tx);
        for (const e of entries) {
            await db.runAsync(`
                INSERT INTO billing_snapshots (month, customer_id, snapshot_json, created_at)
                VALUES (?, ?, ?, CURRENT_TIMESTAMP)
            `, [month, e.customerPk, JSON.stringify({
                month: e.month,
                customerId: e.customerId,
                items: e.items,
                total: e.total
            })], tx);
        }
    });

    return { month, customerCount: entries.length };
}

async function getMonthWorkflowStatus(month) {
    const { start, end } = monthWindowBounds(month);
    const locks = await monthLockService.listLocks();
    const lockInfo = locks.find((item) => item.month === month) || {
        month,
        locked: false,
        updatedAt: null,
        updatedBy: null,
        reason: null
    };

    const requestsRow = await db.getAsync(`
        SELECT
            COUNT(*) as total,
            SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END) as pending,
            SUM(CASE WHEN status = 'APPROVED' THEN 1 ELSE 0 END) as approved,
            SUM(CASE WHEN status = 'REJECTED' THEN 1 ELSE 0 END) as rejected
        FROM (
            SELECT UPPER(COALESCE(r.status, 'PENDING')) as status
            FROM requests r
            WHERE (substr(CAST(r.created_at AS TEXT), 1, 10) >= ? AND substr(CAST(r.created_at AS TEXT), 1, 10) < ?)
               OR (
                   NULLIF(CAST(r.reviewed_at AS TEXT), '') IS NOT NULL
                   AND substr(CAST(r.reviewed_at AS TEXT), 1, 10) >= ?
                   AND substr(CAST(r.reviewed_at AS TEXT), 1, 10) < ?
               )
            UNION ALL
            SELECT UPPER(COALESCE(cr.status, 'PENDING')) as status
            FROM change_requests cr
            WHERE (substr(CAST(cr.created_at AS TEXT), 1, 10) >= ? AND substr(CAST(cr.created_at AS TEXT), 1, 10) < ?)
               OR (
                   NULLIF(CAST(cr.reviewed_at AS TEXT), '') IS NOT NULL
                   AND substr(CAST(cr.reviewed_at AS TEXT), 1, 10) >= ?
                   AND substr(CAST(cr.reviewed_at AS TEXT), 1, 10) < ?
               )
               OR (
                   NULLIF(CAST(cr.effective_date AS TEXT), '') IS NOT NULL
                   AND substr(CAST(cr.effective_date AS TEXT), 1, 10) >= ?
                   AND substr(CAST(cr.effective_date AS TEXT), 1, 10) < ?
               )
        ) q
    `, [start, end, start, end, start, end, start, end, start, end]);

    const paymentsRow = await db.getAsync(`
        SELECT
            COUNT(*) as total,
            SUM(CASE WHEN LOWER(COALESCE(CAST(approved AS TEXT), '0')) IN ('1', 't', 'true') THEN 1 ELSE 0 END) as approved,
            COALESCE(SUM(amount), 0) as amount
        FROM payments
        WHERE substr(CAST(date AS TEXT), 1, 10) >= ?
          AND substr(CAST(date AS TEXT), 1, 10) < ?
    `, [start, end]);

    const reconRow = await db.getAsync(`
        SELECT
            COUNT(*) as total,
            COALESCE(SUM(amount), 0) as amount
        FROM reconciliation_matches
        WHERE UPPER(COALESCE(status, '')) = 'APPLIED'
          AND COALESCE(
                NULLIF(substr(CAST(txn_date AS TEXT), 1, 10), ''),
                substr(CAST(created_at AS TEXT), 1, 10)
              ) >= ?
          AND COALESCE(
                NULLIF(substr(CAST(txn_date AS TEXT), 1, 10), ''),
                substr(CAST(created_at AS TEXT), 1, 10)
              ) < ?
    `, [start, end]);

    const billRow = await db.getAsync(`
        SELECT
            COUNT(*) as total,
            SUM(CASE WHEN UPPER(COALESCE(status, '')) = 'CLOSED' THEN 1 ELSE 0 END) as closed,
            SUM(CASE WHEN COALESCE(balance, 0) <= 0 THEN 1 ELSE 0 END) as paid
        FROM bills
        WHERE month = ?
    `, [month]);

    return {
        month,
        window: { start, end },
        locked: !!lockInfo.locked,
        lock: {
            updatedAt: lockInfo.updatedAt || null,
            updatedBy: lockInfo.updatedBy || null,
            reason: lockInfo.reason || null
        },
        requests: {
            total: Number(requestsRow?.total || 0),
            pending: Number(requestsRow?.pending || 0),
            approved: Number(requestsRow?.approved || 0),
            rejected: Number(requestsRow?.rejected || 0)
        },
        payments: {
            total: Number(paymentsRow?.total || 0),
            approved: Number(paymentsRow?.approved || 0),
            amount: Number(paymentsRow?.amount || 0)
        },
        reconciliation: {
            applied: Number(reconRow?.total || 0),
            amount: Number(reconRow?.amount || 0)
        },
        bills: {
            total: Number(billRow?.total || 0),
            closed: Number(billRow?.closed || 0),
            paid: Number(billRow?.paid || 0)
        }
    };
}

async function buildMonthlyAccountabilityReport(month, { auditLimit = 500 } = {}) {
    const safeAuditLimit = Math.max(50, Math.min(2000, Number(auditLimit || 500)));
    const { start, end } = monthWindowBounds(month);
    const workflow = await getMonthWorkflowStatus(month);

    const requests = await db.allAsync(`
        SELECT
            'REQUEST' as sourceTable,
            r.request_id as requestId,
            UPPER(COALESCE(r.type, '')) as type,
            UPPER(COALESCE(r.status, 'PENDING')) as status,
            r.created_at as createdAt,
            r.created_by as createdBy,
            r.reviewed_by as reviewedBy,
            r.reviewed_at as reviewedAt,
            r.note as note,
            r.details as details,
            r.meta_json as metaJson,
            NULL as effectiveDate,
            c.customer_id as customerId,
            c.name as customerName
        FROM requests r
        LEFT JOIN customers c ON r.customer_id = c.id
        WHERE (substr(CAST(r.created_at AS TEXT), 1, 10) >= ? AND substr(CAST(r.created_at AS TEXT), 1, 10) < ?)
           OR (
               NULLIF(CAST(r.reviewed_at AS TEXT), '') IS NOT NULL
               AND substr(CAST(r.reviewed_at AS TEXT), 1, 10) >= ?
               AND substr(CAST(r.reviewed_at AS TEXT), 1, 10) < ?
           )
        UNION ALL
        SELECT
            'CHANGE_REQUEST' as sourceTable,
            cr.request_id as requestId,
            UPPER(COALESCE(cr.type, '')) as type,
            UPPER(COALESCE(cr.status, 'PENDING')) as status,
            cr.created_at as createdAt,
            cr.created_by as createdBy,
            cr.reviewed_by as reviewedBy,
            cr.reviewed_at as reviewedAt,
            cr.note as note,
            cr.details as details,
            cr.meta_json as metaJson,
            cr.effective_date as effectiveDate,
            c.customer_id as customerId,
            c.name as customerName
        FROM change_requests cr
        LEFT JOIN customers c ON cr.customer_id = c.id
        WHERE (substr(CAST(cr.created_at AS TEXT), 1, 10) >= ? AND substr(CAST(cr.created_at AS TEXT), 1, 10) < ?)
           OR (
               NULLIF(CAST(cr.reviewed_at AS TEXT), '') IS NOT NULL
               AND substr(CAST(cr.reviewed_at AS TEXT), 1, 10) >= ?
               AND substr(CAST(cr.reviewed_at AS TEXT), 1, 10) < ?
           )
           OR (
               NULLIF(CAST(cr.effective_date AS TEXT), '') IS NOT NULL
               AND substr(CAST(cr.effective_date AS TEXT), 1, 10) >= ?
               AND substr(CAST(cr.effective_date AS TEXT), 1, 10) < ?
           )
        ORDER BY createdAt DESC, requestId DESC
    `, [start, end, start, end, start, end, start, end, start, end]);

    const requestRows = (requests || []).map((row) => {
        const details = safeParseJsonObject(row.details, {});
        const meta = safeParseJsonObject(row.metaJson, {});
        return {
            sourceTable: row.sourceTable,
            requestId: row.requestId || null,
            type: row.type || '',
            status: row.status || '',
            customerId: row.customerId || null,
            customerName: row.customerName || null,
            createdBy: row.createdBy || null,
            reviewedBy: row.reviewedBy || null,
            createdAt: row.createdAt || null,
            reviewedAt: row.reviewedAt || null,
            effectiveDate: row.effectiveDate || null,
            note: row.note || '',
            details,
            meta
        };
    });

    const payments = await db.allAsync(`
        SELECT
            p.id as paymentPk,
            c.customer_id as customerId,
            c.name as customerName,
            p.amount as amount,
            p.date as date,
            p.method as method,
            p.notes as notes,
            p.source as source,
            p.reference as reference,
            p.approved as approved,
            p.approved_by as approvedBy,
            p.approved_at as approvedAt
        FROM payments p
        LEFT JOIN customers c ON p.customer_id = c.id
        WHERE substr(CAST(p.date AS TEXT), 1, 10) >= ?
          AND substr(CAST(p.date AS TEXT), 1, 10) < ?
        ORDER BY p.date DESC, p.id DESC
    `, [start, end]);

    const reconciliationRuns = await db.allAsync(`
        SELECT
            import_id as importId,
            month,
            status,
            summary_json as summaryJson,
            created_by as createdBy,
            created_at as createdAt
        FROM reconciliation_runs
        WHERE month = ?
           OR (
               substr(CAST(created_at AS TEXT), 1, 10) >= ?
               AND substr(CAST(created_at AS TEXT), 1, 10) < ?
           )
        ORDER BY created_at DESC, import_id DESC
    `, [month, start, end]);

    const auditByEntity = await db.allAsync(`
        SELECT
            entity,
            COUNT(*) as count
        FROM audit_log
        WHERE substr(CAST(created_at AS TEXT), 1, 10) >= ?
          AND substr(CAST(created_at AS TEXT), 1, 10) < ?
          AND entity IN ('billing', 'payment', 'request', 'subscription', 'customer')
        GROUP BY entity
        ORDER BY count DESC, entity ASC
    `, [start, end]);

    const auditEvents = await db.allAsync(`
        SELECT
            audit_id as auditId,
            user_email as userEmail,
            user_role as userRole,
            method,
            path,
            correlation_id as correlationId,
            entity,
            entity_id as entityId,
            payload_json as payloadJson,
            created_at as createdAt
        FROM audit_log
        WHERE substr(CAST(created_at AS TEXT), 1, 10) >= ?
          AND substr(CAST(created_at AS TEXT), 1, 10) < ?
          AND entity IN ('billing', 'payment', 'request', 'subscription', 'customer')
        ORDER BY created_at DESC, audit_id DESC
        LIMIT ?
    `, [start, end, safeAuditLimit]);

    const reportSummary = {
        month,
        generatedAt: new Date().toISOString(),
        workflow,
        requestsTotal: requestRows.length,
        paymentsTotal: Number(payments?.length || 0),
        reconciliationRunsTotal: Number(reconciliationRuns?.length || 0),
        auditEventsTotal: Number(auditEvents?.length || 0)
    };

    return {
        month,
        window: { start, end },
        summary: reportSummary,
        lock: workflow.lock,
        requests: requestRows,
        payments: (payments || []).map((p) => ({
            paymentPk: Number(p.paymentPk || 0),
            customerId: p.customerId || null,
            customerName: p.customerName || null,
            amount: Number(p.amount || 0),
            date: p.date || null,
            method: p.method || null,
            notes: p.notes || '',
            source: p.source || null,
            reference: p.reference || null,
            approved: Number(p.approved || 0) === 1,
            approvedBy: p.approvedBy || null,
            approvedAt: p.approvedAt || null
        })),
        reconciliationRuns: (reconciliationRuns || []).map((r) => ({
            importId: r.importId || null,
            month: r.month || null,
            status: r.status || null,
            summary: safeParseJsonObject(r.summaryJson, {}),
            createdBy: r.createdBy || null,
            createdAt: r.createdAt || null
        })),
        auditByEntity: (auditByEntity || []).map((r) => ({
            entity: r.entity || 'unknown',
            count: Number(r.count || 0)
        })),
        auditEvents: (auditEvents || []).map((r) => ({
            auditId: r.auditId || null,
            userEmail: r.userEmail || null,
            userRole: r.userRole || null,
            method: r.method || null,
            path: r.path || null,
            correlationId: r.correlationId || null,
            entity: r.entity || null,
            entityId: r.entityId || null,
            payload: safeParseJsonObject(r.payloadJson, {}),
            createdAt: r.createdAt || null
        }))
    };
}

function buildMonthlyAccountabilityCsv(report) {
    const truncate = (value, maxLen = 220) => {
        const text = String(value || '');
        return text.length > maxLen ? `${text.slice(0, maxLen)}...` : text;
    };

    const rows = [];
    rows.push({
        section: 'LOCK',
        month: report.month,
        recordId: report.month,
        status: report?.summary?.workflow?.locked ? 'LOCKED' : 'UNLOCKED',
        type: 'MONTH_LOCK',
        customerId: '',
        customerName: '',
        amount: '',
        date: '',
        actor: report?.lock?.updatedBy || '',
        reviewer: '',
        source: 'MONTH_WORKFLOW',
        note: report?.lock?.reason || '',
        entity: 'billing',
        path: '/api/billing/close|reopen',
        createdAt: report?.lock?.updatedAt || '',
        reviewedAt: '',
        meta: ''
    });

    (report.requests || []).forEach((item) => {
        rows.push({
            section: 'REQUEST',
            month: report.month,
            recordId: item.requestId || '',
            status: item.status || '',
            type: item.type || '',
            customerId: item.customerId || '',
            customerName: item.customerName || '',
            amount: '',
            date: item.effectiveDate || '',
            actor: item.createdBy || '',
            reviewer: item.reviewedBy || '',
            source: item.sourceTable || '',
            note: truncate(item.note || ''),
            entity: 'request',
            path: '',
            createdAt: item.createdAt || '',
            reviewedAt: item.reviewedAt || '',
            meta: truncate(JSON.stringify(item.meta || {}))
        });
    });

    (report.payments || []).forEach((item) => {
        rows.push({
            section: 'PAYMENT',
            month: report.month,
            recordId: item.paymentPk || '',
            status: item.approved ? 'APPROVED' : 'PENDING',
            type: item.method || '',
            customerId: item.customerId || '',
            customerName: item.customerName || '',
            amount: item.amount,
            date: item.date || '',
            actor: item.approvedBy || '',
            reviewer: '',
            source: item.source || '',
            note: truncate(item.notes || item.reference || ''),
            entity: 'payment',
            path: '',
            createdAt: item.date || '',
            reviewedAt: item.approvedAt || '',
            meta: ''
        });
    });

    (report.reconciliationRuns || []).forEach((item) => {
        rows.push({
            section: 'RECONCILIATION',
            month: report.month,
            recordId: item.importId || '',
            status: item.status || '',
            type: 'RUN',
            customerId: '',
            customerName: '',
            amount: Number(item.summary?.amount || 0),
            date: '',
            actor: item.createdBy || '',
            reviewer: '',
            source: 'RECONCILIATION',
            note: truncate(JSON.stringify(item.summary || {})),
            entity: 'billing',
            path: '/api/reconciliation/apply',
            createdAt: item.createdAt || '',
            reviewedAt: '',
            meta: ''
        });
    });

    (report.auditEvents || []).forEach((item) => {
        rows.push({
            section: 'AUDIT',
            month: report.month,
            recordId: item.auditId || '',
            status: '',
            type: item.method || '',
            customerId: '',
            customerName: '',
            amount: '',
            date: '',
            actor: item.userEmail || '',
            reviewer: item.userRole || '',
            source: 'AUDIT_LOG',
            note: truncate(JSON.stringify(item.payload || {})),
            entity: item.entity || '',
            path: item.path || '',
            createdAt: item.createdAt || '',
            reviewedAt: '',
            meta: item.correlationId || ''
        });
    });

    return rowsToCsv(rows, [
        'section',
        'month',
        'recordId',
        'status',
        'type',
        'customerId',
        'customerName',
        'amount',
        'date',
        'actor',
        'reviewer',
        'source',
        'note',
        'entity',
        'path',
        'createdAt',
        'reviewedAt',
        'meta'
    ]);
}

app.get('/api/admin/month-workflow/status', requireAdmin, async (req, res) => {
    try {
        const month = normalizeBillingMonthInput(req.query?.month || new Date().toISOString().slice(0, 7));
        if (!month) return res.status(400).json({ error: 'month is required in YYYY-MM format' });
        const status = await getMonthWorkflowStatus(month);
        res.json(status);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/admin/month-workflow/reopen', requireAdmin, async (req, res) => {
    try {
        const month = normalizeBillingMonthInput(req.body?.month);
        if (!month) return res.status(400).json({ error: 'month is required in YYYY-MM format' });
        const reason = String(req.body?.reason || 'Adjustment window opened').trim().slice(0, 250);

        const info = await db.runAsync(`
            UPDATE bills
            SET status = CASE WHEN COALESCE(balance, 0) <= 0 THEN 'PAID' ELSE 'UNPAID' END
            WHERE month = ?
        `, [month]);

        await monthLockService.setMonthLock(month, false, {
            actor: req.user?.email || 'admin@earlybird.com',
            reason: reason || 'Adjustment window opened'
        });

        res.json({
            success: true,
            action: 'REOPENED',
            month,
            updatedBills: Number(info.changes || 0),
            status: await getMonthWorkflowStatus(month)
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

app.post('/api/admin/month-workflow/reclose', requireAdmin, async (req, res) => {
    try {
        const month = normalizeBillingMonthInput(req.body?.month);
        if (!month) return res.status(400).json({ error: 'month is required in YYYY-MM format' });
        const regenerateBills = req.body?.regenerateBills !== false;
        const createSnapshot = req.body?.snapshot !== false;
        const reason = String(req.body?.reason || 'Adjustment window closed').trim().slice(0, 250);

        if (regenerateBills) {
            await generateMonthlyBillsForMonth(month);
        }
        let snapshotResult = null;
        if (createSnapshot) {
            // Reclose flow is admin controlled; snapshot is regenerated immediately before relock.
            snapshotResult = await generateBillingSnapshotForMonth(month, { enforceWritable: false });
        }

        const info = await db.runAsync(`
            UPDATE bills
            SET status = 'CLOSED'
            WHERE month = ?
        `, [month]);

        await monthLockService.setMonthLock(month, true, {
            actor: req.user?.email || 'admin@earlybird.com',
            reason: reason || 'Adjustment window closed'
        });

        res.json({
            success: true,
            action: 'RECLOSED',
            month,
            updatedBills: Number(info.changes || 0),
            regeneratedBills: !!regenerateBills,
            snapshot: snapshotResult,
            status: await getMonthWorkflowStatus(month)
        });
    } catch (e) {
        if (e.code === 'MONTH_LOCKED') {
            return res.status(409).json({ error: e.message, code: e.code, month: e.month || null });
        }
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/admin/accountability/report', requireAdmin, async (req, res) => {
    try {
        const month = normalizeBillingMonthInput(req.query?.month || new Date().toISOString().slice(0, 7));
        if (!month) return res.status(400).json({ error: 'month is required in YYYY-MM format' });
        const report = await buildMonthlyAccountabilityReport(month, {
            auditLimit: req.query?.auditLimit
        });
        const format = String(req.query?.format || 'json').toLowerCase();
        if (format === 'csv') {
            const csv = buildMonthlyAccountabilityCsv(report);
            res.setHeader('Content-Type', 'text/csv');
            res.setHeader('Content-Disposition', `attachment; filename=accountability_${month}.csv`);
            return res.send(csv);
        }
        res.json(report);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// BILLING: generateBillingSnapshot
app.post('/api/billing/snapshot', requireAdmin, async (req, res) => {
    try {
        const m = normalizeBillingMonthInput(req.body?.month || new Date().toISOString().slice(0, 7));
        if (!m) {
            return res.status(400).json({ error: 'month must be YYYY-MM' });
        }
        const snapshot = await generateBillingSnapshotForMonth(m, { enforceWritable: true });
        res.json({ success: true, ...snapshot });
    } catch (e) {
        if (e.code === 'MONTH_LOCKED') {
            return res.status(409).json({ error: e.message, code: e.code, month: e.month || null });
        }
        res.status(500).json({ error: e.message });
    }
});

// ═══════════════════════════════════════════════════════════════
// BATCH 2: MASTERSHEET, MASTER DATA, CONFIG, ROUTES, WHATSAPP, TRACKING, SUPPLIER
// ═══════════════════════════════════════════════════════════════

// MASTERSHEET: exportInExcelFormat
app.get('/api/mastersheet/export-excel', requireAdmin, async (req, res) => {
    try {
        const month = req.query.month || new Date().toISOString().slice(0, 7);
        const customerConditions = [];
        appendScopedAreaCondition(req, customerConditions, 'c.area_id');
        const customerWhere = customerConditions.length ? `WHERE ${customerConditions.join(' AND ')}` : '';
        const customers = await db.allAsync(`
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
        `);
        const deliveryConditions = ['CAST(d.date AS TEXT) LIKE ?'];
        const deliveryValues = [`${month}%`];
        appendScopedAreaCondition(req, deliveryConditions, 'c.area_id');
        const deliveries = await db.allAsync(`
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
        `, [...deliveryValues]);
        const products = await db.allAsync(`
            SELECT product_id as productId, name, unit, price, status, category
            FROM products
            ORDER BY name ASC
        `);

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
app.delete('/api/areas/:id', requireAdmin, async (req, res) => {
    try {
        const info = await db.runAsync('DELETE FROM areas WHERE area_id = ?', [String(req.params.id)]);
        if (!info.changes) return res.status(404).json({ error: 'Area not found' });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// MASTER DATA: addSubArea
app.post('/api/subareas', requireAdmin, async (req, res) => {
    try {
        const areaId = String(req.body?.areaId || '').trim();
        const name = String(req.body?.name || req.body?.subAreaName || '').trim();
        if (!areaId || !name) return res.status(400).json({ error: 'areaId and name are required' });
        const area = await db.getAsync('SELECT id FROM areas WHERE area_id = ?', [areaId]);
        if (!area) return res.status(404).json({ error: 'Area not found' });

        const created = await ensureSubAreaRecord(area.id, areaId, name);
        const subAreaId = created?.subAreaId || await idGenerator.nextSubAreaId();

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
app.get('/api/subareas', requireRoles(['ADMIN', 'DELIVERY', 'MARKETING']), async (req, res) => {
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
        const rows = await db.allAsync(`
            SELECT
                sa.sub_area_id as subAreaId,
                a.area_id as areaId,
                sa.name,
                sa.created_at as createdAt
            FROM sub_areas sa
            JOIN areas a ON sa.area_id = a.id
            ${where}
            ORDER BY a.area_id ASC, sa.name ASC
        `, [...values]);
        res.json(rows);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// [DEDUP] products/:id PUT — primary definition at line 873
// [REMOVED] Superseded by RBAC-protected toggle at 2299


// CONFIG: getConfigValue
app.get('/api/config/:key', requireAdmin, async (req, res) => {
    try {
        const row = await db.getAsync('SELECT value FROM config WHERE key = ?', [req.params.key]);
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
app.put('/api/config/:key', requireAdmin, async (req, res) => {
    try {
        const payload = req.body?.value;
        const asText = typeof payload === 'string' ? payload : JSON.stringify(payload);
        await db.runAsync(`
            INSERT INTO config (key, value, updated_at)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(key) DO UPDATE SET
                value = excluded.value,
                updated_at = CURRENT_TIMESTAMP
        `, [req.params.key, asText]);
        res.json({ success: true, key: req.params.key, value: payload });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// CONFIG: getAdminInitData
app.get('/api/admin/init-data', requireAdmin, async (req, res) => {
    try {
        const customersRow = await db.getAsync('SELECT COUNT(*) as c FROM customers');
        const subscriptionsRow = await db.getAsync('SELECT COUNT(*) as c FROM subscriptions');
        const productsRow = await db.getAsync('SELECT COUNT(*) as c FROM products');
        const areasRow = await db.getAsync('SELECT COUNT(*) as c FROM areas');
        const usersRow = await db.getAsync('SELECT COUNT(*) as c FROM users');
        const deliveryUsersRow = await db.getAsync(`SELECT COUNT(*) as c FROM users WHERE role = 'DELIVERY' AND active = 1`);
        const counts = {
            customers: customersRow?.c || 0,
            subscriptions: subscriptionsRow?.c || 0,
            products: productsRow?.c || 0,
            areas: areasRow?.c || 0,
            users: usersRow?.c || 0,
            deliveryUsers: deliveryUsersRow?.c || 0
        };
        res.json(counts);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// CONFIG: getDeliveryUsers
app.get('/api/users/delivery', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
    try {
        const rows = await db.allAsync(`
            SELECT uid, email, name, role, active
            FROM users
            WHERE role = 'DELIVERY' AND active = 1
            ORDER BY email ASC
        `);
        res.json(rows.map(u => ({ ...u, status: u.active ? 'ACTIVE' : 'INACTIVE' })));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});
// CONFIG: getMarketingUsers
app.get('/api/users/marketing', requireAdmin, async (req, res) => {
    try {
        const rows = await db.allAsync(`
            SELECT uid, email, name, role, active
            FROM users
            WHERE role = 'MARKETING' AND active = 1
            ORDER BY email ASC
        `);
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

async function buildExportPayloadByType(type, scopedAreaIds = null) {
    const normalized = normalizeImportExportType(type);
    const areaScope = buildAreaScopeCondition(scopedAreaIds, 'c.area_id');

    if (normalized === 'CUSTOMERS') {
        const conditions = [];
        if (areaScope) conditions.push(areaScope);
        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

        const rows = await db.allAsync(`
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
        `);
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

        const rows = await db.allAsync(`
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
        `);
        return {
            rows,
            fields: ['subId', 'customerId', 'productId', 'status', 'defaultQty', 'shift', 'startDate', 'scheduleType', 'price'],
            filename: 'subscriptions.csv'
        };
    }

    if (normalized === 'PRODUCTS') {
        const rows = await db.allAsync(`
            SELECT
                product_id as productId,
                name,
                unit,
                price,
                category,
                status
            FROM products
            ORDER BY name ASC
        `);
        return {
            rows,
            fields: ['productId', 'name', 'unit', 'price', 'category', 'status'],
            filename: 'products.csv'
        };
    }

    if (normalized === 'AREAS') {
        const rows = await db.allAsync(`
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
        `);
        return {
            rows,
            fields: ['areaId', 'name', 'shifts', 'subAreas'],
            filename: 'areas.csv'
        };
    }

    if (normalized === 'DELIVERIES') {
        const conditions = [`date(d.date) >= date('now', '-30 day')`];
        if (areaScope) conditions.push(areaScope);

        const rows = await db.allAsync(`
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
        `);
        return {
            rows,
            fields: ['date', 'customerId', 'productId', 'qty', 'status', 'shift', 'deliveryUser'],
            filename: 'deliveries.csv'
        };
    }

    return null;
}

async function importSheetData(sheetName, data) {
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

    const tableCols = (await db.allAsync(`PRAGMA table_info(${table})`)).map(c => c.name);
    const tableSet = new Set(tableCols);
    const importFingerprint = createImportFingerprint({
        source: 'IMPORT_EXPORT',
        entityType: table,
        rows: data
    });

    const existingImport = await db.getAsync(`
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
    `, [table, importFingerprint]);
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

    const resolveFk = async (targetTable, targetColumn, incoming, tx = null) => {
        if (incoming === undefined || incoming === null || incoming === '') return null;
        if (Number.isInteger(Number(incoming))) return Number(incoming);
        const row = await db.getAsync(`SELECT id FROM ${targetTable} WHERE ${targetColumn} = ?`, [String(incoming)], tx);
        return row ? row.id : null;
    };

    const existingNames = table === 'customers'
        ? (await db.allAsync('SELECT name FROM customers')).map(r => String(r.name || ''))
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

    function buildInsertSql(finalCols) {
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
            return `INSERT INTO ${table} (${finalCols.join(', ')}) VALUES (${placeholders})`;
        }

        const updateCols = finalCols.filter((c) =>
            c !== 'id' &&
            c !== 'created_at' &&
            !conflictCols.includes(c)
        );
        if (!updateCols.length) {
            return `
                INSERT INTO ${table} (${finalCols.join(', ')})
                VALUES (${placeholders})
                ON CONFLICT(${conflictCols.join(', ')}) DO NOTHING
            `;
        }

        const assignments = updateCols.map((c) => `${c} = excluded.${c}`).join(', ');
        return `
            INSERT INTO ${table} (${finalCols.join(', ')})
            VALUES (${placeholders})
            ON CONFLICT(${conflictCols.join(', ')}) DO UPDATE SET
                ${assignments}
        `;
    }

    const importId = await db.transactionAsync(async (tx) => {
        for (const raw of data) {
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
                        continue;
                    }
                }
                if (!normalized.customer_id) normalized.customer_id = await idGenerator.nextCustomerId();
                if (normalized.area_id !== undefined) {
                    normalized.area_id = await resolveFk('areas', 'area_id', normalized.area_id, tx);
                }
                if (normalized.delivery_user_id !== undefined) {
                    normalized.delivery_user_id = await resolveFk('users', 'email', normalized.delivery_user_id, tx);
                }
            }

            if (table === 'subscriptions') {
                if (!normalized.sub_id) normalized.sub_id = await idGenerator.nextSubscriptionId();
                normalized.customer_id = await resolveFk('customers', 'customer_id', normalized.customer_id, tx);
                normalized.product_id = await resolveFk('products', 'product_id', normalized.product_id, tx);
                if (!normalized.customer_id || !normalized.product_id) {
                    skipped++;
                    continue;
                }
            }

            if (table === 'deliveries') {
                normalized.sub_id = await resolveFk('subscriptions', 'sub_id', normalized.sub_id, tx);
                normalized.customer_id = await resolveFk('customers', 'customer_id', normalized.customer_id, tx);
                normalized.product_id = await resolveFk('products', 'product_id', normalized.product_id, tx);
                if (!normalized.sub_id || !normalized.date) {
                    skipped++;
                    continue;
                }
            }

            if (table === 'payments') {
                normalized.customer_id = await resolveFk('customers', 'customer_id', normalized.customer_id, tx);
                if (!normalized.customer_id || !normalized.amount) {
                    skipped++;
                    continue;
                }
                normalized.date = normalized.date || new Date().toISOString();
                const paymentMonth = String(normalized.date).slice(0, 7);
                await monthLockService.assertMonthWritable(paymentMonth, 'Payments import blocked for locked month');
                normalized.method = normalized.method || normalized.mode || 'CASH';
                normalized.reference = normalized.reference || normalized.ref || '';
            }

            if (table === 'bills') {
                normalized.customer_id = await resolveFk('customers', 'customer_id', normalized.customer_id, tx);
                if (!normalized.customer_id || !normalized.month) {
                    skipped++;
                    continue;
                }
                normalized.month = monthLockService.normalizeMonth(normalized.month);
                if (!normalized.month) {
                    skipped++;
                    continue;
                }
                await monthLockService.assertMonthWritable(normalized.month, 'Bills import blocked for locked month');
            }

            if (table === 'areas' && !normalized.area_id) {
                normalized.area_id = await idGenerator.nextAreaId();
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
                normalized.product_id = await idGenerator.nextProductId();
            }
            if (table === 'suppliers' && !normalized.supplier_id) {
                normalized.supplier_id = await idGenerator.nextSupplierId();
            }
            if (table === 'users' && normalized.active !== undefined) {
                normalized.active = String(normalized.active).toUpperCase() === 'FALSE' ? 0 : 1;
            }

            const finalCols = Object.keys(normalized).filter(c => tableSet.has(c));
            if (!finalCols.length) {
                skipped++;
                continue;
            }

            const insertSql = buildInsertSql(finalCols);
            await db.runAsync(insertSql, finalCols.map(c => normalized[c]), tx);
            if (table === 'areas' && normalized.area_id) {
                const area = await db.getAsync('SELECT id, area_id as areaId FROM areas WHERE area_id = ?', [String(normalized.area_id)], tx);
                if (area) {
                    await syncAreaSubAreas(area.id, area.areaId, areaSubAreaNames);
                }
            }
            inserted++;
        }

        const importId = `IMP${Date.now()}`;
        await db.runAsync(`
            INSERT INTO import_history (import_id, entity_type, source, fingerprint, row_count, status, details_json, committed_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        `, [importId, table, 'IMPORT_EXPORT', importFingerprint, inserted, 'COMPLETED', JSON.stringify({
            requestedRows: data.length,
            inserted,
            skipped,
            fingerprint: importFingerprint
        })], tx);

        return importId;
    });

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
    requireAuth,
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

async function getCustomerPkFromExternalId(customerId, tx = null) {
    if (!customerId) return null;
    const row = await db.getAsync('SELECT id FROM customers WHERE customer_id = ?', [String(customerId)], tx);
    return row ? row.id : null;
}

async function createSqlAlert(
    { type, category, customerId = null, data = {}, status = 'UNREAD', alertId = null },
    tx = null
) {
    const resolvedAlertId = alertId || `ALR${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const customerPk = await getCustomerPkFromExternalId(customerId, tx);
    await db.runAsync(`
        INSERT INTO alerts (alert_id, type, category, customer_id, data_json, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `, [resolvedAlertId,
        type || 'GENERIC',
        category || 'GENERAL',
        customerPk,
        JSON.stringify(data || {}),
        status || 'UNREAD'], tx);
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

async function loadPersistedTriggerSchedulerConfig() {
    const defaults = buildDefaultTriggerSchedulerConfig();
    try {
        const row = await db.getAsync('SELECT value FROM config WHERE key = ?', [TRIGGER_CONFIG_KEY]);
        if (!row || !row.value) return defaults;
        const parsed = JSON.parse(row.value);
        return mergeTriggerSchedulerConfig(defaults, parsed || {});
    } catch (e) {
        console.warn('[TRIGGERS] Failed to load persisted trigger config, using defaults:', e.message);
        return defaults;
    }
}

async function persistTriggerSchedulerConfig(config) {
    const normalized = normalizeTriggerSchedulerConfig(config);
    await db.runAsync(`
        INSERT INTO config (key, value, updated_at)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(key) DO UPDATE SET
            value = excluded.value,
            updated_at = CURRENT_TIMESTAMP
    `, [TRIGGER_CONFIG_KEY, JSON.stringify(normalized)]);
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

async function markSchedulerRunComplete(runId, payload = {}) {
    await db.runAsync(`
        UPDATE scheduler_runs
        SET status = ?,
            finished_at = ?,
            duration_ms = ?,
            error_message = ?,
            result_json = ?
        WHERE run_id = ?
    `, [payload.status || 'FAILED',
        payload.finishedAt || new Date().toISOString(),
        Number(payload.durationMs || 0),
        payload.error ? String(payload.error) : null,
        encodeSchedulerResult(payload.result),
        runId]);
}

async function recordSchedulerRunStart(payload = {}) {
    const runId = `SCH${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await db.runAsync(`
        INSERT INTO scheduler_runs (
            run_id, job_name, source, status, started_at
        ) VALUES (?, ?, ?, 'RUNNING', ?)
    `, [runId,
        String(payload.name || ''),
        String(payload.source || 'manual'),
        payload.startedAt || new Date().toISOString()]);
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
                (async () => {
                    const runId = await recordSchedulerRunStart(payload);
                    schedulerRunByToken.set(payload.runToken, runId);
                })().catch((e) => {
                    console.error('[TRIGGERS] Failed to record scheduler start:', e.message);
                });
            },
            onSuccess: (payload) => {
                (async () => {
                    const runId = schedulerRunByToken.get(payload.runToken);
                    if (!runId) return;
                    await markSchedulerRunComplete(runId, {
                        status: 'SUCCESS',
                        finishedAt: payload.finishedAt,
                        durationMs: payload.durationMs,
                        result: payload.result
                    });
                })().catch((e) => {
                    console.error('[TRIGGERS] Failed to record scheduler success:', e.message);
                }).finally(() => {
                    schedulerRunByToken.delete(payload.runToken);
                });
            },
            onFailure: (payload) => {
                (async () => {
                    const runId = schedulerRunByToken.get(payload.runToken);
                    if (!runId) return;
                    await markSchedulerRunComplete(runId, {
                        status: 'FAILED',
                        finishedAt: payload.finishedAt,
                        durationMs: payload.durationMs,
                        error: payload.error
                    });
                })().catch((e) => {
                    console.error('[TRIGGERS] Failed to record scheduler failure:', e.message);
                }).finally(() => {
                    schedulerRunByToken.delete(payload.runToken);
                });
            },
            onSkipped: (payload) => {
                (async () => {
                    const runId = `SCH${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
                    await db.runAsync(`
                        INSERT INTO scheduler_runs (
                            run_id, job_name, source, status, started_at, finished_at, duration_ms, error_message
                        ) VALUES (?, ?, ?, 'SKIPPED', ?, ?, 0, ?)
                    `, [runId,
                        String(payload.name || ''),
                        String(payload.source || 'manual'),
                        payload.at || new Date().toISOString(),
                        payload.at || new Date().toISOString(),
                        String(payload.reason || 'already_running')]);
                })().catch((e) => {
                    console.error('[TRIGGERS] Failed to record scheduler skip:', e.message);
                });
            }
        }
    });
}

async function createSummaryAlert(summaryType, data, tx = null) {
    return await createSqlAlert({
        type: 'SUMMARY',
        category: 'ADMIN',
        data: {
            summaryType,
            ...data
        }
    }, tx);
}

async function runDailyAttendanceAutomation(dateStr = isoDate()) {
    const row = await db.getAsync(`
        SELECT
            COUNT(DISTINCT CASE WHEN type = 'START' THEN user_email END) as startedUsers,
            SUM(CASE WHEN type = 'START' THEN 1 ELSE 0 END) as startEvents,
            SUM(CASE WHEN type = 'END' THEN 1 ELSE 0 END) as endEvents
        FROM duty_logs
        WHERE date = ?
    `, [dateStr]) || {};

    return {
        date: dateStr,
        startedUsers: Number(row.startedUsers || 0),
        startEvents: Number(row.startEvents || 0),
        endEvents: Number(row.endEvents || 0)
    };
}

async function getDailyMorningSummary(dateStr = isoDate(), scopedAreaIds = null) {
    const dateValue = String(dateStr || '').trim() || isoDate();
    const areaScope = buildAreaScopeCondition(scopedAreaIds, 'c.area_id');

    const deliveryConditions = ['d.date = ?'];
    if (areaScope) deliveryConditions.push(areaScope);
    const d = await db.getAsync(`
        SELECT
            COUNT(*) as totalDeliveries,
            SUM(CASE WHEN d.status = 'PENDING' THEN 1 ELSE 0 END) as pendingDeliveries
        FROM deliveries d
        LEFT JOIN subscriptions s ON d.sub_id = s.id
        LEFT JOIN customers c ON COALESCE(d.customer_id, s.customer_id) = c.id
        WHERE ${deliveryConditions.join(' AND ')}
    `, [dateValue]) || {};

    const overdueConditions = ['b.balance > 0'];
    if (areaScope) overdueConditions.push(areaScope);
    const overdueCustomersRow = await db.getAsync(`
        SELECT COUNT(DISTINCT c.customer_id) as c
        FROM bills b
        JOIN customers c ON b.customer_id = c.id
        WHERE ${overdueConditions.join(' AND ')}
    `);
    const overdueCustomers = Number(overdueCustomersRow?.c || 0);

    const activeSubConditions = [`UPPER(COALESCE(s.status, 'ACTIVE')) = 'ACTIVE'`];
    if (areaScope) activeSubConditions.push(areaScope);
    const activeSubscriptionsRow = await db.getAsync(`
        SELECT COUNT(*) as c
        FROM subscriptions s
        JOIN customers c ON s.customer_id = c.id
        WHERE ${activeSubConditions.join(' AND ')}
    `);
    const activeSubscriptions = Number(activeSubscriptionsRow?.c || 0);

    return {
        date: dateValue,
        totalDeliveries: Number(d.totalDeliveries || 0),
        pendingDeliveries: Number(d.pendingDeliveries || 0),
        overdueCustomers: Number(overdueCustomers || 0),
        activeSubscriptions: Number(activeSubscriptions || 0)
    };
}

async function getDailyEveningSummary(dateStr = isoDate(), scopedAreaIds = null) {
    const dateValue = String(dateStr || '').trim() || isoDate();
    const conditions = ['d.date = ?'];
    const areaScope = buildAreaScopeCondition(scopedAreaIds, 'c.area_id');
    if (areaScope) conditions.push(areaScope);

    const row = await db.getAsync(`
        SELECT
            COUNT(*) as total,
            SUM(CASE WHEN d.status = 'DONE' THEN 1 ELSE 0 END) as completed,
            SUM(CASE WHEN d.status = 'DONE' THEN d.qty ELSE 0 END) as totalQtyDelivered
        FROM deliveries d
        LEFT JOIN subscriptions s ON d.sub_id = s.id
        LEFT JOIN customers c ON COALESCE(d.customer_id, s.customer_id) = c.id
        WHERE ${conditions.join(' AND ')}
    `, [dateValue]) || {};

    const total = Number(row.total || 0);
    const completed = Number(row.completed || 0);
    return {
        date: dateValue,
        completed,
        pending: total - completed,
        totalQtyDelivered: Number(row.totalQtyDelivered || 0)
    };
}

async function getMonthlyRevenueSummary(month = currentMonthStr(), scopedAreaIds = null) {
    const monthValue = String(month || '').trim() || currentMonthStr();
    const conditions = ['b.month = ?'];
    const areaScope = buildAreaScopeCondition(scopedAreaIds, 'c.area_id');
    if (areaScope) conditions.push(areaScope);

    const row = await db.getAsync(`
        SELECT
            COALESCE(SUM(b.amount), 0) as totalBilled,
            COALESCE(SUM(b.paid_amount), 0) as totalCollected,
            COALESCE(SUM(b.balance), 0) as outstanding,
            COUNT(*) as customerCount
        FROM bills b
        JOIN customers c ON b.customer_id = c.id
        WHERE ${conditions.join(' AND ')}
    `, [monthValue]) || {};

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

async function hasAlertForDay(type, dayStr, keyValues = {}, tx = null) {
    const clauses = ['type = ?', 'substr(CAST(created_at AS TEXT), 1, 10) = ?'];
    const values = [String(type || ''), String(dayStr || '')];

    Object.entries(keyValues || {}).forEach(([k, v]) => {
        clauses.push('data_json LIKE ?');
        values.push(`%"${String(k)}":"${String(v)}"%`);
    });

    const row = await db.getAsync(`
        SELECT alert_id as alertId
        FROM alerts
        WHERE ${clauses.join(' AND ')}
        LIMIT 1
    `, [...values], tx);
    return !!row;
}

async function enqueueAlertOutboxEvent({
    eventType = 'ALERT.RAISED',
    aggregateType = 'ALERT',
    aggregateId = null,
    payload = {}
}) {
    if (!outboxService || typeof outboxService.enqueue !== 'function') return null;
    try {
        return await outboxService.enqueue({
            tenantId: defaultTenantId,
            eventType: String(eventType || 'ALERT.RAISED'),
            aggregateType: String(aggregateType || 'ALERT'),
            aggregateId: aggregateId ? String(aggregateId) : null,
            payload: payload && typeof payload === 'object' ? payload : {}
        });
    } catch (error) {
        console.error(`[OUTBOX] Failed to enqueue ${eventType}:`, error.message);
        return null;
    }
}

async function triggerHighBalanceAlerts(thresholdInput = 1000) {
    const threshold = Number(thresholdInput || 1000);
    const dayStr = isoDate();
    const overdue = await db.allAsync(`
        SELECT c.customer_id as customerId, b.balance, b.month
        FROM bills b
        JOIN customers c ON b.customer_id = c.id
        WHERE b.balance > ?
    `, [threshold]);

    let generated = 0;
    const outboxQueue = [];
    await db.transactionAsync(async (tx) => {
        for (const b of overdue) {
            if (await hasAlertForDay('HIGH_BALANCE', dayStr, {
                day: dayStr,
                customerId: String(b.customerId || ''),
                month: String(b.month || '')
            }, tx)) {
                continue;
            }
            await createSqlAlert({
                type: 'HIGH_BALANCE',
                category: 'FINANCIAL',
                customerId: b.customerId,
                data: { balance: Number(b.balance || 0), month: b.month, customerId: String(b.customerId || ''), day: dayStr }
            }, tx);
            generated++;
            outboxQueue.push({
                eventType: 'ALERT.HIGH_BALANCE',
                aggregateType: 'CUSTOMER',
                aggregateId: String(b.customerId || ''),
                payload: {
                    day: dayStr,
                    customerId: String(b.customerId || ''),
                    month: String(b.month || ''),
                    balance: Number(b.balance || 0)
                }
            });
        }
    });

    for (const event of outboxQueue) {
        await enqueueAlertOutboxEvent(event);
    }

    return { success: true, generated, threshold };
}

async function triggerOverdue40Alerts() {
    const dayStr = isoDate();
    const overdue = await db.allAsync(`
        SELECT
            c.customer_id as customerId,
            b.balance,
            b.month,
            CAST((julianday('now') - julianday(b.month || '-01')) AS INTEGER) as daysOverdue
        FROM bills b
        JOIN customers c ON b.customer_id = c.id
        WHERE b.balance > 0
          AND (julianday('now') - julianday(b.month || '-01')) > 40
    `);
    let generated = 0;
    const outboxQueue = [];
    await db.transactionAsync(async (tx) => {
        for (const b of overdue) {
            if (await hasAlertForDay('OVERDUE_40', dayStr, {
                day: dayStr,
                customerId: String(b.customerId || ''),
                month: String(b.month || '')
            }, tx)) {
                continue;
            }
            await createSqlAlert({
                type: 'OVERDUE_40',
                category: 'FINANCIAL',
                customerId: b.customerId,
                data: {
                    balance: Number(b.balance || 0),
                    month: b.month,
                    customerId: String(b.customerId || ''),
                    day: dayStr,
                    daysOverdue: Number(b.daysOverdue || 0)
                }
            }, tx);
            generated++;
            outboxQueue.push({
                eventType: 'ALERT.OVERDUE_40',
                aggregateType: 'CUSTOMER',
                aggregateId: String(b.customerId || ''),
                payload: {
                    day: dayStr,
                    customerId: String(b.customerId || ''),
                    month: String(b.month || ''),
                    balance: Number(b.balance || 0),
                    daysOverdue: Number(b.daysOverdue || 0)
                }
            });
        }
    });

    for (const event of outboxQueue) {
        await enqueueAlertOutboxEvent(event);
    }

    return { success: true, generated };
}

async function triggerConsecutiveMissesAlerts() {
    const dayStr = isoDate();
    const rows = await db.allAsync(`
        SELECT
            c.customer_id as customerId,
            d.date as date,
            d.status as status
        FROM deliveries d
        JOIN subscriptions s ON d.sub_id = s.id
        JOIN customers c ON s.customer_id = c.id
        WHERE d.date >= date('now', '-45 day')
        ORDER BY c.customer_id ASC, d.date DESC, d.id DESC
    `);

    const grouped = new Map();
    rows.forEach(r => {
        if (!grouped.has(r.customerId)) grouped.set(r.customerId, []);
        const list = grouped.get(r.customerId);
        if (list.length < 3) list.push(r.status);
    });

    let generated = 0;
    const outboxQueue = [];
    await db.transactionAsync(async (tx) => {
        for (const [customerId, statuses] of grouped.entries()) {
            if (statuses.length >= 3 && statuses.every(st => st === 'SKIPPED' || st === 'CANCELLED')) {
                if (await hasAlertForDay('CONSECUTIVE_MISS', dayStr, {
                    day: dayStr,
                    customerId: String(customerId || '')
                }, tx)) {
                    continue;
                }
                await createSqlAlert({
                    type: 'CONSECUTIVE_MISS',
                    category: 'OPERATIONAL',
                    customerId,
                    data: { statuses, customerId: String(customerId || ''), day: dayStr }
                }, tx);
                generated++;
                outboxQueue.push({
                    eventType: 'ALERT.CONSECUTIVE_MISS',
                    aggregateType: 'CUSTOMER',
                    aggregateId: String(customerId || ''),
                    payload: {
                        day: dayStr,
                        customerId: String(customerId || ''),
                        statuses
                    }
                });
            }
        }
    });

    for (const event of outboxQueue) {
        await enqueueAlertOutboxEvent(event);
    }

    return { success: true, generated };
}

async function triggerTrialEndingAlerts(options = {}) {
    const dayStr = isoDate();
    const trialDays = Math.max(1, Number(options.trialDays || process.env.TRIAL_SUBSCRIPTION_DAYS || 30));
    const noticeDays = Math.max(0, Number(options.noticeDays || process.env.TRIAL_END_NOTICE_DAYS || 3));
    const rows = await db.allAsync(`
        SELECT
            c.customer_id as customerId,
            c.name as customerName,
            c.mobile as mobile,
            c.created_at as createdAt,
            CAST((julianday('now') - julianday(c.created_at)) AS INTEGER) as ageDays
        FROM customers c
        WHERE UPPER(COALESCE(c.status, '')) = 'TRIAL'
    `);

    let generated = 0;
    const outboxQueue = [];
    await db.transactionAsync(async (tx) => {
        for (const row of rows) {
            const ageDays = Number(row.ageDays || 0);
            const daysRemaining = trialDays - ageDays;
            if (daysRemaining < 0) continue;
            if (daysRemaining > noticeDays) continue;

            const trialEndDate = isoDate(Date.now() + (daysRemaining * 86400000));
            if (await hasAlertForDay('TRIAL_ENDING', dayStr, {
                day: dayStr,
                customerId: String(row.customerId || ''),
                trialEndDate
            }, tx)) {
                continue;
            }

            await createSqlAlert({
                type: 'TRIAL_ENDING',
                category: 'MARKETING',
                customerId: row.customerId,
                data: {
                    day: dayStr,
                    customerId: String(row.customerId || ''),
                    customerName: String(row.customerName || ''),
                    trialDays,
                    trialEndDate,
                    daysRemaining
                }
            }, tx);
            generated++;
            outboxQueue.push({
                eventType: 'TRIAL.ENDING_NOTICE',
                aggregateType: 'CUSTOMER',
                aggregateId: String(row.customerId || ''),
                payload: {
                    day: dayStr,
                    customerId: String(row.customerId || ''),
                    customerName: String(row.customerName || ''),
                    mobile: String(row.mobile || ''),
                    trialDays,
                    trialEndDate,
                    daysRemaining
                }
            });
        }
    });

    for (const event of outboxQueue) {
        await enqueueAlertOutboxEvent(event);
    }

    return {
        success: true,
        generated,
        scanned: rows.length,
        trialDays,
        noticeDays
    };
}

async function triggerDeliveryDelayedAlert() {
    const today = isoDate();
    const timezone = String(triggerSchedulerConfig?.timezone || DEFAULT_TRIGGER_TIMEZONE || 'Asia/Kolkata');
    const nowHour = getHourInTimezone(timezone);
    const cutoffHour = {
        MORNING: 7,
        EVENING: 17
    };

    const candidates = await db.allAsync(`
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
    `, [today]);

    const dutyRows = await db.allAsync(`
        SELECT user_email as userEmail
        FROM duty_logs
        WHERE date = ?
          AND UPPER(type) = 'START'
    `, [today]);
    const startedUsers = new Set(
        dutyRows.map(r => String(r.userEmail || '').trim().toLowerCase()).filter(Boolean)
    );

    const delayedUsers = [];
    let generated = 0;
    await db.transactionAsync(async (tx) => {
        for (const row of candidates) {
            const shift = String(row.shift || 'MORNING').toUpperCase();
            const userEmail = String(row.userEmail || '').trim();
            if (!userEmail) continue;
            const shouldCheck = Object.prototype.hasOwnProperty.call(cutoffHour, shift);
            if (!shouldCheck) continue;
            if (nowHour < cutoffHour[shift]) continue;

            const key = userEmail.toLowerCase();
            if (startedUsers.has(key)) continue;
            if (await hasAlertForDay('DELIVERY_DELAYED', today, { date: today, user: key, shift }, tx)) continue;

            await createSqlAlert({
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
            }, tx);
            generated++;
            delayedUsers.push({
                user: key,
                shift,
                assignedStops: Number(row.assignedStops || 0)
            });
        }
    });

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

async function triggerLowStockAlerts(options = {}) {
    const dateStr = String(options.date || isoDate());
    const thresholdPct = Number(options.thresholdPct || 80);
    const thresholdRatio = Math.max(1, Math.min(100, thresholdPct)) / 100;

    const rows = await db.allAsync(`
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
    `, [dateStr]);

    let generated = 0;
    const matched = [];
    await db.transactionAsync(async (tx) => {
        for (const r of rows) {
            const stockQty = Number(r.stockQty || 0);
            const demandQty = Number(r.demandQty || 0);
            if (stockQty <= 0) continue;
            if (demandQty <= 0) continue;
            if (demandQty < (stockQty * thresholdRatio)) continue;
            if (await hasAlertForDay('LOW_STOCK', dateStr, { date: dateStr, productId: String(r.productId || '') }, tx)) continue;

            await createSqlAlert({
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
            }, tx);
            generated++;
            matched.push({
                productId: r.productId,
                name: r.name,
                stockQty,
                demandQty
            });
        }
    });
    return {
        success: true,
        generated,
        date: dateStr,
        thresholdPct: Math.round(thresholdRatio * 100),
        scannedProducts: rows.length,
        matched
    };
}

async function runMorningAutomation() {
    const generation = await runDailyGeneration();
    const summary = await getDailyMorningSummary();
    const lowStock = await triggerLowStockAlerts();
    const alertId = await createSummaryAlert('MORNING', {
        ...summary,
        totalCreated: Number(generation?.totalCreated || 0),
        lowStockGenerated: Number(lowStock?.generated || 0)
    });
    return { generation, summary, lowStock, alertId };
}

async function runMidMorningAutomation() {
    const delayed = await triggerDeliveryDelayedAlert();
    return { delayed };
}

async function runEveningAutomation() {
    const summary = await getDailyEveningSummary();
    const consecutiveMisses = await triggerConsecutiveMissesAlerts();
    const highBalance = await triggerHighBalanceAlerts(1000);
    const overdue40 = await triggerOverdue40Alerts();
    const trialEnding = await triggerTrialEndingAlerts();
    const attendance = await runDailyAttendanceAutomation();
    const alertId = await createSummaryAlert('EVENING', {
        ...summary,
        highBalanceGenerated: Number(highBalance?.generated || 0),
        overdue40Generated: Number(overdue40?.generated || 0),
        consecutiveMissesGenerated: Number(consecutiveMisses?.generated || 0),
        trialEndingGenerated: Number(trialEnding?.generated || 0),
        attendance
    });
    return { summary, consecutiveMisses, highBalance, overdue40, trialEnding, attendance, alertId };
}

async function runMonthlyAutomation() {
    const targetMonth = getPreviousMonthStr(new Date());
    const billing = await generateMonthlyBillsForMonth(targetMonth);
    const revenue = await getMonthlyRevenueSummary(targetMonth);
    const alertId = await createSummaryAlert('MONTHLY', {
        month: targetMonth,
        ...revenue,
        generatedBills: Number(billing?.generated || 0)
    });
    return { month: targetMonth, billing, revenue, alertId };
}

async function runAutoBackupAutomation() {
    const label = `Auto_${new Date().toISOString().replace(/[:.]/g, '-')}`;
    const backup = await createSqliteBackup(label, 'AUTO');
    return { backup };
}

let triggerSchedulerConfig = buildDefaultTriggerSchedulerConfig();
let triggerScheduler = buildTriggerScheduler(triggerSchedulerConfig);

async function hydrateTriggerSchedulerConfig() {
    const loaded = await loadPersistedTriggerSchedulerConfig();
    triggerSchedulerConfig = loaded;
    try {
        triggerScheduler.stop();
    } catch (_e) {
        // No-op.
    }
    triggerScheduler = buildTriggerScheduler(triggerSchedulerConfig);
}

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
    triggerTrialEndingAlerts,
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

    const status = nextConfig.enabled === false
        ? triggerScheduler.stop()
        : triggerScheduler.start();

    triggerSchedulerConfig = nextConfig;
    if (persist) {
        await persistTriggerSchedulerConfig(triggerSchedulerConfig);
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
    resolveScopedCustomer,
    outboxService,
    defaultTenantId
});

// RECONCILIATION: detectBankFormat
registerReconciliationRoutes({
    app,
    requireAdmin,
    requireAuth,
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

registerCommissionRoutes({
    app,
    db,
    requireAdmin,
    requireRoles
});

registerUserAdminRoutes({
    app,
    db,
    requireAdmin,
    firebaseAdmin: admin,
    isFirebaseAuthReady: () => firebaseAuthReady,
    allowInsecureDevJwt
});

function sqlitePathForSql(filePath) {
    return String(filePath || '').replace(/\\/g, '/').replace(/'/g, "''");
}

function quoteSqlIdentifier(identifier) {
    return `"${String(identifier || '').replace(/"/g, '""')}"`;
}

async function createSqliteBackup(label, type = 'MANUAL') {
    fs.mkdirSync(SQL_BACKUP_DIR, { recursive: true });
    const backupId = `BK${Date.now()}`;
    const safeLabel = String(label || `Backup_${new Date().toISOString().slice(0, 10)}`).replace(/[^a-zA-Z0-9_-]/g, '_');
    const extension = IS_POSTGRES ? 'json' : 'sqlite';
    const filename = `${backupId}_${safeLabel}.${extension}`;
    const filepath = path.join(SQL_BACKUP_DIR, filename);

    if (IS_POSTGRES) {
        const tableRows = await db.allAsync(`
            SELECT table_name as name
            FROM information_schema.tables
            WHERE table_schema = 'public'
              AND table_type = 'BASE TABLE'
            ORDER BY table_name ASC
        `);
        const tableNames = tableRows
            .map(r => String(r.name || '').trim())
            .filter(Boolean)
            .filter((name) => name !== 'backups');

        const snapshot = {
            version: 1,
            engine: 'postgres',
            createdAt: new Date().toISOString(),
            tables: {}
        };

        for (const tableName of tableNames) {
            snapshot.tables[tableName] = await db.allAsync(`SELECT * FROM ${quoteSqlIdentifier(tableName)}`);
        }

        fs.writeFileSync(filepath, JSON.stringify(snapshot), 'utf8');
        const stats = fs.statSync(filepath);
        await db.runAsync(`
            INSERT INTO backups (backup_id, label, filename, size, type, created_at)
            VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        `, [backupId, safeLabel, filename, Number(stats.size || 0), type]);

        return { backupId, label: safeLabel, filename, size: Number(stats.size || 0), type };
    }

    try {
        db.pragma('wal_checkpoint(TRUNCATE)');
    } catch (_e) {
        // No-op: older SQLite builds may not support this pragma call path.
    }

    const quotedPath = sqlitePathForSql(filepath);
    db.exec(`VACUUM INTO '${quotedPath}'`);
    const stats = fs.statSync(filepath);

    await db.runAsync(`
        INSERT INTO backups (backup_id, label, filename, size, type, created_at)
        VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `, [backupId, safeLabel, filename, Number(stats.size || 0), type]);

    return { backupId, label: safeLabel, filename, size: Number(stats.size || 0), type };
}

async function restoreSqliteBackup(filepath) {
    if (IS_POSTGRES) {
        const raw = fs.readFileSync(filepath, 'utf8');
        const snapshot = JSON.parse(raw);
        const tableMap = snapshot && typeof snapshot === 'object' ? snapshot.tables : null;
        if (!tableMap || typeof tableMap !== 'object' || Array.isArray(tableMap)) {
            throw new Error('Invalid PostgreSQL backup snapshot format');
        }

        const targetTableNames = Object.keys(tableMap)
            .map(name => String(name || '').trim())
            .filter(Boolean)
            .filter((name) => name !== 'backups');
        if (!targetTableNames.length) {
            return;
        }

        const existingRows = await db.allAsync(`
            SELECT table_name as name
            FROM information_schema.tables
            WHERE table_schema = 'public'
              AND table_type = 'BASE TABLE'
        `);
        const existing = new Set(existingRows.map(r => String(r.name || '').trim()).filter(Boolean));
        const tables = targetTableNames.filter((name) => existing.has(name));
        if (!tables.length) {
            throw new Error('Backup snapshot does not match current PostgreSQL schema');
        }

        await db.transactionAsync(async (tx) => {
            const quotedTables = tables.map(quoteSqlIdentifier).join(', ');
            await db.runAsync(`TRUNCATE TABLE ${quotedTables} RESTART IDENTITY CASCADE`, [], tx);

            for (const table of tables) {
                const rows = Array.isArray(tableMap[table]) ? tableMap[table] : [];
                if (!rows.length) continue;

                const tableCols = (await db.allAsync(`PRAGMA table_info(${table})`, [], tx)).map(c => c.name);
                if (!tableCols.length) continue;
                const hasId = tableCols.includes('id');

                for (const row of rows) {
                    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
                    const insertCols = tableCols.filter(c => Object.prototype.hasOwnProperty.call(row, c));
                    if (!insertCols.length) continue;

                    const placeholders = insertCols.map(() => '?').join(', ');
                    const colsSql = insertCols.map(quoteSqlIdentifier).join(', ');
                    const values = insertCols.map(c => row[c]);
                    await db.runAsync(
                        `INSERT INTO ${quoteSqlIdentifier(table)} (${colsSql}) VALUES (${placeholders})`,
                        values,
                        tx
                    );
                }

                if (hasId) {
                    const seqRow = await db.getAsync(
                        "SELECT pg_get_serial_sequence(?, 'id') as seq",
                        [table],
                        tx
                    );
                    if (seqRow?.seq) {
                        await db.allAsync(`
                            SELECT setval(
                                (?)::regclass,
                                COALESCE((SELECT MAX(id) FROM ${quoteSqlIdentifier(table)}), 1),
                                true
                            )
                        `, [seqRow.seq], tx);
                    }
                }
            }
        });
        return;
    }

    const quotedPath = sqlitePathForSql(filepath);
    const mainTableRows = await db.allAsync(`
        SELECT name
        FROM sqlite_master
        WHERE type = 'table'
          AND name NOT LIKE 'sqlite_%'
    `);
    const mainTables = mainTableRows.map(r => r.name);

    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(`ATTACH DATABASE '${quotedPath}' AS bkp`);
    try {
        const backupTableRows = await db.allAsync(`
                SELECT name
                FROM bkp.sqlite_master
                WHERE type = 'table'
                  AND name NOT LIKE 'sqlite_%'
            `);
        const backupTables = new Set(backupTableRows.map(r => r.name));
        await db.transactionAsync(async (tx) => {
            for (const table of mainTables) {
                if (table === 'backups') continue;
                if (!backupTables.has(table)) continue;

                const mainCols = (await db.allAsync(`PRAGMA main.table_info(${table})`)).map(c => c.name);
                const bkpCols = (await db.allAsync(`PRAGMA bkp.table_info(${table})`)).map(c => c.name);
                const bkpSet = new Set(bkpCols);
                const common = mainCols.filter(c => bkpSet.has(c));
                if (!common.length) continue;

                const cols = common.map(c => `"${String(c).replace(/"/g, '""')}"`).join(', ');
                await db.runAsync(`DELETE FROM "${table}"`, [], tx);
                await db.runAsync(`INSERT INTO "${table}" (${cols}) SELECT ${cols} FROM bkp."${table}"`, [], tx);
            }
        });
    } finally {
        try {
            db.exec('DETACH DATABASE bkp');
        } catch (_e) {
            console.error('[BACKUP] Failed to detach backup database:', _e.message);
        }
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
    outboxService,
    defaultTenantId,
    isLegacyWriteDisabled: async () => {
        const cfg = await loadIntegrationCutoverConfig();
        return cfg.disableLegacyWrites === true;
    }
});

registerTrackingDeliveryRoutes({
    app,
    db,
    requireAdmin,
    requireRoles,
    appendScopedAreaCondition,
    resolveScopedCustomer,
    resolveScopedDelivery,
    getScopedAreaIds,
    outboxService
});

registerCustomerSelfServiceRoutes({
    app,
    db,
    requireRoles,
    billingService,
    ScopedDb,
    defaultTenantId,
    outboxService
});

registerBotRoutes({
    app,
    db,
    requireBotKey,
    billingService,
    outboxService,
    monthLockService,
    defaultTenantId
});

registerSystemErrorRoutes({ app, db, requireAdmin });


app.use(express.static(FRONTEND_PUBLIC_DIR));
registerFallbackRoutes({ app, frontendPublicDir: FRONTEND_PUBLIC_DIR });

const ENABLE_TRIGGER_AUTOSTART = process.env.ENABLE_TRIGGER_AUTOSTART !== '0';
const RUN_STARTUP_MORNING_AUTOMATION = process.env.RUN_STARTUP_MORNING_AUTOMATION !== '0';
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

const ENABLE_TRACKING_RETENTION_AUTOSTART = process.env.ENABLE_TRACKING_RETENTION_AUTOSTART !== '0';
if (ENABLE_TRACKING_RETENTION_AUTOSTART) {
    const intervalMs = Math.max(60 * 1000, TRACKING_RETENTION_RUN_MINUTES * 60 * 1000);
    const timer = setInterval(() => {
        cleanupTrackingLogs(TRACKING_RETENTION_LIMIT)
            .then((result) => {
                if (Number(result?.removed || 0) > 0) {
                    log(`[TRACKING] Cleanup removed=${result.removed} retained=${result.retained}`);
                }
            })
            .catch((e) => {
                console.error('[TRACKING] Cleanup failed:', e.message);
            });
    }, intervalMs);
    if (typeof timer.unref === 'function') timer.unref();
    cleanupTrackingLogs(TRACKING_RETENTION_LIMIT).catch((e) => {
        console.error('[TRACKING] Startup cleanup failed:', e.message);
    });
} else {
    log('[TRACKING] Retention cleanup auto-start disabled by ENABLE_TRACKING_RETENTION_AUTOSTART=0');
}

(async () => {
    try {
        await ensureDeliveryUniquenessForPostgres();
    } catch (e) {
        console.error('[DB] Failed to enforce delivery uniqueness:', e.message);
    }

    try {
        await hydrateTriggerSchedulerConfig();
    } catch (e) {
        console.error('[TRIGGERS] Failed to load persisted trigger config:', e.message);
    }

    const enabledByConfig = triggerSchedulerConfig.enabled !== false;
    if (ENABLE_TRIGGER_AUTOSTART && enabledByConfig) {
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
    } else if (!ENABLE_TRIGGER_AUTOSTART) {
        log('[TRIGGERS] Auto-start disabled by ENABLE_TRIGGER_AUTOSTART=0');
    } else {
        log('[TRIGGERS] Auto-start disabled by persisted trigger config');
    }
})();


if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`🚀 v3 SERVER on ${PORT} [${Date.now()}]`);
    });
}

module.exports = { app };




