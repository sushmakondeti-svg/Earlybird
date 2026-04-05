/* Ã¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢Â
   EARLYBIRD Ã¢â‚¬â€ API CLIENT
   Replaces google.script.run with fetch() calls
   Ã¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢Â */

function downloadTextAsFile(text, filename, mimeType) {
    const blob = new Blob([String(text || '')], { type: mimeType || 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'download.txt';
    a.click();
    URL.revokeObjectURL(url);
}
if (typeof window !== 'undefined') {
    window.EarlyBirdDownloadTextAsFile = downloadTextAsFile;
}

/* Loading state tracker Ã¢â‚¬â€ shows a subtle overlay during in-flight requests */
(function initApiLoadingState() {
    let _activeRequests = 0;
    function _setLoading(on) {
        _activeRequests += on ? 1 : -1;
        if (_activeRequests < 0) _activeRequests = 0;
        const isLoading = _activeRequests > 0;
        document.body.classList.toggle('eb-api-loading', isLoading);
        let overlay = document.getElementById('eb-loading-overlay');
        if (isLoading && !overlay) {
            overlay = document.createElement('div');
            overlay.id = 'eb-loading-overlay';
            overlay.style.cssText = [
                'position:fixed', 'top:0', 'left:0', 'right:0', 'height:3px',
                'background:linear-gradient(90deg,#3b82f6,#06b6d4)', 'z-index:99999',
                'animation:eb-loading-bar 1.2s ease-in-out infinite', 'opacity:0.85'
            ].join(';');
            if (!document.getElementById('eb-loading-style')) {
                const style = document.createElement('style');
                style.id = 'eb-loading-style';
                style.textContent = '@keyframes eb-loading-bar{0%{transform:scaleX(0);transform-origin:left}50%{transform:scaleX(0.7);transform-origin:left}100%{transform:scaleX(1);transform-origin:left;opacity:0}}';
                document.head.appendChild(style);
            }
            document.body.appendChild(overlay);
        } else if (!isLoading && overlay) {
            overlay.remove();
        }
    }
    window._ebSetApiLoading = _setLoading;
})();

const API = {
    // UPDATED: Point to Cloud Run backend URL if in production
    baseUrl: (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
        ? ('http://' + window.location.hostname + ':8080/api')
        : '/api',
    token: null,
    _roleCache: '',
    _roleCacheAt: 0,
    _pendingRolePromise: null,
    _pendingTokenRefreshPromise: null,
    _getCache: new Map(),
    _pendingGetRequests: new Map(),

    setToken(token) {
        const previousToken = this.token || null;
        const nextToken = token || null;
        this.token = nextToken;
        if (previousToken !== nextToken) {
            this.clearRequestCache();
        }
        if (Boolean(previousToken) !== Boolean(nextToken)) {
            this.clearAuthCache();
        }
    },

    clearRequestCache() {
        this._getCache.clear();
        this._pendingGetRequests.clear();
    },

    clearAuthCache() {
        this._roleCache = '';
        this._roleCacheAt = 0;
        this._pendingRolePromise = null;
        this.clearRequestCache();
    },

    cloneCachedValue(value) {
        if (value === null || value === undefined) return value;
        try {
            if (typeof structuredClone === 'function') return structuredClone(value);
        } catch (_e) {
            // fall through to JSON clone
        }
        if (typeof value === 'object') {
            try {
                return JSON.parse(JSON.stringify(value));
            } catch (_e) {
                return value;
            }
        }
        return value;
    },

    getCacheTtlMs(path) {
        const key = String(path || '');
        if (!key || key.includes('noCache=1')) return 0;
        if (key.startsWith('/areas') || key.startsWith('/users') || key.startsWith('/products') || key.startsWith('/admin/boot')) return 60 * 1000;
        if (key.startsWith('/alerts') || key.startsWith('/me/role') || key.startsWith('/auth/session')) return 15 * 1000;
        if (key.startsWith('/mastersheet/summary')) return 60 * 1000;
        if (key.startsWith('/mastersheet/grid')) return 30 * 1000;
        return 8 * 1000;
    },

    async ensureFreshAuthToken(options) {
        const opts = options || {};
        const force = Boolean(opts.force);
        const authUser = (window.Auth && window.Auth.currentUser && typeof window.Auth.currentUser.getIdToken === 'function')
            ? window.Auth.currentUser
            : ((window.firebase && typeof window.firebase.auth === 'function' && window.firebase.auth() && window.firebase.auth().currentUser && typeof window.firebase.auth().currentUser.getIdToken === 'function')
                ? window.firebase.auth().currentUser
                : null);
        if (!authUser) return this.token || '';
        if (!force && this.token) return this.token;
        if (this._pendingTokenRefreshPromise) return this._pendingTokenRefreshPromise;
        this._pendingTokenRefreshPromise = authUser.getIdToken(force)
            .then((token) => {
                if (token) this.setToken(token);
                return token || '';
            })
            .finally(() => {
                this._pendingTokenRefreshPromise = null;
            });
        return this._pendingTokenRefreshPromise;
    },

    async request(method, path, body) {
        const normalizedMethod = String(method || 'GET').toUpperCase();
        const isReadRequest = normalizedMethod === 'GET' || normalizedMethod === 'HEAD';
        const localFallbackUrl = '/api' + path;
        const canRetryViaProxy = String(this.baseUrl || '').includes(':8080/api');
        const cacheTtlMs = isReadRequest ? this.getCacheTtlMs(path) : 0;
        const shouldUseCache = cacheTtlMs > 0 && !body;
        const cacheKey = shouldUseCache ? [normalizedMethod, this.baseUrl + path, this.token || ''].join('|') : '';

        if (shouldUseCache) {
            const cached = this._getCache.get(cacheKey);
            if (cached && (Date.now() - cached.at) <= cacheTtlMs) {
                return this.cloneCachedValue(cached.value);
            }
            const pending = this._pendingGetRequests.get(cacheKey);
            if (pending) return pending;
        }

        const buildRequestOptions = () => {
            const headers = {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-cache',
                'Pragma': 'no-cache',
            };
            if (this.token) {
                headers.Authorization = 'Bearer ' + this.token;
            }
            const opts = {
                method,
                cache: 'no-store',
                headers,
            };
            if (body && normalizedMethod !== 'GET') opts.body = JSON.stringify(body);
            return opts;
        };

        const runRequest = async (attempt = 0) => {
            let url = this.baseUrl + path;
            const opts = buildRequestOptions();
            if (typeof window._ebSetApiLoading === 'function') window._ebSetApiLoading(true);
            let res;
            try {
                try {
                    res = await fetch(url, opts);
                } catch (primaryFetchError) {
                    if (!canRetryViaProxy) throw primaryFetchError;
                    url = localFallbackUrl;
                    res = await fetch(url, opts);
                }
            } finally {
                if (typeof window._ebSetApiLoading === 'function') window._ebSetApiLoading(false);
            }
            const contentType = String(res.headers.get('content-type') || '').toLowerCase();

            let data = null;
            let text = '';
            try {
                if (contentType.includes('application/json')) {
                    data = await res.json();
                } else {
                    text = await res.text();
                    if (text) {
                        try {
                            data = JSON.parse(text);
                        } catch (_e) {
                            data = null;
                        }
                    }
                }
            } catch (_e) {
                data = null;
            }

            if (!res.ok) {
                const apiMessage = data && typeof data === 'object' ? data.error || data.message : '';
                const message = apiMessage || text || ('Request failed (' + res.status + ')');
                if (Number(res.status) === 401) {
                    const normalizedMessage = String(message || '').toLowerCase();
                    const shouldRecoverSession = normalizedMessage.includes('invalid token')
                        || normalizedMessage.includes('authentication required')
                        || normalizedMessage.includes('expired');
                    if (shouldRecoverSession && attempt === 0) {
                        try {
                            const refreshedToken = await this.ensureFreshAuthToken({ force: true });
                            if (refreshedToken) {
                                return runRequest(attempt + 1);
                            }
                        } catch (_refreshError) {
                            // fall through to normal auth cleanup below
                        }
                    }
                    if (shouldRecoverSession) {
                        try {
                            this.setToken(null);
                            this.clearAuthCache();
                        } catch (_e) {
                            // ignore cache/token cleanup errors
                        }
                        try {
                            window.sessionStorage.removeItem('eb:devToken');
                        } catch (_e) {
                            // ignore storage cleanup errors
                        }
                    }
                }
                const err = new Error(message);
                err.status = res.status;
                if (data && typeof data === 'object') {
                    err.code = data.code || null;
                    err.response = data;
                    err.details = data.details || data.validation || data.approvalContext || null;
                }
                throw err;
            }

            const isMutation = normalizedMethod !== 'GET' && normalizedMethod !== 'HEAD' && normalizedMethod !== 'OPTIONS';
            if (isMutation && typeof window !== 'undefined') {
                this.clearRequestCache();
                const payload = { method: normalizedMethod, path: String(path || ''), at: Date.now() };
                try {
                    window.dispatchEvent(new CustomEvent('eb:data-mutated', { detail: payload }));
                } catch (_e) {
                    // ignore event dispatch failures
                }
                try {
                    window.localStorage.setItem('EB_DATA_TOUCH', JSON.stringify(payload));
                } catch (_e) {
                    // ignore storage failures
                }
            }

            if (res.status === 204 || res.status === 205 || res.status === 304) return {};
            if (data && typeof data === 'object') return data;
            if (typeof data === 'string') return data;
            if (typeof text === 'string' && text.length) return text;
            return {};
        };

        if (shouldUseCache) {
            const pendingPromise = runRequest()
                .then((value) => {
                    this._getCache.set(cacheKey, { at: Date.now(), value });
                    return this.cloneCachedValue(value);
                })
                .finally(() => {
                    this._pendingGetRequests.delete(cacheKey);
                });
            this._pendingGetRequests.set(cacheKey, pendingPromise);
            return pendingPromise;
        }

        return runRequest();
    },

    get(path) { return this.request('GET', path); },
    post(path, body) { return this.request('POST', path, body); },
    put(path, body) { return this.request('PUT', path, body); },
    del(path, body) { return this.request('DELETE', path, body); },
    async requestText(path) {
        const primaryUrl = this.baseUrl + path;
        const fallbackUrl = '/api' + path;
        const canRetryViaProxy = String(this.baseUrl || '').includes(':8080/api');
        const headers = {
            'Cache-Control': 'no-cache',
            'Pragma': 'no-cache',
        };
        if (this.token) {
            headers.Authorization = 'Bearer ' + this.token;
        }
        const opts = {
            method: 'GET',
            cache: 'no-store',
            headers
        };
        let res;
        try {
            res = await fetch(primaryUrl, opts);
        } catch (primaryFetchError) {
            if (!canRetryViaProxy) throw primaryFetchError;
            res = await fetch(fallbackUrl, opts);
        }
        const text = await res.text();
        if (!res.ok) {
            let message = text || ('Request failed (' + res.status + ')');
            try {
                const parsed = JSON.parse(text);
                message = parsed?.error || parsed?.message || message;
            } catch (_e) {
                // keep text fallback
            }
            const err = new Error(message);
            err.status = res.status;
            throw err;
        }
        return text;
    },
    // Ã¢â€â‚¬Ã¢â€â‚¬ Convenience methods matching old google.script.run calls Ã¢â€â‚¬Ã¢â€â‚¬
    cacheRole(role) {
        const normalized = String(role || '').trim().toUpperCase();
        if (!normalized) return '';
        this._roleCache = normalized;
        this._roleCacheAt = Date.now();
        try {
            window.localStorage.setItem('EARLYBIRD_LAST_ROLE', normalized);
        } catch (_e) {
            // ignore storage failures
        }
        try {
            if (window.EarlyBirdNav && typeof window.EarlyBirdNav.setRole === 'function') {
                window.EarlyBirdNav.setRole(normalized);
            }
        } catch (_e) {
            // ignore nav helper failures
        }
        return normalized;
    },
    getMyRole(options) {
        const opts = options || {};
        const force = Boolean(opts.force);
        const cacheTtlMs = Number(opts.cacheTtlMs || 30 * 1000);
        const now = Date.now();

        if (!force && this._roleCache && now - this._roleCacheAt <= cacheTtlMs) {
            return Promise.resolve(this._roleCache);
        }

        if (!this.token) {
            return Promise.resolve(this.cacheRole('GUEST'));
        }

        if (!force && this._pendingRolePromise) {
            return this._pendingRolePromise;
        }

        this._pendingRolePromise = this.get('/users/role')
            .then((r) => this.cacheRole(r && r.role) || String(r?.role || '').trim().toUpperCase() || 'GUEST')
            .catch((err) => {
                if (err && Number(err.status) === 401) {
                    return this.cacheRole('GUEST');
                }
                throw err;
            })
            .finally(() => {
                this._pendingRolePromise = null;
            });

        return this._pendingRolePromise;
    },
    getMe() {
        return this.get('/users/me').then((me) => {
            this.cacheRole(me?.role);
            return me;
        });
    },

    // Customers
    normalizeCustomerRecord(row) {
        if (!row || typeof row !== 'object') return row;
        const customerId = row.customerId || row.customerid || row.customer_id || row.custId || row.custid || '';
        const areaId = row.areaId || row.areaid || row.area_id || null;
        const subArea = row.subArea || row.subarea || row.sub_area || null;
        const deliveryUserId = row.deliveryUserId || row.deliveryuserid || row.delivery_user_id || null;
        const marketingBy = row.marketingBy || row.marketingby || row.marketing_by || null;
        const paymentMode = row.paymentMode || row.paymentmode || row.payment_mode || null;
        const prevBalance = row.prevBalance !== undefined ? row.prevBalance : (row.prevbalance !== undefined ? row.prevbalance : row.prev_balance);
        const housePhotoUrl = row.housePhotoUrl || row.housephotourl || row.house_photo_url || null;
        const createdAt = row.createdAt || row.createdat || row.created_at || null;
        const updatedAt = row.updatedAt || row.updatedat || row.updated_at || null;
        return {
            ...row,
            customerId,
            areaId,
            subArea,
            deliveryUserId,
            marketingBy,
            paymentMode,
            prevBalance: prevBalance !== undefined ? Number(prevBalance || 0) : prevBalance,
            balance: row.balance !== undefined ? Number(row.balance || 0) : row.balance,
            housePhotoUrl,
            createdAt,
            updatedAt,
            subscriptions: Array.isArray(row.subscriptions) ? row.subscriptions.map((sub) => ({
                ...sub,
                subId: sub.subId || sub.subid || sub.sub_id || '',
                customerId: sub.customerId || sub.customerid || sub.customer_id || customerId,
                productId: sub.productId || sub.productid || sub.product_id || '',
                startDate: sub.startDate || sub.startdate || sub.start_date || null,
                qty: Number((sub.qty !== undefined ? sub.qty : sub.default_qty) || 0),
                price: Number((sub.price !== undefined ? sub.price : sub.prodprice) || 0)
            })) : row.subscriptions
        };
    },
    getCustomers(params) {
        // params: { page, limit, search, ... }
        const safeParams = (params && typeof params === 'object') ? params : {};
        const q = new URLSearchParams(safeParams).toString();
        return this.get('/customers' + (q ? ('?' + q) : '')).then((payload) => {
            const normalizeItems = (rows) => Array.isArray(rows) ? rows.map((row) => this.normalizeCustomerRecord(row)) : [];
            if (Array.isArray(payload)) {
                const items = normalizeItems(payload);
                return {
                    items,
                    customers: items,
                    total: items.length,
                    page: 1
                };
            }

            if (payload && typeof payload === 'object') {
                const items = normalizeItems(
                    Array.isArray(payload.items)
                        ? payload.items
                        : (Array.isArray(payload.customers)
                            ? payload.customers
                            : (Array.isArray(payload.data) ? payload.data : []))
                );
                return {
                    ...payload,
                    items,
                    customers: items,
                    total: Number(payload.total || items.length || 0),
                    page: Number(payload.page || 1)
                };
            }

            return {
                items: [],
                customers: [],
                total: 0,
                page: 1
            };
        });
    },
    getCustomerDetail(id) { return this.get('/customers/' + id).then((payload) => this.normalizeCustomerRecord(payload)); },
    createCustomer(data) { return this.post('/customers', data); },
    updateCustomer(id, data) { return this.put('/customers/' + id, data); },
    deleteCustomer(id, options) {
        const customerId = encodeURIComponent(String(id || '').trim());
        const deleteLinkedData = options && Object.prototype.hasOwnProperty.call(options, 'deleteLinkedData')
            ? options.deleteLinkedData
            : undefined;
        const query = (deleteLinkedData === undefined || deleteLinkedData === null)
            ? ''
            : ('?deleteLinkedData=' + (deleteLinkedData ? '1' : '0'));
        return this.del('/customers/' + customerId + query, options || {});
    },
    getOverdueCustomers(options) {
        const minDaysCandidate = typeof options === 'number'
            ? options
            : Number(options?.minDays ?? options?.overdueDays ?? 40);
        const minDays = Number.isFinite(minDaysCandidate) ? Math.max(0, Math.round(minDaysCandidate)) : 40;
        return this.get('/customers/overdue?minDays=' + minDays);
    },
    getCustomerTrust(params) {
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/customers/trust' + (q ? ('?' + q) : ''));
    },
    getCustomerLedger(id) { return this.get('/customers/' + id + '/ledger'); },
    getCustomerPreferences(id) { return this.get('/customers/' + id + '/preferences'); },
    updateCustomerPreferences(id, data) { return this.put('/customers/' + id + '/preferences', data); },

    // Subscriptions
    getSubscriptions(customerId) { return this.get('/subscriptions?customerId=' + customerId); },
    createSubscription(data) { return this.post('/subscriptions', data); },
    changeSubscriptionStatus(id, status, reason, effectiveDate) { return this.put('/subscriptions/' + id + '/status', { status, reason, effectiveDate }); },
    updateSubscription(id, data) { return this.put('/subscriptions/' + id, data || {}); },
    deleteSubscription(id, options) {
        const subId = encodeURIComponent(String(id || '').trim());
        return this.del('/subscriptions/' + subId, options || {});
    },
    restoreSubscription(id) {
        const subId = encodeURIComponent(String(id || '').trim());
        return this.post('/subscriptions/' + subId + '/restore', {});
    },

    // Deliveries
    getDeliveries(params) {
        // params: { date, shift, areaId, productId, marketingBy, customerId, deliveryUserId, search, status }
        const q = new URLSearchParams(params).toString();
        return this.get('/deliveries?' + q).then((payload) => {
            if (Array.isArray(payload)) return payload;
            if (!payload || typeof payload !== 'object') return [];
            if (Array.isArray(payload.deliveries)) return payload.deliveries;
            if (Array.isArray(payload.customers)) return payload.customers;
            if (Array.isArray(payload.items)) return payload.items;
            if (Array.isArray(payload.data)) return payload.data;
            if (payload.data && Array.isArray(payload.data.deliveries)) return payload.data.deliveries;
            return [];
        });
    },
    markDeliveryDone(id, qty, notes, options) {
        const payload = { qty, notes };
        if (options && typeof options === 'object') {
            if (options.requestClarification !== undefined) {
                payload.requestClarification = !!options.requestClarification;
            }
            if (options.clarificationNote !== undefined) {
                payload.clarificationNote = options.clarificationNote;
            }
        }
        return this.put('/deliveries/' + id + '/done', payload);
    },
    skipDelivery(id, reason) { return this.put('/deliveries/' + id + '/skip', { reason }); },
    async generateDeliveries(date, shift) {
        return this.request('POST', '/deliveries/generate', { date, shift });
    },
    getDeliverySummary(dateOrParams) {
        const params = (dateOrParams && typeof dateOrParams === 'object' && !Array.isArray(dateOrParams))
            ? { ...dateOrParams }
            : { date: dateOrParams };
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/deliveries/summary' + (q ? ('?' + q) : ''));
    },

    // Billing
    async generateBills(month) {
        return this.request('POST', '/billing/generate', { month });
    },
    getBills(month, customerId, search, status) {
        let q = 'month=' + (month || '');
        if (customerId) q += '&customerId=' + customerId;
        if (search) q += '&search=' + encodeURIComponent(search);
        if (status) q += '&status=' + status;
        return this.get('/billing?' + q);
    },
    recordPayment(data) { return this.post('/billing/payment', data); },
    collectPayment(data) { return this.post('/delivery/collect-payment', data); },
    getPayments(params) {
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/payments?' + q);
    },
    getBillingDues() { return this.get('/billing/dues'); },

    // Mastersheet
    getMasterSheetGrid(month, filters = {}, page = 1, pageSize = 50) {
        // If filters is a string (legacy call), treat it as productId
        const p = typeof filters === 'string' ? { productId: filters } : filters;
        const params = { month, includeTrust: 0, ...p };
        if (page !== undefined && page !== null) params.page = page;
        if (pageSize !== undefined && pageSize !== null) params.pageSize = pageSize;
        if (p && (p.noCache === 1 || p.noCache === true || String(p.noCache || '').toLowerCase() === 'true')) {
            params.noCache = 1;
        }
        const q = new URLSearchParams(params).toString();
        return this.get('/mastersheet/grid?' + q);
    },
    getGridSummary(month, options = {}) {
        const params = { month };
        if (options && options.overdueDays !== undefined) {
            const overdueDays = Number(options.overdueDays);
            if (Number.isFinite(overdueDays)) params.overdueDays = Math.max(0, Math.round(overdueDays));
        }
        if (options && (options.noCache === 1 || options.noCache === true || String(options.noCache || '').toLowerCase() === 'true')) {
            params.noCache = 1;
        }
        const q = new URLSearchParams(params).toString();
        return this.get('/mastersheet/summary?' + q);
    },
    editGridCell(data) { return this.put('/mastersheet/cell', data); },
    // Combined startup bundle Ã¢â‚¬â€ areas + users + products + summary + grid in one HTTP call
    getAdminBoot(options = {}) {
        const params = { month: options.month || new Date().toISOString().slice(0, 7) };
        const q = new URLSearchParams(params).toString();
        return this.get('/admin/boot?' + q);
    },

    // Products & Areas
    getProducts() { return this.get('/products'); },
    getActiveProducts() { return this.get('/products/active'); },
    createProduct(data) { return this.post('/products', data); },
    listAllProducts() {
        return this.getProducts().then((rows) => (rows || []).map((p) => ({
            ...p,
            productId: p.productId || p.product_id,
            status: String(p.status || 'ACTIVE').toUpperCase()
        })));
    },
    listActiveProducts() {
        return this.getActiveProducts().then((rows) => (rows || []).map((p) => ({
            ...p,
            productId: p.productId || p.product_id,
            status: String(p.status || 'ACTIVE').toUpperCase()
        })));
    },
    addProduct(nameOrData, unit, price, category) {
        const payload = (nameOrData && typeof nameOrData === 'object' && !Array.isArray(nameOrData))
            ? { ...nameOrData }
            : {
                name: String(nameOrData || '').trim(),
                unit: unit || 'L',
                price: Number(price || 0),
                category: category || 'General'
            };
        if (!payload.name) throw new Error('name is required');
        payload.productId = String(payload.productId || `PRD_${Date.now()}`).trim();
        payload.status = String(payload.status || 'ACTIVE').toUpperCase();
        return this.createProduct(payload).then(() => payload.productId);
    },
    getAreas() { return this.get('/areas'); },
    createArea(data) { return this.post('/areas', data); },
    updateArea(id, data) { return this.put('/areas/' + id, data); },

    // Users
    getUsers() { return this.get('/users'); },
    updateUser(email, data) { return this.put('/users/' + email, data); },
    createUser(data) { return this.post('/users', data); },
    resetUserPassword(email, data) {
        return this.post('/users/' + encodeURIComponent(String(email || '').trim()) + '/reset-password', data || {});
    },
    listUserPasswordResets(params) {
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/users/password-resets' + (q ? ('?' + q) : ''));
    },

    // Config
    getAllConfig() { return this.get('/config'); },
    saveAllConfig(data) { return this.put('/config', data); },
    getBrandingConfig() { return this.get('/branding'); },
    uploadBrandingAsset(kind, dataUrl, fileName) { return this.post('/branding/upload', { kind, dataUrl, fileName }); },

    // Marketing
    getMarketingDashboard() { return this.get('/marketing/dashboard'); },
    findOnboardingMobileMatches(mobile) {
        return this.get('/marketing/onboard/mobile-match?mobile=' + encodeURIComponent(String(mobile || '').trim()));
    },
    async onboardCustomer(data) {
        const payload = (data && typeof data === 'object') ? data : {};
        const products = [];
        if (Array.isArray(payload.products)) {
            payload.products.forEach((p) => {
                if (!p || !p.productId) return;
                products.push({
                    productId: p.productId,
                    qty: p.qty ?? p.defaultQty,
                    shift: p.shift,
                    startDate: p.startDate,
                    scheduleType: p.scheduleType ?? p.pattern,
                    price: p.price
                });
            });
        } else if (payload.productId) {
            products.push({
                productId: payload.productId,
                qty: payload.qty ?? payload.defaultQty,
                shift: payload.shift,
                startDate: payload.startDate,
                scheduleType: payload.scheduleType ?? payload.pattern,
                price: payload.price
            });
        }

        return this.post('/marketing/onboard', {
            customerId: payload.customerId ? String(payload.customerId).trim() : undefined,
            existingCustomerId: payload.existingCustomerId ? String(payload.existingCustomerId).trim() : undefined,
            name: payload.name,
            mobile: payload.mobile,
            address: payload.address,
            areaId: payload.areaId,
            subArea: payload.subArea,
            deliveryUserId: payload.deliveryUserId,
            marketingBy: payload.marketingBy,
            status: payload.status,
            paymentMode: payload.paymentMode,
            initialBalance: Number(
                payload.initialBalance ?? payload.prevBalance ?? payload.balance ?? 0
            ) || 0,
            lat: payload.lat,
            lng: payload.lng,
            housePhotoUrl: payload.housePhotoUrl,
            email: payload.email,
            preferences: payload.preferences,
            products
        });
    },
    submitRequest(data) { return this.post('/marketing/request', data); },
    submitDeliveryRequest(data) { return this.post('/delivery/raise-request', data); },
    getMyRequests(search) { return this.get('/marketing/requests' + (search ? '?search=' + encodeURIComponent(search) : '')); },

    // Suppliers
    getSuppliers() { return this.get('/suppliers'); },
    listSuppliers() {
        return this.getSuppliers().then((rows) => (rows || []).map((s) => ({
            ...s,
            products: Array.isArray(s.products)
                ? s.products
                : String(s.products || '')
                    .split(',')
                    .map((x) => x.trim())
                    .filter(Boolean)
        })));
    },
    addSupplier(dataOrName, mobile, address, products, paymentTerms) {
        const payload = (dataOrName && typeof dataOrName === 'object' && !Array.isArray(dataOrName))
            ? { ...dataOrName }
            : {
                name: String(dataOrName || '').trim(),
                mobile: mobile || '',
                address: address || '',
                products: products || '',
                paymentTerms: paymentTerms || 'COD'
            };
        if (Array.isArray(payload.products)) {
            payload.products = payload.products.map((x) => String(x || '').trim()).filter(Boolean).join(', ');
        }
        return this.post('/suppliers', payload);
    },
    getSupplyLog(params) {
        const p = { ...(params || {}) };
        if (p.dateFrom && !p.fromDate) p.fromDate = p.dateFrom;
        if (p.dateTo && !p.toDate) p.toDate = p.dateTo;
        delete p.dateFrom;
        delete p.dateTo;
        const q = new URLSearchParams(p).toString();
        return this.get('/suppliers/logs' + (q ? ('?' + q) : ''));
    },
    recordSupply(dataOrDate, supplierId, productId, qty, rate, batchNo, quality, notes) {
        const payload = (dataOrDate && typeof dataOrDate === 'object' && !Array.isArray(dataOrDate))
            ? { ...dataOrDate }
            : {
                date: dataOrDate,
                supplierId,
                productId,
                qty,
                rate,
                batchNo,
                quality,
                notes
            };
        return this.post('/suppliers/supply', payload);
    },
    getStockSummary(month) { return this.get('/suppliers/stock?month=' + (month || '')); },
    getSupplierPayments(month) { return this.get('/suppliers/payments?month=' + (month || '')); },

    // Import/Export
    exportData(type) { return this.get('/import-export/export?type=' + type); }, // Returns CSV text
    importData(type, csvData) { return this.post('/import-export/import', { type, csvData }); },

    // Routes
    optimizeRoute(data) { return this.post('/deliveries/optimize', data); },
    optimizeRouteEta(data) { return this.post('/deliveries/optimize', data); },
    saveRoute(data) { return this.post('/routes/save', data); },
    getSavedRoutes() { return this.get('/routes'); },
    getOrders(params) {
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/orders' + (q ? ('?' + q) : ''));
    },

    // WhatsApp
    getWaTemplates() { return this.get('/whatsapp/templates'); },
    sendWaMessage(data) { return this.post('/whatsapp/send', data); },

    // Analytics
    getAnalytics(month) { return this.get('/analytics?month=' + (month || '')); },

    // Cell Update
    updateCell(customerId, date, qty, productId, subscriptionId) {
        return this.put('/mastersheet/cell', { customerId, date, qty, productId, subscriptionId });
    },

    // Ã¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢Â
    // NEW MODULE METHODS (Batch 1-3 endpoints)
    // Ã¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢ÂÃ¢â€¢Â

    // Ã¢â€â‚¬Ã¢â€â‚¬ Auth Deep Ã¢â€â‚¬Ã¢â€â‚¬
    getSessionInfo() { return this.get('/auth/session'); },
    getUserMap() { return this.get('/auth/user-map'); },
    checkRole(role) { return this.post('/auth/check-role', { role }); },
    checkPermission(permission) { return this.post('/auth/check-permission', { permission }); },
    checkAreaAccess(areaId) { return this.post('/auth/check-area', { areaId }); },
    invalidateUserCache() { return this.post('/auth/invalidate-cache'); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Customer Extras Ã¢â€â‚¬Ã¢â€â‚¬
    uploadHousePhoto(id, photoData) { return this.post('/customers/' + id + '/photo', { photoData }); },
    getCustomerLocation(id) { return this.get('/customers/' + id + '/location'); },
    getMyCustomers() { return this.get('/customers/mine'); },
    clearAllCustomerData() { return this.del('/customers/clear-all'); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Customer Portal Ã¢â€â‚¬Ã¢â€â‚¬
    portalLogin(token, customerId) { return this.post('/portal/login', { token, customerId }); },
    getCustomerPortalShareLink(customerId, month) {
        const params = new URLSearchParams();
        if (month) params.set('month', String(month));
        const q = params.toString();
        return this.get('/portal/share-link/' + encodeURIComponent(String(customerId || '').trim()) + (q ? ('?' + q) : ''));
    },
    portalGetMonthSummary(customerId, month, portalToken) {
        const params = new URLSearchParams();
        if (month) params.set('month', String(month));
        if (portalToken) params.set('portalToken', String(portalToken));
        const q = params.toString();
        return this.get('/portal/month-summary/' + encodeURIComponent(String(customerId || '').trim()) + (q ? ('?' + q) : ''));
    },
    portalGetHistory(customerId, portalToken) {
        const q = portalToken ? ('?portalToken=' + encodeURIComponent(portalToken)) : '';
        return this.get('/portal/history/' + customerId + q);
    },
    portalPlaceOrder(data, portalToken) {
        return this.post('/portal/order', { ...(data || {}), ...(portalToken ? { portalToken } : {}) });
    },
    portalCreateRequest(data, portalToken) {
        return this.post('/portal/request', { ...(data || {}), ...(portalToken ? { portalToken } : {}) });
    },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Subscription Calendar Ã¢â€â‚¬Ã¢â€â‚¬
    updateSubscriptionSchedule(id, schedule) { return this.put('/subscriptions/' + id + '/schedule', schedule); },
    setCalendarOverride(id, data) { return this.post('/subscriptions/' + id + '/override', data); },
    skipDay(id, date, reason) { return this.post('/subscriptions/' + id + '/skip-day', { date, reason }); },
    pauseDateRange(id, startDate, endDate, reason) { return this.post('/subscriptions/' + id + '/pause-range', { startDate, endDate, reason }); },
    bulkCalendarUpdate(id, updates) { return this.post('/subscriptions/' + id + '/bulk-update', { updates }); },
    editDayQty(id, date, qty, reason) { return this.put('/subscriptions/' + id + '/day-qty', { date, qty, reason }); },
    removeCalendarOverride(id, date) { return this.del('/subscriptions/' + id + '/override/' + date); },
    setSubscriptionDeliveryAssignee(id, deliveryUserId) {
        return this.put('/subscriptions/' + id + '/delivery-assignee', { deliveryUserId });
    },
    setSubscriptionDeliveryAssigneeForDate(id, date, deliveryUserId) {
        return this.put('/subscriptions/' + id + '/delivery-assignee/day', { date, deliveryUserId });
    },
    getCustomerCalendar(customerId, month) { return this.get('/subscriptions/calendar/' + customerId + '?month=' + (month || '')); },
    computeCostImpact(id, changes) { return this.post('/subscriptions/' + id + '/cost-impact', changes); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Delivery Boy Extras Ã¢â€â‚¬Ã¢â€â‚¬
    getMyRoute(date, shift) { return this.get('/delivery/my-route?date=' + (date || '') + '&shift=' + (shift || '')); },
    markAllDeliveriesDone(date, shift, options) {
        const payload = { date, shift };
        if (options && typeof options === 'object') {
            if (options.requestClarification !== undefined) {
                payload.requestClarification = !!options.requestClarification;
            }
            if (options.clarificationNote !== undefined) {
                payload.clarificationNote = options.clarificationNote;
            }
            if (options.deliveryUserId !== undefined) {
                payload.deliveryUserId = options.deliveryUserId;
            }
            if (options.areaId !== undefined) {
                payload.areaId = options.areaId;
            }
            if (options.productId !== undefined) {
                payload.productId = options.productId;
            }
            if (options.marketingBy !== undefined) {
                payload.marketingBy = options.marketingBy;
            }
            if (options.customerId !== undefined) {
                payload.customerId = options.customerId;
            }
            if (options.search !== undefined) {
                payload.search = options.search;
            }
        }
        return this.post('/deliveries/mark-all-done', payload);
    },
    updateDeliveryQty(id, qty, notes) {
        const payload = { qty };
        if (notes !== undefined) payload.notes = notes;
        return this.put('/deliveries/' + id + '/qty', payload);
    },
    getMyDashboardStats() { return this.get('/delivery/dashboard'); },
    getMyDutyStatus() { return this.get('/delivery/duty-status'); },
    getMyPendingBills() { return this.get('/delivery/pending-bills'); },
    getMyNotifications() { return this.get('/delivery/notifications'); },
    getMyActivityLog() { return this.get('/delivery/activity-log'); },
    getDeliveryClarifications(status, date, limit) {
        const q = new URLSearchParams({
            ...(status ? { status } : {}),
            ...(date ? { date } : {}),
            ...(limit ? { limit } : {})
        }).toString();
        return this.get('/delivery/clarifications' + (q ? ('?' + q) : ''));
    },
    respondDeliveryClarification(requestId, response, status) {
        return this.put('/delivery/clarifications/' + encodeURIComponent(requestId) + '/respond', { response, status });
    },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Billing Extras Ã¢â€â‚¬Ã¢â€â‚¬
    approvePayment(id) { return this.put('/billing/payments/' + id + '/approve'); },
    closeMonthlyBill(month) { return this.put('/billing/close', { month }); },
    generateBillingSnapshot(month) { return this.post('/billing/snapshot', { month }); },
    getMonthWorkflowStatus(month) {
        return this.get('/admin/month-workflow/status?month=' + encodeURIComponent(String(month || '').trim()));
    },
    reopenMonthForAdjustments(month, reason) {
        return this.post('/admin/month-workflow/reopen', {
            month: String(month || '').trim(),
            reason: reason || ''
        });
    },
    recloseMonthAfterAdjustments(month, options) {
        const payload = {
            month: String(month || '').trim(),
            regenerateBills: options?.regenerateBills !== false,
            snapshot: options?.snapshot !== false,
            reason: options?.reason || ''
        };
        return this.post('/admin/month-workflow/reclose', payload);
    },
    getMonthlyAccountabilityReport(month, auditLimit) {
        const params = new URLSearchParams({
            month: String(month || '').trim(),
            ...(auditLimit ? { auditLimit: String(auditLimit) } : {})
        }).toString();
        return this.get('/admin/accountability/report' + (params ? ('?' + params) : ''));
    },
    async downloadMonthlyAccountabilityCsv(month, auditLimit) {
        const params = new URLSearchParams({
            month: String(month || '').trim(),
            format: 'csv',
            ...(auditLimit ? { auditLimit: String(auditLimit) } : {})
        }).toString();
        const csvText = await this.get('/admin/accountability/report?' + params);
        downloadTextAsFile(String(csvText || ''), 'accountability_' + String(month || 'report') + '.csv', 'text/csv');
        return { success: true };
    },

    // Ã¢â€â‚¬Ã¢â€â‚¬ MasterSheet Extras Ã¢â€â‚¬Ã¢â€â‚¬
    exportExcel(month) { return this.get('/mastersheet/export-excel?month=' + (month || '')); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Master Data Extras Ã¢â€â‚¬Ã¢â€â‚¬
    deleteArea(id) { return this.del('/areas/' + id); },
    addSubArea(data) { return this.post('/subareas', data); },
    getSubAreas(areaId) { return this.get('/subareas?areaId=' + (areaId || '')); },
    updateProduct(id, data) { return this.put('/products/' + id, data); },
    toggleUser(id) { return this.put('/users/' + id + '/toggle'); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Config Extras Ã¢â€â‚¬Ã¢â€â‚¬
    getConfigValue(key) { return this.get('/config/' + key); },
    setConfigValue(key, value) { return this.put('/config/' + key, { value }); },
    getAdminInitData() { return this.get('/admin/init-data'); },
    getAdminDateDetail(params) {
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/admin/date-detail' + (q ? ('?' + q) : ''));
    },
    getDeliveryUsers() { return this.get('/users/delivery'); },
    getMarketingUsers() { return this.get('/users/marketing'); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Route Extras Ã¢â€â‚¬Ã¢â€â‚¬
    getRouteAnalytics(month) { return this.get('/routes/analytics?month=' + (month || '')); },
    assignDeliveryBoyToArea(data) { return this.post('/routes/assign', data); },
    getAreaProductAssignments(params) {
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/routes/area-product-assignments' + (q ? ('?' + q) : ''));
    },
    upsertAreaProductAssignment(data) { return this.post('/routes/area-product-assign', data); },
    bulkUpsertAreaProductAssignments(items, options = {}) {
        return this.post('/routes/area-product-assign/bulk', {
            items: Array.isArray(items) ? items : [],
            replaceArea: !!options.replaceArea,
            areaId: options.areaId || ''
        });
    },

    // Ã¢â€â‚¬Ã¢â€â‚¬ WhatsApp Extras Ã¢â€â‚¬Ã¢â€â‚¬
    sendWhatsAppMessage(to, message) { return this.post('/whatsapp/send', { to, message }); },
    sendWhatsAppMedia(to, mediaUrl, caption) { return this.post('/whatsapp/send-media', { to, mediaUrl, caption }); },
    sendDeliveryNotification(customerId, data) { return this.post('/whatsapp/send-delivery-notification', { customerId, ...data }); },
    sendPaymentConfirmation(customerId, data) { return this.post('/whatsapp/send-payment-confirmation', { customerId, ...data }); },
    sendOverdueReminder(customerId) { return this.post('/whatsapp/send-overdue-reminder', { customerId }); },
    bulkSendBills(month, minAmount) { return this.post('/whatsapp/bulk-send-bills', { month, minAmount }); },
    createWhatsAppTemplate(data) { return this.post('/whatsapp/templates', data); },
    deleteWhatsAppTemplate(id) { return this.del('/whatsapp/templates/' + id); },
    getTemplateStatus(id) { return this.get('/whatsapp/templates/' + id + '/status'); },
    updateWhatsAppTemplate(id, data) { return this.put('/whatsapp/templates/' + id, data); },
    getWhatsAppNotifications(limit) { return this.get('/whatsapp/stats?limit=' + (limit || 50)); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Tracking Extras Ã¢â€â‚¬Ã¢â€â‚¬
    getMyDeliveryBoyLocation() { return this.get('/tracking/my-location'); },
    getLocationHistory(userId, date) { return this.get('/tracking/history?userId=' + (userId || '') + '&date=' + (date || '')); },
    getTrackingConfig() { return this.get('/tracking/config'); },
    isDeliveryBoyNearby(userId, lat, lng) { return this.post('/tracking/is-nearby', { userId, lat, lng }); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Supplier Extras Ã¢â€â‚¬Ã¢â€â‚¬
    updateSupplier(id, data) { return this.put('/suppliers/' + id, data); },
    recordSupplierPayment(data) { return this.post('/suppliers/payments', data); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Tracking Extras Ã¢â€â‚¬Ã¢â€â‚¬
    saveTrackingLocation(data) { return this.post('/tracking', data); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Import/Export Extras Ã¢â€â‚¬Ã¢â€â‚¬
    getExportSummary() { return this.get('/import-export/summary'); },
    getImportTemplate(entity) { return this.get('/import-export/template/' + entity); },
    exportJSON() { return this.get('/import-export/export-json'); },
    importSheet(data) { return this.post('/import-export/import-sheet', data); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Template CRUD Ã¢â€â‚¬Ã¢â€â‚¬
    listSubTemplates() {
        return this.get('/subscription-templates').then((rows) => (rows || []).map((tpl) => ({
            ...tpl,
            id: tpl.id || tpl.templateId,
            templateId: tpl.templateId || tpl.id,
            productsJson: tpl.productsJson || JSON.stringify(tpl.items || [])
        })));
    },
    createSubTemplate(dataOrName, description, productsJson) {
        const payload = (dataOrName && typeof dataOrName === 'object' && !Array.isArray(dataOrName))
            ? { ...dataOrName }
            : {
                name: String(dataOrName || '').trim(),
                description: description || '',
                productsJson
            };
        return this.post('/subscription-templates', payload);
    },
    updateSubTemplate(id, dataOrName, description, productsJson) {
        const payload = (dataOrName && typeof dataOrName === 'object' && !Array.isArray(dataOrName))
            ? { ...dataOrName }
            : {
                name: String(dataOrName || '').trim(),
                description: description || '',
                productsJson
            };
        return this.put('/subscription-templates/' + id, payload);
    },
    deleteSubTemplate(id) { return this.del('/subscription-templates/' + id); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Alerts Service (18) Ã¢â€â‚¬Ã¢â€â‚¬
    getAlerts(params) {
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/alerts?' + q);
    },
    markAlertRead(id) { return this.put('/alerts/' + id + '/read'); },
    dismissAlert(id) { return this.put('/alerts/' + id + '/dismiss'); },
    getUnreadAlertCount() { return this.get('/alerts/unread-count'); },
    getMyAlerts(limit, unreadOnly) {
        const params = {};
        if (unreadOnly) params.status = 'UNREAD';
        return this.getAlerts(params).then((alerts) => {
            const max = Number(limit || 50);
            return (alerts || []).slice(0, Number.isFinite(max) ? max : 50).map((a) => {
                const data = a.data || {};
                const severity = String(
                    data.severity
                    || data.level
                    || (String(a.type || '').toUpperCase().includes('CRIT') ? 'CRITICAL' : '')
                    || (String(a.type || '').toUpperCase().includes('WARN') ? 'WARNING' : '')
                    || 'INFO'
                ).toUpperCase();
                const fallbackMessage = typeof data === 'object' ? JSON.stringify(data) : String(data || '');
                return {
                    alertId: a.alertId,
                    title: data.title || data.subject || a.type || 'Alert',
                    message: data.message || data.note || fallbackMessage,
                    severity,
                    read: String(a.status || 'UNREAD').toUpperCase() !== 'UNREAD',
                    timestamp: a.createdAt,
                    status: a.status || 'UNREAD',
                    type: a.type,
                    category: a.category,
                    data
                };
            });
        });
    },
    createAlert(data) { return this.post('/alerts', data); },
    triggerHighBalance(threshold) { return this.post('/alerts/trigger/high-balance', { threshold }); },
    triggerOverdue40() { return this.post('/alerts/trigger/overdue-40'); },
    triggerConsecutiveMisses() { return this.post('/alerts/trigger/consecutive-misses'); },
    triggerDeliveryDelayed() { return this.post('/alerts/trigger/delivery-delayed'); },
    triggerLowStock(options) { return this.post('/alerts/trigger/low-stock', options || {}); },
    triggerNewRequest(data) { return this.post('/alerts/trigger/new-request', data); },
    getDailyMorningSummary() { return this.get('/alerts/daily-morning'); },
    getDailyEveningSummary() { return this.get('/alerts/daily-evening'); },
    getMonthlyRevenueSummary(month) { return this.get('/alerts/monthly-revenue?month=' + (month || '')); },
    setupAlertTriggers() { return this.post('/triggers/setup', { enabled: true }); },
    runMorningAlerts() { return this.post('/alerts/run-morning'); },
    runEveningAlerts() { return this.post('/alerts/run-evening'); },
    getTriggerConfig() { return this.get('/triggers/config'); },
    updateTriggerConfig(data) { return this.put('/triggers/config', data); },
    getTriggerStatus() { return this.get('/triggers/status'); },
    runTriggerJob(job) { return this.post('/triggers/run/' + encodeURIComponent(job)); },
    getTriggerHistory(params) {
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/triggers/history' + (q ? ('?' + q) : ''));
    },
    getAlertStats() { return this.get('/alerts/stats'); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Analytics Deep (5) Ã¢â€â‚¬Ã¢â€â‚¬
    getProductSalesBreakdown(month) { return this.get('/analytics/product-sales?month=' + (month || '')); },
    getCustomerGrowthStats() { return this.get('/analytics/customer-growth'); },
    getDeliveryPerformanceStats(month) { return this.get('/analytics/delivery-performance?month=' + (month || '')); },
    getCollectionEfficiency(month) { return this.get('/analytics/collection-efficiency?month=' + (month || '')); },
    getAreaWiseBreakdown(month) { return this.get('/analytics/area-breakdown?month=' + (month || '')); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Requests & Approvals (6) Ã¢â€â‚¬Ã¢â€â‚¬
    getRequestReasons(type) { return this.get('/requests/reasons?type=' + (type || '')); },
    createDispute(data) { return this.post('/requests/dispute', data); },
    listPendingRequests(params) {
        if (typeof params === 'string') {
            return this.get('/requests/pending' + (params ? '?search=' + encodeURIComponent(params) : ''));
        }
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/requests/pending' + (q ? ('?' + q) : ''));
    },
    getPendingRequestCounts() { return this.get('/requests/pending-counts'); },
    approveRequest(id) { return this.put('/requests/' + id + '/approve'); },
    rejectRequest(id, reason) { return this.put('/requests/' + id + '/reject', { reason }); },
    resolvePaymentRequest(id, data) { return this.put('/requests/' + id + '/resolve-payment', data || {}); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Reconciliation (8) Ã¢â€â‚¬Ã¢â€â‚¬
    // Ã¢â€â‚¬Ã¢â€â‚¬ Commission / Bonus Ã¢â€â‚¬Ã¢â€â‚¬
    generateCommission(month, amountPerCustomer) {
        return this.post('/commission/generate', { month, amountPerCustomer });
    },
    addBonusEntry(data) { return this.post('/commission/bonus', data || {}); },
    updateCommissionStatus(entryId, status) {
        return this.put('/commission/' + encodeURIComponent(String(entryId || '').trim()) + '/status', { status });
    },
    getCommissionSummary(params) {
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/commission/summary' + (q ? ('?' + q) : ''));
    },
    detectBankFormat(headers) { return this.post('/reconciliation/detect-format', { headers }); },
    parseStatement(data, format) { return this.post('/reconciliation/parse', { data, format }); },
    matchPayments(transactions) { return this.post('/reconciliation/match', { transactions }); },
    applyReconciledPayments(payments) { return this.post('/reconciliation/apply', { payments }); },
    manualMatchPayment(transactionRef, customerId, amount) { return this.post('/reconciliation/manual-match', { transactionRef, customerId, amount }); },
    getReconciliationSummary(month) { return this.get('/reconciliation/summary?month=' + (month || '')); },
    getRecentReconciliations() { return this.get('/reconciliation/recent'); },
    exportUnmatched(unmatched) { return this.post('/reconciliation/export-unmatched', { unmatched }); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Smart Import (15) Ã¢â€â‚¬Ã¢â€â‚¬
    parseImport(data, sheetName) { return this.post('/smart-import/parse', { data, sheetName }); },
    validateImportRows(rows, entityType) { return this.post('/smart-import/validate', { rows, entityType }); },
    detectNewEntities(rows, entityType) { return this.post('/smart-import/detect-new', { rows, entityType }); },
    autoCreatePendingEntities(entities, entityType) { return this.post('/smart-import/auto-create', { entities, entityType }); },
    detectSpellingDuplicates(names, entityType) { return this.post('/smart-import/detect-duplicates', { names, entityType }); },
    mergeEntityNames(sourceId, targetId, entityType) { return this.post('/smart-import/merge', { sourceId, targetId, entityType }); },
    propagateNameCorrection(oldName, newName, entityType) { return this.post('/smart-import/propagate-correction', { oldName, newName, entityType }); },
    finalizePendingEntity(id) { return this.put('/smart-import/finalize/' + id); },
    commitImport(rows, entityType, options = {}) {
        const payload = { rows, entityType };
        if (options && typeof options === 'object' && options.approval) payload.approval = options.approval;
        return this.post('/smart-import/commit', payload);
    },
    getImportPreview(rows) { return this.post('/smart-import/preview', { rows }); },
    resolveImportError(index, resolution) { return this.put('/smart-import/resolve-error/' + index, resolution); },
    bulkResolveErrors(resolutions) { return this.post('/smart-import/bulk-resolve', { resolutions }); },
    getPendingEntities() { return this.get('/smart-import/pending'); },
    getImportHistory() { return this.get('/smart-import/history'); },
    deleteImportRecord(id) { return this.del('/smart-import/history/' + id); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ QR / UPI (5) Ã¢â€â‚¬Ã¢â€â‚¬
    getQRConfig() { return this.get('/qr/config'); },
    updateQRConfig(data) { return this.put('/qr/config', data); },
    getUPIDeepLink(customerId, amount, note) { return this.post('/qr/upi-link', { customerId, amount, note }); },
    generateQRCode(customerId, amount, month) { return this.post('/qr/generate', { customerId, amount, month }); },
    getCustomerQRCode(id) { return this.get('/qr/customer/' + id); },
    generateBulkQRCodes(customerIds, month) {
        return this.post('/qr/bulk', { customerIds, month });
    },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Backup (4) Ã¢â€â‚¬Ã¢â€â‚¬
    autoBackup() { return this.post('/backup/auto'); },
    createBackup(label) { return this.post('/backup/create', { label }); },
    listBackups(limit) { return this.get('/backup/list?limit=' + (limit || 20)); },
    restoreFromBackup(backupId) { return this.post('/backup/restore', { backupId }); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Attendance & Duty (6) Ã¢â€â‚¬Ã¢â€â‚¬
    logDutyStart(user) { return this.post('/attendance/duty-start', { user }); },
    logDutyEnd(user) { return this.post('/attendance/duty-end', { user }); },
    listAttendance(date) { return this.get('/attendance?date=' + (date || '')); },
    getAdminNotifications(limit) { return this.get('/attendance/notifications?limit=' + (limit || 50)); },
    generateMonthlySalary(monthOrPayload) {
        const payload = (monthOrPayload && typeof monthOrPayload === 'object' && !Array.isArray(monthOrPayload))
            ? monthOrPayload
            : { month: monthOrPayload };
        return this.post('/attendance/salary', payload);
    },
    getAttendanceSalaryHistory(params) {
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/attendance/salary/history' + (q ? ('?' + q) : ''));
    },
    getAttendanceSalaryRun(runId) {
        return this.get('/attendance/salary/' + encodeURIComponent(String(runId || '').trim()));
    },
    logWhatsAppEvent(data) { return this.post('/attendance/whatsapp-event', data); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Admin Monitor (1) Ã¢â€â‚¬Ã¢â€â‚¬
    getDailyMonitor(date, shift) { return this.get('/admin/daily-monitor?date=' + (date || '') + '&shift=' + (shift || '')); },
    getAdminOrderTimeline(params) {
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/admin/order-timeline' + (q ? ('?' + q) : ''));
    },
    getAdminDeliveryExceptions(params) {
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/admin/delivery/exceptions' + (q ? ('?' + q) : ''));
    },
    getAdminWorkflowTrace(params) {
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/admin/workflow-trace' + (q ? ('?' + q) : ''));
    },
    getAdminEtaTelemetry(params) {
        const q = new URLSearchParams(params || {}).toString();
        return this.get('/admin/eta-telemetry' + (q ? ('?' + q) : ''));
    },
    getIntegrationCutover() {
        return this.get('/admin/integration/cutover');
    },
    updateIntegrationCutover(payload) {
        return this.put('/admin/integration/cutover', payload || {});
    },
    getEtaModelStats(days, driverId) {
        const q = new URLSearchParams({ ...(days ? { days: String(days) } : {}), ...(driverId ? { driverId } : {}) }).toString();
        return this.get('/delivery/eta-model/stats' + (q ? ('?' + q) : ''));
    },

    // Ã¢â€â‚¬Ã¢â€â‚¬ System Test (1) Ã¢â€â‚¬Ã¢â€â‚¬
    testAccess() { return this.get('/system/test-access'); },

    // Ã¢â€â‚¬Ã¢â€â‚¬ Error Logging (6) Ã¢â€â‚¬Ã¢â€â‚¬
    checkErrors() { return this.get('/errors/check'); },
    logError(data) { return this.post('/errors/log', data); },
    testFunction(functionName) { return this.post('/errors/test-function', { functionName }); },
    getErrorReport() { return this.get('/errors/report'); },
    clearOldErrors(days) { return this.del('/errors/clear-old?days=' + (days || 30)); },
    wrapWithErrorLogging(functionName, args) { return this.post('/errors/wrap', { functionName, args }); },

    // Track A.1 - Customer Self-Service / ETA / Autopay
    getSelfServiceProfile(customerId) {
        return this.get('/customer/self-service/profile' + (customerId ? ('?customerId=' + encodeURIComponent(customerId)) : ''));
    },
    selfServicePauseSubscription(subId, startDate, endDate, reason) {
        return this.post('/customer/self-service/subscriptions/' + subId + '/pause', { startDate, endDate, reason });
    },
    listSelfServicePauseRequests(status, month, customerId, limit) {
        const q = new URLSearchParams({
            ...(status ? { status } : {}),
            ...(month ? { month } : {}),
            ...(customerId ? { customerId } : {}),
            ...(limit ? { limit } : {})
        }).toString();
        return this.get('/customer/self-service/pause-requests' + (q ? ('?' + q) : ''));
    },
    selfServiceResumeSubscription(subId, resumeDate) {
        return this.post('/customer/self-service/subscriptions/' + subId + '/resume', { resumeDate });
    },
    selfServiceSkipDay(subId, date, reason) {
        return this.post('/customer/self-service/subscriptions/' + subId + '/skip-day', { date, reason });
    },
    selfServiceAddressChange(address, lat, lng, note) {
        return this.post('/customer/self-service/address-change', { address, lat, lng, note });
    },
    createSupportTicket(data) { return this.post('/customer/self-service/tickets', data); },
    listSupportTickets(status, customerId) {
        const q = new URLSearchParams({ ...(status ? { status } : {}), ...(customerId ? { customerId } : {}) }).toString();
        return this.get('/customer/self-service/tickets' + (q ? ('?' + q) : ''));
    },
    createPaymentIntent(data) { return this.post('/customer/self-service/payment-intents', data); },
    listPaymentIntents(customerId) {
        return this.get('/customer/self-service/payment-intents' + (customerId ? ('?customerId=' + encodeURIComponent(customerId)) : ''));
    },
    updatePaymentIntentStatus(intentId, data) { return this.put('/customer/self-service/payment-intents/' + encodeURIComponent(intentId) + '/status', data || {}); },
    createAutopayMandate(data) { return this.post('/customer/self-service/autopay/mandates', data); },
    listAutopayMandates(customerId) {
        return this.get('/customer/self-service/autopay/mandates' + (customerId ? ('?customerId=' + encodeURIComponent(customerId)) : ''));
    },
    activateAutopayMandate(mandateId) {
        return this.put('/customer/self-service/autopay/mandates/' + encodeURIComponent(mandateId) + '/activate');
    },
    revokeAutopayMandate(mandateId, reason) {
        return this.put('/customer/self-service/autopay/mandates/' + encodeURIComponent(mandateId) + '/revoke', { reason });
    },
    listSelfServiceNotifications(status, limit, customerId) {
        const q = new URLSearchParams({
            ...(status ? { status } : {}),
            ...(limit ? { limit: String(limit) } : {}),
            ...(customerId ? { customerId } : {})
        }).toString();
        return this.get('/customer/self-service/notifications' + (q ? ('?' + q) : ''));
    },
    markSelfServiceNotificationRead(notificationId) {
        return this.put('/customer/self-service/notifications/' + encodeURIComponent(notificationId) + '/read');
    },
    markAllSelfServiceNotificationsRead(customerId) {
        return this.put('/customer/self-service/notifications/read-all', customerId ? { customerId } : {});
    },
    getMyEta(customerId) {
        return this.get('/customer/self-service/eta' + (customerId ? ('?customerId=' + encodeURIComponent(customerId)) : ''));
    },
    postRouteProgress(data) { return this.post('/delivery/route-progress', data); },
    voiceSearchOrder(query, limit) {
        return this.post('/customer/self-service/search/voice', { query, limit });
    },
    ocrParseOrder(data) { return this.post('/customer/self-service/orders/ocr', data); },

    _normalizeDeliveryClarification(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const requestId = raw.requestId || raw.id || raw.reqId || raw.request_id || '';
        const createdBy = raw.createdBy || raw.created_by || raw.requestedBy || '';
        const rawDetails = raw.details;
        let details = {};
        if (typeof rawDetails === 'string') {
            try {
                details = JSON.parse(rawDetails);
            } catch (_e) {
                details = {};
            }
        } else if (rawDetails && typeof rawDetails === 'object') {
            details = rawDetails;
        }
        return {
            ...raw,
            id: requestId,
            requestId,
            status: String(raw.status || 'PENDING').toUpperCase(),
            createdAt: raw.createdAt || raw.created_at || raw.createdat || null,
            createdBy,
            customerId: raw.customerId || raw.customer_id || '',
            customerName: raw.customerName || raw.customer || '',
            note: raw.note || '',
            details
        };
    },

    getDeliveryClarifications(status, date, limit) {
        const params = {};
        const statusValue = String(status || '').trim().toUpperCase();
        const dateValue = String(date || '').trim();
        const knownRequestTypes = ['PAUSE', 'STOP', 'QTY_CHANGE', 'ADD_PRODUCT', 'DISPUTE'];

        if (limit) params.limit = String(limit);
        if (knownRequestTypes.includes(statusValue)) params.type = statusValue;

        return this.listPendingRequests(params).then((payload) => {
            const rows = Array.isArray(payload)
                ? payload
                : (Array.isArray(payload?.requests) ? payload.requests : []);

            return rows
                .map((row) => this._normalizeDeliveryClarification(row))
                .filter(Boolean)
                .filter((row) => {
                    const rowStatus = String(row.status || '').toUpperCase();
                    if (statusValue && !knownRequestTypes.includes(statusValue) && rowStatus !== statusValue) {
                        return false;
                    }
                    if (knownRequestTypes.includes(statusValue) && String(row.type || '').toUpperCase() !== statusValue) {
                        return false;
                    }
                    if (!dateValue || !row.createdAt) return true;
                    return String(row.createdAt).slice(0, 10) === dateValue;
                });
        });
    },

    respondDeliveryClarification(requestId, response, status) {
        const id = String(requestId || '').trim();
        const decision = String(status || '').trim().toUpperCase();

        if (!id) {
            return Promise.reject(new Error('requestId is required'));
        }

        if (decision === 'REJECT' || decision === 'REJECTED') {
            return this.rejectRequest(id, response || 'Rejected');
        }

        if (decision === 'APPROVE' || decision === 'APPROVED') {
            return this.approveRequest(id);
        }

        // Default to approve for backward compatibility.
        return this.approveRequest(id);
    }
};

// Make globally available
window.API = API;



