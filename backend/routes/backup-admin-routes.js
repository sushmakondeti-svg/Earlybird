'use strict';

const fs = require('fs');
const path = require('path');

const ORDER_STATES = ['NEW', 'VALIDATED', 'QUEUED', 'ASSIGNED', 'FAILED'];
const CLOSED_REQ_STATES = new Set(['APPROVED', 'REJECTED', 'RESOLVED', 'CLOSED', 'DONE']);
const SLA_BY_TYPE = Object.freeze({
    DELIVERY_EXCEPTION: 120,
    DELIVERY_DELAY: 120,
    ORDER_FULFILLMENT: 180,
    PAYMENT: 240,
    PAYMENT_ISSUE: 240,
    PAYMENT_DISPUTE: 240,
    DISPUTE: 480,
    ADDRESS_CHANGE: 720,
    QTY_CHANGE: 360,
    PAUSE: 360,
    STOP: 360,
    GENERAL: 360
});

function upper(v, fallback = '') {
    const x = String(v || '').trim().toUpperCase();
    return x || fallback;
}

function clamp(v, min, max, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
}

function parseJson(raw, fallback = {}) {
    if (raw === null || raw === undefined || raw === '') return fallback;
    try { return JSON.parse(raw); } catch (_e) { return fallback; }
}

function toMs(ts) {
    const n = new Date(ts).getTime();
    return Number.isFinite(n) ? n : null;
}

function round(v, d = 2) {
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    return Number(n.toFixed(d));
}

function slaMinutes(type) {
    return Number(SLA_BY_TYPE[upper(type, 'GENERAL')] || SLA_BY_TYPE.GENERAL);
}

function slaState(status, ageMinutes, slaMin) {
    if (CLOSED_REQ_STATES.has(upper(status))) return 'CLOSED';
    if (!Number.isFinite(ageMinutes)) return 'ON_TRACK';
    if (ageMinutes >= slaMin) return 'BREACHED';
    if (ageMinutes >= (slaMin * 0.75)) return 'DUE_SOON';
    return 'ON_TRACK';
}

function likelyException(type, note, details) {
    const hay = `${type || ''} ${note || ''} ${details || ''}`.toUpperCase();
    return /(EXCEPTION|DISPUTE|ISSUE|REVISION|ESCALATION|DELIVERY|PAYMENT|ADDRESS|SKIP|PAUSE|STOP|CHANGE|FAIL|BILL)/.test(hay);
}

function mapOrderTimeline(row) {
    const raw = upper(row.rawStatus || row.status || 'NEW', 'NEW');
    const rawStatus = raw === 'PENDING' ? 'NEW' : raw;
    const reached = {
        NEW: true,
        VALIDATED: Boolean(row.validatedAt) || ['VALIDATED', 'QUEUED', 'ASSIGNED', 'FAILED'].includes(rawStatus),
        QUEUED: Boolean(row.queuedAt) || ['QUEUED', 'ASSIGNED', 'FAILED'].includes(rawStatus),
        ASSIGNED: Boolean(row.assignedAt) || rawStatus === 'ASSIGNED',
        FAILED: Boolean(row.failedAt) || rawStatus === 'FAILED'
    };
    if (reached.ASSIGNED) reached.QUEUED = true;
    if (reached.QUEUED) reached.VALIDATED = true;
    if (reached.FAILED) {
        reached.QUEUED = true;
        reached.VALIDATED = true;
    }

    const at = {
        NEW: row.createdAt || null,
        VALIDATED: row.validatedAt || null,
        QUEUED: row.queuedAt || null,
        ASSIGNED: row.assignedAt || null,
        FAILED: row.failedAt || null
    };
    if (reached.VALIDATED && !at.VALIDATED) at.VALIDATED = at.NEW;
    if (reached.QUEUED && !at.QUEUED) at.QUEUED = at.VALIDATED || at.NEW;
    if (reached.FAILED && !at.FAILED) at.FAILED = at.QUEUED || at.NEW;

    let currentState = 'NEW';
    if (reached.FAILED) currentState = 'FAILED';
    else if (reached.ASSIGNED) currentState = 'ASSIGNED';
    else if (reached.QUEUED) currentState = 'QUEUED';
    else if (reached.VALIDATED) currentState = 'VALIDATED';

    return {
        orderId: row.orderId,
        customerId: row.customerId || null,
        customerName: row.customerName || '',
        areaId: row.areaId || '',
        createdAt: row.createdAt || null,
        rawStatus,
        currentState,
        timeline: ORDER_STATES.map((state) => ({ state, reached: Boolean(reached[state]), at: at[state] || null }))
    };
}

function summarizeOrderTimeline(rows) {
    const byState = ORDER_STATES.reduce((acc, state) => { acc[state] = 0; return acc; }, {});
    rows.forEach((r) => { byState[ORDER_STATES.includes(r.currentState) ? r.currentState : 'NEW'] += 1; });
    return { total: rows.length, byState };
}

async function listOrderTimeline(db, { date = '', status = '', search = '', limit = 100 } = {}) {
    const safeLimit = clamp(limit, 1, 500, 100);
    const statusFilter = upper(status);
    const searchFilter = String(search || '').trim().toLowerCase();
    const conditions = [];
    const values = [];

    if (date) {
        conditions.push(`substr(po.created_at, 1, 10) = ?`);
        values.push(date);
    }
    if (statusFilter) {
        conditions.push(`UPPER(COALESCE(po.status, 'NEW')) = ?`);
        values.push(statusFilter);
    }
    if (searchFilter) {
        const like = `%${searchFilter}%`;
        conditions.push(`(lower(po.order_id) LIKE ? OR lower(COALESCE(c.customer_id, '')) LIKE ? OR lower(COALESCE(c.name, '')) LIKE ?)`);
        values.push(like, like, like);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = await db.allAsync(`
        SELECT
            po.order_id as orderId,
            po.status as rawStatus,
            po.created_at as createdAt,
            c.customer_id as customerId,
            c.name as customerName,
            a.area_id as areaId,
            (SELECT MIN(oe.created_at) FROM outbox_events oe WHERE oe.event_type = 'ORDER.PLACED' AND oe.aggregate_id = po.order_id) as validatedAt,
            (SELECT MAX(si.updated_at) FROM saga_instances si WHERE si.event_type = 'ORDER.PLACED' AND si.aggregate_id = po.order_id AND si.step = 'ORDER_QUEUED') as queuedAt,
            (SELECT MIN(d.updated_at) FROM deliveries d WHERE d.customer_id = po.customer_id AND date(d.date) >= date(po.created_at) AND date(d.date) <= date(po.created_at, '+2 day')) as assignedAt,
            (SELECT MAX(de.created_at) FROM dead_letter_events de WHERE de.aggregate_id = po.order_id) as failedAt
        FROM portal_orders po
        JOIN customers c ON po.customer_id = c.id
        LEFT JOIN areas a ON c.area_id = a.id
        ${where}
        ORDER BY datetime(po.created_at) DESC, po.id DESC
        LIMIT ?
    `, [...values, safeLimit]);

    const mapped = rows.map(mapOrderTimeline);
    return { rows: mapped, summary: summarizeOrderTimeline(mapped) };
}
function mapException(row, nowMs) {
    const type = upper(row.type, 'GENERAL');
    const status = upper(row.status, 'PENDING');
    const createdMs = toMs(row.createdAt);
    const ageMinutes = createdMs ? Math.max(0, (nowMs - createdMs) / 60000) : null;
    const detailsObj = parseJson(row.details, null);
    const detailsText = typeof detailsObj === 'string'
        ? detailsObj
        : (detailsObj && typeof detailsObj === 'object')
            ? JSON.stringify(detailsObj)
            : String(row.details || '');
    const note = String(row.note || '').trim();
    const summary = note || (detailsObj && (detailsObj.reason || detailsObj.message || detailsObj.note)) || detailsText || '';
    const slaMin = slaMinutes(type);
    return {
        source: row.source || 'REQUEST',
        requestId: row.requestId,
        customerId: row.customerId || null,
        customerName: row.customerName || '',
        type,
        status,
        note,
        summary: String(summary).slice(0, 240),
        details: detailsText,
        createdBy: row.createdBy || '',
        reviewedBy: row.reviewedBy || '',
        createdAt: row.createdAt || null,
        updatedAt: row.updatedAt || null,
        reviewedAt: row.reviewedAt || null,
        ageMinutes: ageMinutes === null ? null : Math.round(ageMinutes),
        slaMinutes: slaMin,
        slaState: slaState(status, ageMinutes, slaMin),
        isOpen: !CLOSED_REQ_STATES.has(status),
        meta: parseJson(row.metaJson, {})
    };
}

function summarizeExceptions(rows) {
    const out = { total: rows.length, open: 0, closed: 0, breached: 0, dueSoon: 0, onTrack: 0, byType: {} };
    rows.forEach((r) => {
        if (r.isOpen) out.open += 1; else out.closed += 1;
        if (r.slaState === 'BREACHED') out.breached += 1;
        if (r.slaState === 'DUE_SOON') out.dueSoon += 1;
        if (r.slaState === 'ON_TRACK') out.onTrack += 1;
        out.byType[r.type] = Number(out.byType[r.type] || 0) + 1;
    });
    return out;
}

async function listExceptionInbox(db, { date = '', status = '', type = '', sla = '', limit = 120 } = {}) {
    const safeLimit = clamp(limit, 1, 500, 120);
    const statusFilter = upper(status);
    const typeFilter = upper(type);
    const slaFilter = upper(sla);

    const buildWhere = (alias) => {
        const clauses = [];
        const values = [];
        if (date) {
            clauses.push(`substr(${alias}.created_at, 1, 10) = ?`);
            values.push(date);
        }
        if (typeFilter) {
            clauses.push(`UPPER(COALESCE(${alias}.type, 'GENERAL')) = ?`);
            values.push(typeFilter);
        }
        if (statusFilter && statusFilter !== 'OPEN') {
            clauses.push(`UPPER(COALESCE(${alias}.status, 'PENDING')) = ?`);
            values.push(statusFilter);
        } else if (statusFilter === 'OPEN') {
            clauses.push(`UPPER(COALESCE(${alias}.status, 'PENDING')) NOT IN ('APPROVED','REJECTED','RESOLVED','CLOSED','DONE')`);
        }
        return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', values };
    };

    const reqWhere = buildWhere('r');
    const chgWhere = buildWhere('cr');
    const perTableLimit = Math.max(80, safeLimit * 2);

    const [reqRows, chgRows] = await Promise.all([
        db.allAsync(`
            SELECT
                'REQUEST' as source,
                r.request_id as requestId,
                r.type as type,
                r.status as status,
                r.details as details,
                r.note as note,
                r.created_by as createdBy,
                r.reviewed_by as reviewedBy,
                r.created_at as createdAt,
                r.updated_at as updatedAt,
                r.reviewed_at as reviewedAt,
                r.meta_json as metaJson,
                c.customer_id as customerId,
                c.name as customerName
            FROM requests r
            LEFT JOIN customers c ON r.customer_id = c.id
            ${reqWhere.where}
            ORDER BY datetime(r.created_at) DESC, r.id DESC
            LIMIT ?
        `, [...reqWhere.values, perTableLimit]),
        db.allAsync(`
            SELECT
                'CHANGE_REQUEST' as source,
                cr.request_id as requestId,
                cr.type as type,
                cr.status as status,
                cr.details as details,
                cr.note as note,
                cr.created_by as createdBy,
                cr.reviewed_by as reviewedBy,
                cr.created_at as createdAt,
                cr.updated_at as updatedAt,
                cr.reviewed_at as reviewedAt,
                cr.meta_json as metaJson,
                c.customer_id as customerId,
                c.name as customerName
            FROM change_requests cr
            LEFT JOIN customers c ON cr.customer_id = c.id
            ${chgWhere.where}
            ORDER BY datetime(cr.created_at) DESC, cr.id DESC
            LIMIT ?
        `, [...chgWhere.values, perTableLimit])
    ]);

    const nowMs = Date.now();
    let rows = [...reqRows, ...chgRows].map((r) => mapException(r, nowMs));
    if (!typeFilter) rows = rows.filter((r) => likelyException(r.type, r.note, r.summary));
    if (slaFilter) rows = rows.filter((r) => r.slaState === slaFilter);

    rows.sort((a, b) => {
        if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
        const rank = { BREACHED: 0, DUE_SOON: 1, ON_TRACK: 2, CLOSED: 3 };
        const ar = Number(rank[a.slaState] ?? 9);
        const br = Number(rank[b.slaState] ?? 9);
        if (ar !== br) return ar - br;
        return (toMs(b.createdAt) || 0) - (toMs(a.createdAt) || 0);
    });

    const sliced = rows.slice(0, safeLimit);
    return { rows: sliced, summary: summarizeExceptions(sliced) };
}

async function getWorkflowTrace(db, { aggregateId = '', eventType = '', limit = 80, days = 7 } = {}) {
    const safeLimit = clamp(limit, 1, 500, 80);
    const safeDays = clamp(days, 1, 90, 7);
    const aggregate = String(aggregateId || '').trim();
    const eventFilter = upper(eventType);

    const outboxClauses = [`datetime(created_at) >= datetime('now', '-' || ? || ' day')`];
    const outboxVals = [String(safeDays)];
    if (aggregate) { outboxClauses.push(`aggregate_id = ?`); outboxVals.push(aggregate); }
    if (eventFilter) { outboxClauses.push(`UPPER(COALESCE(event_type, '')) = ?`); outboxVals.push(eventFilter); }

    const sagaClauses = [`datetime(updated_at) >= datetime('now', '-' || ? || ' day')`];
    const sagaVals = [String(safeDays)];
    if (aggregate) { sagaClauses.push(`aggregate_id = ?`); sagaVals.push(aggregate); }
    if (eventFilter) { sagaClauses.push(`UPPER(COALESCE(event_type, '')) = ?`); sagaVals.push(eventFilter); }

    const [outboxRows, sagaRows, deadRows] = await Promise.all([
        db.allAsync(`
            SELECT
                event_id as eventId,
                event_type as eventType,
                aggregate_type as aggregateType,
                aggregate_id as aggregateId,
                status,
                attempts,
                worker_id as workerId,
                claimed_at as claimedAt,
                processed_at as processedAt,
                created_at as createdAt,
                updated_at as updatedAt,
                last_error as lastError,
                payload_json as payloadJson
            FROM outbox_events
            WHERE ${outboxClauses.join(' AND ')}
            ORDER BY datetime(created_at) DESC, id DESC
            LIMIT ?
        `, [...outboxVals, safeLimit]),
        db.allAsync(`
            SELECT
                saga_id as sagaId,
                saga_type as sagaType,
                event_type as eventType,
                aggregate_type as aggregateType,
                aggregate_id as aggregateId,
                state,
                step,
                last_error as lastError,
                payload_json as payloadJson,
                created_at as createdAt,
                updated_at as updatedAt,
                completed_at as completedAt
            FROM saga_instances
            WHERE ${sagaClauses.join(' AND ')}
            ORDER BY datetime(updated_at) DESC, id DESC
            LIMIT ?
        `, [...sagaVals, safeLimit]),
        db.allAsync(`
            SELECT
                event_id as eventId,
                event_type as eventType,
                aggregate_type as aggregateType,
                aggregate_id as aggregateId,
                attempts,
                last_error as lastError,
                created_at as createdAt
            FROM dead_letter_events
            WHERE ${outboxClauses.join(' AND ')}
            ORDER BY datetime(created_at) DESC, id DESC
            LIMIT ?
        `, [...outboxVals, safeLimit])
    ]);

    let requestRows = [];
    if (aggregate) {
        const like = `%${aggregate}%`;
        requestRows = await db.allAsync(`
            SELECT
                source,
                requestId,
                type,
                status,
                note,
                createdAt,
                updatedAt,
                customerId,
                customerName
            FROM (
                SELECT
                    'REQUEST' as source,
                    r.request_id as requestId,
                    r.type as type,
                    r.status as status,
                    COALESCE(r.note, r.details, '') as note,
                    r.created_at as createdAt,
                    r.updated_at as updatedAt,
                    c.customer_id as customerId,
                    c.name as customerName
                FROM requests r
                LEFT JOIN customers c ON r.customer_id = c.id
                WHERE r.request_id IN (?, ?, ?)
                   OR COALESCE(r.details, '') LIKE ?
                   OR COALESCE(r.note, '') LIKE ?
                UNION ALL
                SELECT
                    'CHANGE_REQUEST' as source,
                    cr.request_id as requestId,
                    cr.type as type,
                    cr.status as status,
                    COALESCE(cr.note, cr.details, '') as note,
                    cr.created_at as createdAt,
                    cr.updated_at as updatedAt,
                    c.customer_id as customerId,
                    c.name as customerName
                FROM change_requests cr
                LEFT JOIN customers c ON cr.customer_id = c.id
                WHERE cr.request_id IN (?, ?, ?)
                   OR COALESCE(cr.details, '') LIKE ?
                   OR COALESCE(cr.note, '') LIKE ?
            )
            ORDER BY datetime(createdAt) DESC
            LIMIT ?
        `, [aggregate, `ORQ_${aggregate}`, `DEX_${aggregate}`, like, like, aggregate, `ORQ_${aggregate}`, `DEX_${aggregate}`, like, like, safeLimit]);
    } else {
        requestRows = await db.allAsync(`
            SELECT
                source,
                requestId,
                type,
                status,
                note,
                createdAt,
                updatedAt,
                customerId,
                customerName
            FROM (
                SELECT
                    'REQUEST' as source,
                    r.request_id as requestId,
                    r.type as type,
                    r.status as status,
                    COALESCE(r.note, r.details, '') as note,
                    r.created_at as createdAt,
                    r.updated_at as updatedAt,
                    c.customer_id as customerId,
                    c.name as customerName
                FROM requests r
                LEFT JOIN customers c ON r.customer_id = c.id
                WHERE datetime(r.created_at) >= datetime('now', '-' || ? || ' day')
                UNION ALL
                SELECT
                    'CHANGE_REQUEST' as source,
                    cr.request_id as requestId,
                    cr.type as type,
                    cr.status as status,
                    COALESCE(cr.note, cr.details, '') as note,
                    cr.created_at as createdAt,
                    cr.updated_at as updatedAt,
                    c.customer_id as customerId,
                    c.name as customerName
                FROM change_requests cr
                LEFT JOIN customers c ON cr.customer_id = c.id
                WHERE datetime(cr.created_at) >= datetime('now', '-' || ? || ' day')
            )
            ORDER BY datetime(createdAt) DESC
            LIMIT ?
        `, [String(safeDays), String(safeDays), safeLimit]);
    }

    const outbox = outboxRows.map((r) => ({
        eventId: r.eventId,
        eventType: r.eventType,
        aggregateType: r.aggregateType,
        aggregateId: r.aggregateId,
        status: r.status,
        attempts: Number(r.attempts || 0),
        workerId: r.workerId || null,
        claimedAt: r.claimedAt || null,
        processedAt: r.processedAt || null,
        createdAt: r.createdAt || null,
        updatedAt: r.updatedAt || null,
        lastError: r.lastError || null,
        payload: parseJson(r.payloadJson, {})
    }));
    const saga = sagaRows.map((r) => ({
        sagaId: r.sagaId,
        sagaType: r.sagaType,
        eventType: r.eventType,
        aggregateType: r.aggregateType,
        aggregateId: r.aggregateId,
        state: r.state,
        step: r.step,
        lastError: r.lastError || null,
        payload: parseJson(r.payloadJson, {}),
        createdAt: r.createdAt || null,
        updatedAt: r.updatedAt || null,
        completedAt: r.completedAt || null
    }));
    const deadLetters = deadRows.map((r) => ({
        eventId: r.eventId,
        eventType: r.eventType,
        aggregateType: r.aggregateType,
        aggregateId: r.aggregateId,
        attempts: Number(r.attempts || 0),
        lastError: r.lastError || null,
        createdAt: r.createdAt || null
    }));
    const requests = requestRows.map((r) => ({
        source: r.source,
        requestId: r.requestId,
        type: r.type,
        status: r.status,
        note: String(r.note || '').slice(0, 200),
        customerId: r.customerId || null,
        customerName: r.customerName || '',
        createdAt: r.createdAt || null,
        updatedAt: r.updatedAt || null
    }));

    const timeline = [
        ...outbox.map((r) => ({ source: 'OUTBOX', at: r.updatedAt || r.createdAt, id: r.eventId, label: r.eventType, state: r.status, aggregateId: r.aggregateId || '', detail: r.lastError || '' })),
        ...saga.map((r) => ({ source: 'SAGA', at: r.updatedAt || r.createdAt, id: r.sagaId, label: `${r.sagaType}:${r.eventType}`, state: `${r.state || 'UNKNOWN'}${r.step ? `/${r.step}` : ''}`, aggregateId: r.aggregateId || '', detail: r.lastError || '' })),
        ...deadLetters.map((r) => ({ source: 'DLQ', at: r.createdAt, id: r.eventId, label: r.eventType, state: 'DEAD', aggregateId: r.aggregateId || '', detail: r.lastError || '' })),
        ...requests.map((r) => ({ source: r.source, at: r.updatedAt || r.createdAt, id: r.requestId, label: r.type || 'REQUEST', state: r.status || 'PENDING', aggregateId: r.customerId || '', detail: r.note || '' }))
    ].sort((a, b) => (toMs(b.at) || 0) - (toMs(a.at) || 0));

    return {
        filters: { aggregateId: aggregate || '', eventType: eventFilter || '', days: safeDays, limit: safeLimit },
        summary: {
            outboxTotal: outbox.length,
            outboxPending: outbox.filter((r) => upper(r.status) === 'PENDING').length,
            outboxDead: outbox.filter((r) => upper(r.status) === 'DEAD').length + deadLetters.length,
            sagaTotal: saga.length,
            sagaFailed: saga.filter((r) => upper(r.state) === 'FAILED').length,
            sagaCompleted: saga.filter((r) => upper(r.state) === 'COMPLETED').length,
            linkedRequests: requests.length
        },
        outbox,
        saga,
        deadLetters,
        requests,
        timeline
    };
}
function summarizeEta(samples) {
    if (!samples.length) {
        return {
            samples: 0,
            maeMinutes: null,
            biasMinutes: null,
            onTimeRate: null,
            lateRate: null,
            earlyRate: null,
            p90AbsError: null
        };
    }
    const absErrors = samples.map((s) => Math.abs(Number(s.errorMinutes || 0))).sort((a, b) => a - b);
    const total = samples.length;
    const mae = absErrors.reduce((sum, val) => sum + val, 0) / total;
    const bias = samples.reduce((sum, val) => sum + Number(val.errorMinutes || 0), 0) / total;
    const onTime = samples.filter((s) => Math.abs(Number(s.errorMinutes || 0)) <= 10).length;
    const late = samples.filter((s) => Number(s.errorMinutes || 0) > 10).length;
    const early = samples.filter((s) => Number(s.errorMinutes || 0) < -10).length;
    const p90Index = Math.min(absErrors.length - 1, Math.floor(absErrors.length * 0.9));
    return {
        samples: total,
        maeMinutes: round(mae, 2),
        biasMinutes: round(bias, 2),
        onTimeRate: round((onTime / total) * 100, 1),
        lateRate: round((late / total) * 100, 1),
        earlyRate: round((early / total) * 100, 1),
        p90AbsError: round(absErrors[p90Index], 2)
    };
}

function regressionTrend(samples) {
    if (!Array.isArray(samples) || samples.length < 6) {
        return { baselineMae: null, recentMae: null, deltaMae: null, trend: 'INSUFFICIENT_DATA' };
    }
    const sorted = [...samples].sort((a, b) => (toMs(a.eventTime) || 0) - (toMs(b.eventTime) || 0));
    const split = Math.floor(sorted.length / 2);
    const baselineMae = summarizeEta(sorted.slice(0, split)).maeMinutes;
    const recentMae = summarizeEta(sorted.slice(split)).maeMinutes;
    if (!Number.isFinite(Number(baselineMae)) || !Number.isFinite(Number(recentMae))) {
        return { baselineMae: null, recentMae: null, deltaMae: null, trend: 'INSUFFICIENT_DATA' };
    }
    const deltaMae = round(Number(recentMae) - Number(baselineMae), 2);
    return {
        baselineMae: Number(baselineMae),
        recentMae: Number(recentMae),
        deltaMae,
        trend: Number(deltaMae) > 0 ? 'REGRESSION' : 'IMPROVING'
    };
}

async function getEtaTelemetry(db, { days = 30, driverId = '' } = {}) {
    const safeDays = clamp(days, 1, 90, 30);
    const normalizedDriver = String(driverId || '').trim().toLowerCase();
    const conditions = [`r.eta_minutes IS NOT NULL`, `datetime(r.event_time) >= datetime('now', '-' || ? || ' day')`];
    const values = [String(safeDays)];
    if (normalizedDriver) {
        conditions.push(`lower(COALESCE(r.driver_email, '')) = ?`);
        values.push(normalizedDriver);
    }

    const rows = await db.allAsync(`
        SELECT
            lower(COALESCE(r.driver_email, 'unassigned')) as driverId,
            r.delivery_id as deliveryId,
            r.eta_minutes as etaMinutes,
            r.event_time as eventTime,
            d.done_at as doneAt
        FROM route_progress_events r
        LEFT JOIN deliveries d ON d.id = r.delivery_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY datetime(r.event_time) DESC, r.id DESC
    `, values);

    const latestByDelivery = new Map();
    rows.forEach((r) => {
        const key = r.deliveryId === null || r.deliveryId === undefined ? '' : String(r.deliveryId);
        if (!key || latestByDelivery.has(key)) return;
        latestByDelivery.set(key, r);
    });

    const samples = [];
    latestByDelivery.forEach((r) => {
        const eta = Number(r.etaMinutes);
        const eventMs = toMs(r.eventTime);
        const doneMs = toMs(r.doneAt);
        if (!Number.isFinite(eta) || !eventMs || !doneMs || doneMs < eventMs) return;
        const actual = (doneMs - eventMs) / 60000;
        const err = actual - eta;
        samples.push({
            driverId: r.driverId || 'unassigned',
            deliveryId: String(r.deliveryId),
            eventTime: r.eventTime || null,
            doneAt: r.doneAt || null,
            etaMinutes: Math.round(eta),
            actualMinutes: round(actual, 2),
            errorMinutes: round(err, 2)
        });
    });

    const byDriver = new Map();
    samples.forEach((s) => {
        if (!byDriver.has(s.driverId)) byDriver.set(s.driverId, []);
        byDriver.get(s.driverId).push(s);
    });

    const drivers = Array.from(byDriver.entries()).map(([driver, list]) => ({
        driverId: driver,
        ...summarizeEta(list),
        regression: regressionTrend(list)
    })).sort((a, b) => {
        const ma = Number.isFinite(Number(a.maeMinutes)) ? Number(a.maeMinutes) : Number.POSITIVE_INFINITY;
        const mb = Number.isFinite(Number(b.maeMinutes)) ? Number(b.maeMinutes) : Number.POSITIVE_INFINITY;
        return ma - mb;
    });

    return {
        days: safeDays,
        filterDriver: normalizedDriver || '',
        etaEvents: rows.length,
        evaluatedDeliveries: samples.length,
        overall: { ...summarizeEta(samples), regression: regressionTrend(samples) },
        drivers
    };
}

function registerBackupAdminRoutes({
    app,
    db,
    requireAdmin,
    runAutoBackupAutomation,
    createSqliteBackup,
    restoreSqliteBackup,
    sqlBackupDir
}) {
    if (!app || !db || typeof requireAdmin !== 'function') {
        throw new Error('registerBackupAdminRoutes requires app, db, and requireAdmin');
    }

    app.post('/api/backup/auto', requireAdmin, async (req, res) => {
        try {
            const { backup } = await runAutoBackupAutomation();
            res.json({ success: true, backup });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/backup/create', requireAdmin, async (req, res) => {
        try {
            const label = req.body?.label || `Manual_${new Date().toISOString().slice(0, 10)}`;
            const backup = await createSqliteBackup(label, 'MANUAL');
            res.json({ success: true, backup });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/backup/list', requireAdmin, async (req, res) => {
        try {
            const limit = Math.max(1, Number(req.query.limit || 20));
            const rows = await db.allAsync(`
                SELECT backup_id as backupId, label, filename, size, type, created_at as createdAt
                FROM backups
                ORDER BY datetime(created_at) DESC
                LIMIT ?
            `, [limit]);
            res.json(rows.map((r) => ({
                backupId: r.backupId,
                label: r.label,
                filename: r.filename,
                size: Number(r.size || 0),
                type: r.type,
                createdAt: r.createdAt
            })));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/backup/restore', requireAdmin, async (req, res) => {
        try {
            const backupId = String(req.body?.backupId || '');
            if (!backupId) return res.status(400).json({ error: 'backupId is required' });

            const backup = await db.getAsync(`
                SELECT backup_id as backupId, label, filename
                FROM backups
                WHERE backup_id = ?
            `, [backupId]);
            if (!backup) return res.status(404).json({ error: 'Backup not found' });

            const filepath = path.isAbsolute(backup.filename) ? backup.filename : path.join(sqlBackupDir, backup.filename);
            if (!fs.existsSync(filepath)) return res.status(404).json({ error: 'Backup file not found' });

            const safety = await createSqliteBackup(`PreRestore_${new Date().toISOString().replace(/[:.]/g, '-')}`, 'MANUAL');
            await restoreSqliteBackup(filepath);
            res.json({ success: true, restoredFrom: backup.backupId, safetyBackup: safety.backupId });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/admin/daily-monitor', requireAdmin, async (req, res) => {
        try {
            const dateStr = String(req.query?.date || new Date().toISOString().slice(0, 10));
            const shift = req.query?.shift ? String(req.query.shift) : '';
            const values = [dateStr];
            const shiftFilter = shift ? "AND COALESCE(d.shift, s.shift, 'MORNING') = ?" : '';
            if (shift) values.push(shift);

            const rows = await db.allAsync(`
                SELECT
                    c.customer_id as customerId,
                    c.name as customerName,
                    a.area_id as areaId,
                    p.product_id as productId,
                    p.name as productName,
                    COALESCE(d.shift, s.shift, 'MORNING') as shift,
                    d.qty,
                    d.status,
                    du.email as deliveryBoy
                FROM deliveries d
                JOIN customers c ON d.customer_id = c.id
                LEFT JOIN subscriptions s ON d.sub_id = s.id
                LEFT JOIN areas a ON c.area_id = a.id
                LEFT JOIN products p ON d.product_id = p.id
                LEFT JOIN users du ON c.delivery_user_id = du.id
                WHERE d.date = ?
                ${shiftFilter}
                ORDER BY a.area_id ASC, c.name ASC
            `, values);

            const totalQty = rows.reduce((s, r) => s + Number(r.qty || 0), 0);
            const done = rows.filter((r) => upper(r.status) === 'DONE').length;
            const pending = rows.filter((r) => upper(r.status) === 'PENDING').length;
            const totalDeliveries = rows.length;
            const deliveryBoys = Array.from(new Set(rows.map((r) => String(r.deliveryBoy || '').trim()).filter(Boolean)));
            const revenueToday = Number((await db.getAsync(`SELECT COALESCE(SUM(amount),0) as v FROM payments WHERE substr(date,1,10)=?`, [dateStr]))?.v || 0);
            const newCustomers = Number((await db.getAsync(`SELECT COUNT(*) as c FROM customers WHERE substr(created_at,1,10)=?`, [dateStr]))?.c || 0);
            const completionRate = totalDeliveries > 0 ? Math.round((done / totalDeliveries) * 100) : 0;

            const orderTimeline = await listOrderTimeline(db, { date: dateStr, limit: 150 });
            const exceptionInbox = await listExceptionInbox(db, { date: dateStr, status: 'OPEN', limit: 150 });
            const workflowSummary = {
                outboxPending: Number((await db.getAsync(`SELECT COUNT(*) as c FROM outbox_events WHERE status='PENDING'`))?.c || 0),
                outboxDead: Number((await db.getAsync(`SELECT COUNT(*) as c FROM outbox_events WHERE status='DEAD'`))?.c || 0),
                sagaFailed: Number((await db.getAsync(`SELECT COUNT(*) as c FROM saga_instances WHERE state='FAILED'`))?.c || 0),
                sagaProcessing: Number((await db.getAsync(`SELECT COUNT(*) as c FROM saga_instances WHERE state='PENDING'`))?.c || 0)
            };
            const etaSummary = await getEtaTelemetry(db, { days: 7 });

            res.json({
                totalDeliveries,
                completed: done,
                pending,
                boysActive: deliveryBoys.length,
                revenueToday,
                newCustomers,
                completionRate,
                deliveryBoys,
                summary: { totalQty, done, pending },
                rows: rows.map((r) => ({
                    customer: r.customerName || r.customerId,
                    area: r.areaId || '',
                    product: r.productName || r.productId || '',
                    shift: r.shift || 'MORNING',
                    quantity: Number(r.qty || 0),
                    status: r.status || 'PENDING'
                })),
                orderSummary: orderTimeline.summary,
                exceptionSummary: exceptionInbox.summary,
                workflowSummary,
                etaSummary: {
                    days: etaSummary.days,
                    evaluatedDeliveries: etaSummary.evaluatedDeliveries,
                    maeMinutes: etaSummary.overall?.maeMinutes ?? null,
                    onTimeRate: etaSummary.overall?.onTimeRate ?? null,
                    regression: etaSummary.overall?.regression || {}
                }
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/admin/order-timeline', requireAdmin, async (req, res) => {
        try {
            const result = await listOrderTimeline(db, {
                date: String(req.query?.date || '').trim(),
                status: String(req.query?.status || '').trim(),
                search: String(req.query?.search || '').trim(),
                limit: clamp(req.query?.limit, 1, 500, 120)
            });
            res.json({ success: true, ...result });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/admin/delivery/exceptions', requireAdmin, async (req, res) => {
        try {
            const result = await listExceptionInbox(db, {
                date: String(req.query?.date || '').trim(),
                status: String(req.query?.status || '').trim(),
                type: String(req.query?.type || '').trim(),
                sla: String(req.query?.sla || '').trim(),
                limit: clamp(req.query?.limit, 1, 500, 160)
            });
            res.json({ success: true, ...result });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/admin/workflow-trace', requireAdmin, async (req, res) => {
        try {
            const result = await getWorkflowTrace(db, {
                aggregateId: String(req.query?.aggregateId || '').trim(),
                eventType: String(req.query?.eventType || '').trim(),
                limit: clamp(req.query?.limit, 1, 500, 100),
                days: clamp(req.query?.days, 1, 90, 7)
            });
            res.json({ success: true, ...result });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/admin/eta-telemetry', requireAdmin, async (req, res) => {
        try {
            const result = await getEtaTelemetry(db, {
                days: clamp(req.query?.days, 1, 90, 30),
                driverId: String(req.query?.driverId || '').trim()
            });
            res.json({ success: true, ...result });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/users/:id/toggle', requireAdmin, async (req, res) => {
        try {
            const id = String(req.params.id);
            const user = await db.getAsync(`
                SELECT id, uid, email, role, active
                FROM users
                WHERE uid = ? OR email = ?
                LIMIT 1
            `, [id, id]);
            if (!user) return res.status(404).json({ error: 'User not found' });
            const nextActive = Number(user.active || 0) ? 0 : 1;
            await db.runAsync('UPDATE users SET active = ? WHERE id = ?', [nextActive, user.id]);
            res.json({ success: true, active: !!nextActive, user: { uid: user.uid, email: user.email, role: user.role } });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerBackupAdminRoutes };
