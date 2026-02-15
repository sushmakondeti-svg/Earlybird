'use strict';

function createResponseCacheService(options = {}) {
    const enabled = options.enabled !== false;
    const defaultTtlMs = Math.max(1000, Number(options.defaultTtlMs || 15000));
    const maxEntries = Math.max(50, Number(options.maxEntries || 500));
    const pathRules = Array.isArray(options.pathRules) ? options.pathRules : [];

    const cache = new Map();
    const stats = {
        hits: 0,
        misses: 0,
        bypasses: 0,
        stores: 0,
        evictions: 0,
        invalidations: 0,
        lastInvalidatedAt: null,
        lastInvalidationReason: null
    };

    function asUtcIso(ts) {
        return new Date(ts || Date.now()).toISOString();
    }

    function normalizeQuery(query = {}) {
        const keys = Object.keys(query)
            .filter((key) => key !== 'noCache')
            .sort();
        if (!keys.length) return '';
        return keys.map((key) => {
            const value = query[key];
            if (Array.isArray(value)) {
                return `${key}=${value.map((v) => String(v)).sort().join(',')}`;
            }
            return `${key}=${String(value)}`;
        }).join('&');
    }

    function cacheKeyForRequest(req) {
        const tenantId = String(req.tenantId || 'CITY_DEFAULT');
        const role = String(req.user?.role || 'GUEST');
        const identity = String(req.user?.email || req.user?.mobile || '');
        const query = normalizeQuery(req.query || {});
        return [
            req.method,
            String(req.path || ''),
            query,
            tenantId,
            role,
            identity
        ].join('|');
    }

    function ttlForPath(pathname) {
        const path = String(pathname || '');
        for (const rule of pathRules) {
            if (!rule || !(rule.pathRegex instanceof RegExp)) continue;
            if (!rule.pathRegex.test(path)) continue;
            const ttl = Number(rule.ttlMs || defaultTtlMs);
            return Number.isFinite(ttl) && ttl > 0 ? ttl : defaultTtlMs;
        }
        return 0;
    }

    function isNoCacheRequested(req) {
        const raw = String(req.query?.noCache || '').trim().toLowerCase();
        return raw === '1' || raw === 'true' || raw === 'yes';
    }

    function pruneExpired(now = Date.now()) {
        for (const [key, entry] of cache.entries()) {
            if (!entry || Number(entry.expiresAt || 0) <= now) {
                cache.delete(key);
            }
        }
    }

    function evictIfNeeded() {
        while (cache.size > maxEntries) {
            const oldestKey = cache.keys().next().value;
            if (!oldestKey) break;
            cache.delete(oldestKey);
            stats.evictions += 1;
        }
    }

    function storeCacheEntry(key, ttlMs, statusCode, payload) {
        const now = Date.now();
        pruneExpired(now);
        cache.set(key, {
            statusCode: Number(statusCode || 200),
            payload,
            createdAt: now,
            expiresAt: now + ttlMs
        });
        stats.stores += 1;
        evictIfNeeded();
    }

    function clear(reason = 'manual') {
        const cleared = cache.size;
        cache.clear();
        stats.invalidations += 1;
        stats.lastInvalidatedAt = asUtcIso();
        stats.lastInvalidationReason = String(reason || 'manual');
        return {
            success: true,
            cleared,
            reason: stats.lastInvalidationReason
        };
    }

    function getStats() {
        return {
            enabled,
            entries: cache.size,
            maxEntries,
            defaultTtlMs,
            pathRules: pathRules.map((rule) => ({
                pattern: String(rule.pathRegex),
                ttlMs: Number(rule.ttlMs || defaultTtlMs)
            })),
            ...stats
        };
    }

    function readMiddleware(req, res, next) {
        if (!enabled) return next();
        if (String(req.method || '').toUpperCase() !== 'GET') return next();
        if (!String(req.path || '').startsWith('/api/')) return next();

        const ttlMs = ttlForPath(req.path);
        if (ttlMs <= 0) return next();
        if (isNoCacheRequested(req)) {
            stats.bypasses += 1;
            res.setHeader('X-Cache', 'BYPASS');
            return next();
        }

        const key = cacheKeyForRequest(req);
        const now = Date.now();
        const cached = cache.get(key);
        if (cached && Number(cached.expiresAt || 0) > now) {
            stats.hits += 1;
            res.setHeader('X-Cache', 'HIT');
            res.status(cached.statusCode || 200);
            return res.json(cached.payload);
        }
        if (cached) cache.delete(key);

        stats.misses += 1;
        res.setHeader('X-Cache', 'MISS');
        const originalJson = res.json.bind(res);
        res.json = (body) => {
            const statusCode = Number(res.statusCode || 200);
            if (statusCode >= 200 && statusCode < 300 && body !== undefined) {
                storeCacheEntry(key, ttlMs, statusCode, body);
            }
            return originalJson(body);
        };
        return next();
    }

    function invalidateOnMutationMiddleware(req, res, next) {
        if (!enabled) return next();
        const method = String(req.method || '').toUpperCase();
        if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return next();
        if (!String(req.path || '').startsWith('/api/')) return next();

        res.on('finish', () => {
            if (res.statusCode >= 200 && res.statusCode < 400 && cache.size > 0) {
                clear(`${method} ${req.path}`);
            }
        });
        next();
    }

    return {
        readMiddleware,
        invalidateOnMutationMiddleware,
        getStats,
        clear
    };
}

module.exports = {
    createResponseCacheService
};
