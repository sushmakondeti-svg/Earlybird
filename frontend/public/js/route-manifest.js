/*
  Central frontend route contract.
  This is intentionally UI-agnostic and only governs access + navigation.
*/
(function () {
    const DEVELOPER_MODULES_KEY = 'EARLYBIRD_DEVELOPER_MODULES';
    const ROLE_HOME = {
        ADMIN: '/mastersheet.html',
        MARKETING: '/mastersheet.html',
        DELIVERY: '/delivery.html',
        DELIVERY_BOY: '/delivery.html',
        SUPPLIER: '/suppliers.html',
        CUSTOMER: '/customer.html',
        KIRANA: '/kirana.html',
        DEVELOPER: '',
        GUEST: '/'
    };

    const ROUTES = [
        { pageId: 'index', path: '/', public: true, allowedRoles: [] },
        { pageId: 'mastersheet', path: '/mastersheet.html', allowedRoles: ['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY'] },
        { pageId: 'mastersheet-neural-local', path: '/mastersheet-neural-local.html', allowedRoles: ['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY'] },
        { pageId: 'marketing', path: '/marketing.html', allowedRoles: ['ADMIN', 'MARKETING'] },
        { pageId: 'delivery', path: '/delivery.html', allowedRoles: ['ADMIN', 'DELIVERY', 'DELIVERY_BOY'] },
        { pageId: 'ops-chat', path: '/ops-chat.html', allowedRoles: ['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY'] },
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
        return String(role || '')
            .trim()
            .toUpperCase()
            .replace(/[\\s-]+/g, '_');
    }

    function getDeveloperModules() {
        try {
            const raw = window.localStorage.getItem(DEVELOPER_MODULES_KEY);
            const parsed = raw ? JSON.parse(raw) : [];
            if (!Array.isArray(parsed)) return [];
            return parsed.map((item) => String(item || '').trim().toLowerCase()).filter(Boolean);
        } catch (_e) {
            return [];
        }
    }

    function setDeveloperModules(modules) {
        const next = Array.isArray(modules)
            ? modules.map((item) => String(item || '').trim().toLowerCase()).filter(Boolean)
            : [];
        try {
            window.localStorage.setItem(DEVELOPER_MODULES_KEY, JSON.stringify(Array.from(new Set(next))));
        } catch (_e) {
            // ignore storage failures
        }
        return next;
    }

    function getHomeForRole(role) {
        const normalized = normalizeRole(role);
        if (Object.prototype.hasOwnProperty.call(ROLE_HOME, normalized)) {
            return ROLE_HOME[normalized];
        }
        return ROLE_HOME.GUEST;
    }

    function getRouteByPageId(pageId) {
        const key = String(pageId || '').trim().toLowerCase();
        return ROUTES.find((route) => String(route.pageId || '').toLowerCase() === key) || null;
    }

    function getRouteByPath(pathname) {
        const pathValue = String(pathname || '').trim();
        if (!pathValue || pathValue === '/') return getRouteByPageId('index');
        return ROUTES.find((route) => String(route.path || '').trim() === pathValue) || null;
    }

    function isDeveloperAllowed(pageId) {
        const key = String(pageId || '').trim().toLowerCase();
        if (!key || key === 'index') return true;
        return getDeveloperModules().includes(key);
    }

    function isRoleAllowed(pageId, role) {
        const route = getRouteByPageId(pageId);
        if (!route) return false;
        if (route.public) return true;
        const normalizedRole = normalizeRole(role);
        if (normalizedRole === 'DEVELOPER') {
            return isDeveloperAllowed(pageId);
        }
        const allowed = Array.isArray(route.allowedRoles) ? route.allowedRoles.map(normalizeRole) : [];
        if (!allowed.length) return true;
        return allowed.includes(normalizedRole);
    }

    function getAllowedRoles(pageId) {
        const route = getRouteByPageId(pageId);
        if (!route) return [];
        return Array.isArray(route.allowedRoles) ? route.allowedRoles.slice() : [];
    }

    const api = {
        ROLE_HOME,
        ROUTES,
        DEVELOPER_MODULES_KEY,
        normalizeRole,
        getHomeForRole,
        getRouteByPageId,
        getRouteByPath,
        getDeveloperModules,
        setDeveloperModules,
        isDeveloperAllowed,
        isRoleAllowed,
        getAllowedRoles
    };

    window.EarlyBirdRoutes = api;
})();


