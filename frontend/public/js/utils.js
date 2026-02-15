/* ═══════════════════════════════════════
   EARLYBIRD — SHARED UTILITIES
   ═══════════════════════════════════════ */

function $(id) { return document.getElementById(id); }
function esc(s) { const d = document.createElement('div'); d.textContent = s || ''; return d.innerHTML; }
function fmt(n) { return (Number(n) || 0).toLocaleString('en-IN'); }
function sn(e) { return e ? e.split('@')[0].split('.')[0] : ''; }
function toast(msg, type) {
    const d = document.createElement('div');
    d.className = 'tt ' + (type || 'in');
    d.textContent = msg;
    $('toasts').appendChild(d);
    setTimeout(() => d.remove(), 4000);
}
function confirmAction(msg, onYes) {
    if (confirm(msg)) onYes();
}

// Navigation
function navigateTo(page) {
    window.location.href = '/' + page + '.html';
}

window.$ = $;
window.esc = esc;
window.fmt = fmt;
window.sn = sn;
window.toast = toast;
window.confirmAction = confirmAction;
