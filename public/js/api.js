/* ═══════════════════════════════════════
   EARLYBIRD — API CLIENT
   Replaces google.script.run with fetch() calls
   ═══════════════════════════════════════ */

const API = {
    // UPDATED: Point to Cloud Run backend URL if in production
    baseUrl: window.location.hostname === 'localhost' ? 'http://localhost:5000/api' : 'https://earlybird-api-earlybirdgas-22a1d-as.a.run.app/api',
    token: null,

    setToken(token) {
        this.token = token;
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
    getMyRole() { return this.get('/users/role').then(r => r.role); },
    getMe() { return this.get('/users/me'); },

    // Customers
    getCustomers(params) {
        const q = new URLSearchParams(params).toString();
        return this.get('/customers?' + q);
    },
    getCustomerDetail(id) { return this.get('/customers/' + id); },
    createCustomer(data) { return this.post('/customers', data); },
    updateCustomer(id, data) { return this.put('/customers/' + id, data); },
    getOverdueCustomers() { return this.get('/customers/overdue'); },

    // Subscriptions
    getSubscriptions(customerId) { return this.get('/subscriptions?customerId=' + customerId); },
    createSubscription(data) { return this.post('/subscriptions', data); },
    changeSubscriptionStatus(id, status, reason) { return this.put('/subscriptions/' + id + '/status', { status, reason }); },

    // Deliveries
    getDeliveries(params) {
        const q = new URLSearchParams(params).toString();
        return this.get('/deliveries?' + q);
    },
    markDeliveryDone(id, qty, notes) { return this.put('/deliveries/' + id + '/done', { qty, notes }); },
    skipDelivery(id, reason) { return this.put('/deliveries/' + id + '/skip', { reason }); },
    generateDeliveries(date, shift) { return this.post('/deliveries/generate', { date, shift }); },
    getDeliverySummary(date) { return this.get('/deliveries/summary?date=' + date); },

    // Billing
    getBills(month, customerId) {
        let q = 'month=' + month;
        if (customerId) q += '&customerId=' + customerId;
        return this.get('/billing?' + q);
    },
    recordPayment(data) { return this.post('/billing/payment', data); },
    getPayments(customerId) { return this.get('/billing/payments?customerId=' + customerId); },

    // Mastersheet
    getMasterSheetGrid(month, productId, page, pageSize) {
        const q = new URLSearchParams({ month, productId: productId || '', page: page || 1, pageSize: pageSize || 50 }).toString();
        return this.get('/mastersheet/grid?' + q);
    },
    getGridSummary(month) { return this.get('/mastersheet/summary?month=' + month); },
    editGridCell(data) { return this.put('/mastersheet/cell', data); },

    // Products & Areas
    getProducts() { return this.get('/products'); },
    getActiveProducts() { return this.get('/products/active'); },
    createProduct(data) { return this.post('/products', data); },
    getAreas() { return this.get('/areas'); },
    createArea(data) { return this.post('/areas', data); },

    // Users
    getUsers() { return this.get('/users'); },
    createUser(data) { return this.post('/users', data); },

    // Config
    getAllConfig() { return this.get('/config'); },
    saveAllConfig(data) { return this.put('/config', data); },

    // Marketing
    getMarketingDashboard() { return this.get('/marketing/dashboard'); },
    onboardCustomer(data) { return this.post('/marketing/onboard', data); },
    submitRequest(data) { return this.post('/marketing/request', data); },
    getMyRequests() { return this.get('/marketing/requests'); },

    // Analytics
    getAnalytics(month) { return this.get('/analytics?month=' + (month || '')); },
};

// Make globally available
window.API = API;
