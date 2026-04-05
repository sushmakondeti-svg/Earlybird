'use strict';
const { isDeliveryRole } = require('../services/auth-runtime-utils');

/**
 * Delivery Routes
 * Extracted from serve-local-v7.js to improve maintainability.
 *
 * Covers:
 *   GET  /api/deliveries              â€” list deliveries
 *   GET  /api/deliveries/summary      â€” daily summary
 *   POST /api/deliveries/generate     â€” auto-generate deliveries for a date
 *   POST /api/deliveries              â€” create manual delivery
 *   PUT  /api/deliveries/:id/done     â€” mark delivery done
 *   PUT  /api/deliveries/:id/skip     â€” mark delivery skipped
 *   POST /api/deliveries/optimize     â€” route optimisation (nearest-neighbour)
 */

function registerDeliveryRoutes({
    app,
    db,
    requireRoles,
    deliveryService,
    outboxService,
    getScopedAreaIds,
    appendScopedAreaCondition,
    resolveScopedDelivery,
    sendError,
    defaultTenantId
}) {
    if (!app || !db) {
        throw new Error('registerDeliveryRoutes requires app and db');
    }

    // â”€â”€ LIST DELIVERIES â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

    app.get('/api/deliveries', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY', 'MARKETING']), async (req, res) => {
        try {
            const result = await deliveryService.listDeliveries({
                query: req.query,
                applyScope: (conditions) => appendScopedAreaCondition(req, conditions, 'c.area_id')
            });
            res.json(result.data);
        } catch (e) {
            sendError(res, e);
        }
    });

    // â”€â”€ DAILY SUMMARY â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

    app.get('/api/deliveries/summary', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY', 'MARKETING']), async (req, res) => {
        try {
            const summary = await deliveryService.summarizeDeliveries({
                date: req.query?.date,
                applyScope: (conditions) => appendScopedAreaCondition(req, conditions, 'c.area_id')
            });
            res.json(summary);
        } catch (e) {
            sendError(res, e);
        }
    });

    // â”€â”€ AUTO-GENERATE DELIVERIES FOR DATE â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

    app.post('/api/deliveries/generate', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY', 'MARKETING']), async (req, res) => {
        try {
            const result = await deliveryService.generateDeliveries({
                date: req.body?.date,
                shift: req.body?.shift
            });
            res.json(result);
        } catch (e) {
            sendError(res, e);
        }
    });

    // â”€â”€ CREATE MANUAL DELIVERY â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

    app.post('/api/deliveries', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY', 'MARKETING']), async (req, res) => {
        try {
            const { customerId, productId, date, qty, notes } = req.body;
            if (!customerId || !productId || !date) {
                return res.status(400).json({ error: 'customerId, productId, and date are required' });
            }
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
                return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
            }

            const areaIds = getScopedAreaIds(req);
            if (Array.isArray(areaIds) && areaIds.length === 0) {
                return res.status(404).json({ error: 'No subscription found for this customer/product' });
            }
            const scopedClause = Array.isArray(areaIds) ? ` AND c.area_id IN (${areaIds.join(',')})` : '';

            const sub = await db.getAsync(`
                SELECT
                    s.id as subPk,
                    s.sub_id as subId,
                    s.shift as shift,
                    c.id as customerPk,
                    p.id as productPk
                FROM subscriptions s
                JOIN customers c ON s.customer_id = c.id
                JOIN products p ON s.product_id = p.id
                WHERE c.customer_id = ? AND p.product_id = ?
                  ${scopedClause}
                ORDER BY CASE s.status WHEN 'ACTIVE' THEN 0 WHEN 'PAUSED' THEN 1 ELSE 2 END, s.id DESC
                LIMIT 1
            `, [customerId, productId]);

            if (!sub) {
                return res.status(404).json({ error: 'No subscription found for this customer/product' });
            }

            const parsedQty = Number(qty || 0);
            if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
                return res.status(400).json({ error: 'qty must be a positive number' });
            }
            const insert = await db.runAsync(`
                INSERT INTO deliveries (sub_id, customer_id, product_id, shift, date, qty, status, notes)
                VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?)
            `, [sub.subPk,
            sub.customerPk,
            sub.productPk,
            sub.shift || 'MORNING',
            String(date),
            parsedQty,
            notes || 'Manual Entry']);

            res.json({
                id: String(insert.lastInsertRowid),
                deliveryId: String(insert.lastInsertRowid),
                date: String(date),
                customerId,
                productId,
                qty: parsedQty,
                shift: sub.shift || 'MORNING',
                status: 'PENDING',
                notes: notes || 'Manual Entry',
                subId: sub.subId
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // â”€â”€ MARK DELIVERY DONE â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

    app.put('/api/deliveries/:id/done', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY']), async (req, res) => {
        try {
            const id = Number(req.params.id);
            if (!Number.isInteger(id) || id <= 0) {
                return res.status(400).json({ error: 'Invalid delivery id' });
            }
            const delivery = await resolveScopedDelivery(req, id);
            if (!delivery) return res.status(404).json({ error: 'Delivery not found' });

            const qtyProvided = req.body.qty !== undefined && req.body.qty !== null;
            const qty = qtyProvided ? Number(req.body.qty) : null;
            if (qtyProvided && !Number.isFinite(qty)) {
                return res.status(400).json({ error: 'Invalid qty value' });
            }
            if (qtyProvided && qty <= 0) {
                return res.status(400).json({ error: 'Done delivery qty must be greater than 0' });
            }

            const info = qtyProvided
                ? await db.runAsync(`
                    UPDATE deliveries
                    SET status = 'DONE',
                        qty = ?,
                        notes = COALESCE(?, notes),
                        done_at = CURRENT_TIMESTAMP
                    WHERE id = ?
                `, [qty, req.body.notes || null, delivery.id])
                : await db.runAsync(`
                    UPDATE deliveries
                    SET status = 'DONE',
                        notes = COALESCE(?, notes),
                        done_at = CURRENT_TIMESTAMP
                    WHERE id = ?
                `, [req.body.notes || null, delivery.id]);

            if (!info.changes) return res.status(404).json({ error: 'Delivery not found' });

            const row = await db.getAsync(`
                SELECT
                    d.id as deliveryPk,
                    d.date,
                    d.qty,
                    d.status,
                    d.notes,
                    COALESCE(d.shift, s.shift, 'MORNING') as shift,
                    c.id as customerPk,
                    c.customer_id as customerId,
                    p.product_id as productId
                FROM deliveries d
                JOIN subscriptions s ON d.sub_id = s.id
                JOIN customers c ON s.customer_id = c.id
                LEFT JOIN products p ON s.product_id = p.id
                WHERE d.id = ?
                LIMIT 1
            `, [delivery.id]);

            if (row) {
                Promise.resolve(outboxService.enqueue({
                    tenantId: String(req.tenantId || defaultTenantId),
                    eventType: 'DELIVERY.DONE',
                    aggregateType: 'DELIVERY',
                    aggregateId: String(row.deliveryPk),
                    payload: {
                        deliveryId: String(row.deliveryPk),
                        customerPk: Number(row.customerPk || 0) || null,
                        customerId: row.customerId || null,
                        date: row.date,
                        shift: row.shift || 'MORNING',
                        qty: Number(row.qty || 0),
                        productId: row.productId || null,
                        notes: row.notes || '',
                        actor: req.user?.email || null,
                        correlationId: req.correlationId || null
                    }
                })).catch((enqueueErr) => {
                    console.error('[OUTBOX] Failed to enqueue DELIVERY.DONE:', enqueueErr.message);
                });
            }

            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // â”€â”€ MARK DELIVERY SKIPPED â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

    app.put('/api/deliveries/:id/skip', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY']), async (req, res) => {
        try {
            const id = Number(req.params.id);
            if (!Number.isInteger(id) || id <= 0) {
                return res.status(400).json({ error: 'Invalid delivery id' });
            }
            const delivery = await resolveScopedDelivery(req, id);
            if (!delivery) return res.status(404).json({ error: 'Delivery not found' });

            const info = await db.runAsync(`
                UPDATE deliveries
                SET status = 'SKIPPED',
                    notes = COALESCE(?, notes)
                WHERE id = ?
            `, [req.body.reason || req.body.notes || 'Skipped', delivery.id]);
            if (!info.changes) return res.status(404).json({ error: 'Delivery not found' });

            const row = await db.getAsync(`
                SELECT
                    d.id as deliveryPk,
                    d.date,
                    d.qty,
                    d.status,
                    d.notes,
                    COALESCE(d.shift, s.shift, 'MORNING') as shift,
                    c.id as customerPk,
                    c.customer_id as customerId,
                    p.product_id as productId
                FROM deliveries d
                JOIN subscriptions s ON d.sub_id = s.id
                JOIN customers c ON s.customer_id = c.id
                LEFT JOIN products p ON s.product_id = p.id
                WHERE d.id = ?
                LIMIT 1
            `, [delivery.id]);

            if (row) {
                Promise.resolve(outboxService.enqueue({
                    tenantId: String(req.tenantId || defaultTenantId),
                    eventType: 'DELIVERY.SKIPPED',
                    aggregateType: 'DELIVERY',
                    aggregateId: String(row.deliveryPk),
                    payload: {
                        deliveryId: String(row.deliveryPk),
                        customerPk: Number(row.customerPk || 0) || null,
                        customerId: row.customerId || null,
                        date: row.date,
                        shift: row.shift || 'MORNING',
                        qty: Number(row.qty || 0),
                        productId: row.productId || null,
                        reason: req.body.reason || req.body.notes || 'Skipped',
                        actor: req.user?.email || null,
                        correlationId: req.correlationId || null
                    }
                })).catch((enqueueErr) => {
                    console.error('[OUTBOX] Failed to enqueue DELIVERY.SKIPPED:', enqueueErr.message);
                });
            }

            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // â”€â”€ ROUTE OPTIMISATION (nearest-neighbour + ETA model) â”€â”€â”€â”€â”€â”€â”€â”€

    app.post('/api/deliveries/optimize', requireRoles(['ADMIN', 'DELIVERY', 'DELIVERY_BOY', 'MARKETING']), async (req, res) => {
        try {
            const date = String(req.body?.date || new Date().toISOString().slice(0, 10));
            const shift = req.body?.shift ? String(req.body.shift).toUpperCase() : '';
            const areaId = req.body?.areaId ? String(req.body.areaId) : '';
            const role = String(req.user?.role || '').toUpperCase();
            const userEmail = String(req.user?.email || '').toLowerCase();
            const conditions = [];
            const values = [date];
            let deliveryShiftClause = '';
            if (shift) {
                deliveryShiftClause = ` AND UPPER(COALESCE(d.shift, 'MORNING')) = ?`;
                values.push(shift);
            }

            if (areaId) {
                conditions.push('a.area_id = ?');
                values.push(areaId);
            }
            if (isDeliveryRole(role) && userEmail) {
                conditions.push('lower(du.email) = ?');
                values.push(userEmail);
            } else if (role === 'MARKETING' && userEmail) {
                conditions.push('lower(c.marketing_by) = ?');
                values.push(userEmail);
            }
            appendScopedAreaCondition(req, conditions, 'c.area_id');

            const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
            const rows = await db.allAsync(`
                SELECT
                    c.id as customerPk,
                    c.customer_id as customerId,
                    c.name,
                    c.address,
                    c.sub_area as subAreaId,
                    c.lat as lat,
                    c.lng as lng,
                    MAX(CASE WHEN d.id IS NOT NULL THEN 1 ELSE 0 END) as hasDelivery
                FROM customers c
                LEFT JOIN areas a ON c.area_id = a.id
                LEFT JOIN users du ON c.delivery_user_id = du.id
                LEFT JOIN deliveries d
                    ON d.customer_id = c.id
                   AND d.date = ?
                   AND d.status = 'PENDING'
                   ${deliveryShiftClause}
                ${where}
                GROUP BY c.id, c.customer_id, c.name, c.address, c.sub_area, c.lat, c.lng
                ORDER BY c.sub_area ASC, c.name ASC
            `, [...values]);

            const pendingCustomers = rows
                .filter((r) => Number(r.hasDelivery || 0) > 0)
                .map((r) => ({
                    customerPk: Number(r.customerPk || 0) || null,
                    customerId: r.customerId,
                    name: r.name || '',
                    address: r.address || '',
                    subAreaId: r.subAreaId || '',
                    lat: r.lat === null || r.lat === undefined ? null : Number(r.lat),
                    lng: r.lng === null || r.lng === undefined ? null : Number(r.lng),
                    hasDelivery: true
                }));

            const fallbackCustomers = rows
                .filter((r) => Number(r.hasDelivery || 0) <= 0)
                .map((r) => ({
                    customerPk: Number(r.customerPk || 0) || null,
                    customerId: r.customerId,
                    name: r.name || '',
                    address: r.address || '',
                    subAreaId: r.subAreaId || '',
                    lat: r.lat === null || r.lat === undefined ? null : Number(r.lat),
                    lng: r.lng === null || r.lng === undefined ? null : Number(r.lng),
                    hasDelivery: false
                }));

            const requestedDriverId = String(req.body?.driverId || req.body?.deliveryUser || '').trim().toLowerCase();
            const driverIdForLocation = isDeliveryRole(role)
                ? userEmail
                : (requestedDriverId || userEmail || '');
            let driverLat = Number(req.body?.driverLat);
            let driverLng = Number(req.body?.driverLng);
            if (!Number.isFinite(driverLat) || !Number.isFinite(driverLng)) {
                if (driverIdForLocation) {
                    const lastLocation = await db.getAsync(`
                        SELECT lat, lng
                        FROM tracking_logs
                        WHERE lower(driver_id) = ?
                        ORDER BY datetime(timestamp) DESC, id DESC
                        LIMIT 1
                    `, [driverIdForLocation]);
                    if (lastLocation) {
                        driverLat = Number(lastLocation.lat);
                        driverLng = Number(lastLocation.lng);
                    }
                }
            }

            const hasDriverLocation = Number.isFinite(driverLat) && Number.isFinite(driverLng);

            const doneRows = driverIdForLocation
                ? await db.allAsync(`
                    SELECT d.done_at as doneAt
                    FROM deliveries d
                    JOIN customers c ON d.customer_id = c.id
                    LEFT JOIN users du ON c.delivery_user_id = du.id
                    WHERE d.status = 'DONE'
                      AND d.done_at IS NOT NULL
                      AND d.done_at >= datetime('now', '-30 day')
                      AND lower(COALESCE(du.email, '')) = ?
                    ORDER BY datetime(d.done_at) ASC, d.id ASC
                `, [driverIdForLocation])
                : [];

            let totalGapMinutes = 0;
            let gapCount = 0;
            for (let i = 1; i < doneRows.length; i += 1) {
                const prev = new Date(doneRows[i - 1].doneAt).getTime();
                const curr = new Date(doneRows[i].doneAt).getTime();
                if (!Number.isFinite(prev) || !Number.isFinite(curr) || curr <= prev) continue;
                const minutes = (curr - prev) / 60000;
                if (minutes > 0 && minutes <= 120) {
                    totalGapMinutes += minutes;
                    gapCount += 1;
                }
            }
            const historicalAvgStopMinutes = gapCount > 0
                ? Number((totalGapMinutes / gapCount).toFixed(2))
                : 3;

            const customerStopHistory = await db.allAsync(`
                SELECT
                    c.customer_id as customerId,
                    AVG(CASE
                        WHEN d.qty >= 5 THEN 4.5
                        WHEN d.qty >= 3 THEN 3.5
                        WHEN d.qty >= 1 THEN 2.5
                        ELSE 2
                    END) as avgStopMinutes
                FROM deliveries d
                JOIN customers c ON d.customer_id = c.id
                WHERE d.status = 'DONE'
                  AND d.done_at IS NOT NULL
                  AND d.done_at >= datetime('now', '-45 day')
                GROUP BY c.customer_id
            `);
            const stopMinutesByCustomerId = new Map(
                customerStopHistory.map((row) => [
                    String(row.customerId || ''),
                    Number(row.avgStopMinutes || historicalAvgStopMinutes)
                ])
            );

            function haversineKm(aLat, aLng, bLat, bLng) {
                const toRad = (v) => (v * Math.PI) / 180;
                const R = 6371;
                const dLat = toRad(bLat - aLat);
                const dLng = toRad(bLng - aLng);
                const aa =
                    Math.sin(dLat / 2) * Math.sin(dLat / 2)
                    + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat))
                    * Math.sin(dLng / 2) * Math.sin(dLng / 2);
                const c = 2 * Math.atan2(Math.sqrt(aa), Math.sqrt(1 - aa));
                return R * c;
            }

            function nearestNeighborSequence(candidates, startLat, startLng) {
                if (!candidates.length) return [];
                if (!Number.isFinite(startLat) || !Number.isFinite(startLng)) {
                    return candidates
                        .slice()
                        .sort((a, b) =>
                            String(a.subAreaId || '').localeCompare(String(b.subAreaId || ''))
                            || String(a.name || '').localeCompare(String(b.name || ''))
                        );
                }

                const remaining = candidates.slice();
                const ordered = [];
                let curLat = startLat;
                let curLng = startLng;

                while (remaining.length) {
                    let bestIndex = 0;
                    let bestDistance = Number.POSITIVE_INFINITY;
                    for (let i = 0; i < remaining.length; i += 1) {
                        const item = remaining[i];
                        if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) continue;
                        const dist = haversineKm(curLat, curLng, item.lat, item.lng);
                        if (dist < bestDistance) {
                            bestDistance = dist;
                            bestIndex = i;
                        }
                    }
                    const [next] = remaining.splice(bestIndex, 1);
                    ordered.push(next);
                    if (Number.isFinite(next.lat) && Number.isFinite(next.lng)) {
                        curLat = next.lat;
                        curLng = next.lng;
                    }
                }
                return ordered;
            }

            const orderedPending = nearestNeighborSequence(pendingCustomers, driverLat, driverLng);
            const orderedFallback = nearestNeighborSequence(fallbackCustomers, driverLat, driverLng);
            const ordered = [...orderedPending, ...orderedFallback];

            let runningEta = 0;
            let prevLat = hasDriverLocation ? driverLat : null;
            let prevLng = hasDriverLocation ? driverLng : null;
            const travelMinPerKm = 4.0;
            const route = ordered.map((item, idx) => {
                let distanceFromPrevKm = 0;
                if (
                    Number.isFinite(prevLat) && Number.isFinite(prevLng)
                    && Number.isFinite(item.lat) && Number.isFinite(item.lng)
                ) {
                    distanceFromPrevKm = haversineKm(prevLat, prevLng, item.lat, item.lng);
                }
                const travelMinutes = Number((distanceFromPrevKm * travelMinPerKm).toFixed(1));
                const stopMinutes = Number(
                    (stopMinutesByCustomerId.get(String(item.customerId || '')) || historicalAvgStopMinutes).toFixed(1)
                );
                runningEta += Math.max(1, Math.round(travelMinutes + stopMinutes));
                if (Number.isFinite(item.lat) && Number.isFinite(item.lng)) {
                    prevLat = item.lat;
                    prevLng = item.lng;
                }
                return {
                    customerId: item.customerId,
                    customerPk: item.customerPk,
                    name: item.name,
                    address: item.address,
                    subAreaId: item.subAreaId,
                    lat: item.lat,
                    lng: item.lng,
                    hasDelivery: item.hasDelivery,
                    sequence: idx + 1,
                    distanceFromPrevKm: Number(distanceFromPrevKm.toFixed(2)),
                    travelMinutes,
                    historicalStopMinutes: stopMinutes,
                    predictedEtaMinutes: runningEta
                };
            });

            res.json({
                date,
                shift: shift || null,
                areaId: areaId || null,
                count: route.length,
                total: route.length,
                customers: route,
                route,
                model: {
                    driverId: driverIdForLocation || null,
                    hasDriverLocation,
                    driverLocation: hasDriverLocation ? { lat: driverLat, lng: driverLng } : null,
                    historicalAvgStopMinutes,
                    travelMinPerKm
                }
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerDeliveryRoutes };
