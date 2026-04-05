function formatLocalDate(date) {
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return '';
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0')
    ].join('-');
}

function normalizeComparableDate(value) {
    if (value instanceof Date && Number.isFinite(value.getTime())) {
        return formatLocalDate(value);
    }
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    if (/^\d{4}\/\d{2}\/\d{2}$/.test(raw)) {
        const [y, m, d] = raw.split('/');
        return `${y}-${m}-${d}`;
    }
    if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) return raw.slice(0, 10);
    const match = raw.match(/(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : '';
}

function normalizeShift(value) {
    const raw = String(value || '').trim().toUpperCase();
    return raw || 'MORNING';
}

function normalizeRequestedShift(value) {
    const raw = String(value || '').trim().toUpperCase();
    if (!raw || raw === 'ALL' || raw === 'BOTH') return '';
    return raw;
}

function parseSchedule(raw) {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try {
        return JSON.parse(raw);
    } catch (_error) {
        return {};
    }
}

function getExpectedQty(sub, dateObj, dateStr) {
    const subStatus = String(sub.status || '').toUpperCase();

    const normalizedStartDate = normalizeComparableDate(sub.start_date || sub.startDate);
    if (normalizedStartDate && normalizedStartDate > dateStr) return 0;

    const scheduleType = String(sub.schedule_type || sub.scheduleType || 'DAILY').toUpperCase();
    if (subStatus === 'STOPPED' || subStatus === 'DELETED') return 0;
    if (subStatus === 'PAUSED' && scheduleType !== 'CUSTOM' && scheduleType !== 'DAY_BY_DAY') return 0;
    const schedule = parseSchedule(sub.schedule_json || sub.scheduleJson);
    const defaultQty = Number(sub.default_qty || sub.defaultQty) || 0;
    const dayKeys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    const dayKey = dayKeys[dateObj.getDay()];
    const oneTimeDate = normalizeComparableDate(
        schedule.oneTimeDate
        || schedule.date
        || sub.oneTimeDate
        || sub.start_date
        || sub.startDate
    );

    if (scheduleType === 'DAILY') return defaultQty;

    if (scheduleType === 'WEEKDAYS') {
        const hasScheduleMap = schedule && typeof schedule === 'object' && Object.keys(schedule).length > 0;
        if (hasScheduleMap) {
            const mapped = Number(schedule[dayKey]);
            return Number.isFinite(mapped) ? mapped : 0;
        }
        return dateObj.getDay() >= 1 && dateObj.getDay() <= 5 ? defaultQty : 0;
    }

    if (scheduleType === 'CUSTOM' || scheduleType === 'DAY_BY_DAY') {
        const rangeStart = normalizeComparableDate(schedule.startDate || sub.start_date || sub.startDate);
        const rangeEnd = normalizeComparableDate(schedule.endDate || sub.end_date || sub.endDate);
        if (scheduleType === 'CUSTOM' && rangeStart && rangeEnd) {
            if (dateStr < rangeStart || dateStr > rangeEnd) return 0;
            const rangeQty = Number(schedule.qty);
            return Number.isFinite(rangeQty) ? Math.max(0, rangeQty) : defaultQty;
        }
        if (Array.isArray(schedule.dates)) {
            return schedule.dates.includes(dateStr) ? (defaultQty || 1) : 0;
        }
        const byDate = Number(schedule[dateStr]);
        if (Number.isFinite(byDate)) return byDate;
        const byDay = Number(schedule[dayKey]);
        if (Number.isFinite(byDay)) return byDay;
        return 0;
    }

    if (scheduleType === 'ONE_TIME') {
        if (!oneTimeDate || dateStr !== oneTimeDate) return 0;
        const oneTimeQty = Number(schedule.qty);
        return Number.isFinite(oneTimeQty) ? Math.max(0, oneTimeQty) : defaultQty;
    }

    if (scheduleType === 'ONE_TIME') {
        if (!oneTimeDate || dateStr !== oneTimeDate) return 0;
        const oneTimeQty = Number(schedule.qty);
        return Number.isFinite(oneTimeQty) ? Math.max(0, oneTimeQty) : defaultQty;
    }

    return defaultQty;
}

module.exports = {
    normalizeComparableDate,
    normalizeShift,
    normalizeRequestedShift,
    parseSchedule,
    getExpectedQty
};

