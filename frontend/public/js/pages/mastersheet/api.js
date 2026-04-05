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

    function loadBootstrapLookups(options = {}) {
        if (!window.API) {
            return Promise.resolve({
                areasResult: { status: 'rejected', reason: new Error('API missing') },
                usersResult: { status: 'rejected', reason: new Error('API missing') },
                productsResult: { status: 'rejected', reason: new Error('API missing') }
            });
        }
        return window.API.getAdminBoot({ month: options.month }).then((boot) => {
            const payload = boot || {};
            return {
                areasResult: payload.areasResult || { status: 'fulfilled', value: Array.isArray(payload.areas) ? payload.areas : [] },
                usersResult: payload.usersResult || { status: 'fulfilled', value: Array.isArray(payload.users) ? payload.users : [] },
                productsResult: payload.productsResult || { status: 'fulfilled', value: Array.isArray(payload.products) ? payload.products : [] }
            };
        }).catch(() => {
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
        });
    }

    window.EarlyBirdMastersheetApi = {
        resolveRole,
        loadBootstrapLookups
    };
})();
