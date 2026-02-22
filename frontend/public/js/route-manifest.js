/*
  Central frontend route contract.
  This is intentionally UI-agnostic and only governs access + navigation.
*/
(function () {
    const ROLE_HOME = {
        ADMIN: '/mastersheet.html',
        MARKETING: '/mastersheet.html',
        DELIVERY: '/delivery.html',
        DELIVERY_BOY: '/delivery.html',
        SUPPLIER: '/suppliers.html',
        CUSTOMER: '/customer.html',
        KIRANA: '/kirana.html',
        GUEST: '/'
    };

    const ROUTES = [
        { pageId: 'index', path: '/', public: true, allowedRoles: [] },
        { pageId: 'mastersheet', path: '/mastersheet.html', allowedRoles: ['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY'] },
        { pageId: 'mastersheet-neural-local', path: '/mastersheet-neural-local.html', allowedRoles: ['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY'] },
        { pageId: 'marketing', path: '/marketing.html', allowedRoles: ['ADMIN', 'MARKETING'] },
        { pageId: 'delivery', path: '/delivery.html', allowedRoles: ['ADMIN', 'DELIVERY', 'DELIVERY_BOY'] },
        { pageId: 'customer', path: '/customer.html', allowedRoles: ['CUSTOMER', 'ADMIN', 'MARKETING'] },
        { pageId: 'routes', path: '/routes.html', allowedRoles: ['ADMIN', 'MARKETING'] },
        { pageId: 'suppliers', path: '/suppliers.html', allowedRoles: ['ADMIN', 'SUPPLIER'] },
        { pageId: 'kirana', path: '/kirana.html', allowedRoles: ['ADMIN', 'SUPPLIER', 'KIRANA'] },
        { pageId: 'whatsapp', path: '/whatsapp.html', allowedRoles: ['ADMIN', 'MARKETING'] },
        { pageId: 'qr-billing', path: '/qr-billing.html', allowedRoles: ['ADMIN', 'MARKETING'] },
        { pageId: 'reconciliation', path: '/reconciliation.html', allowedRoles: ['ADMIN', 'MARKETING'] },
        { pageId: 'smart-import', path: '/smart-import.html', allowedRoles: ['ADMIN', 'MARKETING'] },
        { pageId: 'import-export', path: '/import-export.html', allowedRoles: ['ADMIN'] },
        { pageId: 'alerts', path: '/alerts.html', allowedRoles: ['ADMIN', 'MARKETING'] },
        { pageId: 'analytics', path: '/analytics.html', allowedRoles: ['ADMIN', 'MARKETING'] },
        { pageId: 'attendance', path: '/attendance.html', allowedRoles: ['ADMIN'] },
        { pageId: 'backup', path: '/backup.html', allowedRoles: ['ADMIN'] },
        { pageId: 'admin-monitor', path: '/admin-monitor.html', allowedRoles: ['ADMIN'] }
    ];

    function normalizeRole(role) {
        return String(role || '').trim().toUpperCase();
    }

    function getHomeForRole(role) {
        const normalized = normalizeRole(role);
        return ROLE_HOME[normalized] || ROLE_HOME.GUEST;
    }

    function getRouteByPageId(pageId) {
        const key = String(pageId || '').trim().toLowerCase();
        return ROUTES.find((route) => String(route.pageId || '').toLowerCase() === key) || null;
    }

    function getRouteByPath(pathname) {
        const path = String(pathname || '').trim();
        if (!path || path === '/') return getRouteByPageId('index');
        return ROUTES.find((route) => String(route.path || '').trim() === path) || null;
    }

    function isRoleAllowed(pageId, role) {
        const route = getRouteByPageId(pageId);
        if (!route) return false; // Deny access to unregistered pages by default
        if (route.public) return true;
        const allowed = Array.isArray(route.allowedRoles) ? route.allowedRoles.map(normalizeRole) : [];
        if (!allowed.length) return true;
        return allowed.includes(normalizeRole(role));
    }

    function getAllowedRoles(pageId) {
        const route = getRouteByPageId(pageId);
        if (!route) return [];
        return Array.isArray(route.allowedRoles) ? route.allowedRoles.slice() : [];
    }

    const api = {
        ROLE_HOME,
        ROUTES,
        normalizeRole,
        getHomeForRole,
        getRouteByPageId,
        getRouteByPath,
        isRoleAllowed,
        getAllowedRoles
    };

    window.EarlyBirdRoutes = api;
})();
