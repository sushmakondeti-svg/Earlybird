'use strict';

const ROLE_CACHE_TTL_MS = 5 * 60 * 1000;
const roleCache = new Map();

function parseJwt(token) {
    try {
        const base64Url = String(token || '').split('.')[1];
        if (!base64Url) return null;
        const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
        const jsonPayload = Buffer.from(base64, 'base64').toString('utf8');
        return JSON.parse(jsonPayload || '{}');
    } catch (_e) {
        return null;
    }
}

function normalizeRole(role) {
    return String(role || '')
        .trim()
        .toUpperCase()
        .replace(/[\s-]+/g, '_');
}

function isDeliveryRole(role) {
    const normalized = normalizeRole(role);
    return normalized === 'DELIVERY' || normalized === 'DELIVERY_BOY';
}

function readCachedRole(email) {
    const key = String(email || '').trim().toLowerCase();
    if (!key) return null;
    const entry = roleCache.get(key);
    if (!entry) return null;
    if ((Date.now() - entry.at) > ROLE_CACHE_TTL_MS) {
        roleCache.delete(key);
        return null;
    }
    return entry.role;
}

function writeCachedRole(email, role) {
    const key = String(email || '').trim().toLowerCase();
    const normalized = normalizeRole(role);
    if (!key || !normalized) return;
    roleCache.set(key, { at: Date.now(), role: normalized });
}

async function hydrateUserFromPayload(payload, db, options = {}) {
    if (!payload || !payload.email) return null;
    const normalizedEmail = String(payload.email || '').trim().toLowerCase();
    const activeParam = process.env.USE_POSTGRES === 'true' ? true : 1;
    const trustTokenRole = options.trustTokenRole === true;
    const user = {
        email: normalizedEmail,
        uid: payload.user_id || payload.sub || '',
        picture: payload.picture || '',
        name: payload.name || normalizedEmail.split('@')[0]
    };

    const tokenRole = normalizeRole(payload.role);

    const cachedRole = readCachedRole(user.email);
    if (cachedRole) {
        user.role = cachedRole;
        return user;
    }

    let row = null;
    if (db && typeof db.getAsync === 'function') {
        row = await db.getAsync('SELECT role FROM users WHERE lower(email) = ? AND active = ? LIMIT 1', [user.email, activeParam]);
    } else if (db && typeof db.prepare === 'function') {
        row = db.prepare('SELECT role FROM users WHERE lower(email) = ? AND active = ? LIMIT 1').get(user.email, activeParam);
    }
    user.role = normalizeRole(row && row.role) || (trustTokenRole ? tokenRole : '') || 'CUSTOMER';
    writeCachedRole(user.email, user.role);
    return user;
}

module.exports = {
    parseJwt,
    hydrateUserFromPayload,
    normalizeRole,
    isDeliveryRole
};

