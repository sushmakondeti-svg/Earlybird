/* ═══════════════════════════════════════
   DATE & HELPER UTILITIES
   ═══════════════════════════════════════ */

function todayISO() {
    return new Date().toISOString().slice(0, 10);
}

function currentMonth() {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
}

function daysInMonth(year, month) {
    return new Date(year, month, 0).getDate();
}

function formatDate(d) {
    if (!d) return "";
    if (d instanceof Date) return d.toISOString().slice(0, 10);
    if (typeof d === "string") return d.slice(0, 10);
    return "";
}

function generateId(prefix) {
    const ts = Date.now().toString(36);
    const rand = Math.random().toString(36).substring(2, 8);
    return (prefix || "ID") + "_" + ts + rand;
}

function paginate(array, page, pageSize) {
    page = Math.max(1, page || 1);
    pageSize = Math.min(200, Math.max(1, pageSize || 50));
    const start = (page - 1) * pageSize;
    return {
        items: array.slice(start, start + pageSize),
        total: array.length,
        page,
        pageSize,
        totalPages: Math.ceil(array.length / pageSize),
    };
}

module.exports = { todayISO, currentMonth, daysInMonth, formatDate, generateId, paginate };
