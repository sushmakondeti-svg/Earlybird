'use strict';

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

function hydrateUserFromPayload(payload, db) {
    if (!payload || !payload.email) return null;
    const user = {
        email: payload.email,
        uid: payload.user_id || payload.sub || '',
        picture: payload.picture || '',
        name: payload.name || String(payload.email).split('@')[0]
    };

    const tokenRole = typeof payload.role === 'string' ? payload.role.toUpperCase() : '';
    if (tokenRole) {
        user.role = tokenRole;
    } else {
        const u = db.prepare('SELECT role FROM users WHERE email = ? AND active = 1').get(user.email);
        user.role = (u && u.role) ? String(u.role).toUpperCase() : 'CUSTOMER';
    }
    return user;
}

module.exports = {
    parseJwt,
    hydrateUserFromPayload
};
