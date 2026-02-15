'use strict';

function createOutboxService({ db }) {
    const defaultMaxAttempts = Math.max(1, Number(process.env.EARLYBIRD_OUTBOX_MAX_ATTEMPTS || 5));
    const defaultWorkerId = String(process.env.EARLYBIRD_OUTBOX_WORKER_ID || `outbox_${process.pid}`);
    const defaultRetryBaseSeconds = Math.max(5, Number(process.env.EARLYBIRD_OUTBOX_RETRY_BASE_SECONDS || 15));

    function parsePayload(raw) {
        try {
            return raw ? JSON.parse(raw) : {};
        } catch (_e) {
            return {};
        }
    }

    function mapOutboxRow(row) {
        if (!row) return null;
        return {
            id: Number(row.id),
            eventId: row.eventId,
            tenantId: row.tenantId,
            eventType: row.eventType,
            aggregateType: row.aggregateType,
            aggregateId: row.aggregateId,
            payloadJson: row.payloadJson,
            attempts: Number(row.attempts || 0),
            status: String(row.status || 'PENDING'),
            workerId: row.workerId || null,
            claimedAt: row.claimedAt || null,
            nextAttemptAt: row.nextAttemptAt || null
        };
    }

    function computeNextRetryAt(nextAttempts) {
        const boundedAttempts = Math.max(1, Number(nextAttempts || 1));
        const backoffSeconds = Math.min(
            15 * 60,
            defaultRetryBaseSeconds * Math.pow(2, Math.max(0, boundedAttempts - 1))
        );
        return new Date(Date.now() + (backoffSeconds * 1000)).toISOString();
    }

    function enqueue({
        tenantId = 'CITY_DEFAULT',
        eventType,
        aggregateType = 'SYSTEM',
        aggregateId = null,
        payload = {}
    }) {
        const eventId = `EVT${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        db.prepare(`
            INSERT INTO outbox_events (
                event_id, tenant_id, event_type, aggregate_type, aggregate_id, payload_json,
                status, attempts, next_attempt_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        `).run(
            eventId,
            String(tenantId || 'CITY_DEFAULT'),
            String(eventType || 'UNKNOWN'),
            String(aggregateType || 'SYSTEM'),
            aggregateId ? String(aggregateId) : null,
            JSON.stringify(payload || {})
        );
        return eventId;
    }

    function listPending(limit = 50) {
        const safeLimit = Math.max(1, Number(limit || 50));
        return db.prepare(`
            SELECT
                id,
                event_id as eventId,
                tenant_id as tenantId,
                event_type as eventType,
                aggregate_type as aggregateType,
                aggregate_id as aggregateId,
                payload_json as payloadJson,
                attempts,
                status,
                worker_id as workerId,
                claimed_at as claimedAt,
                next_attempt_at as nextAttemptAt
            FROM outbox_events
            WHERE status = 'PENDING'
              AND datetime(next_attempt_at) <= datetime('now')
            ORDER BY datetime(created_at) ASC
            LIMIT ?
        `).all(safeLimit).map(mapOutboxRow);
    }

    function listDead(limit = 50) {
        const safeLimit = Math.max(1, Number(limit || 50));
        return db.prepare(`
            SELECT
                source_event_id as sourceEventId,
                event_id as eventId,
                tenant_id as tenantId,
                event_type as eventType,
                aggregate_type as aggregateType,
                aggregate_id as aggregateId,
                attempts,
                last_error as lastError,
                created_at as createdAt
            FROM dead_letter_events
            ORDER BY datetime(created_at) DESC
            LIMIT ?
        `).all(safeLimit);
    }

    function claimPending({ limit = 50, workerId = defaultWorkerId } = {}) {
        const safeLimit = Math.max(1, Number(limit || 50));
        const rows = db.prepare(`
            SELECT
                id,
                event_id as eventId,
                tenant_id as tenantId,
                event_type as eventType,
                aggregate_type as aggregateType,
                aggregate_id as aggregateId,
                payload_json as payloadJson,
                attempts,
                status,
                worker_id as workerId,
                claimed_at as claimedAt,
                next_attempt_at as nextAttemptAt
            FROM outbox_events
            WHERE status = 'PENDING'
              AND datetime(next_attempt_at) <= datetime('now')
            ORDER BY datetime(created_at) ASC
            LIMIT ?
        `).all(safeLimit);

        const claimStmt = db.prepare(`
            UPDATE outbox_events
            SET status = 'PROCESSING',
                worker_id = ?,
                claimed_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
              AND status = 'PENDING'
              AND datetime(next_attempt_at) <= datetime('now')
        `);
        const fetchStmt = db.prepare(`
            SELECT
                id,
                event_id as eventId,
                tenant_id as tenantId,
                event_type as eventType,
                aggregate_type as aggregateType,
                aggregate_id as aggregateId,
                payload_json as payloadJson,
                attempts,
                status,
                worker_id as workerId,
                claimed_at as claimedAt,
                next_attempt_at as nextAttemptAt
            FROM outbox_events
            WHERE id = ?
            LIMIT 1
        `);

        const claimed = [];
        rows.forEach((row) => {
            const info = claimStmt.run(String(workerId || defaultWorkerId), Number(row.id));
            if (Number(info.changes || 0) > 0) {
                const claimedRow = fetchStmt.get(Number(row.id));
                if (claimedRow) claimed.push(mapOutboxRow(claimedRow));
            }
        });

        return claimed;
    }

    function markProcessed(row, workerId = defaultWorkerId) {
        db.prepare(`
            UPDATE outbox_events
            SET status = 'PROCESSED',
                worker_id = NULL,
                claimed_at = NULL,
                processed_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
              AND status = 'PROCESSING'
              AND (worker_id = ? OR worker_id IS NULL)
        `).run(Number(row.id), String(workerId || defaultWorkerId));
    }

    function markFailed(row, error, {
        workerId = defaultWorkerId,
        maxAttempts = defaultMaxAttempts
    } = {}) {
        const nextAttempts = Number(row.attempts || 0) + 1;
        const shouldDeadLetter = nextAttempts >= maxAttempts;
        if (shouldDeadLetter) {
            db.prepare(`
                INSERT INTO dead_letter_events (
                    source_event_id, event_id, tenant_id, event_type, aggregate_type, aggregate_id,
                    payload_json, attempts, last_error, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            `).run(
                Number(row.id),
                String(row.eventId || ''),
                String(row.tenantId || 'CITY_DEFAULT'),
                String(row.eventType || 'UNKNOWN'),
                String(row.aggregateType || 'SYSTEM'),
                row.aggregateId ? String(row.aggregateId) : null,
                row.payloadJson || '{}',
                nextAttempts,
                String(error || 'Unknown outbox error')
            );
            db.prepare(`
                UPDATE outbox_events
                SET status = 'DEAD',
                    attempts = ?,
                    last_error = ?,
                    worker_id = NULL,
                    claimed_at = NULL,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                  AND status = 'PROCESSING'
                  AND (worker_id = ? OR worker_id IS NULL)
            `).run(nextAttempts, String(error || 'Unknown outbox error'), Number(row.id), String(workerId || defaultWorkerId));
            return 'DEAD';
        }

        const retryAt = computeNextRetryAt(nextAttempts);
        db.prepare(`
            UPDATE outbox_events
            SET status = 'PENDING',
                attempts = ?,
                last_error = ?,
                next_attempt_at = ?,
                worker_id = NULL,
                claimed_at = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
              AND status = 'PROCESSING'
              AND (worker_id = ? OR worker_id IS NULL)
        `).run(
            nextAttempts,
            String(error || 'Unknown outbox error'),
            retryAt,
            Number(row.id),
            String(workerId || defaultWorkerId)
        );
        return 'RETRY';
    }

    function processPending({ limit = 50, handlers = {}, workerId = defaultWorkerId } = {}) {
        const rows = claimPending({ limit, workerId });
        let processed = 0;
        let failed = 0;
        let deadLettered = 0;

        rows.forEach((row) => {
            const handler = handlers[row.eventType] || handlers['*'];
            try {
                if (typeof handler === 'function') {
                    const payload = parsePayload(row.payloadJson);
                    const result = handler({
                        eventId: row.eventId,
                        tenantId: row.tenantId,
                        eventType: row.eventType,
                        aggregateType: row.aggregateType,
                        aggregateId: row.aggregateId,
                        payload
                    });
                    if (result && typeof result.then === 'function') {
                        throw new Error('Outbox handlers must be synchronous in this runtime');
                    }
                }
                markProcessed(row, workerId);
                processed++;
            } catch (e) {
                const status = markFailed(row, e.message, { workerId });
                failed++;
                if (status === 'DEAD') deadLettered++;
            }
        });

        return {
            total: rows.length,
            processed,
            failed,
            deadLettered
        };
    }

    function requeueStaleProcessing({ maxAgeMinutes = 15 } = {}) {
        const safeMinutes = Math.max(1, Number(maxAgeMinutes || 15));
        const info = db.prepare(`
            UPDATE outbox_events
            SET status = 'PENDING',
                worker_id = NULL,
                claimed_at = NULL,
                next_attempt_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
            WHERE status = 'PROCESSING'
              AND datetime(claimed_at) <= datetime('now', '-' || ? || ' minutes')
        `).run(String(safeMinutes));
        return Number(info.changes || 0);
    }

    function getStats() {
        const pending = Number(db.prepare(`SELECT COUNT(*) as c FROM outbox_events WHERE status = 'PENDING'`).get().c || 0);
        const processing = Number(db.prepare(`SELECT COUNT(*) as c FROM outbox_events WHERE status = 'PROCESSING'`).get().c || 0);
        const processed = Number(db.prepare(`SELECT COUNT(*) as c FROM outbox_events WHERE status = 'PROCESSED'`).get().c || 0);
        const dead = Number(db.prepare(`SELECT COUNT(*) as c FROM outbox_events WHERE status = 'DEAD'`).get().c || 0);
        const dlq = Number(db.prepare(`SELECT COUNT(*) as c FROM dead_letter_events`).get().c || 0);
        return { pending, processing, processed, dead, dlq };
    }

    return {
        enqueue,
        listPending,
        listDead,
        claimPending,
        processPending,
        requeueStaleProcessing,
        getStats
    };
}

module.exports = {
    createOutboxService
};
