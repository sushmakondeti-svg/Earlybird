(function () {
    async function bootstrapPage(options) {
        const opts = options || {};
        const pageId = String(opts.pageId || '').trim();

        if (!window.EarlyBirdRouteGuard) {
            // If route guard failed to load, only allow the index/login page
            const currentPath = window.location.pathname;
            if (currentPath !== '/' && currentPath !== '/index.html') {
                console.error('[SEC] Route guard failed to load — denying access for safety.');
                window.location.replace('/');
                return { ok: false, user: null, role: '', reason: 'NO_GUARD_DENY' };
            }
            const user = (window.Auth && typeof window.Auth.init === 'function')
                ? await window.Auth.init()
                : null;
            return { ok: true, user, role: '', reason: 'NO_GUARD_INDEX' };
        }

        const guardEnabled = window.EarlyBirdRouteGuard.shouldUseRouteGuard();
        if (!guardEnabled) {
            const user = (window.Auth && typeof window.Auth.init === 'function')
                ? await window.Auth.init()
                : null;
            const role = await window.EarlyBirdRouteGuard.getCurrentRole({ force: true });
            return { ok: true, user, role, reason: 'GUARD_DISABLED' };
        }

        const access = await window.EarlyBirdRouteGuard.evaluateAccess({
            pageId,
            allowUnauthenticated: Boolean(opts.allowUnauthenticated),
            requiredRoles: Array.isArray(opts.requiredRoles) ? opts.requiredRoles : null,
            forceRoleRefresh: Boolean(opts.forceRoleRefresh),
            unauthenticatedRedirect: opts.unauthenticatedRedirect || '/',
            forbiddenRedirect: opts.forbiddenRedirect || ''
        });

        if (!access.ok) {
            window.EarlyBirdRouteGuard.redirect(access.redirectTo);
            return access;
        }

        if (window.EarlyBirdHeaderShell && typeof window.EarlyBirdHeaderShell.mount === 'function') {
            window.EarlyBirdHeaderShell.mount({ user: access.user, role: access.role, pageId });
        }

        return access;
    }

    window.EarlyBirdPageBootstrap = {
        bootstrapPage
    };
})();

