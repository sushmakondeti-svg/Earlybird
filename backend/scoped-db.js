const { db } = require('./database');
const { createIdGenerator } = require('./services/id-generator');
const idGenerator = createIdGenerator(db);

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
    getCustomers(params = {}) {
        const areaIds = this.getAssignedAreaIds();
        let query = `
            SELECT DISTINCT c.*, a.area_id as areaName, du.email as deliveryUserEmail
            FROM customers c
            LEFT JOIN areas a ON c.area_id = a.id
            LEFT JOIN users du ON c.delivery_user_id = du.id
        `;
        let conditions = [];
        let values = [];

        if (params.productId || params.shift) {
            query += ' JOIN subscriptions s_f ON c.id = s_f.customer_id';
            if (params.productId) {
                query += ' JOIN products p_f ON s_f.product_id = p_f.id';
                conditions.push('p_f.product_id = ?');
                values.push(params.productId);
            }
            if (params.shift) {
                conditions.push('s_f.shift = ?');
                values.push(params.shift);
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

        if (params.status) {
            conditions.push('c.status = ?');
            values.push(params.status);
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

        const totalQuery = `SELECT COUNT(*) as count FROM (${query})`;
        const total = db.prepare(totalQuery).get(...values).count;

        query += ' ORDER BY c.name ASC';
        if (shouldPaginate) {
            query += ' LIMIT ? OFFSET ?';
            values.push(limit, offset);
        }

        const items = db.prepare(query).all(...values);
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
            JOIN products p ON s.product_id = p.id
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
    getGridData(month, params = {}) {
        const { items: customers, total, page } = this.getCustomers(params);
        const custIds = customers.map(c => c.id);

        if (custIds.length === 0) return { month, customers: [], total, page };

        // 1. Fetch all deliveries for these customers in this month
        let delQuery = `
            SELECT d.*, c.customer_id as custId, p.product_id as prodStrId
            FROM deliveries d
            JOIN subscriptions s ON d.sub_id = s.id
            JOIN customers c ON s.customer_id = c.id
            JOIN products p ON s.product_id = p.id
            WHERE c.id IN (${custIds.join(',')}) AND d.date LIKE ?
        `;
        let delValues = [`${month}%`];
        if (params.productId) {
            delQuery += ' AND p.product_id = ?';
            delValues.push(params.productId);
        }
        const deliveries = db.prepare(delQuery).all(...delValues);

        // 2. Fetch all active subscriptions for these customers
        let subQuery = `
            SELECT s.*, c.customer_id as custId, p.name as productName, p.product_id as prodStrId, p.price as prodPrice
            FROM subscriptions s
            JOIN customers c ON s.customer_id = c.id
            JOIN products p ON s.product_id = p.id
            WHERE c.id IN (${custIds.join(',')}) AND s.status IN ('ACTIVE', 'PAUSED')
        `;
        let subValues = [];
        if (params.productId) {
            subQuery += ' AND p.product_id = ?';
            subValues.push(params.productId);
        }
        const subscriptions = db.prepare(subQuery).all(...subValues);

        // 3. Fetch all overrides
        let ovQuery = `
            SELECT o.*, c.customer_id as custId, s.sub_id as subStrId
            FROM calendar_overrides o
            JOIN subscriptions s ON o.sub_id = s.id
            JOIN customers c ON s.customer_id = c.id
            JOIN products p ON s.product_id = p.id
            WHERE c.id IN (${custIds.join(',')}) AND o.date LIKE ?
        `;
        let ovValues = [`${month}%`];
        if (params.productId) {
            ovQuery += ' AND p.product_id = ?';
            ovValues.push(params.productId);
        }
        const overrides = db.prepare(ovQuery).all(...ovValues);

        const billRows = db.prepare(`
            SELECT customer_id, amount, paid_amount, balance
            FROM bills
            WHERE month = ?
              AND customer_id IN (${custIds.join(',')})
        `).all(month);

        const [y, m_num] = month.split('-').map(Number);
        const daysInMonth = new Date(y, m_num, 0).getDate();
        const todayStr = new Date().toISOString().slice(0, 10);
        const dayKeys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

        // Map data for O(1) lookup
        const delMap = {};
        deliveries.forEach(d => {
            const key = `${d.custId}|${d.date}|${d.prodStrId}`;
            delMap[key] = d;
        });

        const subMap = {};
        subscriptions.forEach(s => {
            if (!subMap[s.custId]) subMap[s.custId] = [];
            subMap[s.custId].push(s);
        });

        const ovMap = {};
        overrides.forEach(o => {
            const key = `${o.custId}|${o.date}|${o.subStrId}`;
            ovMap[key] = o;
        });

        const billMap = {};
        billRows.forEach(b => {
            billMap[b.customer_id] = b;
        });

        const parseSchedule = (raw) => {
            if (!raw) return {};
            if (typeof raw === 'object') return raw;
            try {
                return JSON.parse(raw);
            } catch (_e) {
                return {};
            }
        };

        const getExpectedQty = (sub, dateObj, dateStr) => {
            const subStatus = String(sub.status || '').toUpperCase();
            if (subStatus === 'PAUSED') return 0;
            if (sub.start_date && String(sub.start_date) > dateStr) return 0;

            const scheduleType = String(sub.schedule_type || 'DAILY').toUpperCase();
            const schedule = parseSchedule(sub.schedule_json);
            const defaultQty = Number(sub.default_qty) || 0;
            const dayKey = dayKeys[dateObj.getDay()];

            if (scheduleType === 'DAILY') return defaultQty;

            if (scheduleType === 'WEEKDAYS') {
                const hasScheduleMap = schedule && typeof schedule === 'object' && Object.keys(schedule).length > 0;
                if (hasScheduleMap) {
                    const mapped = Number(schedule[dayKey]);
                    return Number.isFinite(mapped) ? mapped : 0;
                }
                // Fallback to classic weekdays behavior when no map is present.
                return dateObj.getDay() >= 1 && dateObj.getDay() <= 5 ? defaultQty : 0;
            }

            if (scheduleType === 'CUSTOM' || scheduleType === 'DAY_BY_DAY') {
                if (Array.isArray(schedule.dates)) {
                    return schedule.dates.includes(dateStr) ? (defaultQty || 1) : 0;
                }
                const byDate = Number(schedule[dateStr]);
                if (Number.isFinite(byDate)) return byDate;
                const byDay = Number(schedule[dayKey]);
                if (Number.isFinite(byDay)) return byDay;
                return 0;
            }

            return defaultQty;
        };

        const gridRows = [];
        customers.forEach(c => {
            const subs = subMap[c.customer_id] || [];
            subs.forEach(s => {
                const days = [];
                let rowTotalQty = 0;

                for (let d = 1; d <= daysInMonth; d++) {
                    const dateStr = `${month}-${String(d).padStart(2, '0')}`;
                    const dateObj = new Date(`${dateStr}T00:00:00`);
                    const isFuture = dateStr >= todayStr;
                    const expectedQty = getExpectedQty(s, dateObj, dateStr);
                    let dailyQty = 0;
                    let stat = 'NONE';
                    let isOv = false;
                    let action = null;
                    let reason = null;

                    // 1. Check Deliveries
                    const delKey = `${c.customer_id}|${dateStr}|${s.prodStrId}`;
                    const del = delMap[delKey];

                    // 2. Check Overrides
                    const ovKey = `${c.customer_id}|${dateStr}|${s.sub_id}`;
                    const ov = ovMap[ovKey];

                    if (del) {
                        dailyQty = Number(del.qty || 0);
                        stat = del.status || (dailyQty > 0 ? 'DONE' : 'PENDING');
                        isOv = !!ov;
                    } else if (ov) {
                        action = String(ov.action || '').toUpperCase();
                        reason = ov.reason || null;
                        dailyQty = (action === 'SKIP' || action === 'PAUSE')
                            ? 0
                            : (ov.new_qty !== null ? Number(ov.new_qty || 0) : expectedQty);
                        stat = (action === 'SKIP' || action === 'PAUSE') ? 'SKIPPED' : 'OVERRIDE';
                        isOv = true;
                    } else {
                        if (isFuture && expectedQty > 0) {
                            dailyQty = expectedQty;
                            stat = 'AUTO';
                        } else if (!isFuture && expectedQty > 0) {
                            dailyQty = 0;
                            stat = 'MISSED';
                        }
                    }
                    rowTotalQty += Number(dailyQty || 0);
                    days.push({ qty: dailyQty, status: stat, ov: isOv, action, reason, expectedQty });
                }

                const price = Number(s.price || s.prodPrice || 0) || 0;
                const bill = billMap[c.id] || {};
                const prevBalance = Number(c.prev_balance || 0);
                const monthPaid = Number(bill.paid_amount || 0);
                const monthBalance = Number(bill.balance || 0);

                gridRows.push({
                    customerId: c.customer_id,
                    name: c.name,
                    mobile: c.mobile,
                    areaId: c.area_id || c.areaName,
                    subscriptionId: s.sub_id,
                    productId: s.prodStrId,
                    productName: s.productName,
                    defaultQty: s.default_qty,
                    status: s.status,
                    days,
                    totalQty: rowTotalQty,
                    totalAmount: Math.round(rowTotalQty * price * 100) / 100,
                    prevBalance,
                    monthPaid,
                    balance: monthBalance
                });
            });
        });

        return { month, daysInMonth, customers: gridRows, totalCustomers: total, page };
    }
    /**
     * addSubscription: Atomic subscription creation
     */
    addSubscription(data) {
        const { customerId, productId, defaultQty, shift, startDate, scheduleType, price } = data;

        const subId = idGenerator.nextSubscriptionId();

        // Find internal IDs with scope checks
        const cust = this.getScopedCustomerByCustomerId(customerId);
        const prod = db.prepare('SELECT id FROM products WHERE product_id = ?').get(productId);

        if (!cust) throw new Error('Customer not found or access denied');
        if (!prod) throw new Error('Product not found');

        const stmt = db.prepare(`
            INSERT INTO subscriptions (sub_id, customer_id, product_id, default_qty, shift, start_date, schedule_type, price, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')
        `);

        const result = stmt.run(subId, cust.id, prod.id, defaultQty || 1, shift || 'MORNING', startDate || null, scheduleType || 'DAILY', price || null);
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
            : new Date().toISOString().slice(0, 7);
        const [year, mon] = monthStr.split('-').map(Number);
        const daysInMonth = new Date(year, mon, 0).getDate();
        const todayStr = new Date().toISOString().slice(0, 10);
        const dayKeys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

        const subs = db.prepare(`
            SELECT
                s.*,
                p.product_id as product_code,
                p.name as product_name,
                p.unit as unit,
                p.price as default_price
            FROM subscriptions s
            JOIN products p ON s.product_id = p.id
            WHERE s.customer_id = ? AND s.status IN ('ACTIVE', 'PAUSED')
        `).all(cust.id);

        const deliveries = db.prepare(`
            SELECT d.*
            FROM deliveries d
            JOIN subscriptions s ON d.sub_id = s.id
            WHERE s.customer_id = ? AND d.date LIKE ?
        `).all(cust.id, `${monthStr}%`);

        const overrides = db.prepare(`
            SELECT o.*
            FROM calendar_overrides o
            JOIN subscriptions s ON o.sub_id = s.id
            WHERE s.customer_id = ? AND o.date LIKE ?
        `).all(cust.id, `${monthStr}%`);

        const deliveryMap = {};
        deliveries.forEach(d => {
            deliveryMap[`${d.sub_id}|${d.date}`] = d;
        });

        const overrideMap = {};
        overrides.forEach(o => {
            overrideMap[`${o.sub_id}|${o.date}`] = o;
        });

        const parseSchedule = raw => {
            if (!raw) return {};
            if (typeof raw === 'object') return raw;
            try {
                return JSON.parse(raw);
            } catch (_e) {
                return {};
            }
        };

        const getExpectedQty = (sub, dateStr, dayKey) => {
            const subStatus = String(sub.status || '').toUpperCase();
            if (subStatus === 'PAUSED') return 0;

            const scheduleType = String(sub.schedule_type || 'DAILY').toUpperCase();
            const schedule = parseSchedule(sub.schedule_json);
            const defaultQty = Number(sub.default_qty) || 0;

            if (scheduleType === 'DAILY') return defaultQty;

            if (scheduleType === 'WEEKDAYS') {
                const val = Number(schedule[dayKey]);
                return Number.isFinite(val) ? val : 0;
            }

            if (scheduleType === 'CUSTOM' || scheduleType === 'DAY_BY_DAY') {
                if (Array.isArray(schedule.dates)) {
                    return schedule.dates.includes(dateStr) ? (defaultQty || 1) : 0;
                }
                const byDate = Number(schedule[dateStr]);
                if (Number.isFinite(byDate)) return byDate;
                const byDay = Number(schedule[dayKey]);
                if (Number.isFinite(byDay)) return byDay;
                return 0;
            }

            return defaultQty;
        };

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
                isPaused: false
            };

            subs.forEach(sub => {
                let expectedQty = getExpectedQty(sub, dateStr, dayKey);
                let hasOverride = false;
                let overrideType = '';
                let overrideReason = '';

                const override = overrideMap[`${sub.id}|${dateStr}`];
                if (override) {
                    hasOverride = true;
                    overrideType = String(override.action || '').toUpperCase();
                    overrideReason = override.reason || '';
                    if (overrideType === 'SKIP' || overrideType === 'PAUSE') {
                        expectedQty = 0;
                        dayData.isSkipped = true;
                    } else if (override.new_qty !== null && override.new_qty !== undefined) {
                        expectedQty = Number(override.new_qty) || 0;
                    }
                }

                if (String(sub.status || '').toUpperCase() === 'PAUSED') {
                    dayData.isPaused = true;
                }

                const actual = deliveryMap[`${sub.id}|${dateStr}`];
                const actualQty = actual ? Number(actual.qty || 0) : null;

                let status;
                if (actual) {
                    status = actual.status || 'DONE';
                } else if (expectedQty <= 0) {
                    status = String(sub.status || '').toUpperCase() === 'PAUSED' ? 'PAUSED' : 'NO_DELIVERY';
                } else {
                    status = dateStr < todayStr ? 'MISSED' : 'UPCOMING';
                }

                const unitPrice = Number(sub.price || sub.default_price || 0) || 0;
                const cost = expectedQty * unitPrice;
                dayData.dayCost += cost;

                if (expectedQty > 0) {
                    dayData.hasDelivery = true;
                    monthDeliveries++;
                }
                if (hasOverride && expectedQty === 0) {
                    monthSkipped++;
                }

                dayData.products.push({
                    subId: sub.sub_id,
                    productId: sub.product_code || sub.product_id,
                    productName: sub.product_name || sub.product_code || '',
                    unit: sub.unit || '',
                    shift: sub.shift || 'MORNING',
                    expectedQty,
                    actualQty,
                    status,
                    price: unitPrice,
                    cost,
                    hasOverride,
                    overrideType,
                    overrideReason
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
                    if (p.subId === sub.sub_id && p.expectedQty > 0) {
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
    getOverdueCustomers() {
        const assignedAreas = this.getAssignedAreaIds();
        let query = `
            SELECT c.*, SUM(b.amount - b.paid_amount) as totalDue, COUNT(b.id) as overdueMonths
            FROM customers c
            JOIN bills b ON c.id = b.customer_id
            WHERE b.status != 'PAID'
        `;
        let values = [];

        const areaClause = this.buildAreaScopeClause('c.area_id', assignedAreas);
        if (areaClause) {
            query += ` AND ${areaClause}`;
        }

        query += ' GROUP BY c.id HAVING totalDue > 0 ORDER BY totalDue DESC';

        return db.prepare(query).all(...values);
    }

    // getGridSummary: Calculate scoped KPIs for the mastersheet
    getGridSummary(month) {
        const areaIds = this.getAssignedAreaIds();
        let scopeCondition = '';
        if (Array.isArray(areaIds)) {
            scopeCondition = areaIds.length > 0
                ? `WHERE area_id IN (${areaIds.join(',')})`
                : 'WHERE 1=0';
        }

        const totalCustomers = db.prepare(`SELECT COUNT(*) as count FROM customers ${scopeCondition}`).get().count;

        const activeCustomers = db.prepare(`
            SELECT COUNT(DISTINCT customer_id) as count 
            FROM subscriptions 
            WHERE status = 'ACTIVE' AND customer_id IN (SELECT id FROM customers ${scopeCondition})
        `).get().count;

        const billStats = db.prepare(`
            SELECT
                SUM(amount) as monthBill,
                SUM(paid_amount) as monthPaid,
                SUM(balance) as outstanding
            FROM bills 
            WHERE month = ? AND customer_id IN (SELECT id FROM customers ${scopeCondition})
        `).get(month);

        const totalOutstanding = db.prepare(`
            SELECT SUM(balance) as outstanding 
            FROM bills 
            WHERE customer_id IN (SELECT id FROM customers ${scopeCondition})
        `).get().outstanding || 0;

        const today = new Date().toISOString().slice(0, 10);
        const deliveryStats = db.prepare(`
            SELECT COUNT(*) as total, SUM(CASE WHEN status = 'DONE' THEN 1 ELSE 0 END) as done
            FROM deliveries
            WHERE date = ? AND sub_id IN (
                SELECT id FROM subscriptions WHERE customer_id IN (SELECT id FROM customers ${scopeCondition})
            )
        `).get(today);

        const overdueCount = db.prepare(`
            SELECT COUNT(DISTINCT customer_id) as count
            FROM bills
            WHERE balance > 0
              AND customer_id IN (SELECT id FROM customers ${scopeCondition})
        `).get().count;

        return {
            totalCustomers,
            activeCustomers,
            monthBill: billStats ? billStats.monthBill || 0 : 0,
            monthPaid: billStats ? billStats.monthPaid || 0 : 0,
            outstanding: totalOutstanding,
            overdueCount: overdueCount || 0,
            todayDeliveries: deliveryStats ? deliveryStats.total || 0 : 0,
            todayDone: deliveryStats ? deliveryStats.done || 0 : 0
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

        db.prepare(`
            UPDATE subscriptions
            SET status = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(nextStatus, sub.id);

        return { success: true, subId: sub.sub_id, status: nextStatus, reason: String(reason || '') };
    }
}

module.exports = ScopedDb;
