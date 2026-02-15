'use strict';

function normalizeTenantId(input) {
    const value = String(input || '').trim();
    if (!value) return '';
    return value.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 64);
}

function createTenantContextService() {
    const defaultTenantId = normalizeTenantId(process.env.EARLYBIRD_DEFAULT_TENANT || 'CITY_DEFAULT') || 'CITY_DEFAULT';
    const configuredAllowed = String(process.env.EARLYBIRD_ALLOWED_TENANTS || '')
        .split(',')
        .map((v) => normalizeTenantId(v))
        .filter(Boolean);
    const allowedTenantIds = new Set(configuredAllowed.length ? configuredAllowed : [defaultTenantId]);
    allowedTenantIds.add(defaultTenantId);

    const enforceHeader = process.env.EARLYBIRD_ENFORCE_TENANT_HEADER === '1';

    function resolveTenantFromRequest(req) {
        const headerTenant = normalizeTenantId(req.headers['x-tenant-id']);
        const queryTenant = normalizeTenantId(req.query?.tenantId);
        const tenantId = headerTenant || queryTenant || (enforceHeader ? '' : defaultTenantId);
        if (!tenantId) {
            return {
                ok: false,
                statusCode: 400,
                error: 'tenantId is required'
            };
        }
        if (!allowedTenantIds.has(tenantId)) {
            return {
                ok: false,
                statusCode: 403,
                error: 'Unauthorized tenant'
            };
        }
        return { ok: true, tenantId };
    }

    function attachTenantContext(req, res, next) {
        const resolved = resolveTenantFromRequest(req);
        if (!resolved.ok) {
            return res.status(resolved.statusCode).json({
                error: resolved.error,
                code: 'TENANT_ACCESS_DENIED'
            });
        }
        req.tenantId = resolved.tenantId;
        next();
    }

    return {
        defaultTenantId,
        allowedTenantIds: Array.from(allowedTenantIds),
        attachTenantContext,
        resolveTenantFromRequest
    };
}

module.exports = {
    createTenantContextService
};

