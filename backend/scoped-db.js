const { db } = require('./database');
const { createIdGenerator } = require('./services/id-generator');
const { getExpectedQty: getPlannedQty } = require('./services/delivery-plan-utils');
const idGenerator = createIdGenerator(db);
const GRID_SUMMARY_STMT_CACHE = new Map();
const SCHEDULE_TYPE_GROUPS = {
    REGULAR: ['DAILY', 'WEEKDAYS'],
    IRREGULAR: ['CUSTOM', 'ONE_TIME'],
    DAY_BY_DAY: ['DAY_BY_DAY']
};

function normalizeProductFilters(value) {
    if (value === undefined || value === null || value === '') return [];
    const list = Array.isArray(value) ? value : String(value).split(',');
    return list.map((item) => String(item || '').trim()).filter(Boolean);
}

const SUBSCRIPTION_FETCH_STATUSES = ['ACTIVE', 'PAUSED', 'STOPPED', 'REGULAR', 'TRIAL', 'IRREGULAR', 'DAY_BY_DAY'];
const SUBSCRIPTION_ACTIVE_STATUSES = ['ACTIVE', 'REGULAR', 'IRREGULAR', 'DAY_BY_DAY', 'TRIAL', 'PAUSED'];
const SUBSCRIPTION_FETCH_STATUS_SQL = SUBSCRIPTION_FETCH_STATUSES.map((s) => `'${s}'`).join(', ');
const SUBSCRIPTION_ACTIVE_STATUS_SQL = SUBSCRIPTION_ACTIVE_STATUSES.map((s) => `'${s}'`).join(', ');


function normalizeComparableDate(value) {
    if (value instanceof Date && Number.isFinite(value.getTime())) {
        return [
            value.getFullYear(),
            String(value.getMonth() + 1).padStart(2, '0'),
            String(value.getDate()).padStart(2, '0')
        ].join('-');
    }
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) return raw.slice(0, 10);
    const match = raw.match(/(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : raw;
}

function normalizeMoney(value) {
    const parsed = Number(value || 0);
    if (!Number.isFinite(parsed)) return 0;
    return Math.round(parsed * 100) / 100;
}

function buildCustomerBillingSnapshot({ tentativeAmount = 0, bill = null, prevBalance = 0, recordedMonthPaid = 0 } = {}) {
    const tentative = normalizeMoney(tentativeAmount);
    const hasMonthBill = !!bill;
    const paid = normalizeMoney(hasMonthBill ? bill.paid_amount : recordedMonthPaid);
    const billed = normalizeMoney(hasMonthBill ? bill.amount : tentative);
    const unbilled = normalizeMoney(Math.max(tentative - billed, 0));
    const monthBalance = normalizeMoney(hasMonthBill ? bill.balance : Math.max(tentative - paid, 0));
    const previousBalance = normalizeMoney(prevBalance);
    const pending = normalizeMoney(Math.max(previousBalance + monthBalance, 0));
    return {
        customerHasMonthBill: hasMonthBill,
        hasMonthBill: hasMonthBill,
        customerTentativeAmount: tentative,
        customerBilledAmount: billed,
        customerUnbilledAmount: unbilled,
        customerMonthPaid: paid,
        customerMonthBalance: monthBalance,
        customerPendingAmount: monthBalance,
        customerBalance: monthBalance,
        customerPrevBalance: previousBalance,
        customerOutstandingAmount: pending
    };
}
function getCachedGridSummaryStmt(cacheKey, sql) {
    if (GRID_SUMMARY_STMT_CACHE.has(cacheKey)) {
        return GRID_SUMMARY_STMT_CACHE.get(cacheKey);
    }
    const stmt = db.prepare(sql);
    GRID_SUMMARY_STMT_CACHE.set(cacheKey, stmt);
    if (GRID_SUMMARY_STMT_CACHE.size > 32) {
        const oldestKey = GRID_SUMMARY_STMT_CACHE.keys().next().value;
        GRID_SUMMARY_STMT_CACHE.delete(oldestKey);
    }
    return stmt;
}

/**
 * Scoped Database Wrapper
 * Injects Area-based filtering into SQL queries based on user role.
 */
class ScopedDb {
    constructor(user, options = {}) {
        this.user = user;
        this.tenantId = String(options.tenantId || 'CITY_DEFAULT');
    }

    /**
     * Get IDs of areas assigned to the user
     */
    getAssignedAreaIds() {
        const role = String(this.user?.role || '').toUpperCase();
        if (role === 'ADMIN') return null; // Admin sees all
        if (!this.user?.email) return [];

        const rows = db.prepare(`
            SELECT a.id 
            FROM areas a
            JOIN user_areas ua ON a.id = ua.area_id
            JOIN users u ON u.id = ua.user_id
            WHERE u.email = ?
        `).all(this.user.email);

        return rows.map(r => r.id);
    }

    buildAreaScopeClause(columnName, areaIds) {
        if (!Array.isArray(areaIds)) return null; // admin / unrestricted
        if (areaIds.length === 0) return '1=0'; // non-admin with no assignments
        return `${columnName} IN (${areaIds.join(',')})`;
    }

    getScopedCustomerByCustomerId(customerId) {
        const externalId = String(customerId || '').trim();
        if (!externalId) return null;

        const role = String(this.user?.role || '').toUpperCase();
        if (role === 'ADMIN') {
            return db.prepare(`
                SELECT id, customer_id, area_id
                FROM customers
                WHERE customer_id = ?
                LIMIT 1
            `).get(externalId);
        }

        const areaIds = this.getAssignedAreaIds();
        if (!Array.isArray(areaIds) || areaIds.length === 0) return null;

        return db.prepare(`
            SELECT id, customer_id, area_id
            FROM customers
            WHERE customer_id = ?
              AND area_id IN (${areaIds.join(',')})
            LIMIT 1
        `).get(externalId);
    }

    getScopedSubscriptionBySubId(subId) {
        const externalSubId = String(subId || '').trim();
        if (!externalSubId) return null;

        const role = String(this.user?.role || '').toUpperCase();
        if (role === 'ADMIN') {
            return db.prepare(`
                SELECT id, sub_id
                FROM subscriptions
                WHERE sub_id = ?
                LIMIT 1
            `).get(externalSubId);
        }

        const areaIds = this.getAssignedAreaIds();
        if (!Array.isArray(areaIds) || areaIds.length === 0) return null;

        return db.prepare(`
            SELECT s.id, s.sub_id
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            WHERE s.sub_id = ?
              AND c.area_id IN (${areaIds.join(',')})
            LIMIT 1
        `).get(externalSubId);
    }

    /**
     * customers: Scoped by Area
     */
    async getCustomers(params = {}) {
        const areaIds = this.getAssignedAreaIds();
        let query = `
            SELECT DISTINCT c.*, a.area_id as "areaName", du.email as "deliveryUserEmail"
            FROM customers c
            LEFT JOIN areas a ON c.area_id = a.id
            LEFT JOIN users du ON c.delivery_user_id = du.id
        `;
        let conditions = [];
        let values = [];
        const productFilters = normalizeProductFilters(params.productId);
        const shiftFilter = String(params.shift || '').trim().toUpperCase();

        if (productFilters.length || shiftFilter) {
            query += ' JOIN subscriptions s_f ON c.id = s_f.customer_id';
            if (productFilters.length) {
                query += ' JOIN products p_f ON s_f.product_id = p_f.id';
                conditions.push('p_f.product_id IN (' + productFilters.map(() => '?').join(', ') + ')');
                values.push(...productFilters);
            }
            if (shiftFilter) {
                conditions.push("UPPER(COALESCE(s_f.shift, 'MORNING')) = ?");
                values.push(shiftFilter);
            }
        }

        const areaClause = this.buildAreaScopeClause('c.area_id', areaIds);
        if (areaClause) {
            conditions.push(areaClause);
        }

        if (params.area) {
            conditions.push('a.area_id = ?');
            values.push(params.area);
        }

        if (params.search) {
            conditions.push('(c.name LIKE ? OR c.mobile LIKE ? OR c.customer_id LIKE ?)');
            const s = `%${params.search}%`;
            values.push(s, s, s);
        }

        if (params.deliveryUserId) {
            const deliveryUser = String(params.deliveryUserId).trim();
            if (/^\d+$/.test(deliveryUser)) {
                conditions.push('c.delivery_user_id = ?');
                values.push(Number(deliveryUser));
            } else {
                conditions.push('du.email = ?');
                values.push(deliveryUser);
            }
        }

        if (params.marketingBy) {
            conditions.push('c.marketing_by = ?');
            values.push(params.marketingBy);
        }

        if (conditions.length > 0) {
            query += ' WHERE ' + conditions.join(' AND ');
        }

        console.log(`[DB] getCustomers Query: ${query} | Params: ${JSON.stringify(values)}`);

        // Pagination: support either `limit` or `pageSize` callers.
        const page = parseInt(params.page || params._page) || 1;
        const limit = parseInt(params.limit || params.pageSize) || 10000;
        const offset = (page - 1) * limit;
        const shouldPaginate =
            params.limit !== undefined ||
            params.pageSize !== undefined ||
            params.page !== undefined ||
            params._page !== undefined;

        const totalQuery = `SELECT COUNT(*) as count FROM (${query}) scoped_customers`;
        const totalRow = await db.getAsync(totalQuery, values);
        const total = Number(totalRow && totalRow.count || 0);
        query += ' ORDER BY c.id ASC';
        if (shouldPaginate) {
            query += ' LIMIT ? OFFSET ?';
            values.push(limit, offset);
        }

        const items = await db.allAsync(query, values);
        return { items, total, page };
    }

    /**
     * deliveries: Scoped by Area (via Customer)
     */
    getDeliveries(month, areaId = null) {
        const assignedAreas = this.getAssignedAreaIds();
        let query = `
            SELECT d.*, c.name as customerName, p.name as productName, a.area_id as areaId
            FROM deliveries d
            JOIN subscriptions s ON d.sub_id = s.id
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
            JOIN areas a ON c.area_id = a.id
            WHERE d.date LIKE ?
        `;
        let values = [`${month}%`];

        const areaClause = this.buildAreaScopeClause('c.area_id', assignedAreas);
        if (areaClause) {
            query += ` AND ${areaClause}`;
        }

        if (areaId) {
            query += ` AND a.area_id = ?`;
            values.push(areaId);
        }

        return db.prepare(query).all(...values);
    }

    /**
     * getGridData: Optimized fetch for Mastersheet
     */
    async getGridData(month, params = {}) {
        const { items: customers, total, page } = await this.getCustomers(params);
        const custIds = customers.map(c => c.id);

        if (custIds.length === 0) {
            return { month, customers: [], totalCustomers: 0, totalRows: 0, scopedCustomerCount: total, page };
        }

        const [gridYear, gridMonth] = month.split('-').map(Number);
        const monthStart = `${month}-01`;
        const nextMonthStart = new Date(Date.UTC(gridYear, gridMonth, 1)).toISOString().slice(0, 10);
        const productFilters = normalizeProductFilters(params.productId);
        const productFilterPlaceholders = productFilters.length ? productFilters.map(() => '?').join(', ') : '';
        const productFilterClause = productFilters.length ? (' AND p.product_id IN (' + productFilterPlaceholders + ')') : '';

        // 1. Fetch all deliveries for these customers in this month
        let delQuery = `
            SELECT d.*, c.customer_id as "custId", p.product_id as "prodStrId"
            FROM deliveries d
            JOIN subscriptions s ON d.sub_id = s.id
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
            WHERE c.id IN (${custIds.join(',')}) AND d.date >= ? AND d.date < ?
        `;
        let delValues = [monthStart, nextMonthStart];
        if (productFilters.length) {
            delQuery += productFilterClause;
            delValues.push(...productFilters);
        }
        const deliveries = await db.allAsync(delQuery, delValues);

        // 2. Fetch all active subscriptions for these customers
        let subQuery = `
            SELECT s.*, c.customer_id as "custId", p.name as "productName", p.product_id as "prodStrId", p.price as "prodPrice"
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
            WHERE c.id IN (${custIds.join(',')}) AND UPPER(COALESCE(s.status, 'ACTIVE')) IN (${SUBSCRIPTION_FETCH_STATUS_SQL})
        `;
        let subValues = [];
        if (productFilters.length) {
            subQuery += productFilterClause;
            subValues.push(...productFilters);
        }
        subQuery += ' ORDER BY s.id ASC';
        const subscriptions = await db.allAsync(subQuery, subValues);

        const scheduleTypeFilter = String(params.scheduleType || '').trim().toUpperCase();
        const scheduleAllowed = scheduleTypeFilter
            ? (SCHEDULE_TYPE_GROUPS[scheduleTypeFilter] || [scheduleTypeFilter])
            : null;
        const filteredSubscriptions = scheduleAllowed
            ? subscriptions.filter((s) => {
                const normalized = String(s.schedule_type || 'DAILY').toUpperCase();
                return scheduleAllowed.includes(normalized);
            })
            : subscriptions;
        const subscriptionStatusFilter = String(params.subscriptionStatus || '').trim().toUpperCase();
        const statusFilteredSubscriptions = subscriptionStatusFilter
            ? filteredSubscriptions.filter((s) => String(s.status || 'ACTIVE').toUpperCase() === subscriptionStatusFilter)
            : filteredSubscriptions;

        // 3. Fetch all overrides
        let ovQuery = `
            SELECT o.*, c.customer_id as "custId", s.sub_id as "subStrId"
            FROM calendar_overrides o
            JOIN subscriptions s ON o.sub_id = s.id
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
            WHERE c.id IN (${custIds.join(',')}) AND o.date >= ? AND o.date < ?
        `;
        let ovValues = [monthStart, nextMonthStart];
        if (productFilters.length) {
            ovQuery += productFilterClause;
            ovValues.push(...productFilters);
        }
        const overrides = await db.allAsync(ovQuery, ovValues);
        let stopOvQuery = `
            SELECT o.*, c.customer_id as "custId", s.sub_id as "subStrId"
            FROM calendar_overrides o
            JOIN subscriptions s ON o.sub_id = s.id
            JOIN customers c ON s.customer_id = c.id
            LEFT JOIN products p ON s.product_id = p.id
            WHERE c.id IN (${custIds.join(',')}) AND UPPER(COALESCE(o.action, '')) = 'STOP' AND o.date < ?
        `;
        let stopOvValues = [nextMonthStart];
        if (productFilters.length) {
            stopOvQuery += productFilterClause;
            stopOvValues.push(...productFilters);
        }
        const stopOverrides = await db.allAsync(stopOvQuery, stopOvValues);

        const billRows = await db.allAsync(`
            SELECT customer_id, amount, paid_amount, balance
            FROM bills
            WHERE month = ?
              AND customer_id IN (${custIds.join(',')})
        `, [month]);

        const paymentRows = await db.allAsync(`
            SELECT customer_id, COALESCE(SUM(amount), 0) as month_paid
            FROM payments
            WHERE date >= ?
              AND date < ?
              AND customer_id IN (${custIds.join(',')})
            GROUP BY customer_id
        `, [monthStart, nextMonthStart]);

        const [y, m_num] = month.split('-').map(Number);
        const daysInMonth = new Date(y, m_num, 0).getDate();
        const todayStr = normalizeComparableDate(new Date());
        const dayKeys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

        // Map data for O(1) lookup
        const delMap = {};
        deliveries.forEach(d => {
            const key = `${d.custId}|${d.date}|${d.prodStrId}`;
            delMap[key] = d;
        });

        const subMap = {};
        statusFilteredSubscriptions.forEach(s => {
            if (!subMap[s.custId]) subMap[s.custId] = [];
            subMap[s.custId].push(s);
        });

        const ovMap = {};
        overrides.forEach(o => {
            const key = `${o.custId}|${o.date}|${o.subStrId}`;
            ovMap[key] = o;
        });
        const stopMap = {};
        stopOverrides.forEach((o) => {
            const key = `${o.custId}|${o.subStrId}`;
            if (!stopMap[key] || String(o.date || '') < String(stopMap[key].date || '')) {
                stopMap[key] = { date: o.date, reason: o.reason || null };
            }
        });
        const billMap = {};
        billRows.forEach(b => {
            billMap[b.customer_id] = b;
        });

        const paymentMap = {};
        paymentRows.forEach((p) => {
            paymentMap[p.customer_id] = normalizeMoney(p.month_paid || 0);
        });

        const getExpectedQty = (sub, dateObj, dateStr) => getPlannedQty(sub, dateObj, dateStr);

        const gridRows = [];
        const customerBillingSeed = new Map();
        customers.forEach(c => {
            const subs = subMap[c.customer_id] || [];
            subs.forEach(s => {
                const rowLifecycleStatus = String(s.status || 'ACTIVE').toUpperCase();
                const days = [];
                let rowTotalQty = 0;

                for (let d = 1; d <= daysInMonth; d++) {
                    const dateStr = `${month}-${String(d).padStart(2, '0')}`;
                    const dateObj = new Date(`${dateStr}T00:00:00`);
                    const isFuture = dateStr >= todayStr;
                    const stopInfo = stopMap[`${c.customer_id}|${s.sub_id}`] || null;
                    const stopActive = !!(stopInfo && stopInfo.date && dateStr >= stopInfo.date);
                    const expectedQty = stopActive ? 0 : getExpectedQty(s, dateObj, dateStr);
                    const lifecycleStatus = rowLifecycleStatus;
                    let dailyQty = 0;
                    let stat = 'NONE';
                    let isOv = false;
                    let action = null;
                    let reason = null;
                    let deliveryStatus = '';
                    let overrideStatus = '';

                    // 1. Check Deliveries
                    const delKey = `${c.customer_id}|${dateStr}|${s.prodStrId}`;
                    const del = delMap[delKey];

                    // 2. Check Overrides
                    const ovKey = `${c.customer_id}|${dateStr}|${s.sub_id}`;
                    const ov = ovMap[ovKey];

                    if (del) {
                        dailyQty = Number(del.qty || 0);
                        deliveryStatus = String(del.status || (dailyQty > 0 ? 'DONE' : 'PENDING')).toUpperCase();
                        stat = deliveryStatus;
                        isOv = !!ov || stopActive;
                    } else if (stopActive) {
                        action = 'STOP';
                        overrideStatus = 'STOP';
                        reason = stopInfo && stopInfo.reason ? stopInfo.reason : null;
                        stat = 'STOPPED';
                        isOv = true;
                    } else if (ov) {
                        action = String(ov.action || '').toUpperCase();
                        overrideStatus = action || 'QTY_CHANGE';
                        reason = ov.reason || null;
                        dailyQty = (action === 'SKIP' || action === 'PAUSE' || action === 'STOP')
                            ? 0
                            : (ov.new_qty !== null ? Number(ov.new_qty || 0) : expectedQty);
                        stat = action === 'PAUSE' ? 'PAUSED' : (action === 'SKIP' ? 'SKIPPED' : (action === 'STOP' ? 'STOPPED' : 'OVERRIDE'));
                        isOv = true;
                    } else if (expectedQty > 0) {
                        dailyQty = expectedQty;
                        stat = isFuture ? 'AUTO' : 'EXPECTED';
                    } else if (lifecycleStatus === 'PAUSED') {
                        stat = 'PAUSED';
                    } else if (lifecycleStatus === 'STOPPED') {
                        stat = 'STOPPED';
                    } else {
                        stat = 'NO_DELIVERY';
                    }
                    rowTotalQty += Number(dailyQty || 0);
                    const scheduleStatus = expectedQty > 0 ? (isFuture ? 'AUTO' : 'EXPECTED') : 'NO_DELIVERY';
                    const marker = dailyQty > 0
                        ? ''
                        : (stat === 'PAUSED' ? 'P' : (stat === 'STOPPED' ? 'ST' : (stat === 'SKIPPED' ? 'SK' : '')));
                    const statusTrail = [
                        `Lifecycle:${lifecycleStatus}`,
                        deliveryStatus ? `Delivery:${deliveryStatus}` : '',
                        overrideStatus ? `Override:${overrideStatus}` : '',
                        `Plan:${scheduleStatus}`
                    ].filter(Boolean);
                    days.push({
                        qty: dailyQty,
                        status: stat,
                        ov: isOv,
                        action,
                        reason,
                        expectedQty,
                        lifecycleStatus,
                        deliveryStatus,
                        overrideStatus,
                        scheduleStatus,
                        statusTrail,
                        marker,
                        hasActual: !!del
                    });
                }

                const price = Number(s.price || s.prodPrice || 0) || 0;
                const bill = billMap[c.id] || null;
                const prevBalance = Number(c.prev_balance || 0);
                const rowAmount = normalizeMoney(rowTotalQty * price);
                const customerKey = String(c.customer_id || "");
                const recordedMonthPaid = Number(paymentMap[c.id] || 0);
                const currentSeed = customerBillingSeed.get(customerKey) || {
                    customerId: customerKey,
                    customerPk: Number(c.id || 0) || null,
                    prevBalance,
                    tentativeAmount: 0,
                    bill,
                    recordedMonthPaid: 0
                };
                currentSeed.tentativeAmount = normalizeMoney(Number(currentSeed.tentativeAmount || 0) + rowAmount);
                currentSeed.prevBalance = prevBalance;
                currentSeed.bill = bill || currentSeed.bill || null;
                currentSeed.recordedMonthPaid = normalizeMoney(Math.max(Number(currentSeed.recordedMonthPaid || 0), recordedMonthPaid));
                customerBillingSeed.set(customerKey, currentSeed);

                const monthPaid = Number(bill?.paid_amount || recordedMonthPaid || 0);
                const monthBalance = Number(bill?.balance || Math.max(rowAmount - monthPaid, 0) || 0);

                gridRows.push({
                    customerPk: Number(c.id || 0) || null,
                    customerId: c.customer_id,
                    name: c.name,
                    mobile: c.mobile,
                    areaId: c.areaName || c.area_id,
                    subscriptionId: s.sub_id,
                    productId: s.prodStrId,
                    productName: s.productName,
                    shift: s.shift || '',
                    deliveryUserEmail: c.deliveryUserEmail || '',
                    marketingBy: c.marketing_by || '',
                    defaultQty: s.default_qty,
                    status: rowLifecycleStatus,
                    days,
                    totalQty: rowTotalQty,
                    totalAmount: rowAmount,
                    prevBalance,
                    monthPaid,
                    balance: monthBalance
                });
            });
        });

        const customerBillingMap = new Map();
        customerBillingSeed.forEach((entry, key) => {
            customerBillingMap.set(key, buildCustomerBillingSnapshot({
                tentativeAmount: entry.tentativeAmount,
                bill: entry.bill,
                prevBalance: entry.prevBalance,
                recordedMonthPaid: entry.recordedMonthPaid
            }));
        });

        gridRows.forEach((row) => {
            const customerKey = String(row.customerId || "");
            const customerBilling = customerBillingMap.get(customerKey);
            if (!customerBilling) return;
            Object.assign(row, customerBilling);
        });

        const totalRows = gridRows.length;
        const totalGridCustomers = new Set(gridRows.map((row) => String(row.customerId || ''))).size;

        return {
            month,
            daysInMonth,
            customers: gridRows,
            totalCustomers: totalRows,
            totalRows,
            totalGridCustomers,
            scopedCustomerCount: total,
            page
        };
    }

    /**
     * backfillDeliveryLogs: bulk upsert delivery rows for past/today dates.
     */
    backfillDeliveryLogs(date, rows = [], options = {}) {
        const safeDate = String(date || '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(safeDate)) {
            throw new Error('Valid date is required');
        }
        const today = normalizeComparableDate(new Date());
        if (safeDate > today) {
            throw new Error('Backfill is allowed for today/past dates only');
        }

        const sourceRows = Array.isArray(rows) ? rows : [];
        if (!sourceRows.length) {
            return { total: 0, updated: 0, failed: 0, results: [] };
        }

        const maxRows = Math.max(1, Math.min(5000, Number(options.maxRows || 1500)));
        if (sourceRows.length > maxRows) {
            throw new Error(`Too many rows for backfill. Max allowed: ${maxRows}`);
        }

        const normalizedRows = sourceRows.map((row) => ({
            customerId: String(row && row.customerId || '').trim(),
            productId: String(row && row.productId || '').trim(),
            subscriptionId: String(row && row.subscriptionId || '').trim(),
            qty: Number(row && row.qty || 0)
        }));

        const findSubBySubIdStmt = db.prepare(`
            SELECT s.id, s.sub_id as subId, p.product_id as productId
            FROM subscriptions s
            LEFT JOIN products p ON s.product_id = p.id
            WHERE s.customer_id = ?
              AND UPPER(COALESCE(s.status, 'ACTIVE')) IN (${SUBSCRIPTION_FETCH_STATUS_SQL})
              AND s.sub_id = ?
            ORDER BY s.id ASC
            LIMIT 1
        `);
        const findSubByProductStmt = db.prepare(`
            SELECT s.id, s.sub_id as subId, p.product_id as productId
            FROM subscriptions s
            LEFT JOIN products p ON s.product_id = p.id
            WHERE s.customer_id = ?
              AND UPPER(COALESCE(s.status, 'ACTIVE')) IN (${SUBSCRIPTION_FETCH_STATUS_SQL})
              AND p.product_id = ?
            ORDER BY s.id ASC
            LIMIT 1
        `);
        const findAnySubStmt = db.prepare(`
            SELECT s.id, s.sub_id as subId, p.product_id as productId
            FROM subscriptions s
            LEFT JOIN products p ON s.product_id = p.id
            WHERE s.customer_id = ?
              AND UPPER(COALESCE(s.status, 'ACTIVE')) IN (${SUBSCRIPTION_FETCH_STATUS_SQL})
            ORDER BY s.id ASC
            LIMIT 1
        `);
        const findExistingDeliveryStmt = db.prepare('SELECT id FROM deliveries WHERE sub_id = ? AND date = ?');
        const updateDeliveryStmt = db.prepare(`
            UPDATE deliveries
            SET qty = ?, status = ?, notes = ?
            WHERE id = ?
        `);
        const insertDeliveryStmt = db.prepare(`
            INSERT INTO deliveries (sub_id, customer_id, product_id, shift, date, qty, status, notes)
            VALUES (
                ?,
                (SELECT customer_id FROM subscriptions WHERE id = ?),
                (SELECT product_id FROM subscriptions WHERE id = ?),
                (SELECT shift FROM subscriptions WHERE id = ?),
                ?, ?, ?, ?
            )
        `);

        const upsertOne = (row) => {
            if (!row.customerId) throw new Error('customerId is required');
            if (!Number.isFinite(row.qty) || row.qty < 0) throw new Error('qty must be >= 0');

            const scopedCustomer = this.getScopedCustomerByCustomerId(row.customerId);
            if (!scopedCustomer) throw new Error('Customer not found or access denied');

            let sub = null;
            if (row.subscriptionId) {
                sub = findSubBySubIdStmt.get(scopedCustomer.id, row.subscriptionId);
            } else if (row.productId) {
                sub = findSubByProductStmt.get(scopedCustomer.id, row.productId);
            } else {
                sub = findAnySubStmt.get(scopedCustomer.id);
            }
            if (!sub) throw new Error('Active subscription not found');

            const status = row.qty > 0 ? 'DONE' : 'SKIPPED';
            const existing = findExistingDeliveryStmt.get(sub.id, safeDate);
            if (existing) {
                updateDeliveryStmt.run(row.qty, status, 'Grid backfill bulk update', existing.id);
            } else {
                insertDeliveryStmt.run(sub.id, sub.id, sub.id, sub.id, safeDate, row.qty, status, 'Grid backfill bulk update');
            }

            return {
                customerId: row.customerId,
                subscriptionId: String(sub.subId || ''),
                productId: String(sub.productId || ''),
                qty: row.qty
            };
        };

        const results = [];
        let updated = 0;
        let failed = 0;
        const atomic = options && options.atomic === true;

        if (atomic) {
            const runAtomic = db.transaction((items) => {
                return items.map((item, index) => ({ index, ok: true, ...upsertOne(item) }));
            });
            const txResults = runAtomic(normalizedRows);
            updated = txResults.length;
            results.push(...txResults);
            return {
                total: normalizedRows.length,
                updated,
                failed,
                results
            };
        }

        normalizedRows.forEach((item, index) => {
            try {
                const out = upsertOne(item);
                updated += 1;
                results.push({ index, ok: true, ...out });
            } catch (e) {
                failed += 1;
                results.push({
                    index,
                    ok: false,
                    customerId: item.customerId,
                    subscriptionId: item.subscriptionId,
                    productId: item.productId,
                    qty: item.qty,
                    error: String((e && e.message) || 'Row update failed')
                });
            }
        });

        return {
            total: normalizedRows.length,
            updated,
            failed,
            results
        };
    }

    /**
     * addSubscription: Atomic subscription creation
     */
    addSubscription(data) {
        const { customerId, productId, defaultQty, shift, startDate, scheduleType, price } = data;
        const scheduleRaw = data && Object.prototype.hasOwnProperty.call(data, 'schedule')
            ? data.schedule
            : data?.scheduleJson;
        const scheduleJson = typeof scheduleRaw === 'string'
            ? (String(scheduleRaw || '').trim() || null)
            : (scheduleRaw && typeof scheduleRaw === 'object' ? JSON.stringify(scheduleRaw) : null);

        const subId = idGenerator.nextSubscriptionId();

        // Find internal IDs with scope checks
        const cust = this.getScopedCustomerByCustomerId(customerId);
        const prod = db.prepare('SELECT id FROM products WHERE product_id = ?').get(productId);

        if (!cust) throw new Error('Customer not found or access denied');
        if (!prod) throw new Error('Product not found');

        const stmt = db.prepare(`
            INSERT INTO subscriptions (sub_id, customer_id, product_id, default_qty, shift, start_date, schedule_type, schedule_json, price, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')
        `);

        const result = stmt.run(subId, cust.id, prod.id, defaultQty || 1, shift || 'MORNING', startDate || null, scheduleType || 'DAILY', scheduleJson, price || null);
        return { success: true, subId, id: result.lastInsertRowid };
    }

    /**
     * setOverride: Set or update a calendar override
     */
    setOverride(subId, date, action, qty = null, reason = '') {
        const sub = this.getScopedSubscriptionBySubId(subId);
        if (!sub) throw new Error('Subscription not found or access denied');

        // Check if override already exists
        const existing = db.prepare('SELECT id FROM calendar_overrides WHERE sub_id = ? AND date = ?').get(sub.id, date);

        if (existing) {
            db.prepare('UPDATE calendar_overrides SET action = ?, new_qty = ?, reason = ? WHERE id = ?')
                .run(action, qty, reason, existing.id);
        } else {
            db.prepare('INSERT INTO calendar_overrides (sub_id, date, action, new_qty, reason) VALUES (?, ?, ?, ?, ?)')
                .run(sub.id, date, action, qty, reason);
        }
        return { success: true };
    }

    /**
     * getCustomerCalendar: Fetch detailed daily breakdown for calendar
     */
    getCustomerCalendar(customerId, month) {
        const role = (this.user.role || '').toUpperCase();
        if (!['ADMIN', 'DELIVERY', 'MARKETING'].includes(role)) {
            throw new Error('Unauthorized');
        }

        const areaIds = this.getAssignedAreaIds();
        let cust = null;
        if (role === 'ADMIN') {
            cust = db.prepare('SELECT * FROM customers WHERE customer_id = ?').get(customerId);
        } else if (Array.isArray(areaIds) && areaIds.length > 0) {
            cust = db.prepare(`SELECT * FROM customers WHERE customer_id = ? AND area_id IN (${areaIds.join(',')})`).get(customerId);
        }
        if (!cust) throw new Error('Customer not found or access denied');

        const monthStr = /^\d{4}-\d{2}$/.test(String(month || ''))
            ? String(month)
            : normalizeComparableDate(new Date()).slice(0, 7);
        const [year, mon] = monthStr.split('-').map(Number);
        const daysInMonth = new Date(year, mon, 0).getDate();
        const monthStart = `${monthStr}-01`;
        const monthEndExclusive = new Date(Date.UTC(year, mon, 1)).toISOString().slice(0, 10);
        const todayStr = normalizeComparableDate(new Date());
        const dayKeys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

        const subs = db.prepare(`
            SELECT
                s.*,
                p.product_id as product_code,
                p.name as product_name,
                p.unit as unit,
                p.price as default_price
            FROM subscriptions s
            LEFT JOIN products p ON s.product_id = p.id
            WHERE s.customer_id = ? AND UPPER(COALESCE(s.status, 'ACTIVE')) IN (${SUBSCRIPTION_FETCH_STATUS_SQL})
        `).all(cust.id);

        const deliveries = db.prepare(`
            SELECT d.*
            FROM deliveries d
            JOIN subscriptions s ON d.sub_id = s.id
            WHERE s.customer_id = ? AND d.date >= ? AND d.date < ?
        `).all(cust.id, monthStart, monthEndExclusive);

        const overrides = db.prepare(`
            SELECT o.*
            FROM calendar_overrides o
            JOIN subscriptions s ON o.sub_id = s.id
            WHERE s.customer_id = ? AND o.date >= ? AND o.date < ?
        `).all(cust.id, monthStart, monthEndExclusive);
        const stopOverrides = db.prepare(`
            SELECT o.*
            FROM calendar_overrides o
            JOIN subscriptions s ON o.sub_id = s.id
            WHERE s.customer_id = ? AND UPPER(COALESCE(o.action, '')) = 'STOP' AND o.date < ?
        `).all(cust.id, monthEndExclusive);

        const deliveryMap = {};
        deliveries.forEach(d => {
            deliveryMap[`${d.sub_id}|${d.date}`] = d;
        });

        const overrideMap = {};
        overrides.forEach(o => {
            overrideMap[`${o.sub_id}|${o.date}`] = o;
        });
        const stopMap = {};
        stopOverrides.forEach((o) => {
            const key = String(o.sub_id || '');
            if (!stopMap[key] || String(o.date || '') < String(stopMap[key].date || '')) {
                stopMap[key] = { date: o.date, reason: o.reason || '' };
            }
        });
        const getExpectedQty = (sub, dateObj, dateStr) => getPlannedQty(sub, dateObj, dateStr);

        let monthTotal = 0;
        let monthDeliveries = 0;
        let monthSkipped = 0;
        const days = [];

        for (let d = 1; d <= daysInMonth; d++) {
            const dateStr = `${monthStr}-${String(d).padStart(2, '0')}`;
            const dateObj = new Date(`${dateStr}T00:00:00`);
            const dayKey = dayKeys[dateObj.getDay()];
            const dayData = {
                date: dateStr,
                day: dayKey,
                dayNum: d,
                products: [],
                disputes: [],
                dayCost: 0,
                hasDelivery: false,
                isSkipped: false,
                isPaused: false,
                isStopped: false
            };

            subs.forEach(sub => {
                const lifecycleStatus = String(sub.status || 'ACTIVE').toUpperCase();
                const stopInfo = stopMap[String(sub.id || '')] || null;
                const stopActive = !!(stopInfo && stopInfo.date && dateStr >= stopInfo.date);
                let expectedQty = stopActive ? 0 : getExpectedQty(sub, dateObj, dateStr);
                let hasOverride = false;
                let overrideType = '';
                let overrideReason = '';

                const override = overrideMap[`${sub.id}|${dateStr}`];
                if (stopActive) {
                    hasOverride = true;
                    overrideType = 'STOP';
                    overrideReason = stopInfo.reason || '';
                } else if (override) {
                    hasOverride = true;
                    overrideType = String(override.action || '').toUpperCase();
                    overrideReason = override.reason || '';
                    if (overrideType === 'SKIP' || overrideType === 'PAUSE' || overrideType === 'STOP') {
                        expectedQty = 0;
                        if (overrideType === 'SKIP') dayData.isSkipped = true;
                        if (overrideType === 'PAUSE') dayData.isPaused = true;
                    } else if (override.new_qty !== null && override.new_qty !== undefined) {
                        expectedQty = Number(override.new_qty) || 0;
                    }
                }

                if (stopActive) {
                    dayData.isStopped = true;
                }
                if (lifecycleStatus === 'PAUSED') {
                    dayData.isPaused = true;
                }

                const actual = deliveryMap[`${sub.id}|${dateStr}`];
                const actualQty = actual ? Number(actual.qty || 0) : null;
                const deliveryStatus = actual
                    ? String(actual.status || (actualQty > 0 ? 'DONE' : 'PENDING')).toUpperCase()
                    : '';
                const scheduleStatus = expectedQty > 0 ? (dateStr < todayStr ? 'EXPECTED' : 'UPCOMING') : 'NO_DELIVERY';

                let status;
                if (actual) {
                    status = deliveryStatus;
                } else if (expectedQty <= 0) {
                    if (overrideType === 'PAUSE') status = 'PAUSED';
                    else if (overrideType === 'SKIP') status = 'SKIPPED';
                    else if (overrideType === 'STOP') status = 'STOPPED';
                    else if (lifecycleStatus === 'PAUSED') status = 'PAUSED';
                    else if (lifecycleStatus === 'STOPPED') status = 'STOPPED';
                    else status = 'NO_DELIVERY';
                } else {
                    status = scheduleStatus;
                }
                const unitPrice = Number(sub.price || sub.default_price || 0) || 0;
                const billableQty = actualQty !== null ? actualQty : expectedQty;
                const cost = billableQty * unitPrice;
                dayData.dayCost += cost;

                if (actual || expectedQty > 0) {
                    dayData.hasDelivery = true;
                    monthDeliveries++;
                }
                if (hasOverride && expectedQty === 0) {
                    monthSkipped++;
                }
                const statusTrail = [
                    `Lifecycle:${lifecycleStatus}`,
                    deliveryStatus ? `Delivery:${deliveryStatus}` : '',
                    overrideType ? `Override:${overrideType}` : '',
                    `Plan:${scheduleStatus}`
                ].filter(Boolean);

                dayData.products.push({
                    subId: sub.sub_id,
                    productId: sub.product_code || sub.product_id,
                    productName: sub.product_name || sub.product_code || '',
                    unit: sub.unit || '',
                    shift: sub.shift || 'MORNING',
                    expectedQty,
                    actualQty,
                    status,
                    lifecycleStatus,
                    deliveryStatus,
                    scheduleStatus,
                    price: unitPrice,
                    cost,
                    hasOverride,
                    overrideType,
                    overrideReason,
                    statusTrail
                });
            });

            monthTotal += dayData.dayCost;
            days.push(dayData);
        }

        const deliveryDays = days.filter(day => day.hasDelivery).length;
        const summary = {
            totalCost: monthTotal,
            totalDeliveries: monthDeliveries,
            skippedDays: monthSkipped,
            deliveryDays,
            avgPerDay: deliveryDays > 0 ? Math.round(monthTotal / deliveryDays) : 0,
            productBreakdown: []
        };

        subs.forEach(sub => {
            let prodTotal = 0;
            let prodDays = 0;
            days.forEach(day => {
                day.products.forEach(p => {
                    if (p.subId === sub.sub_id && (Number(p.expectedQty || 0) > 0 || Number(p.actualQty || 0) > 0)) {
                        prodTotal += p.cost;
                        prodDays++;
                    }
                });
            });
            summary.productBreakdown.push({
                productName: sub.product_name || sub.product_code || '',
                unit: sub.unit || '',
                days: prodDays,
                total: prodTotal,
                avgQty: Number(sub.default_qty) || 0
            });
        });

        return {
            month: monthStr,
            customerId: cust.customer_id,
            days,
            subscriptions: subs.map(sub => ({
                subId: sub.sub_id,
                productId: sub.product_code || sub.product_id,
                productName: sub.product_name || sub.product_code || '',
                defaultQty: Number(sub.default_qty) || 0,
                status: sub.status,
                unit: sub.unit || '',
                shift: sub.shift || 'MORNING',
                price: Number(sub.price || sub.default_price || 0) || 0
            })),
            summary
        };
    }

    /**
     * recordPayment: Add a payment and potentially update balance
     */
    recordPayment(customerId, amount, method, notes = '', options = {}) {
        const cust = this.getScopedCustomerByCustomerId(customerId);
        if (!cust) throw new Error('Customer not found or access denied');

        const idempotencyKey = options?.idempotencyKey ? String(options.idempotencyKey).trim() : '';
        if (idempotencyKey) {
            const existing = db.prepare(`
                SELECT id
                FROM payments
                WHERE idempotency_key = ?
                LIMIT 1
            `).get(idempotencyKey);
            if (existing) {
                return { success: true, paymentId: Number(existing.id), idempotent: true };
            }
        }

        const paymentDate = options?.paymentDate ? String(options.paymentDate) : new Date().toISOString();
        const source = options?.source ? String(options.source) : 'BILLING';
        const reference = options?.reference ? String(options.reference) : '';
        const approvedBy = options?.approvedBy ? String(options.approvedBy) : null;
        const tenantId = options?.tenantId ? String(options.tenantId) : this.tenantId;
        const stmt = db.prepare(`
            INSERT INTO payments (
                customer_id, amount, date, method, notes, source, reference, approved, approved_by, approved_at, idempotency_key, tenant_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?)
        `);
        const result = stmt.run(
            cust.id,
            amount,
            paymentDate,
            method,
            notes,
            source,
            reference,
            approvedBy ? 1 : 0,
            approvedBy,
            idempotencyKey || null,
            tenantId || 'CITY_DEFAULT'
        );

        return { success: true, paymentId: result.lastInsertRowid };
    }

    /**
     * getCustomerLedger: Fetch payment history for a customer
     */
    getCustomerLedger(customerId) {
        const cust = this.getScopedCustomerByCustomerId(customerId);
        if (!cust) return [];

        return db.prepare(`
            SELECT * FROM payments 
            WHERE customer_id = ? 
            ORDER BY date DESC
        `).all(cust.id);
    }

    /**
     * getOverdueCustomers: Find customers with unpaid bills
     */
    getOverdueCustomers(options = {}) {
        const minDaysCandidate = typeof options === 'number'
            ? options
            : Number(options?.minDays ?? options?.overdueDays ?? 40);
        const minDays = Number.isFinite(minDaysCandidate) ? Math.max(0, Math.round(minDaysCandidate)) : 40;
        const assignedAreas = this.getAssignedAreaIds();
        let query =             `
            SELECT
                c.id as customerPk,
                c.customer_id as customerId,
                c.name,
                c.mobile,
                c.area_id as areaId,
                c.status,
                b.month,
                b.balance
            FROM customers c
            JOIN bills b ON c.id = b.customer_id
            WHERE COALESCE(b.balance, 0) > 0
        `;
        let values = [];

        const areaClause = this.buildAreaScopeClause('c.area_id', assignedAreas);
        if (areaClause) {
            query += ` AND ${areaClause}`;
        }

        query += ' ORDER BY c.name ASC, b.month ASC';
        const rows = db.prepare(query).all(...values);
        const byCustomer = new Map();
        const now = new Date();
        const calcDueDate = (monthStr) => {
            const match = String(monthStr || '').match(/^(\d{4})-(\d{2})$/);
            if (!match) return null;
            const year = Number(match[1]);
            const month = Number(match[2]);
            return new Date(year, month, 3, 0, 0, 0, 0);
        };
        const calcDays = (date) => {
            if (!(date instanceof Date) || Number.isNaN(date.getTime())) return 0;
            return Math.max(0, Math.floor((now.getTime() - date.getTime()) / 86400000));
        };

        for (const row of (Array.isArray(rows) ? rows : [])) {
            const customerId = row.customerId || row.customerid || row.customer_id || '';
            if (!customerId) continue;
            const overdueDays = calcDays(calcDueDate(row.month));
            if (overdueDays < minDays) continue;
            const key = String(customerId);
            let entry = byCustomer.get(key);
            if (!entry) {
                entry = {
                    customerPk: Number(row.customerPk || row.customerpk || 0) || null,
                    customerId: key,
                    name: row.name || '',
                    mobile: row.mobile || '',
                    areaId: row.areaId || row.areaid || '',
                    status: row.status || '',
                    totalDue: 0,
                    balance: 0,
                    overdueMonths: 0,
                    oldestDueDays: 0,
                    trustScore: null,
                    trustLabel: null,
                    trustBucket: null
                };
                byCustomer.set(key, entry);
            }
            const balance = Number(row.balance || 0);
            if (balance <= 0) continue;
            entry.totalDue += balance;
            entry.balance += balance;
            entry.overdueMonths += 1;
            entry.oldestDueDays = Math.max(entry.oldestDueDays, overdueDays);
        }

        return Array.from(byCustomer.values())
            .filter((entry) => Number(entry.totalDue || 0) > 0)
            .sort((a, b) => Number(b.totalDue || 0) - Number(a.totalDue || 0));
    }

    // getGridSummary: Calculate scoped KPIs for the mastersheet
    async getGridSummary(month, options = {}) {
        const summaryMonth = String(month || "").trim() || normalizeComparableDate(new Date()).slice(0, 7);
        const gridData = await this.getGridData(summaryMonth);
        const rows = Array.isArray(gridData?.customers) ? gridData.customers : [];
        const customerIds = new Set();
        const activeCustomerIds = new Set();
        let monthBill = 0;
        let monthPaid = 0;
        let outstanding = 0;

        rows.forEach((row) => {
            const customerId = String(row?.customerId || "").trim();
            if (!customerId) return;
            const rowStatus = String(row?.status || "").toUpperCase();
            if (SUBSCRIPTION_ACTIVE_STATUSES.includes(rowStatus)) {
                activeCustomerIds.add(customerId);
            }
            if (customerIds.has(customerId)) return;
            customerIds.add(customerId);
            monthBill += Number(row?.customerBilledAmount || 0);
            monthPaid += Number(row?.customerMonthPaid || 0);
            outstanding += Number(row?.customerPendingAmount || 0);
        });

        const overdueDaysCandidate = Number(options?.overdueDays ?? options?.minDays ?? 40);
        const overdueDays = Number.isFinite(overdueDaysCandidate) ? Math.max(0, Math.round(overdueDaysCandidate)) : 40;
        const overdueCount = this.getOverdueCustomers({ minDays: overdueDays }).length;

        const today = normalizeComparableDate(new Date());
        const todayMonth = today.slice(0, 7);
        const todayGrid = summaryMonth === todayMonth ? gridData : await this.getGridData(todayMonth);
        const todayRows = Array.isArray(todayGrid?.customers) ? todayGrid.customers : [];
        const todayIndex = Math.max(0, Number(today.slice(8, 10)) - 1);
        let todayDeliveries = 0;
        let todayDone = 0;
        todayRows.forEach((row) => {
            const day = Array.isArray(row?.days) ? row.days[todayIndex] : null;
            if (!day || typeof day !== "object") return;
            const qty = Number(day.qty || 0);
            const expectedQty = Number(day.expectedQty || 0);
            const status = String(day.status || "").toUpperCase();
            const deliveryStatus = String(day.deliveryStatus || "").toUpperCase();
            const countsForToday = qty > 0 || (
                expectedQty > 0 &&
                !["SKIPPED", "PAUSED", "STOPPED", "NO_DELIVERY"].includes(status)
            );
            if (!countsForToday) return;
            todayDeliveries += 1;
            if (status === "DONE" || deliveryStatus === "DONE") {
                todayDone += 1;
            }
        });

        return {
            totalCustomers: Number(gridData?.scopedCustomerCount || 0),
            activeCustomers: Number(activeCustomerIds.size || 0),
            monthBill: normalizeMoney(monthBill),
            monthPaid: normalizeMoney(monthPaid),
            outstanding: normalizeMoney(outstanding),
            overdueCount: Number(overdueCount || 0),
            todayDeliveries: Number(todayDeliveries || 0),
            todayDone: Number(todayDone || 0)
        };
    }

    /**
     * createCustomer: Add a new customer
     */
    createCustomer(data) {
        const {
            name, mobile, address, areaId, initialBalance, paymentMode,
            subArea, deliveryUserId, marketingBy, status, lat, lng, housePhotoUrl, email
        } = data;

        const customerId = idGenerator.nextCustomerId();
        let areaIntId = null;
        let resolvedAreaId = areaId ? String(areaId) : null;
        let deliveryIntId = null;
        const assignedAreaIds = this.getAssignedAreaIds();

        if (Array.isArray(assignedAreaIds) && assignedAreaIds.length === 0) {
            throw new Error('No assigned areas');
        }

        if (areaId) {
            const area = db.prepare('SELECT id FROM areas WHERE area_id = ?').get(areaId);
            if (!area) throw new Error('Invalid areaId');
            areaIntId = area.id;
            if (Array.isArray(assignedAreaIds) && !assignedAreaIds.includes(areaIntId)) {
                throw new Error('Area access denied');
            }
        } else if (Array.isArray(assignedAreaIds)) {
            if (assignedAreaIds.length !== 1) {
                throw new Error('areaId is required');
            }
            areaIntId = assignedAreaIds[0];
            const assignedArea = db.prepare('SELECT area_id FROM areas WHERE id = ?').get(areaIntId);
            if (!assignedArea) throw new Error('Assigned area not found');
            resolvedAreaId = assignedArea.area_id;
        }

        if (deliveryUserId) {
            const duser = db.prepare('SELECT id FROM users WHERE email = ?').get(deliveryUserId);
            if (duser) deliveryIntId = duser.id;
        }

        const normalizedSubArea = subArea ? String(subArea).trim() : '';
        if (areaIntId && normalizedSubArea) {
            const existingSubArea = db.prepare(`
                SELECT sub_area_id as subAreaId
                FROM sub_areas
                WHERE area_id = ?
                  AND lower(name) = lower(?)
                LIMIT 1
            `).get(areaIntId, normalizedSubArea);
            if (!existingSubArea) {
                let subAreaId = idGenerator.nextSubAreaId();
                while (db.prepare('SELECT id FROM sub_areas WHERE sub_area_id = ?').get(subAreaId)) {
                    subAreaId = idGenerator.nextSubAreaId();
                }
                db.prepare(`
                    INSERT INTO sub_areas (sub_area_id, area_id, name, created_at)
                    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
                `).run(subAreaId, areaIntId, normalizedSubArea);
            }
        }

        const stmt = db.prepare(`
            INSERT INTO customers (
                customer_id, name, mobile, address, area_id, sub_area, 
                delivery_user_id, marketing_by, payment_mode, status, 
                prev_balance, balance, lat, lng, house_photo_url, email,
                created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        const now = new Date().toISOString();
        const initialBal = Number(initialBalance) || 0;

        const info = stmt.run(
            customerId, name, mobile, address, areaIntId, normalizedSubArea || null,
            deliveryIntId, marketingBy || null, paymentMode || 'CASH', status || 'ACTIVE',
            initialBal, initialBal, lat || null, lng || null, housePhotoUrl || null, email || null,
            now, now
        );

        return {
            id: info.lastInsertRowid,
            customerId,
            name,
            mobile,
            areaId: resolvedAreaId,
            balance: initialBal
        };
    }

    /**
     * changeSubscriptionStatus: Update status
     */
    changeSubscriptionStatus(subId, status, reason = '') {
        const nextStatus = String(status || '').trim().toUpperCase();
        if (!nextStatus) throw new Error('status is required');

        const sub = this.getScopedSubscriptionBySubId(subId);
        if (!sub) throw new Error('Subscription not found or access denied');
        const before = db.prepare(`
            SELECT customer_id, sub_id, status
            FROM subscriptions
            WHERE id = ?
            LIMIT 1
        `).get(sub.id) || {};

        db.prepare(`
            UPDATE subscriptions
            SET status = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(nextStatus, sub.id);

        try {
            const requestId = `SUBSTAT${Date.now()}`;
            db.prepare(`
                INSERT INTO requests (request_id, customer_id, type, details, status, created_by, created_at, updated_at)
                VALUES (?, ?, 'SUBSCRIPTION_STATUS', ?, 'APPROVED', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            `).run(
                requestId,
                before.customer_id || null,
                JSON.stringify({
                    subId: before.sub_id || sub.sub_id,
                    fromStatus: String(before.status || '').toUpperCase() || 'UNKNOWN',
                    toStatus: nextStatus,
                    reason: String(reason || '')
                }),
                this.user?.email || 'SYSTEM'
            );
        } catch (_trailError) {
            // Status change itself must succeed even if the optional audit insert fails.
        }

        return { success: true, subId: sub.sub_id, status: nextStatus, reason: String(reason || '') };
    }
}

module.exports = ScopedDb;



