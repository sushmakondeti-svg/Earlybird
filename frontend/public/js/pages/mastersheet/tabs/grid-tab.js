(function () {
    const GRID_HEADER_EMPTY_TOKEN = '__EB_EMPTY__';
    const GRID_HEADER_NUMERIC_KEYS = new Set(['qty', 'total', 'tentative', 'billed', 'unbilled', 'prev', 'paid', 'pending']);
    const GRID_HEADER_ALIGN_END_KEYS = new Set(['total', 'tentative', 'billed', 'unbilled', 'prev', 'paid', 'pending']);
    const GRID_HEADER_COLUMNS = [
        { key: 'name', label: 'Name' },
        { key: 'mobile', label: 'Mobile' },
        { key: 'area', label: 'Area' },
        { key: 'product', label: 'Product' },
        { key: 'qty', label: 'Qty' },
        { key: 'total', label: 'Total' },
        { key: 'tentative', label: 'Tentative' },
        { key: 'billed', label: 'Billed' },
        { key: 'unbilled', label: 'Unbilled' },
        { key: 'prev', label: 'Prev' },
        { key: 'paid', label: 'Paid' },
        { key: 'pending', label: 'Pending' }
    ];

    function getNode(id) {
        return document.getElementById(id);
    }

    function setRowCounter(text) {
        const node = getNode('rowCounter');
        if (!node) return;
        node.textContent = String(text || '');
    }

    function escHtml(value) {
        const text = value === null || value === undefined ? '' : String(value);
        return text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function fmtValue(value) {
        if (typeof fmt === 'function') return fmt(value);
        return String(Number(value || 0));
    }

    function ensureState() {
        if (typeof _s === 'undefined' || !_s || typeof _s !== 'object') return null;
        if (!_s.gridHeaderFilters || typeof _s.gridHeaderFilters !== 'object') _s.gridHeaderFilters = {};
        if (typeof _s.gridSortKey !== 'string') _s.gridSortKey = '';
        if (typeof _s.gridSortDir !== 'string') _s.gridSortDir = '';
        return _s;
    }

    function getDefaultQty(row) {
        return Number(
            row && row.defaultQty !== undefined
                ? row.defaultQty
                : (row && row.subscription ? row.subscription.default_qty : 0)
        ) || 0;
    }

    function getBilling(row) {
        if (typeof getGridRowCustomerBilling === 'function') return getGridRowCustomerBilling(row);
        return {
            tentative: 0,
            billed: 0,
            unbilled: 0,
            prev: 0,
            paid: 0,
            pending: 0,
            balance: 0
        };
    }

    function computeBillingTotals(rows) {
        if (typeof computeGridBillingTotals === 'function') return computeGridBillingTotals(rows);
        return {
            tentativeAmount: 0,
            billedAmount: 0,
            unbilledAmount: 0,
            prevBalance: 0,
            monthPaid: 0,
            pendingAmount: 0
        };
    }

    function normalizeStatusTrailLocal(trailValue) {
        if (typeof normalizeStatusTrail === 'function') return normalizeStatusTrail(trailValue);
        if (Array.isArray(trailValue)) return trailValue.filter(Boolean);
        const raw = String(trailValue || '').trim();
        return raw ? [raw] : [];
    }

    function buildDayMeta(day) {
        const meta = [];
        if (day && day.status) meta.push('Status: ' + day.status);
        if (day && day.lifecycleStatus) meta.push('Lifecycle: ' + day.lifecycleStatus);
        if (day && day.deliveryStatus) meta.push('Delivery: ' + day.deliveryStatus);
        if (day && day.expectedQty !== undefined) meta.push('Expected: ' + Number(day.expectedQty || 0));
        if (day && Number(day.qty || 0) > 0) meta.push('Qty: ' + Number(day.qty || 0));
        if (day && (day.ov || day.overrideStatus || day.action)) {
            meta.push('Override: ' + (day.overrideStatus || day.action || 'YES'));
            if (day.reason) meta.push('Reason: ' + day.reason);
        }
        const trail = normalizeStatusTrailLocal(day && day.statusTrail);
        if (trail.length) meta.push('Trail: ' + trail.join(' > '));
        return meta;
    }

    function getDayToken(day) {
        const marker = String(day && day.marker || '').trim().toUpperCase();
        if (!marker) return '';
        return '<span class="grid-day-token">' + escHtml(marker) + '</span>';
    }

    function getDayDisplay(day) {
        const qty = Number(day && day.qty || 0);
        const ovMarker = day && day.ov ? '<span class="ov-dot">&#x2022;</span>' : '';
        if (qty > 0) return escHtml(String(qty)) + ovMarker;
        return getDayToken(day) + ovMarker;
    }

    function getQtyOverrideInfo(row, month) {
        const dayRows = Array.isArray(row && row.days) ? row.days : [];
        if (!dayRows.length) return null;
        const today = new Date();
        const currentMonth = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0');
        const currentDay = today.getDate();
        const monthText = String(month || '').trim();
        const isCurrentMonth = monthText === currentMonth;
        const overrides = [];
        dayRows.forEach((day, index) => {
            if (!day || !day.ov) return;
            const dayNum = index + 1;
            if (isCurrentMonth && dayNum < currentDay) return;
            overrides.push({ dayNum, qty: Number(day.qty || day.expectedQty || 0) });
        });
        if (!overrides.length) {
            dayRows.forEach((day, index) => {
                if (!day || !day.ov) return;
                overrides.push({ dayNum: index + 1, qty: Number(day.qty || day.expectedQty || 0) });
            });
        }
        if (!overrides.length) return null;
        return { first: overrides[0], moreCount: Math.max(0, overrides.length - 1) };
    }

    function getQtyCellHtml(row, month) {
        const baseQty = getDefaultQty(row);
        const info = getQtyOverrideInfo(row, month);
        if (!info || !info.first) return escHtml(fmtValue(baseQty));
        const first = info.first;
        const note = String(first.dayNum) + '->' + fmtValue(first.qty) + (info.moreCount > 0 ? (' +' + info.moreCount) : '');
        const title = 'Override qty in grid for day ' + String(first.dayNum).padStart(2, '0');
        return '<span class="grid-qty-wrap"><span>' + escHtml(fmtValue(baseQty)) + '</span><span class="grid-qty-note" title="' + escHtml(title) + '">' + escHtml(note) + '</span></span>';
    }

    function getHeaderColumnValue(row, key) {
        const billing = getBilling(row);
        switch (key) {
            case 'name':
                return String(row && row.name || '').trim();
            case 'mobile':
                return String(row && row.mobile || '').trim();
            case 'area':
                return String(row && row.areaId || '').trim();
            case 'product':
                return String(row && row.productName || '').trim();
            case 'qty':
                return getDefaultQty(row);
            case 'total':
                return Number(row && row.totalQty || 0);
            case 'tentative':
                return Number(billing.tentative || 0);
            case 'billed':
                return Number(billing.billed || 0);
            case 'unbilled':
                return Number(billing.unbilled || 0);
            case 'prev':
                return Number(billing.prev || 0);
            case 'paid':
                return Number(billing.paid || 0);
            case 'pending':
                return Number(billing.pending || 0);
            default:
                return '';
        }
    }

    function normalizeFilterToken(value) {
        const raw = String(value === null || value === undefined ? '' : value).trim();
        return raw ? raw : GRID_HEADER_EMPTY_TOKEN;
    }

    function getHeaderFilterValues(key) {
        const state = ensureState();
        if (!state) return [];
        return Array.isArray(state.gridHeaderFilters[key]) ? state.gridHeaderFilters[key] : [];
    }

    function setHeaderFilterValues(key, values) {
        const state = ensureState();
        if (!state) return;
        const next = Array.from(new Set((Array.isArray(values) ? values : []).map((value) => String(value || '')))).filter(Boolean);
        if (next.length) state.gridHeaderFilters[key] = next;
        else delete state.gridHeaderFilters[key];
    }

    function filterRowsByHeader(rows, excludeKey) {
        const state = ensureState();
        const list = Array.isArray(rows) ? rows : [];
        if (!state) return list.slice();
        const filterEntries = Object.entries(state.gridHeaderFilters).filter((entry) => Array.isArray(entry[1]) && entry[1].length);
        if (!filterEntries.length) return list.slice();
        return list.filter((row) => {
            for (const [key, selectedValues] of filterEntries) {
                if (key === excludeKey) continue;
                const token = normalizeFilterToken(getHeaderColumnValue(row, key));
                if (!selectedValues.includes(token)) return false;
            }
            return true;
        });
    }

    function sortRows(rows) {
        const state = ensureState();
        const list = Array.isArray(rows) ? rows.slice() : [];
        if (!state) return list;
        const sortKey = String(state.gridSortKey || '').trim();
        const sortDir = String(state.gridSortDir || '').trim().toLowerCase();
        if (!sortKey || !sortDir) return list;
        const direction = sortDir === 'desc' ? -1 : 1;
        return list
            .map((row, index) => ({ row, index }))
            .sort((left, right) => {
                const a = getHeaderColumnValue(left.row, sortKey);
                const b = getHeaderColumnValue(right.row, sortKey);
                if (GRID_HEADER_NUMERIC_KEYS.has(sortKey)) {
                    const diff = (Number(a) || 0) - (Number(b) || 0);
                    if (diff) return diff * direction;
                } else {
                    const diff = String(a || '').localeCompare(String(b || ''), undefined, {
                        numeric: true,
                        sensitivity: 'base'
                    });
                    if (diff) return diff * direction;
                }
                return left.index - right.index;
            })
            .map((entry) => entry.row);
    }

    function getPreparedRows(data) {
        const sourceRows = Array.isArray(data && data.customers) ? data.customers : [];
        const filteredRows = filterRowsByHeader(sourceRows);
        return {
            sourceRows,
            visibleRows: sortRows(filteredRows)
        };
    }

    function getOptionLabel(token) {
        return token === GRID_HEADER_EMPTY_TOKEN ? '(Blank)' : token;
    }

    function buildHeaderOptions(rows, key) {
        const counts = new Map();
        (Array.isArray(rows) ? rows : []).forEach((row) => {
            const token = normalizeFilterToken(getHeaderColumnValue(row, key));
            counts.set(token, (counts.get(token) || 0) + 1);
        });
        return Array.from(counts.entries())
            .map(([token, count]) => ({ token, label: getOptionLabel(token), count }))
            .sort((left, right) => {
                if (left.token === GRID_HEADER_EMPTY_TOKEN) return 1;
                if (right.token === GRID_HEADER_EMPTY_TOKEN) return -1;
                if (GRID_HEADER_NUMERIC_KEYS.has(key)) return Number(left.token || 0) - Number(right.token || 0);
                return String(left.label || '').localeCompare(String(right.label || ''), undefined, {
                    numeric: true,
                    sensitivity: 'base'
                });
            });
    }

    function buildHeaderCell(label, key, sourceRows) {
        const state = ensureState();
        const menuRows = filterRowsByHeader(sourceRows, key);
        const options = buildHeaderOptions(menuRows, key);
        const selectedValues = getHeaderFilterValues(key);
        const selectedSet = new Set(selectedValues);
        const hasFilter = selectedValues.length > 0;
        const sortDir = state && state.gridSortKey === key ? String(state.gridSortDir || '') : '';
        const hasSort = !!sortDir;
        const sortUpLabel = GRID_HEADER_NUMERIC_KEYS.has(key) ? 'Low-High' : 'A-Z';
        const sortDownLabel = GRID_HEADER_NUMERIC_KEYS.has(key) ? 'High-Low' : 'Z-A';
        const summaryStyle = hasFilter || hasSort
            ? ' style="opacity:1;pointer-events:auto;border-color:rgba(112,184,255,.34);background:rgba(112,184,255,.14);color:var(--text)"'
            : '';
        let sortGlyph = '';
        if (sortDir === 'asc') sortGlyph = ' &#8593;';
        if (sortDir === 'desc') sortGlyph = ' &#8595;';

        let html = '<th class="grid-filter-th' + (hasFilter || hasSort ? ' is-active' : '') + '">';
        html += '<div class="grid-filter-head">';
        html += '<span class="grid-filter-head__label">' + escHtml(label) + sortGlyph + '</span>';
        html += '<details class="grid-header-menu' + (GRID_HEADER_ALIGN_END_KEYS.has(key) ? ' is-align-end' : '') + '">';
        html += '<summary class="grid-header-menu__trigger" aria-label="Filter ' + escHtml(label) + '"' + summaryStyle + '><span class="grid-header-menu__trigger-icon">&#9662;</span></summary>';
        html += '<div class="grid-header-menu__card" onclick="event.stopPropagation()">';
        html += '<div class="grid-header-menu__section">';
        html += '<div class="grid-header-menu__bulk">';
        html += '<button type="button" class="grid-header-menu__action' + (sortDir === 'asc' ? ' is-active' : '') + '" onclick="setGridHeaderSort(\'' + key + '\', \'asc\', this)">' + sortUpLabel + '</button>';
        html += '<button type="button" class="grid-header-menu__action' + (sortDir === 'desc' ? ' is-active' : '') + '" onclick="setGridHeaderSort(\'' + key + '\', \'desc\', this)">' + sortDownLabel + '</button>';
        html += '<button type="button" class="grid-header-menu__action' + (!hasSort ? ' is-active' : '') + '" onclick="clearGridHeaderSort(this)">No Sort</button>';
        html += '</div>';
        html += '</div>';
        html += '<div class="grid-header-menu__section">';
        html += '<input class="grid-header-menu__search" type="search" placeholder="Search options" oninput="filterGridHeaderOptionList(this)">';
        html += '<div class="grid-header-menu__bulk">';
        html += '<button type="button" class="grid-header-menu__action" onclick="setAllGridHeaderCheckboxes(this, true)">All</button>';
        html += '<button type="button" class="grid-header-menu__action" onclick="setAllGridHeaderCheckboxes(this, false)">None</button>';
        html += '<button type="button" class="grid-header-menu__action" onclick="applyGridHeaderFilter(\'' + key + '\', this)">Apply</button>';
        html += '</div>';
        html += '<div class="grid-header-menu__filter-label">Multi-select filter</div>';
        html += '<div class="grid-header-menu__options">';
        if (!options.length) {
            html += '<div class="grid-header-menu__empty">No options</div>';
        } else {
            options.forEach((option) => {
                const checked = selectedSet.has(option.token);
                html += '<label class="grid-header-menu__option-row' + (checked ? ' is-active' : '') + '" data-option-label="' + escHtml(String(option.label || '').toLowerCase()) + '">';
                html += '<input class="grid-header-menu__checkbox" type="checkbox" value="' + escHtml(option.token) + '"' + (checked ? ' checked' : '') + ' onchange="toggleGridHeaderOptionRow(this)">';
                html += '<span class="grid-header-menu__option-text">' + escHtml(option.label + ' (' + option.count + ')') + '</span>';
                html += '</label>';
            });
        }
        html += '</div>';
        html += '<div class="grid-header-menu__bulk">';
        html += '<button type="button" class="grid-header-menu__action' + (hasFilter ? ' is-active' : '') + '" onclick="clearGridHeaderFilter(\'' + key + '\', this)">Clear</button>';
        html += '<button type="button" class="grid-header-menu__action" onclick="applyGridHeaderFilter(\'' + key + '\', this)">Done</button>';
        html += '<button type="button" class="grid-header-menu__action" onclick="closeGridHeaderMenu(this)">Close</button>';
        html += '</div>';
        html += '</div>';
        html += '</details>';
        html += '</div>';
        html += '</th>';
        return html;
    }

    function updateRowCounter(visibleCount, totalCount) {
        const visible = Number(visibleCount || 0);
        const total = Number(totalCount || 0);
        setRowCounter(total > visible ? (visible + ' / ' + total + ' Records') : (visible + ' Records'));
    }

    function getSafeMobileMode(mode) {
        if (typeof normalizeMobileGridMode === 'function') return normalizeMobileGridMode(mode);
        const out = String(mode || 'ALL').toUpperCase();
        return out === 'QTY_POS' || out === 'BAL_POS' || out === 'OVERRIDE' ? out : 'ALL';
    }

    function getSafeMobileDate(month, dim) {
        if (typeof resolveMobileGridDate === 'function') return resolveMobileGridDate(month, dim);
        const safeMonth = String(month || '');
        const safeDim = Math.max(1, Number(dim || 31));
        const today = new Date().toISOString().slice(0, 10);
        let out = typeof _s !== 'undefined' && _s ? String(_s.mobileDayDate || '') : '';
        if (!out || out.slice(0, 7) !== safeMonth) {
            out = today.slice(0, 7) === safeMonth ? today : (safeMonth + '-01');
        }
        const day = Number(out.slice(8, 10));
        if (!Number.isFinite(day) || day < 1 || day > safeDim) {
            out = safeMonth + '-' + String(Math.min(Math.max(day || 1, 1), safeDim)).padStart(2, '0');
        }
        if (typeof _s !== 'undefined' && _s) _s.mobileDayDate = out;
        return out;
    }

    function getMobileVisibleRows(rows, data) {
        const dim = Number(data && data.daysInMonth || 31);
        const selectedDate = getSafeMobileDate(data && data.month, dim);
        const selectedDay = Math.max(1, Math.min(dim, Number(String(selectedDate || '').slice(8, 10)) || 1));
        const selectedIdx = selectedDay - 1;
        const state = ensureState();
        const mode = getSafeMobileMode(state ? state.mobileGridMode : 'ALL');
        return (Array.isArray(rows) ? rows : []).filter((customer) => {
            const dayRows = Array.isArray(customer && customer.days) ? customer.days : [];
            const day = dayRows[selectedIdx] || {};
            const dayQty = Number(day.qty || 0);
            if (mode === 'QTY_POS') return dayQty > 0;
            if (mode === 'BAL_POS') return Number(getBilling(customer).balance || 0) > 0;
            if (mode === 'OVERRIDE') return !!day.ov;
            return true;
        });
    }

    function rerenderCurrentGrid() {
        const state = ensureState();
        if (!state || !state.gridData || typeof window.renderGrid !== 'function') return;
        window.renderGrid(state.gridData);
        const loading = getNode('gridLoading');
        const wrap = getNode('sheetWrap');
        if (loading) loading.style.display = 'none';
        if (wrap) wrap.style.display = 'block';
    }

    function syncRowCounter() {
        const state = ensureState();
        if (!state || !state.gridData) return 0;
        const prepared = getPreparedRows(state.gridData);
        if (state.isMobile) {
            const mobileRows = getMobileVisibleRows(prepared.visibleRows, state.gridData);
            updateRowCounter(mobileRows.length, prepared.sourceRows.length);
            return mobileRows.length;
        }
        updateRowCounter(prepared.visibleRows.length, prepared.sourceRows.length);
        return prepared.visibleRows.length;
    }

    function toggleGridHeaderOptionRow(input) {
        const row = input && input.closest ? input.closest('.grid-header-menu__option-row') : null;
        if (row) row.classList.toggle('is-active', !!input.checked);
    }

    function filterGridHeaderOptionList(input) {
        const card = input && input.closest ? input.closest('.grid-header-menu__card') : null;
        if (!card) return;
        const term = String(input.value || '').trim().toLowerCase();
        card.querySelectorAll('.grid-header-menu__option-row').forEach((row) => {
            const label = String(row.getAttribute('data-option-label') || '').toLowerCase();
            row.style.display = !term || label.includes(term) ? '' : 'none';
        });
    }

    function setAllGridHeaderCheckboxes(source, checked) {
        const card = source && source.closest ? source.closest('.grid-header-menu__card') : null;
        if (!card) return;
        card.querySelectorAll('.grid-header-menu__option-row').forEach((row) => {
            if (row.style.display === 'none') return;
            const checkbox = row.querySelector('.grid-header-menu__checkbox');
            if (!checkbox) return;
            checkbox.checked = !!checked;
            row.classList.toggle('is-active', !!checked);
        });
    }

    function closeGridHeaderMenu(source) {
        const menu = source && source.closest ? source.closest('.grid-header-menu') : null;
        if (menu) menu.open = false;
    }

    function applyGridHeaderFilter(key, source) {
        const card = source && source.closest ? source.closest('.grid-header-menu__card') : null;
        if (!card) return;
        const values = Array.from(card.querySelectorAll('.grid-header-menu__checkbox:checked')).map((checkbox) => checkbox.value);
        setHeaderFilterValues(key, values);
        closeGridHeaderMenu(source);
        rerenderCurrentGrid();
    }

    function clearGridHeaderFilter(key, source) {
        setHeaderFilterValues(key, []);
        closeGridHeaderMenu(source);
        rerenderCurrentGrid();
    }

    function setGridHeaderSort(key, dir, source) {
        const state = ensureState();
        if (!state) return;
        const normalized = dir === 'desc' ? 'desc' : 'asc';
        if (state.gridSortKey === key && state.gridSortDir === normalized) {
            state.gridSortKey = '';
            state.gridSortDir = '';
        } else {
            state.gridSortKey = key;
            state.gridSortDir = normalized;
        }
        closeGridHeaderMenu(source);
        rerenderCurrentGrid();
    }

    function clearGridHeaderSort(source) {
        const state = ensureState();
        if (!state) return;
        state.gridSortKey = '';
        state.gridSortDir = '';
        closeGridHeaderMenu(source);
        rerenderCurrentGrid();
    }

    function buildDesktopGridHtml(data, sourceRows, visibleRows) {
        const dim = Number(data && data.daysInMonth || 0);
        const today = new Date().getDate();
        const curMonth = new Date().getFullYear() + '-' + String(new Date().getMonth() + 1).padStart(2, '0');
        const isCurrentMonth = String(data && data.month || '') === curMonth;
        const customerBillingTotals = computeBillingTotals(visibleRows);
        const dayTotals = Array.from({ length: dim }, () => 0);
        let sumTotalQty = 0;
        let html = '<table class="sheet monitor-grid"><thead><tr>';
        html += '<th>#</th>';
        GRID_HEADER_COLUMNS.slice(0, 5).forEach((column) => {
            html += buildHeaderCell(column.label, column.key, sourceRows);
        });
        for (let dayNum = 1; dayNum <= dim; dayNum += 1) {
            const dt = new Date(String(data.month || '') + '-' + String(dayNum).padStart(2, '0'));
            const isSun = dt.getDay() === 0;
            const isToday = isCurrentMonth && dayNum === today;
            html += '<th class="day-hdr day-col' + (isToday ? ' current-day-col today' : '') + (isSun ? ' sun' : '') + '">' + dayNum + '</th>';
        }
        GRID_HEADER_COLUMNS.slice(5).forEach((column) => {
            html += buildHeaderCell(column.label, column.key, sourceRows);
        });
        html += '<th>Actions</th>';
        html += '</tr></thead><tbody>';

        if (!visibleRows.length) {
            html += '<tr><td colspan="' + (dim + 14) + '" style="text-align:center;padding:20px;color:var(--muted)">No rows match the selected filters.</td></tr>';
        }

        visibleRows.forEach((customer, index) => {
            const rowNum = index + 1;
            const statusRaw = String(customer && customer.status || '').toUpperCase();
            const statusClass = statusRaw === 'ACTIVE' ? 'st-a' : statusRaw === 'PAUSED' ? 'st-p' : 'st-s';
            const trustScore = customer && customer.trustScore !== null && customer.trustScore !== undefined && customer.trustScore !== ''
                ? Number(customer.trustScore)
                : null;
            const trustBucket = String(customer && customer.trustBucket || '');
            const trustClass = trustBucket === 'LOW_RISK'
                ? 'trust-low'
                : trustBucket === 'MEDIUM_RISK'
                    ? 'trust-medium'
                    : trustBucket === 'HIGH_RISK'
                        ? 'trust-high'
                        : trustBucket === 'CRITICAL'
                            ? 'trust-critical'
                            : '';
            const trustBadge = trustScore === null
                ? ''
                : (' <span class="trust-badge ' + trustClass + '" title="Trust Score ' + trustScore + '">' + trustScore + '</span>');
            const customerId = String(customer && customer.customerId || '').trim();
            const customerName = String(customer && (customer.name || customer.customerId) || '').trim();
            const safeCustomerId = customerId.replace(/'/g, "\\'");
            const safeCustomerName = customerName.replace(/'/g, "\\'");
            const safeProductId = String(customer && customer.productId || '').replace(/'/g, "\\'");
            const safeSubscriptionId = String(customer && (customer.subscriptionId || customer.subscriptionPk) || '').replace(/'/g, "\\'");
            const billing = getBilling(customer);
            const paymentTarget = Math.max(0, Number(billing.pending || billing.balance || 0) || 0);
            const safeMonth = String(data && data.month || '').replace(/'/g, "\\'");
            const pendingClass = Number(billing.pending || 0) > 0 ? 'bal-pos' : 'bal-zero';
            const dayRows = Array.isArray(customer && customer.days) ? customer.days : [];
            html += '<tr>';
            html += '<td style="font-size:10px;color:var(--muted)">' + rowNum + '</td>';
            html += '<td class="name" style="cursor:pointer" onclick="openDetail(\'' + safeCustomerId + '\')">' + escHtml(customer && customer.name || '') + ' <span class="st ' + statusClass + '">' + escHtml((statusRaw || ' ')[0]) + '</span>' + trustBadge + '</td>';
            html += '<td>' + escHtml(customer && customer.mobile || '') + '</td>';
            html += '<td style="font-size:10px">' + escHtml(customer && customer.areaId || '') + '</td>';
            html += '<td style="font-size:10px">' + escHtml(customer && customer.productName || '') + '</td>';
            html += '<td class="num">' + getQtyCellHtml(customer, data && data.month) + '</td>';

            for (let dayNum = 1; dayNum <= dim; dayNum += 1) {
                const day = dayRows[dayNum - 1] || {};
                const qty = Number(day.qty || 0);
                dayTotals[dayNum - 1] += qty;
                let cellClass = 'dc';
                if (qty === 0) cellClass += ' z';
                else cellClass += ' v';
                if (day.marker) cellClass += ' s0';
                if (day.ov) cellClass += ' ov';
                if (day.status === 'EXPECTED' || day.status === 'AUTO') cellClass += ' fu';
                const meta = buildDayMeta(day);
                const titleAttr = meta.length ? ' title="' + escHtml(meta.join(' | ')) + '"' : '';
                html += '<td class="day-col' + ((isCurrentMonth && dayNum === today) ? ' current-day-col' : '') + ' ' + cellClass + ' editable"' + titleAttr + ' onclick="editCell(this, \'' + safeCustomerId + '\', \'' + safeProductId + '\', \'' + safeSubscriptionId + '\', ' + dayNum + ')">' + getDayDisplay(day) + '</td>';
            }

            sumTotalQty += Number(customer && customer.totalQty || 0);
            html += '<td class="num" style="font-weight:700">' + Number(customer && customer.totalQty || 0) + '</td>';
            html += '<td class="num bill-col">Rs ' + fmtValue(billing.tentative) + '</td>';
            html += '<td class="num">Rs ' + fmtValue(billing.billed) + '</td>';
            html += '<td class="num">Rs ' + fmtValue(billing.unbilled) + '</td>';
            html += '<td class="num">' + fmtValue(billing.prev) + '</td>';
            html += '<td class="num" style="color:var(--ok);cursor:pointer" onclick="if(window.openGridPaymentActionMenu){window.openGridPaymentActionMenu(\'' + safeCustomerId + '\',\'' + safeCustomerName + '\',' + paymentTarget + ',\'' + safeMonth + '\')}else if(window.openPayModal){window.openPayModal(\'' + safeCustomerId + '\',' + paymentTarget + ',\'' + safeMonth + '\')}">' + fmtValue(billing.paid) + '</td>';
            html += '<td class="num ' + pendingClass + '" style="cursor:pointer" onclick="if(window.openGridPaymentActionMenu){window.openGridPaymentActionMenu(\'' + safeCustomerId + '\',\'' + safeCustomerName + '\',' + paymentTarget + ',\'' + safeMonth + '\')}else if(window.openPayModal){window.openPayModal(\'' + safeCustomerId + '\',' + paymentTarget + ',\'' + safeMonth + '\')}">' + fmtValue(billing.pending) + '</td>';
            if (typeof window.buildGridPaymentActionButtons === 'function') {
                html += '<td style="white-space:nowrap">' + window.buildGridPaymentActionButtons(customerId, customerName, paymentTarget, data && data.month || '') + '</td>';
            } else {
                html += '<td><button class="tb-btn" onclick="if(window.openPayModal){window.openPayModal(\'' + safeCustomerId + '\',' + paymentTarget + ',\'' + safeMonth + '\')}">Payment</button></td>';
            }
            html += '</tr>';
        });

        if (visibleRows.length) {
            html += '<tr class="grid-summary-row">';
            html += '<td colspan="6"><b>Filtered Totals</b> (' + visibleRows.length + ' rows)</td>';
            for (let dayNum = 1; dayNum <= dim; dayNum += 1) {
                html += '<td class="num day-col' + ((isCurrentMonth && dayNum === today) ? ' current-day-col' : '') + '">' + fmtValue(dayTotals[dayNum - 1]) + '</td>';
            }
            html += '<td class="num"><b>' + fmtValue(sumTotalQty) + '</b></td>';
            html += '<td class="num bill-col"><b>Rs ' + fmtValue(customerBillingTotals.tentativeAmount) + '</b></td>';
            html += '<td class="num"><b>Rs ' + fmtValue(customerBillingTotals.billedAmount) + '</b></td>';
            html += '<td class="num"><b>Rs ' + fmtValue(customerBillingTotals.unbilledAmount) + '</b></td>';
            html += '<td class="num"><b>' + fmtValue(customerBillingTotals.prevBalance) + '</b></td>';
            html += '<td class="num" style="color:var(--ok)"><b>' + fmtValue(customerBillingTotals.monthPaid) + '</b></td>';
            html += '<td class="num ' + (Number(customerBillingTotals.pendingAmount || 0) > 0 ? 'bal-pos' : 'bal-zero') + '"><b>' + fmtValue(customerBillingTotals.pendingAmount) + '</b></td>';
            html += '<td></td>';
            html += '</tr>';
        }

        html += '</tbody></table>';
        return html;
    }
    function bootstrapExistingGrid(attempt) {
        const tries = Number(attempt || 0);
        const state = ensureState();
        if (state && state.gridData) {
            rerenderCurrentGrid();
            return;
        }
        if (tries >= 40) return;
        window.setTimeout(function () {
            bootstrapExistingGrid(tries + 1);
        }, 250);
    }

    function install() {
        if (install.done) return;
        if (typeof window.renderGrid !== 'function' || typeof window.renderGridMobile !== 'function' || typeof window.loadGrid !== 'function') {
            window.setTimeout(install, 120);
            return;
        }
        install.done = true;

        const originalRenderGridMobile = window.renderGridMobile;
        const originalLoadGrid = window.loadGrid;

        window.filterGridHeaderOptionList = filterGridHeaderOptionList;
        window.setAllGridHeaderCheckboxes = setAllGridHeaderCheckboxes;
        window.closeGridHeaderMenu = closeGridHeaderMenu;
        window.toggleGridHeaderOptionRow = toggleGridHeaderOptionRow;
        window.applyGridHeaderFilter = applyGridHeaderFilter;
        window.clearGridHeaderFilter = clearGridHeaderFilter;
        window.setGridHeaderSort = setGridHeaderSort;
        window.clearGridHeaderSort = clearGridHeaderSort;

        window.renderGrid = function renderGridEnhanced(data) {
            if (typeof updateMobileUiFlag === 'function') updateMobileUiFlag();
            const state = ensureState();
            const prepared = getPreparedRows(data);
            const wrap = getNode('sheetWrap');
            if (!wrap) return 0;

            if (state && state.isMobile) {
                const mobileData = Object.assign({}, data || {}, { customers: prepared.visibleRows });
                const visibleRows = getMobileVisibleRows(prepared.visibleRows, data || {});
                const result = originalRenderGridMobile.call(this, mobileData);
                updateRowCounter(visibleRows.length, prepared.sourceRows.length);
                return result;
            }

            wrap.classList.remove('mobile-cards');
            wrap.innerHTML = buildDesktopGridHtml(data || {}, prepared.sourceRows, prepared.visibleRows);
            if (typeof applyDayColumnVisibility === 'function') applyDayColumnVisibility();
            updateRowCounter(prepared.visibleRows.length, prepared.sourceRows.length);
            return prepared.visibleRows.length;
        };

        window.renderGridMobile = function renderGridMobileEnhanced(data) {
            const prepared = getPreparedRows(data);
            const mobileData = Object.assign({}, data || {}, { customers: prepared.visibleRows });
            const visibleRows = getMobileVisibleRows(prepared.visibleRows, data || {});
            const result = originalRenderGridMobile.call(this, mobileData);
            updateRowCounter(visibleRows.length, prepared.sourceRows.length);
            return result;
        };

        window.loadGrid = async function loadGridEnhanced() {
            const result = await originalLoadGrid.apply(this, arguments);
            syncRowCounter();
            return result;
        };

        window.EarlyBirdMastersheetGridTab = Object.assign(window.EarlyBirdMastersheetGridTab || {}, {
            setRowCounter,
            rerenderCurrentGrid,
            syncRowCounter
        });

        bootstrapExistingGrid(0);
    }

    install();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', install, { once: true });
    }
})();



