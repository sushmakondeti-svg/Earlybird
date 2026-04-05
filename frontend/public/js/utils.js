/* Shared UI utilities + role-aware home navigation */

function $(id) {
    if (id === null || id === undefined) return null;
    if (typeof id !== 'string') return id;
    const key = id.trim().replace(/^#/, '');
    return key ? document.getElementById(key) : null;
}

function esc(value) {
    const div = document.createElement('div');
    div.textContent = value || '';
    return div.innerHTML;
}

function fmt(value) {
    return (Number(value) || 0).toLocaleString('en-IN');
}

function sn(email) {
    return email ? email.split('@')[0].split('.')[0] : '';
}

function toast(message, type) {
    const root = $('toasts');
    if (!root) return;
    const node = document.createElement('div');
    node.className = `tt ${type || 'in'}`;
    node.textContent = message;
    root.appendChild(node);
    setTimeout(() => node.remove(), 4000);
}

function confirmAction(message, onYes) {
    if (window.confirm(message)) onYes();
}

function navigateTo(page) {
    window.location.href = `/${page}.html`;
}

const EarlyBirdNav = (() => {
    const ROLE_KEY = 'EARLYBIRD_LAST_ROLE';
    let brandingPromise = null;
    const ROLE_HOME = {
        ADMIN: '/mastersheet.html',
        MARKETING: '/mastersheet.html',
        DELIVERY: '/delivery.html',
        DELIVERY_BOY: '/delivery.html',
        SUPPLIER: '/suppliers.html',
        CUSTOMER: '/customer.html',
        GUEST: '/'
    };

    function normalizeRole(role) {
        return String(role || '')
            .trim()
            .toUpperCase()
            .replace(/[\\s-]+/g, '_');
    }

    function getRole() {
        try {
            return normalizeRole(window.localStorage.getItem(ROLE_KEY));
        } catch (_error) {
            return '';
        }
    }

    function setRole(role) {
        const normalized = normalizeRole(role);
        if (!normalized) return '';
        try {
            window.localStorage.setItem(ROLE_KEY, normalized);
        } catch (_error) {
            // ignore storage failures
        }
        refreshHomeTargets();
        return normalized;
    }

    function clearRole() {
        try {
            window.localStorage.removeItem(ROLE_KEY);
        } catch (_error) {
            // ignore storage failures
        }
        refreshHomeTargets();
    }

    function getHome(role) {
        const normalized = normalizeRole(role) || getRole();
        return ROLE_HOME[normalized] || '/';
    }

    function goHome(role) {
        window.location.href = getHome(role);
    }

    function extractSectionLabel(logo) {
        if (!logo) return '';
        const node = logo.querySelector('span, em, small');
        if (node) {
            const value = String(node.textContent || '').trim();
            if (value) return value;
        }

        const full = String(logo.textContent || '').trim();
        if (!full) return '';
        const cleaned = full
            .replace(/EarlyBird/ig, '')
            .replace(/[^\w\s/&-]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        return cleaned;
    }

    function bindHomeClick(node) {
        if (!node || node.dataset.homeBound === '1') return;
        node.dataset.homeBound = '1';
        node.addEventListener('click', (event) => {
            event.preventDefault();
            goHome();
        });
    }

    async function getBranding() {
        if (!brandingPromise) {
            brandingPromise = (async () => {
                try {
                    if (!window.API || typeof window.API.getBrandingConfig !== 'function') {
                        throw new Error('Branding API unavailable');
                    }
                    const out = await window.API.getBrandingConfig();
                    return {
                        brandName: String(out?.brandName || 'EarlyBird').trim() || 'EarlyBird',
                        logoUrl: String(out?.logoUrl || '/img/earlybird-logo.svg').trim() || '/img/earlybird-logo.svg',
                        iconUrl: String(out?.iconUrl || out?.logoUrl || '/img/earlybird-logo.svg').trim() || '/img/earlybird-logo.svg'
                    };
                } catch (_error) {
                    return {
                        brandName: 'EarlyBird',
                        logoUrl: '/img/earlybird-logo.svg',
                        iconUrl: '/img/earlybird-logo.svg'
                    };
                }
            })();
        }
        return brandingPromise;
    }

    function decorateLogo(logo) {
        if (!logo || logo.dataset.logoBound === '1') return;
        const sectionLabel = extractSectionLabel(logo);

        logo.textContent = '';
        const icon = document.createElement('img');
        icon.src = '/img/earlybird-logo.svg';
        icon.alt = 'EarlyBird';
        icon.className = 'eb-logo-icon';

        const text = document.createElement('span');
        text.className = 'eb-logo-text';
        text.textContent = 'EarlyBird';

        logo.appendChild(icon);
        logo.appendChild(text);

        if (sectionLabel) {
            const sub = document.createElement('span');
            sub.textContent = sectionLabel;
            logo.appendChild(sub);
        }

        logo.classList.add('eb-brand-link');
        logo.setAttribute('role', 'button');
        logo.setAttribute('tabindex', '0');
        logo.setAttribute('aria-label', 'Go to home');
        bindHomeClick(logo);
        logo.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                goHome();
            }
        });
        logo.dataset.logoBound = '1';
        getBranding().then((branding) => {
            if (!logo || !logo.isConnected) return;
            icon.src = branding.logoUrl;
            icon.alt = branding.brandName;
            text.textContent = branding.brandName;
        }).catch(() => {});
    }

    function refreshBranding() {
        brandingPromise = null;
        refreshHomeTargets();
    }

    function refreshHomeTargets() {
        const target = getHome();

        document.querySelectorAll('.logo').forEach((logo) => {
            if (logo.closest('.login-card')) return;
            decorateLogo(logo);
        });

        document.querySelectorAll('.header-actions button, .header-actions a, [data-home-link="1"]').forEach((node) => {
            const text = String(node.textContent || '').trim().toLowerCase();
            const href = String(node.getAttribute('href') || '');
            if (text === 'home' || href === '/' || href === '/index.html') {
                if (node.tagName === 'A') {
                    node.setAttribute('href', target);
                }
                bindHomeClick(node);
            }
        });
    }

    return {
        setRole,
        clearRole,
        getRole,
        getHome,
        goHome,
        refreshHomeTargets,
        getBranding,
        refreshBranding
    };
})();

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        EarlyBirdNav.refreshHomeTargets();
    });
} else {
    EarlyBirdNav.refreshHomeTargets();
}

const EarlyBirdPwa = (() => {
    let deferredInstallPrompt = null;

    function ensureMetaByName(name, content) {
        if (!name || !content || typeof document === 'undefined') return;
        let node = document.querySelector(`meta[name="${name}"]`);
        if (!node) {
            node = document.createElement('meta');
            node.setAttribute('name', name);
            document.head.appendChild(node);
        }
        node.setAttribute('content', content);
    }

    function ensureManifestLink() {
        if (typeof document === 'undefined') return;
        let link = document.querySelector('link[rel="manifest"]');
        if (!link) {
            link = document.createElement('link');
            link.setAttribute('rel', 'manifest');
            document.head.appendChild(link);
        }
        link.setAttribute('href', '/manifest.webmanifest');
    }

    function ensureAppleTouchIcon() {
        if (typeof document === 'undefined') return;
        let link = document.querySelector('link[rel="apple-touch-icon"]');
        if (!link) {
            link = document.createElement('link');
            link.setAttribute('rel', 'apple-touch-icon');
            document.head.appendChild(link);
        }
        link.setAttribute('href', '/img/earlybird-logo.svg');
    }

    function registerServiceWorker() {
        if (typeof window === 'undefined') return;
        if (!('serviceWorker' in navigator)) return;
        const hostname = String(window.location.hostname || '').toLowerCase();
        const isLocalHost = hostname === 'localhost' || hostname === '127.0.0.1';
        if (isLocalHost) {
            // Local dev should not spend every refresh unregistering service workers and deleting caches.
            return;
        }
        if (!window.isSecureContext) return;
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
        });
    }

    function wireInstallEvents() {
        if (typeof window === 'undefined') return;
        window.addEventListener('beforeinstallprompt', (event) => {
            deferredInstallPrompt = event;
            window.dispatchEvent(new CustomEvent('earlybird:pwa-install-available'));
        });
        window.addEventListener('appinstalled', () => {
            deferredInstallPrompt = null;
            window.dispatchEvent(new CustomEvent('earlybird:pwa-installed'));
        });
    }

    async function promptInstall() {
        if (!deferredInstallPrompt) return { ok: false, outcome: 'unavailable' };
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice.catch(() => ({ outcome: 'dismissed' }));
        if (choice?.outcome === 'accepted') deferredInstallPrompt = null;
        return { ok: choice?.outcome === 'accepted', outcome: choice?.outcome || 'dismissed' };
    }

    function init() {
        if (typeof document === 'undefined') return;
        ensureManifestLink();
        ensureAppleTouchIcon();
        ensureMetaByName('theme-color', '#0f172a');
        ensureMetaByName('mobile-web-app-capable', 'yes');
        ensureMetaByName('apple-mobile-web-app-capable', 'yes');
        ensureMetaByName('apple-mobile-web-app-status-bar-style', 'black-translucent');
        registerServiceWorker();
        wireInstallEvents();
    }

    return {
        init,
        promptInstall
    };
})();

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        EarlyBirdPwa.init();
    });
} else {
    EarlyBirdPwa.init();
}

window.$ = $;
window.esc = esc;
window.fmt = fmt;
window.sn = sn;
window.toast = toast;
window.confirmAction = confirmAction;
window.navigateTo = navigateTo;
window.EarlyBirdNav = EarlyBirdNav;
window.EarlyBirdPwa = EarlyBirdPwa;

