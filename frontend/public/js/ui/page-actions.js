(function () {
    function resolveHome(role) {
        if (window.EarlyBirdRoutes && typeof window.EarlyBirdRoutes.getHomeForRole === 'function') {
            return window.EarlyBirdRoutes.getHomeForRole(role);
        }
        return '/';
    }

    function goHome(role) {
        window.location.href = resolveHome(role);
    }

    function safeNavigate(path) {
        const target = String(path || '').trim();
        if (!target) return;
        window.location.href = target;
    }

    function signOut() {
        if (window.Auth && typeof window.Auth.signOut === 'function') {
            return window.Auth.signOut().catch(function (_e) {
                safeNavigate('/');
            });
        }
        safeNavigate('/');
        return Promise.resolve();
    }

    window.EarlyBirdPageActions = {
        resolveHome,
        goHome,
        safeNavigate,
        signOut
    };
})();
