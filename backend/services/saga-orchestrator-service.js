'use strict';

function createSagaOrchestratorService({ db, defaultTenantId = 'CITY_DEFAULT' }) {
    if (!db) throw new Error('createSagaOrchestratorService requires db');

    function buildSagaKey({
        tenantId,
        sagaType,
        eventType,
        aggregateType,
        aggregateId,
        eventId
    }) {
        return [
            String(tenantId || defaultTenantId),
            String(sagaType || 'GENERIC'),
            String(eventType || 'UNKNOWN'),
            String(aggregateType || 'SYSTEM'),
            String(aggregateId || '-'),
            String(eventId || '-')
        ].join(':');
    }

    function upsertSaga({
        tenantId = defaultTenantId,
        sagaType = 'GENERIC',
        eventType = 'UNKNOWN',
        aggregateType = 'SYSTEM',
        aggregateId = null,
        step = 'RECEIVED',
        state = 'COMPLETED',
        payload = {},
        errorMessage = null,
        eventId = null
    }) {
        const sagaKey = buildSagaKey({
            tenantId,
            sagaType,
            eventType,
            aggregateType,
            aggregateId,
            eventId
        });
        const existing = db.prepare(`
            SELECT id, saga_id as sagaId
            FROM saga_instances
            WHERE saga_key = ?
            LIMIT 1
        `).get(sagaKey);

        if (existing) {
            db.prepare(`
                UPDATE saga_instances
                SET state = ?,
                    step = ?,
                    payload_json = ?,
                    last_error = ?,
                    updated_at = CURRENT_TIMESTAMP,
                    completed_at = CASE WHEN ? = 'COMPLETED' THEN CURRENT_TIMESTAMP ELSE completed_at END
                WHERE id = ?
            `).run(
                String(state || 'COMPLETED'),
                String(step || 'UPDATED'),
                JSON.stringify(payload || {}),
                errorMessage ? String(errorMessage) : null,
                String(state || ''),
                Number(existing.id)
            );
            return existing.sagaId;
        }

        const sagaId = `SGA${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        db.prepare(`
            INSERT INTO saga_instances (
                saga_id, saga_key, tenant_id, saga_type, event_type, aggregate_type, aggregate_id,
                state, step, payload_json, last_error, created_at, updated_at, completed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
                CASE WHEN ? = 'COMPLETED' THEN CURRENT_TIMESTAMP ELSE NULL END
            )
        `).run(
            sagaId,
            sagaKey,
            String(tenantId || defaultTenantId),
            String(sagaType || 'GENERIC'),
            String(eventType || 'UNKNOWN'),
            String(aggregateType || 'SYSTEM'),
            aggregateId ? String(aggregateId) : null,
            String(state || 'COMPLETED'),
            String(step || 'RECEIVED'),
            JSON.stringify(payload || {}),
            errorMessage ? String(errorMessage) : null,
            String(state || '')
        );
        return sagaId;
    }

    function handleJournalPosted(event) {
        upsertSaga({
            tenantId: event.tenantId,
            sagaType: 'PAYMENT_COLLECTION',
            eventType: event.eventType,
            aggregateType: event.aggregateType,
            aggregateId: event.aggregateId,
            step: 'JOURNAL_POSTED',
            state: 'COMPLETED',
            payload: event.payload || {},
            eventId: event.eventId
        });
        return { success: true };
    }

    function handleReconciliationApplied(event) {
        upsertSaga({
            tenantId: event.tenantId,
            sagaType: 'RECONCILIATION_SETTLEMENT',
            eventType: event.eventType,
            aggregateType: event.aggregateType,
            aggregateId: event.aggregateId,
            step: 'RECONCILIATION_APPLIED',
            state: 'COMPLETED',
            payload: event.payload || {},
            eventId: event.eventId
        });
        return { success: true };
    }

    function handleGenericEvent(event) {
        upsertSaga({
            tenantId: event.tenantId,
            sagaType: 'GENERIC_EVENT',
            eventType: event.eventType,
            aggregateType: event.aggregateType,
            aggregateId: event.aggregateId,
            step: 'EVENT_RECORDED',
            state: 'COMPLETED',
            payload: event.payload || {},
            eventId: event.eventId
        });
        return { success: true };
    }

    function getHandlers() {
        return {
            'JOURNAL.POSTED': handleJournalPosted,
            'RECONCILIATION.APPLIED': handleReconciliationApplied,
            '*': handleGenericEvent
        };
    }

    function getStats() {
        const rows = db.prepare(`
            SELECT state, COUNT(*) as c
            FROM saga_instances
            GROUP BY state
        `).all();
        const byState = {};
        rows.forEach((row) => {
            byState[String(row.state || 'UNKNOWN')] = Number(row.c || 0);
        });
        const total = Number(
            db.prepare('SELECT COUNT(*) as c FROM saga_instances').get().c || 0
        );
        return { total, byState };
    }

    function listRecent(limit = 50) {
        const safeLimit = Math.max(1, Number(limit || 50));
        return db.prepare(`
            SELECT
                saga_id as sagaId,
                tenant_id as tenantId,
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
            ORDER BY datetime(updated_at) DESC, id DESC
            LIMIT ?
        `).all(safeLimit).map((row) => {
            let payload = {};
            try {
                payload = row.payloadJson ? JSON.parse(row.payloadJson) : {};
            } catch (_e) {
                payload = {};
            }
            return {
                sagaId: row.sagaId,
                tenantId: row.tenantId,
                sagaType: row.sagaType,
                eventType: row.eventType,
                aggregateType: row.aggregateType,
                aggregateId: row.aggregateId,
                state: row.state,
                step: row.step,
                lastError: row.lastError,
                payload,
                createdAt: row.createdAt,
                updatedAt: row.updatedAt,
                completedAt: row.completedAt
            };
        });
    }

    function dispatchEvent(event) {
        const handlers = getHandlers();
        const specific = handlers[String(event.eventType || '')];
        if (typeof specific === 'function') {
            return specific(event);
        }
        return handlers['*'](event);
    }

    return {
        getHandlers,
        getStats,
        listRecent,
        dispatchEvent
    };
}

module.exports = {
    createSagaOrchestratorService
};

