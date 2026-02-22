(function () {
    function shouldUseMasterModules() {
        try {
            if (typeof window.USE_MASTER_MODULES === 'boolean') {
                return window.USE_MASTER_MODULES;
            }
            const raw = window.localStorage.getItem('USE_MASTER_MODULES');
            if (raw === '0' || raw === 'false') return false;
            if (raw === '1' || raw === 'true') return true;
        } catch (_e) {
            // ignore storage errors
        }
        return true;
    }

    async function initializeSession(options) {
        const opts = options || {};
        const pageId = String(opts.pageId || 'mastersheet').trim();

        let access = { ok: true, user: null, role: '', reason: 'NO_BOOTSTRAP' };
        if (window.EarlyBirdPageBootstrap && typeof window.EarlyBirdPageBootstrap.bootstrapPage === 'function') {
            access = await window.EarlyBirdPageBootstrap.bootstrapPage({
                pageId,
                requiredRoles: opts.requiredRoles || null,
                unauthenticatedRedirect: opts.unauthenticatedRedirect || '/',
                forbiddenRedirect: opts.forbiddenRedirect || ''
            });
            if (!access.ok) return access;
        } else if (window.Auth && typeof window.Auth.init === 'function') {
            const user = await window.Auth.init();
            if (!user) {
                window.location.href = opts.unauthenticatedRedirect || '/';
                return { ok: false, reason: 'UNAUTHENTICATED', user: null, role: '' };
            }
            access.user = user;
        }

        let role = String(access.role || '').trim().toUpperCase();
        if (!role && window.EarlyBirdMastersheetApi && typeof window.EarlyBirdMastersheetApi.resolveRole === 'function') {
            role = await window.EarlyBirdMastersheetApi.resolveRole();
        }
        access.role = role || '';
        access.ok = true;
        return access;
    }

    window.EarlyBirdMastersheetInit = {
        shouldUseMasterModules,
        initializeSession
    };
})();
