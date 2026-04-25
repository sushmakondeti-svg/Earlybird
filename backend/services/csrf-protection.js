'use strict';

const crypto = require('crypto');

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function normalizeHost(value) {
    return String(value || '').trim().toLowerCase();
}

function hasTokenBasedAuth(req) {
    const auth = String(req.headers?.authorization || '');
    if (/^Bearer\s+/i.test(auth)) return true;
    if (String(req.headers?.['x-portal-token'] || '').trim()) return true;
    return false;
}

function hasBrowserSignals(req) {
    return Boolean(
        req.headers?.origin ||
        req.headers?.referer ||
        req.headers?.cookie
    );
}

function isSameOriginRequest(req) {
    const rawOrigin = String(req.headers?.origin || '').trim();
    if (!rawOrigin) return true;

    let originHost = '';
    try {
        originHost = normalizeHost(new URL(rawOrigin).host);
    } catch (_e) {
        return false;
    }

    const requestHost = normalizeHost(req.headers?.['x-forwarded-host'] || req.headers?.host);
    if (!originHost || !requestHost) return false;
    return originHost === requestHost;
}

function buildWindowedToken({ secret, actor, userAgent, windowSlot }) {
    const base = `${actor}|${userAgent}|${windowSlot}`;
    return crypto
        .createHmac('sha256', secret)
        .update(base)
        .digest('hex');
}

function createCsrfProtectionService(options = {}) {
    const hasConfiguredSecret = Boolean(
        options.secret ||
        process.env.EARLYBIRD_CSRF_SECRET ||
        process.env.PORTAL_SESSION_SECRET
    );
    const secret = String(
        options.secret ||
        process.env.EARLYBIRD_CSRF_SECRET ||
        process.env.PORTAL_SESSION_SECRET ||
        'earlybird_csrf_dev_secret'
    );
    if (String(process.env.NODE_ENV || '').toLowerCase() === 'production' && !hasConfiguredSecret) {
        throw new Error('EARLYBIRD_CSRF_SECRET or PORTAL_SESSION_SECRET is required in production');
    }
    const tokenWindowMinutes = Math.max(1, Number(
        options.tokenWindowMinutes ||
        process.env.EARLYBIRD_CSRF_WINDOW_MINUTES ||
        30
    ));
    const publicMutationAllowlist = Array.isArray(options.publicMutationAllowlist)
        ? options.publicMutationAllowlist
        : [];

    function buildCsrfToken(req, offsetWindow = 0) {
        const actor = String(req.user?.email || req.ip || 'anon').trim().toLowerCase();
        const userAgent = String(req.headers?.['user-agent'] || '').trim().toLowerCase();
        const slotMs = tokenWindowMinutes * 60 * 1000;
        const windowSlot = Math.floor(Date.now() / slotMs) + Number(offsetWindow || 0);
        return buildWindowedToken({
            secret,
            actor,
            userAgent,
            windowSlot
        });
    }

    function verifyCsrfToken(req, incomingToken) {
        const provided = String(incomingToken || '').trim();
        if (!provided) return false;
        const current = buildCsrfToken(req, 0);
        if (provided === current) return true;
        const previous = buildCsrfToken(req, -1);
        return provided === previous;
    }

    function shouldEnforce(req) {
        if (process.env.EARLYBIRD_ENABLE_CSRF === '0') return false;
        if (!String(req.path || '').startsWith('/api/')) return false;
        if (!MUTATING_METHODS.has(String(req.method || '').toUpperCase())) return false;
        if (publicMutationAllowlist.some((rule) => rule.test(req.path))) return false;
        if (hasTokenBasedAuth(req)) return false;
        if (!hasBrowserSignals(req)) return false;
        return true;
    }

    function csrfProtectionMiddleware(req, res, next) {
        if (!shouldEnforce(req)) return next();

        if (!isSameOriginRequest(req)) {
            return res.status(403).json({
                error: 'CSRF origin check failed',
                code: 'CSRF_ORIGIN_MISMATCH'
            });
        }

        const incomingToken =
            req.headers?.['x-csrf-token'] ||
            req.headers?.['x-xsrf-token'] ||
            req.body?._csrf ||
            '';

        if (!verifyCsrfToken(req, incomingToken)) {
            return res.status(403).json({
                error: 'Invalid or missing CSRF token',
                code: 'CSRF_TOKEN_INVALID'
            });
        }

        return next();
    }

    function csrfTokenHandler(req, res) {
        return res.json({
            csrfToken: buildCsrfToken(req, 0),
            expiresInMinutes: tokenWindowMinutes
        });
    }

    return {
        csrfProtectionMiddleware,
        csrfTokenHandler
    };
}

module.exports = {
    createCsrfProtectionService
};

