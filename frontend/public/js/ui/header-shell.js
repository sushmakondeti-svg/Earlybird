(function () {
    function normalizeText(input) {
        return String(input || '').trim().toLowerCase();
    }

    function findHeaderActions() {
        return Array.from(document.querySelectorAll('.header-actions button, .header-actions a'));
    }

    function markHomeActions(role) {
        const actions = findHeaderActions();
        actions.forEach((node) => {
            const txt = normalizeText(node.textContent);
            if (txt !== 'home') return;
            node.setAttribute('data-home-link', '1');
            if (node.tagName === 'A') {
                const href = window.EarlyBirdPageActions
                    ? window.EarlyBirdPageActions.resolveHome(role)
                    : '/';
                node.setAttribute('href', href);
            } else {
                node.onclick = function (event) {
                    if (event) event.preventDefault();
                    if (window.EarlyBirdPageActions) {
                        window.EarlyBirdPageActions.goHome(role);
                    }
                };
            }
        });
    }

    function markSignOutActions() {
        const actions = findHeaderActions();
        actions.forEach((node) => {
            const txt = normalizeText(node.textContent);
            if (txt !== 'sign out' && txt !== 'logout') return;
            if (node.dataset.signoutBound === '1') return;
            node.dataset.signoutBound = '1';
            node.onclick = function (event) {
                if (event) event.preventDefault();
                if (window.EarlyBirdPageActions && typeof window.EarlyBirdPageActions.signOut === 'function') {
                    window.EarlyBirdPageActions.signOut();
                } else {
                    window.location.href = '/';
                }
            };
        });
    }

    function ensureLogoHome(role) {
        const logos = Array.from(document.querySelectorAll('.logo'));
        logos.forEach((logo) => {
            if (logo.closest('.login-card')) return;
            if (logo.dataset.routeHomeBound === '1') return;
            logo.dataset.routeHomeBound = '1';
            logo.style.cursor = 'pointer';
            logo.addEventListener('click', function (event) {
                if (event) event.preventDefault();
                if (window.EarlyBirdPageActions) {
                    window.EarlyBirdPageActions.goHome(role);
                }
            });
        });
    }

    function setUserInfoLabel(user, role) {
        const node = document.getElementById('userInfo');
        if (!node || !user) return;
        const base = String(user.email || user.displayName || '').trim();
        const roleLabel = String(role || '').trim();
        if (!base && !roleLabel) return;
        node.textContent = roleLabel ? (base + ' | ' + roleLabel) : base;
    }

    function mount(context) {
        const ctx = context || {};
        const role = String(ctx.role || '').trim();
        markHomeActions(role);
        markSignOutActions();
        ensureLogoHome(role);
        if (ctx.user) {
            setUserInfoLabel(ctx.user, role);
        }
        if (window.EarlyBirdNav && typeof window.EarlyBirdNav.refreshHomeTargets === 'function') {
            window.EarlyBirdNav.refreshHomeTargets();
        }
    }

    window.EarlyBirdHeaderShell = {
        mount
    };
})();
