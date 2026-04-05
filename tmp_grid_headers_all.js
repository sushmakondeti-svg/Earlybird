const fs = require('fs');
function write(file, transform) {
  const original = fs.readFileSync(file, 'utf8');
  const updated = transform(original.replace(/\r\n/g, '\n'));
  if (updated === original.replace(/\r\n/g, '\n')) throw new Error('No change for ' + file);
  fs.writeFileSync(file, updated, 'utf8');
}
write('frontend/public/js/pages/mastersheet/state.js', (text) => {
  text = text.replace("            gridParticularFilter: '',\n", "            gridParticularFilter: '',\n            gridProductFilter: '',\n            gridNameFilter: '',\n            gridMobileFilter: '',\n");
  text = text.replace("            gridBillingSort: '',\n", "            gridBillingSort: '',\n            gridSortKey: '',\n            gridSortDir: '',\n");
  return text;
});
write('frontend/public/mastersheet.html', (text) => {
  text = text.replace("page: 1, pageSize: 2000, gridData: null, role: null, gridParticularFilter: '', gridAreaFilter: '', gridDeliveryBoyFilter: '', gridMarketingBoyFilter: '', gridParticularSort: '', gridBillingSort: '', gridHideZeroBlankBilling: false,",
    "page: 1, pageSize: 2000, gridData: null, role: null, gridParticularFilter: '', gridProductFilter: '', gridNameFilter: '', gridMobileFilter: '', gridAreaFilter: '', gridDeliveryBoyFilter: '', gridMarketingBoyFilter: '', gridParticularSort: '', gridBillingSort: '', gridSortKey: '', gridSortDir: '', gridHideZeroBlankBilling: false,");
  text = text.replace(/\n\s*function normalizeGridFilterToken\(value\) \{[\s\S]*?\n\s*function renderGrid\(data\) \{/m, `
        function normalizeGridFilterToken(value) {
            return String(value || '').trim().toLowerCase();
        }

        function getGridNameLabel(row) {
            return String(row && row.name || '').trim();
        }

        function getGridMobileLabel(row) {
            return String(row && row.mobile || '').trim();
        }

        function getGridProductLabel(row) {
            return String(row && (row.productName || row.productId || row.product_id) || '').trim();
        }

        function getGridParticularLabel(row) {
            return getGridProductLabel(row);
        }

        function getGridAreaLabel(row) {
            return String(row && (row.areaName || row.areaId || row.areaid || row.area) || '').trim();
        }

        function getGridDeliveryBoyLabel(row) {
            return String(row && (row.deliveryBoy || row.deliveryboy || row.deliveryUserEmail || row.deliveryuseremail || row.deliveryUserId || row.deliveryuserid) || '').trim();
        }

        function getGridMarketingBoyLabel(row) {
            return String(row && (row.marketingBy || row.marketingby || row.marketing_by) || '').trim();
        }

        function getGridQtyLabel(row) {
            const qty = Number(row && (row.defaultQty || (row.subscription ? row.subscription.default_qty : 0)) || 0);
            return Number.isFinite(qty) ? String(qty) : '';
        }

        function getGridOptionList(rows, labelGetter, sortMode) {
            const seen = new Map();
            (Array.isArray(rows) ? rows : []).forEach((row) => {
                const label = String(labelGetter(row) || '').trim();
                if (!label) return;
                const value = normalizeGridFilterToken(label);
                if (!seen.has(value)) seen.set(value, label);
            });
            const items = Array.from(seen.entries()).map(([value, label]) => ({ value, label }));
            if (String(sortMode || 'text').toLowerCase() === 'number') {
                items.sort((a, b) => Number(a.label || 0) - Number(b.label || 0));
                return items;
            }
            return items.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base', numeric: true }));
        }

        function ensureGridFilterSelectionValid(stateKey, options) {
            const current = normalizeGridFilterToken(_s[stateKey]);
            if (!current) {
                _s[stateKey] = '';
                return;
            }
            if (!Array.isArray(options) || !options.some((opt) => opt.value === current)) {
                _s[stateKey] = '';
            }
        }

        function getGridTentativeBillingValue(row) {
            const billing = getGridRowCustomerBilling(row);
            return Number(billing && billing.tentative !== undefined ? billing.tentative : (row && row.totalAmount)) || 0;
        }

        function compareGridText(a, b) {
            return String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base', numeric: true });
        }

        function compareGridNumber(a, b) {
            return Number(a || 0) - Number(b || 0);
        }

        function getGridHeaderDefinitions() {
            return [
                { columnKey: 'name', label: 'Name', stateKey: 'gridNameFilter', labelGetter: getGridNameLabel, sortMode: 'text' },
                { columnKey: 'mobile', label: 'Mobile', stateKey: 'gridMobileFilter', labelGetter: getGridMobileLabel, sortMode: 'text' },
                { columnKey: 'area', label: 'Area', stateKey: 'gridAreaFilter', labelGetter: getGridAreaLabel, sortMode: 'text' },
                { columnKey: 'product', label: 'Product', stateKey: 'gridProductFilter', labelGetter: getGridProductLabel, sortMode: 'text' },
                { columnKey: 'qty', label: 'Qty', stateKey: 'gridQtyFilter', labelGetter: getGridQtyLabel, sortMode: 'number' }
            ];
        }

        function getGridHeaderDefinition(columnKey) {
            return getGridHeaderDefinitions().find((def) => def.columnKey === columnKey) || null;
        }

        function getGridHeaderFilterValue(def) {
            return normalizeGridFilterToken(def && def.stateKey ? _s[def.stateKey] : '');
        }

        function getGridVisibleRows(rows) {
            let out = Array.isArray(rows) ? rows.slice() : [];
            if (!out.length) return out;

            getGridHeaderDefinitions().forEach((def) => {
                const filterValue = getGridHeaderFilterValue(def);
                if (!filterValue) return;
                out = out.filter((row) => normalizeGridFilterToken(def.labelGetter(row)) === filterValue);
            });

            const sortKey = String(_s.gridSortKey || '').trim();
            const sortDir = String(_s.gridSortDir || '').toUpperCase();
            const sortDef = getGridHeaderDefinition(sortKey);
            if (sortDef && (sortDir === 'ASC' || sortDir === 'DESC')) {
                out.sort((a, b) => {
                    const cmp = sortDef.sortMode === 'number'
                        ? compareGridNumber(sortDef.labelGetter(a), sortDef.labelGetter(b))
                        : compareGridText(sortDef.labelGetter(a), sortDef.labelGetter(b));
                    if (cmp !== 0) return sortDir === 'DESC' ? -cmp : cmp;
                    return compareGridText(getGridNameLabel(a), getGridNameLabel(b));
                });
            }

            return out;
        }

        function refreshGridView() {
            if (_s.gridData) {
                renderGrid(_s.gridData);
                syncFinancialKpisFromGridData(_s.gridData);
                const totalRows = getGridVisibleRows(Array.isArray(_s.gridData.customers) ? _s.gridData.customers : []).length;
                if ($('rowCounter')) $('rowCounter').textContent = totalRows + ' Records';
            }
        }

        function setGridHeaderFilter(columnKey, value) {
            const def = getGridHeaderDefinition(columnKey);
            if (!def) return;
            _s[def.stateKey] = normalizeGridFilterToken(value);
            refreshGridView();
        }

        function setGridHeaderSort(columnKey, value) {
            _s.gridSortKey = String(columnKey || '').trim();
            _s.gridSortDir = String(value || '').toUpperCase();
            refreshGridView();
        }

        function closeGridHeaderMenu(node) {
            const menu = node && node.closest ? node.closest('details') : null;
            if (menu) menu.removeAttribute('open');
        }

        function filterGridHeaderOptions(input) {
            const wrap = input && input.closest ? input.closest('.grid-header-menu__card') : null;
            if (!wrap) return;
            const query = normalizeGridFilterToken(input.value);
            wrap.querySelectorAll('.grid-header-menu__option[data-option-label]').forEach((btn) => {
                const label = normalizeGridFilterToken(btn.getAttribute('data-option-label'));
                btn.style.display = !query || label.indexOf(query) !== -1 ? '' : 'none';
            });
        }

        function setGridParticularFilter(value) {
            setGridHeaderFilter('product', value);
        }

        function setGridAreaFilter(value) {
            setGridHeaderFilter('area', value);
        }

        function setGridDeliveryBoyFilter(value) {
            _s.gridDeliveryBoyFilter = normalizeGridFilterToken(value);
            refreshGridView();
        }

        function setGridMarketingBoyFilter(value) {
            _s.gridMarketingBoyFilter = normalizeGridFilterToken(value);
            refreshGridView();
        }

        function setGridParticularSort(value) {
            setGridHeaderSort('product', value);
        }

        function setGridBillingSort(value) {
            _s.gridBillingSort = String(value || '').toUpperCase();
            if (_s.gridBillingSort) {
                _s.gridSortKey = '';
                _s.gridSortDir = '';
            }
            refreshGridView();
        }

        function setGridHideZeroBlankBilling(checked) {
            _s.gridHideZeroBlankBilling = !!checked;
            refreshGridView();
        }

        function resetGridViewFilters() {
            getGridHeaderDefinitions().forEach((def) => { _s[def.stateKey] = ''; });
            _s.gridParticularFilter = '';
            _s.gridDeliveryBoyFilter = '';
            _s.gridMarketingBoyFilter = '';
            _s.gridParticularSort = '';
            _s.gridBillingSort = '';
            _s.gridSortKey = '';
            _s.gridSortDir = '';
            _s.gridHideZeroBlankBilling = false;
            refreshGridView();
        }

        function renderGridFilterSelect(label, selectedValue, options, allLabel, onChangeFn) {
            let h = '<div class="fi" style="margin:0">';
            h += '<label>' + esc(label) + '</label>';
            h += '<select class="tb-sel" style="width:100%" onchange="' + onChangeFn + '(this.value)">';
            h += '<option value="">' + esc(allLabel) + '</option>';
            (Array.isArray(options) ? options : []).forEach((opt) => {
                h += '<option value="' + esc(opt.value) + '"' + (selectedValue === opt.value ? ' selected' : '') + '>' + esc(opt.label) + '</option>';
            });
            h += '</select></div>';
            return h;
        }

        function buildGridViewControls(rows, visibleCount, isMobile) {
            return '';
        }

        function renderGridHeaderMenu(columnKey, rows) {
            const def = getGridHeaderDefinition(columnKey);
            if (!def) return '<th>' + esc(columnKey || '') + '</th>';
            const options = getGridOptionList(rows, def.labelGetter, def.sortMode);
            ensureGridFilterSelectionValid(def.stateKey, options);
            const activeFilter = getGridHeaderFilterValue(def);
            const activeSort = String(_s.gridSortKey || '') === def.columnKey ? String(_s.gridSortDir || '').toUpperCase() : '';
            const isActive = !!(activeFilter || activeSort);
            const sortAscLabel = def.sortMode === 'number' ? 'Sort Low-High' : 'Sort A-Z';
            const sortDescLabel = def.sortMode === 'number' ? 'Sort High-Low' : 'Sort Z-A';
            const searchPlaceholder = 'Search ' + def.label;

            let h = '<th class="grid-filter-th">';
            h += '<div class="grid-filter-head">';
            h += '<span class="grid-filter-head__label">' + esc(def.label) + '</span>';
            h += '<details class="grid-header-menu">';
            h += '<summary class="grid-header-menu__trigger' + (isActive ? ' is-active' : '') + '" title="Filter and sort ' + esc(def.label) + '">';
            h += '<span class="grid-header-menu__trigger-icon">&#9662;</span>';
            h += '</summary>';
            h += '<div class="grid-header-menu__card">';
            h += '<div class="grid-header-menu__section">';
            h += '<input type="text" class="grid-header-menu__search" placeholder="' + esc(searchPlaceholder) + '" oninput="filterGridHeaderOptions(this)" onclick="event.stopPropagation()" onkeydown="event.stopPropagation()">';
            h += '<button type="button" class="grid-header-menu__action' + (activeSort === 'ASC' ? ' is-active' : '') + '" data-sort="ASC" onclick="setGridHeaderSort(\'' + def.columnKey + '\', this.dataset.sort); closeGridHeaderMenu(this)">' + sortAscLabel + '</button>';
            h += '<button type="button" class="grid-header-menu__action' + (activeSort === 'DESC' ? ' is-active' : '') + '" data-sort="DESC" onclick="setGridHeaderSort(\'' + def.columnKey + '\', this.dataset.sort); closeGridHeaderMenu(this)">' + sortDescLabel + '</button>';
            h += '<button type="button" class="grid-header-menu__action' + ((!activeFilter && !activeSort) ? ' is-active' : '') + '" onclick="resetGridHeaderMenu(\'' + def.columnKey + '\'); closeGridHeaderMenu(this)">Clear</button>';
            h += '</div>';
            h += '<div class="grid-header-menu__section grid-header-menu__options">';
            h += '<button type="button" class="grid-header-menu__option' + (!activeFilter ? ' is-active' : '') + '" data-option-label="all" data-filter="" onclick="setGridHeaderFilter(\'' + def.columnKey + '\', this.dataset.filter); closeGridHeaderMenu(this)">All ' + esc(def.label) + '</button>';
            options.forEach((opt) => {
                const encodedValue = encodeURIComponent(opt.value);
                h += '<button type="button" class="grid-header-menu__option' + (activeFilter === opt.value ? ' is-active' : '') + '" data-option-label="' + esc(opt.label) + '" data-filter="' + encodedValue + '" onclick="setGridHeaderFilter(\'' + def.columnKey + '\', decodeURIComponent(this.dataset.filter)); closeGridHeaderMenu(this)">' + esc(opt.label) + '</button>';
            });
            h += '</div>';
            h += '</div>';
            h += '</details>';
            h += '</div>';
            h += '</th>';
            return h;
        }

        function resetGridHeaderMenu(columnKey) {
            const def = getGridHeaderDefinition(columnKey);
            if (def && def.stateKey) _s[def.stateKey] = '';
            if (String(_s.gridSortKey || '') === String(columnKey || '')) {
                _s.gridSortKey = '';
                _s.gridSortDir = '';
            }
            refreshGridView();
        }

        function resetGridParticularHeaderMenu() {
            resetGridHeaderMenu('product');
        }

        function renderGrid(data) {
`);
  text = text.replace("            h += '<th>#</th><th>Name</th><th>Mobile</th><th>Area</th>' + renderGridParticularHeader(rows) + '<th>Qty</th>';",
    "            h += '<th>#</th>' + renderGridHeaderMenu('name', rows) + renderGridHeaderMenu('mobile', rows) + renderGridHeaderMenu('area', rows) + renderGridHeaderMenu('product', rows) + renderGridHeaderMenu('qty', rows);");
  text = text.replace('No customers match the Particulars filter.', 'No customers match the current grid filters.');
  return text;
});
write('frontend/public/css/mastersheet-neural-local.css', (text) => {
  text = text.replace(/\.theme-neural-local table\.sheet\.monitor-grid th\.grid-particular-th \{/g, '.theme-neural-local table.sheet.monitor-grid th.grid-filter-th {');
  text = text.replace(/\.theme-neural-local \.grid-particular-head \{/g, '.theme-neural-local .grid-filter-head {');
  text = text.replace(/\.theme-neural-local \.grid-particular-head__label \{/g, '.theme-neural-local .grid-filter-head__label {');
  text = text.replace(/table\.sheet\.monitor-grid th\.grid-particular-th:hover/g, 'table.sheet.monitor-grid th.grid-filter-th:hover');
  text = text.replace(/table\.sheet\.monitor-grid th\.grid-particular-th:focus-within/g, 'table.sheet.monitor-grid th.grid-filter-th:focus-within');
  if (!text.includes('.theme-neural-local .grid-header-menu__search {')) {
    text = text.replace('.theme-neural-local .grid-header-menu__section {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n}\n', `.theme-neural-local .grid-header-menu__section {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n}\n\n.theme-neural-local .grid-header-menu__search {\n  width: 100%;\n  padding: 7px 9px;\n  border: 1px solid rgba(120, 150, 200, 0.16);\n  border-radius: 8px;\n  background: rgba(120, 150, 200, 0.06);\n  color: var(--text);\n  font: inherit;\n  font-size: 11px;\n}\n\n.theme-neural-local .grid-header-menu__search:focus {\n  outline: none;\n  border-color: rgba(112, 184, 255, 0.42);\n  box-shadow: 0 0 0 1px rgba(112, 184, 255, 0.22);\n}\n`);
  }
  return text;
});
