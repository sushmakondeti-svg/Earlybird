(function () {
    async function resolveRole() {
        try {
            if (window.EarlyBirdRouteGuard && typeof window.EarlyBirdRouteGuard.getCurrentRole === 'function') {
                const role = await window.EarlyBirdRouteGuard.getCurrentRole();
                if (role) return role;
            }
        } catch (_e) {
            // ignore guard failures and continue with direct API fallback
        }
        if (window.API && typeof window.API.getMyRole === 'function') {
            try {
                return String(await window.API.getMyRole() || '').trim().toUpperCase();
            } catch (_e) {
                return '';
            }
        }
        return '';
    }

    function loadBootstrapLookups() {
        if (!window.API) {
            return Promise.resolve({
                areasResult: { status: 'rejected', reason: new Error('API missing') },
                usersResult: { status: 'rejected', reason: new Error('API missing') },
                productsResult: { status: 'rejected', reason: new Error('API missing') }
            });
        }
        return Promise.allSettled([
            window.API.getAreas(),
            window.API.getUsers(),
            window.API.getProducts()
        ]).then((results) => {
            return {
                areasResult: results[0],
                usersResult: results[1],
                productsResult: results[2]
            };
        });
    }

    window.EarlyBirdMastersheetApi = {
        resolveRole,
        loadBootstrapLookups
    };
})();
