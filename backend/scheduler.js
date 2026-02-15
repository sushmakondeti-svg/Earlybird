let cronLib = null;
try {
    cronLib = require('node-cron');
} catch (_) {
    cronLib = null;
}

const DEFAULT_TRIGGER_TIMEZONE = process.env.TRIGGER_TIMEZONE || process.env.APP_TIMEZONE || 'Asia/Kolkata';

const DEFAULT_TRIGGER_SCHEDULES = Object.freeze({
    MORNING_6AM: '0 6 * * *',
    MID_MORNING_8AM: '0 8 * * *',
    EVENING_8PM: '0 20 * * *',
    MONTHLY_1ST: '0 10 1 * *',
    AUTO_BACKUP_2AM: '0 2 * * *'
});

function makeJobState(name, schedule, timezone) {
    return {
        name,
        schedule,
        timezone,
        running: false,
        runCount: 0,
        successCount: 0,
        failureCount: 0,
        lastSource: null,
        lastRunAt: null,
        lastSuccessAt: null,
        lastFailureAt: null,
        lastDurationMs: null,
        lastError: null,
        lastResult: null
    };
}

function parseCronField(token, min, max) {
    if (token === '*') {
        return { any: true, values: null };
    }

    if (!/^\d+$/.test(token)) return null;
    const value = Number(token);
    if (!Number.isInteger(value) || value < min || value > max) return null;

    return { any: false, values: new Set([value]) };
}

function parseCronExpression(expr) {
    const parts = String(expr || '').trim().split(/\s+/);
    if (parts.length !== 5) return null;

    const minute = parseCronField(parts[0], 0, 59);
    const hour = parseCronField(parts[1], 0, 23);
    const dayOfMonth = parseCronField(parts[2], 1, 31);
    const month = parseCronField(parts[3], 1, 12);
    const dayOfWeek = parseCronField(parts[4], 0, 6);

    if (!minute || !hour || !dayOfMonth || !month || !dayOfWeek) return null;

    return { minute, hour, dayOfMonth, month, dayOfWeek };
}

function getDatePartsInTimezone(date, timezone) {
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        weekday: 'short',
        hour12: false
    });
    const parts = formatter.formatToParts(date);
    const map = {};
    parts.forEach((part) => {
        if (part.type !== 'literal') map[part.type] = part.value;
    });
    const weekdayMap = {
        Sun: 0,
        Mon: 1,
        Tue: 2,
        Wed: 3,
        Thu: 4,
        Fri: 5,
        Sat: 6
    };

    return {
        year: Number(map.year),
        month: Number(map.month),
        day: Number(map.day),
        hour: Number(map.hour),
        minute: Number(map.minute),
        dayOfWeek: weekdayMap[map.weekday] ?? -1
    };
}

function cronFieldMatches(field, value) {
    return field.any || field.values.has(value);
}

function expressionMatches(expression, now, timezone) {
    const parsed = parseCronExpression(expression);
    if (!parsed) return false;
    const d = getDatePartsInTimezone(now, timezone);

    return (
        cronFieldMatches(parsed.minute, d.minute) &&
        cronFieldMatches(parsed.hour, d.hour) &&
        cronFieldMatches(parsed.dayOfMonth, d.day) &&
        cronFieldMatches(parsed.month, d.month) &&
        cronFieldMatches(parsed.dayOfWeek, d.dayOfWeek)
    );
}

function fallbackValidate(expression) {
    return Boolean(parseCronExpression(expression));
}

function fallbackSchedule(expression, callback, { timezone }) {
    let intervalRef = null;
    let lastRunKey = null;

    const tick = () => {
        const now = new Date();
        if (!expressionMatches(expression, now, timezone)) return;

        const d = getDatePartsInTimezone(now, timezone);
        const minuteKey = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')} ${String(d.hour).padStart(2, '0')}:${String(d.minute).padStart(2, '0')}`;
        if (minuteKey === lastRunKey) return;
        lastRunKey = minuteKey;
        callback();
    };

    const start = () => {
        if (intervalRef) return;
        intervalRef = setInterval(tick, 1000 * 20);
        tick();
    };
    const stop = () => {
        if (!intervalRef) return;
        clearInterval(intervalRef);
        intervalRef = null;
    };
    const destroy = () => stop();

    start();
    return { start, stop, destroy };
}

function cronValidate(expression) {
    if (cronLib && typeof cronLib.validate === 'function') {
        return cronLib.validate(expression);
    }
    return fallbackValidate(expression);
}

function cronSchedule(expression, callback, { timezone }) {
    if (cronLib && typeof cronLib.schedule === 'function') {
        return cronLib.schedule(expression, callback, { timezone });
    }
    return fallbackSchedule(expression, callback, { timezone });
}

function isValidCronExpression(expression) {
    return cronValidate(expression);
}

function createScheduler({
    handlers = {},
    schedules = DEFAULT_TRIGGER_SCHEDULES,
    timezone = DEFAULT_TRIGGER_TIMEZONE,
    logger = console,
    hooks = {}
} = {}) {
    const tasks = new Map();
    const states = new Map();

    let started = false;
    let startedAt = null;

    function ensureHandler(name) {
        const fn = handlers[name];
        if (typeof fn !== 'function') {
            throw new Error(`Scheduler handler missing for ${name}`);
        }
        return fn;
    }

    function ensureState(name) {
        if (!states.has(name)) {
            const schedule = schedules[name];
            states.set(name, makeJobState(name, schedule || null, timezone));
        }
        return states.get(name);
    }

    function runHook(name, payload) {
        const fn = hooks[name];
        if (typeof fn !== 'function') return;
        try {
            fn(payload);
        } catch (err) {
            const msg = err && err.message ? err.message : String(err);
            logger.error(`[SCHEDULER] hook ${name} failed: ${msg}`);
        }
    }

    async function execute(name, source = 'manual') {
        const handler = ensureHandler(name);
        const state = ensureState(name);

        if (state.running) {
            const skipped = {
                ok: false,
                skipped: true,
                reason: 'already_running',
                name
            };
            runHook('onSkipped', {
                name,
                source,
                at: new Date().toISOString(),
                reason: 'already_running',
                state: { ...state }
            });
            return skipped;
        }

        const startedTs = Date.now();
        const runToken = `${name}:${startedTs}:${state.runCount + 1}`;
        const startedAtIso = new Date(startedTs).toISOString();
        state.running = true;
        state.runCount += 1;
        state.lastSource = source;
        state.lastRunAt = startedAtIso;
        state.lastError = null;
        runHook('onStart', {
            runToken,
            name,
            source,
            startedAt: startedAtIso,
            state: { ...state }
        });

        try {
            const result = await Promise.resolve(handler({
                name,
                source,
                runToken,
                startedAt: startedAtIso
            }));
            state.successCount += 1;
            const finishedAtIso = new Date().toISOString();
            state.lastSuccessAt = finishedAtIso;
            state.lastDurationMs = Date.now() - startedTs;
            state.lastResult = result || null;
            logger.log(`[SCHEDULER] ${name} completed in ${state.lastDurationMs}ms`);
            runHook('onSuccess', {
                runToken,
                name,
                source,
                startedAt: startedAtIso,
                finishedAt: finishedAtIso,
                durationMs: state.lastDurationMs,
                result: state.lastResult,
                state: { ...state }
            });
            return {
                ok: true,
                name,
                source,
                durationMs: state.lastDurationMs,
                result: state.lastResult
            };
        } catch (err) {
            state.failureCount += 1;
            const finishedAtIso = new Date().toISOString();
            state.lastFailureAt = finishedAtIso;
            state.lastDurationMs = Date.now() - startedTs;
            state.lastError = err && err.message ? String(err.message) : String(err);
            state.lastResult = null;
            logger.error(`[SCHEDULER] ${name} failed: ${state.lastError}`);
            runHook('onFailure', {
                runToken,
                name,
                source,
                startedAt: startedAtIso,
                finishedAt: finishedAtIso,
                durationMs: state.lastDurationMs,
                error: state.lastError,
                state: { ...state }
            });
            throw err;
        } finally {
            state.running = false;
        }
    }

    function scheduleAll() {
        Object.entries(schedules).forEach(([name, expression]) => {
            if (!cronValidate(expression)) {
                throw new Error(`Invalid cron expression for ${name}: ${expression}`);
            }
            ensureHandler(name);
            ensureState(name);

            const task = cronSchedule(expression, () => {
                execute(name, 'cron').catch(() => { });
            }, { timezone });

            tasks.set(name, task);
        });
    }

    function start() {
        if (started) return status();
        scheduleAll();
        started = true;
        startedAt = new Date().toISOString();
        return status();
    }

    function stop() {
        tasks.forEach((task) => {
            try { task.stop(); } catch (_) { }
            try {
                if (typeof task.destroy === 'function') task.destroy();
            } catch (_) { }
        });
        tasks.clear();
        started = false;
        return status();
    }

    function status() {
        const jobs = Object.keys(schedules).map((name) => {
            const state = ensureState(name);
            return { ...state };
        });
        return {
            enabled: started,
            timezone,
            startedAt,
            jobCount: jobs.length,
            jobs
        };
    }

    return {
        start,
        stop,
        status,
        runNow: execute
    };
}

module.exports = {
    createScheduler,
    DEFAULT_TRIGGER_TIMEZONE,
    DEFAULT_TRIGGER_SCHEDULES,
    isValidCronExpression
};
