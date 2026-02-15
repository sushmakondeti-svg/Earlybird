'use strict';

function registerTriggerRoutes({
    app,
    db,
    requireAdmin,
    setupTriggerScheduler,
    getTriggerSchedulerApiConfig,
    resolveTriggerJobName,
    getSchedulerStatus,
    runSchedulerNow
}) {
    if (!app || !db || typeof requireAdmin !== 'function') {
        throw new Error('registerTriggerRoutes requires app, db, and requireAdmin');
    }

    app.post('/api/triggers/setup', requireAdmin, async (req, res) => {
        try {
            res.json(await setupTriggerScheduler(req.body || {}));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/triggers/config', requireAdmin, (req, res) => {
        try {
            res.json(getTriggerSchedulerApiConfig());
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.put('/api/triggers/config', requireAdmin, async (req, res) => {
        try {
            res.json(await setupTriggerScheduler({ ...(req.body || {}), persist: true }));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/triggers/status', requireAdmin, (req, res) => {
        try {
            res.json({
                ...getSchedulerStatus(),
                config: getTriggerSchedulerApiConfig()
            });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/triggers/history', requireAdmin, (req, res) => {
        try {
            const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
            const conditions = [];
            const values = [];

            const jobInput = String(req.query.job || '').trim();
            let job = '';
            if (jobInput) {
                job = resolveTriggerJobName(jobInput);
                if (!job) {
                    return res.status(400).json({ error: 'Unknown trigger job filter' });
                }
                conditions.push('job_name = ?');
                values.push(job);
            }
            if (req.query.status) {
                conditions.push('status = ?');
                values.push(String(req.query.status).toUpperCase());
            }
            if (req.query.source) {
                conditions.push('source = ?');
                values.push(String(req.query.source));
            }

            const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
            const total = Number(
                db.prepare(`SELECT COUNT(*) as c FROM scheduler_runs ${where}`)
                    .get(...values)?.c || 0
            );
            const rows = db.prepare(`
                SELECT
                    run_id as runId,
                    job_name as jobName,
                    source,
                    status,
                    started_at as startedAt,
                    finished_at as finishedAt,
                    duration_ms as durationMs,
                    error_message as errorMessage,
                    result_json as resultJson
                FROM scheduler_runs
                ${where}
                ORDER BY datetime(started_at) DESC, id DESC
                LIMIT ?
            `).all(...values, limit);

            const runs = rows.map((r) => {
                let result = null;
                if (r.resultJson) {
                    try {
                        result = JSON.parse(r.resultJson);
                    } catch (_e) {
                        result = r.resultJson;
                    }
                }
                return {
                    runId: r.runId,
                    jobName: r.jobName,
                    source: r.source,
                    status: r.status,
                    startedAt: r.startedAt,
                    finishedAt: r.finishedAt,
                    durationMs: Number(r.durationMs || 0),
                    errorMessage: r.errorMessage || null,
                    result
                };
            });

            res.json({ total, limit, runs });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/triggers/run/:job', requireAdmin, async (req, res) => {
        try {
            const jobName = resolveTriggerJobName(req.params.job);
            if (!jobName) {
                return res.status(400).json({ error: 'Unknown trigger job' });
            }
            const result = await runSchedulerNow(jobName, 'manual_api');
            res.json({ success: true, job: jobName, result });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // Backward compatibility routes.
    app.post('/api/alerts/setup-triggers', requireAdmin, async (req, res) => {
        try {
            res.json(await setupTriggerScheduler({ ...(req.body || {}), enabled: true }));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/alerts/run-morning', requireAdmin, async (req, res) => {
        try {
            const result = await runSchedulerNow('MORNING_6AM', 'manual_api');
            res.json({ success: true, result });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/alerts/run-evening', requireAdmin, async (req, res) => {
        try {
            const result = await runSchedulerNow('EVENING_8PM', 'manual_api');
            res.json({ success: true, result });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerTriggerRoutes };
