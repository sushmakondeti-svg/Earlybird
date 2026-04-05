(function () {
    function byId(id) {
        return document.getElementById(id);
    }

    function escText(value, escFn) {
        const text = value == null ? '' : String(value);
        if (typeof escFn === 'function') return escFn(text);
        return text;
    }

    function appendOption(node, value, label) {
        if (!node) return;
        node.innerHTML += '<option value="' + String(value || '') + '">' + String(label || '') + '</option>';
    }

    function populateMonthSelectors(options) {
        const opts = options || {};
        const monthSelId = opts.monthSelId || 'monthSel';
        const monthSel = byId(monthSelId);
        if (monthSel && monthSel.dataset.bootstrapMonths !== '1') {
            for (let i = 0; i < 12; i += 1) {
                const d = new Date();
                d.setMonth(d.getMonth() - i);
                const m = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
                appendOption(monthSel, m, m);
            }
            monthSel.dataset.bootstrapMonths = '1';
        }

        const nowMonth = new Date().toISOString().slice(0, 7);
        const prevMonth = typeof opts.getPreviousMonthString === 'function'
            ? opts.getPreviousMonthString()
            : nowMonth;

        const cmMonth = byId(opts.cmMonthId || 'cmMonth');
        if (cmMonth && !cmMonth.value) cmMonth.value = nowMonth;

        const reqAuditMonth = byId(opts.reqAuditMonthId || 'reqAuditMonth');
        if (reqAuditMonth && !reqAuditMonth.value) reqAuditMonth.value = prevMonth;

        const reqAuditLimit = byId(opts.reqAuditLimitId || 'reqAuditLimit');
        if (reqAuditLimit && !reqAuditLimit.value) reqAuditLimit.value = '500';

        const monthCtrlMonth = byId(opts.monthCtrlMonthId || 'monthCtrlMonth');
        if (monthCtrlMonth && !monthCtrlMonth.value) {
            monthCtrlMonth.value = monthSel && monthSel.value ? monthSel.value : prevMonth;
        }

        const monthCtrlAuditLimit = byId(opts.monthCtrlAuditLimitId || 'monthCtrlAuditLimit');
        if (monthCtrlAuditLimit && !monthCtrlAuditLimit.value) monthCtrlAuditLimit.value = '500';
    }

    function normalizeRole(role) {
        return String(role || '')
            .trim()
            .toUpperCase()
            .replace(/[\\s-]+/g, '_');
    }

    function isDeliveryRole(role) {
        const normalized = normalizeRole(role);
        return normalized === 'DELIVERY' || normalized === 'DELIVERY_BOY';
    }

    function applyUsers(users, options) {
        const opts = options || {};
        const state = opts.state || null;
        const escFn = opts.esc;
        const list = Array.isArray(users) ? users : [];
        if (state) {
            state.users = list;
        }

        const selectors = {
            dboySel: byId('dboySel'),
            ncDboy: byId('ncDboy'),
            ncMarket: byId('ncMarket'),
            trackUser: byId('trackUser'),
            trackMarketing: byId('trackMarketing'),
            reqDeliveryFilter: byId('reqDeliveryFilter'),
            reqMarketingFilter: byId('reqMarketingFilter'),
            cmBonusUser: byId('cmBonusUser')
        };

        list.forEach(function (user) {
            const email = String(user && user.email || '');
            const name = escText(user && (user.name || user.email) || '', escFn);
            const role = normalizeRole(user && user.role || '');

            if (isDeliveryRole(role)) {
                const deliveryOpt = '<option value="' + email + '">' + name + '</option>';
                if (selectors.dboySel) selectors.dboySel.innerHTML += deliveryOpt;
                if (selectors.ncDboy) selectors.ncDboy.innerHTML += deliveryOpt;
                if (selectors.trackUser) selectors.trackUser.innerHTML += deliveryOpt;
                if (selectors.reqDeliveryFilter) selectors.reqDeliveryFilter.innerHTML += deliveryOpt;
            }

            if (selectors.ncMarket) {
                selectors.ncMarket.innerHTML += '<option value="' + email + '">' + name + '</option>';
            }
            if (selectors.trackMarketing && role === 'MARKETING') {
                selectors.trackMarketing.innerHTML += '<option value="' + email + '">' + name + '</option>';
            }
            if (selectors.reqMarketingFilter && role === 'MARKETING') {
                selectors.reqMarketingFilter.innerHTML += '<option value="' + email + '">' + name + '</option>';
            }
            if (selectors.cmBonusUser && (role === 'MARKETING' || isDeliveryRole(role))) {
                selectors.cmBonusUser.innerHTML += '<option value="' + email + '">' + name + ' (' + role + ')</option>';
            }
        });
    }

    function applyProducts(products, options) {
        const opts = options || {};
        const escFn = opts.esc;
        const list = Array.isArray(products) ? products : [];

        const selectors = {
            productSel: byId('productSel'),
            ncProd: byId('ncProd'),
            trackProduct: byId('trackProduct'),
            reqProduct: byId('reqProduct')
        };

        list.forEach(function (product) {
            const productId = String(product && product.productId || '');
            const name = escText(product && product.name || '', escFn);
            const opt = '<option value="' + productId + '">' + name + '</option>';
            if (selectors.productSel) selectors.productSel.innerHTML += opt;
            if (selectors.ncProd) selectors.ncProd.innerHTML += opt;
            if (selectors.trackProduct) selectors.trackProduct.innerHTML += opt;
            if (selectors.reqProduct) selectors.reqProduct.innerHTML += opt;
        });
    }

    function applyBootstrapLookups(options) {
        const opts = options || {};
        const lookups = opts.lookups || {};
        const state = opts.state || null;
        const refreshAreaSelectors = opts.refreshAreaSelectors;
        const onError = typeof opts.onError === 'function' ? opts.onError : function (key, reason) {
            console.error(key + ' load error:', reason);
        };

        const areasResult = lookups.areasResult;
        const usersResult = lookups.usersResult;
        const productsResult = lookups.productsResult;

        if (areasResult && areasResult.status === 'fulfilled') {
            if (typeof refreshAreaSelectors === 'function') {
                refreshAreaSelectors(areasResult.value);
            }
        } else if (areasResult) {
            onError('Areas', areasResult.reason);
        }

        if (usersResult && usersResult.status === 'fulfilled') {
            applyUsers(usersResult.value, {
                state: state,
                esc: opts.esc
            });
        } else if (usersResult) {
            onError('Users', usersResult.reason);
        }

        if (productsResult && productsResult.status === 'fulfilled') {
            applyProducts(productsResult.value, {
                esc: opts.esc
            });
        } else if (productsResult) {
            onError('Products', productsResult.reason);
        }
    }

    function wireTabs(onOpen) {
        if (window.EarlyBirdMastersheetTabs && typeof window.EarlyBirdMastersheetTabs.wireTabs === 'function') {
            window.EarlyBirdMastersheetTabs.wireTabs('.tab[data-tab]', onOpen);
            return;
        }
        document.querySelectorAll('.tab[data-tab]').forEach(function (tab) {
            tab.addEventListener('click', function () {
                if (typeof onOpen === 'function') {
                    onOpen(tab.dataset.tab, tab);
                }
            });
        });
    }

    window.EarlyBirdMastersheetBootstrap = {
        populateMonthSelectors: populateMonthSelectors,
        applyBootstrapLookups: applyBootstrapLookups,
        wireTabs: wireTabs
    };
})();

