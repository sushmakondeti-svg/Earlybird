'use strict';

function createOutboxWorkerService({
    outboxService,
    handlers = {},
    logger = console,
    pollIntervalMs = Number(process.env.EARLYBIRD_OUTBOX_POLL_MS || 5000),
    batchSize = Number(process.env.EARLYBIRD_OUTBOX_BATCH_SIZE || 50),
    staleClaimMinutes = Number(process.env.EARLYBIRD_OUTBOX_STALE_MINUTES || 15),
    workerId = String(process.env.EARLYBIRD_OUTBOX_WORKER_ID || `outbox_${process.pid}`)
}) {
    if (!outboxService || typeof outboxService.processPending !== 'function') {
        throw new Error('createOutboxWorkerService requires outboxService.processPending');
    }

    let timer = null;
    let inFlight = false;
    let startedAt = null;
    let lastRunAt = null;
    let lastResult = null;
    let lastError = null;

    function status() {
        return {
            running: Boolean(timer),
            inFlight,
            workerId,
            startedAt,
            lastRunAt,
            lastResult,
            lastError
        };
    }

    function runOnce(source = 'manual') {
        if (inFlight) {
            return {
                skipped: true,
                reason: 'busy',
                source,
                workerId
            };
        }

        inFlight = true;
        lastRunAt = new Date().toISOString();
        try {
            if (typeof outboxService.requeueStaleProcessing === 'function') {
                outboxService.requeueStaleProcessing({ maxAgeMinutes: staleClaimMinutes });
            }
            const result = outboxService.processPending({
                limit: batchSize,
                handlers,
                workerId
            });
            lastResult = {
                source,
                ...result,
                ranAt: new Date().toISOString()
            };
            lastError = null;

            if ((Number(result.processed || 0) + Number(result.failed || 0)) > 0) {
                logger.log(
                    `[OUTBOX] worker=${workerId} source=${source} total=${result.total} processed=${result.processed} failed=${result.failed} dead=${result.deadLettered}`
                );
            }

            return lastResult;
        } catch (e) {
            lastError = {
                source,
                message: e.message,
                at: new Date().toISOString()
            };
            logger.error(`[OUTBOX] worker=${workerId} source=${source} failed: ${e.message}`);
            throw e;
        } finally {
            inFlight = false;
        }
    }

    function start() {
        if (timer) return status();
        startedAt = new Date().toISOString();
        timer = setInterval(() => {
            try {
                runOnce('poll');
            } catch (_e) {
                // Run errors are captured in lastError and logged.
            }
        }, Math.max(1000, Number(pollIntervalMs || 5000)));
        if (typeof timer.unref === 'function') {
            timer.unref();
        }
        try {
            runOnce('startup');
        } catch (_e) {
            // Captured in lastError.
        }
        return status();
    }

    function stop() {
        if (timer) {
            clearInterval(timer);
            timer = null;
        }
        return status();
    }

    return {
        start,
        stop,
        runOnce,
        status
    };
}

module.exports = {
    createOutboxWorkerService
};

