'use strict';
const { isDeliveryRole } = require('../services/auth-runtime-utils');

function registerTrackingDeliveryRoutes({
    app,
    db,
    requireAdmin,
    requireRoles,
    appendScopedAreaCondition,
    resolveScopedCustomer,
    resolveScopedDelivery,
    getScopedAreaIds
}) {
    if (!app) {
        throw new Error('registerTrackingDeliveryRoutes requires app');
    }

    app.post('/api/tracking', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY']), (req, res) => {
        try {
            const { driverId, lat, lng, timestamp } = req.body;
            const eventId = `TRK${Date.now()}`;
            const role = String(req.user?.role || '').toUpperCase();
            const userEmail = String(req.user?.email || '').toLowerCase();
            const requestedDriver = driverId ? String(driverId) : '';
            let driver = requestedDriver || req.user?.email || 'default_driver';
            if (isDeliveryRole(role)) {
                if (!req.user?.email) {
                    return res.status(403).json({ error: 'Unauthorized: tracking write denied' });
                }
                if (requestedDriver && requestedDriver.toLowerCase() !== userEmail) {
                    return res.status(403).json({ error: 'Unauthorized: cannot write other driver tracking' });
                }
                driver = req.user.email;
            }
            const latNum = Number(lat);
            const lngNum = Number(lng);
            if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
                return res.status(400).json({ error: 'Invalid lat/lng' });
            }
            db.prepare(`
                INSERT INTO tracking_logs (track_id, driver_id, lat, lng, timestamp)
                VALUES (?, ?, ?, ?, ?)
            `).run(eventId, driver, latNum, lngNum, timestamp || new Date().toISOString());

            // Keep recent window bounded for performance.
            db.prepare(`
                DELETE FROM tracking_logs
                WHERE id NOT IN (
                    SELECT id FROM tracking_logs ORDER BY datetime(timestamp) DESC LIMIT 50000
                )
            `).run();

            res.json({ success: true, logId: eventId });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/tracking', requireAdmin, (req, res) => {
        try {
            const driverId = req.query.driverId || req.query.userId;
            const date = req.query.date;
            const conditions = [];
            const values = [];
            if (driverId) {
                conditions.push('driver_id = ?');
                values.push(String(driverId));
            }
            if (date) {
                conditions.push('substr(timestamp, 1, 10) = ?');
                values.push(String(date));
            }
            const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
            const rows = db.prepare(`
                SELECT
                    track_id as id,
                    driver_id as driverId,
                    lat,
                    lng,
                    timestamp
                FROM tracking_logs
                ${where}
                ORDER BY datetime(timestamp) DESC, id DESC
                LIMIT 2000
            `).all(...values);
            res.json(rows.map(r => ({
                id: r.id,
                driverId: r.driverId,
                lat: Number(r.lat || 0),
                lng: Number(r.lng || 0),
                timestamp: r.timestamp
            })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/routes/save', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY']), (req, res) => {
        try {
            const routeId = req.body?.routeId || `RT${Date.now()}`;
            const date = req.body?.date || null;
            const shift = req.body?.shift || null;
            const areaId = req.body?.areaId || req.body?.area || null;
            let areaPk = areaId
                ? (db.prepare('SELECT id FROM areas WHERE area_id = ?').get(areaId)?.id || null)
                : null;
            const scopedAreaIds = getScopedAreaIds(req);
            if (Array.isArray(scopedAreaIds)) {
                if (areaPk && !scopedAreaIds.includes(areaPk)) {
                    return res.status(403).json({ error: 'Area access denied' });
                }
                if (!areaPk) {
                    if (scopedAreaIds.length !== 1) {
                        return res.status(400).json({ error: 'areaId is required' });
                    }
                    areaPk = scopedAreaIds[0];
                }
            }
            const resolvedAreaId = areaPk
                ? (db.prepare('SELECT area_id FROM areas WHERE id = ?').get(areaPk)?.area_id || null)
                : null;
            const routeJson = JSON.stringify(req.body?.route || req.body?.customers || req.body || {});
            const savedBy = req.user?.email || null;

            db.prepare(`
                INSERT INTO saved_routes (route_id, date, shift, area_id, route_json, saved_by, saved_at)
                VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            `).run(routeId, date, shift, areaPk, routeJson, savedBy);

            res.json({
                routeId,
                date,
                shift,
                areaId: resolvedAreaId,
                route: req.body?.route || req.body?.customers || req.body || {},
                savedBy,
                savedAt: new Date().toISOString()
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/routes', (req, res) => {
        try {
            const conditions = [];
            appendScopedAreaCondition(req, conditions, 'sr.area_id');
            const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
            const rows = db.prepare(`
                SELECT
                    sr.route_id as routeId,
                    sr.date,
                    sr.shift,
                    a.area_id as areaId,
                    sr.route_json as routeJson,
                    sr.saved_by as savedBy,
                    sr.saved_at as savedAt
                FROM saved_routes sr
                LEFT JOIN areas a ON sr.area_id = a.id
                ${whereClause}
                ORDER BY datetime(sr.saved_at) DESC
            `).all();

            res.json(rows.map(r => {
                let parsed = {};
                try { parsed = r.routeJson ? JSON.parse(r.routeJson) : {}; } catch (_e) { parsed = {}; }
                return {
                    routeId: r.routeId,
                    date: r.date,
                    shift: r.shift,
                    areaId: r.areaId || null,
                    route: parsed,
                    savedBy: r.savedBy || null,
                    savedAt: r.savedAt
                };
            }));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/tracking/heatmap', requireAdmin, (req, res) => {
        try {
            const { date } = req.query;
            const rows = date
                ? db.prepare(`
                    SELECT lat, lng
                    FROM tracking_logs
                    WHERE substr(timestamp, 1, 10) = ?
                    ORDER BY datetime(timestamp) DESC
                `).all(String(date))
                : db.prepare(`
                    SELECT lat, lng
                    FROM tracking_logs
                    ORDER BY datetime(timestamp) DESC
                `).all();
            const points = rows.map(l => ({ lat: Number(l.lat || 0), lng: Number(l.lng || 0), weight: 1 }));
            res.json({ points, total: points.length });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/delivery/my-route', (req, res) => {
        try {
            const { shift } = req.query;
            const dateStr = req.query.date || new Date().toISOString().slice(0, 10);
            const role = String(req.user?.role || '').toUpperCase();
            const userEmail = String(req.user?.email || '').toLowerCase();
            const conditions = ['d.date = ?', "d.status = 'PENDING'"];
            const values = [dateStr];

            if (shift) {
                conditions.push("COALESCE(d.shift, s.shift, 'MORNING') = ?");
                values.push(shift);
            }
            if (isDeliveryRole(role) && userEmail) {
                conditions.push('lower(du.email) = ?');
                values.push(userEmail);
            }
            if (role === 'MARKETING' && userEmail) {
                conditions.push('lower(c.marketing_by) = ?');
                values.push(userEmail);
            }

            const rows = db.prepare(`
                SELECT
                    d.id,
                    d.date,
                    d.qty,
                    d.status,
                    d.notes,
                    COALESCE(d.shift, s.shift, 'MORNING') as shift,
                    c.customer_id as customerId,
                    c.name as customerName,
                    c.address as address,
                    c.sub_area as subAreaId,
                    c.mobile as mobile,
                    p.product_id as productId,
                    p.name as productName
                FROM deliveries d
                JOIN subscriptions s ON d.sub_id = s.id
                JOIN customers c ON s.customer_id = c.id
                LEFT JOIN products p ON s.product_id = p.id
                LEFT JOIN users du ON c.delivery_user_id = du.id
                WHERE ${conditions.join(' AND ')}
                ORDER BY c.sub_area ASC, c.name ASC, d.id ASC
            `).all(...values);

            const route = rows.map((r, i) => ({
                id: String(r.id),
                deliveryId: String(r.id),
                date: r.date,
                qty: Number(r.qty || 0),
                status: r.status,
                notes: r.notes || '',
                shift: r.shift || 'MORNING',
                customerId: r.customerId,
                customerName: r.customerName,
                address: r.address || '',
                subAreaId: r.subAreaId || '',
                mobile: r.mobile || '',
                productId: r.productId || null,
                productName: r.productName || '',
                sequence: i + 1
            }));

            res.json({
                date: dateStr,
                shift: shift || null,
                customers: route,
                totalCustomers: route.length,
                estTimeMin: route.length * 2,
                estDistanceKm: Math.round(route.length * 0.1 * 10) / 10
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/deliveries/mark-all-done', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY']), (req, res) => {
        try {
            const date = String(req.body?.date || '').trim();
            const shift = String(req.body?.shift || '').trim();
            const areaId = String(req.body?.areaId || '').trim();
            const productId = String(req.body?.productId || '').trim();
            const marketingBy = String(req.body?.marketingBy || '').trim();
            const customerId = String(req.body?.customerId || '').trim();
            const deliveryUserId = String(req.body?.deliveryUserId || '').trim();
            const search = String(req.body?.search || '').trim();

            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
                return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
            }

            const areaIds = getScopedAreaIds(req);
            if (Array.isArray(areaIds) && areaIds.length === 0) {
                return res.json({ success: true, markedDone: 0 });
            }

            const conditions = ['d.status = \'PENDING\'', 'd.date = ?'];
            const values = [date];

            if (shift) {
                conditions.push("COALESCE(d.shift, 'MORNING') = ?");
                values.push(shift);
            }
            if (areaId) {
                conditions.push('a.area_id = ?');
                values.push(areaId);
            }
            if (productId) {
                conditions.push('p.product_id = ?');
                values.push(productId);
            }
            if (marketingBy) {
                conditions.push("lower(COALESCE(c.marketing_by, '')) = ?");
                values.push(marketingBy.toLowerCase());
            }
            if (customerId) {
                conditions.push('c.customer_id = ?');
                values.push(customerId);
            }
            if (deliveryUserId) {
                conditions.push("lower(COALESCE(du.email, '')) = ?");
                values.push(deliveryUserId.toLowerCase());
            }
            if (search) {
                const like = `%${search}%`;
                conditions.push('(c.name LIKE ? OR c.address LIKE ? OR c.mobile LIKE ? OR c.customer_id LIKE ? OR p.name LIKE ? OR p.product_id LIKE ?)');
                values.push(like, like, like, like, like, like);
            }

            if (Array.isArray(areaIds) && areaIds.length) {
                const scopedAreaPlaceholders = areaIds.map(() => '?').join(',');
                conditions.push(`c.area_id IN (${scopedAreaPlaceholders})`);
                values.push(...areaIds);
            }

            const whereClause = `WHERE ${conditions.join(' AND ')}`;
            const matchingIdsSql = `
                SELECT d.id
                FROM deliveries d
                JOIN subscriptions s ON d.sub_id = s.id
                JOIN customers c ON s.customer_id = c.id
                LEFT JOIN products p ON s.product_id = p.id
                LEFT JOIN users du ON c.delivery_user_id = du.id
                LEFT JOIN areas a ON c.area_id = a.id
                ${whereClause}
            `;
            const info = db.prepare(`
                UPDATE deliveries
                SET status = 'DONE', done_at = CURRENT_TIMESTAMP
                WHERE id IN (${matchingIdsSql})
            `).run(...values);

            res.json({ success: true, markedDone: Number(info.changes || 0) });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/deliveries/:id/qty', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY']), (req, res) => {
        try {
            const id = Number(req.params.id);
            const qty = Number(req.body?.qty);
            if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Invalid delivery id' });
            if (!Number.isFinite(qty)) return res.status(400).json({ error: 'Invalid qty' });
            const delivery = resolveScopedDelivery(req, id);
            if (!delivery) return res.status(404).json({ error: 'Not found' });

            const info = db.prepare(`
                UPDATE deliveries
                SET qty = ?, notes = COALESCE(?, notes)
                WHERE id = ?
            `).run(qty, req.body?.notes || null, delivery.id);
            if (!info.changes) return res.status(404).json({ error: 'Not found' });

            const row = db.prepare(`
                SELECT
                    d.id,
                    d.date,
                    d.qty,
                    d.status,
                    d.notes,
                    COALESCE(d.shift, s.shift, 'MORNING') as shift,
                    c.customer_id as customerId,
                    p.product_id as productId
                FROM deliveries d
                JOIN subscriptions s ON d.sub_id = s.id
                JOIN customers c ON s.customer_id = c.id
                LEFT JOIN products p ON s.product_id = p.id
                WHERE d.id = ?
            `).get(delivery.id);

            res.json({
                success: true,
                delivery: {
                    id: String(row.id),
                    deliveryId: String(row.id),
                    date: row.date,
                    qty: Number(row.qty || 0),
                    status: row.status,
                    notes: row.notes || '',
                    shift: row.shift || 'MORNING',
                    customerId: row.customerId,
                    productId: row.productId || null
                }
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/delivery/dashboard', (req, res) => {
        try {
            const date = req.query.date || new Date().toISOString().slice(0, 10);
            const shift = req.query.shift ? String(req.query.shift) : '';
            const conditions = ['d.date = ?'];
            const values = [date];
            if (shift) {
                conditions.push("COALESCE(d.shift, 'MORNING') = ?");
                values.push(shift);
            }
            appendScopedAreaCondition(req, conditions, 'c.area_id');
            const whereClause = `WHERE ${conditions.join(' AND ')}`;

            const row = db.prepare(`
                SELECT
                    COUNT(*) as total,
                    SUM(CASE WHEN d.status = 'DONE' THEN 1 ELSE 0 END) as done,
                    SUM(CASE WHEN d.status = 'PENDING' THEN 1 ELSE 0 END) as pending,
                    SUM(CASE WHEN d.status = 'DONE' THEN d.qty ELSE 0 END) as totalQty
                FROM deliveries d
                JOIN subscriptions s ON d.sub_id = s.id
                JOIN customers c ON s.customer_id = c.id
                ${whereClause}
            `).get(...values);

            const total = Number(row.total || 0);
            const done = Number(row.done || 0);
            const pending = Number(row.pending || 0);
            const totalQty = Number(row.totalQty || 0);

            res.json({
                date,
                total,
                done,
                pending,
                totalQty,
                completionRate: total > 0 ? Math.round((done / total) * 100) : 0
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/delivery/duty-status', requireRoles(['DELIVERY', 'DELIVERY_BOY']), (req, res) => {
        try {
            const today = new Date().toISOString().slice(0, 10);
            const email = String(req.user?.email || '').toLowerCase();
            const logs = db.prepare(`
                SELECT type
                FROM duty_logs
                WHERE date = ?
                  AND lower(user_email) = ?
            `).all(today, email);
            const started = logs.some(l => l.type === 'START');
            const ended = logs.some(l => l.type === 'END');
            res.json({ date: today, started, ended, status: ended ? 'OFF_DUTY' : started ? 'ON_DUTY' : 'NOT_STARTED' });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/delivery/pending-bills', (req, res) => {
        try {
            const role = String(req.user?.role || '').toUpperCase();
            if (!['ADMIN', 'DELIVERY', 'MARKETING'].includes(role)) {
                return res.status(403).json({ error: 'Unauthorized: pending bills access denied' });
            }

            const userEmail = String(req.user?.email || '').toLowerCase();
            const conditions = ['b.balance > 0'];
            const values = [];

            if (isDeliveryRole(role)) {
                conditions.push('lower(du.email) = ?');
                values.push(userEmail);
            } else if (role === 'MARKETING') {
                conditions.push('lower(c.marketing_by) = ?');
                values.push(userEmail);
            }
            appendScopedAreaCondition(req, conditions, 'c.area_id');

            const rows = db.prepare(`
                SELECT
                    c.customer_id as customerId,
                    c.name as customerName,
                    c.mobile as mobile,
                    b.month as month,
                    b.balance as amount,
                    b.status as status
                FROM bills b
                JOIN customers c ON b.customer_id = c.id
                LEFT JOIN users du ON c.delivery_user_id = du.id
                WHERE ${conditions.join(' AND ')}
                ORDER BY b.month DESC, b.balance DESC, c.name ASC
            `).all(...values);

            res.json(rows.map(r => ({
                customerId: r.customerId,
                customerName: r.customerName || r.customerId,
                mobile: r.mobile || '',
                month: r.month || '',
                amount: Number(r.amount || 0),
                status: Number(r.amount || 0) <= 0 ? 'PAID' : (r.status || 'UNPAID')
            })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/delivery/notifications', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY', 'MARKETING']), (req, res) => {
        try {
            const role = String(req.user?.role || '').toUpperCase();
            const conditions = [];
            appendScopedAreaCondition(req, conditions, 'c.area_id');
            const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
            const rows = db.prepare(`
                SELECT
                    a.alert_id as alertId,
                    a.type,
                    a.category,
                    a.data_json as data,
                    a.status,
                    a.created_at as createdAt
                FROM alerts a
                LEFT JOIN customers c ON a.customer_id = c.id
                ${whereClause}
                ORDER BY datetime(a.created_at) DESC, a.id DESC
                LIMIT 50
            `).all();
            const notifications = rows.map(r => {
                let data = {};
                try { data = JSON.parse(r.data || '{}'); } catch (_e) { data = {}; }
                return {
                    id: r.alertId,
                    type: r.type,
                    category: r.category,
                    message: data.message || data.note || r.type,
                    status: r.status || 'UNREAD',
                    timestamp: r.createdAt
                };
            });
            res.json(isDeliveryRole(role) ? notifications.filter(n => n.category !== 'SYSTEM') : notifications);
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/delivery/activity-log', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY', 'MARKETING']), (req, res) => {
        try {
            const role = String(req.user?.role || '').toUpperCase();
            const email = String(req.user?.email || '').toLowerCase();
            const rows = role === 'ADMIN'
                ? db.prepare(`
                    SELECT
                        audit_id as auditId,
                        user_email as userEmail,
                        user_role as userRole,
                        method,
                        path,
                        entity,
                        entity_id as entityId,
                        payload_json as payload,
                        created_at as timestamp
                    FROM audit_log
                    ORDER BY datetime(created_at) DESC, id DESC
                    LIMIT 100
                `).all()
                : db.prepare(`
                    SELECT
                        audit_id as auditId,
                        user_email as userEmail,
                        user_role as userRole,
                        method,
                        path,
                        entity,
                        entity_id as entityId,
                        payload_json as payload,
                        created_at as timestamp
                    FROM audit_log
                    WHERE lower(user_email) = ?
                    ORDER BY datetime(created_at) DESC, id DESC
                    LIMIT 100
                `).all(email);
            res.json(rows.map(r => {
                let payload = {};
                try { payload = JSON.parse(r.payload || '{}'); } catch (_e) { payload = {}; }
                return { ...r, payload };
            }));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.delete('/api/deliveries/cleanup', requireAdmin, (req, res) => {
        try {
            const { customerId, fromDate } = req.body;
            if (!customerId || !fromDate) {
                return res.status(400).json({ error: 'customerId and fromDate are required' });
            }
            const info = db.prepare(`
                DELETE FROM deliveries
                WHERE status = 'PENDING'
                  AND date >= ?
                  AND customer_id = (
                      SELECT id FROM customers WHERE customer_id = ?
                  )
            `).run(String(fromDate), String(customerId));
            res.json({ success: true, removed: Number(info.changes || 0) });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/routes/analytics', (req, res) => {
        try {
            const month = req.query.month || new Date().toISOString().slice(0, 7);
            const conditions = ['substr(saved_at, 1, 7) = ?'];
            const values = [month];
            appendScopedAreaCondition(req, conditions, 'area_id');
            const rows = db.prepare(`
                SELECT route_json as routeJson, saved_at as savedAt
                FROM saved_routes
                WHERE ${conditions.join(' AND ')}
                ORDER BY datetime(saved_at) DESC
            `).all(...values);

            const routes = rows.map(r => {
                try {
                    return r.routeJson ? JSON.parse(r.routeJson) : {};
                } catch (_e) {
                    return {};
                }
            });
            const avgStops = routes.length > 0
                ? Math.round(routes.reduce((s, r) => s + Number(r.stops || (Array.isArray(r.customers) ? r.customers.length : 0) || 0), 0) / routes.length)
                : 0;
            res.json({ month, totalRoutes: routes.length, avgStops, routes });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/routes/assign', requireAdmin, (req, res) => {
        try {
            const { deliveryBoyId, areaId } = req.body;
            if (!deliveryBoyId || !areaId) return res.status(400).json({ error: 'deliveryBoyId and areaId are required' });

            const user = db.prepare('SELECT id FROM users WHERE email = ?').get(deliveryBoyId);
            if (!user) return res.status(404).json({ error: 'Delivery user not found' });
            const area = db.prepare('SELECT id FROM areas WHERE area_id = ?').get(areaId);
            if (!area) return res.status(404).json({ error: 'Area not found' });

            db.prepare(`
                INSERT INTO area_assignments (area_id, user_id, assigned_at)
                VALUES (?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(area_id) DO UPDATE SET
                    user_id = excluded.user_id,
                    assigned_at = CURRENT_TIMESTAMP
            `).run(area.id, user.id);

            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/tracking/my-location', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY']), (req, res) => {
        try {
            const role = String(req.user?.role || '').toUpperCase();
            const requestedDriverId = req.query.driverId || req.query.userId || null;
            let driverId = requestedDriverId ? String(requestedDriverId) : null;
            if (isDeliveryRole(role)) {
                const ownDriverId = req.user?.email ? String(req.user.email) : '';
                if (!ownDriverId) {
                    return res.status(403).json({ error: 'Unauthorized: tracking read denied' });
                }
                if (driverId && driverId.toLowerCase() !== ownDriverId.toLowerCase()) {
                    return res.status(403).json({ error: 'Unauthorized: cannot view other driver location' });
                }
                driverId = ownDriverId;
            }
            const latest = driverId
                ? db.prepare(`
                    SELECT track_id as id, driver_id as driverId, lat, lng, timestamp
                    FROM tracking_logs
                    WHERE driver_id = ?
                    ORDER BY datetime(timestamp) DESC, id DESC
                    LIMIT 1
                `).get(String(driverId))
                : db.prepare(`
                    SELECT track_id as id, driver_id as driverId, lat, lng, timestamp
                    FROM tracking_logs
                    ORDER BY datetime(timestamp) DESC, id DESC
                    LIMIT 1
                `).get();

            if (!latest) {
                return res.json({ lat: 17.385, lng: 78.4867, timestamp: new Date().toISOString() });
            }
            res.json({
                id: latest.id,
                driverId: latest.driverId,
                lat: Number(latest.lat || 0),
                lng: Number(latest.lng || 0),
                timestamp: latest.timestamp
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/tracking/history', requireAdmin, (req, res) => {
        try {
            const driverId = req.query.driverId || req.query.userId;
            const date = req.query.date;
            const conditions = [];
            const values = [];
            if (driverId) {
                conditions.push('driver_id = ?');
                values.push(String(driverId));
            }
            if (date) {
                conditions.push('substr(timestamp, 1, 10) = ?');
                values.push(String(date));
            }
            const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
            const rows = db.prepare(`
                SELECT track_id as id, driver_id as driverId, lat, lng, timestamp
                FROM tracking_logs
                ${where}
                ORDER BY datetime(timestamp) DESC, id DESC
                LIMIT 5000
            `).all(...values);
            res.json({
                driverId: driverId || null,
                date: date || null,
                points: rows.map(r => ({
                    id: r.id,
                    driverId: r.driverId,
                    lat: Number(r.lat || 0),
                    lng: Number(r.lng || 0),
                    timestamp: r.timestamp
                })),
                total: rows.length
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/tracking/config', requireAdmin, (req, res) => {
        try {
            const raw = db.prepare('SELECT value FROM config WHERE key = ?').get('tracking');
            let cfg = {};
            if (raw?.value) {
                try { cfg = JSON.parse(raw.value) || {}; } catch (_e) { cfg = {}; }
            }
            res.json({
                enabled: cfg.enabled !== false,
                intervalMs: Number(cfg.intervalMs || 30000),
                accuracyM: Number(cfg.accuracyM || 50)
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/tracking/is-nearby', requireAdmin, (req, res) => {
        try {
            const { driverId, userId, lat, lng, radiusM } = req.body;
            const targetDriverId = driverId || userId;
            if (!targetDriverId) return res.status(400).json({ error: 'driverId or userId is required' });
            const latNum = Number(lat);
            const lngNum = Number(lng);
            const radius = Number(radiusM || 500);
            if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
                return res.status(400).json({ error: 'Invalid lat/lng' });
            }

            const latest = db.prepare(`
                SELECT lat, lng, timestamp
                FROM tracking_logs
                WHERE driver_id = ?
                ORDER BY datetime(timestamp) DESC, id DESC
                LIMIT 1
            `).get(String(targetDriverId));
            if (!latest) return res.json({ nearby: false, reason: 'No location data' });

            const dist = Math.sqrt(
                Math.pow((Number(latest.lat) - latNum) * 111320, 2) +
                Math.pow((Number(latest.lng) - lngNum) * 111320 * Math.cos(latNum * Math.PI / 180), 2)
            );
            res.json({ nearby: dist <= radius, distanceM: Math.round(dist), lastSeen: latest.timestamp });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerTrackingDeliveryRoutes };
