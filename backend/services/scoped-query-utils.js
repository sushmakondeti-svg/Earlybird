function createScopedQueryUtils({ db }) {
    function getScopedAreaIds(req) {
        const areaIds = req.db.getAssignedAreaIds();
        if (!Array.isArray(areaIds)) return null; // admin/global
        return areaIds.map(a => Number(a)).filter(a => Number.isInteger(a) && a > 0);
    }

    function buildAreaScopeCondition(areaIds, columnName = 'c.area_id') {
        if (!Array.isArray(areaIds)) return null;
        if (!areaIds.length) return '1=0';
        return `${columnName} IN (${areaIds.join(',')})`;
    }

    function appendScopedAreaCondition(req, conditions, columnName = 'c.area_id') {
        const areaIds = getScopedAreaIds(req);
        const scopeCondition = buildAreaScopeCondition(areaIds, columnName);
        if (scopeCondition) conditions.push(scopeCondition);
    }

    function resolveScopedCustomer(req, customerId) {
        return req.db.getScopedCustomerByCustomerId(customerId);
    }

    function resolveScopedSubscription(req, subId) {
        return req.db.getScopedSubscriptionBySubId(subId);
    }

    function resolveScopedDelivery(req, deliveryId) {
        const id = Number(deliveryId);
        if (!Number.isInteger(id) || id <= 0) return null;

        const areaIds = getScopedAreaIds(req);
        if (!Array.isArray(areaIds)) {
            return db.prepare(`
                SELECT id
                FROM deliveries
                WHERE id = ?
                LIMIT 1
            `).get(id);
        }
        if (!areaIds.length) return null;

        return db.prepare(`
            SELECT d.id
            FROM deliveries d
            JOIN subscriptions s ON d.sub_id = s.id
            JOIN customers c ON s.customer_id = c.id
            WHERE d.id = ?
              AND c.area_id IN (${areaIds.join(',')})
            LIMIT 1
        `).get(id);
    }

    function resolveScopedAlert(req, alertId) {
        const externalAlertId = String(alertId || '').trim();
        if (!externalAlertId) return null;

        const areaIds = getScopedAreaIds(req);
        if (!Array.isArray(areaIds)) {
            return db.prepare(`
                SELECT id
                FROM alerts
                WHERE alert_id = ?
                LIMIT 1
            `).get(externalAlertId);
        }

        const areaScope = buildAreaScopeCondition(areaIds, 'c.area_id');
        if (!areaScope) return null;

        return db.prepare(`
            SELECT a.id
            FROM alerts a
            JOIN customers c ON a.customer_id = c.id
            WHERE a.alert_id = ?
              AND ${areaScope}
            LIMIT 1
        `).get(externalAlertId);
    }

    return {
        getScopedAreaIds,
        buildAreaScopeCondition,
        appendScopedAreaCondition,
        resolveScopedCustomer,
        resolveScopedSubscription,
        resolveScopedDelivery,
        resolveScopedAlert
    };
}

module.exports = {
    createScopedQueryUtils
};
