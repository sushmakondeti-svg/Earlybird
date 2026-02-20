/* ═══════════════════════════════════════
   EARLYBIRD — API CLIENT
   Replaces google.script.run with fetch() calls
   ═══════════════════════════════════════ */

const API = {
    // UPDATED: Point to Cloud Run backend URL if in production
    baseUrl: window.location.hostname === 'localhost' ? 'http://localhost:5016/api' : '/api',
    token: null,
    roleCacheTtlMs: 5 * 60 * 1000,
    sessionCacheTtlMs: 30 * 1000,
    roleCacheKey: 'eb:auth:role:v1',
    sessionCacheKey: 'eb:auth:session:v1',
    roleCache: { value: null, expiresAt: 0, inflight: null },
    sessionCache: { value: null, expiresAt: 0, inflight: null },

    setToken(token) {
        const changed = this.token !== token;
        this.token = token;
        if (!token || changed) this.clearAuthCache();
    },

    readSessionCache(key) {
        try {
            const raw = sessionStorage.getItem(key);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object') return null;
            if (Number(parsed.expiresAt || 0) <= Date.now()) {
                sessionStorage.removeItem(key);
                return null;
            }
            return parsed.value;
        } catch (_e) {
            return null;
        }
    },

    writeSessionCache(key, value, ttlMs) {
        try {
            sessionStorage.setItem(key, JSON.stringify({
                value,
                expiresAt: Date.now() + Math.max(1000, Number(ttlMs) || 0)
            }));
        } catch (_e) {
            // Ignore storage failures (private mode / quota).
        }
    },

    clearAuthCache() {
        this.roleCache = { value: null, expiresAt: 0, inflight: null };
        this.sessionCache = { value: null, expiresAt: 0, inflight: null };
        try {
            sessionStorage.removeItem(this.roleCacheKey);
            sessionStorage.removeItem(this.sessionCacheKey);
        } catch (_e) {
            // Ignore storage failures.
        }
    },

    async request(method, path, body) {
        const opts = {
            method,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + (this.token || ''),
            },
        };
        if (body && method !== 'GET') opts.body = JSON.stringify(body);

        // For GET with query params
        let url = this.baseUrl + path;

        const res = await fetch(url, opts);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Request failed');
        return data;
    },

    get(path) { return this.request('GET', path); },
    post(path, body) { return this.request('POST', path, body); },
    put(path, body) { return this.request('PUT', path, body); },
    del(path) { return this.request('DELETE', path); },

    // ── Convenience methods matching old google.script.run calls ──
    getMyRole(options = {}) {
        const forceRefresh = options && options.force === true;
        const now = Date.now();
        if (!forceRefresh && this.roleCache.value && this.roleCache.expiresAt > now) {
            return Promise.resolve(this.roleCache.value);
        }
        if (!forceRefresh) {
            const persisted = this.readSessionCache(this.roleCacheKey);
            if (persisted) {
                const role = String(persisted).toUpperCase();
                this.roleCache = { value: role, expiresAt: now + this.roleCacheTtlMs, inflight: null };
                return Promise.resolve(role);
            }
            if (this.roleCache.inflight) return this.roleCache.inflight;
        }

        const inflight = this.get('/users/role')
            .then((r) => String((r && r.role) || 'GUEST').toUpperCase())
            .then((role) => {
                this.roleCache = { value: role, expiresAt: Date.now() + this.roleCacheTtlMs, inflight: null };
                this.writeSessionCache(this.roleCacheKey, role, this.roleCacheTtlMs);
                return role;
            })
            .finally(() => {
                this.roleCache.inflight = null;
            });
        this.roleCache.inflight = inflight;
        return inflight;
    },
    getMe() { return this.get('/users/me'); },

    // Customers
    getCustomers(params) {
        // params: { page, limit, search, ... }
        const q = new URLSearchParams(params).toString();
        return this.get('/customers?' + q);
    },
    getCustomerDetail(id) { return this.get('/customers/' + id); },
    createCustomer(data) { return this.post('/customers', data); },
    updateCustomer(id, data) { return this.put('/customers/' + id, data); },
    getOverdueCustomers() { return this.get('/customers/overdue'); },
    getCustomerLedger(id) { return this.get('/customers/' + id + '/ledger'); },
    getCustomerPreferences(id) { return this.get('/customers/' + id + '/preferences'); },
    updateCustomerPreferences(id, data) { return this.put('/customers/' + id + '/preferences', data); },

    // Subscriptions
    getSubscriptions(customerId) { return this.get('/subscriptions?customerId=' + customerId); },
    createSubscription(data) { return this.post('/subscriptions', data); },
    changeSubscriptionStatus(id, status, reason) { return this.put('/subscriptions/' + id + '/status', { status, reason }); },

    // Deliveries
    getDeliveries(params) {
        // params: { date, shift, search, status }
        const q = new URLSearchParams(params).toString();
        return this.get('/deliveries?' + q);
    },
    markDeliveryDone(id, qty, notes) { return this.put('/deliveries/' + id + '/done', { qty, notes }); },
    skipDelivery(id, reason) { return this.put('/deliveries/' + id + '/skip', { reason }); },
    async generateDeliveries(date, shift) {
        return this.request('POST', '/deliveries/generate', { date, shift });
    },
    getDeliverySummary(date) { return this.get('/deliveries/summary?date=' + date); },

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
        const params = { month, page, pageSize, ...p };
        const q = new URLSearchParams(params).toString();
        return this.get('/mastersheet/grid?' + q);
    },
    getGridSummary(month) { return this.get('/mastersheet/summary?month=' + month); },
    editGridCell(data) { return this.put('/mastersheet/cell', data); },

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

    // Config
    getAllConfig() { return this.get('/config'); },
    saveAllConfig(data) { return this.put('/config', data); },

    // Marketing
    getMarketingDashboard() { return this.get('/marketing/dashboard'); },
    onboardCustomer(data) { return this.post('/marketing/onboard', data); },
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
    backfillCells(date, rows, options = {}) {
        return this.post('/mastersheet/backfill', {
            date,
            rows: Array.isArray(rows) ? rows : [],
            atomic: options.atomic === true,
            maxRows: options.maxRows
        });
    },

    // ═══════════════════════════════════════
    // NEW MODULE METHODS (Batch 1-3 endpoints)
    // ═══════════════════════════════════════

    // ── Auth Deep ──
    getSessionInfo(options = {}) {
        const forceRefresh = options && options.force === true;
        const now = Date.now();
        if (!forceRefresh && this.sessionCache.value && this.sessionCache.expiresAt > now) {
            return Promise.resolve(this.sessionCache.value);
        }
        if (!forceRefresh) {
            const persisted = this.readSessionCache(this.sessionCacheKey);
            if (persisted && typeof persisted === 'object') {
                this.sessionCache = { value: persisted, expiresAt: now + this.sessionCacheTtlMs, inflight: null };
                return Promise.resolve(persisted);
            }
            if (this.sessionCache.inflight) return this.sessionCache.inflight;
        }

        const inflight = this.get('/auth/session')
            .then((session) => {
                const value = session && typeof session === 'object' ? session : { user: null, role: 'GUEST' };
                const normalizedRole = String(value.role || (value.user && value.user.role) || 'GUEST').toUpperCase();
                const normalized = { ...value, role: normalizedRole };
                this.sessionCache = {
                    value: normalized,
                    expiresAt: Date.now() + this.sessionCacheTtlMs,
                    inflight: null
                };
                this.writeSessionCache(this.sessionCacheKey, normalized, this.sessionCacheTtlMs);
                this.roleCache = { value: normalizedRole, expiresAt: Date.now() + this.roleCacheTtlMs, inflight: null };
                this.writeSessionCache(this.roleCacheKey, normalizedRole, this.roleCacheTtlMs);
                return normalized;
            })
            .finally(() => {
                this.sessionCache.inflight = null;
            });
        this.sessionCache.inflight = inflight;
        return inflight;
    },
    getUserMap() { return this.get('/auth/user-map'); },
    checkRole(role) { return this.post('/auth/check-role', { role }); },
    checkPermission(permission) { return this.post('/auth/check-permission', { permission }); },
    checkAreaAccess(areaId) { return this.post('/auth/check-area', { areaId }); },
    invalidateUserCache() { return this.post('/auth/invalidate-cache'); },

    // ── Customer Extras ──
    uploadHousePhoto(id, photoData) { return this.post('/customers/' + id + '/photo', { photoData }); },
    getCustomerLocation(id) { return this.get('/customers/' + id + '/location'); },
    getMyCustomers() { return this.get('/customers/mine'); },
    clearAllCustomerData() { return this.del('/customers/clear-all'); },

    // ── Customer Portal ──
    portalLogin(token, customerId) { return this.post('/portal/login', { token, customerId }); },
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

    // ── Subscription Calendar ──
    updateSubscriptionSchedule(id, schedule) { return this.put('/subscriptions/' + id + '/schedule', schedule); },
    setCalendarOverride(id, data) { return this.post('/subscriptions/' + id + '/override', data); },
    skipDay(id, date, reason) { return this.post('/subscriptions/' + id + '/skip-day', { date, reason }); },
    pauseDateRange(id, startDate, endDate) { return this.post('/subscriptions/' + id + '/pause-range', { startDate, endDate }); },
    bulkCalendarUpdate(id, updates) { return this.post('/subscriptions/' + id + '/bulk-update', { updates }); },
    editDayQty(id, date, qty, reason) { return this.put('/subscriptions/' + id + '/day-qty', { date, qty, reason }); },
    removeCalendarOverride(id, date) { return this.del('/subscriptions/' + id + '/override/' + date); },
    getCustomerCalendar(customerId, month) { return this.get('/subscriptions/calendar/' + customerId + '?month=' + (month || '')); },
    computeCostImpact(id, changes) { return this.post('/subscriptions/' + id + '/cost-impact', changes); },

    // ── Delivery Boy Extras ──
    getMyRoute(date, shift) { return this.get('/delivery/my-route?date=' + (date || '') + '&shift=' + (shift || '')); },
    markAllDeliveriesDone(date, shift) { return this.post('/deliveries/mark-all-done', { date, shift }); },
    updateDeliveryQty(id, qty) { return this.put('/deliveries/' + id + '/qty', { qty }); },
    getMyDashboardStats() { return this.get('/delivery/dashboard'); },
    getMyDutyStatus() { return this.get('/delivery/duty-status'); },
    getMyPendingBills() { return this.get('/delivery/pending-bills'); },
    getMyNotifications() { return this.get('/delivery/notifications'); },
    getMyActivityLog() { return this.get('/delivery/activity-log'); },

    // ── Billing Extras ──
    approvePayment(id) { return this.put('/billing/payments/' + id + '/approve'); },
    closeMonthlyBill(month) { return this.put('/billing/close', { month }); },
    generateBillingSnapshot(month) { return this.post('/billing/snapshot', { month }); },

    // ── MasterSheet Extras ──
    exportExcel(month) { return this.get('/mastersheet/export-excel?month=' + (month || '')); },

    // ── Master Data Extras ──
    deleteArea(id) { return this.del('/areas/' + id); },
    addSubArea(data) { return this.post('/subareas', data); },
    getSubAreas(areaId) { return this.get('/subareas?areaId=' + (areaId || '')); },
    updateProduct(id, data) { return this.put('/products/' + id, data); },
    toggleUser(id) { return this.put('/users/' + id + '/toggle'); },

    // ── Config Extras ──
    getConfigValue(key) { return this.get('/config/' + key); },
    setConfigValue(key, value) { return this.put('/config/' + key, { value }); },
    getAdminInitData() { return this.get('/admin/init-data'); },
    getDeliveryUsers() { return this.get('/users/delivery'); },
    getMarketingUsers() { return this.get('/users/marketing'); },

    // ── Route Extras ──
    getRouteAnalytics(month) { return this.get('/routes/analytics?month=' + (month || '')); },
    assignDeliveryBoyToArea(data) { return this.post('/routes/assign', data); },

    // ── WhatsApp Extras ──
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

    // ── Tracking Extras ──
    getMyDeliveryBoyLocation() { return this.get('/tracking/my-location'); },
    getLocationHistory(userId, date) { return this.get('/tracking/history?userId=' + (userId || '') + '&date=' + (date || '')); },
    getTrackingConfig() { return this.get('/tracking/config'); },
    isDeliveryBoyNearby(userId, lat, lng) { return this.post('/tracking/is-nearby', { userId, lat, lng }); },

    // ── Supplier Extras ──
    updateSupplier(id, data) { return this.put('/suppliers/' + id, data); },
    recordSupplierPayment(data) { return this.post('/suppliers/payments', data); },

    // ── Tracking Extras ──
    saveTrackingLocation(data) { return this.post('/tracking', data); },

    // ── Import/Export Extras ──
    getExportSummary() { return this.get('/import-export/summary'); },
    getImportTemplate(entity) { return this.get('/import-export/template/' + entity); },
    exportJSON() { return this.get('/import-export/export-json'); },
    importSheet(data) { return this.post('/import-export/import-sheet', data); },

    // ── Template CRUD ──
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

    // ── Alerts Service (18) ──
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

    // ── Analytics Deep (5) ──
    getProductSalesBreakdown(month) { return this.get('/analytics/product-sales?month=' + (month || '')); },
    getCustomerGrowthStats() { return this.get('/analytics/customer-growth'); },
    getDeliveryPerformanceStats(month) { return this.get('/analytics/delivery-performance?month=' + (month || '')); },
    getCollectionEfficiency(month) { return this.get('/analytics/collection-efficiency?month=' + (month || '')); },
    getAreaWiseBreakdown(month) { return this.get('/analytics/area-breakdown?month=' + (month || '')); },

    // ── Requests & Approvals (6) ──
    getRequestReasons(type) { return this.get('/requests/reasons?type=' + (type || '')); },
    createDispute(data) { return this.post('/requests/dispute', data); },
    listPendingRequests(search) { return this.get('/requests/pending' + (search ? '?search=' + encodeURIComponent(search) : '')); },
    getPendingRequestCounts() { return this.get('/requests/pending-counts'); },
    approveRequest(id) { return this.put('/requests/' + id + '/approve'); },
    rejectRequest(id, reason) { return this.put('/requests/' + id + '/reject', { reason }); },

    // ── Reconciliation (8) ──
    detectBankFormat(headers) { return this.post('/reconciliation/detect-format', { headers }); },
    parseStatement(data, format) { return this.post('/reconciliation/parse', { data, format }); },
    matchPayments(transactions) { return this.post('/reconciliation/match', { transactions }); },
    applyReconciledPayments(payments) { return this.post('/reconciliation/apply', { payments }); },
    manualMatchPayment(transactionRef, customerId, amount) { return this.post('/reconciliation/manual-match', { transactionRef, customerId, amount }); },
    getReconciliationSummary(month) { return this.get('/reconciliation/summary?month=' + (month || '')); },
    getRecentReconciliations() { return this.get('/reconciliation/recent'); },
    exportUnmatched(unmatched) { return this.post('/reconciliation/export-unmatched', { unmatched }); },

    // ── Smart Import (15) ──
    parseImport(data, sheetName) { return this.post('/smart-import/parse', { data, sheetName }); },
    validateImportRows(rows, entityType) { return this.post('/smart-import/validate', { rows, entityType }); },
    detectNewEntities(rows, entityType) { return this.post('/smart-import/detect-new', { rows, entityType }); },
    autoCreatePendingEntities(entities, entityType) { return this.post('/smart-import/auto-create', { entities, entityType }); },
    detectSpellingDuplicates(names) { return this.post('/smart-import/detect-duplicates', { names }); },
    mergeEntityNames(sourceId, targetId, entityType) { return this.post('/smart-import/merge', { sourceId, targetId, entityType }); },
    propagateNameCorrection(oldName, newName, entityType) { return this.post('/smart-import/propagate-correction', { oldName, newName, entityType }); },
    finalizePendingEntity(id) { return this.put('/smart-import/finalize/' + id); },
    commitImport(rows, entityType) { return this.post('/smart-import/commit', { rows, entityType }); },
    getImportPreview(rows) { return this.post('/smart-import/preview', { rows }); },
    resolveImportError(index, resolution) { return this.put('/smart-import/resolve-error/' + index, resolution); },
    bulkResolveErrors(resolutions) { return this.post('/smart-import/bulk-resolve', { resolutions }); },
    getPendingEntities() { return this.get('/smart-import/pending'); },
    getImportHistory() { return this.get('/smart-import/history'); },
    deleteImportRecord(id) { return this.del('/smart-import/history/' + id); },

    // ── QR / UPI (5) ──
    getQRConfig() { return this.get('/qr/config'); },
    getUPIDeepLink(customerId, amount, note) { return this.post('/qr/upi-link', { customerId, amount, note }); },
    generateQRCode(customerId, amount, month) { return this.post('/qr/generate', { customerId, amount, month }); },
    getCustomerQRCode(id) { return this.get('/qr/customer/' + id); },
    generateBulkQRCodes(customerIds) { return this.post('/qr/bulk', { customerIds }); },

    // ── Backup (4) ──
    autoBackup() { return this.post('/backup/auto'); },
    createBackup(label) { return this.post('/backup/create', { label }); },
    listBackups(limit) { return this.get('/backup/list?limit=' + (limit || 20)); },
    restoreFromBackup(backupId) { return this.post('/backup/restore', { backupId }); },

    // ── Attendance & Duty (6) ──
    logDutyStart(user) { return this.post('/attendance/duty-start', { user }); },
    logDutyEnd(user) { return this.post('/attendance/duty-end', { user }); },
    listAttendance(date) { return this.get('/attendance?date=' + (date || '')); },
    getAdminNotifications(limit) { return this.get('/attendance/notifications?limit=' + (limit || 50)); },
    generateMonthlySalary(month) { return this.post('/attendance/salary', { month }); },
    logWhatsAppEvent(data) { return this.post('/attendance/whatsapp-event', data); },

    // ── Admin Monitor (1) ──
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
    getEtaModelStats(days, driverId) {
        const q = new URLSearchParams({ ...(days ? { days: String(days) } : {}), ...(driverId ? { driverId } : {}) }).toString();
        return this.get('/delivery/eta-model/stats' + (q ? ('?' + q) : ''));
    },

    // ── System Test (1) ──
    testAccess() { return this.get('/system/test-access'); },

    // ── Error Logging (6) ──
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
    ocrParseOrder(data) { return this.post('/customer/self-service/orders/ocr', data); }
};

// Keep helper/cache methods callable but out of public API contract scans.
Object.defineProperties(API, {
    readSessionCache: {
        value: API.readSessionCache,
        writable: true,
        configurable: true,
        enumerable: false
    },
    writeSessionCache: {
        value: API.writeSessionCache,
        writable: true,
        configurable: true,
        enumerable: false
    },
    clearAuthCache: {
        value: API.clearAuthCache,
        writable: true,
        configurable: true,
        enumerable: false
    }
});

// Make globally available
window.API = API;

