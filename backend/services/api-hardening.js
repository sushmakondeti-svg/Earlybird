'use strict';

const crypto = require('crypto');

function parsePositiveInt(input, fallback) {
    const n = Number(input);
    return Number.isInteger(n) && n > 0 ? n : fallback;
}

function sanitizeCorrelationId(input) {
    const raw = String(input || '').trim();
    if (!raw) return '';
    const cleaned = raw.replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 64);
    return cleaned;
}

function buildCorrelationId() {
    return `req_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
}

function sendApiError(res, req, status, message, code, extra = {}) {
    return res.status(status).json({
        ok: false,
        error: String(message || 'Request failed'),
        code: String(code || 'API_ERROR'),
        correlationId: req?.correlationId || null,
        ...extra
    });
}

function createCorrelationMiddleware() {
    return (req, res, next) => {
        const incoming = sanitizeCorrelationId(req.headers['x-correlation-id']);
        const correlationId = incoming || buildCorrelationId();
        req.correlationId = correlationId;
        res.setHeader('x-correlation-id', correlationId);
        next();
    };
}

function classifyRouteClass(req) {
    const path = String(req.path || '');
    const method = String(req.method || '').toUpperCase();
    if (!path.startsWith('/api/')) return null;
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return null;

    if (path.startsWith('/api/auth/') || path === '/api/portal/login') return 'auth';
    if (path.startsWith('/api/portal/')) return 'portal';
    if (path.startsWith('/api/import-export/') || path.startsWith('/api/smart-import/')) return 'import';
    if (path.startsWith('/api/reconciliation/')) return 'reconciliation';
    if (
        path.startsWith('/api/admin/') ||
        path.startsWith('/api/config') ||
        path.startsWith('/api/users')
    ) {
        return 'admin';
    }
    return 'default';
}

function createRateLimitMiddleware() {
    const policies = {
        auth: {
            windowMs: 60_000,
            limit: parsePositiveInt(process.env.EARLYBIRD_RATE_LIMIT_AUTH_PER_MIN, 120)
        },
        portal: {
            windowMs: 60_000,
            limit: parsePositiveInt(process.env.EARLYBIRD_RATE_LIMIT_PORTAL_PER_MIN, 180)
        },
        admin: {
            windowMs: 60_000,
            limit: parsePositiveInt(process.env.EARLYBIRD_RATE_LIMIT_ADMIN_PER_MIN, 240)
        },
        import: {
            windowMs: 60_000,
            limit: parsePositiveInt(process.env.EARLYBIRD_RATE_LIMIT_IMPORT_PER_MIN, 90)
        },
        reconciliation: {
            windowMs: 60_000,
            limit: parsePositiveInt(process.env.EARLYBIRD_RATE_LIMIT_RECON_PER_MIN, 120)
        },
        default: {
            windowMs: 60_000,
            limit: parsePositiveInt(process.env.EARLYBIRD_RATE_LIMIT_DEFAULT_PER_MIN, 300)
        }
    };

    const buckets = new Map();

    return (req, res, next) => {
        if (process.env.DISABLE_API_RATE_LIMIT === '1') return next();

        const routeClass = classifyRouteClass(req);
        if (!routeClass) return next();

        const policy = policies[routeClass] || policies.default;
        const now = Date.now();
        const actor =
            String(req.user?.email || '').trim().toLowerCase() ||
            String(req.ip || req.socket?.remoteAddress || 'anon');
        const windowSlot = Math.floor(now / policy.windowMs);
        const key = `${routeClass}:${actor}:${windowSlot}`;
        const nextCount = Number(buckets.get(key) || 0) + 1;
        buckets.set(key, nextCount);

        if (buckets.size > 20_000) {
            const cutoff = windowSlot - 2;
            for (const existingKey of buckets.keys()) {
                const tail = Number(existingKey.split(':').pop() || 0);
                if (!Number.isFinite(tail) || tail < cutoff) {
                    buckets.delete(existingKey);
                }
            }
        }

        if (nextCount > policy.limit) {
            return sendApiError(
                res,
                req,
                429,
                'Rate limit exceeded',
                'RATE_LIMIT_EXCEEDED',
                {
                    routeClass,
                    limit: policy.limit,
                    windowMs: policy.windowMs
                }
            );
        }

        return next();
    };
}

function validatePositiveAmount(req, body) {
    const amount = Number(body?.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
        return sendApiError(req.res, req, 400, 'amount must be a positive number', 'VALIDATION_ERROR');
    }
    return null;
}

function createMutationValidationMiddleware() {
    const rules = [
        {
            test: (req) => req.path === '/api/billing/payment' && req.method === 'POST',
            validate: (req) => {
                const body = req.body || {};
                if (!body.customerId) {
                    return sendApiError(req.res, req, 400, 'customerId is required', 'VALIDATION_ERROR');
                }
                return validatePositiveAmount(req, body);
            }
        },
        {
            test: (req) => req.path === '/api/reconciliation/apply' && req.method === 'POST',
            validate: (req) => {
                const payments = req.body?.payments;
                if (!Array.isArray(payments)) {
                    return sendApiError(req.res, req, 400, 'payments array is required', 'VALIDATION_ERROR');
                }
                return null;
            }
        },
        {
            test: (req) => req.path === '/api/import-export/import' && req.method === 'POST',
            validate: (req) => {
                if (!req.body?.type || !req.body?.csvData) {
                    return sendApiError(req.res, req, 400, 'type and csvData are required', 'VALIDATION_ERROR');
                }
                return null;
            }
        },
        {
            test: (req) => req.path === '/api/import-export/import-sheet' && req.method === 'POST',
            validate: (req) => {
                if (!req.body?.sheetName || !Array.isArray(req.body?.data)) {
                    return sendApiError(req.res, req, 400, 'sheetName and data[] are required', 'VALIDATION_ERROR');
                }
                return null;
            }
        },
        {
            test: (req) => req.path === '/api/smart-import/commit' && req.method === 'POST',
            validate: (req) => {
                if (!Array.isArray(req.body?.rows)) {
                    return sendApiError(req.res, req, 400, 'rows array is required', 'VALIDATION_ERROR');
                }
                return null;
            }
        }
    ];

    return (req, res, next) => {
        if (!req.path.startsWith('/api/')) return next();
        if (!['POST', 'PUT', 'PATCH'].includes(String(req.method || '').toUpperCase())) return next();
        if (req.body && (typeof req.body !== 'object' || Array.isArray(req.body))) {
            return sendApiError(res, req, 400, 'request body must be a JSON object', 'VALIDATION_ERROR');
        }

        for (const rule of rules) {
            if (!rule.test(req)) continue;
            const out = rule.validate(req);
            if (out) return out;
        }
        return next();
    };
}

function createBodyParserErrorMiddleware() {
    return (err, req, res, next) => {
        if (err && err.type === 'entity.too.large') {
            return sendApiError(res, req, 413, 'request payload too large', 'PAYLOAD_TOO_LARGE');
        }
        if (err instanceof SyntaxError && err.status === 400 && Object.prototype.hasOwnProperty.call(err, 'body')) {
            return sendApiError(res, req, 400, 'invalid JSON payload', 'INVALID_JSON');
        }
        return next(err);
    };
}

module.exports = {
    sendApiError,
    createCorrelationMiddleware,
    createRateLimitMiddleware,
    createMutationValidationMiddleware,
    createBodyParserErrorMiddleware
};
