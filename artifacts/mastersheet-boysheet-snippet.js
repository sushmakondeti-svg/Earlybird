                    await navigator.clipboard.writeText(text);
                    toast('Delivery list copied for WhatsApp', 'ok');
                    return;
                }
            } catch (_e) {
                // fall through
            }
            prompt('Copy delivery list text', text);
        }

        function trackBuildBoySheetGroups(rows) {
            const safeRows = Array.isArray(rows) ? rows : [];
            const groups = new Map();
            safeRows.forEach((row) => {
                const key = String(row?.assignedDeliveryName || row?.assignedDeliveryUser || 'UNASSIGNED').trim() || 'UNASSIGNED';
                if (!groups.has(key)) {
                    groups.set(key, {
                        boyName: key,
                        totalQty: 0,
                        totalRows: 0,
                        pending: 0,
                        done: 0,
                        skipped: 0,
                        rows: []
                    });
                }
                const group = groups.get(key);
                const qty = Number(row?.qty || 0) || 0;
                const status = String(row?.status || 'PENDING').toUpperCase();
                group.totalRows += 1;
                if (status !== 'SKIPPED') group.totalQty += qty;
                if (status === 'DONE') group.done += 1;
                else if (status === 'SKIPPED') group.skipped += 1;
                else group.pending += 1;
                group.rows.push(row);
            });
            return Array.from(groups.values())
                .sort((a, b) => a.boyName.localeCompare(b.boyName))
                .map((group) => {
                    group.rows.sort((a, b) => {
                        const areaA = String(a?.areaName || a?.areaId || '').toLowerCase();
                        const areaB = String(b?.areaName || b?.areaId || '').toLowerCase();
                        if (areaA !== areaB) return areaA.localeCompare(areaB);
                        const shiftA = String(a?.shift || '').toLowerCase();
                        const shiftB = String(b?.shift || '').toLowerCase();
                        if (shiftA !== shiftB) return shiftA.localeCompare(shiftB);
                        return String(a?.customerName || a?.customerId || '').localeCompare(String(b?.customerName || b?.customerId || ''));
                    });
                    return group;
                });
        }

        function trackBuildBoySheetText(rows) {
            const groups = trackBuildBoySheetGroups(rows);
            const dateValue = String(($('trackDate') && $('trackDate').value) || new Date().toISOString().slice(0, 10));
            const shiftValue = String(($('trackShift') && $('trackShift').value) || 'ALL');
            const lines = [];
            lines.push('EarlyBird Delivery Boy Sheets');
            lines.push('Date: ' + dateValue + ' | Shift: ' + shiftValue);
            lines.push('');
            groups.forEach((group) => {
                lines.push('Delivery Boy: ' + group.boyName);
                lines.push('Customers: ' + group.totalRows + ' | Total Qty: ' + fmt(group.totalQty) + ' | Pending: ' + group.pending + ' | Done: ' + group.done);
                group.rows.forEach((row, idx) => {
                    const status = String(row?.status || 'PENDING').toUpperCase();
                    const parts = [
                        (idx + 1) + '. ' + String(row?.customerName || row?.customerId || '-'),
                        'Qty ' + fmt(Number(row?.qty || 0) || 0),
                        String(row?.areaName || row?.areaId || '-'),
                        String(row?.mobile || '-'),
                        String(row?.address || '-'),
                        String(row?.productName || row?.productId || '-'),
                        status
                    ];
                    lines.push(parts.join(' | '));
                });
                lines.push('');
            });
            return lines.join('\n').trim();
        }

        async function trackCopyBoySheets() {
            const rows = Array.isArray(_s.trackRows) ? _s.trackRows : [];
            if (!rows.length) {
                toast('No delivery rows to share', 'wa');
                return;
            }
            const text = trackBuildBoySheetText(rows);
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(text);
                    toast('Delivery-boy lists copied', 'ok');
                    return;
                }
            } catch (_e) {
                // fall through
            }
            prompt('Copy delivery-boy lists', text);
        }

        function trackPrintDeliverySheets() {
            const rows = Array.isArray(_s.trackRows) ? _s.trackRows : [];
            if (!rows.length) {
                toast('No delivery rows to print', 'wa');
                return;
            }
            const groups = trackBuildBoySheetGroups(rows);
            const dateValue = String(($('trackDate') && $('trackDate').value) || new Date().toISOString().slice(0, 10));
            const shiftValue = String(($('trackShift') && $('trackShift').value) || 'ALL');
            const escHtml = (value) => String(value === null || value === undefined ? '' : value)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
            const sections = groups.map((group) => {
                const body = group.rows.map((row, idx) => {
                    const status = String(row?.status || 'PENDING').toUpperCase();
                    return '<tr>'
                        + '<td>' + (idx + 1) + '</td>'
                        + '<td><strong>' + escHtml(row?.customerName || row?.customerId || '-') + '</strong><div class="sheet-sub">' + escHtml(row?.customerId || '-') + '</div></td>'
                        + '<td>' + fmt(Number(row?.qty || 0) || 0) + '</td>'
                        + '<td>' + escHtml(row?.address || '-') + '</td>'
                        + '<td>' + escHtml(row?.mobile || '-') + '</td>'
                        + '<td>' + escHtml(row?.productName || row?.productId || '-') + '</td>'
                        + '<td>' + escHtml(row?.areaName || row?.areaId || '-') + '</td>'
                        + '<td>' + escHtml(status) + '</td>'
                        + '</tr>';
                }).join('');
                return '<section class="sheet-page">'
                    + '<div class="sheet-head">'
                    + '<div><div class="sheet-title">Delivery List</div><div class="sheet-meta">Date: ' + escHtml(dateValue) + ' | Shift: ' + escHtml(shiftValue) + '</div></div>'
                    + '<div class="sheet-boy">' + escHtml(group.boyName) + '</div>'
                    + '</div>'
                    + '<div class="sheet-kpis">'
                    + '<div class="sheet-kpi"><span>Customers</span><strong>' + group.totalRows + '</strong></div>'
                    + '<div class="sheet-kpi"><span>Total Qty</span><strong>' + fmt(group.totalQty) + '</strong></div>'
                    + '<div class="sheet-kpi"><span>Pending</span><strong>' + group.pending + '</strong></div>'
                    + '<div class="sheet-kpi"><span>Done</span><strong>' + group.done + '</strong></div>'
                    + '</div>'
                    + '<table class="sheet-table"><thead><tr><th>#</th><th>Name</th><th>Qty</th><th>Address</th><th>Mobile</th><th>Product</th><th>Area</th><th>Status</th></tr></thead><tbody>' + body + '</tbody></table>'
                    + '</section>';
            }).join('');
            const html = '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Delivery Boy Sheets</title><style>'
                + 'body{font-family:Arial,sans-serif;margin:0;padding:24px;background:#f8fafc;color:#0f172a}'
                + '.sheet-page{background:#fff;border:1px solid #cbd5e1;border-radius:14px;padding:20px;margin:0 auto 24px;max-width:1100px;page-break-after:always;box-shadow:0 10px 30px rgba(15,23,42,.08)}'
                + '.sheet-page:last-child{page-break-after:auto}'
                + '.sheet-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:16px}'
                + '.sheet-title{font-size:24px;font-weight:700}'
                + '.sheet-meta{font-size:13px;color:#475569;margin-top:4px}'
                + '.sheet-boy{font-size:20px;font-weight:700;background:#dbeafe;color:#1d4ed8;padding:10px 14px;border-radius:12px}'
                + '.sheet-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:16px}'
                + '.sheet-kpi{background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:10px 12px}'
                + '.sheet-kpi span{display:block;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:.04em}'
                + '.sheet-kpi strong{display:block;font-size:20px;margin-top:4px}'
                + '.sheet-table{width:100%;border-collapse:collapse;font-size:13px}'
                + '.sheet-table th,.sheet-table td{border:1px solid #cbd5e1;padding:8px 10px;text-align:left;vertical-align:top}'
                + '.sheet-table th{background:#e2e8f0;font-size:12px;text-transform:uppercase;letter-spacing:.03em}'
                + '.sheet-sub{font-size:11px;color:#64748b;margin-top:2px}'
                + '@media print{body{background:#fff;padding:0}.sheet-page{box-shadow:none;border:0;border-radius:0;margin:0;max-width:none;padding:12mm}}'
                + '</style></head><body>' + sections + '<script>window.onload=function(){setTimeout(function(){window.print();},150);};<\/script></body></html>';
            const win = window.open('', '_blank', 'noopener,noreferrer');
            if (!win) {
                toast('Popup blocked. Allow popups to print delivery sheets', 'wa');
                return;
            }