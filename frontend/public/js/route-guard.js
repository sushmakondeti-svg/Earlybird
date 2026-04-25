/*
  Centralized access guard helpers.
*/
(function () {
    const CACHE = {
        role: '',
        fetchedAt: 0
    };

    function getNow() {
        return Date.now();
    }

    function normalizeRole(role) {
        return window.EarlyBirdRoutes
            ? window.EarlyBirdRoutes.normalizeRole(role)
            : String(role || '').trim().toUpperCase();
    }

    function readRoleFromStorage() {
        try {
            return normalizeRole(window.localStorage.getItem('EARLYBIRD_LAST_ROLE'));
        } catch (_e) {
            return '';
        }
    }

    function persistRole(role) {
        const normalized = normalizeRole(role);
        if (!normalized) return;
        try {
            window.localStorage.setItem('EARLYBIRD_LAST_ROLE', normalized);
        } catch (_e) {
            // ignore
        }
        CACHE.role = normalized;
        CACHE.fetchedAt = getNow();
        if (window.EarlyBirdNav && typeof window.EarlyBirdNav.setRole === 'function') {
            window.EarlyBirdNav.setRole(normalized);
        }
    }

    async function detectRoleFromApi() {
        if (!window.API || typeof window.API.getMyRole !== 'function') return '';
        if (!window.API.token) return '';
        try {
            const sessionRole = typeof window.API.getSessionInfo === 'function'
                ? String((await window.API.getSessionInfo())?.role || '').trim()
                : '';
            if (sessionRole) return normalizeRole(sessionRole);
        } catch (_e) {
            if (_e && Number(_e.status) === 401) return '';
            // ignore session failures
        }

        try {
            const role = await window.API.getMyRole();
            return normalizeRole(role);
        } catch (_e) {
            return '';
        }
    }

    async function getCurrentRole(options) {
        const opts = options || {};
        const maxAgeMs = Number(opts.maxAgeMs || 45 * 1000);
        const now = getNow();

        if (!opts.force && CACHE.role && now - CACHE.fetchedAt < maxAgeMs) {
            return CACHE.role;
        }

        const hasToken = Boolean(window.API && window.API.token);
        const stored = readRoleFromStorage();
        const detected = hasToken ? await detectRoleFromApi() : '';
        if (detected) {
            persistRole(detected);
            return detected;
        }
        if (!opts.force && stored && !hasToken) {
            CACHE.role = stored;
            CACHE.fetchedAt = now;
            return stored;
        }
        return stored || '';
    }

    function resolveFallback(targetRole, fallbackPath) {
        if (fallbackPath) return fallbackPath;
        if (window.EarlyBirdRoutes && typeof window.EarlyBirdRoutes.getHomeForRole === 'function') {
            return window.EarlyBirdRoutes.getHomeForRole(targetRole);
        }
        return '/';
    }

    function shouldUseRouteGuard() {
        try {
            const globalFlag = window.USE_ROUTE_GUARD;
            if (typeof globalFlag === 'boolean') return globalFlag;
            const localFlag = window.localStorage.getItem('USE_ROUTE_GUARD');
            if (localFlag === '0' || localFlag === 'false') return false;
            if (localFlag === '1' || localFlag === 'true') return true;
        } catch (_e) {
            // ignore
        }
        return true;
    }

    async function evaluateAccess(options) {
        const opts = options || {};
        const pageId = String(opts.pageId || '').trim();
        const allowUnauthenticated = Boolean(opts.allowUnauthenticated);

        let user = null;
        if (window.Auth && typeof window.Auth.init === 'function') {
            user = await window.Auth.init();
        }

        if (!user && !allowUnauthenticated) {
            return {
                ok: false,
                reason: 'UNAUTHENTICATED',
                redirectTo: opts.unauthenticatedRedirect || '/',
                user: null,
                role: ''
            };
        }

        if (!user && allowUnauthenticated) {
            return {
                ok: true,
                reason: 'PUBLIC',
                redirectTo: '',
                user: null,
                role: ''
            };
        }

        const role = await getCurrentRole({ force: Boolean(opts.forceRoleRefresh) });
        if (role) persistRole(role);

        let allowed = true;
        if (window.EarlyBirdRoutes && pageId) {
            allowed = window.EarlyBirdRoutes.isRoleAllowed(pageId, role);
        }
        if (Array.isArray(opts.requiredRoles) && opts.requiredRoles.length) {
            const expected = opts.requiredRoles.map(normalizeRole);
            allowed = expected.includes(normalizeRole(role));
        }

        if (!allowed) {
            const redirectTo = resolveFallback(role, opts.forbiddenRedirect);
            return {
                ok: false,
                reason: 'FORBIDDEN',
                redirectTo,
                user,
                role
            };
        }

        return {
            ok: true,
            reason: 'ALLOWED',
            redirectTo: '',
            user,
            role
        };
    }

    function redirect(redirectTo) {
        if (!redirectTo) return;
        if (window.location.pathname === redirectTo) return;
        window.location.href = redirectTo;
    }

    const api = {
        shouldUseRouteGuard,
        normalizeRole,
        getCurrentRole,
        evaluateAccess,
        redirect
    };

    window.EarlyBirdRouteGuard = api;
})();
