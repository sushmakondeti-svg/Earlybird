function createMonthLockService({ db }) {
    const CONFIG_KEY = 'billing_month_locks';

    function isValidMonth(month) {
        return /^\d{4}-\d{2}$/.test(String(month || '').trim());
    }

    function normalizeMonth(input) {
        const raw = String(input || '').trim();
        if (!raw) return '';
        if (isValidMonth(raw)) return raw;
        if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw.slice(0, 7);
        return '';
    }

    function loadState() {
        const row = db.prepare('SELECT value FROM config WHERE key = ?').get(CONFIG_KEY);
        if (!row?.value) return { locks: {} };
        try {
            const parsed = JSON.parse(row.value);
            if (parsed && typeof parsed === 'object' && parsed.locks && typeof parsed.locks === 'object') {
                return parsed;
            }
        } catch (_e) {
            // Fall through to default.
        }
        return { locks: {} };
    }

    function saveState(nextState) {
        db.prepare(`
            INSERT INTO config (key, value, updated_at)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(key) DO UPDATE SET
                value = excluded.value,
                updated_at = CURRENT_TIMESTAMP
        `).run(CONFIG_KEY, JSON.stringify(nextState));
    }

    function isMonthLocked(month) {
        const normalized = normalizeMonth(month);
        if (!normalized) return false;
        const state = loadState();
        return !!state.locks?.[normalized]?.locked;
    }

    function assertMonthWritable(month, context = 'Requested month is locked') {
        const normalized = normalizeMonth(month);
        if (!normalized) {
            const err = new Error('month is required in YYYY-MM format');
            err.statusCode = 400;
            err.code = 'INVALID_MONTH';
            throw err;
        }
        if (isMonthLocked(normalized)) {
            const err = new Error(`${context}: ${normalized}`);
            err.statusCode = 409;
            err.code = 'MONTH_LOCKED';
            err.month = normalized;
            throw err;
        }
        return normalized;
    }

    function setMonthLock(month, locked, { actor, reason } = {}) {
        const normalized = normalizeMonth(month);
        if (!normalized) {
            const err = new Error('month is required in YYYY-MM format');
            err.statusCode = 400;
            err.code = 'INVALID_MONTH';
            throw err;
        }
        const state = loadState();
        if (!state.locks || typeof state.locks !== 'object') state.locks = {};
        state.locks[normalized] = {
            locked: !!locked,
            updatedAt: new Date().toISOString(),
            updatedBy: actor || null,
            reason: reason || null
        };
        saveState(state);
        return {
            month: normalized,
            locked: !!locked
        };
    }

    function listLocks() {
        const state = loadState();
        return Object.entries(state.locks || {})
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([month, info]) => ({
                month,
                locked: !!info?.locked,
                updatedAt: info?.updatedAt || null,
                updatedBy: info?.updatedBy || null,
                reason: info?.reason || null
            }));
    }

    return {
        isValidMonth,
        normalizeMonth,
        isMonthLocked,
        assertMonthWritable,
        setMonthLock,
        listLocks
    };
}

module.exports = {
    createMonthLockService
};

