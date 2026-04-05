
        /* --- STATE --- */
        const _s = (window.EarlyBirdMastersheetState && typeof window.EarlyBirdMastersheetState.createLegacyState === 'function')
            ? window.EarlyBirdMastersheetState.createLegacyState()
            : {
                page: 1, pageSize: 250, gridData: null, role: null,
                users: [],
                subCalCtx: null,
                detailCalCtx: null,
                detailBillingCtx: null,
                detailViewModel: null,
                detailEditMode: false,
                detailSubFilter: 'ALL',
                overrideCtx: null,
                pauseCtx: null,
                dayLogCtx: null,
                reqQuickSubId: null,
                hideDayColumns: false,
                gridReqSeq: 0,
                kpiReqSeq: 0,
                isMobile: false,
                notifOpen: false,
                notifItems: [],
                notifLastLoadAt: 0,
                notifPollTimer: null,
                liveSyncTimer: null,
                liveSyncStartTimer: null,
                liveSyncInFlight: false,
                liveSyncMs: 30000, // Every 30s ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â was 12s; callPgSync blocks for 3-20s so 12s caused permanent queue buildup
                liveSyncKickTimer: null,
                mobileDayDate: '',
                mobileGridMode: 'ALL',
                openDetailCid: null,
                trackRows: []
            };
        let _areaSubMap = {};
        let _mobileResizeTimer = null;

        function updateMobileUiFlag() {
            const isMobile = window.matchMedia('(max-width: 960px)').matches;
            _s.isMobile = isMobile;
            if (document && document.body) {
                document.body.setAttribute('data-mobile', isMobile ? 'true' : 'false');
            }
            return isMobile;
        }

        function ensureResponsiveTables(rootOrId) {
            const root = typeof rootOrId === 'string' ? $(rootOrId) : rootOrId;
            if (!root || !root.querySelectorAll) return;
            root.querySelectorAll('table').forEach((tbl) => {
                if (tbl.closest('.table-mobile-wrap')) return;
                const parent = tbl.parentElement;
                if (!parent) return;
                const wrap = document.createElement('div');
                wrap.className = 'table-mobile-wrap';
                parent.insertBefore(wrap, tbl);
                wrap.appendChild(tbl);
            });
        }

        /* --- INIT --- */
        async function init() {
            const session = (window.EarlyBirdMastersheetInit && typeof window.EarlyBirdMastersheetInit.initializeSession === 'function')
                ? await window.EarlyBirdMastersheetInit.initializeSession({ pageId: 'mastersheet' })
                : await EarlyBirdPageBootstrap.bootstrapPage({ pageId: 'mastersheet' });
            if (!session.ok) { return; }
            const user = session.user;
            const useMasterModules = (window.EarlyBirdMastersheetInit && typeof window.EarlyBirdMastersheetInit.shouldUseMasterModules === 'function')
                ? window.EarlyBirdMastersheetInit.shouldUseMasterModules()
                : true;

            updateMobileUiFlag();
            _s.hideDayColumns = localStorage.getItem('EB_HIDE_DAY_COLS') === '1';
            updateDayColumnToggleBtn();

            $('userInfo').textContent = user.email;
            _s.role = String(session.role || '').trim().toUpperCase() || null;

            // Bug #6 fix: Hide admin-only UI controls for DELIVERY / DELIVERY_BOY roles
            const _isDeliveryRole = _s.role === 'DELIVERY' || _s.role === 'DELIVERY_BOY';
            if (_isDeliveryRole) {
                // Hide Settings tab (admin only)
                document.querySelectorAll('.tab.admin-only').forEach(el => { el.style.display = 'none'; });
                // Hide Add Customer button
                const addCustTab = document.querySelector('.tab[onclick*="openNewCustModal"]');
                if (addCustTab) addCustTab.style.display = 'none';
                // Hide Monthly Actions, Overdue and Request badge buttons (financial controls)
                const monthlyActBtn = document.querySelector('.month-control-chip');
                if (monthlyActBtn) monthlyActBtn.style.display = 'none';
                // Hide Import/Export buttons (write operations)
                document.querySelectorAll('.t-act-btn.gn, .t-menu-wrap .t-act-btn.yw').forEach(el => { el.style.display = 'none'; });
                // Hide Delivery Generator, QR Billing, Reconcile buttons (admin/billing)
                document.querySelectorAll('button[onclick="openQrBilling()"], button[onclick="openDeliveryGenerator()"]').forEach(el => { el.style.display = 'none'; });
                document.querySelectorAll('.t-menu-wrap').forEach(el => { if (el.querySelector('.t-act-btn.bm')) el.style.display = 'none'; });
            }

            if (useMasterModules && window.EarlyBirdMastersheetBootstrap && typeof window.EarlyBirdMastersheetBootstrap.populateMonthSelectors === 'function') {
                window.EarlyBirdMastersheetBootstrap.populateMonthSelectors({
                    getPreviousMonthString: getPreviousMonthString
                });
            } else {
                // Populate month selector (last 12 months)
                const sel = $('monthSel');
                for (let i = 0; i < 12; i++) {
                    const d = new Date(); d.setMonth(d.getMonth() - i);
                    const m = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
                    sel.innerHTML += '<option value="' + m + '">' + m + '</option>';
                }
                if ($('cmMonth')) $('cmMonth').value = new Date().toISOString().slice(0, 7);
                if ($('reqAuditMonth')) $('reqAuditMonth').value = getPreviousMonthString();
                if ($('reqAuditLimit')) $('reqAuditLimit').value = '500';
                if ($('monthCtrlMonth')) $('monthCtrlMonth').value = $('monthSel') ? $('monthSel').value : getPreviousMonthString();
                if ($('monthCtrlAuditLimit')) $('monthCtrlAuditLimit').value = '500';
            }
            const bootstrapMonth = $('monthSel') ? $('monthSel').value : new Date().toISOString().slice(0, 7);
            const lookupsPromise = (window.EarlyBirdMastersheetApi && typeof window.EarlyBirdMastersheetApi.loadBootstrapLookups === 'function')
                ? window.EarlyBirdMastersheetApi.loadBootstrapLookups({ month: bootstrapMonth })
                : Promise.allSettled([API.getAreas(), API.getUsers(), API.getProducts()]).then((results) => ({
                    areasResult: results[0],
                    usersResult: results[1],
                    productsResult: results[2]
                }));
            const kpiPromise = loadKPIs();
            await loadGrid({ refreshKPIs: false });
            const lookups = await lookupsPromise;
            await kpiPromise;
            if (useMasterModules && window.EarlyBirdMastersheetBootstrap && typeof window.EarlyBirdMastersheetBootstrap.applyBootstrapLookups === 'function') {
                window.EarlyBirdMastersheetBootstrap.applyBootstrapLookups({
                    lookups: lookups,
                    state: _s,
                    esc: esc,
                    refreshAreaSelectors: refreshAreaSelectors
                });
            } else {
                const areasResult = lookups.areasResult;
                const usersResult = lookups.usersResult;
                const productsResult = lookups.productsResult;

                if (areasResult.status === 'fulfilled') {
                    refreshAreaSelectors(areasResult.value);
                } else {
                    console.error('Areas load error:', areasResult.reason);
                }

                if (usersResult.status === 'fulfilled') {
                    const users = Array.isArray(usersResult.value) ? usersResult.value : [];
                    _s.users = users;
                    const dboySel = $('dboySel');
                    const ncDboy = $('ncDboy');
                    const ncMarket = $('ncMarket');
                    const trackUser = $('trackUser');
                    const trackMarketing = $('trackMarketing');
                    const reqDelivery = $('reqDeliveryFilter');
                    const reqMarketing = $('reqMarketingFilter');
                    const cmBonusUser = $('cmBonusUser');
                    users.forEach(u => {
                        const role = String(u.role || '').toUpperCase();
                        if (role === 'DELIVERY') {
                            const opt = '<option value="' + u.email + '">' + esc(u.name || u.email) + '</option>';
                            if (dboySel) dboySel.innerHTML += opt;
                            if (ncDboy) ncDboy.innerHTML += opt;
                            if (trackUser) trackUser.innerHTML += opt;
                            if (reqDelivery) reqDelivery.innerHTML += opt;
                        }
                        if (ncMarket) {
                            ncMarket.innerHTML += '<option value="' + u.email + '">' + esc(u.name || u.email) + '</option>';
                        }
                        if (trackMarketing && role === 'MARKETING') {
                            trackMarketing.innerHTML += '<option value="' + u.email + '">' + esc(u.name || u.email) + '</option>';
                        }
                        if (reqMarketing && role === 'MARKETING') {
                            reqMarketing.innerHTML += '<option value="' + u.email + '">' + esc(u.name || u.email) + '</option>';
                        }
                        if (cmBonusUser && (role === 'MARKETING' || role === 'DELIVERY')) {
                            cmBonusUser.innerHTML += '<option value="' + u.email + '">' + esc(u.name || u.email) + ' (' + role + ')</option>';
                        }
                    });
                } else {
                    console.error('Users load error:', usersResult.reason);
                }

                if (productsResult.status === 'fulfilled') {
                    const prods = Array.isArray(productsResult.value) ? productsResult.value : [];
                    const psel = $('productSel');
                    const ncProd = $('ncProd');
                    const trackProduct = $('trackProduct');
                    const reqProduct = $('reqProduct');
                    prods.forEach(p => {
                        const opt = '<option value="' + p.productId + '">' + esc(p.name) + '</option>';
                        if (psel) psel.innerHTML += opt;
                        if (ncProd) ncProd.innerHTML += opt;
                        if (trackProduct) trackProduct.innerHTML += opt;
                        if (reqProduct) reqProduct.innerHTML += opt;
                    });
                } else {
                    console.error('Products load error:', productsResult.reason);
                }
            }

            // Tab setup
            if (useMasterModules && window.EarlyBirdMastersheetBootstrap && typeof window.EarlyBirdMastersheetBootstrap.wireTabs === 'function') {
                window.EarlyBirdMastersheetBootstrap.wireTabs(function (tabId) {
                    showTab(tabId);
                });
            } else {
                document.querySelectorAll('.tab[data-tab]').forEach(t => {
                    t.addEventListener('click', () => showTab(t.dataset.tab));
                });
            }
            if ($('ncArea')) $('ncArea').addEventListener('change', refreshNcSubAreaOptions);

            // Set today for track date
            $('trackDate').value = new Date().toISOString().slice(0, 10);

            // Defer badge refreshes ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â cosmetic only; delay so they don't contend with
            // the critical initial data load on the spawnSync-blocked server.
            setTimeout(() => refreshRequestBadges().catch(() => { }), 15000);
            setTimeout(() => refreshNotifBadge().catch(() => { }), 18000);

            if (_s.notifPollTimer) clearInterval(_s.notifPollTimer);
            _s.notifPollTimer = setInterval(() => {
                refreshNotifBadge();
                if (_s.notifOpen) loadNotifCenter({ force: true });
            }, 60000);

            document.addEventListener('click', (event) => {
                const panel = $('notifPanel');
                const bell = $('notifBell');
                if (!panel || !panel.classList.contains('open')) return;
                const target = event && event.target;
                if (!target) return;
                if (panel.contains(target)) return;
                if (bell && bell.contains(target)) return;
                closeNotifCenter();
            });
            window.addEventListener('eb:data-mutated', () => {
                queueLiveSync('mutation', 120);
            });
            window.addEventListener('storage', (event) => {
                if (!event || event.key !== 'EB_DATA_TOUCH' || !event.newValue) return;
                queueLiveSync('storage', 120);
            });
            window.addEventListener('online', () => {
                updateLiveSyncState('Live: On', true);
                queueLiveSync('online', 40);
            });
            window.addEventListener('offline', () => {
                updateLiveSyncState('Live: Offline', false);
            });
            document.addEventListener('visibilitychange', () => {
                if (!document.hidden) queueLiveSync('visible', 40);
            });
            window.addEventListener('beforeunload', () => {
                stopLiveSync();
                if (_s.notifPollTimer) {
                    clearInterval(_s.notifPollTimer);
                    _s.notifPollTimer = null;
                }
            });
            startLiveSync();

            const shouldOpenTracking = applyTrackingFiltersFromUrl();
            if (shouldOpenTracking) {
                showTab('pTrack');
                loadTracking();
            }
        }

        /* --- TABS --- */
        function showTab(id) {
            const panel = $(id);
            const tab = document.querySelector('[data-tab="' + id + '"]');
            if (!panel || !tab) {
                toast('Unable to open tab: ' + id, 'er');
                return;
            }
            document.querySelectorAll('.tab').forEach(t => t.classList.remove('act'));
            document.querySelectorAll('.panel').forEach(p => p.classList.remove('show'));
            panel.classList.add('show');
            tab.classList.add('act');

            // Toggle toolbar visibility
            $('gridToolbar').style.display = id === 'pGrid' ? 'flex' : 'none';
            $('kpiBar').style.display = id === 'pGrid' || id === 'pMonitor' ? 'flex' : 'none';

            // Lazy load panel content
            if (id === 'pMonitor') loadMonitor();
            if (id === 'pAreas') loadAreas();
            if (id === 'pProducts') loadProducts();
            if (id === 'pUsers') loadUsers();
            if (id === 'pTrack') loadTracking();
            if (id === 'pRequests') {
                loadRequests();
                loadMonthWorkflowStatus();
            }
            if (id === 'pAnalytics') loadAnalytics();
            if (id === 'pCommission') loadCommissionSummary();
            if (id === 'pSettings') loadCfg();
        }

        /* --- KPIs --- */
        async function loadKPIs(options = {}) {
            const reqSeq = ++_s.kpiReqSeq;
            try {
                const month = $('monthSel').value;
                const noCache = options && options.noCache === true;
                const s = await API.getGridSummary(month, noCache ? { noCache: 1 } : {});
                if (reqSeq !== _s.kpiReqSeq) return;
                $('kpiCust').textContent = fmt(s.totalCustomers || 0);
                $('kpiActive').textContent = fmt(s.activeCustomers || 0);
                $('kpiOverdue').textContent = fmt(s.overdueCount || 0);
                $('kpiOut').textContent = 'Rs ' + fmt(s.outstanding || 0);
                $('kpiTodayTotal').textContent = fmt(s.todayDeliveries || 0);
                $('kpiTodayDone').textContent = fmt(s.todayDone || 0);
                $('kpiBill').textContent = 'Rs ' + fmt(s.monthBill || 0);
                $('kpiPaid').textContent = 'Rs ' + fmt(s.monthPaid || 0);

                if ($('badgeOverdue')) $('badgeOverdue').textContent = s.overdueCount || 0;
                refreshRequestBadges();
            } catch (e) { console.error('KPI error:', e); }
        }

        function resolveGridChunkSize() {
            const raw = Number(
                (typeof window.MASTERSHEET_GRID_CHUNK_SIZE !== 'undefined')
                    ? window.MASTERSHEET_GRID_CHUNK_SIZE
                    : (_s.pageSize || 250)
            );
            const normalized = Number.isFinite(raw) ? Math.round(raw) : 250;
            return Math.min(Math.max(normalized, 50), 500);
        }

        async function fetchMasterSheetGridChunked(month, params, options = {}) {
            const isAborted = typeof options.isAborted === 'function'
                ? options.isAborted
                : function () { return false; };
            const chunkSize = resolveGridChunkSize();

            try {
                const full = await API.getMasterSheetGrid(month, params, null, null);
                if (isAborted()) return null;

                const rows = Array.isArray(full && full.customers) ? full.customers : [];
                const totalCustomers = Number(
                    (full && full.totalCustomers)
                    || (full && full.totalRows)
                    || rows.length
                    || 0
                );

                if (rows.length || totalCustomers === 0) {
                    return Object.assign({}, full, {
                        page: 1,
                        customers: rows,
                        totalRows: Number((full && full.totalRows) || rows.length || 0),
                        totalCustomers: totalCustomers || rows.length
                    });
                }
            } catch (_e) {
            }

            const first = await API.getMasterSheetGrid(month, params, 1, chunkSize);
            if (isAborted()) return null;

            const firstRows = Array.isArray(first && first.customers) ? first.customers : [];
            const totalCustomers = Number(
                (first && first.totalCustomers)
                || (first && first.totalRows)
                || firstRows.length
                || 0
            );
            const totalPages = Math.max(1, Math.ceil(totalCustomers / chunkSize));

            if (totalPages <= 1) {
                return Object.assign({}, first, {
                    page: 1,
                    pageSize: chunkSize,
                    customers: firstRows,
                    totalRows: Number((first && first.totalRows) || firstRows.length || 0),
                    totalCustomers: totalCustomers || firstRows.length
                });
            }

            const rows = firstRows.slice();
            for (let page = 2; page <= totalPages; page += 1) {
                if (isAborted()) return null;
                const part = await API.getMasterSheetGrid(month, params, page, chunkSize);
                if (isAborted()) return null;
                const partRows = Array.isArray(part && part.customers) ? part.customers : [];
                rows.push(...partRows);
            }

            return Object.assign({}, first, {
                page: 1,
                pageSize: chunkSize,
                customers: rows,
                totalRows: rows.length,
                totalCustomers: totalCustomers || rows.length
            });
        }
        /* --- GRID --- */
        async function loadGrid(options = {}) {
            const showLoading = options.showLoading !== false;
            const refreshKPIs = options.refreshKPIs !== false;
            const noCache = options && options.noCache === true;
            const month = $('monthSel').value;
            const productId = $('productSel').value;
            const areaId = $('areaSel') ? $('areaSel').value : '';
            const shift = $('shiftSel') ? $('shiftSel').value : '';
            const status = $('statusSel') ? $('statusSel').value : '';
            const dboy = $('dboySel') ? $('dboySel').value : '';
            const reqSeq = ++_s.gridReqSeq;

            if (showLoading) {
                $('gridLoading').style.display = 'flex';
                $('sheetWrap').style.display = 'none';
            }

            try {
                const searchTerm = ($('searchBox').value || '').trim();
                const params = {
                    productId,
                    area: areaId,
                    shift,
                    status,
                    deliveryUserId: dboy,
                    search: searchTerm
                };
                if (noCache) params.noCache = 1;
                _s.pageSize = resolveGridChunkSize();
                const data = await fetchMasterSheetGridChunked(month, params, {
                    isAborted: function () { return reqSeq !== _s.gridReqSeq; }
                });
                if (!data) return;
                if (reqSeq !== _s.gridReqSeq) return;
                _s.gridData = data;
                renderGrid(data);

                const totalRows = Number(data.totalRows || (Array.isArray(data.customers) ? data.customers.length : 0));
                if ($('rowCounter')) $('rowCounter').textContent = totalRows + ' Records';

                $('gridLoading').style.display = 'none';
                $('sheetWrap').style.display = 'block';
                if (refreshKPIs) loadKPIs(noCache ? { noCache: true } : {});
            } catch (e) {
                if (reqSeq !== _s.gridReqSeq) return;
                $('gridLoading').innerHTML = '<div style="color:var(--err)">' + e.message + '</div>';
                console.error('Grid error:', e);
            }
        }

        function getGridRowCustomerBilling(row) {
            const tentative = Number(
                row && row.customerTentativeAmount !== undefined
                    ? row.customerTentativeAmount
                    : (row && row.customerTotalAmount !== undefined
                        ? row.customerTotalAmount
                        : (row && row.totalAmount !== undefined ? row.totalAmount : 0))
            ) || 0;
            const hasMonthBill = !!(
                row && (
                    row.customerHasMonthBill === true
                    || row.hasMonthBill === true
                )
            );
            const billed = Number(
                row && row.customerBilledAmount !== undefined
                    ? row.customerBilledAmount
                    : (
                        row && row.monthBillAmount !== undefined
                            ? row.monthBillAmount
                            : (hasMonthBill ? 0 : tentative)
                    )
            ) || 0;
            const unbilled = Number(
                row && row.customerUnbilledAmount !== undefined
                    ? row.customerUnbilledAmount
                    : Math.max(tentative - billed, 0)
            ) || 0;
            const paid = Number(
                row && row.customerMonthPaid !== undefined
                    ? row.customerMonthPaid
                    : (row && row.monthPaid !== undefined ? row.monthPaid : 0)
            ) || 0;
            const derivedPending = Math.max(billed - paid, 0) + unbilled;
            const pending = Number(
                row && row.customerPendingAmount !== undefined
                    ? row.customerPendingAmount
                    : (
                        row && row.customerBalance !== undefined
                            ? row.customerBalance
                            : (
                                hasMonthBill
                                    ? Number((row && row.balance !== undefined) ? row.balance : 0)
                                    : derivedPending
                            )
                    )
            ) || 0;
            const prev = Number(
                row && row.customerPrevBalance !== undefined
                    ? row.customerPrevBalance
                    : (row && row.prevBalance !== undefined ? row.prevBalance : 0)
            ) || 0;
            const billedDue = Math.max(billed - paid, 0);
            return {
                tentative,
                billed,
                unbilled,
                billedDue,
                paid,
                pending,
                prev,
                total: tentative,
                balance: pending
            };
        }

        function computeGridBillingTotals(rows) {
            const seen = new Set();
            const totals = {
                tentativeAmount: 0,
                billedAmount: 0,
                unbilledAmount: 0,
                prevBalance: 0,
                monthPaid: 0,
                pendingAmount: 0
            };
            (Array.isArray(rows) ? rows : []).forEach((row) => {
                const key = String((row && row.customerId) || '');
                if (!key || seen.has(key)) return;
                seen.add(key);
                const b = getGridRowCustomerBilling(row);
                totals.tentativeAmount += Number(b.tentative || 0);
                totals.billedAmount += Number(b.billed || 0);
                totals.unbilledAmount += Number(b.unbilled || 0);
                totals.prevBalance += Number(b.prev || 0);
                totals.monthPaid += Number(b.paid || 0);
                totals.pendingAmount += Number(b.pending || 0);
            });
            totals.totalAmount = totals.tentativeAmount;
            totals.balance = totals.pendingAmount;
            return totals;
        }

        function getGridDayCellToken(day) {
            const status = String(day && day.status ? day.status : '').toUpperCase();
            if (status === 'NOT_DELIVERED') return 'ND';
            if (status === 'PENDING') return 'PD';
            if (status === 'MISSED') return 'MS';
            if (status === 'SKIPPED') return 'SK';
            if (status === 'NONE') return '';
            return '';
        }

        function renderGrid(data) {
            updateMobileUiFlag();
            if (_s.isMobile) {
                renderGridMobile(data);
                return;
            }

            $('sheetWrap').classList.remove('mobile-cards');
            const dim = data.daysInMonth;
            const today = new Date().getDate();
            const curMonth = new Date().getFullYear() + '-' + String(new Date().getMonth() + 1).padStart(2, '0');
            const isCurrentMonth = data.month === curMonth;

            let h = '<table class="sheet monitor-grid"><thead><tr>';
            h += '<th>#</th><th>Name</th><th>Mobile</th><th>Area</th><th>Product</th><th>Qty</th>';
            for (let d = 1; d <= dim; d++) {
                const dt = new Date(data.month + '-' + String(d).padStart(2, '0'));
                const isSun = dt.getDay() === 0;
                const isToday = isCurrentMonth && d === today;
                h += '<th class="day-hdr day-col' + (isToday ? ' today' : '') + (isSun ? ' sun' : '') + '">' + d + '</th>';
            }
            h += '<th>Total</th><th>Tentative</th><th>Billed</th><th>Unbilled</th><th>Prev</th><th>Paid</th><th>Pending</th></tr></thead><tbody>';

            if (!data.customers || !Array.isArray(data.customers)) {
                h += '<tr><td colspan="' + (dim + 13) + '" style="text-align:center;padding:20px;color:var(--muted)">No customers found for this selection.</td></tr>';
                h += '</tbody></table>';
                $('sheetWrap').innerHTML = h;
                applyDayColumnVisibility();
                return;
            }

            const dayTotals = Array.from({ length: dim }, () => 0);
            let sumTotalQty = 0;
            const customerBillingTotals = computeGridBillingTotals(data.customers);

            data.customers.forEach((c, idx) => {
                const rowNum = idx + 1;
                const stCls = c.status === 'ACTIVE' ? 'st-a' : c.status === 'PAUSED' ? 'st-p' : 'st-s';
                const trustScore = (c.trustScore === null || c.trustScore === undefined || c.trustScore === '')
                    ? null
                    : Number(c.trustScore);
                const trustBucket = String(c.trustBucket || '');
                const trustCls = trustBucket === 'LOW_RISK'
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
                    : (' <span class="trust-badge ' + trustCls + '" title="Trust Score ' + trustScore + '">' + trustScore + '</span>');
                h += '<tr>';
                h += '<td style="font-size:10px;color:var(--muted)">' + rowNum + '</td>';
                // Name click is the single entry point to Customer Detail (all actions live there).
                h += '<td class="name" style="cursor:pointer" onclick="openDetail(\'' + String(c.customerId || '').replace(/'/g, "\\'") + '\')">' +
                    esc(c.name) + ' <span class="st ' + stCls + '">' + (c.status || '')[0] + '</span>' + trustBadge + '</td>';
                h += '<td>' + esc(c.mobile) + '</td>';
                h += '<td style="font-size:10px">' + esc(c.areaId) + '</td>';
                h += '<td style="font-size:10px">' + esc(c.productName) + '</td>';
                h += '<td class="num">' + (c.defaultQty || (c.subscription ? c.subscription.default_qty : 0)) + '</td>';

                for (let d = 1; d <= dim; d++) {
                    const day = c.days[d - 1] || {};
                    const q = day.qty || 0;
                    const statusToken = getGridDayCellToken(day);
                    dayTotals[d - 1] += Number(q || 0);
                    let cls = 'dc';
                    if (q === 0) cls += ' z';
                    else cls += ' v';
                    if (day.ov) cls += ' ov';
                    if (day.status === 'EXPECTED' || day.status === 'AUTO') cls += ' fu';
                    if (statusToken) cls += ' s0';
                    const meta = [];
                    if (day.status) meta.push('Status: ' + day.status);
                    if (day.expectedQty !== undefined) meta.push('Expected: ' + day.expectedQty);
                    if (day.ov) {
                        meta.push('Override: ' + (day.action || 'YES'));
                        if (day.reason) meta.push('Reason: ' + day.reason);
                    }
                    const titleAttr = meta.length ? ' title="' + esc(meta.join(' | ')) + '"' : '';
                    const ovMarker = day.ov ? '<span class="ov-dot">&#x2022;</span>' : '';
                    const cellValue = q || !statusToken
                        ? (q || '')
                        : ('<span class="grid-day-token">' + esc(statusToken) + '</span>');

                    // Add click handler for editing
                    h += '<td class="day-col ' + cls + ' editable"' + titleAttr + ' onclick="editCell(this, \'' + c.customerId + '\', \'' + (c.productId || '').replace(/'/g, "\\'") + '\', \'' + String(c.subscriptionId || c.subscriptionPk || '').replace(/'/g, "\\'") + '\', ' + d + ')">' + cellValue + ovMarker + '</td>';
                }

                const customerBilling = getGridRowCustomerBilling(c);
                const balCls = customerBilling.pending > 0 ? 'bal-pos' : 'bal-zero';
                sumTotalQty += Number(c.totalQty || 0);
                h += '<td class="num" style="font-weight:700">' + c.totalQty + '</td>';
                h += '<td class="num bill-col">Rs ' + fmt(customerBilling.tentative) + '</td>';
                h += '<td class="num">Rs ' + fmt(customerBilling.billed) + '</td>';
                h += '<td class="num">Rs ' + fmt(customerBilling.unbilled) + '</td>';
                h += '<td class="num">' + fmt(customerBilling.prev) + '</td>';
                h += '<td class="num" style="color:var(--ok)">' + fmt(customerBilling.paid) + '</td>';
                h += '<td class="num ' + balCls + '">' + fmt(customerBilling.pending) + '</td>';
                h += '</tr>';
            });

            h += '<tr class="grid-summary-row">';
            h += '<td colspan="6"><b>Filtered Totals</b> (' + data.customers.length + ' rows)</td>';
            for (let d = 1; d <= dim; d++) {
                h += '<td class="num day-col">' + fmt(dayTotals[d - 1]) + '</td>';
            }
            h += '<td class="num"><b>' + fmt(sumTotalQty) + '</b></td>';
            h += '<td class="num bill-col"><b>Rs ' + fmt(customerBillingTotals.tentativeAmount) + '</b></td>';
            h += '<td class="num"><b>Rs ' + fmt(customerBillingTotals.billedAmount) + '</b></td>';
            h += '<td class="num"><b>Rs ' + fmt(customerBillingTotals.unbilledAmount) + '</b></td>';
            h += '<td class="num"><b>' + fmt(customerBillingTotals.prevBalance) + '</b></td>';
            h += '<td class="num" style="color:var(--ok)"><b>' + fmt(customerBillingTotals.monthPaid) + '</b></td>';
            h += '<td class="num ' + (customerBillingTotals.pendingAmount > 0 ? 'bal-pos' : 'bal-zero') + '"><b>' + fmt(customerBillingTotals.pendingAmount) + '</b></td>';
            h += '</tr>';

            h += '</tbody></table>';
            $('sheetWrap').innerHTML = h;
            applyDayColumnVisibility();
        }

        function renderGridMobile(data) {
            const wrap = $('sheetWrap');
            if (!wrap) return;
            wrap.classList.add('mobile-cards');

            const dim = Number(data?.daysInMonth || 31);
            const rows = Array.isArray(data?.customers) ? data.customers : [];
            if (!rows.length) {
                wrap.innerHTML = '<div class="grid-mobile-empty">No customers found for this selection.</div>';
                updateDayColumnToggleBtn();
                return;
            }

            const selectedDate = resolveMobileGridDate(data.month, dim);
            const selectedDay = Math.max(1, Math.min(dim, Number(String(selectedDate || '').slice(8, 10)) || 1));
            const selectedIdx = selectedDay - 1;
            const mode = normalizeMobileGridMode(_s.mobileGridMode);
            const visibleRows = rows.filter((c) => {
                const dayRows = Array.isArray(c.days) ? c.days : [];
                const day = dayRows[selectedIdx] || {};
                const dayQty = Number(day.qty || 0);
                if (mode === 'QTY_POS') return dayQty > 0;
                if (mode === 'BAL_POS') return Number(getGridRowCustomerBilling(c).balance || 0) > 0;
                if (mode === 'OVERRIDE') return !!day.ov;
                return true;
            });

            let sumTotalQty = 0;
            const customerBillingTotals = computeGridBillingTotals(visibleRows);

            let h = '<div class="grid-mobile-list">';
            h += '<article class="grid-mobile-filter-card">';
            h += '<div class="grid-mobile-filter-title">Mobile Grid Controls</div>';
            h += '<div class="grid-mobile-filter-row">';
            h += '<div class="grid-mobile-filter-cell">';
            h += '<label>Date</label>';
            h += '<input type="date" class="mobile-grid-date-input" value="' + esc(selectedDate) + '" onchange="setMobileGridDate(this.value)">';
            h += '</div>';
            h += '<div class="grid-mobile-filter-cell">';
            h += '<label>Visibility</label>';
            h += '<select class="mobile-grid-mode-select" onchange="setMobileGridVisibility(this.value)">';
            h += '<option value="ALL"' + (mode === 'ALL' ? ' selected' : '') + '>All Filtered Rows</option>';
            h += '<option value="QTY_POS"' + (mode === 'QTY_POS' ? ' selected' : '') + '>Qty > 0 On Date</option>';
            h += '<option value="BAL_POS"' + (mode === 'BAL_POS' ? ' selected' : '') + '>Balance Due Only</option>';
            h += '<option value="OVERRIDE"' + (mode === 'OVERRIDE' ? ' selected' : '') + '>Overrides On Date</option>';
            h += '</select>';
            h += '</div>';
            h += '</div>';
            h += '<div class="grid-mobile-filter-hint">Editing date qty is enabled directly on each card for ' + esc(selectedDate) + '.</div>';
            h += '</article>';

            if (!visibleRows.length) {
                h += '<article class="grid-mobile-empty">No rows match this mobile visibility filter.</article>';
            }

            visibleRows.forEach((c) => {
                const customerId = String(c.customerId || '');
                const safeCid = customerId.replace(/'/g, "\\'");
                const safePid = String(c.productId || '').replace(/'/g, "\\'");
                const safeSubId = String(c.subscriptionId || c.subscriptionPk || '').replace(/'/g, "\\'");
                const trustScore = (c.trustScore === null || c.trustScore === undefined || c.trustScore === '')
                    ? null
                    : Number(c.trustScore);
                const trustBucket = String(c.trustBucket || '');
                const trustCls = trustBucket === 'LOW_RISK'
                    ? 'trust-low'
                    : trustBucket === 'MEDIUM_RISK'
                        ? 'trust-medium'
                        : trustBucket === 'HIGH_RISK'
                            ? 'trust-high'
                            : trustBucket === 'CRITICAL'
                                ? 'trust-critical'
                                : '';
                const statusRaw = String(c.status || '').toUpperCase();
                const statusChip = statusRaw === 'ACTIVE' ? 'st-a' : statusRaw === 'PAUSED' ? 'st-p' : 'st-s';
                const dayRows = Array.isArray(c.days) ? c.days : [];
                const deliveredDays = dayRows.filter((d) => Number(d?.qty || 0) > 0).length;
                const overriddenDays = dayRows.filter((d) => !!d?.ov).length;
                const dayPoint = dayRows[selectedIdx] || {};
                const selectedDayQty = Number(dayPoint.qty || 0);
                const selectedDayStatus = String(dayPoint.status || '');
                const totalQty = Number(c.totalQty || 0);
                const customerBilling = getGridRowCustomerBilling(c);
                const tentativeAmount = Number(customerBilling.tentative || 0);
                const billedAmount = Number(customerBilling.billed || 0);
                const unbilledAmount = Number(customerBilling.unbilled || 0);
                const prevBalance = Number(customerBilling.prev || 0);
                const monthPaid = Number(customerBilling.paid || 0);
                const pendingAmount = Number(customerBilling.pending || 0);
                const balCls = pendingAmount > 0 ? 'bal-pos' : 'bal-zero';

                sumTotalQty += totalQty;

                h += '<article class="grid-mobile-card">';
                h += '<div class="grid-mobile-head">';
                h += '<button class="grid-mobile-name" onclick="openDetail(\'' + safeCid + '\')">' + esc(c.name || customerId || '-') + '</button>';
                h += '<span class="st ' + statusChip + '">' + esc(statusRaw || '-') + '</span>';
                h += '</div>';
                h += '<div class="grid-mobile-meta">' + esc(c.mobile || '-') + ' | ' + esc(c.areaId || '-') + ' | ' + esc(c.productName || '-') + '</div>';
                if (trustScore !== null) {
                    h += '<div class="grid-mobile-trust"><span class="trust-badge ' + trustCls + '">Trust ' + trustScore + '</span></div>';
                }
                h += '<div class="grid-mobile-kpis">';
                h += '<div class="grid-mobile-kpi"><span>Qty</span><b>' + fmt(totalQty) + '</b></div>';
                h += '<div class="grid-mobile-kpi"><span>Tentative</span><b>Rs ' + fmt(tentativeAmount) + '</b></div>';
                h += '<div class="grid-mobile-kpi"><span>Billed</span><b>Rs ' + fmt(billedAmount) + '</b></div>';
                h += '<div class="grid-mobile-kpi"><span>Unbilled</span><b>Rs ' + fmt(unbilledAmount) + '</b></div>';
                h += '<div class="grid-mobile-kpi"><span>Paid</span><b>Rs ' + fmt(monthPaid) + '</b></div>';
                h += '<div class="grid-mobile-kpi"><span>Pending</span><b class="' + balCls + '">Rs ' + fmt(pendingAmount) + '</b></div>';
                h += '</div>';
                h += '<div class="grid-mobile-days">Days delivered ' + fmt(deliveredDays) + '/' + fmt(dim);
                if (overriddenDays > 0) h += ' | Overrides ' + fmt(overriddenDays);
                h += '</div>';
                h += '<div class="grid-mobile-day-edit">';
                h += '<div class="grid-mobile-day-label">Qty for ' + esc(selectedDate);
                if (selectedDayStatus) h += ' (' + esc(selectedDayStatus) + ')';
                if (dayPoint.ov) h += ' | Override';
                h += '</div>';
                h += '<div class="grid-mobile-day-row">';
                h += '<input class="mobile-day-qty-input" type="number" step="0.5" min="0" value="' + (selectedDayQty > 0 ? esc(String(selectedDayQty)) : '') + '" placeholder="0">';
                h += '<button class="tb-btn" onclick="saveMobileDayQty(this,\'' + safeCid + '\',\'' + safePid + '\',\'' + safeSubId + '\')">Save Qty</button>';
                h += '</div>';
                h += '</div>';
                h += '</article>';
            });

            h += '<article class="grid-mobile-summary">';
            h += '<h3>Filtered Totals</h3>';
            h += '<div class="grid-mobile-kpis">';
            h += '<div class="grid-mobile-kpi"><span>Qty</span><b>' + fmt(sumTotalQty) + '</b></div>';
            h += '<div class="grid-mobile-kpi"><span>Tentative</span><b>Rs ' + fmt(customerBillingTotals.tentativeAmount) + '</b></div>';
            h += '<div class="grid-mobile-kpi"><span>Billed</span><b>Rs ' + fmt(customerBillingTotals.billedAmount) + '</b></div>';
            h += '<div class="grid-mobile-kpi"><span>Unbilled</span><b>Rs ' + fmt(customerBillingTotals.unbilledAmount) + '</b></div>';
            h += '<div class="grid-mobile-kpi"><span>Prev</span><b>Rs ' + fmt(customerBillingTotals.prevBalance) + '</b></div>';
            h += '<div class="grid-mobile-kpi"><span>Paid</span><b>Rs ' + fmt(customerBillingTotals.monthPaid) + '</b></div>';
            h += '<div class="grid-mobile-kpi"><span>Pending</span><b class="' + (customerBillingTotals.pendingAmount > 0 ? 'bal-pos' : 'bal-zero') + '">Rs ' + fmt(customerBillingTotals.pendingAmount) + '</b></div>';
            h += '</div>';
            h += '</article>';
            h += '</div>';

            wrap.innerHTML = h;
            updateDayColumnToggleBtn();
        }

        function normalizeMobileGridMode(mode) {
            const m = String(mode || 'ALL').toUpperCase();
            if (m === 'QTY_POS' || m === 'BAL_POS' || m === 'OVERRIDE') return m;
            return 'ALL';
        }

        function resolveMobileGridDate(month, dim) {
            const safeMonth = String(month || '');
            const safeDim = Math.max(1, Number(dim || 31));
            const today = new Date().toISOString().slice(0, 10);
            let out = String(_s.mobileDayDate || '');

            if (!out || out.slice(0, 7) !== safeMonth) {
                out = today.slice(0, 7) === safeMonth ? today : (safeMonth + '-01');
            }

            const day = Number(out.slice(8, 10));
            if (!Number.isFinite(day) || day < 1 || day > safeDim) {
                out = safeMonth + '-' + String(Math.min(Math.max(day || 1, 1), safeDim)).padStart(2, '0');
            }
            _s.mobileDayDate = out;
            return out;
        }

        function setMobileGridDate(value) {
            const month = $('monthSel') ? String($('monthSel').value || '') : '';
            const date = String(value || '');
            if (!date || !month) return;
            if (date.slice(0, 7) !== month) {
                toast('Choose a date inside selected month ' + month, 'wa');
                return;
            }
            _s.mobileDayDate = date;
            loadGrid({ showLoading: false, refreshKPIs: false });
        }

        function setMobileGridVisibility(mode) {
            _s.mobileGridMode = normalizeMobileGridMode(mode);
            loadGrid({ showLoading: false, refreshKPIs: false });
        }

        async function saveMobileDayQty(btn, cid, productId, subscriptionId) {
            const customerId = String(cid || '').trim();
            if (!customerId) { toast('Customer not found', 'er'); return; }

            const month = $('monthSel') ? String($('monthSel').value || '') : '';
            const date = String(_s.mobileDayDate || '');
            if (!month || !date || date.slice(0, 7) !== month) {
                toast('Select a valid date in current month first', 'wa');
                return;
            }

            const row = btn && btn.closest ? btn.closest('.grid-mobile-day-row') : null;
            const inp = row ? row.querySelector('.mobile-day-qty-input') : null;
            if (!inp) { toast('Qty input not found', 'er'); return; }

            const raw = String(inp.value || '').trim();
            const qty = raw === '' ? 0 : Number(raw);
            if (!Number.isFinite(qty) || qty < 0) {
                toast('Enter valid qty (0 or more)', 'er');
                inp.focus();
                return;
            }

            if (btn) btn.disabled = true;
            try {
                await API.updateCell(customerId, date, qty, String(productId || ''), String(subscriptionId || ''));
                toast('Qty saved for ' + date, 'ok');
                await Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false, noCache: true }),
                    loadKPIs({ noCache: true })
                ]);
            } catch (e) {
                toast(e.message || 'Unable to save qty', 'er');
            } finally {
                if (btn) btn.disabled = false;
            }
        }

        function updateDayColumnToggleBtn() {
            const btn = $('toggleDayColsBtn');
            if (!btn) return;
            if (_s.isMobile) {
                btn.textContent = 'Dates: Mobile';
                btn.title = 'Use Mobile Grid Controls card for date-based qty editing and visibility filters';
                btn.disabled = true;
                return;
            }
            btn.disabled = false;
            btn.textContent = _s.hideDayColumns ? 'Dates: Show' : 'Dates: Hide';
            btn.title = _s.hideDayColumns
                ? 'Show day columns 1-31'
                : 'Hide day columns 1-31';
        }

        function applyDayColumnVisibility() {
            const wrap = $('sheetWrap');
            if (!wrap) return;
            wrap.classList.toggle('hide-day-cols', !!_s.hideDayColumns);
            updateDayColumnToggleBtn();
        }

        function toggleDayColumns() {
            if (_s.isMobile) {
                toast('Date columns are available in desktop grid mode', 'in');
                return;
            }
            _s.hideDayColumns = !_s.hideDayColumns;
            localStorage.setItem('EB_HIDE_DAY_COLS', _s.hideDayColumns ? '1' : '0');
            applyDayColumnVisibility();
        }

        async function openPayModal(cid, bal) {
            $('payModal').classList.add('open');
            $('payCid').value = cid;
            $('payAmt').value = bal > 0 ? Math.ceil(bal) : '';
            if ($('payNotes')) $('payNotes').value = '';
            if ($('payMethod')) $('payMethod').selectedIndex = 0;
            $('payAmt').focus();
        }

        function closePayModal() {
            const pm = $('payModal');
            if (pm) pm.classList.remove('open');
        }

        async function savePayment() {
            const cid = $('payCid').value;
            const amt = Number($('payAmt').value);
            const method = $('payMethod').value;
            const notes = $('payNotes').value;

            if (!cid) { toast('No customer selected', 'er'); return; }
            if (!amt || amt <= 0) { toast('Valid amount required', 'er'); return; }

            const btn = $('paySubmitBtn');
            if (btn) { btn.disabled = true; btn.textContent = 'SavingÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦'; }

            try {
                const result = await API.recordPayment({ customerId: cid, amount: amt, method: method, notes: notes });
                toast('Payment recorded! #' + (result && result.paymentId ? result.paymentId : 'ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã¢â‚¬Å“ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦ÃƒÂ¢Ã¢â€šÂ¬Ã…â€œ'), 'ok');
                closePayModal();
                // Refresh customer detail if it's still open (keep modal open, just reload data)
                if (_s.openDetailCid && $('custDetailModal') && $('custDetailModal').classList.contains('open')) {
                    _s.detailBillingCtx = null; // bust billing cache so balance reloads
                    _s.detailViewModel = null;  // force full re-render
                    openDetail(cid);            // reload using the paid cid
                }
                // Refresh grid KPIs in background
                Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs()
                ]).catch(() => { });
            } catch (e) {
                toast(e.message || 'Payment failed', 'er');
            } finally {
                if (btn) { btn.disabled = false; btn.textContent = 'Record Payment'; }
            }
        }

        async function togglePause(cid) {
            try {
                const c = await API.getCustomerDetail(cid);
                const sub = (c.subscriptions && c.subscriptions.length) ? c.subscriptions[0] : null;
                if (!sub) { toast('No subscription found', 'wa'); return; }

                const newStatus = sub.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
                await API.changeSubscriptionStatus(sub.subId || sub.id, newStatus, 'Grid quick toggle');
                toast('Customer ' + newStatus.toLowerCase(), 'ok');
                await Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs()
                ]);
            } catch (e) {
                toast(e.message, 'er');
            }
        }

        /* --- INLINE EDITING --- */
        let _editing = null;

        function editCell(td, cid, productId, subscriptionId, day) {
            if (_editing === td) return;
            if (_editing) saveCell(_editing); // Save previous

            _editing = td;
            td.classList.add('editing');
            const rawText = td.textContent.trim();
            // Extract the leading numeric part only ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â override cells render as "1ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢" (qty + bullet dot)
            // and setting "1ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢" or "ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢" as a type="number" value causes a browser "cannot be parsed" warning.
            const numMatch = /^[\d.]+/.exec(rawText);
            const inputVal = numMatch ? numMatch[0] : '';
            td.innerHTML = '<input id="cellInput" type="number" step="0.5" value="' + inputVal + '" onblur="saveCell(this.parentNode)" onkeydown="if(event.key===\'Enter\') saveCell(this.parentNode)">';
            const inp = $('cellInput');
            inp.focus();
            inp.select();

            // Store metadata on the cell for saving
            td.dataset.cid = cid;
            td.dataset.productId = productId || '';
            td.dataset.subscriptionId = subscriptionId || '';
            td.dataset.day = day;
            // Use the numeric part only ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â rawText may include "ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢" (override dot) which would
            // cause the "normalizedVal === oldVal" no-change check in saveCell to always fail.
            td.dataset.oldVal = inputVal || '0';
        }

        async function saveCell(td) {
            if (!td || !td.classList.contains('editing')) return;

            // Remove 'editing' class immediately ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â BEFORE any innerHTML change ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â so that
            // the blur event fired by innerHTML mutation cannot re-enter saveCell via the guard.
            td.classList.remove('editing');

            const inp = td.querySelector('input');
            if (!inp) return; // Already removed (re-entry guard: should not reach here now)
            const rawVal = inp.value.trim();
            const normalizedVal = rawVal === '' ? '0' : rawVal;
            const parsedVal = Number(normalizedVal);
            const cid = td.dataset.cid;
            const productId = td.dataset.productId || '';
            const subscriptionId = td.dataset.subscriptionId || '';
            const day = td.dataset.day;
            const oldVal = td.dataset.oldVal;

            if (normalizedVal === oldVal) {
                td.innerHTML = oldVal || ''; // Revert if no change
                _editing = null;
                return;
            }

            if (!Number.isFinite(parsedVal) || parsedVal < 0) {
                td.innerHTML = oldVal || '';
                _editing = null;
                toast('Enter valid qty (0 or more)', 'er');
                return;
            }

            // Optimistic update ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â keep _editing set during the API call so live sync
            // does not reload the grid and overwrite the optimistic value before save completes.
            td.innerHTML = normalizedVal || '';
            if (normalizedVal !== '0') td.classList.remove('z');

            // Update row total locally ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â no server round-trip needed for visual feedback.
            _updateRowTotalLocal(td);

            try {
                const month = $('monthSel').value;
                const fullDate = month + '-' + String(day).padStart(2, '0');

                await API.updateCell(cid, fullDate, parsedVal, productId, subscriptionId);

                // Clear editing flag AFTER save so live sync was blocked during the call.
                _editing = null;

                // Schedule a debounced background sync so KPIs and full state stay fresh
                // without reloading the entire grid on every single keystroke.
                _scheduleCellSaveSync();
                toast('Saved', 'ok');
            } catch (e) {
                td.innerHTML = oldVal; // Revert
                td.classList.remove('editing');
                _editing = null;
                toast(e.message, 'er');
            }
        }

        // Debounce timer ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â resets on each successful cell save.
        let _cellSaveSyncTimer = null;
        function _scheduleCellSaveSync() {
            if (_cellSaveSyncTimer) clearTimeout(_cellSaveSyncTimer);
            _cellSaveSyncTimer = setTimeout(() => {
                _cellSaveSyncTimer = null;
                // Only reload if the user is not actively editing another cell.
                if (!_editing) {
                    void Promise.all([
                        loadGrid({ showLoading: false, refreshKPIs: false, noCache: true }),
                        loadKPIs({ noCache: true })
                    ]);
                }
            }, 4000);
        }

        // Update the row total qty cell immediately after an optimistic cell edit.
        function _updateRowTotalLocal(td) {
            const tr = td.parentNode;
            if (!tr) return;
            const dayCells = tr.querySelectorAll('td.day-col');
            let total = 0;
            dayCells.forEach(function (cell) {
                const numMatch = /^[\d.]+/.exec(cell.textContent.trim());
                if (numMatch) total += Number(numMatch[0]) || 0;
            });
            // Row total is the first bold numeric td after the day columns.
            const totalTd = tr.querySelector('td.num[style*="font-weight:700"]');
            if (totalTd) totalTd.textContent = total > 0 ? String(total) : '';
        }

        let _searchDebounce = null;
        function onMainFilterChanged() {
            _s.page = 1;
            loadGrid({ showLoading: false });
        }

        function filterGrid() {
            if (_searchDebounce) clearTimeout(_searchDebounce);
            _searchDebounce = setTimeout(() => {
                _s.page = 1;
                loadGrid({ showLoading: false });
            }, 300);
        }

        /* --- CUSTOMER DETAIL --- */
        function formatMonthLabel(monthValue) {
            const monthStr = String(monthValue || '').trim();
            if (!/^\d{4}-\d{2}$/.test(monthStr)) return monthStr || '-';
            const [year, month] = monthStr.split('-').map(Number);
            return new Date(year, month - 1, 1).toLocaleDateString('en-US', {
                month: 'long',
                year: 'numeric'
            });
        }

        function getSubStatusClass(statusValue) {
            const status = String(statusValue || '').toUpperCase();
            if (status === 'ACTIVE') return 'st-a';
            if (status === 'PAUSED') return 'st-p';
            return 'st-s';
        }

        function buildRoleSelectOptions(roles, selectedValue, placeholder) {
            const roleList = Array.isArray(roles) ? roles : [roles];
            const selected = String(selectedValue || '').trim().toLowerCase();
            const users = (Array.isArray(_s.users) ? _s.users : [])
                .filter((u) => roleList.includes(String(u.role || '').toUpperCase()));

            const seen = new Set();
            let hasSelected = false;
            let out = '<option value="">' + esc(placeholder || '-- Unassigned --') + '</option>';
            users.forEach((u) => {
                const email = String(u.email || '').trim();
                if (!email) return;
                const key = email.toLowerCase();
                if (seen.has(key)) return;
                seen.add(key);
                const isSel = key === selected;
                if (isSel) hasSelected = true;
                out += '<option value="' + esc(email) + '"' + (isSel ? ' selected' : '') + '>' + esc(u.name || email) + '</option>';
            });
            if (selected && !hasSelected) {
                out += '<option value="' + esc(selectedValue) + '" selected>' + esc(selectedValue) + '</option>';
            }
            return out;
        }

        function setCustomerDetailEditMode(enable) {
            _s.detailEditMode = !!enable;
            renderCustomerDetailView();
        }

        function setCustomerDetailSubFilter(statusValue) {
            _s.detailSubFilter = String(statusValue || 'ALL').toUpperCase();
            renderCustomerDetailView();
        }

        function setCustomerDetailCalendarFilter(kind, value) {
            if (!_s.detailCalCtx) return;
            const nextValue = String(value || '').trim();
            if (kind === 'sub') _s.detailCalCtx.subFilter = nextValue;
            if (kind === 'product') _s.detailCalCtx.productFilter = nextValue;
            renderCustomerDetailCalendarGrid();
        }

        function openUniversalCustomerCalendar(cid) {
            const customerId = String(cid || '').trim();
            if (!customerId) return;
            openDetail(customerId, { focusCalendar: true });
        }

        async function changeCustomerDetailMonth(monthValue) {
            const customerId = String(_s.openDetailCid || '').trim();
            if (!customerId) return;
            const safeMonth = /^\d{4}-\d{2}$/.test(String(monthValue || '').trim())
                ? String(monthValue).trim()
                : new Date().toISOString().slice(0, 7);
            if (!$('cdCalendarGrid')) return;
            $('cdCalendarGrid').innerHTML = '<div class="ld"><div class="sp"></div> Loading calendar...</div>';
            try {
                const [calendarOut, billsOut] = await Promise.all([
                    API.getCustomerCalendar(customerId, safeMonth).catch(() => null),
                    API.getBills(safeMonth, customerId).catch(() => [])
                ]);
                const current = _s.detailCalCtx || {};
                _s.detailCalCtx = {
                    customerId,
                    customerName: current.customerName || customerId,
                    month: safeMonth,
                    calendar: calendarOut || { month: safeMonth, days: [], summary: {} },
                    subFilter: current.subFilter || '',
                    productFilter: current.productFilter || ''
                };
                _s.detailBillingCtx = {
                    customerId,
                    month: safeMonth,
                    rows: Array.isArray(billsOut) ? billsOut : []
                };
                if (_s.detailViewModel) _s.detailViewModel.month = safeMonth;
                _s.subCalCtx = {
                    customerId,
                    customerName: _s.detailCalCtx.customerName || customerId,
                    month: safeMonth,
                    view: 'GRID',
                    productFilter: '',
                    calendar: _s.detailCalCtx.calendar,
                    customerDetail: _s.detailViewModel && _s.detailViewModel.customer
                        ? {
                            customerId: _s.detailViewModel.customer.customerId,
                            name: _s.detailViewModel.customer.name,
                            mobile: _s.detailViewModel.customer.mobile,
                            address: _s.detailViewModel.customer.address,
                            areaId: _s.detailViewModel.customer.areaId,
                            lat: _s.detailViewModel.customer.lat,
                            lng: _s.detailViewModel.customer.lng
                        }
                        : null
                };
                renderCustomerDetailView();
            } catch (e) {
                if ($('cdCalendarGrid')) {
                    $('cdCalendarGrid').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load calendar') + '</div>';
                }
            }
        }

        async function createCustomerShareLinkFromDetail() {
            if (!_s.detailCalCtx) return;
            const customerId = String(_s.detailCalCtx.customerId || '').trim();
            const month = String(_s.detailCalCtx.month || '').trim();
            if (!customerId || !month) {
                toast('Customer/month missing', 'er');
                return;
            }
            const box = $('cdShareBox');
            if (box) {
                box.style.display = 'block';
                box.innerHTML = '<div class="ld"><div class="sp"></div> Generating customer link...</div>';
            }
            try {
                const out = await API.getCustomerPortalShareLink(customerId, month);
                const url = String(out?.url || '').trim();
                if (!url) throw new Error('Share link not generated');
                const qrImageUrl = String(out?.qrImageUrl || ('https://chart.googleapis.com/chart?cht=qr&chs=320x320&chl=' + encodeURIComponent(url) + '&choe=UTF-8')).trim();
                if (box) {
                    box.style.display = 'block';
                    box.innerHTML =
                        '<div class="cdp-share-head">Customer Summary Link + QR</div>' +
                        '<div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap">' +
                        '<img src="' + esc(qrImageUrl) + '" alt="Customer summary QR" style="width:160px;height:160px;border-radius:12px;border:1px solid var(--border);background:#fff;padding:8px;object-fit:contain">' +
                        '<div style="flex:1;min-width:220px">' +
                        '<div class="cdp-share-url">' + esc(url) + '</div>' +
                        '<div class="cdp-share-actions">' +
                        '<button class="tb-btn" onclick="copySubCalShareLinkFromUrl(\'' + esc(url) + '\')">Copy Link</button>' +
                        '<a class="tb-btn" target="_blank" rel="noopener noreferrer" href="' + esc(url) + '" style="text-decoration:none">Open</a>' +
                        '</div>' +
                        '</div>' +
                        '</div>';
                }
                toast('Customer share link ready', 'ok');
            } catch (e) {
                if (box) box.innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to generate share link') + '</div>';
                toast(e.message || 'Unable to generate share link', 'er');
            }
        }

        async function copySubCalShareLinkFromUrl(urlValue) {
            const url = String(urlValue || '').trim();
            if (!url) return;
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(url);
                    toast('Link copied', 'ok');
                    return;
                }
            } catch (_e) { }
            prompt('Copy this link', url);
        }

        function getCurrentCalendarCustomerContext() {
            const detailCustomer = _s.detailViewModel && _s.detailViewModel.customer
                ? _s.detailViewModel.customer
                : null;
            if (detailCustomer) {
                return {
                    customerId: String(detailCustomer.customerId || '').trim(),
                    name: String(detailCustomer.name || '').trim(),
                    mobile: String(detailCustomer.mobile || '').trim(),
                    address: String(detailCustomer.address || '').trim(),
                    areaId: String(detailCustomer.areaId || '').trim(),
                    lat: detailCustomer.lat,
                    lng: detailCustomer.lng
                };
            }
            const subDetail = _s.subCalCtx && _s.subCalCtx.customerDetail ? _s.subCalCtx.customerDetail : null;
            if (subDetail) {
                return {
                    customerId: String(subDetail.customerId || _s.subCalCtx.customerId || '').trim(),
                    name: String(subDetail.name || _s.subCalCtx.customerName || '').trim(),
                    mobile: String(subDetail.mobile || '').trim(),
                    address: String(subDetail.address || '').trim(),
                    areaId: String(subDetail.areaId || '').trim(),
                    lat: subDetail.lat,
                    lng: subDetail.lng
                };
            }
            return null;
        }

        function normalizePhoneForWhatsApp(rawPhone) {
            const digits = String(rawPhone || '').replace(/\D/g, '');
            if (!digits) return '';
            if (digits.length === 10) return '91' + digits;
            if (digits.length === 11 && digits.startsWith('0')) return '91' + digits.slice(1);
            return digits;
        }

        function normalizePhoneForTel(rawPhone) {
            const digits = String(rawPhone || '').replace(/\D/g, '');
            if (!digits) return '';
            if (digits.length === 10) return '+91' + digits;
            if (digits.length === 11 && digits.startsWith('0')) return '+91' + digits.slice(1);
            return '+' + digits;
        }

        function buildCustomerMapUrl(ctx) {
            const lat = Number(ctx && ctx.lat);
            const lng = Number(ctx && ctx.lng);
            if (Number.isFinite(lat) && Number.isFinite(lng)) {
                return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(lat + ',' + lng);
            }
            const query = [
                ctx && ctx.address ? String(ctx.address).trim() : '',
                ctx && ctx.areaId ? String(ctx.areaId).trim() : '',
                ctx && ctx.name ? String(ctx.name).trim() : '',
                ctx && ctx.mobile ? String(ctx.mobile).trim() : ''
            ].filter(Boolean).join(', ');
            if (!query) return '';
            return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
        }

        function openCustomerWhatsappWidget() {
            const ctx = getCurrentCalendarCustomerContext();
            if (!ctx) {
                toast('Open a customer calendar first', 'wa');
                return;
            }
            const phone = normalizePhoneForWhatsApp(ctx.mobile);
            if (!phone) {
                toast('Customer mobile is missing', 'wa');
                return;
            }
            const month = String((_s.detailCalCtx && _s.detailCalCtx.month) || (_s.subCalCtx && _s.subCalCtx.month) || '').trim();
            const intro = 'Hello ' + (ctx.name || 'Customer') + (month ? (', summary for ' + month + '.') : '.');
            const url = 'https://wa.me/' + phone + '?text=' + encodeURIComponent(intro);
            window.open(url, '_blank', 'noopener,noreferrer');
        }

        function openCustomerCallLink() {
            const ctx = getCurrentCalendarCustomerContext();
            if (!ctx) {
                toast('Open a customer calendar first', 'wa');
                return;
            }
            const tel = normalizePhoneForTel(ctx.mobile);
            if (!tel) {
                toast('Customer mobile is missing', 'wa');
                return;
            }
            window.location.href = 'tel:' + tel;
        }

        function openCustomerMapLink() {
            const ctx = getCurrentCalendarCustomerContext();
            if (!ctx) {
                toast('Open a customer calendar first', 'wa');
                return;
            }
            const url = buildCustomerMapUrl(ctx);
            if (!url) {
                toast('Customer location/address is missing', 'wa');
                return;
            }
            window.open(url, '_blank', 'noopener,noreferrer');
        }

        async function editCustomerSubscriptionQty(subId, currentQty, cid) {
            const subscriptionId = String(subId || '').trim();
            if (!subscriptionId) {
                toast('Subscription id missing', 'er');
                return;
            }
            const nextVal = prompt('Update default quantity', String(Number(currentQty || 0)));
            if (nextVal === null) return;
            const qty = Number(nextVal);
            if (!Number.isFinite(qty) || qty < 0) {
                toast('Enter valid quantity', 'er');
                return;
            }
            try {
                const out = await API.updateSubscription(subscriptionId, { defaultQty: qty });
                if (out && out.pendingApproval) toast('Qty change queued for approval', 'in');
                else toast('Subscription quantity updated', 'ok');
                await Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs()
                ]);
                _s.detailEditMode = false;
                await openDetail(cid);
            } catch (e) {
                toast(e.message || 'Unable to update quantity', 'er');
            }
        }

        function renderCustomerDetailCalendarGrid() {
            const root = $('cdCalendarGrid');
            if (!root) return;
            if (!_s.detailCalCtx || !_s.detailCalCtx.calendar) {
                root.innerHTML = '<div class="muted">No calendar data available.</div>';
                return;
            }

            const cal = _s.detailCalCtx.calendar;
            const days = Array.isArray(cal.days) ? cal.days : [];
            const subFilter = String(_s.detailCalCtx.subFilter || '').trim();
            const productFilter = String(_s.detailCalCtx.productFilter || '').trim();
            const customerId = String(_s.detailCalCtx.customerId || '').trim();

            const subSelect = $('cdCalSubFilter');
            if (subSelect) {
                const subscriptions = Array.isArray(cal.subscriptions) ? cal.subscriptions : [];
                let subOptions = '<option value="">All Subscriptions</option>';
                subscriptions.forEach((s) => {
                    const sid = String(s.subId || '').trim();
                    if (!sid) return;
                    const label = (s.productName || s.productId || sid) + ' | ' + (s.shift || 'MORNING');
                    subOptions += '<option value="' + esc(sid) + '"' + (sid === subFilter ? ' selected' : '') + '>' + esc(label) + '</option>';
                });
                subSelect.innerHTML = subOptions;
            }

            const productSeen = new Set();
            const productOptions = [];
            days.forEach((d) => {
                (d.products || []).forEach((p) => {
                    const token = productFilterToken(p);
                    if (!token || productSeen.has(token)) return;
                    productSeen.add(token);
                    productOptions.push({
                        token,
                        label: String(p.productName || p.productId || token).trim()
                    });
                });
            });
            productOptions.sort((a, b) => String(a.label || '').localeCompare(String(b.label || '')));

            const productSelect = $('cdCalProdFilter');
            if (productSelect) {
                let productOptionsHtml = '<option value="">All Products</option>';
                productOptions.forEach((opt) => {
                    productOptionsHtml += '<option value="' + esc(opt.token) + '"' + (opt.token === productFilter ? ' selected' : '') + '>' + esc(opt.label) + '</option>';
                });
                productSelect.innerHTML = productOptionsHtml;
            }

            const filteredDays = days.map((d) => ({
                ...d,
                products: (d.products || []).filter((p) => {
                    if (subFilter && String(p.subId || '') !== subFilter) return false;
                    if (productFilter && productFilterToken(p) !== productFilter) return false;
                    return true;
                })
            }));

            const month = String(_s.detailCalCtx.month || cal.month || '');
            const [yearValue, monthValue] = month.split('-').map(Number);
            const firstDay = new Date(yearValue, (monthValue || 1) - 1, 1).getDay();
            const priority = {
                'state-pending': 0,
                'state-done': 1,
                'state-override': 2,
                'state-paused': 3,
                'state-skipped': 4,
                'state-missed': 5
            };

            let h = '<div class="cdp-calendar-grid">';
            ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].forEach((d) => {
                h += '<div class="cdp-weekday">' + d + '</div>';
            });
            for (let i = 0; i < firstDay; i += 1) h += '<div class="cal-empty-slot"></div>';

            filteredDays.forEach((d) => {
                const products = Array.isArray(d.products) ? d.products : [];
                let dayClass = 'state-pending';
                const disputeCount = Array.isArray(d.disputes) ? d.disputes.length : 0;
                let dayCost = 0;
                let lines = '';

                if (products.length) {
                    products.forEach((p) => {
                        const chip = getCalChipDisplay(p);
                        if ((priority[chip.dayClass] || 0) > (priority[dayClass] || 0)) dayClass = chip.dayClass;
                        const unit = p.unit ? (' ' + p.unit) : '';
                        dayCost += Number(p.cost || (Number(p.expectedQty || 0) * Number(p.price || 0)) || 0);
                        const payload = encodeURIComponent(JSON.stringify({
                            date: d.date,
                            subId: p.subId,
                            productId: p.productId,
                            productName: p.productName,
                            expectedQty: p.expectedQty,
                            actualQty: p.actualQty,
                            status: p.status,
                            hasOverride: !!p.hasOverride,
                            overrideType: p.overrideType || '',
                            overrideReason: p.overrideReason || ''
                        }));
                        lines += '<button type="button" class="cdp-day-line ' + chip.chipClass + (p.hasOverride ? ' ov' : '') + (chip.strike ? ' strike' : '') + '" title="' + esc(buildCalProductMeta(p)) + '" onclick="event.stopPropagation();openDayOverride(\'' + payload + '\')">';
                        lines += '<span class="cdp-line-name">' + esc(p.productName || p.productId || '-') + '</span>';
                        lines += '<span class="cdp-line-qty">' + fmt(Number(p.expectedQty || 0)) + unit + '</span>';
                        lines += '<span class="cdp-line-action">Change</span>';
                        lines += '</button>';
                    });
                } else {
                    lines = '<div class="cal-empty">No deliveries</div>';
                }

                h += '<div class="cdp-day-card ' + dayClass + (disputeCount > 0 ? ' has-dispute' : '') + '" onclick="openDayLogs(\'' + esc(d.date) + '\')">';
                h += '<div class="cdp-day-head">';
                h += '<span class="cdp-day-num">' + Number(d.dayNum || 0) + '</span>';
                h += '<span class="cdp-day-cost">Rs ' + fmt(dayCost) + '</span>';
                h += '</div>';
                h += '<div class="cdp-day-lines">' + lines + '</div>';
                h += '<div class="cdp-day-actions">';
                h += '<button class="tb-btn" onclick="event.stopPropagation();openDayLogs(\'' + esc(d.date) + '\')">Logs</button>';
                h += '<button class="tb-btn" onclick="event.stopPropagation();openAddSub(\'' + esc(customerId) + '\')">+ Add</button>';
                if (disputeCount > 0) h += '<span class="cdp-dispute-pill">' + disputeCount + ' issue</span>';
                h += '</div>';
                h += '</div>';
            });
            h += '</div>';
            h += '<div class="cdp-calendar-legend">';
            h += '<span><i class="dot done"></i> Active Delivery</span>';
            h += '<span><i class="dot pause"></i> Paused</span>';
            h += '<span><i class="dot stop"></i> Skipped/Stopped</span>';
            h += '<span><i class="dot trial"></i> Trial/Override</span>';
            h += '<span><i class="dot issue"></i> Dispute / Request</span>';
            h += '</div>';
            root.innerHTML = h;
        }

        function renderCustomerDetailView() {
            const vm = _s.detailViewModel;
            if (!vm || !vm.customer) {
                if ($('cdView')) $('cdView').innerHTML = '<div class="muted">Customer details unavailable.</div>';
                return;
            }

            const c = vm.customer;
            const pref = vm.pref || {};
            const customerId = String(c.customerId || _s.openDetailCid || '').trim();
            const monthValue = String((_s.detailCalCtx && _s.detailCalCtx.month) || vm.month || (($('monthSel') && $('monthSel').value) ? $('monthSel').value : new Date().toISOString().slice(0, 7)));
            const contactNumbers = Array.isArray(pref.contactNumbers) ? pref.contactNumbers : [];
            const subscriptions = Array.isArray(c.subscriptions) ? c.subscriptions : [];
            const activeSubs = subscriptions.filter((s) => !s.deletedAt);
            const deletedSubs = subscriptions.filter((s) => !!s.deletedAt);
            const isAdminRole = String(_s.role || '').toUpperCase() === 'ADMIN';
            const detailSubFilter = String(_s.detailSubFilter || 'ALL').toUpperCase();
            const filteredSubscriptions = detailSubFilter === 'DELETED'
                ? deletedSubs
                : activeSubs.filter((s) => {
                    if (detailSubFilter === 'ALL') return true;
                    return String(s.status || '').toUpperCase() === detailSubFilter;
                });

            const trustScore = (c.trustScore === null || c.trustScore === undefined || c.trustScore === '')
                ? null
                : Number(c.trustScore);
            const trustBucket = String(c.trustBucket || '');
            const trustCls = trustBucket === 'LOW_RISK'
                ? 'trust-low'
                : trustBucket === 'MEDIUM_RISK'
                    ? 'trust-medium'
                    : trustBucket === 'HIGH_RISK'
                        ? 'trust-high'
                        : trustBucket === 'CRITICAL'
                            ? 'trust-critical'
                            : '';
            const trustLabel = c.trustLabel || (trustBucket ? trustBucket.replace(/_/g, ' ') : '');

            const billRows = (_s.detailBillingCtx
                && String(_s.detailBillingCtx.customerId || '') === customerId
                && String(_s.detailBillingCtx.month || '') === monthValue)
                ? (Array.isArray(_s.detailBillingCtx.rows) ? _s.detailBillingCtx.rows : [])
                : [];
            const billTotals = billRows.reduce((acc, row) => {
                acc.amount += Number(row && row.amount !== undefined ? row.amount : 0) || 0;
                acc.paid += Number(
                    row && row.paidAmount !== undefined
                        ? row.paidAmount
                        : (row && row.paid_amount !== undefined ? row.paid_amount : 0)
                ) || 0;
                acc.balance += Number(row && row.balance !== undefined ? row.balance : 0) || 0;
                return acc;
            }, { amount: 0, paid: 0, balance: 0 });
            const calSummary = (_s.detailCalCtx && _s.detailCalCtx.calendar && _s.detailCalCtx.calendar.summary)
                ? _s.detailCalCtx.calendar.summary
                : {};
            const calBilling = (calSummary && typeof calSummary.billing === 'object') ? calSummary.billing : {};
            const monthTentative = Number(
                calBilling.tentativeAmount !== undefined
                    ? calBilling.tentativeAmount
                    : (calSummary.totalCost || 0)
            ) || 0;
            const monthBilled = Number(
                calBilling.billedAmount !== undefined
                    ? calBilling.billedAmount
                    : (billRows.length ? billTotals.amount : 0)
            ) || 0;
            const monthPaid = Number(
                calBilling.paidAmount !== undefined
                    ? calBilling.paidAmount
                    : (billRows.length ? billTotals.paid : 0)
            ) || 0;
            const monthUnbilled = Number(
                calBilling.unbilledAmount !== undefined
                    ? calBilling.unbilledAmount
                    : Math.max(monthTentative - monthBilled, 0)
            ) || 0;
            const monthPending = Number(
                calBilling.pendingAmount !== undefined
                    ? calBilling.pendingAmount
                    : (Math.max(monthBilled - monthPaid, 0) + monthUnbilled)
            ) || 0;
            const monthBilledDue = Number(
                calBilling.billedDueAmount !== undefined
                    ? calBilling.billedDueAmount
                    : Math.max(monthBilled - monthPaid, 0)
            ) || 0;
            const subBillingRows = Array.isArray(calSummary.productBreakdown) ? calSummary.productBreakdown : [];
            const subBillingMap = {};
            subBillingRows.forEach((row) => {
                const key = String(row && row.subId ? row.subId : '');
                if (!key) return;
                subBillingMap[key] = {
                    tentativeAmount: Number(row.tentativeAmount !== undefined ? row.tentativeAmount : row.total || 0) || 0,
                    billedAmount: Number(row.billedAmount || 0) || 0,
                    unbilledAmount: Number(row.unbilledAmount || 0) || 0,
                    paidAmount: Number(row.paidAmount || 0) || 0,
                    pendingAmount: Number(row.pendingAmount || 0) || 0
                };
            });
            const outstandingAllTime = Number(c.balance || 0) || 0;
            const accountPayable = (Number(c.prevBalance || 0) || 0) + Math.max(0, monthPending);

            const statusCounts = { ALL: activeSubs.length, DELETED: deletedSubs.length };
            activeSubs.forEach((s) => {
                const st = String(s.status || 'ACTIVE').toUpperCase();
                statusCounts[st] = Number(statusCounts[st] || 0) + 1;
            });
            const subFilterButtons = ['ALL', 'ACTIVE', 'PAUSED', 'STOPPED'];
            if (isAdminRole && deletedSubs.length > 0) subFilterButtons.push('DELETED');

            const deliveryUserName = c.deliveryUserId || 'Unassigned';
            const marketingUserName = c.marketingBy || 'Unassigned';

            const deliveryOptions = buildRoleSelectOptions('DELIVERY', c.deliveryUserId || '', '-- Unassigned --');
            const marketingOptions = buildRoleSelectOptions(['MARKETING', 'ADMIN'], c.marketingBy || '', '-- Unassigned --');

            let monthOptions = '';
            for (let i = 0; i < 18; i += 1) {
                const d = new Date();
                d.setMonth(d.getMonth() - i);
                const optionValue = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
                monthOptions += '<option value="' + optionValue + '"' + (optionValue === monthValue ? ' selected' : '') + '>' + formatMonthLabel(optionValue) + '</option>';
            }

            const currentSubFilter = (_s.detailCalCtx && _s.detailCalCtx.subFilter) ? _s.detailCalCtx.subFilter : '';
            const currentProductFilter = (_s.detailCalCtx && _s.detailCalCtx.productFilter) ? _s.detailCalCtx.productFilter : '';

            let h = '<div class="cdp-shell">';
            h += '<div class="cdp-head">';
            h += '<div class="cdp-title-wrap">';
            h += '<h2>' + esc(c.name || '-') + ' - Customer Profile</h2>';
            h += '<div class="cdp-subtitle">' + esc(c.areaId || '-') + ' - ' + esc(c.mobile || '-') + '</div>';
            h += '</div>';
            h += '<div class="cdp-head-actions">';
            h += '<button class="tb-btn" onclick="setCustomerDetailEditMode(' + (_s.detailEditMode ? 'false' : 'true') + ')">' + (_s.detailEditMode ? 'Cancel Edit' : 'Edit Info') + '</button>';
            h += '<button class="tb-btn red" onclick="deleteCustomerFromDetail(\'' + esc(customerId) + '\')">Delete Customer</button>';
            h += '<button class="tb-btn" onclick="closeModal()">Close</button>';
            h += '</div>';
            h += '</div>';

            h += '<div class="cdp-section-title">Customer Summary</div>';
            h += '<div class="cdp-summary-grid">';

            h += '<section class="cdp-card cdp-card-details">';
            h += '<h3>Customer Details</h3>';
            h += '<div class="cdp-detail-line"><span>Name</span><b>' + esc(c.name || '-') + '</b></div>';
            h += '<div class="cdp-detail-line"><span>Status</span><b><span class="st ' + getSubStatusClass(c.status || 'ACTIVE') + '">' + esc(String(c.status || 'ACTIVE').toUpperCase()) + '</span></b></div>';
            h += '<div class="cdp-detail-line"><span>Mobile</span><b>' + esc(c.mobile || '-') + '</b></div>';
            h += '<div class="cdp-detail-line"><span>Address</span><b>' + esc(c.address || '-') + '</b></div>';
            h += '<div class="cdp-detail-line"><span>Area</span><b>' + esc(c.areaId || '-') + '</b></div>';
            h += '<div class="cdp-detail-line"><span>Shift</span><b>' + esc(subscriptions.length ? (subscriptions[0].shift || 'MORNING') : 'MORNING') + '</b></div>';
            h += '<div class="cdp-detail-line"><span>Trust</span><b>' + (trustScore === null ? '-' : ('<span class="trust-badge ' + trustCls + '">' + trustScore + '</span> ' + esc(trustLabel))) + '</b></div>';
            h += '<div class="cdp-detail-line"><span>Delivery Boy</span><b>' + esc(deliveryUserName) + '</b></div>';
            h += '<div class="cdp-detail-line"><span>Marketing Boy</span><b>' + esc(marketingUserName) + '</b></div>';
            if (contactNumbers.length) {
                h += '<div class="cdp-detail-line"><span>Extra Numbers</span><b>' + esc(contactNumbers.join(', ')) + '</b></div>';
            }
            if (_s.detailEditMode) {
                h += '<div class="cdp-edit-panel">';
                h += '<div class="fg">';
                h += '<div class="fi"><label>Name</label><input id="cdName" value="' + esc(c.name || '') + '"></div>';
                h += '<div class="fi"><label>Primary Mobile</label><input id="cdMobile" value="' + esc(c.mobile || '') + '"></div>';
                h += '<div class="fi"><label>Email</label><input id="cdEmail" value="' + esc(c.email || '') + '" placeholder="email@domain.com"></div>';
                h += '<div class="fi"><label>Address</label><input id="cdAddress" value="' + esc(c.address || '') + '"></div>';
                h += '<div class="fi"><label>Area ID</label><input id="cdAreaId" value="' + esc(c.areaId || '') + '"></div>';
                h += '<div class="fi"><label>Sub Area</label><input id="cdSubArea" value="' + esc(c.subArea || '') + '"></div>';
                h += '<div class="fi"><label>Delivery User</label><select id="cdDeliveryUser">' + deliveryOptions + '</select></div>';
                h += '<div class="fi"><label>Marketing</label><select id="cdMarketingBy">' + marketingOptions + '</select></div>';
                h += '<div class="fi"><label>Payment Mode</label><select id="cdPaymentMode">';
                ['CASH', 'UPI', 'BANK'].forEach((mode) => {
                    h += '<option value="' + mode + '"' + (String(c.paymentMode || '').toUpperCase() === mode ? ' selected' : '') + '>' + mode + '</option>';
                });
                h += '</select></div>';
                h += '<div class="fi"><label>Status</label><select id="cdStatus">';
                ['ACTIVE', 'PAUSED', 'STOPPED', 'TRIAL', 'REGULAR'].forEach((statusValue) => {
                    h += '<option value="' + statusValue + '"' + (String(c.status || '').toUpperCase() === statusValue ? ' selected' : '') + '>' + statusValue + '</option>';
                });
                h += '</select></div>';
                h += '<div class="fi"><label>Previous Balance</label><input id="cdPrevBalance" type="number" step="0.01" value="' + Number(c.prevBalance || 0) + '"></div>';
                h += '<div class="fi"><label>Current Balance</label><input id="cdBalance" type="number" step="0.01" value="' + Number(c.balance || 0) + '"></div>';
                h += '<div class="fi" style="grid-column:1/-1"><label>Additional Mobile Numbers (comma separated)</label><input id="cdContactNumbers" value="' + esc(contactNumbers.join(', ')) + '" placeholder="9876543210, 9123456789"></div>';
                h += '</div>';
                h += '<div class="brow" style="margin-top:8px">';
                h += '<button class="btn bp" onclick="saveCustomerProfile(\'' + esc(customerId) + '\')">Save Profile</button>';
                h += '<button class="btn bm" onclick="setCustomerDetailEditMode(false)">Cancel</button>';
                h += '</div>';
                h += '<div id="cdSaveMsg" class="muted" style="margin-top:6px"></div>';
                h += '</div>';
            }
            h += '</section>';

            h += '<section class="cdp-card cdp-card-subs">';
            h += '<div class="cdp-card-head">';
            h += '<h3>Subscriptions (' + activeSubs.length + (deletedSubs.length && isAdminRole ? ' + ' + deletedSubs.length + ' deleted' : '') + ')</h3>';
            h += '<button class="tb-btn" onclick="openAddSub(\'' + esc(customerId) + '\')">+ Add</button>';
            h += '</div>';
            h += '<div class="cdp-sub-filter-row">';
            subFilterButtons.forEach((filterLabel) => {
                const count = Number(statusCounts[filterLabel] || 0);
                h += '<button class="tb-btn ' + (detailSubFilter === filterLabel ? 'act' : '') + '" onclick="setCustomerDetailSubFilter(\'' + filterLabel + '\')">' + filterLabel + ' (' + count + ')</button>';
            });
            h += '</div>';
            h += '<div class="cdp-sub-list">';
            if (!filteredSubscriptions.length) {
                h += '<div class="muted">No subscriptions for selected filter.</div>';
            } else {
                filteredSubscriptions.forEach((s) => {
                    const actionSubId = String(s.subId || s.subPk || s.id || '');
                    const safeActionSubId = actionSubId.replace(/'/g, "\\'");
                    const subQty = (s.defaultQty !== null && s.defaultQty !== undefined) ? Number(s.defaultQty) : Number(s.qty || 0);
                    const subStatus = String(s.status || 'ACTIVE').toUpperCase();
                    const isDeleted = !!s.deletedAt;
                    const subBilling = subBillingMap[actionSubId] || {
                        tentativeAmount: 0,
                        billedAmount: 0,
                        unbilledAmount: 0,
                        paidAmount: 0,
                        pendingAmount: 0
                    };
                    h += '<div class="cdp-sub-item' + (isDeleted ? ' cdp-sub-deleted' : '') + '">';
                    h += '<div class="cdp-sub-top"><b>' + esc(s.productName || s.productId || '-') + '</b><span class="st ' + getSubStatusClass(subStatus) + '">' + esc(subStatus) + '</span></div>';
                    h += '<div class="cdp-sub-meta">' + fmt(subQty) + ' / day - ' + esc(String(s.shift || 'MORNING').toLowerCase()) + (Number(s.price || 0) > 0 ? (' - Rs ' + fmt(Number(s.price || 0)) + '/L') : '') + '</div>';
                    if (isDeleted) {
                        h += '<div class="cdp-sub-meta" style="margin-top:4px;font-size:11px;color:var(--err)">&#x1F5D1; Deleted' + (s.deletedBy ? ' by ' + esc(s.deletedBy) : '') + (s.deletedAt ? ' on ' + s.deletedAt.slice(0, 10) : '') + '</div>';
                    } else {
                        h += '<div class="cdp-sub-meta" style="margin-top:4px;font-size:11px;color:var(--muted)">';
                        h += 'Tentative Rs ' + fmt(subBilling.tentativeAmount) + ' | ';
                        h += 'Billed Rs ' + fmt(subBilling.billedAmount) + ' | ';
                        h += 'Unbilled Rs ' + fmt(subBilling.unbilledAmount) + ' | ';
                        h += 'Pending Rs ' + fmt(subBilling.pendingAmount);
                        h += '</div>';
                    }
                    h += '<div class="cdp-sub-actions">';
                    if (isDeleted) {
                        h += '<button class="ib ib-g" onclick="restoreSubscriptionFromDetail(\'' + safeActionSubId + '\',\'' + esc(customerId) + '\')">&#x21A9; Restore</button>';
                    } else {
                        h += '<button class="ib ib-m" onclick="editCustomerSubscriptionQty(\'' + actionSubId + '\',' + Number(subQty || 0) + ',\'' + esc(customerId) + '\')">Edit</button>';
                        if (subStatus === 'ACTIVE') h += '<button class="ib ib-y" onclick="changeSubStatus(\'' + actionSubId + '\',\'PAUSED\',\'' + esc(customerId) + '\')">Pause</button>';
                        if (subStatus === 'PAUSED') h += '<button class="ib ib-g" onclick="changeSubStatus(\'' + actionSubId + '\',\'ACTIVE\',\'' + esc(customerId) + '\')">Resume</button>';
                        h += '<button class="ib ib-r" onclick="changeSubStatus(\'' + actionSubId + '\',\'STOPPED\',\'' + esc(customerId) + '\')">Stop</button>';
                        h += '<button class="ib ib-r" onclick="deleteSubscriptionFromDetail(\'' + safeActionSubId + '\',\'' + esc(customerId) + '\')">Delete</button>';
                    }
                    h += '</div>';
                    h += '</div>';
                });
            }
            h += '</div>';
            h += '</section>';

            h += '<section class="cdp-card cdp-card-billing">';
            h += '<h3>Billing & Payments</h3>';
            h += '<div class="cdp-billing-block">';
            h += '<div class="cdp-billing-title">Current Month (' + esc(monthValue) + ')</div>';
            h += '<div class="cdp-detail-line"><span>Tentative Total:</span><b>Rs ' + fmt(monthTentative) + '</b></div>';
            h += '<div class="cdp-detail-line"><span>Billed:</span><b>Rs ' + fmt(monthBilled) + '</b></div>';
            h += '<div class="cdp-detail-line"><span>Unbilled:</span><b>Rs ' + fmt(monthUnbilled) + '</b></div>';
            h += '<div class="cdp-detail-line"><span>Paid:</span><b class="cdp-paid">Rs ' + fmt(monthPaid) + '</b></div>';
            h += '<div class="cdp-detail-line"><span>Pending (Full Month):</span><b class="' + (monthPending > 0 ? 'cdp-due' : 'cdp-paid') + '">Rs ' + fmt(monthPending) + '</b></div>';
            h += '<div class="cdp-detail-line"><span>Billed Due:</span><b class="' + (monthBilledDue > 0 ? 'cdp-due' : 'cdp-paid') + '">Rs ' + fmt(monthBilledDue) + '</b></div>';
            h += '</div>';
            h += '<div class="cdp-billing-block">';
            h += '<div class="cdp-billing-title">Overall</div>';
            h += '<div class="cdp-detail-line"><span>Total Payable (Account):</span><b>Rs ' + fmt(accountPayable) + '</b></div>';
            h += '<div class="cdp-detail-line"><span>Outstanding Balance:</span><b class="' + (outstandingAllTime > 0 ? 'cdp-due' : 'cdp-paid') + '">Rs ' + fmt(outstandingAllTime) + '</b></div>';
            h += '</div>';
            h += '<div class="cdp-billing-actions">';
            h += '<button class="tb-btn" onclick="openPayModal(\'' + esc(customerId) + '\',' + Math.max(0, monthPending) + ')">Record Payment</button>';
            h += '<button class="tb-btn" onclick="showLedger(\'' + esc(customerId) + '\')">Payment History</button>';
            h += '</div>';
            h += '</section>';

            h += '</div>';

            h += '<div class="cdp-section-title">Delivery Calendar</div>';
            h += '<div class="cdp-calendar-toolbar">';
            h += '<div class="fi"><label>Select Month</label><select id="cdCalMonth" onchange="changeCustomerDetailMonth(this.value)">' + monthOptions + '</select></div>';
            h += '<div class="fi"><label>Show Subscription</label><select id="cdCalSubFilter" onchange="setCustomerDetailCalendarFilter(\'sub\', this.value)"><option value="' + esc(currentSubFilter) + '">' + (currentSubFilter ? esc(currentSubFilter) : 'All Subscriptions') + '</option></select></div>';
            h += '<div class="fi"><label>Filter by Product</label><select id="cdCalProdFilter" onchange="setCustomerDetailCalendarFilter(\'product\', this.value)"><option value="' + esc(currentProductFilter) + '">' + (currentProductFilter ? esc(currentProductFilter) : 'All Products') + '</option></select></div>';
            h += '</div>';
            h += '<div class="cdp-calendar-actions">';
            h += '<button class="tb-btn" onclick="createCustomerShareLinkFromDetail()">Customer Link + QR</button>';
            h += '<button class="tb-btn" onclick="openSubCal(\'' + esc(customerId) + '\',\'' + esc(c.name || customerId).replace(/'/g, "\\'") + '\')">Advanced Calendar</button>';
            h += '<button class="tb-btn" onclick="openCustomerWhatsappWidget()">WhatsApp Customer</button>';
            h += '<button class="tb-btn" onclick="openCustomerCallLink()">Call Customer</button>';
            h += '<button class="tb-btn" onclick="openCustomerMapLink()">Map</button>';
            h += '<button class="tb-btn" onclick="changeCustomerDetailMonth(\'' + esc(monthValue) + '\')">Refresh Calendar</button>';
            h += '</div>';
            h += '<div id="cdShareBox" class="cdp-share-box" style="display:none"></div>';
            h += '<div id="cdCalendarGrid" class="cdp-calendar-shell"></div>';
            h += '<div class="cdp-calendar-hint">Click a day for day logs. Click product line to change qty / pause / skip. Use customer link for shareable summary + QR.</div>';
            h += '</div>';

            if ($('cdView')) $('cdView').innerHTML = h;
            renderCustomerDetailCalendarGrid();
        }

        async function openDetail(cid, options = {}) {
            const opts = options && typeof options === 'object' ? options : {};
            const background = !!opts.background;
            const focusCalendar = !!opts.focusCalendar;
            const customerId = String(cid || '').trim();
            if (!customerId) return;
            $('custDetailModal').classList.add('open');
            const previousOpenCid = String(_s.openDetailCid || '');
            if (String(_s.openDetailCid || '') !== customerId) {
                _s.detailEditMode = false;
                _s.detailSubFilter = 'ALL';
            }
            _s.openDetailCid = customerId;
            const canKeepView = background
                && previousOpenCid === customerId
                && $('custDetailModal')
                && $('custDetailModal').classList.contains('open')
                && $('cdView')
                && String($('cdView').innerHTML || '').trim().length > 0;
            if ($('cdView') && !canKeepView) {
                $('cdView').innerHTML = '<div class="ld"><div class="sp"></div> Loading customer profile...</div>';
            }

            try {
                await ensureUsersCache();
                const sameCustomerCal = _s.detailCalCtx && String(_s.detailCalCtx.customerId || '') === customerId;
                const currentMonth = sameCustomerCal && _s.detailCalCtx.month
                    ? _s.detailCalCtx.month
                    : (($('monthSel') && $('monthSel').value) ? $('monthSel').value : new Date().toISOString().slice(0, 7));

                const canReuseCalendar = sameCustomerCal
                    && String(_s.detailCalCtx.month || '') === currentMonth
                    && _s.detailCalCtx.calendar;
                const canReuseBills = _s.detailBillingCtx
                    && String(_s.detailBillingCtx.customerId || '') === customerId
                    && String(_s.detailBillingCtx.month || '') === currentMonth;

                const [customerOut, prefOut, calOut, billsOut, subsOut] = await Promise.all([
                    API.getCustomerDetail(customerId),
                    API.getCustomerPreferences(customerId).catch(() => ({})),
                    canReuseCalendar ? Promise.resolve(_s.detailCalCtx.calendar) : API.getCustomerCalendar(customerId, currentMonth).catch(() => null),
                    canReuseBills ? Promise.resolve(_s.detailBillingCtx.rows || []) : API.getBills(currentMonth, customerId).catch(() => []),
                    API.getSubscriptions(customerId).catch(() => [])
                ]);

                const normalizeDetailSub = (row) => {
                    const src = row && typeof row === 'object' ? row : {};
                    const subId = String(src.subId || src.sub_id || src.subscriptionId || src.id || '').trim();
                    const qtyValue = src.defaultQty !== undefined && src.defaultQty !== null
                        ? src.defaultQty
                        : (src.qty !== undefined ? src.qty : src.default_qty);
                    return {
                        subPk: src.subPk !== undefined && src.subPk !== null ? Number(src.subPk) : (src.id !== undefined && src.id !== null ? Number(src.id) : null),
                        subId,
                        customerId: String(src.customerId || customerId || '').trim(),
                        productId: String(src.productId || src.product_id || '').trim(),
                        productName: String(src.productName || src.product_name || src.productId || src.product_id || '').trim(),
                        qty: Number(qtyValue || 0),
                        defaultQty: Number(qtyValue || 0),
                        pattern: String(src.pattern || src.scheduleType || src.schedule_type || 'DAILY').toUpperCase(),
                        schedule: src.schedule !== undefined ? src.schedule : (src.scheduleJson !== undefined ? src.scheduleJson : src.schedule_json),
                        shift: String(src.shift || 'MORNING').toUpperCase(),
                        status: String(src.status || 'ACTIVE').toUpperCase(),
                        startDate: src.startDate || src.start_date || null,
                        price: Number(src.price || 0)
                    };
                };

                const detailSubsPrimary = Array.isArray(customerOut && customerOut.subscriptions) ? customerOut.subscriptions : [];
                const detailSubsFallback = Array.isArray(subsOut) ? subsOut : [];
                const primaryById = new Set(
                    detailSubsPrimary
                        .map((s) => String(s && (s.subId || s.sub_id || s.subscriptionId || s.id) || '').trim())
                        .filter(Boolean)
                );
                const mergedSubs = [
                    ...detailSubsPrimary.map(normalizeDetailSub),
                    ...detailSubsFallback
                        .filter((s) => {
                            const id = String(s && (s.subId || s.sub_id || s.subscriptionId || s.id) || '').trim();
                            return id && !primaryById.has(id);
                        })
                        .map(normalizeDetailSub)
                ];
                const detailCustomer = {
                    ...(customerOut || {}),
                    subscriptions: mergedSubs.length ? mergedSubs : detailSubsPrimary
                };

                const previousCtx = sameCustomerCal ? _s.detailCalCtx : null;
                _s.detailViewModel = {
                    customer: detailCustomer,
                    pref: prefOut || {},
                    month: currentMonth
                };
                _s.detailCalCtx = {
                    customerId,
                    customerName: detailCustomer.name || customerId,
                    month: currentMonth,
                    calendar: calOut || { month: currentMonth, days: [], summary: {} },
                    subFilter: previousCtx ? (previousCtx.subFilter || '') : '',
                    productFilter: previousCtx ? (previousCtx.productFilter || '') : ''
                };
                _s.detailBillingCtx = {
                    customerId,
                    month: currentMonth,
                    rows: Array.isArray(billsOut) ? billsOut : []
                };
                _s.subCalCtx = {
                    customerId,
                    customerName: detailCustomer.name || customerId,
                    month: currentMonth,
                    view: 'GRID',
                    productFilter: '',
                    calendar: _s.detailCalCtx.calendar,
                    customerDetail: {
                        customerId: detailCustomer.customerId,
                        name: detailCustomer.name,
                        mobile: detailCustomer.mobile,
                        address: detailCustomer.address,
                        areaId: detailCustomer.areaId,
                        lat: detailCustomer.lat,
                        lng: detailCustomer.lng
                    }
                };

                renderCustomerDetailView();
                if (focusCalendar) {
                    setTimeout(() => {
                        const calendarRoot = $('cdCalendarGrid');
                        if (calendarRoot && calendarRoot.scrollIntoView) {
                            calendarRoot.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }
                    }, 40);
                }
            } catch (e) {
                if ($('cdView')) $('cdView').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load customer profile') + '</div>';
            }
        }

        function parseContactNumbers(raw) {
            return Array.from(new Set(
                String(raw || '')
                    .split(/[\n,]/)
                    .map((item) => String(item || '').trim())
                    .filter(Boolean)
            ));
        }

        async function saveCustomerProfile(cid) {
            try {
                const payload = {
                    name: String($('cdName') ? $('cdName').value : '').trim(),
                    mobile: String($('cdMobile') ? $('cdMobile').value : '').trim(),
                    address: String($('cdAddress') ? $('cdAddress').value : '').trim(),
                    areaId: String($('cdAreaId') ? $('cdAreaId').value : '').trim(),
                    subArea: String($('cdSubArea') ? $('cdSubArea').value : '').trim(),
                    deliveryUserId: String($('cdDeliveryUser') ? $('cdDeliveryUser').value : '').trim() || null,
                    marketingBy: String($('cdMarketingBy') ? $('cdMarketingBy').value : '').trim() || null,
                    paymentMode: String($('cdPaymentMode') ? $('cdPaymentMode').value : 'CASH').toUpperCase(),
                    status: String($('cdStatus') ? $('cdStatus').value : 'ACTIVE').toUpperCase(),
                    prevBalance: Number($('cdPrevBalance') ? $('cdPrevBalance').value : 0) || 0,
                    balance: Number($('cdBalance') ? $('cdBalance').value : 0) || 0,
                    email: String($('cdEmail') ? $('cdEmail').value : '').trim() || null
                };
                if (!payload.name || !payload.mobile) {
                    if ($('cdSaveMsg')) $('cdSaveMsg').innerHTML = '<span style="color:var(--err)">Name and Primary Mobile are required</span>';
                    return;
                }
                const customerResult = await API.updateCustomer(cid, payload);
                const contactNumbers = parseContactNumbers($('cdContactNumbers') ? $('cdContactNumbers').value : '');
                await API.updateCustomerPreferences(cid, { contactNumbers });
                if (customerResult && customerResult.pendingApproval) {
                    toast('Profile update request submitted for approval', 'in');
                    if ($('cdSaveMsg')) $('cdSaveMsg').innerHTML = '<span style="color:var(--warn)">Update queued for admin approval</span>';
                } else {
                    toast('Customer profile updated', 'ok');
                    if ($('cdSaveMsg')) $('cdSaveMsg').innerHTML = '<span style="color:var(--ok)">Saved successfully</span>';
                }
                await Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs()
                ]);
                await openDetail(cid);
            } catch (e) {
                if ($('cdSaveMsg')) $('cdSaveMsg').innerHTML = '<span style="color:var(--err)">' + esc(e.message || 'Unable to save profile') + '</span>';
                toast(e.message || 'Unable to save profile', 'er');
            }
        }

        async function changeSubStatus(subId, status, cid) {
            try {
                if (!subId) {
                    toast('Subscription identifier missing. Refresh and try again.', 'er');
                    return;
                }
                await API.changeSubscriptionStatus(subId, status, 'Admin action');
                toast('Subscription ' + status.toLowerCase(), 'ok');
                openDetail(cid);
            } catch (e) { toast(e.message, 'er'); }
        }

        async function deleteSubscriptionFromDetail(subId, cid) {
            const subscriptionId = String(subId || '').trim();
            const customerId = String(cid || '').trim();
            if (!subscriptionId) { toast('Subscription identifier missing', 'er'); return; }

            const isAdmin = String(_s.role || '').toUpperCase() === 'ADMIN';
            const confirmMsg = isAdmin
                ? 'Delete this subscription?\n\nAs admin, this is a SOFT DELETE ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â it can be restored later from the "Deleted" filter in the customer\'s subscription list.'
                : 'Request deletion of this subscription?\n\nA request will be sent to the admin for approval. The subscription will NOT be deleted until an admin approves it.';

            if (!confirm(confirmMsg)) return;
            try {
                const out = await API.deleteSubscription(subscriptionId);
                if (out && out.pendingApproval) {
                    toast('Deletion request raised ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â pending admin approval', 'in');
                } else {
                    toast('Subscription deleted (can be restored by admin)', 'ok');
                }
                if (_s.openDetailCid && $('custDetailModal') && $('custDetailModal').classList.contains('open')) {
                    _s.detailViewModel = null;
                    await openDetail(customerId || _s.openDetailCid);
                }
                Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false, noCache: true }),
                    loadKPIs({ noCache: true })
                ]).catch(() => { });
            } catch (e) {
                toast(e.message || 'Unable to delete subscription', 'er');
            }
        }

        async function restoreSubscriptionFromDetail(subId, cid) {
            const subscriptionId = String(subId || '').trim();
            const customerId = String(cid || '').trim();
            if (!subscriptionId) { toast('Subscription identifier missing', 'er'); return; }
            if (!confirm('Restore this deleted subscription? It will be set back to ACTIVE.')) return;
            try {
                await API.restoreSubscription(subscriptionId);
                toast('Subscription restored!', 'ok');
                if (_s.openDetailCid && $('custDetailModal') && $('custDetailModal').classList.contains('open')) {
                    _s.detailViewModel = null;
                    await openDetail(customerId || _s.openDetailCid);
                }
                Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false, noCache: true }),
                    loadKPIs({ noCache: true })
                ]).catch(() => { });
            } catch (e) {
                toast(e.message || 'Unable to restore subscription', 'er');
            }
        }

        async function deleteCustomerFromDetail(cid) {
            const customerId = String(cid || '').trim();
            if (!customerId) {
                toast('Customer identifier missing', 'er');
                return;
            }

            const modeInput = prompt(
                'Delete customer mode:\n1 = Delete customer + all subscription/delivery history\n2 = Delete customer only and keep old subscription/delivery history\nEnter 1 or 2',
                '1'
            );
            if (modeInput === null) return;
            const mode = String(modeInput || '').trim().toUpperCase();
            let deleteLinkedData = true;
            if (mode === '1' || mode === 'DELETE' || mode === 'ALL') {
                deleteLinkedData = true;
            } else if (mode === '2' || mode === 'KEEP' || mode === 'HISTORY') {
                deleteLinkedData = false;
            } else {
                toast('Invalid option. Use 1 (delete all) or 2 (keep history).', 'wa');
                return;
            }

            const finalMsg = deleteLinkedData
                ? 'Confirm hard delete? Customer + linked subscriptions + delivery history will be permanently removed.'
                : 'Confirm customer delete with history kept? Customer will be hidden and active subscriptions will be stopped.';
            if (!confirm(finalMsg)) return;

            try {
                const out = await API.deleteCustomer(customerId, { deleteLinkedData });
                if (out && out.pendingApproval) {
                    toast('Customer delete request queued for approval', 'in');
                } else if (String(out?.mode || '') === 'SOFT_DELETE_KEEP_HISTORY') {
                    toast('Customer deleted and history kept', 'ok');
                } else {
                    toast('Customer and linked data deleted', 'ok');
                }
                closeModal();
                await Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false, noCache: true }),
                    loadKPIs({ noCache: true })
                ]);
            } catch (e) {
                toast(e.message || 'Unable to delete customer', 'er');
            }
        }

        /* --- CREATE CUSTOMER --- */
        function openNewCustModal() {
            $('newCustModal').classList.add('open');
            $('ncBal').value = 0;
            const radios = document.getElementsByName('custType');
            if (radios && radios.length > 0) {
                radios[0].checked = true; // Default New
            }
            toggleCustType();
            refreshNcSubAreaOptions();
        }

        function toggleCustType() {
            const selectedType = document.querySelector('input[name="custType"]:checked');
            const balanceWrap = $('divNcBal');
            const balanceInput = $('ncBal');
            if (!balanceWrap) return;
            const type = selectedType ? selectedType.value : 'new';
            balanceWrap.style.display = type === 'existing' ? 'block' : 'none';
            if (type !== 'existing' && balanceInput) {
                balanceInput.value = 0;
            }
        }

        async function createCustomer() {
            try {
                const deliveryOverrideEl = $('ncDboy');
                const data = {
                    name: $('ncName').value.trim(),
                    mobile: $('ncMobile').value.trim(),
                    address: $('ncAddr').value.trim(),
                    areaId: $('ncArea').value,
                    subArea: $('ncSubArea').value.trim(),
                    deliveryUserId: deliveryOverrideEl && deliveryOverrideEl.value ? deliveryOverrideEl.value : null,
                    marketingBy: $('ncMarket').value,
                    status: $('ncStatus').value,
                    paymentMode: $('ncPay').value,
                    initialBalance: Number($('ncBal').value) || 0,
                    lat: $('ncLat').value ? Number($('ncLat').value) : null,
                    lng: $('ncLng').value ? Number($('ncLng').value) : null,
                    housePhotoUrl: $('ncPhoto').value || null,
                    email: $('ncEmail').value.trim()
                };

                if (!data.name || !data.mobile || !data.areaId) {
                    $('ncMsg').innerHTML = '<span style="color:var(--err)">Name, Mobile and Area are required</span>';
                    return;
                }

                $('ncMsg').innerHTML = '<span style="color:var(--pri)">&#x23F3; Creating customer...</span>';
                const result = await API.createCustomer(data);

                $('ncMsg').innerHTML = '<span style="color:var(--ok)">&#x2705; Created: ' + result.customerId + '</span>';
                toast('Customer created!', 'ok');
                closeModal();
                await Promise.all([
                    loadGrid({ showLoading: false }),
                    loadKPIs()
                ]);
            } catch (e) {
                $('ncMsg').innerHTML = '<span style="color:var(--err)">' + e.message + '</span>';
            }
        }

        // Stubs for GPS and Photo (GAS parity)
        function getGPS() {
            if (!navigator.geolocation) { toast('Geolocation not supported', 'er'); return; }
            $('gpsStatus').textContent = '&#x1F4CD; Fetching...';
            navigator.geolocation.getCurrentPosition(pos => {
                $('ncLat').value = pos.coords.latitude;
                $('ncLng').value = pos.coords.longitude;
                $('gpsStatus').textContent = '&#x1F4CD; Linked (' + pos.coords.latitude.toFixed(4) + ')';
                toast('Location captured!', 'ok');
            }, err => {
                $('gpsStatus').textContent = '? Failed';
                toast('GPS Error: ' + err.message, 'er');
            });
        }

        function takePhoto() {
            toast('Camera widget coming soon. Using placeholder link.', 'in');
            $('ncPhoto').value = 'https://via.placeholder.com/300?text=House+Photo';
            $('photoStatus').textContent = '? Captured';
        }

        /* --- ADD SUBSCRIPTION --- */
        async function openAddSub(cid) {
            $('addSubModal').classList.add('open');
            $('asCid').value = cid;
            $('asQty').value = 1;
            $('asScheduleType').value = 'DAILY';
            $('asStartDate').value = new Date().toISOString().slice(0, 10);
            $('asPrice').value = '';
            seedWeekdaysQty(1);
            onAddSubScheduleTypeChange();
            // Populate products
            const prods = await API.getProducts();
            const sel = $('asProd');
            sel.innerHTML = '';
            prods.forEach(p => sel.innerHTML += `<option value="${p.productId}">${p.name}</option>`);
        }

        function seedWeekdaysQty(defaultQty) {
            const qty = Number(defaultQty) || 1;
            $('asSunQty').value = 0;
            $('asMonQty').value = qty;
            $('asTueQty').value = qty;
            $('asWedQty').value = qty;
            $('asThuQty').value = qty;
            $('asFriQty').value = qty;
            $('asSatQty').value = qty;
        }

        function onAddSubScheduleTypeChange() {
            const isWeekdays = String($('asScheduleType').value || '').toUpperCase() === 'WEEKDAYS';
            $('asWeekdaysEditor').style.display = isWeekdays ? '' : 'none';
            if (!isWeekdays) return;

            const hasValue = ['asSunQty', 'asMonQty', 'asTueQty', 'asWedQty', 'asThuQty', 'asFriQty', 'asSatQty']
                .some(id => String($(id).value || '').trim() !== '');
            if (!hasValue) {
                seedWeekdaysQty(Number($('asQty').value) || 1);
            }
        }

        function readWeekdayScheduleFromForm(defaultQty) {
            const fallback = Number(defaultQty) || 1;
            const val = (id, fb = fallback) => {
                const n = Number($(id).value);
                return Number.isFinite(n) ? Math.max(0, n) : Math.max(0, fb);
            };
            return {
                sun: val('asSunQty', 0),
                mon: val('asMonQty'),
                tue: val('asTueQty'),
                wed: val('asWedQty'),
                thu: val('asThuQty'),
                fri: val('asFriQty'),
                sat: val('asSatQty')
            };
        }

        async function saveNewSub() {
            try {
                const cid = $('asCid').value;
                const parsedDefaultQty = Number($('asQty').value);
                const defaultQty = Number.isFinite(parsedDefaultQty) ? Math.max(0, parsedDefaultQty) : 1;
                const scheduleType = String($('asScheduleType').value || 'DAILY').toUpperCase();
                const rawPrice = String($('asPrice').value || '').trim();
                const payload = {
                    customerId: cid,
                    productId: $('asProd').value,
                    defaultQty,
                    shift: $('asShift').value,
                    startDate: $('asStartDate').value || null,
                    scheduleType,
                    price: rawPrice === '' ? null : Number(rawPrice)
                };

                if (payload.price !== null && !Number.isFinite(payload.price)) {
                    throw new Error('Invalid custom price');
                }
                if (scheduleType === 'WEEKDAYS') {
                    payload.scheduleJson = readWeekdayScheduleFromForm(defaultQty);
                }

                await API.createSubscription(payload);
                toast('Subscription added!', 'ok');
                closeModal();
                openDetail(cid); // Refresh details
                await Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs()
                ]);
            } catch (e) { toast(e.message, 'er'); }
        }

        /* --- EDIT PRODUCT --- */
        function openEditProd(pid, name, cat, unit, price, status) {
            $('editProdModal').classList.add('open');
            $('epId').value = pid;
            $('epName').value = name;
            $('epCat').value = cat || 'Dairy';
            $('epUnit').value = unit;
            $('epPrice').value = price;
            $('epStatus').value = status;
        }

        async function saveProdEdit() {
            try {
                await API.updateProduct($('epId').value, {
                    name: $('epName').value,
                    category: $('epCat').value,
                    unit: $('epUnit').value,
                    price: Number($('epPrice').value),
                    status: $('epStatus').value
                });
                toast('Product updated!', 'ok');
                closeModal();
                loadProducts();
            } catch (e) { toast(e.message, 'er'); }
        }

        /* --- GENERATE DELIVERIES --- */
        function openGenModal() {
            $('genModal').classList.add('open');
            $('genDate').value = new Date().toISOString().slice(0, 10);
            $('genMonth').value = new Date().toISOString().slice(0, 7); // YYYY-MM
            $('genMsg').innerHTML = '';
        }

        async function generateDel() {
            const date = $('genDate').value;
            const shift = $('genShift').value;
            $('genMsg').innerHTML = '<div class="ld"><div class="sp"></div> Generating Deliveries...</div>';

            try {
                const res = await API.generateDeliveries(date, shift);
                $('genMsg').innerHTML = '<span style="color:var(--ok)">&#x2705; Generated ' + res.generated + ' deliveries</span>';
                toast('Delivery generation complete!', 'ok');
                await Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs()
                ]);
            } catch (e) {
                $('genMsg').innerHTML = '<span style="color:var(--err)">' + e.message + '</span>';
            }
        }

        async function generateBills() {
            const month = (($('genMonth') && $('genMonth').value) || ($('monthSel') && $('monthSel').value) || new Date().toISOString().slice(0, 7));
            $('genMsg').innerHTML = '<div class="ld"><div class="sp"></div> Generating Bills...</div>';

            try {
                const res = await API.generateBills(month);
                const generated = Number(
                    (res && res.billsGenerated !== undefined) ? res.billsGenerated
                        : ((res && res.generated !== undefined) ? res.generated
                            : ((res && res.count !== undefined) ? res.count : 0))
                ) || 0;
                $('genMsg').innerHTML = '<span style="color:var(--ok)">&#x2705; Generated ' + generated + ' bills</span>';
                toast('Bill generation complete!', 'ok');
                await Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs()
                ]);
            } catch (e) {
                $('genMsg').innerHTML = '<span style="color:var(--err)">' + e.message + '</span>';
            }
        }

        async function generateBillsForSelectedMonth() {
            const month = (($('monthSel') && $('monthSel').value) || new Date().toISOString().slice(0, 7));
            if (!month) {
                toast('Select a month first', 'wa');
                return;
            }
            if (!confirm('Generate bills for ' + month + '?')) return;
            closeModal();
            try {
                const res = await API.generateBills(month);
                const generated = Number(
                    (res && res.billsGenerated !== undefined) ? res.billsGenerated
                        : ((res && res.generated !== undefined) ? res.generated
                            : ((res && res.count !== undefined) ? res.count : 0))
                ) || 0;
                toast('Bills generated for ' + month + ': ' + generated, 'ok');
                await Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs({ noCache: true })
                ]);
            } catch (e) {
                toast(e.message || 'Unable to generate bills', 'er');
            }
        }

        /* --- MONITOR --- */
        function openMonitorTrackQuick(date, field, value, status) {
            const day = String(date || new Date().toISOString().slice(0, 10));
            showTab('pTrack');
            if ($('trackDate')) $('trackDate').value = day;
            if ($('trackShift')) $('trackShift').value = '';
            if ($('trackArea')) $('trackArea').value = '';
            if ($('trackProduct')) $('trackProduct').value = '';
            if ($('trackUser')) $('trackUser').value = '';
            if ($('trackMarketing')) $('trackMarketing').value = '';
            if ($('trackCustomerId')) $('trackCustomerId').value = '';
            if ($('trackSearch')) $('trackSearch').value = '';
            if ($('trackStatus')) $('trackStatus').value = status || '';
            if (field && $(field)) $(field).value = value || '';
            loadTracking();
        }

        function openMonitorRequestsQuick() {
            showTab('pRequests');
            if ($('reqStatusFilter')) $('reqStatusFilter').value = 'PENDING';
            loadRequests();
        }

        async function loadMonitor() {
            const host = $('monitorContent');
            if (!host) return;
            host.innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
            try {
                const monitorDate = new Date().toISOString().slice(0, 10);
                const [summaryRs, dailyRs] = await Promise.allSettled([
                    API.getGridSummary($('monthSel').value),
                    API.getDailyMonitor(monitorDate, '')
                ]);
                if (summaryRs.status !== 'fulfilled') {
                    throw summaryRs.reason || new Error('Unable to load monitor summary');
                }

                const s = summaryRs.value || {};
                let h = '<div class="kpis">';
                h += '<div class="sb" style="cursor:pointer" onclick="openKpiDrill(\'CUSTOMERS\')"><span class="kl">Total Customers</span><span class="kv" style="color:var(--pri)">' + fmt(s.totalCustomers || 0) + '</span></div>';
                h += '<div class="sb" style="cursor:pointer" onclick="openKpiDrill(\'ACTIVE\')"><span class="kl">Active</span><span class="kv" style="color:var(--ok)">' + fmt(s.activeCustomers || 0) + '</span></div>';
                h += '<div class="sb" style="cursor:pointer" onclick="openKpiDrill(\'MONTH_BILL\')"><span class="kl">Month Bill</span><span class="kv">Rs ' + fmt(s.monthBill || 0) + '</span></div>';
                h += '<div class="sb" style="cursor:pointer" onclick="openKpiDrill(\'MONTH_PAID\')"><span class="kl">Paid</span><span class="kv" style="color:var(--ok)">Rs ' + fmt(s.monthPaid || 0) + '</span></div>';
                h += '<div class="sb" style="cursor:pointer" onclick="openKpiDrill(\'OUTSTANDING\')"><span class="kl">Outstanding</span><span class="kv" style="color:var(--err)">Rs ' + fmt(s.outstanding || 0) + '</span></div>';
                h += '<div class="sb" style="cursor:pointer" onclick="openMonitorTrackQuick(\'' + monitorDate + '\',\'\',\'\',\'\')"><span class="kl">Today Done</span><span class="kv">' + fmt(s.todayDone || 0) + '/' + fmt(s.todayDeliveries || 0) + '</span></div>';
                h += '</div>';

                if (dailyRs.status === 'fulfilled') {
                    const dm = dailyRs.value || {};
                    const ex = dm.exceptionSummary || {};
                    const ord = dm.orderSummary || {};
                    const wf = dm.workflowSummary || {};
                    const rows = Array.isArray(dm.rows) ? dm.rows : [];
                    const byArea = {};
                    const byMarketing = {};
                    const byDelivery = {};

                    rows.forEach((r) => {
                        const status = String(r.status || '').toUpperCase();
                        const areaId = String(r.areaId || r.area || 'UNASSIGNED');
                        const marketingBy = String(r.marketingBy || '');
                        const deliveryBoy = String(r.deliveryBoy || '');
                        if (!byArea[areaId]) byArea[areaId] = { label: String(r.area || areaId), total: 0, done: 0, pending: 0 };
                        byArea[areaId].total += 1;
                        if (status === 'DONE') byArea[areaId].done += 1;
                        if (status === 'PENDING') byArea[areaId].pending += 1;

                        if (marketingBy) {
                            if (!byMarketing[marketingBy]) byMarketing[marketingBy] = { total: 0, done: 0, pending: 0 };
                            byMarketing[marketingBy].total += 1;
                            if (status === 'DONE') byMarketing[marketingBy].done += 1;
                            if (status === 'PENDING') byMarketing[marketingBy].pending += 1;
                        }

                        if (deliveryBoy) {
                            if (!byDelivery[deliveryBoy]) byDelivery[deliveryBoy] = { total: 0, done: 0, pending: 0 };
                            byDelivery[deliveryBoy].total += 1;
                            if (status === 'DONE') byDelivery[deliveryBoy].done += 1;
                            if (status === 'PENDING') byDelivery[deliveryBoy].pending += 1;
                        }
                    });

                    h += '<div style="display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px;margin-top:12px">';
                    h += '<div class="sb" style="cursor:pointer" onclick="openMonitorTrackQuick(\'' + monitorDate + '\',\'\',\'\',\'\')"><span class="kl">Today Deliveries</span><span class="kv">' + fmt(dm.totalDeliveries || 0) + '</span></div>';
                    h += '<div class="sb" style="cursor:pointer" onclick="openMonitorTrackQuick(\'' + monitorDate + '\',\'\',\'\',\'PENDING\')"><span class="kl">Pending</span><span class="kv" style="color:var(--warn)">' + fmt(dm.pending || 0) + '</span></div>';
                    h += '<div class="sb" style="cursor:pointer" onclick="openMonitorTrackQuick(\'' + monitorDate + '\',\'\',\'\',\'DONE\')"><span class="kl">Completed</span><span class="kv" style="color:var(--ok)">' + fmt(dm.completed || 0) + '</span></div>';
                    h += '<div class="sb"><span class="kl">Delivery Boys Active</span><span class="kv">' + fmt(dm.boysActive || 0) + '</span></div>';
                    h += '<div class="sb" style="cursor:pointer" onclick="openMonitorRequestsQuick()"><span class="kl">Exceptions Open</span><span class="kv" style="color:var(--err)">' + fmt(ex.open || 0) + '</span></div>';
                    h += '<div class="sb"><span class="kl">Workflow Issues</span><span class="kv" style="color:var(--warn)">' + fmt((wf.outboxDead || 0) + (wf.sagaFailed || 0)) + '</span></div>';
                    h += '</div>';

                    h += '<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:12px">';
                    h += '<div class="C" style="padding:0;overflow:auto"><h3 style="padding:10px 10px 0 10px">By Area</h3><table><thead><tr><th>Area</th><th>Total</th><th>Done</th><th>Pending</th><th></th></tr></thead><tbody>';
                    const areaEntries = Object.entries(byArea).sort((a, b) => b[1].total - a[1].total);
                    if (!areaEntries.length) {
                        h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No area rows</td></tr>';
                    } else {
                        areaEntries.slice(0, 8).forEach(([areaId, stat]) => {
                            const safeArea = String(areaId || '').replace(/'/g, "\\'");
                            h += '<tr><td><b>' + esc(stat.label || areaId) + '</b><div style="font-size:11px;color:var(--muted)">' + esc(areaId) + '</div></td><td>' + stat.total + '</td><td>' + stat.done + '</td><td>' + stat.pending + '</td><td><button class="tb-btn" onclick="openMonitorTrackQuick(\'' + monitorDate + '\',\'trackArea\',\'' + safeArea + '\',\'\')">Open</button></td></tr>';
                        });
                    }
                    h += '</tbody></table></div>';

                    h += '<div class="C" style="padding:0;overflow:auto"><h3 style="padding:10px 10px 0 10px">By Marketing</h3><table><thead><tr><th>Marketing</th><th>Total</th><th>Done</th><th>Pending</th><th></th></tr></thead><tbody>';
                    const marketingEntries = Object.entries(byMarketing).sort((a, b) => b[1].total - a[1].total);
                    if (!marketingEntries.length) {
                        h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No marketing rows</td></tr>';
                    } else {
                        marketingEntries.slice(0, 8).forEach(([marketingBy, stat]) => {
                            const safeMarketing = String(marketingBy || '').replace(/'/g, "\\'");
                            h += '<tr><td>' + esc(marketingBy) + '</td><td>' + stat.total + '</td><td>' + stat.done + '</td><td>' + stat.pending + '</td><td><button class="tb-btn" onclick="openMonitorTrackQuick(\'' + monitorDate + '\',\'trackMarketing\',\'' + safeMarketing + '\',\'\')">Open</button></td></tr>';
                        });
                    }
                    h += '</tbody></table></div>';

                    h += '<div class="C" style="padding:0;overflow:auto"><h3 style="padding:10px 10px 0 10px">By Delivery Boy</h3><table><thead><tr><th>Delivery</th><th>Total</th><th>Done</th><th>Pending</th><th></th></tr></thead><tbody>';
                    const deliveryEntries = Object.entries(byDelivery).sort((a, b) => b[1].total - a[1].total);
                    if (!deliveryEntries.length) {
                        h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No delivery rows</td></tr>';
                    } else {
                        deliveryEntries.slice(0, 8).forEach(([deliveryBoy, stat]) => {
                            const safeDelivery = String(deliveryBoy || '').replace(/'/g, "\\'");
                            h += '<tr><td>' + esc(deliveryBoy) + '</td><td>' + stat.total + '</td><td>' + stat.done + '</td><td>' + stat.pending + '</td><td><button class="tb-btn" onclick="openMonitorTrackQuick(\'' + monitorDate + '\',\'trackUser\',\'' + safeDelivery + '\',\'\')">Open</button></td></tr>';
                        });
                    }
                    h += '</tbody></table></div>';
                    h += '</div>';

                    h += '<div class="C" style="margin-top:12px;padding:0;overflow:auto">';
                    h += '<h3 style="padding:10px 10px 0 10px">Today Delivery Rows</h3>';
                    h += '<table><thead><tr><th>Customer</th><th>Area</th><th>Product</th><th>Shift</th><th>Qty</th><th>Status</th><th>Delivery</th><th>Marketing</th><th>Action</th></tr></thead><tbody>';
                    if (!rows.length) {
                        h += '<tr><td colspan="9" style="text-align:center;color:var(--muted)">No deliveries for selected date</td></tr>';
                    } else {
                        rows.slice(0, 60).forEach((r) => {
                            const safeCid = String(r.customerId || '').replace(/'/g, "\\'");
                            h += '<tr>';
                            h += '<td><b>' + esc(r.customer || r.customerId || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(r.customerId || '-') + '</div></td>';
                            h += '<td>' + esc(r.area || r.areaId || '-') + '</td>';
                            h += '<td>' + esc(r.product || r.productId || '-') + '</td>';
                            h += '<td>' + esc(r.shift || '-') + '</td>';
                            h += '<td>' + fmt(Number(r.quantity || 0)) + '</td>';
                            h += '<td>' + esc(r.status || '-') + '</td>';
                            h += '<td>' + esc(r.deliveryBoy || '-') + '</td>';
                            h += '<td>' + esc(r.marketingBy || '-') + '</td>';
                            h += '<td>' + (safeCid ? ('<button class="tb-btn" onclick="openDetail(\'' + safeCid + '\')">Profile</button>') : '-') + '</td>';
                            h += '</tr>';
                        });
                    }
                    h += '</tbody></table></div>';

                    h += '<div class="C" style="margin-top:12px">';
                    h += '<div style="font-size:12px"><b>Workflow:</b> Outbox Pending ' + fmt(wf.outboxPending || 0) + ', Outbox Dead ' + fmt(wf.outboxDead || 0) + ', Saga Failed ' + fmt(wf.sagaFailed || 0) + '</div>';
                    h += '<div style="font-size:12px;margin-top:4px"><b>Orders:</b> Total ' + fmt(ord.total || 0) + ' | NEW ' + fmt(ord.byState?.NEW || 0) + ' | ASSIGNED ' + fmt(ord.byState?.ASSIGNED || 0) + ' | FAILED ' + fmt(ord.byState?.FAILED || 0) + '</div>';
                    h += '<div style="font-size:12px;margin-top:4px"><b>ETA:</b> evaluated ' + fmt(dm.etaSummary?.evaluatedDeliveries || 0) + ' | on-time ' + fmt(dm.etaSummary?.onTimeRate || 0) + '%</div>';
                    h += '</div>';
                } else {
                    h += '<div class="C" style="margin-top:12px;color:var(--muted)">Detailed daily monitor is available for admin users.</div>';
                }

                host.innerHTML = h;
                ensureResponsiveTables(host);
            } catch (e) {
                host.innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load monitor') + '</div>';
            }
        }

        /* --- AREAS --- */
        function parseSubAreaInput(text) {
            return String(text || '')
                .split(/[\n,]/g)
                .map(x => x.trim())
                .filter(Boolean)
                .filter((v, i, arr) => arr.findIndex(a => a.toLowerCase() === v.toLowerCase()) === i);
        }

        function refreshAreaSelectors(areas) {
            const list = Array.isArray(areas) ? areas : [];
            _areaSubMap = {};
            const ncArea = $('ncArea');
            const areaSel = $('areaSel');
            const apAreaSel = $('apAreaSel');
            const trackArea = $('trackArea');
            if (ncArea) ncArea.innerHTML = '<option value="">-- Select Area --</option>';
            if (areaSel) areaSel.innerHTML = '<option value="">All Areas</option>';
            if (apAreaSel) apAreaSel.innerHTML = '<option value="">-- Select Area --</option>';
            if (trackArea) trackArea.innerHTML = '<option value="">All Areas</option>';
            list.forEach(a => {
                const opt = '<option value="' + a.areaId + '">' + esc(a.name || a.areaId) + '</option>';
                if (ncArea) ncArea.innerHTML += opt;
                if (areaSel) areaSel.innerHTML += opt;
                if (apAreaSel) apAreaSel.innerHTML += opt;
                if (trackArea) trackArea.innerHTML += opt;
                _areaSubMap[a.areaId] = Array.isArray(a.subAreas) ? a.subAreas : [];
            });
            refreshNcSubAreaOptions();
        }

        function refreshNcSubAreaOptions() {
            const areaId = $('ncArea') ? $('ncArea').value : '';
            const list = _areaSubMap[areaId] || [];
            const dl = $('ncSubAreaList');
            if (!dl) return;
            dl.innerHTML = list.map(x => '<option value="' + esc(x) + '"></option>').join('');
        }

        async function loadAreas() {
            try {
                const areas = await API.getAreas();
                refreshAreaSelectors(areas);
                let h = '<table><thead><tr><th>ID</th><th>Name</th><th>Sub Areas</th><th>Edit</th></tr></thead><tbody>';
                areas.forEach(a => {
                    const subAreas = Array.isArray(a.subAreas) && a.subAreas.length ? a.subAreas.join(', ') : '-';
                    const subEsc = (Array.isArray(a.subAreas) ? a.subAreas : []).join('|').replace(/'/g, '&#39;');
                    h += `<tr><td>${esc(a.areaId)}</td><td>${esc(a.name || '-')}</td><td>${esc(subAreas)}</td>
                    <td><button class="tb-btn" onclick="openEditArea('${a.areaId}','${esc(a.name || '')}','${subEsc}')">Edit</button></td></tr>`;
                });
                h += '</tbody></table>';
                $('areaList').innerHTML = h;
                ensureResponsiveTables('areaList');
                await ensureUsersCache();
                refreshAreaAssignmentDeliveryOptions();
                await loadAreaProductAssignmentsPanel();
            } catch (e) { $('areaList').innerHTML = `<div style="color:var(--err)">${esc(e.message)}</div>`; }
        }

        function refreshAreaAssignmentDeliveryOptions() {
            const sel = $('apQuickDelivery');
            if (!sel) return;
            const previous = String(sel.value || '');
            let h = '<option value="">-- Keep per-row --</option>';
            const users = getDeliveryAssigneeUsers();
            users.forEach((u) => {
                h += '<option value="' + esc(u.email) + '">' + esc(u.name || u.email) + '</option>';
            });
            sel.innerHTML = h;
            if (previous && users.some((u) => String(u.email) === previous)) {
                sel.value = previous;
            }
        }

        async function loadAreaProductAssignmentsPanel() {
            const host = $('areaProductAssignList');
            if (!host) return;
            const areaId = $('apAreaSel') ? String($('apAreaSel').value || '') : '';
            if (!areaId) {
                host.innerHTML = '<div class="muted">Select an area to manage product-level delivery assignment.</div>';
                return;
            }
            host.innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
            try {
                await ensureUsersCache();
                refreshAreaAssignmentDeliveryOptions();
                const [products, assignments] = await Promise.all([
                    API.getProducts(),
                    API.getAreaProductAssignments({ areaId })
                ]);
                const search = $('apProdSearch') ? String($('apProdSearch').value || '').trim().toLowerCase() : '';
                const rows = Array.isArray(products) ? products : [];
                const assignmentMap = new Map();
                (Array.isArray(assignments) ? assignments : []).forEach((a) => {
                    assignmentMap.set(String(a.productId || ''), a);
                });

                let h = '<table><thead><tr><th>Product ID</th><th>Product</th><th>Current Assignee</th><th>Set Assignee</th></tr></thead><tbody>';
                let count = 0;
                rows.forEach((p, idx) => {
                    const pid = String(p.productId || p.product_id || '');
                    const pname = String(p.name || pid);
                    const hay = (pid + ' ' + pname).toLowerCase();
                    if (search && !hay.includes(search)) return;
                    const asn = assignmentMap.get(pid) || null;
                    const currentName = asn ? (asn.deliveryUserName || asn.deliveryUserId || '-') : '-';
                    const currentEmail = asn ? (asn.deliveryUserId || '') : '';
                    const rowSelId = 'apAssignSel_' + idx;
                    count += 1;

                    h += '<tr data-ap-product="' + esc(pid) + '">';
                    h += '<td>' + esc(pid) + '</td>';
                    h += '<td>' + esc(pname) + '</td>';
                    h += '<td><div>' + esc(currentName) + '</div><div style="font-size:11px;color:var(--muted)">' + esc(currentEmail || '-') + '</div></td>';
                    h += '<td><select id="' + rowSelId + '" data-ap-product-select="' + esc(pid) + '">';
                    h += '<option value="">-- Unassign --</option>';
                    getDeliveryAssigneeUsers().forEach((u) => {
                        const sel = String(u.email || '') === String(currentEmail || '') ? ' selected' : '';
                        h += '<option value="' + esc(u.email) + '"' + sel + '>' + esc(u.name || u.email) + '</option>';
                    });
                    h += '</select></td>';
                    h += '</tr>';
                });
                if (!count) {
                    h += '<tr><td colspan="4" style="text-align:center;color:var(--muted)">No products match this filter</td></tr>';
                }
                h += '</tbody></table>';
                host.innerHTML = h;
                ensureResponsiveTables(host);
            } catch (e) {
                host.innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Failed to load area-product assignments') + '</div>';
            }
        }

        async function saveAreaProductAssignmentsBulk() {
            const areaId = $('apAreaSel') ? String($('apAreaSel').value || '') : '';
            if (!areaId) {
                toast('Select area first', 'er');
                return;
            }
            const quick = $('apQuickDelivery') ? String($('apQuickDelivery').value || '') : '';
            const rows = Array.from(document.querySelectorAll('#areaProductAssignList [data-ap-product]'));
            if (!rows.length) {
                toast('No products to assign', 'wa');
                return;
            }

            const items = rows.map((row) => {
                const productId = String(row.getAttribute('data-ap-product') || '');
                const sel = row.querySelector('select[data-ap-product-select]');
                const selected = quick || String(sel && sel.value ? sel.value : '');
                return { areaId, productId, deliveryUserId: selected };
            }).filter((x) => x.areaId && x.productId);

            try {
                const out = await API.bulkUpsertAreaProductAssignments(items, { replaceArea: false, areaId });
                toast('Area-product assignment saved: ' + Number(out?.applied || items.length), 'ok');
                await loadAreaProductAssignmentsPanel();
            } catch (e) {
                toast(e.message || 'Unable to save area-product assignment', 'er');
            }
        }

        async function addArea() {
            try {
                await API.createArea({
                    areaId: $('newAreaId').value.trim(),
                    name: $('newAreaName').value.trim(),
                    subAreas: parseSubAreaInput($('newAreaSubs').value)
                });
                $('newAreaSubs').value = '';
                toast('Area added!', 'ok'); loadAreas();
            } catch (e) { toast(e.message, 'er'); }
        }

        function openEditArea(id, name, subAreasText) {
            $('editAreaModal').classList.add('open');
            $('eaId').value = id;
            $('eaName').value = name;
            $('eaSubs').value = String(subAreasText || '').split('|').filter(Boolean).join(', ');
        }

        async function saveAreaEdit() {
            try {
                await API.updateArea($('eaId').value, {
                    name: $('eaName').value,
                    subAreas: parseSubAreaInput($('eaSubs').value)
                });
                toast('Area updated', 'ok');
                $('editAreaModal').classList.remove('open');
                loadAreas();
            } catch (e) { toast(e.message, 'er'); }
        }

        /* --- EXPORT --- */
        function doExport() {
            if (!_s.gridData || !_s.gridData.customers) { toast('No data to export', 'wa'); return; }
            const month = $('monthSel').value;
            const dim = new Date(parseInt(month.split('-')[0]), parseInt(month.split('-')[1]), 0).getDate();
            let csv = 'Name,Mobile,Area,Product,Qty';
            for (let d = 1; d <= dim; d++) csv += ',' + d;
            csv += ',Total,Amount,PrevBal,Paid,Balance\n';
            _s.gridData.customers.forEach(c => {
                const billing = getGridRowCustomerBilling(c);
                csv += '"' + (c.name || '').replace(/"/g, '""') + '",' + c.mobile + ',' + c.areaId + ',' + (c.productName || '') + ',' + c.defaultQty;
                for (let d = 1; d <= dim; d++) { csv += ',' + ((c.days[d - 1] && c.days[d - 1].qty) || ''); }
                csv += ',' + c.totalQty + ',' + billing.total + ',' + billing.prev + ',' + billing.paid + ',' + billing.balance + '\n';
            });
            const blob = new Blob([csv], { type: 'text/csv' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a'); a.href = url; a.download = 'EarlyBird_' + month + '.csv'; a.click();
            URL.revokeObjectURL(url);
            toast('Exported ' + _s.gridData.customers.length + ' rows', 'ok');
        }

        async function sendAllBills() {
            const month = $('monthSel') ? $('monthSel').value : new Date().toISOString().slice(0, 7);
            if (!month) { toast('Month is required', 'er'); return; }
            if (!confirm('Send monthly bills for ' + month + '?')) return;
            try {
                const out = await API.bulkSendBills(month);
                const sent = Number(out?.sent || out?.successCount || out?.count || out?.total || 0);
                toast('Bills sent via WhatsApp' + (sent > 0 ? (': ' + sent) : ''), 'ok');
                await loadKPIs();
            } catch (e) {
                toast(e.message || 'Unable to send bills', 'er');
            }
        }

        function showSendBillsInfo() {
            alert(
                'Send All Bills flow:\n' +
                '1. Uses selected month from the grid filter.\n' +
                '2. Calls API endpoint /api/whatsapp/bulk-send-bills.\n' +
                '3. Sends monthly bill message to customer mobiles via configured WhatsApp setup.\n' +
                '4. Success count is shown after dispatch.'
            );
        }

        async function downloadImportTemplate(entity) {
            try {
                const key = String(entity || 'customers').toLowerCase();
                const csv = await API.getImportTemplate(key);
                const fileName = key + '_template.csv';
                downloadTextAsFileLocal(String(csv || ''), fileName, 'text/csv');
                toast('Template downloaded: ' + fileName, 'ok');
            } catch (e) {
                toast(e.message || 'Unable to download template', 'er');
            }
        }

        function downloadReconcileTemplate() {
            const header = [
                'date',
                'description',
                'amount',
                'ref'
            ];
            const sample = [
                '2026-02-01',
                'UPI COLLECTION CUST001',
                '520',
                'UPIREF12345'
            ];
            const csv = header.join(',') + '\n' + sample.join(',') + '\n';
            downloadTextAsFileLocal(csv, 'reconciliation_template.csv', 'text/csv');
            toast('Template downloaded: reconciliation_template.csv', 'ok');
        }

        function downloadTextAsFileLocal(text, fileName, mimeType) {
            const writer = window.EarlyBirdDownloadTextAsFile;
            if (typeof writer === 'function') {
                writer(text, fileName, mimeType || 'text/plain');
                return;
            }
            const blob = new Blob([String(text || '')], { type: mimeType || 'text/plain' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = fileName || 'download.txt';
            a.click();
            URL.revokeObjectURL(url);
        }

        function openQuickListModal(title) {
            if (!$('quickListModal')) return;
            $('quickListModal').classList.add('open');
            if ($('quickListTitle')) $('quickListTitle').textContent = title || 'Quick View';
            if ($('quickListBody')) $('quickListBody').innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
        }

        function closeQuickListModal() {
            if ($('quickListModal')) $('quickListModal').classList.remove('open');
            if ($('quickListBody')) $('quickListBody').innerHTML = '';
        }

        function openQuickCustomer(customerId) {
            closeQuickListModal();
            if (!customerId) return;
            openDetail(String(customerId));
        }

        function quickPayCustomer(customerId, amount) {
            closeQuickListModal();
            if (!customerId) return;
            openPayModal(String(customerId), Number(amount || 0));
        }

        function openKpiDrill(type) {
            const mode = String(type || '').toUpperCase();
            const today = new Date().toISOString().slice(0, 10);
            if (mode === 'CUSTOMERS') {
                showTab('pGrid');
                if ($('statusSel')) $('statusSel').value = '';
                if ($('searchBox')) $('searchBox').value = '';
                _s.page = 1;
                loadGrid({ showLoading: false });
                return;
            }
            if (mode === 'ACTIVE') {
                showTab('pGrid');
                if ($('statusSel')) $('statusSel').value = 'ACTIVE';
                _s.page = 1;
                loadGrid({ showLoading: false });
                return;
            }
            if (mode === 'OVERDUE') {
                showOverdue();
                return;
            }
            if (mode === 'OUTSTANDING') {
                showPendingBills();
                return;
            }
            if (mode === 'TODAY_TOTAL') {
                showTab('pTrack');
                if ($('trackDate')) $('trackDate').value = today;
                if ($('trackStatus')) $('trackStatus').value = '';
                loadTracking();
                return;
            }
            if (mode === 'TODAY_DONE') {
                showTab('pTrack');
                if ($('trackDate')) $('trackDate').value = today;
                if ($('trackStatus')) $('trackStatus').value = 'DONE';
                loadTracking();
                return;
            }
            if (mode === 'MONTH_BILL') {
                showMonthBills();
                return;
            }
            if (mode === 'MONTH_PAID') {
                showMonthPayments();
            }
        }

        async function showPendingBills() {
            const month = $('monthSel') ? $('monthSel').value : new Date().toISOString().slice(0, 7);
            openQuickListModal('Pending Bills - ' + month);
            try {
                const rowsRaw = await API.getBills(month, '', '', 'UNPAID');
                const rows = (Array.isArray(rowsRaw) ? rowsRaw : [])
                    .filter((r) => Number(r.balance || 0) > 0)
                    .sort((a, b) => Number(b.balance || 0) - Number(a.balance || 0));
                if (!rows.length) {
                    $('quickListBody').innerHTML = '<div class="muted">No pending bills found for ' + esc(month) + '.</div>';
                    return;
                }
                let h = '<table><thead><tr><th>Customer</th><th>Bill Amount</th><th>Paid</th><th>Balance</th><th>Status</th><th>Actions</th></tr></thead><tbody>';
                rows.forEach((r) => {
                    const cid = String(r.customerId || '');
                    const safeCid = cid.replace(/'/g, "\\'");
                    const bal = Number(r.balance || 0);
                    const amount = Number(r.amount || 0);
                    const paid = Number(r.paidAmount || r.paid_amount || 0);
                    h += '<tr>';
                    h += '<td><b>' + esc(r.name || cid || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(cid || '-') + '</div></td>';
                    h += '<td>Rs ' + fmt(amount) + '</td>';
                    h += '<td style="color:var(--ok)">Rs ' + fmt(paid) + '</td>';
                    h += '<td style="color:var(--err);font-weight:700">Rs ' + fmt(bal) + '</td>';
                    h += '<td>' + esc(r.status || 'UNPAID') + '</td>';
                    h += '<td class="quick-actions">';
                    h += '<button class="tb-btn" onclick="openQuickCustomer(\'' + safeCid + '\')">Profile</button> ';
                    h += '<button class="tb-btn" onclick="quickPayCustomer(\'' + safeCid + '\',' + bal + ')">Pay</button>';
                    h += '</td>';
                    h += '</tr>';
                });
                h += '</tbody></table>';
                $('quickListBody').innerHTML = h;
                ensureResponsiveTables('quickListBody');
            } catch (e) {
                $('quickListBody').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load pending bills') + '</div>';
            }
        }

        async function showMonthBills() {
            const month = $('monthSel') ? $('monthSel').value : new Date().toISOString().slice(0, 7);
            openQuickListModal('Month Bills - ' + month);
            try {
                const rowsRaw = await API.getBills(month);
                const rows = Array.isArray(rowsRaw) ? rowsRaw : [];
                if (!rows.length) {
                    $('quickListBody').innerHTML = '<div class="muted">No bills found for ' + esc(month) + '.</div>';
                    return;
                }
                let h = '<table><thead><tr><th>Customer</th><th>Bill</th><th>Paid</th><th>Balance</th><th>Status</th><th>Actions</th></tr></thead><tbody>';
                rows.forEach((r) => {
                    const cid = String(r.customerId || '');
                    const safeCid = cid.replace(/'/g, "\\'");
                    const amount = Number(r.amount || 0);
                    const paid = Number(r.paidAmount || r.paid_amount || 0);
                    const bal = Number(r.balance || 0);
                    h += '<tr>';
                    h += '<td><b>' + esc(r.name || cid || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(cid || '-') + '</div></td>';
                    h += '<td>Rs ' + fmt(amount) + '</td>';
                    h += '<td style="color:var(--ok)">Rs ' + fmt(paid) + '</td>';
                    h += '<td style="color:' + (bal > 0 ? 'var(--err)' : 'var(--ok)') + ';font-weight:700">Rs ' + fmt(bal) + '</td>';
                    h += '<td>' + esc(r.status || '-') + '</td>';
                    h += '<td class="quick-actions">';
                    h += '<button class="tb-btn" onclick="openQuickCustomer(\'' + safeCid + '\')">Profile</button>';
                    if (bal > 0) h += ' <button class="tb-btn" onclick="quickPayCustomer(\'' + safeCid + '\',' + bal + ')">Pay</button>';
                    h += '</td>';
                    h += '</tr>';
                });
                h += '</tbody></table>';
                $('quickListBody').innerHTML = h;
                ensureResponsiveTables('quickListBody');
            } catch (e) {
                $('quickListBody').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load month bills') + '</div>';
            }
        }

        async function showMonthPayments() {
            const month = $('monthSel') ? $('monthSel').value : new Date().toISOString().slice(0, 7);
            openQuickListModal('Month Payments - ' + month);
            try {
                const rowsRaw = await API.getPayments({ month });
                const rows = Array.isArray(rowsRaw) ? rowsRaw : [];
                if (!rows.length) {
                    $('quickListBody').innerHTML = '<div class="muted">No payments found for ' + esc(month) + '.</div>';
                    return;
                }
                let h = '<table><thead><tr><th>Customer</th><th>Amount</th><th>Method</th><th>Date</th><th>Reference/Notes</th><th>Actions</th></tr></thead><tbody>';
                rows.forEach((r) => {
                    const cid = String(r.customerId || '');
                    const safeCid = cid.replace(/'/g, "\\'");
                    h += '<tr>';
                    h += '<td><b>' + esc(r.customerName || cid || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(cid || '-') + '</div></td>';
                    h += '<td style="color:var(--ok);font-weight:700">Rs ' + fmt(Number(r.amount || 0)) + '</td>';
                    h += '<td>' + esc(r.method || r.mode || '-') + '</td>';
                    h += '<td>' + esc(String(r.date || '').replace('T', ' ').slice(0, 19) || '-') + '</td>';
                    h += '<td style="max-width:320px">' + esc(r.notes || r.reference || '-') + '</td>';
                    h += '<td><button class="tb-btn" onclick="openQuickCustomer(\'' + safeCid + '\')">Profile</button></td>';
                    h += '</tr>';
                });
                h += '</tbody></table>';
                $('quickListBody').innerHTML = h;
                ensureResponsiveTables('quickListBody');
            } catch (e) {
                $('quickListBody').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load month payments') + '</div>';
            }
        }

        async function showOverdue() {
            const overdueDays = 40;
            openQuickListModal('Overdue (' + overdueDays + '+ Days)');
            try {
                const rowsRaw = await API.getOverdueCustomers({ minDays: overdueDays });
                const rows = (Array.isArray(rowsRaw) ? rowsRaw : [])
                    .filter((r) => Number(r.totalDue || r.balance || 0) > 0)
                    .sort((a, b) => Number(b.totalDue || b.balance || 0) - Number(a.totalDue || a.balance || 0));
                if (!rows.length) {
                    $('quickListBody').innerHTML = '<div class="muted">No overdue ' + overdueDays + '+ day customers found.</div>';
                    return;
                }
                let h = '<table><thead><tr><th>Customer</th><th>Mobile</th><th>Overdue</th><th>Months</th><th>Oldest Due (Days)</th><th>Trust</th><th>Actions</th></tr></thead><tbody>';
                rows.forEach((r) => {
                    const cid = String(r.customerId || r.customer_id || '');
                    const safeCid = cid.replace(/'/g, "\\'");
                    const due = Number(r.totalDue || r.balance || 0);
                    h += '<tr>';
                    h += '<td><b>' + esc(r.name || cid || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(cid || '-') + '</div></td>';
                    h += '<td>' + esc(r.mobile || '-') + '</td>';
                    h += '<td style="color:var(--err);font-weight:700">Rs ' + fmt(due) + '</td>';
                    h += '<td>' + fmt(Number(r.overdueMonths || 0)) + '</td>';
                    h += '<td>' + fmt(Number(r.oldestDueDays || 0)) + '</td>';
                    h += '<td>' + (r.trustScore !== null && r.trustScore !== undefined ? (fmt(Number(r.trustScore)) + ' (' + esc(r.trustLabel || r.trustBucket || '-') + ')') : '-') + '</td>';
                    h += '<td class="quick-actions">';
                    h += '<button class="tb-btn" onclick="openQuickCustomer(\'' + safeCid + '\')">Profile</button> ';
                    h += '<button class="tb-btn" onclick="quickPayCustomer(\'' + safeCid + '\',' + due + ')">Pay</button>';
                    h += '</td>';
                    h += '</tr>';
                });
                h += '</tbody></table>';
                $('quickListBody').innerHTML = h;
                ensureResponsiveTables('quickListBody');
            } catch (e) {
                $('quickListBody').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load overdue customers') + '</div>';
            }
        }

        function showRequests() {
            showTab('pRequests');
            loadRequests();
            loadMonthWorkflowStatus();
        }

        function getPreviousMonthString() {
            const d = new Date();
            d.setDate(1);
            d.setMonth(d.getMonth() - 1);
            return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
        }

        function getRequestAuditMonth() {
            const raw = String($('reqAuditMonth') ? $('reqAuditMonth').value : '').trim();
            if (/^\d{4}-\d{2}$/.test(raw)) return raw;
            const fallback = String(($('monthSel') && $('monthSel').value) || getPreviousMonthString());
            if ($('reqAuditMonth')) $('reqAuditMonth').value = fallback;
            return fallback;
        }

        function getMonthControlSelectedMonth() {
            const raw = String($('monthCtrlMonth') ? $('monthCtrlMonth').value : '').trim();
            if (/^\d{4}-\d{2}$/.test(raw)) return raw;
            const fallback = String(($('monthSel') && $('monthSel').value) || getPreviousMonthString());
            if ($('monthCtrlMonth')) $('monthCtrlMonth').value = fallback;
            return fallback;
        }

        function openMonthControlModal() {
            const defaultMonth = String(($('monthSel') && $('monthSel').value) || getPreviousMonthString());
            if ($('monthCtrlMonth')) {
                $('monthCtrlMonth').value = defaultMonth;
            }
            if ($('monthCtrlAuditLimit') && $('reqAuditLimit')) {
                $('monthCtrlAuditLimit').value = $('reqAuditLimit').value || '500';
            }
            if ($('monthControlModal')) $('monthControlModal').classList.add('open');
            loadMonthControlStatus();
        }

        function renderMonthControlStatus(status) {
            if (!$('monthCtrlStatus')) return;
            if (!status || typeof status !== 'object') {
                $('monthCtrlStatus').innerHTML = '<span style="color:var(--warn)">No month status available</span>';
                return;
            }
            const lockColor = status.locked ? 'var(--err)' : 'var(--ok)';
            const lockLabel = status.locked ? 'LOCKED' : 'UNLOCKED';
            const lockReason = status?.lock?.reason ? (' | ' + esc(status.lock.reason)) : '';
            const lockBy = status?.lock?.updatedBy ? (' | by ' + esc(status.lock.updatedBy)) : '';
            const lockAt = status?.lock?.updatedAt ? (' | ' + esc(String(status.lock.updatedAt).replace('T', ' ').slice(0, 19))) : '';
            let h = '';
            h += '<div class="sb"><span class="kl">Month</span><span class="kv">' + esc(status.month || '-') + '</span></div>';
            h += '<div class="sb"><span class="kl">Lock</span><span class="kv" style="color:' + lockColor + '">' + lockLabel + '</span></div>';
            h += '<div class="sb"><span class="kl">Requests</span><span class="kv">' + fmt(Number(status?.requests?.total || 0)) + ' (P:' + fmt(Number(status?.requests?.pending || 0)) + ')</span></div>';
            h += '<div class="sb"><span class="kl">Payments</span><span class="kv">' + fmt(Number(status?.payments?.total || 0)) + ' | Rs ' + fmt(Number(status?.payments?.amount || 0)) + '</span></div>';
            h += '<div class="sb"><span class="kl">Reconciliation</span><span class="kv">' + fmt(Number(status?.reconciliation?.applied || 0)) + ' | Rs ' + fmt(Number(status?.reconciliation?.amount || 0)) + '</span></div>';
            h += '<div class="sb"><span class="kl">Bills</span><span class="kv">Total ' + fmt(Number(status?.bills?.total || 0)) + ' | Closed ' + fmt(Number(status?.bills?.closed || 0)) + '</span></div>';
            h += '<div style="margin-top:8px;font-size:12px;color:var(--muted)">Lock audit: ' + lockReason + lockBy + lockAt + '</div>';
            $('monthCtrlStatus').innerHTML = h;
        }

        async function loadMonthControlStatus() {
            if (!$('monthCtrlStatus')) return;
            $('monthCtrlStatus').innerHTML = '<div class="ld"><div class="sp"></div> Loading month status...</div>';
            try {
                if (!API || typeof API.getMonthWorkflowStatus !== 'function') {
                    throw new Error('Month control API is not loaded. Hard refresh (Ctrl + F5).');
                }
                const month = getMonthControlSelectedMonth();
                const status = await API.getMonthWorkflowStatus(month);
                renderMonthControlStatus(status);
            } catch (e) {
                $('monthCtrlStatus').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load month status') + '</div>';
            }
        }

        async function unlockMonthManual() {
            try {
                const month = getMonthControlSelectedMonth();
                const reason = prompt('Reason for unlocking month', 'Manual admin unlock');
                if (reason === null) return;
                if (!confirm('Unlock ' + month + ' now? Admin can edit this month immediately.')) return;
                await API.reopenMonthForAdjustments(month, reason || 'Manual admin unlock');
                toast('Month unlocked: ' + month, 'ok');
                if ($('reqAuditMonth')) $('reqAuditMonth').value = month;
                await Promise.all([
                    loadMonthControlStatus(),
                    loadMonthWorkflowStatus(),
                    loadRequests()
                ]);
            } catch (e) {
                toast(e.message || 'Unable to unlock month', 'er');
            }
        }

        async function lockMonthManual() {
            try {
                const month = getMonthControlSelectedMonth();
                const reason = prompt('Reason for locking month', 'Manual admin lock');
                if (reason === null) return;
                if (!confirm('Lock ' + month + ' now? This will regenerate bills/snapshot and stop edits.')) return;
                await API.recloseMonthAfterAdjustments(month, {
                    regenerateBills: true,
                    snapshot: true,
                    reason: reason || 'Manual admin lock'
                });
                toast('Month locked: ' + month, 'ok');
                if ($('reqAuditMonth')) $('reqAuditMonth').value = month;
                await Promise.all([
                    loadMonthControlStatus(),
                    loadMonthWorkflowStatus(),
                    loadRequests(),
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs()
                ]);
            } catch (e) {
                toast(e.message || 'Unable to lock month', 'er');
            }
        }

        async function exportMonthControlCsv() {
            try {
                const month = getMonthControlSelectedMonth();
                const auditLimit = Number($('monthCtrlAuditLimit') ? $('monthCtrlAuditLimit').value : 500);
                if ($('reqAuditLimit')) $('reqAuditLimit').value = String(auditLimit || 500);
                await API.downloadMonthlyAccountabilityCsv(month, auditLimit);
                toast('Accountability CSV exported for ' + month, 'ok');
            } catch (e) {
                toast(e.message || 'Unable to export accountability CSV', 'er');
            }
        }

        function renderMonthWorkflowStatus(status) {
            if (!$('reqMonthWorkflow')) return;
            if (!status || typeof status !== 'object') {
                $('reqMonthWorkflow').innerHTML = '<span style="color:var(--warn)">No month status available</span>';
                return;
            }
            const lockColor = status.locked ? 'var(--err)' : 'var(--ok)';
            const lockLabel = status.locked ? 'LOCKED' : 'OPEN FOR ADJUSTMENTS';
            const lockReason = status?.lock?.reason ? (' | ' + esc(status.lock.reason)) : '';
            const lockBy = status?.lock?.updatedBy ? (' | by ' + esc(status.lock.updatedBy)) : '';
            const lockAt = status?.lock?.updatedAt ? (' | ' + esc(String(status.lock.updatedAt).replace('T', ' ').slice(0, 19))) : '';
            let h = '';
            h += '<div class="sb"><span class="kl">Month</span><span class="kv">' + esc(status.month || '-') + '</span></div>';
            h += '<div class="sb"><span class="kl">Lock</span><span class="kv" style="color:' + lockColor + '">' + lockLabel + '</span></div>';
            h += '<div class="sb"><span class="kl">Requests</span><span class="kv">' + fmt(Number(status?.requests?.total || 0)) + ' (P:' + fmt(Number(status?.requests?.pending || 0)) + ')</span></div>';
            h += '<div class="sb"><span class="kl">Payments</span><span class="kv">' + fmt(Number(status?.payments?.total || 0)) + ' | Rs ' + fmt(Number(status?.payments?.amount || 0)) + '</span></div>';
            h += '<div class="sb"><span class="kl">Reconciliation</span><span class="kv">' + fmt(Number(status?.reconciliation?.applied || 0)) + ' | Rs ' + fmt(Number(status?.reconciliation?.amount || 0)) + '</span></div>';
            h += '<div class="sb"><span class="kl">Bills</span><span class="kv">Total ' + fmt(Number(status?.bills?.total || 0)) + ' | Closed ' + fmt(Number(status?.bills?.closed || 0)) + '</span></div>';
            h += '<div style="margin-top:8px;font-size:12px;color:var(--muted)">Lock audit: ' + lockReason + lockBy + lockAt + '</div>';
            $('reqMonthWorkflow').innerHTML = h;
        }

        async function loadMonthWorkflowStatus() {
            if (!$('reqMonthWorkflow')) return;
            $('reqMonthWorkflow').innerHTML = '<div class="ld"><div class="sp"></div> Loading month workflow...</div>';
            try {
                if (!API || typeof API.getMonthWorkflowStatus !== 'function') {
                    throw new Error('Month control API is not loaded. Hard refresh (Ctrl + F5).');
                }
                const month = getRequestAuditMonth();
                const status = await API.getMonthWorkflowStatus(month);
                renderMonthWorkflowStatus(status);
            } catch (e) {
                $('reqMonthWorkflow').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load month workflow status') + '</div>';
            }
        }

        async function reopenMonthAdjustments() {
            try {
                const month = getRequestAuditMonth();
                const reason = prompt('Reason for reopening month', 'Adjustment window opened by admin');
                if (reason === null) return;
                if (!confirm('Reopen and unlock ' + month + ' for previous month adjustments?')) return;
                await API.reopenMonthForAdjustments(month, reason || 'Adjustment window opened by admin');
                toast('Month reopened: ' + month, 'ok');
                await Promise.all([
                    loadMonthWorkflowStatus(),
                    loadRequests()
                ]);
            } catch (e) {
                toast(e.message || 'Unable to reopen month', 'er');
            }
        }

        async function recloseMonthAdjustments() {
            try {
                const month = getRequestAuditMonth();
                const reason = prompt('Reason for reclosing month', 'Adjustment window closed by admin');
                if (reason === null) return;
                if (!confirm('Reclose and lock ' + month + '? Bills and snapshot will be regenerated.')) return;
                await API.recloseMonthAfterAdjustments(month, {
                    regenerateBills: true,
                    snapshot: true,
                    reason: reason || 'Adjustment window closed by admin'
                });
                toast('Month reclosed and locked: ' + month, 'ok');
                await Promise.all([
                    loadMonthWorkflowStatus(),
                    loadRequests(),
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs()
                ]);
            } catch (e) {
                toast(e.message || 'Unable to reclose month', 'er');
            }
        }

        async function exportMonthAccountabilityCsv() {
            try {
                const month = getRequestAuditMonth();
                const auditLimit = Number($('reqAuditLimit') ? $('reqAuditLimit').value : 500);
                await API.downloadMonthlyAccountabilityCsv(month, auditLimit);
                toast('Accountability CSV exported for ' + month, 'ok');
            } catch (e) {
                toast(e.message || 'Unable to export accountability CSV', 'er');
            }
        }

        function openMonthlyActionsMenu() {
            if ($('monthlyActionsMonthLabel')) {
                $('monthlyActionsMonthLabel').textContent = ($('monthSel') && $('monthSel').value) ? $('monthSel').value : '-';
            }
            if ($('monthlyActionsModal')) $('monthlyActionsModal').classList.add('open');
        }

        function openEmbeddedToolModal(kind) {
            const tool = String(kind || '').toLowerCase();
            const map = {
                import: { title: 'Smart Import', url: '/smart-import.html', template: 'import' },
                reconcile: { title: 'Reconciliation', url: '/reconciliation.html', template: 'reconcile' },
                delivery: { title: 'Delivery List Generator', url: '/delivery.html', template: '' }
            };
            const cfg = map[tool];
            if (!cfg) return;
            if ($('embeddedToolTitle')) $('embeddedToolTitle').textContent = cfg.title;
            if ($('embeddedToolModal')) $('embeddedToolModal').setAttribute('data-tool', tool);
            if ($('embeddedToolTemplateBtn')) $('embeddedToolTemplateBtn').style.display = cfg.template ? '' : 'none';
            if ($('embeddedToolFrame')) {
                const params = new URLSearchParams();
                if (tool === 'delivery') {
                    const trkParams = buildTrackingShareParams(getTrackFilters());
                    trkParams.forEach((val, key) => params.set(key, val));
                }
                params.set('embedded', '1');
                const join = cfg.url.includes('?') ? '&' : '?';
                $('embeddedToolFrame').src = cfg.url + join + params.toString();
            }
            if ($('embeddedToolModal')) $('embeddedToolModal').classList.add('open');
        }

        function closeEmbeddedToolModal() {
            if ($('embeddedToolModal')) $('embeddedToolModal').classList.remove('open');
            if ($('embeddedToolFrame')) $('embeddedToolFrame').src = 'about:blank';
            queueLiveSync('embedded-close', 80);
        }

        function downloadEmbeddedToolTemplate() {
            const tool = $('embeddedToolModal') ? String($('embeddedToolModal').getAttribute('data-tool') || '') : '';
            if (tool === 'import') {
                downloadImportTemplate('customers');
                return;
            }
            if (tool === 'reconcile') {
                downloadReconcileTemplate();
                return;
            }
            toast('Template not available for this module', 'wa');
        }

        function doImport() {
            openEmbeddedToolModal('import');
        }

        function openQrBilling() {
            window.location.href = '/qr-billing.html';
        }

        function openReconciliation() {
            openEmbeddedToolModal('reconcile');
        }

        function openDeliveryGenerator() {
            showTab('pTrack');
            if ($('trackDate') && !$('trackDate').value) {
                $('trackDate').value = new Date().toISOString().slice(0, 10);
            }
            if ($('trackArea') && $('areaSel') && $('areaSel').value) $('trackArea').value = $('areaSel').value;
            if ($('trackShift') && $('shiftSel') && $('shiftSel').value) $('trackShift').value = $('shiftSel').value;
            if ($('trackProduct') && $('productSel') && $('productSel').value) $('trackProduct').value = $('productSel').value;
            if ($('trackSearch') && $('searchBox') && $('searchBox').value) $('trackSearch').value = String($('searchBox').value || '').trim();
            loadTracking();
        }

        function closeActionMenu(node) {
            const wrap = node && node.closest ? node.closest('details') : null;
            if (wrap) wrap.removeAttribute('open');
        }

        function toggleAdvancedFilter() {
            const next = !Boolean(_s.advancedFiltersVisible);
            _s.advancedFiltersVisible = next;
            ['shiftSel', 'dboySel', 'statusSel', 'productSel'].forEach((id) => {
                const el = $(id);
                if (el) el.style.display = next ? '' : 'none';
            });
            toast(next ? 'Advanced filters shown' : 'Advanced filters hidden', 'in');
        }

        function getNotifTitle(row) {
            const data = (row && typeof row.data === 'object') ? row.data : {};
            return String(data.title || data.subject || row.type || 'Alert').trim() || 'Alert';
        }

        function getNotifMessage(row) {
            const data = (row && typeof row.data === 'object') ? row.data : {};
            const direct = String(data.message || data.note || data.details || '').trim();
            if (direct) return direct;
            const parts = [];
            if (row.customerId) parts.push('Customer: ' + row.customerId);
            if (row.category) parts.push('Category: ' + row.category);
            if (row.type) parts.push('Type: ' + row.type);
            return parts.join(' | ') || 'No additional details';
        }

        function findNotifById(alertId) {
            const id = String(alertId || '').trim();
            if (!id) return null;
            const rows = Array.isArray(_s.notifItems) ? _s.notifItems : [];
            return rows.find((r) => String(r.alertId || '').trim() === id) || null;
        }

        function extractNotifCustomerId(row) {
            if (!row || typeof row !== 'object') return '';
            const data = (row.data && typeof row.data === 'object') ? row.data : {};
            const candidates = [
                row.customerId,
                data.customerId,
                data.customer_id,
                data.cid,
                data.customer
            ];
            for (const c of candidates) {
                const v = String(c || '').trim();
                if (v) return v;
            }
            return '';
        }

        function extractNotifMonth(row) {
            if (!row || typeof row !== 'object') return '';
            const data = (row.data && typeof row.data === 'object') ? row.data : {};
            const candidates = [data.month, data.billingMonth, data.billMonth];
            for (const c of candidates) {
                const v = String(c || '').trim();
                if (/^\d{4}-\d{2}$/.test(v)) return v;
            }
            return '';
        }

        function extractNotifLink(row) {
            if (!row || typeof row !== 'object') return '';
            const data = (row.data && typeof row.data === 'object') ? row.data : {};
            const candidates = [
                data.link,
                data.url,
                data.href,
                data.route,
                data.path,
                row.link,
                row.url
            ];
            for (const c of candidates) {
                const v = String(c || '').trim();
                if (!v) continue;
                if (/^https?:\/\//i.test(v)) return v;
                if (v.startsWith('/')) return v;
                if (/^[a-z0-9_\-./]+(\?.*)?(#.*)?$/i.test(v)) return v;
            }
            const msg = getNotifMessage(row);
            const match = String(msg || '').match(/https?:\/\/[^\s]+/i);
            return match ? String(match[0] || '') : '';
        }

        function openNotificationUrl(rawLink) {
            const link = String(rawLink || '').trim();
            if (!link) return false;
            if (/^https?:\/\//i.test(link)) {
                window.location.href = link;
                return true;
            }
            if (link.startsWith('/')) {
                window.location.href = link;
                return true;
            }
            if (/^[a-z0-9_\-./]+(\?.*)?(#.*)?$/i.test(link)) {
                window.location.href = '/' + link.replace(/^\/+/, '');
                return true;
            }
            return false;
        }

        function formatNotifTime(iso) {
            const d = new Date(String(iso || ''));
            if (Number.isNaN(d.getTime())) return '-';
            const diffMin = Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000));
            if (diffMin < 1) return 'Just now';
            if (diffMin < 60) return diffMin + 'm ago';
            const diffHour = Math.floor(diffMin / 60);
            if (diffHour < 24) return diffHour + 'h ago';
            return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
        }

        function renderNotifCenter(rows) {
            const list = $('notifList');
            const summary = $('notifSummary');
            const items = Array.isArray(rows) ? rows : [];
            const unread = items.filter((r) => String(r.status || '').toUpperCase() === 'UNREAD').length;

            if (summary) {
                summary.textContent = items.length + ' alerts | ' + unread + ' unread';
            }
            if (!list) return;

            if (!items.length) {
                list.innerHTML = '<div class="muted">No notifications available.</div>';
                return;
            }

            const h = items.map((r) => {
                const alertId = String(r.alertId || '').replace(/'/g, "\\'");
                const isUnread = String(r.status || '').toUpperCase() === 'UNREAD';
                return '<div class="notif-item' + (isUnread ? ' unread' : '') + '">' +
                    '<b>' + esc(getNotifTitle(r)) + '</b>' +
                    '<div class="nt">' + esc(getNotifMessage(r)) + '</div>' +
                    '<div class="nt">[' + esc(String(r.category || 'GENERAL')) + '] ' + esc(formatNotifTime(r.createdAt)) + '</div>' +
                    '<div class="notif-row-actions">' +
                    '<button class="tb-btn" onclick="openNotifContext(\'' + alertId + '\')">Open</button>' +
                    (isUnread ? '<button class="tb-btn" onclick="markNotifRead(\'' + alertId + '\')">Read</button>' : '') +
                    '<button class="tb-btn" onclick="dismissNotif(\'' + alertId + '\')">Dismiss</button>' +
                    '</div>' +
                    '</div>';
            }).join('');
            list.innerHTML = h;
        }

        let _notifBadgeLastMs = 0;
        const _NOTIF_BADGE_MIN_INTERVAL_MS = 30000; // 30-second minimum between DB calls
        async function refreshNotifBadge(force) {
            const now = Date.now();
            if (!force && (now - _notifBadgeLastMs) < _NOTIF_BADGE_MIN_INTERVAL_MS) return;
            _notifBadgeLastMs = now;
            try {
                const out = await API.getUnreadAlertCount();
                const unread = Number(out?.count || 0);
                if ($('nBdg')) {
                    $('nBdg').textContent = unread > 99 ? '99+' : String(unread);
                    $('nBdg').style.display = unread > 0 ? 'inline-block' : 'none';
                }
            } catch (_e) {
                if ($('nBdg')) $('nBdg').style.display = 'none';
            }
        }

        async function loadNotifCenter(options = {}) {
            const force = !!options.force;
            const now = Date.now();
            if (!force && Array.isArray(_s.notifItems) && _s.notifItems.length && (now - Number(_s.notifLastLoadAt || 0) < 15000)) {
                renderNotifCenter(_s.notifItems);
                return;
            }
            if ($('notifList')) $('notifList').innerHTML = '<div class="ld"><div class="sp"></div> Loading notifications...</div>';
            try {
                const limit = Number(options.limit || 40);
                const rows = await API.getMyAlerts(Number.isFinite(limit) ? limit : 40);
                _s.notifItems = Array.isArray(rows) ? rows : [];
                _s.notifLastLoadAt = Date.now();
                renderNotifCenter(_s.notifItems);
            } catch (e) {
                if ($('notifList')) $('notifList').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load notifications') + '</div>';
            } finally {
                refreshNotifBadge();
            }
        }

        async function refreshNotifCenter() {
            await loadNotifCenter({ force: true });
        }

        function openAlertsCenterPage() {
            window.location.href = '/alerts.html';
        }

        function closeNotifCenter() {
            const panel = $('notifPanel');
            if (!panel) return;
            panel.classList.remove('open');
            _s.notifOpen = false;
        }

        async function toggleNotifCenter(evt) {
            if (evt && evt.stopPropagation) evt.stopPropagation();
            const panel = $('notifPanel');
            if (!panel) return;
            const nextOpen = !panel.classList.contains('open');
            if (!nextOpen) {
                closeNotifCenter();
                return;
            }
            panel.classList.add('open');
            _s.notifOpen = true;
            await loadNotifCenter({ force: true });
        }

        async function markNotifRead(alertId) {
            const id = String(alertId || '').trim();
            if (!id) return;
            try {
                await API.markAlertRead(id);
                _s.notifItems = (_s.notifItems || []).map((r) => String(r.alertId || '') === id ? { ...r, status: 'READ' } : r);
                renderNotifCenter(_s.notifItems);
                refreshNotifBadge();
            } catch (e) {
                toast(e.message || 'Unable to mark as read', 'er');
            }
        }

        async function markNotifReadSilent(alertId) {
            const id = String(alertId || '').trim();
            if (!id) return;
            const row = findNotifById(id);
            const isUnread = String(row?.status || '').toUpperCase() === 'UNREAD';
            if (!isUnread) return;
            try {
                await API.markAlertRead(id);
            } catch (_e) {
                // Continue navigation even if read call fails.
            }
            _s.notifItems = (_s.notifItems || []).map((r) => String(r.alertId || '') === id ? { ...r, status: 'READ' } : r);
            renderNotifCenter(_s.notifItems);
            refreshNotifBadge();
        }

        async function dismissNotif(alertId) {
            const id = String(alertId || '').trim();
            if (!id) return;
            try {
                await API.dismissAlert(id);
                _s.notifItems = (_s.notifItems || []).filter((r) => String(r.alertId || '') !== id);
                renderNotifCenter(_s.notifItems);
                refreshNotifBadge();
            } catch (e) {
                toast(e.message || 'Unable to dismiss notification', 'er');
            }
        }

        async function markAllNotifRead() {
            const unread = (_s.notifItems || []).filter((r) => String(r.status || '').toUpperCase() === 'UNREAD');
            if (!unread.length) {
                toast('No unread notifications', 'in');
                return;
            }
            try {
                await Promise.all(unread.map((r) => API.markAlertRead(r.alertId)));
                _s.notifItems = (_s.notifItems || []).map((r) => ({ ...r, status: 'READ' }));
                renderNotifCenter(_s.notifItems);
                refreshNotifBadge();
                toast('All notifications marked read', 'ok');
            } catch (e) {
                toast(e.message || 'Unable to mark all as read', 'er');
            }
        }

        async function openNotifContext(alertId) {
            const id = String(alertId || '').trim();
            if (!id) return;
            const row = findNotifById(id);
            if (!row) {
                toast('Notification context not found', 'wa');
                return;
            }

            await markNotifReadSilent(id);

            const directLink = extractNotifLink(row);
            if (openNotificationUrl(directLink)) {
                closeNotifCenter();
                return;
            }

            const data = (row.data && typeof row.data === 'object') ? row.data : {};
            const type = String(row.type || data.type || '').toUpperCase();
            const category = String(row.category || data.category || '').toUpperCase();
            const customerId = extractNotifCustomerId(row);
            const month = extractNotifMonth(row);
            const alertDate = String(data.date || '').trim();
            const alertUser = String(data.user || data.deliveryUserId || '').trim();

            if (month && $('monthSel')) {
                $('monthSel').value = month;
            }

            closeNotifCenter();

            if (customerId) {
                showTab('pGrid');
                if ($('searchBox')) $('searchBox').value = customerId;
                await Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs()
                ]);
                await openDetail(customerId, {
                    focusCalendar: category === 'OPERATIONAL' || type === 'CONSECUTIVE_MISS'
                });
                return;
            }

            if (type === 'NEW_REQUEST' || category === 'REQUEST' || category === 'ADMIN') {
                showRequests();
                return;
            }

            if (type === 'DELIVERY_DELAYED' || category === 'OPERATIONAL') {
                showTab('pTrack');
                if (alertDate && $('trackDate')) $('trackDate').value = alertDate;
                if (alertUser && $('trackUser')) {
                    const hasOption = Array.from($('trackUser').options || []).some((o) => String(o.value || '').toLowerCase() === alertUser.toLowerCase());
                    if (hasOption) $('trackUser').value = alertUser;
                }
                loadTracking();
                return;
            }

            if (type === 'LOW_STOCK' || category === 'SUPPLY') {
                showTab('pProducts');
                loadProducts();
                return;
            }

            if (category === 'ANALYTICS' || type === 'SUMMARY') {
                showTab('pMonitor');
                loadMonitor();
                return;
            }

            showTab('pGrid');
            await Promise.all([
                loadGrid({ showLoading: false, refreshKPIs: false }),
                loadKPIs()
            ]);
        }

        function updateLiveSyncState(text, ok) {
            if (!$('liveSyncState')) return;
            $('liveSyncState').textContent = String(text || 'Live: --');
            $('liveSyncState').style.color = ok === false ? 'var(--err)' : '#8fb8ff';
        }

        function isTypingInForm() {
            const active = document.activeElement;
            if (!active) return false;
            const tag = String(active.tagName || '').toUpperCase();
            return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable;
        }

        function currentVisiblePanelId() {
            const panel = document.querySelector('.panel.show');
            return panel ? String(panel.id || '') : '';
        }

        function hasOpenEditingModal() {
            const openModal = document.querySelector('.modal-bg.open');
            return !!openModal;
        }

        function queueLiveSync(reason = 'queued', delayMs = 120) {
            const wait = Math.max(0, Number(delayMs) || 0);
            if (_s.liveSyncKickTimer) clearTimeout(_s.liveSyncKickTimer);
            _s.liveSyncKickTimer = setTimeout(() => {
                _s.liveSyncKickTimer = null;
                runLiveSyncTick(reason);
            }, wait);
        }

        async function runLiveSyncTick(reason = 'auto') {
            if (_s.liveSyncInFlight) return;
            if (document.hidden) return;
            if (!navigator.onLine) {
                updateLiveSyncState('Live: Offline', false);
                return;
            }
            const typing = isTypingInForm();
            const modalOpen = hasOpenEditingModal();
            const editingActive = Boolean(_editing) || Boolean(_s.detailEditMode) || typing || modalOpen;
            if (editingActive) {
                updateLiveSyncState('Live: Paused (editing)', true);
                return;
            }

            _s.liveSyncInFlight = true;
            try {
                const isInterval = reason === 'interval';
                const panelId = currentVisiblePanelId();
                const forceFresh = reason === 'mutation' || reason === 'storage' || reason === 'modal-close' || reason === 'embedded-close';
                const allowPanelReload = !isInterval || forceFresh;
                if (!isInterval) updateLiveSyncState('Live: Syncing...', true);
                const jobs = [refreshNotifBadge(), refreshRequestBadges()];

                if (panelId === 'pGrid') {
                    if (allowPanelReload) jobs.push(loadGrid({ showLoading: false, refreshKPIs: false, noCache: forceFresh }));
                    jobs.push(loadKPIs(forceFresh ? { noCache: true } : {}));
                    if (allowPanelReload) jobs.push(loadMonthWorkflowStatus());
                } else if (panelId === 'pMonitor') {
                    if (allowPanelReload) jobs.push(loadMonitor());
                    jobs.push(loadKPIs(forceFresh ? { noCache: true } : {}));
                } else if (panelId === 'pRequests') {
                    if (allowPanelReload) {
                        jobs.push(loadRequests());
                        jobs.push(loadMonthWorkflowStatus());
                    }
                } else if (panelId === 'pTrack') {
                    // Keep Track UI stable while user is filtering/actioning.
                    // Auto-interval refresh causes visible filter flicker and detail collapse.
                    if (allowPanelReload) {
                        jobs.push(loadTracking());
                    }
                } else if (panelId === 'pAnalytics' && !typing && allowPanelReload) {
                    jobs.push(loadAnalytics());
                } else if (panelId === 'pCommission' && !typing && allowPanelReload) {
                    jobs.push(loadCommissionSummary());
                } else if (panelId === 'pSettings' && !typing && allowPanelReload) {
                    jobs.push(loadCfg());
                } else if (panelId === 'pAreas' && !typing && allowPanelReload) {
                    jobs.push(loadAreas());
                } else if (panelId === 'pProducts' && !typing && allowPanelReload) {
                    jobs.push(loadProducts());
                } else if (panelId === 'pUsers' && !typing && allowPanelReload) {
                    jobs.push(loadUsers());
                }

                const detailOpen = $('custDetailModal') && $('custDetailModal').classList.contains('open');
                if (detailOpen && _s.openDetailCid && !typing && allowPanelReload) {
                    jobs.push(openDetail(_s.openDetailCid, { background: true }));
                }

                await Promise.allSettled(jobs);
                updateLiveSyncState('Live: On', true);
            } catch (_e) {
                updateLiveSyncState('Live: Error', false);
            } finally {
                _s.liveSyncInFlight = false;
            }
        }

        function getLiveSyncStartDelayMs() {
            const raw = Number(window.LIVE_SYNC_START_DELAY_MS);
            if (Number.isFinite(raw)) return Math.max(0, Math.round(raw));
            return 20000; // Default 20s head-start ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â was 8s; lets the init Promise.all(grid+KPIs) complete before sync adds more requests
        }

        function startLiveSync() {
            if (_s.liveSyncTimer) clearInterval(_s.liveSyncTimer);
            if (_s.liveSyncStartTimer) {
                clearTimeout(_s.liveSyncStartTimer);
                _s.liveSyncStartTimer = null;
            }
            _s.liveSyncTimer = setInterval(() => {
                runLiveSyncTick('interval');
            }, Number(_s.liveSyncMs || 12000));

            const startDelayMs = getLiveSyncStartDelayMs();
            if (startDelayMs <= 0) {
                runLiveSyncTick('start');
                return;
            }
            updateLiveSyncState('Live: Warming up...', true);
            _s.liveSyncStartTimer = setTimeout(() => {
                _s.liveSyncStartTimer = null;
                runLiveSyncTick('start-delay');
            }, startDelayMs);
        }

        function stopLiveSync() {
            if (_s.liveSyncTimer) {
                clearInterval(_s.liveSyncTimer);
                _s.liveSyncTimer = null;
            }
            if (_s.liveSyncStartTimer) {
                clearTimeout(_s.liveSyncStartTimer);
                _s.liveSyncStartTimer = null;
            }
            if (_s.liveSyncKickTimer) {
                clearTimeout(_s.liveSyncKickTimer);
                _s.liveSyncKickTimer = null;
            }
        }

        async function refreshRequestBadges() {
            try {
                const c = await API.getPendingRequestCounts();
                const total = Number(c?.total || 0);
                if ($('reqBadge')) {
                    $('reqBadge').textContent = total;
                    $('reqBadge').style.display = total > 0 ? 'inline-block' : 'none';
                }
                if ($('badgeReq')) $('badgeReq').textContent = total;
            } catch (_e) {
                // keep UI quiet if counts endpoint is unavailable
            }
        }

        async function approveReq(requestId) {
            try {
                await API.approveRequest(requestId);
                toast('Request approved', 'ok');
                await Promise.all([
                    loadRequests(),
                    loadMonthWorkflowStatus(),
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs()
                ]);
            } catch (e) {
                toast(e.message || 'Unable to approve request', 'er');
            }
        }

        async function rejectReq(requestId) {
            const reason = prompt('Rejection reason', 'Rejected by admin');
            if (reason === null) return;
            try {
                await API.rejectRequest(requestId, reason || 'Rejected by admin');
                toast('Request rejected', 'ok');
                await Promise.all([
                    loadRequests(),
                    loadMonthWorkflowStatus(),
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs()
                ]);
            } catch (e) {
                toast(e.message || 'Unable to reject request', 'er');
            }
        }

        function reqQuickSelectedSubId() {
            const fromSelect = String($('reqQuickSubId') ? $('reqQuickSubId').value : '').trim();
            if (fromSelect) return fromSelect;
            return String(_s.reqQuickSubId || '').trim();
        }

        async function loadReqQuickCustomer() {
            const cid = String($('reqQuickCustomerId') ? $('reqQuickCustomerId').value : '').trim();
            if (!cid) {
                toast('Customer ID is required', 'er');
                return;
            }
            try {
                const customer = await API.getCustomerDetail(cid);
                const subs = Array.isArray(customer?.subscriptions) ? customer.subscriptions : [];
                let opts = '<option value="">Select subscription</option>';
                subs.forEach((s) => {
                    const subId = String(s.subId || s.id || '').trim();
                    if (!subId) return;
                    const qty = Number(s.defaultQty ?? s.qty ?? 0);
                    opts += '<option value="' + esc(subId) + '">' + esc((s.productName || s.productId || subId) + ' | Qty ' + qty + ' | ' + (s.status || 'ACTIVE')) + '</option>';
                });
                if ($('reqQuickSubId')) $('reqQuickSubId').innerHTML = opts;
                _s.reqQuickSubId = subs.length ? String(subs[0].subId || subs[0].id || '') : '';
                if ($('reqQuickSubId') && _s.reqQuickSubId) $('reqQuickSubId').value = _s.reqQuickSubId;
                if ($('reqQuickMeta')) {
                    $('reqQuickMeta').innerHTML =
                        '<b>' + esc(customer.name || cid) + '</b> | Primary: ' + esc(customer.mobile || '-') +
                        ' | Status: ' + esc(customer.status || '-') +
                        ' | Active Subscriptions: ' + fmt(subs.length);
                }
                toast('Customer loaded', 'ok');
            } catch (e) {
                if ($('reqQuickMeta')) $('reqQuickMeta').innerHTML = '<span style="color:var(--err)">' + esc(e.message || 'Unable to load customer') + '</span>';
                toast(e.message || 'Unable to load customer', 'er');
            }
        }

        async function reqQuickRecordPayment() {
            const cid = String($('reqQuickCustomerId') ? $('reqQuickCustomerId').value : '').trim();
            const amount = Number($('reqQuickAmount') ? $('reqQuickAmount').value : 0);
            const note = String($('reqQuickNote') ? $('reqQuickNote').value : '').trim();
            if (!cid || !Number.isFinite(amount) || amount <= 0) {
                toast('Customer ID and valid amount are required', 'er');
                return;
            }
            try {
                await API.recordPayment({
                    customerId: cid,
                    amount,
                    method: 'ADMIN_PANEL',
                    notes: note || 'Global action from Requests tab'
                });
                toast('Payment recorded', 'ok');
                await Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs(),
                    loadReqQuickCustomer()
                ]);
            } catch (e) {
                toast(e.message || 'Unable to record payment', 'er');
            }
        }

        async function reqQuickChangeQty() {
            const subId = reqQuickSelectedSubId();
            const qty = Number($('reqQuickQty') ? $('reqQuickQty').value : 0);
            if (!subId || !Number.isFinite(qty) || qty < 0) {
                toast('Subscription and valid qty are required', 'er');
                return;
            }
            try {
                const out = await API.updateSubscription(subId, { defaultQty: qty });
                if (out && out.pendingApproval) toast('Qty change request queued for approval', 'in');
                else toast('Quantity updated', 'ok');
                await Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs(),
                    loadReqQuickCustomer()
                ]);
            } catch (e) {
                toast(e.message || 'Unable to update quantity', 'er');
            }
        }

        async function reqQuickSetStatus(status) {
            const subId = reqQuickSelectedSubId();
            const note = String($('reqQuickNote') ? $('reqQuickNote').value : '').trim();
            if (!subId) {
                toast('Select a subscription first', 'er');
                return;
            }
            try {
                const out = await API.changeSubscriptionStatus(subId, String(status || 'ACTIVE').toUpperCase(), note || 'Global action from Requests tab');
                if (out && out.pendingApproval) toast('Status change queued for approval', 'in');
                else toast('Subscription status updated', 'ok');
                await Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs(),
                    loadReqQuickCustomer()
                ]);
            } catch (e) {
                toast(e.message || 'Unable to update status', 'er');
            }
        }

        function reqQuickOpenProfile() {
            const cid = String($('reqQuickCustomerId') ? $('reqQuickCustomerId').value : '').trim();
            if (!cid) {
                toast('Customer ID is required', 'er');
                return;
            }
            openDetail(cid);
        }

        async function loadRequests() {
            if (!$('reqList')) return;
            $('reqList').innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
            try {
                const params = {
                    status: $('reqStatus') ? $('reqStatus').value : 'PENDING',
                    type: $('reqType') ? $('reqType').value : '',
                    productId: $('reqProduct') ? $('reqProduct').value : '',
                    deliveryUserId: $('reqDeliveryFilter') ? $('reqDeliveryFilter').value : '',
                    marketingBy: $('reqMarketingFilter') ? $('reqMarketingFilter').value : '',
                    customerId: $('reqCustomerId') ? String($('reqCustomerId').value || '').trim() : '',
                    search: $('reqSearch') ? String($('reqSearch').value || '').trim() : ''
                };
                const out = await API.listPendingRequests(params);
                const rows = Array.isArray(out) ? out : (Array.isArray(out?.requests) ? out.requests : []);
                await refreshRequestBadges();
                if (!rows.length) {
                    $('reqList').innerHTML = '<div class="muted">No requests for selected filters</div>';
                    return;
                }

                const isAdmin = String(_s.role || '').toUpperCase() === 'ADMIN';
                let h = '<table><thead><tr><th>Request ID</th><th>Type</th><th>Status</th><th>Customer</th><th>Product</th><th>Delivery</th><th>Marketing</th><th>Area</th><th>Created</th><th>By</th><th>Note</th><th>Source</th><th>Actions</th></tr></thead><tbody>';
                rows.forEach((r) => {
                    const requestId = String(r.requestId || r.id || '');
                    const safeId = requestId.replace(/'/g, "\\'");
                    h += '<tr>';
                    h += '<td>' + esc(requestId || '-') + '</td>';
                    h += '<td>' + esc(r.type || '-') + '</td>';
                    h += '<td>' + esc(r.status || '-') + '</td>';
                    h += '<td><b>' + esc(r.customerName || r.customerId || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(r.customerId || '-') + '</div></td>';
                    h += '<td>' + esc(r.productId || '-') + '</td>';
                    h += '<td>' + esc(r.deliveryUserId || '-') + '</td>';
                    h += '<td>' + esc(r.marketingBy || '-') + '</td>';
                    h += '<td>' + esc(r.areaId || '-') + '</td>';
                    h += '<td>' + esc(String(r.createdAt || '').replace('T', ' ').slice(0, 19)) + '</td>';
                    h += '<td>' + esc(r.createdBy || '-') + '</td>';
                    h += '<td style="max-width:280px">' + esc(r.note || r.details || '-') + '</td>';
                    h += '<td>' + esc(r.source || '-') + '</td>';
                    if (isAdmin) {
                        h += '<td><button class="btn bp" style="padding:4px 8px" onclick="approveReq(\'' + safeId + '\')">Approve</button> ';
                        h += '<button class="btn bm" style="padding:4px 8px" onclick="rejectReq(\'' + safeId + '\')">Reject</button></td>';
                    } else {
                        h += '<td><span style="color:var(--muted)">View only</span></td>';
                    }
                    h += '</tr>';
                });
                h += '</tbody></table>';
                $('reqList').innerHTML = h;
                ensureResponsiveTables('reqList');
            } catch (e) {
                $('reqList').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load requests') + '</div>';
            }
        }

        /* --- SUBSCRIPTION CALENDAR --- */
        function buildCalProductMeta(p) {
            const parts = [];
            parts.push((p.productName || 'Product') + ' (' + (p.shift || 'MORNING') + ')');
            parts.push('Status: ' + (p.status || 'N/A'));
            parts.push('Expected: ' + Number(p.expectedQty || 0));
            if (p.actualQty !== null && p.actualQty !== undefined) parts.push('Actual: ' + Number(p.actualQty || 0));
            if (p.hasOverride) {
                parts.push('Override: ' + (p.overrideType || 'QTY_CHANGE'));
                if (p.overrideReason) parts.push('Reason: ' + p.overrideReason);
            }
            return parts.join(' | ');
        }

        function getCalChipDisplay(p) {
            const status = String(p.status || '').toUpperCase();
            let chipClass = 'status-pending';
            let labelPrefix = 'QTY';
            let dayClass = 'state-pending';

            if (status === 'DONE') {
                chipClass = 'status-done';
                labelPrefix = 'DONE';
                dayClass = 'state-done';
            } else if (status === 'SKIPPED' || status === 'SKIPPED_OV') {
                chipClass = 'status-skipped';
                labelPrefix = 'SKIP';
                dayClass = 'state-skipped';
            } else if (status === 'PAUSED') {
                chipClass = 'status-paused';
                labelPrefix = 'PAUSE';
                dayClass = 'state-paused';
            } else if (status === 'OVERRIDE' || p.hasOverride) {
                chipClass = 'status-override';
                labelPrefix = 'OVR';
                dayClass = 'state-override';
            } else if (status === 'MISSED') {
                chipClass = 'status-missed';
                labelPrefix = 'MISSED';
                dayClass = 'state-missed';
            }

            return {
                chipClass,
                dayClass,
                valueText: String(Number(p.expectedQty || 0)),
                strike: status === 'SKIPPED' || status === 'SKIPPED_OV',
                labelPrefix
            };
        }

        function openDayOverride(payloadEncoded) {
            try {
                const payload = JSON.parse(decodeURIComponent(payloadEncoded));
                _s.overrideCtx = payload;
                $('dayOverrideModal').classList.add('open');
                $('ovTitle').textContent = 'Day Override - ' + (payload.date || '');
                $('ovMeta').innerHTML =
                    '<b>' + esc(payload.productName || payload.productId || '') + '</b> | Sub: ' + esc(payload.subId || '-') +
                    ' | Status: ' + esc(payload.status || '-') +
                    (payload.hasOverride ? ' | Existing: <b>' + esc(payload.overrideType || 'QTY_CHANGE') + '</b>' : '');

                const defaultAction = payload.hasOverride && (payload.overrideType === 'SKIP' || payload.overrideType === 'PAUSE')
                    ? payload.overrideType
                    : 'QTY_CHANGE';
                $('ovAction').value = defaultAction;
                $('ovQty').value = Number(payload.expectedQty || 0);
                $('ovReason').value = payload.overrideReason || '';
                $('ovMsg').innerHTML = '';
                $('ovImpact').innerHTML = '';
                onOverrideActionChange();
            } catch (_e) {
                toast('Could not open override editor', 'er');
            }
        }

        async function onOverrideActionChange() {
            const action = $('ovAction').value;
            $('ovQtyWrap').style.display = action === 'QTY_CHANGE' ? '' : 'none';
            $('ovReason').placeholder = action === 'QTY_CHANGE'
                ? 'Optional reason for qty change'
                : 'Reason (recommended)';
            await previewDayOverrideImpact();
        }

        async function previewDayOverrideImpact() {
            if (!_s.overrideCtx) return;
            const ctx = _s.overrideCtx;
            const action = $('ovAction').value;
            const qtyVal = Number($('ovQty').value);
            if (action === 'QTY_CHANGE' && !Number.isFinite(qtyVal)) {
                $('ovImpact').innerHTML = '<span style="color:var(--warn)">Enter valid qty to preview impact</span>';
                return;
            }
            if (action === 'CLEAR_OVERRIDE') {
                $('ovImpact').innerHTML = '';
                return;
            }

            $('ovImpact').innerHTML = '<span style="color:var(--muted)">Computing cost impact...</span>';
            try {
                const impact = await API.computeCostImpact(ctx.subId, {
                    action,
                    dates: [ctx.date],
                    newQty: action === 'QTY_CHANGE' ? qtyVal : undefined
                });
                const delta = Number(impact.costImpact || 0);
                const color = delta < 0 ? 'var(--ok)' : (delta > 0 ? 'var(--err)' : 'var(--muted)');
                const sign = delta > 0 ? '+' : '';
                $('ovImpact').innerHTML = '<span style="color:' + color + '">Estimated bill impact: ' + sign + Math.round(delta * 100) / 100 + '</span>';
            } catch (_e) {
                $('ovImpact').innerHTML = '<span style="color:var(--warn)">Cost impact unavailable</span>';
            }
        }

        function closeDayOverride() {
            $('dayOverrideModal').classList.remove('open');
            _s.overrideCtx = null;
            if ($('ovMsg')) $('ovMsg').innerHTML = '';
            if ($('ovImpact')) $('ovImpact').innerHTML = '';
        }

        function openPauseOptionsFromOverride() {
            if (!_s.overrideCtx) return;
            openPauseOptions(_s.overrideCtx.subId, _s.overrideCtx.date);
        }

        function openPauseOptions(subId, dateStr) {
            const safeDate = String(dateStr || new Date().toISOString().slice(0, 10));
            _s.pauseCtx = { subId: String(subId || ''), date: safeDate };
            $('pauseOptionsModal').classList.add('open');
            $('pauseTitle').textContent = 'Pause Options - ' + safeDate;
            $('pauseMeta').innerHTML = 'Sub: <b>' + esc(String(subId || '-')) + '</b>';
            $('poStartDate').value = safeDate;
            $('poEndDate').value = safeDate;
            $('poReason').value = $('ovReason').value || '';
            $('poMsg').innerHTML = '';
        }

        function closePauseOptions() {
            $('pauseOptionsModal').classList.remove('open');
            _s.pauseCtx = null;
            if ($('poMsg')) $('poMsg').innerHTML = '';
        }

        async function refreshCalendarAfterPauseAction() {
            closePauseOptions();
            closeDayOverride();
            const subCalOpen = $('subCalModal') && $('subCalModal').classList.contains('open');
            const detailOpen = $('custDetailModal') && $('custDetailModal').classList.contains('open');
            if (subCalOpen && _s.subCalCtx) {
                await openSubCal(_s.subCalCtx.customerId, _s.subCalCtx.customerName);
            } else if (detailOpen && _s.detailCalCtx) {
                await changeCustomerDetailMonth(_s.detailCalCtx.month);
            }
            await Promise.all([
                loadGrid({ showLoading: false, refreshKPIs: false }),
                loadKPIs()
            ]);
        }

        async function pauseThisDay() {
            if (!_s.pauseCtx) return;
            const reason = String($('poReason').value || '').trim();
            $('poPauseDayBtn').disabled = true;
            try {
                await API.setCalendarOverride(_s.pauseCtx.subId, {
                    date: $('poStartDate').value || _s.pauseCtx.date,
                    action: 'PAUSE',
                    reason: reason || 'Paused'
                });
                toast('Day paused', 'ok');
                await refreshCalendarAfterPauseAction();
            } catch (e) {
                $('poMsg').innerHTML = '<span style="color:var(--err)">' + esc(e.message) + '</span>';
            } finally {
                $('poPauseDayBtn').disabled = false;
            }
        }

        async function pauseSelectedRange() {
            if (!_s.pauseCtx) return;
            const startDate = $('poStartDate').value;
            const endDate = $('poEndDate').value;
            if (!startDate || !endDate) {
                $('poMsg').innerHTML = '<span style="color:var(--err)">Start and end dates are required</span>';
                return;
            }
            if (startDate > endDate) {
                $('poMsg').innerHTML = '<span style="color:var(--err)">End date must be on or after start date</span>';
                return;
            }
            const reason = String($('poReason').value || '').trim();
            $('poPauseRangeBtn').disabled = true;
            try {
                await API.pauseDateRange(_s.pauseCtx.subId, startDate, endDate, reason || null);
                toast('Pause range saved', 'ok');
                await refreshCalendarAfterPauseAction();
            } catch (e) {
                $('poMsg').innerHTML = '<span style="color:var(--err)">' + esc(e.message) + '</span>';
            } finally {
                $('poPauseRangeBtn').disabled = false;
            }
        }

        async function pauseSubscriptionNow() {
            if (!_s.pauseCtx) return;
            const reason = String($('poReason').value || '').trim();
            const effectiveDate = $('poStartDate').value || _s.pauseCtx.date;
            $('poPauseNowBtn').disabled = true;
            try {
                const out = await API.changeSubscriptionStatus(
                    _s.pauseCtx.subId,
                    'PAUSED',
                    reason || 'Paused from calendar',
                    effectiveDate
                );
                if (out && out.pendingApproval) {
                    toast('Pause request queued for approval', 'in');
                } else {
                    toast('Subscription pause updated', 'ok');
                }
                await refreshCalendarAfterPauseAction();
            } catch (e) {
                $('poMsg').innerHTML = '<span style="color:var(--err)">' + esc(e.message) + '</span>';
            } finally {
                $('poPauseNowBtn').disabled = false;
            }
        }

        async function saveDayOverride() {
            if (!_s.overrideCtx) return;
            const action = $('ovAction').value;
            const reason = ($('ovReason').value || '').trim();
            const qtyVal = Number($('ovQty').value);
            const ctx = _s.overrideCtx;

            if (action === 'QTY_CHANGE' && !Number.isFinite(qtyVal)) {
                $('ovMsg').innerHTML = '<span style="color:var(--err)">Valid qty is required</span>';
                return;
            }

            $('ovSaveBtn').disabled = true;
            try {
                if (action === 'CLEAR_OVERRIDE') {
                    await API.removeCalendarOverride(ctx.subId, ctx.date);
                } else if (action === 'SKIP') {
                    await API.skipDay(ctx.subId, ctx.date, reason || 'Skipped by admin');
                } else if (action === 'PAUSE') {
                    await API.setCalendarOverride(ctx.subId, { date: ctx.date, action: 'PAUSE', reason: reason || null });
                } else {
                    await API.editDayQty(ctx.subId, ctx.date, qtyVal, reason || null);
                }

                toast('Override saved', 'ok');
                closeDayOverride();
                const subCalOpen = $('subCalModal') && $('subCalModal').classList.contains('open');
                const detailOpen = $('custDetailModal') && $('custDetailModal').classList.contains('open');
                if (subCalOpen && _s.subCalCtx) {
                    await openSubCal(_s.subCalCtx.customerId, _s.subCalCtx.customerName);
                } else if (detailOpen && _s.detailCalCtx) {
                    await changeCustomerDetailMonth(_s.detailCalCtx.month);
                }
                await Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs()
                ]);
            } catch (e) {
                $('ovMsg').innerHTML = '<span style="color:var(--err)">' + esc(e.message) + '</span>';
            } finally {
                $('ovSaveBtn').disabled = false;
            }
        }

        function setSubCalView(view) {
            if (!_s.subCalCtx) return;
            _s.subCalCtx.view = String(view || 'GRID').toUpperCase() === 'LIST' ? 'LIST' : 'GRID';
            renderSubCalCalendar();
        }

        function productFilterToken(p) {
            const productId = String(p?.productId || '').trim();
            if (productId) return productId;
            return String(p?.productName || '').trim().toLowerCase();
        }

        function setSubCalProductFilter(value) {
            if (!_s.subCalCtx) return;
            _s.subCalCtx.productFilter = String(value || '').trim();
            renderSubCalCalendar();
        }

        function buildSubCalShareText() {
            if (!_s.subCalCtx || !_s.subCalCtx.calendar) return '';
            const cal = _s.subCalCtx.calendar;
            const summary = cal.summary || {};
            const days = Array.isArray(cal.days) ? cal.days : [];
            const customerName = _s.subCalCtx.customerName || _s.subCalCtx.customerId || 'Customer';
            const month = _s.subCalCtx.month || cal.month || '';
            let doneCount = 0;
            let upcomingCount = 0;
            let pausedOrSkippedCount = 0;
            let missedCount = 0;

            days.forEach((d) => {
                (d.products || []).forEach((p) => {
                    const status = String(p.status || '').toUpperCase();
                    if (status === 'DONE') doneCount += 1;
                    else if (status === 'UPCOMING' || status === 'AUTO') upcomingCount += 1;
                    else if (status === 'PAUSED' || status === 'SKIPPED' || status === 'SKIPPED_OV') pausedOrSkippedCount += 1;
                    else if (status === 'MISSED') missedCount += 1;
                });
            });

            const lines = [
                'EarlyBird Delivery Summary',
                'Customer: ' + customerName,
                'Month: ' + month,
                'Planned Deliveries: ' + Number(summary.totalDeliveries || 0),
                'Done: ' + doneCount,
                'Upcoming: ' + upcomingCount,
                'Paused/Skipped: ' + pausedOrSkippedCount,
                'Missed: ' + missedCount,
                'Estimated Cost: Rs ' + fmt(Math.round(Number(summary.totalCost || 0))),
                'Generated: ' + new Date().toLocaleString()
            ];
            return lines.join('\n');
        }

        async function shareSubCal() {
            const text = buildSubCalShareText();
            if (!text) {
                toast('No calendar data to share', 'wa');
                return;
            }
            try {
                if (navigator.share) {
                    await navigator.share({ title: 'EarlyBird Delivery Summary', text });
                    toast('Shared successfully', 'ok');
                    return;
                }
            } catch (_e) {
                // Fallback to clipboard.
            }
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(text);
                    toast('Summary copied to clipboard', 'ok');
                } else {
                    throw new Error('Clipboard unavailable');
                }
            } catch (_e) {
                toast('Unable to share summary on this device', 'er');
            }
        }

        function resetSubCalShareBox() {
            if (!$('subCalShareBox')) return;
            $('subCalShareBox').style.display = 'none';
            $('subCalShareBox').removeAttribute('data-link');
            $('subCalShareBox').innerHTML = '';
        }

        async function copySubCalShareLink() {
            const box = $('subCalShareBox');
            if (!box) return;
            const url = box.getAttribute('data-link') || '';
            if (!url) return;
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(url);
                    toast('Customer link copied', 'ok');
                    return;
                }
            } catch (_e) { }
            prompt('Copy customer link', url);
        }

        async function createSubCalCustomerShareLink() {
            if (!_s.subCalCtx) return;
            const customerId = String(_s.subCalCtx.customerId || '').trim();
            const month = String(_s.subCalCtx.month || '').trim();
            if (!customerId || !month) {
                toast('Customer and month are required', 'er');
                return;
            }
            const box = $('subCalShareBox');
            if (box) {
                box.style.display = 'block';
                box.innerHTML = '<div class="ld"><div class="sp"></div> Generating secure share link...</div>';
            }
            try {
                const out = await API.getCustomerPortalShareLink(customerId, month);
                const link = String(out?.url || '').trim();
                if (!link) throw new Error('Share URL not generated');
                const qrImageUrl = String(out?.qrImageUrl || ('https://chart.googleapis.com/chart?cht=qr&chs=320x320&chl=' + encodeURIComponent(link) + '&choe=UTF-8')).trim();
                if (box) {
                    box.setAttribute('data-link', link);
                    box.style.display = 'block';
                    box.innerHTML =
                        '<div style="font-size:12px;font-weight:700;margin-bottom:6px">Customer Summary Link (includes QR)</div>' +
                        '<div style="font-size:11px;color:var(--muted);margin-bottom:8px">Expires: ' + esc(out?.expiresAt || '-') + '</div>' +
                        '<div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap">' +
                        '<img src="' + esc(qrImageUrl) + '" alt="Customer summary QR" style="width:160px;height:160px;border-radius:12px;border:1px solid var(--border);background:#fff;padding:8px;object-fit:contain">' +
                        '<div style="flex:1;min-width:220px">' +
                        '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
                        '<button class="tb-btn" onclick="copySubCalShareLink()">Copy Link</button>' +
                        '<a class="tb-btn" href="' + esc(link) + '" target="_blank" rel="noopener noreferrer" style="text-decoration:none;display:inline-flex;align-items:center">Open Link</a>' +
                        '</div>' +
                        '<div style="word-break:break-all;font-size:11px;background:rgba(15,23,42,.08);border:1px solid var(--border);padding:8px;border-radius:8px">' + esc(link) + '</div>' +
                        '</div>' +
                        '</div>';
                }
                try {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        await navigator.clipboard.writeText(link);
                        toast('Customer summary link ready and copied', 'ok');
                    } else {
                        toast('Customer summary link ready', 'ok');
                    }
                } catch (_e) {
                    toast('Customer summary link ready', 'ok');
                }
            } catch (e) {
                if (box) {
                    box.style.display = 'block';
                    box.innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to generate share link') + '</div>';
                }
                toast(e.message || 'Unable to generate share link', 'er');
            }
        }

        async function openSubCalPayment() {
            if (!_s.subCalCtx) return;
            const customerId = _s.subCalCtx.customerId;
            let suggestedAmount = 0;
            try {
                const bills = await API.getBills(_s.subCalCtx.month, customerId);
                const row = Array.isArray(bills) && bills.length ? bills[0] : null;
                if (row) suggestedAmount = Number(row.balance || row.amount || 0) || 0;
            } catch (_e) {
                // Fallback amount stays 0.
            }
            openPayModal(customerId, suggestedAmount);
            if ($('payNotes')) $('payNotes').value = 'Calendar payment - ' + (_s.subCalCtx.month || '');
            toast('Payment modal opened', 'in');
        }

        function openCustomerDetailsFromSubCal() {
            if (!_s.subCalCtx || !_s.subCalCtx.customerId) return;
            if ($('subCalModal')) $('subCalModal').classList.remove('open');
            openDetail(_s.subCalCtx.customerId, { focusCalendar: true });
        }

        async function ensureUsersCache() {
            if (Array.isArray(_s.users) && _s.users.length) return;
            try {
                const users = await API.getUsers();
                _s.users = Array.isArray(users) ? users : [];
            } catch (_e) {
                _s.users = [];
            }
        }

        function getDeliveryAssigneeUsers() {
            const users = Array.isArray(_s.users) ? _s.users : [];
            return users
                .filter((u) => String(u.role || '').toUpperCase() === 'DELIVERY')
                .filter((u) => {
                    const active = u.active;
                    if (active === undefined || active === null || active === '') return true;
                    return Number(active) === 1 || active === true || String(active).toUpperCase() === 'ACTIVE';
                })
                .map((u) => ({
                    uid: String(u.uid || '').trim(),
                    email: String(u.email || '').trim(),
                    name: String(u.name || u.email || '').trim()
                }))
                .filter((u) => u.email)
                .sort((a, b) => a.name.localeCompare(b.name));
        }

        function buildDeliveryAssigneeOptions(selectedEmail) {
            const selected = String(selectedEmail || '').trim().toLowerCase();
            let out = '<option value="">Use customer default</option>';
            getDeliveryAssigneeUsers().forEach((u) => {
                const isSel = String(u.email || '').toLowerCase() === selected;
                out += '<option value="' + esc(u.email) + '"' + (isSel ? ' selected' : '') + '>' + esc(u.name || u.email) + '</option>';
            });
            return out;
        }

        async function saveProductDeliveryAssignee(subId, dateStr, selectId, mode) {
            const externalSubId = String(subId || '').trim();
            if (!externalSubId) {
                toast('Subscription id missing', 'er');
                return;
            }
            const selected = ($(selectId) && $(selectId).value) ? $(selectId).value : '';
            const safeDate = String(dateStr || '').slice(0, 10);
            const applyMode = String(mode || 'DAY').toUpperCase();
            try {
                if (applyMode === 'DEFAULT') {
                    await API.setSubscriptionDeliveryAssignee(externalSubId, selected || null);
                    toast('Default assignee updated', 'ok');
                } else {
                    await API.setSubscriptionDeliveryAssigneeForDate(externalSubId, safeDate, selected || null);
                    toast('Day assignee updated', 'ok');
                }
                const currentDay = _s.dayLogCtx && _s.dayLogCtx.date ? _s.dayLogCtx.date : safeDate;
                const subCalOpen = $('subCalModal') && $('subCalModal').classList.contains('open');
                const detailOpen = $('custDetailModal') && $('custDetailModal').classList.contains('open');
                if (subCalOpen && _s.subCalCtx) {
                    await openSubCal(_s.subCalCtx.customerId, _s.subCalCtx.customerName);
                } else if (detailOpen && _s.detailCalCtx) {
                    await changeCustomerDetailMonth(_s.detailCalCtx.month);
                }
                await openDayLogs(currentDay);
            } catch (e) {
                toast(e.message || 'Unable to update assignee', 'er');
            }
        }

        function closeDayLogs() {
            if ($('dayLogModal')) $('dayLogModal').classList.remove('open');
            if ($('dayLogBody')) $('dayLogBody').innerHTML = '';
            _s.dayLogCtx = null;
        }

        function openTrackingForDay(dateStr) {
            const d = String(dateStr || '').slice(0, 10);
            closeDayLogs();
            showTab('pTrack');
            if ($('trackDate')) $('trackDate').value = d;
            if ($('trackCustomerId') && _s.subCalCtx) $('trackCustomerId').value = _s.subCalCtx.customerId || '';
            if ($('trackSearch')) $('trackSearch').value = '';
            loadTracking();
        }

        function getDayLogApprovalQty(payload) {
            const candidates = [
                Number(payload?.rowQty),
                Number(payload?.actualQty),
                Number(payload?.expectedQty)
            ];
            const found = candidates.find((v) => Number.isFinite(v) && v > 0);
            if (Number.isFinite(found) && found > 0) return found;
            const asked = Number(prompt('Qty to approve for this delivery row', '1'));
            return Number.isFinite(asked) && asked > 0 ? asked : 0;
        }

        async function approveDayLogDelivery(encodedPayload, options = {}) {
            const role = String(_s.role || '').toUpperCase();
            if (role !== 'ADMIN') {
                toast('Only admin can approve delivery logs from calendar', 'wa');
                return;
            }
            let payload = null;
            try {
                payload = JSON.parse(decodeURIComponent(String(encodedPayload || '')));
            } catch (_e) {
                toast('Invalid delivery payload', 'er');
                return;
            }

            const customerId = String(payload?.customerId || _s.dayLogCtx?.customerId || '').trim();
            const date = String(payload?.date || _s.dayLogCtx?.date || '').slice(0, 10);
            const deliveryId = String(payload?.deliveryId || '').trim();
            const productId = String(payload?.productId || '').trim();
            const subId = String(payload?.subId || '').trim();
            const qty = getDayLogApprovalQty(payload);

            if (!customerId || !date) {
                toast('Customer/day context missing', 'er');
                return;
            }
            if (!qty || qty <= 0) {
                toast('Valid qty required to approve delivery', 'er');
                return;
            }

            try {
                if (deliveryId) {
                    await API.markDeliveryDone(
                        deliveryId,
                        qty,
                        'Admin approved from customer calendar',
                        {
                            requestClarification: false,
                            clarificationNote: 'Approved by admin from customer calendar'
                        }
                    );
                } else {
                    await API.updateCell(customerId, date, qty, productId || '', subId || '');
                }
                if (!options.silent) {
                    toast('Delivery approved', 'ok');
                    await Promise.all([
                        loadGrid({ showLoading: false, refreshKPIs: false }),
                        loadKPIs()
                    ]);
                    const subCalOpen = $('subCalModal') && $('subCalModal').classList.contains('open');
                    const detailOpen = $('custDetailModal') && $('custDetailModal').classList.contains('open');
                    if (subCalOpen && _s.subCalCtx) {
                        await openSubCal(_s.subCalCtx.customerId, _s.subCalCtx.customerName);
                    } else if (detailOpen && _s.detailCalCtx) {
                        await changeCustomerDetailMonth(_s.detailCalCtx.month);
                    }
                    await openDayLogs(date);
                }
            } catch (e) {
                if (!options.silent) toast(e.message || 'Unable to approve delivery', 'er');
                throw e;
            }
        }

        async function approveAllDayLogDeliveries(dateStr) {
            const role = String(_s.role || '').toUpperCase();
            if (role !== 'ADMIN') {
                toast('Only admin can bulk approve day logs', 'wa');
                return;
            }
            const dayDate = String(dateStr || _s.dayLogCtx?.date || '').slice(0, 10);
            if (!dayDate) {
                toast('Date is required', 'er');
                return;
            }
            const customerId = String(_s.dayLogCtx?.customerId || '').trim();
            const products = Array.isArray(_s.dayLogCtx?.dayProducts) ? _s.dayLogCtx.dayProducts : [];
            const deliveries = Array.isArray(_s.dayLogCtx?.deliveries) ? _s.dayLogCtx.deliveries : [];
            if (!customerId || !products.length) {
                toast('No day-log rows found for bulk approval', 'wa');
                return;
            }
            if (!confirm('Approve all pending/missing delivery rows for this customer on ' + dayDate + '?')) return;

            let approved = 0;
            let failed = 0;
            for (const p of products) {
                const drow = deliveries.find((d) => {
                    const bySub = String(d.subId || '') && String(p.subId || '') && String(d.subId || '') === String(p.subId || '');
                    if (bySub) return true;
                    const byProduct = String(d.productId || '') && String(d.productId || '') === String(p.productId || '');
                    const byName = String(d.productName || '').trim().toLowerCase() === String(p.productName || '').trim().toLowerCase();
                    return byProduct || byName;
                }) || null;
                const status = String(drow?.status || p?.status || '').toUpperCase();
                if (status === 'DONE') continue;

                const payload = {
                    date: dayDate,
                    customerId,
                    productId: p.productId || '',
                    subId: p.subId || '',
                    deliveryId: drow ? (drow.deliveryId || drow.id || '') : '',
                    expectedQty: Number(p.expectedQty || 0),
                    actualQty: p.actualQty === null || p.actualQty === undefined ? null : Number(p.actualQty || 0),
                    rowQty: Number(drow?.qty || 0),
                    status
                };
                try {
                    await approveDayLogDelivery(encodeURIComponent(JSON.stringify(payload)), { silent: true });
                    approved += 1;
                } catch (_e) {
                    failed += 1;
                }
            }

            if (approved === 0 && failed === 0) {
                toast('Nothing pending to approve for this day', 'in');
                return;
            }
            if (approved > 0) toast('Approved rows: ' + approved, 'ok');
            if (failed > 0) toast('Failed rows: ' + failed, 'wa');

            await Promise.all([
                loadGrid({ showLoading: false, refreshKPIs: false }),
                loadKPIs()
            ]);
            const subCalOpen = $('subCalModal') && $('subCalModal').classList.contains('open');
            const detailOpen = $('custDetailModal') && $('custDetailModal').classList.contains('open');
            if (subCalOpen && _s.subCalCtx) {
                await openSubCal(_s.subCalCtx.customerId, _s.subCalCtx.customerName);
            } else if (detailOpen && _s.detailCalCtx) {
                await changeCustomerDetailMonth(_s.detailCalCtx.month);
            }
            await openDayLogs(dayDate);
        }

        async function saveDayLogPayment() {
            if (!_s.dayLogCtx || !_s.dayLogCtx.customerId) return;
            const amount = Number($('dlPayAmt') ? $('dlPayAmt').value : 0);
            const method = $('dlPayMethod') ? $('dlPayMethod').value : 'CASH';
            const notes = $('dlPayNotes') ? $('dlPayNotes').value : '';
            if (!Number.isFinite(amount) || amount <= 0) {
                toast('Valid payment amount required', 'er');
                return;
            }
            try {
                await API.recordPayment({
                    customerId: _s.dayLogCtx.customerId,
                    amount,
                    method,
                    notes: notes || ('Day log payment - ' + _s.dayLogCtx.date)
                });
                toast('Payment saved', 'ok');
                await Promise.all([
                    loadGrid({ showLoading: false, refreshKPIs: false }),
                    loadKPIs()
                ]);
                await openDayLogs(_s.dayLogCtx.date);
            } catch (e) {
                toast(e.message || 'Unable to save payment', 'er');
            }
        }

        async function openDayLogs(dateStr) {
            if (!_s.subCalCtx || !_s.subCalCtx.calendar) {
                toast('Open customer calendar first', 'wa');
                return;
            }
            const dayDate = String(dateStr || '').slice(0, 10);
            const days = Array.isArray(_s.subCalCtx.calendar.days) ? _s.subCalCtx.calendar.days : [];
            const day = days.find((d) => String(d.date || '') === dayDate);
            if (!day) {
                toast('Day data not found', 'wa');
                return;
            }

            _s.dayLogCtx = { date: dayDate, customerId: _s.subCalCtx.customerId };
            $('dayLogModal').classList.add('open');
            $('dayLogTitle').textContent = 'Day Logs - ' + dayDate + ' - ' + (_s.subCalCtx.customerName || _s.subCalCtx.customerId || '');
            $('dayLogBody').innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
            await ensureUsersCache();

            const plannedQty = (day.products || []).reduce((sum, p) => sum + Number(p.expectedQty || 0), 0);
            const actualQty = (day.products || []).reduce((sum, p) => sum + Number(p.actualQty || 0), 0);
            const doneCount = (day.products || []).filter((p) => String(p.status || '').toUpperCase() === 'DONE').length;
            const requestsInCalendar = Array.isArray(day.disputes) ? day.disputes : [];

            let dateDetail = null;
            if (String(_s.role || '').toUpperCase() === 'ADMIN') {
                try {
                    dateDetail = await API.getAdminDateDetail({
                        date: dayDate,
                        customerId: _s.subCalCtx.customerId || '',
                        shift: '',
                        status: ''
                    });
                } catch (_e) {
                    dateDetail = null;
                }
            }

            const deliveriesRaw = Array.isArray(dateDetail?.deliveries) ? dateDetail.deliveries : [];
            const paymentsRaw = Array.isArray(dateDetail?.payments) ? dateDetail.payments : [];
            const requestsRaw = Array.isArray(dateDetail?.requests) ? dateDetail.requests : [];
            const timelineRaw = Array.isArray(dateDetail?.timeline) ? dateDetail.timeline : [];
            const cid = String(_s.subCalCtx.customerId || '');
            const deliveries = deliveriesRaw.filter((d) => String(d.customerId || '') === cid);
            const payments = paymentsRaw.filter((p) => String(p.customerId || '') === cid);
            const requests = requestsRaw.filter((r) => String(r.customerId || '') === cid);
            const timeline = timelineRaw.filter((e) => String(e.customerId || '') === cid || !e.customerId);
            _s.dayLogCtx = {
                date: dayDate,
                customerId: cid,
                dayProducts: Array.isArray(day.products) ? day.products : [],
                deliveries
            };
            const assignedUsers = Array.from(new Set([
                ...deliveries.map((d) => String(d.deliveryBoy || d.assignedDeliveryUser || '').trim()),
                ...(day.products || []).map((p) => String(p.assignedDeliveryUser || '').trim())
            ].filter(Boolean)));
            let outstanding = 0;
            if (Array.isArray(dateDetail?.monthlyOutstanding)) {
                const row = dateDetail.monthlyOutstanding.find((o) => String(o.customerId || '') === cid);
                outstanding = Number((row && row.balance) || 0) || 0;
            }

            let h = '<div style="display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px;margin-bottom:12px">';
            h += '<div class="sb"><span class="kl">Planned Qty</span><span class="kv">' + fmt(plannedQty) + '</span></div>';
            h += '<div class="sb"><span class="kl">Actual Qty</span><span class="kv">' + fmt(actualQty) + '</span></div>';
            h += '<div class="sb"><span class="kl">Products Done</span><span class="kv" style="color:var(--ok)">' + fmt(doneCount) + '</span></div>';
            h += '<div class="sb"><span class="kl">Requests</span><span class="kv" style="color:var(--warn)">' + fmt(requestsInCalendar.length + requests.length) + '</span></div>';
            h += '<div class="sb"><span class="kl">Delivery Boy</span><span class="kv">' + esc(assignedUsers.join(', ') || '-') + '</span></div>';
            h += '<div class="sb"><span class="kl">Outstanding</span><span class="kv" style="color:var(--err)">Rs ' + fmt(outstanding) + '</span></div>';
            h += '</div>';

            h += '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">';
            h += '<button class="tb-btn" onclick="openTrackingForDay(\'' + esc(dayDate) + '\')">Open Day Tracking</button>';
            h += '<button class="tb-btn" onclick="approveAllDayLogDeliveries(\'' + esc(dayDate) + '\')">Approve All (This Day)</button>';
            h += '<button class="tb-btn" onclick="openSubCalPayment()">Open Payment Modal</button>';
            h += '<button class="tb-btn" onclick="openDeliveryGenerator()">Assign Delivery Boy</button>';
            h += '</div>';

            h += '<div class="C" style="margin-bottom:10px">';
            h += '<h3>Billing and Payment Entry</h3>';
            h += '<div class="fg">';
            h += '<div class="fi"><label>Amount Received</label><input id="dlPayAmt" type="number" min="0" step="1" value="' + (outstanding > 0 ? Math.ceil(outstanding) : '') + '"></div>';
            h += '<div class="fi"><label>Method</label><select id="dlPayMethod"><option>CASH</option><option>UPI</option><option>BANK</option></select></div>';
            h += '<div class="fi"><label>Notes</label><input id="dlPayNotes" type="text" value="Day log payment - ' + esc(dayDate) + '"></div>';
            h += '</div>';
            h += '<div class="brow"><button class="btn bp" onclick="saveDayLogPayment()">Save Payment</button></div>';
            h += '</div>';

            h += '<div class="C" style="margin-bottom:10px;padding:0;overflow:auto">';
            h += '<h3 style="padding:10px 10px 0 10px">Product Deliveries</h3>';
            h += '<table><thead><tr><th>Product</th><th>Shift</th><th>Expected</th><th>Actual</th><th>Status</th><th>Delivered Time</th><th>Assignee</th><th>Action</th></tr></thead><tbody>';
            if (!(day.products || []).length) {
                h += '<tr><td colspan="8" style="text-align:center;color:var(--muted)">No product rows</td></tr>';
            } else {
                (day.products || []).forEach((p, idx) => {
                    const payload = encodeURIComponent(JSON.stringify({
                        date: dayDate,
                        subId: p.subId,
                        productId: p.productId,
                        productName: p.productName,
                        expectedQty: p.expectedQty,
                        actualQty: p.actualQty,
                        status: p.status,
                        hasOverride: !!p.hasOverride,
                        overrideType: p.overrideType || '',
                        overrideReason: p.overrideReason || ''
                    }));
                    const drow = deliveries.find((d) => {
                        const subMatch = String(d.subId || '') && String(p.subId || '') && String(d.subId || '') === String(p.subId || '');
                        if (subMatch) return true;
                        const productMatch = String(d.productId || '') && String(d.productId || '') === String(p.productId || '');
                        const nameMatch = String(d.productName || '').trim().toLowerCase() === String(p.productName || '').trim().toLowerCase();
                        return productMatch || nameMatch;
                    });
                    const selectId = 'dlAssign_' + idx;
                    const subIdSafe = String(p.subId || '').replace(/'/g, "\\'");
                    const selectedAssignee = String(
                        drow?.deliveryBoy
                        || drow?.assignedDeliveryUser
                        || p.assignedDeliveryUser
                        || ''
                    ).trim();
                    const assignmentScope = String(
                        drow?.assignmentScope
                        || p.assignmentScope
                        || (selectedAssignee ? 'ASSIGNED' : 'UNASSIGNED')
                    ).trim();
                    const approvalPayload = encodeURIComponent(JSON.stringify({
                        date: dayDate,
                        customerId: cid,
                        productId: p.productId || '',
                        subId: p.subId || '',
                        deliveryId: drow ? (drow.deliveryId || drow.id || '') : '',
                        expectedQty: Number(p.expectedQty || 0),
                        actualQty: p.actualQty === null || p.actualQty === undefined ? null : Number(p.actualQty || 0),
                        rowQty: Number(drow?.qty || 0),
                        status: String(drow?.status || p.status || '')
                    }));
                    h += '<tr>';
                    h += '<td>' + esc(p.productName || p.productId || '-') + '</td>';
                    h += '<td>' + esc(p.shift || '-') + '</td>';
                    h += '<td>' + fmt(Number(p.expectedQty || 0)) + '</td>';
                    h += '<td>' + (p.actualQty === null || p.actualQty === undefined ? '-' : fmt(Number(p.actualQty || 0))) + '</td>';
                    h += '<td>' + esc(p.status || '-') + '</td>';
                    h += '<td>' + esc(String(drow?.doneAt || '').replace('T', ' ').slice(0, 19) || '-') + '</td>';
                    h += '<td><div>' + esc(selectedAssignee || '-') + '</div><div style="font-size:10px;color:var(--muted)">' + esc(assignmentScope) + '</div></td>';
                    h += '<td style="min-width:260px">';
                    h += '<select id="' + selectId + '" style="min-width:160px">' + buildDeliveryAssigneeOptions(selectedAssignee) + '</select>';
                    h += '<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px">';
                    h += '<button class="tb-btn" onclick="saveProductDeliveryAssignee(\'' + subIdSafe + '\',\'' + esc(dayDate) + '\',\'' + selectId + '\',\'DAY\')">Save Day</button>';
                    h += '<button class="tb-btn" onclick="saveProductDeliveryAssignee(\'' + subIdSafe + '\',\'' + esc(dayDate) + '\',\'' + selectId + '\',\'DEFAULT\')">Set Default</button>';
                    h += '<button class="tb-btn" onclick="approveDayLogDelivery(\'' + approvalPayload + '\')">Approve Delivery</button>';
                    h += '<button class="tb-btn" onclick="openDayOverride(\'' + payload + '\')">Edit Override</button>';
                    h += '</div>';
                    h += '</td>';
                    h += '</tr>';
                });
            }
            h += '</tbody></table></div>';

            h += '<div class="C" style="margin-bottom:10px;padding:0;overflow:auto">';
            h += '<h3 style="padding:10px 10px 0 10px">Requests and Disputes</h3>';
            h += '<table><thead><tr><th>Type</th><th>Status</th><th>Source</th><th>Note</th></tr></thead><tbody>';
            const mergedReqs = [];
            requestsInCalendar.forEach((r) => mergedReqs.push({
                type: r.type || 'REQUEST',
                status: r.status || 'PENDING',
                source: 'CALENDAR',
                note: r.note || '-'
            }));
            requests.forEach((r) => mergedReqs.push({
                type: r.type || 'REQUEST',
                status: r.status || 'PENDING',
                source: r.source || 'REQUEST',
                note: r.note || r.details || '-'
            }));
            if (!mergedReqs.length) {
                h += '<tr><td colspan="4" style="text-align:center;color:var(--muted)">No requests for this day</td></tr>';
            } else {
                mergedReqs.forEach((r) => {
                    h += '<tr>';
                    h += '<td>' + esc(r.type || '-') + '</td>';
                    h += '<td>' + esc(r.status || '-') + '</td>';
                    h += '<td>' + esc(r.source || '-') + '</td>';
                    h += '<td style="max-width:400px">' + esc(r.note || '-') + '</td>';
                    h += '</tr>';
                });
            }
            h += '</tbody></table></div>';

            h += '<div class="C" style="padding:0;overflow:auto">';
            h += '<h3 style="padding:10px 10px 0 10px">Day Timeline</h3>';
            h += '<table><thead><tr><th>Time</th><th>Source</th><th>Label</th><th>Status</th><th>Amount</th><th>Detail</th></tr></thead><tbody>';
            if (!timeline.length) {
                h += '<tr><td colspan="6" style="text-align:center;color:var(--muted)">No timeline events for this day</td></tr>';
            } else {
                timeline.slice(0, 100).forEach((t) => {
                    h += '<tr>';
                    h += '<td>' + esc(String(t.at || '').replace('T', ' ').slice(0, 19) || '-') + '</td>';
                    h += '<td>' + esc(t.source || '-') + '</td>';
                    h += '<td>' + esc(t.label || '-') + '</td>';
                    h += '<td>' + esc(t.state || '-') + '</td>';
                    h += '<td>' + (t.amount === null || t.amount === undefined ? '-' : ('Rs ' + fmt(Number(t.amount || 0)))) + '</td>';
                    h += '<td style="max-width:340px">' + esc(t.detail || '-') + '</td>';
                    h += '</tr>';
                });
            }
            h += '</tbody></table></div>';

            $('dayLogBody').innerHTML = h;
            ensureResponsiveTables('dayLogBody');
        }

        function renderSubCalCalendar() {
            if (!_s.subCalCtx || !_s.subCalCtx.calendar) {
                $('subCalGrid').innerHTML = '<div style="color:var(--muted)">No calendar data</div>';
                return;
            }

            const month = _s.subCalCtx.month;
            const cal = _s.subCalCtx.calendar;
            const days = cal.days || [];
            const summary = cal.summary || {};
            const activeView = String(_s.subCalCtx.view || 'GRID').toUpperCase();
            const selectedProductFilter = String(_s.subCalCtx.productFilter || '').trim();

            const productSeen = new Set();
            const productOptions = [];
            days.forEach((d) => {
                (d.products || []).forEach((p) => {
                    const token = productFilterToken(p);
                    if (!token || productSeen.has(token)) return;
                    productSeen.add(token);
                    productOptions.push({
                        token,
                        label: String(p.productName || p.productId || token).trim()
                    });
                });
            });
            productOptions.sort((a, b) => String(a.label || '').localeCompare(String(b.label || '')));

            const filterSelect = $('subCalProdFilter');
            if (filterSelect) {
                let optionsHtml = '<option value="">All Products</option>';
                productOptions.forEach((opt) => {
                    optionsHtml += '<option value="' + esc(opt.token) + '"' + (opt.token === selectedProductFilter ? ' selected' : '') + '>' + esc(opt.label) + '</option>';
                });
                filterSelect.innerHTML = optionsHtml;
            }
            const productFilterActive = selectedProductFilter !== '';
            const productFilterLabel = productFilterActive
                ? (productOptions.find((p) => p.token === selectedProductFilter)?.label || selectedProductFilter)
                : '';
            const filteredDays = days.map((d) => ({
                ...d,
                products: (d.products || []).filter((p) => {
                    if (!productFilterActive) return true;
                    return productFilterToken(p) === selectedProductFilter;
                })
            }));

            const totalCost = Number(summary.totalCost || 0);
            const totalDeliveries = Number(summary.totalDeliveries || 0);
            const skippedDays = Number(summary.skippedDays || 0);
            const avgPerDay = Number(summary.avgPerDay || 0);
            const disputedDays = filteredDays.filter(d => Array.isArray(d.disputes) && d.disputes.length > 0).length;
            const pauseRequests = Array.isArray(cal.pauseRequests) ? cal.pauseRequests : [];

            let h = '<div class="subcal-hint">Click a product line to edit override. Dispute days are highlighted.</div>';
            h += '<div class="subcal-kpis">';
            h += '<div class="sb"><span class="kl">Total Cost</span><span class="kv">Rs ' + fmt(Math.round(totalCost)) + '</span></div>';
            h += '<div class="sb"><span class="kl">Deliveries</span><span class="kv">' + fmt(totalDeliveries) + '</span></div>';
            h += '<div class="sb"><span class="kl">Skipped</span><span class="kv cal-kpi-err">' + fmt(skippedDays) + '</span></div>';
            h += '<div class="sb"><span class="kl">Avg/Day</span><span class="kv">Rs ' + fmt(Math.round(avgPerDay)) + '</span></div>';
            h += '<div class="sb"><span class="kl">Dispute Days</span><span class="kv cal-kpi-err">' + fmt(disputedDays) + '</span></div>';
            h += '<div class="sb"><span class="kl">Pause Requests</span><span class="kv cal-kpi-ok">' + fmt(pauseRequests.length) + '</span></div>';
            h += '</div>';
            h += '<div class="subcal-toolbar">';
            h += '<button class="tb-btn ' + (activeView === 'GRID' ? 'act' : '') + '" onclick="setSubCalView(\'GRID\')">Grid</button>';
            h += '<button class="tb-btn ' + (activeView === 'LIST' ? 'act' : '') + '" onclick="setSubCalView(\'LIST\')">List</button>';
            h += '<button class="tb-btn" onclick="shareSubCal()">Share</button>';
            h += '<button class="tb-btn" onclick="openCustomerDetailsFromSubCal()">Customer Details</button>';
            h += '<button class="tb-btn" onclick="createSubCalCustomerShareLink()">Customer Link + QR</button>';
            h += '<button class="tb-btn" onclick="openCustomerWhatsappWidget()">WhatsApp</button>';
            h += '<button class="tb-btn" onclick="openCustomerCallLink()">Call</button>';
            h += '<button class="tb-btn" onclick="openCustomerMapLink()">Map</button>';
            h += '<button class="tb-btn" onclick="openSubCalPayment()">Accept Payment</button>';
            h += '</div>';
            if (productFilterActive) {
                h += '<div class="subcal-filter-chip">';
                h += '<span>Showing product: <b>' + esc(productFilterLabel) + '</b></span>';
                h += '<button class="tb-btn" onclick="setSubCalProductFilter(\'\')">Clear Filter</button>';
                h += '</div>';
            }

            if (pauseRequests.length) {
                h += '<div class="C subcal-pause-req">';
                h += '<div class="subcal-pause-title">Pause Request Tracker</div>';
                h += '<div class="subcal-pause-list">';
                pauseRequests.slice(0, 6).forEach((req) => {
                    const rangeText = (req.startDate && req.endDate)
                        ? (req.startDate + ' to ' + req.endDate)
                        : (req.startDate || req.endDate || '-');
                    h += '<div class="subcal-pause-item">';
                    h += '<div><b>' + esc(req.requestId || '-') + '</b> <span class="muted">[' + esc(req.status || 'PENDING') + ']</span></div>';
                    h += '<div class="muted">Range: ' + esc(rangeText) + ' | Reason: ' + esc(req.reason || req.note || '-') + '</div>';
                    h += '</div>';
                });
                h += '</div>';
                h += '</div>';
            }

            if (activeView === 'LIST') {
                h += '<div class="C subcal-list-wrap">';
                h += '<table><thead><tr><th>Date</th><th>Product</th><th>Expected</th><th>Actual</th><th>Status</th><th>Flags</th><th>Action</th><th>Day Logs</th></tr></thead><tbody>';

                let rowCount = 0;
                filteredDays.forEach(d => {
                    const disputeCount = Array.isArray(d.disputes) ? d.disputes.length : 0;
                    (d.products || []).forEach(p => {
                        rowCount += 1;
                        const payload = encodeURIComponent(JSON.stringify({
                            date: d.date,
                            subId: p.subId,
                            productId: p.productId,
                            productName: p.productName,
                            expectedQty: p.expectedQty,
                            actualQty: p.actualQty,
                            status: p.status,
                            hasOverride: !!p.hasOverride,
                            overrideType: p.overrideType || '',
                            overrideReason: p.overrideReason || ''
                        }));
                        const flags = [];
                        if (p.hasOverride) flags.push('Override');
                        if (disputeCount > 0) flags.push(disputeCount + ' dispute');

                        h += '<tr>';
                        h += '<td>' + esc(d.date) + '</td>';
                        h += '<td>' + esc(p.productName || p.productId || '-') + '</td>';
                        h += '<td>' + Number(p.expectedQty || 0) + '</td>';
                        h += '<td>' + (p.actualQty === null || p.actualQty === undefined ? '-' : Number(p.actualQty || 0)) + '</td>';
                        h += '<td>' + esc(p.status || '-') + '</td>';
                        h += '<td>' + (flags.length ? esc(flags.join(' | ')) : '-') + '</td>';
                        h += '<td><button class="tb-btn" onclick="openDayOverride(\'' + payload + '\')">Edit</button></td>';
                        h += '<td><button class="tb-btn" onclick="openDayLogs(\'' + esc(d.date) + '\')">Logs</button></td>';
                        h += '</tr>';
                    });
                });

                if (!rowCount) {
                    h += '<tr><td colspan="8" style="text-align:center;color:var(--muted)">No calendar rows for this month</td></tr>';
                }

                h += '</tbody></table></div>';
                $('subCalGrid').innerHTML = h;
                ensureResponsiveTables('subCalGrid');
                return;
            }

            h += '<div class="subcal-grid">';
            ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].forEach(d => h += '<div class="subcal-weekday">' + d + '</div>');

            const y = parseInt(month.split('-')[0], 10);
            const m = parseInt(month.split('-')[1], 10) - 1;
            const firstDay = new Date(y, m, 1).getDay();
            for (let i = 0; i < firstDay; i++) h += '<div class="cal-empty-slot"></div>';

            filteredDays.forEach(d => {
                let content = '';
                let overrideCount = 0;
                const disputeCount = Array.isArray(d.disputes) ? d.disputes.length : 0;
                let dayClass = 'state-pending';

                if (d.products && d.products.length > 0) {
                    d.products.forEach(p => {
                        const chip = getCalChipDisplay(p);
                        dayClass = chip.dayClass || dayClass;
                        if (p.hasOverride) overrideCount++;
                        const payload = encodeURIComponent(JSON.stringify({
                            date: d.date,
                            subId: p.subId,
                            productId: p.productId,
                            productName: p.productName,
                            expectedQty: p.expectedQty,
                            actualQty: p.actualQty,
                            status: p.status,
                            hasOverride: !!p.hasOverride,
                            overrideType: p.overrideType || '',
                            overrideReason: p.overrideReason || ''
                        }));
                        const shortName = esc((p.productName || p.productId || '').substring(0, 3));
                        content += '<button type="button" class="cal-chip ' + chip.chipClass + (p.hasOverride ? ' ov' : '') + (chip.strike ? ' strike' : '') + '" title="' + esc(buildCalProductMeta(p)) + '" onclick="event.stopPropagation();openDayOverride(\'' + payload + '\')"><span class="cal-chip-name">' + shortName + '</span><span class="cal-chip-sep">:</span><span class="cal-chip-label">' + esc(chip.labelPrefix) + '</span><span class="cal-chip-qty">' + esc(chip.valueText) + '</span></button>';
                    });
                } else {
                    content = '<div class="cal-empty">-</div>';
                }

                h += '<div class="cal-day ' + dayClass + (disputeCount > 0 ? ' has-dispute' : '') + '" onclick="openDayLogs(\'' + esc(d.date) + '\')">';
                h += '<div class="cal-day-head">';
                h += '<span class="cal-day-num">' + d.dayNum + '</span>';
                h += '<span class="cal-day-badges">';
                if (overrideCount > 0) h += '<span class="cal-ov-count">' + overrideCount + ' ov</span>';
                if (disputeCount > 0) h += '<span class="cal-dispute-count">' + disputeCount + ' dispute</span>';
                h += '<button type="button" class="tb-btn cal-log-btn" onclick="event.stopPropagation();openDayLogs(\'' + esc(d.date) + '\')">Logs</button>';
                h += '</span>';
                h += '</div>';
                h += '<div class="cal-chip-wrap">' + content + '</div>';
                h += '</div>';
            });

            h += '</div>';
            $('subCalGrid').innerHTML = h;
            ensureResponsiveTables('subCalGrid');
        }

        async function openSubCal(cid, name) {
            $('subCalModal').classList.add('open');
            $('subCalTitle').textContent = '&#x1F4C5; ' + name + ' - Calendar';
            $('subCalGrid').innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
            resetSubCalShareBox();

            const currentView = _s.subCalCtx && _s.subCalCtx.view ? _s.subCalCtx.view : 'GRID';
            const sameCustomer = _s.subCalCtx && String(_s.subCalCtx.customerId || '') === String(cid || '');
            const currentProductFilter = sameCustomer && _s.subCalCtx && _s.subCalCtx.productFilter ? _s.subCalCtx.productFilter : '';
            _s.subCalCtx = {
                customerId: cid,
                customerName: name,
                month: $('monthSel').value,
                view: currentView,
                productFilter: currentProductFilter,
                calendar: null,
                customerDetail: (sameCustomer && _s.subCalCtx && _s.subCalCtx.customerDetail) ? _s.subCalCtx.customerDetail : null
            };

            try {
                const month = $('monthSel').value;
                const [cal, customerOut] = await Promise.all([
                    API.getCustomerCalendar(cid, month),
                    API.getCustomerDetail(cid).catch(() => null)
                ]);
                _s.subCalCtx.calendar = cal;
                if (customerOut) {
                    _s.subCalCtx.customerDetail = {
                        customerId: customerOut.customerId,
                        name: customerOut.name,
                        mobile: customerOut.mobile,
                        address: customerOut.address,
                        areaId: customerOut.areaId,
                        lat: customerOut.lat,
                        lng: customerOut.lng
                    };
                }
                renderSubCalCalendar();
            } catch (e) {
                $('subCalGrid').innerHTML = '<div style="color:var(--err)">' + e.message + '</div>';
            }
        }

        async function loadProducts() {
            try {
                const prods = await API.getProducts();
                let h = '<table><thead><tr><th>ID</th><th>Name</th><th>Category</th><th>Unit</th><th>Price</th><th>Status</th><th>Edit</th></tr></thead><tbody>';
                prods.forEach(p => {
                    h += '<tr><td>' + esc(p.productId) + '</td><td>' + esc(p.name) + '</td><td>' + (p.category || '-') + '</td><td>' + (p.unit || '') + '</td>';
                    h += '<td>Rs ' + (p.price || 0) + '</td><td><span class="st ' + (p.status === 'ACTIVE' ? 'st-a' : 'st-s') + '">' + p.status + '</span></td>';
                    h += '<td><button class="tb-btn" onclick="openEditProd(\'' + p.productId + '\',\'' + esc(p.name) + '\',\'' + (p.category || '') + '\',\'' + (p.unit || '') + '\',' + (p.price || 0) + ',\'' + p.status + '\')">&#x270E;</button></td></tr>';
                });
                h += '</tbody></table>';
                $('prodList').innerHTML = h;
                ensureResponsiveTables('prodList');
            } catch (e) { $('prodList').innerHTML = '<div style="color:var(--err)">' + e.message + '</div>'; }
        }

        async function addProduct() {
            try {
                await API.createProduct({
                    productId: $('newProdId').value.trim(), name: $('newProdName').value.trim(),
                    unit: $('newProdUnit').value.trim(), price: Number($('newProdPrice').value) || 0,
                    category: $('newProdCat').value
                });
                toast('Product added!', 'ok'); loadProducts();
            } catch (e) { toast(e.message, 'er'); }
        }

        /* --- USERS --- */
        async function loadUsers() {
            try {
                const users = await API.getUsers();
                _s.users = Array.isArray(users) ? users : [];
                let h = '<table><thead><tr><th>Email</th><th>Name</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead><tbody>';
                users.forEach(u => {
                    const safeEmail = String(u.email || '').replace(/'/g, "\\'");
                    h += `<tr><td>${esc(u.email)}</td><td>${esc(u.name || '')}</td><td>${u.role}</td>
                    <td><span class="st ${u.status === 'ACTIVE' ? 'st-a' : 'st-s'}">${u.status}</span></td>
                    <td>
                        <button class="tb-btn" onclick="openEditUser('${safeEmail}','${esc(u.name || '')}', '${u.role}', '${u.status}')">&#x270E;</button>
                        <button class="tb-btn" onclick="resetUserPasswordFlow('${safeEmail}')">Reset Password</button>
                    </td></tr>`;
                });
                h += '</tbody></table>';
                $('userList').innerHTML = h;
                ensureResponsiveTables('userList');
            } catch (e) { $('userList').innerHTML = `<div style="color:var(--err)">${esc(e.message)}</div>`; }
        }

        async function addUser() {
            try {
                await API.createUser({ email: $('newUserEmail').value.trim(), name: $('newUserName').value.trim(), role: $('newUserRole').value });
                toast('User added!', 'ok'); loadUsers();
            } catch (e) { toast(e.message, 'er'); }
        }

        async function resetUserPasswordFlow(email) {
            const targetEmail = String(email || '').trim().toLowerCase();
            if (!targetEmail) {
                toast('Invalid user email', 'er');
                return;
            }
            const reason = prompt('Reason for hard reset', 'Admin hard reset');
            if (reason === null) return;
            const customPassword = prompt('Set custom password (leave blank for auto-generated)', '');

            const payload = {
                reason: String(reason || 'Admin hard reset').trim(),
                forceSignOut: true
            };
            if (customPassword !== null && String(customPassword).trim()) {
                payload.newPassword = String(customPassword).trim();
            }

            try {
                const out = await API.resetUserPassword(targetEmail, payload);
                const tempPassword = String(out?.temporaryPassword || '');
                if (tempPassword && navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(tempPassword);
                }
                const mode = out?.simulated ? 'SIMULATED (dev mode)' : 'SUCCESS';
                alert(
                    'Password reset completed for ' + targetEmail + '\n' +
                    'Status: ' + mode + '\n' +
                    'Temporary Password: ' + tempPassword + '\n\n' +
                    'Temporary password copied to clipboard when supported.'
                );
                toast('Password reset complete', 'ok');
                await loadUsers();
            } catch (e) {
                toast(e.message || 'Unable to reset password', 'er');
            }
        }

        async function showPasswordResetAudit() {
            openQuickListModal('Password Reset Audit');
            try {
                const rows = await API.listUserPasswordResets({ limit: 50 });
                if (!Array.isArray(rows) || !rows.length) {
                    $('quickListBody').innerHTML = '<div class="muted">No password reset records found.</div>';
                    return;
                }
                let h = '<table><thead><tr><th>Time</th><th>User</th><th>Status</th><th>Mode</th><th>By</th><th>Reason</th><th>Error</th></tr></thead><tbody>';
                rows.forEach((r) => {
                    h += '<tr>';
                    h += '<td>' + esc(String(r.createdAt || '').replace('T', ' ').slice(0, 19) || '-') + '</td>';
                    h += '<td><b>' + esc(r.userEmail || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(r.userUid || '-') + '</div></td>';
                    h += '<td>' + esc(r.status || '-') + '</td>';
                    h += '<td>' + esc(r.firebaseMode || '-') + '</td>';
                    h += '<td>' + esc(r.initiatedBy || '-') + '</td>';
                    h += '<td>' + esc(r.reason || '-') + '</td>';
                    h += '<td>' + esc(r.errorMessage || '-') + '</td>';
                    h += '</tr>';
                });
                h += '</tbody></table>';
                $('quickListBody').innerHTML = h;
                ensureResponsiveTables('quickListBody');
            } catch (e) {
                $('quickListBody').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load reset audit') + '</div>';
            }
        }

        function openEditUser(email, name, role, status) {
            $('editUserModal').classList.add('open');
            $('euEmail').value = email;
            $('euName').value = name;
            $('euRole').value = role;
            $('euStatus').value = status;
        }

        async function saveUserEdit() {
            try {
                await API.updateUser($('euEmail').value, {
                    name: $('euName').value,
                    role: $('euRole').value,
                    status: $('euStatus').value
                });
                toast('User updated', 'ok');
                $('editUserModal').classList.remove('open');
                loadUsers();
            } catch (e) { toast(e.message, 'er'); }
        }

        /* --- TRACKING --- */
        function getTrackFilters() {
            return {
                date: $('trackDate') ? $('trackDate').value : '',
                shift: $('trackShift') ? $('trackShift').value : '',
                areaId: $('trackArea') ? $('trackArea').value : '',
                productId: $('trackProduct') ? $('trackProduct').value : '',
                deliveryUserId: $('trackUser') ? $('trackUser').value : '',
                marketingBy: $('trackMarketing') ? $('trackMarketing').value : '',
                status: $('trackStatus') ? $('trackStatus').value : '',
                customerId: $('trackCustomerId') ? String($('trackCustomerId').value || '').trim() : '',
                search: $('trackSearch') ? String($('trackSearch').value || '').trim() : ''
            };
        }

        function applyTrackQuickFilter(field, value) {
            const target = $(field);
            if (!target) return;
            target.value = value || '';
            loadTracking();
        }

        function applyTrackingFiltersFromUrl() {
            const params = new URLSearchParams(window.location.search || '');
            const hasTrackingIntent = params.get('view') === 'track' || params.get('trk_date') || params.get('trk_customer');
            if (!hasTrackingIntent) return false;
            const mappings = [
                ['trackDate', 'trk_date'],
                ['trackShift', 'trk_shift'],
                ['trackArea', 'trk_area'],
                ['trackProduct', 'trk_product'],
                ['trackUser', 'trk_user'],
                ['trackMarketing', 'trk_marketing'],
                ['trackStatus', 'trk_status'],
                ['trackCustomerId', 'trk_customer'],
                ['trackSearch', 'trk_search']
            ];
            mappings.forEach(([id, key]) => {
                const el = $(id);
                if (!el) return;
                const value = params.get(key);
                if (value !== null) el.value = value;
            });
            return true;
        }

        async function shareTrackingFilter() {
            const filters = getTrackFilters();
            if (!filters.date) {
                toast('Date is required for sharing', 'wa');
                return;
            }
            const params = buildTrackingShareParams(filters);
            const deliveryTrackPath = '/delivery.html';
            const shareUrl = window.location.origin + deliveryTrackPath + '?' + params.toString();
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(shareUrl);
                    toast('Delivery filter link copied', 'ok');
                } else {
                    throw new Error('Clipboard unavailable');
                }
            } catch (_e) {
                toast('Unable to copy filter link', 'er');
            }
        }

        function buildTrackingShareParams(filters) {
            const f = filters && typeof filters === 'object' ? filters : getTrackFilters();
            const params = new URLSearchParams(window.location.search || '');
            params.set('view', 'track');
            const map = {
                trk_date: f.date,
                trk_shift: f.shift,
                trk_area: f.areaId,
                trk_product: f.productId,
                trk_user: f.deliveryUserId,
                trk_marketing: f.marketingBy,
                trk_status: f.status,
                trk_customer: f.customerId,
                trk_search: f.search
            };
            Object.keys(map).forEach((k) => {
                const v = String(map[k] || '').trim();
                if (v) params.set(k, v);
                else params.delete(k);
            });
            return params;
        }

        function openRequestsFromTracking() {
            const filters = getTrackFilters();
            showTab('pRequests');
            if ($('reqDeliveryFilter')) $('reqDeliveryFilter').value = filters.deliveryUserId || '';
            if ($('reqMarketingFilter')) $('reqMarketingFilter').value = filters.marketingBy || '';
            if ($('reqProduct')) $('reqProduct').value = filters.productId || '';
            if ($('reqCustomerId')) $('reqCustomerId').value = filters.customerId || '';
            if ($('reqSearch')) $('reqSearch').value = filters.search || '';
            if ($('reqStatus')) $('reqStatus').value = 'PENDING';
            loadRequests();
        }

        function trackStatusPill(status) {
            const st = String(status || '').toUpperCase();
            if (st === 'DONE') return '<span class="track-ops-pill done">DONE</span>';
            if (st === 'SKIPPED') return '<span class="track-ops-pill skipped">SKIPPED</span>';
            return '<span class="track-ops-pill pending">PENDING</span>';
        }

        function normalizeTrackDeliveryRows(payload) {
            if (Array.isArray(payload)) return payload;
            if (payload && Array.isArray(payload.deliveries)) return payload.deliveries;
            if (payload && Array.isArray(payload.customers)) return payload.customers;
            if (payload && Array.isArray(payload.items)) return payload.items;
            return [];
        }

        function toCsvField(value) {
            const raw = String(value === null || value === undefined ? '' : value);
            if (!/[",\n]/.test(raw)) return raw;
            return '"' + raw.replace(/"/g, '""') + '"';
        }

        function trackExportCsv() {
            const rows = Array.isArray(_s.trackRows) ? _s.trackRows : [];
            if (!rows.length) {
                toast('No delivery rows to export', 'wa');
                return;
            }
            const header = [
                'Date',
                'Customer',
                'Customer ID',
                'Phone',
                'Product',
                'Qty',
                'Area',
                'Shift',
                'Delivery User',
                'Marketing',
                'Status'
            ];
            const body = rows.map((r) => [
                String(r.date || '').slice(0, 10),
                r.customerName || '',
                r.customerId || '',
                r.mobile || '',
                r.productName || r.productId || '',
                Number(r.qty || 0),
                r.areaName || r.areaId || '',
                r.shift || '',
                r.assignedDeliveryUser || '',
                r.marketingBy || '',
                r.status || ''
            ]);
            const csv = [header, ...body]
                .map((line) => line.map((v) => toCsvField(v)).join(','))
                .join('\n');
            const fileName = 'delivery_list_' + String(($('trackDate') && $('trackDate').value) || new Date().toISOString().slice(0, 10)) + '.csv';
            if (typeof window.EarlyBirdDownloadTextAsFile === 'function') {
                window.EarlyBirdDownloadTextAsFile(csv, fileName, 'text/csv');
                toast('CSV exported', 'ok');
                return;
            }
            const blob = new Blob([csv], { type: 'text/csv' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = fileName;
            a.click();
            URL.revokeObjectURL(url);
            toast('CSV exported', 'ok');
        }

        async function trackCopyWhatsapp() {
            const rows = Array.isArray(_s.trackRows) ? _s.trackRows : [];
            if (!rows.length) {
                toast('No delivery rows to copy', 'wa');
                return;
            }
            const lines = [];
            lines.push('EarlyBird Delivery List');
            lines.push('Date: ' + String(($('trackDate') && $('trackDate').value) || new Date().toISOString().slice(0, 10)));
            lines.push('Total Rows: ' + rows.length);
            lines.push('');
            rows.forEach((r, idx) => {
                lines.push(
                    (idx + 1) + '. '
                    + String(r.customerName || r.customerId || '-')
                    + ' | ' + String(r.mobile || '-')
                    + ' | ' + String(r.productName || r.productId || '-')
                    + ' | Qty ' + Number(r.qty || 0)
                    + ' | ' + String(r.areaName || r.areaId || '-')
                    + ' | ' + String(r.shift || '-')
                    + ' | ' + String(r.assignedDeliveryUser || '-')
                );
            });
            const text = lines.join('\n');
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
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
            win.document.open();
            win.document.write(html);
            win.document.close();
        }

        function buildTrackSummaryFromRows(rows) {
            const safeRows = Array.isArray(rows) ? rows : [];
            const out = {
                total: 0,
                done: 0,
                pending: 0,
                skipped: 0,
                totalQty: 0,
                byDeliveryUser: {},
                byArea: {},
                byMarketing: {},
                byProduct: {}
            };
            safeRows.forEach((row) => {
                const status = String(row?.status || 'PENDING').toUpperCase();
                const qty = Number(row?.qty || 0) || 0;
                const deliveryUser = String(row?.assignedDeliveryUser || 'UNASSIGNED').trim() || 'UNASSIGNED';
                const areaId = String(row?.areaId || 'UNASSIGNED').trim() || 'UNASSIGNED';
                const areaName = String(row?.areaName || areaId || 'Unassigned').trim() || areaId;
                const marketingBy = String(row?.marketingBy || 'UNASSIGNED').trim().toLowerCase() || 'UNASSIGNED';
                const productId = String(row?.productId || 'UNKNOWN').trim() || 'UNKNOWN';
                const productName = String(row?.productName || productId || 'Unknown Product').trim() || productId;

                out.total += 1;
                if (status !== 'SKIPPED') {
                    out.totalQty += qty;
                }
                if (status === 'DONE') {
                    out.done += 1;
                } else if (status === 'SKIPPED') {
                    out.skipped += 1;
                } else {
                    out.pending += 1;
                }

                if (!out.byDeliveryUser[deliveryUser]) out.byDeliveryUser[deliveryUser] = { total: 0, done: 0, pending: 0 };
                out.byDeliveryUser[deliveryUser].total += 1;
                if (status === 'DONE') out.byDeliveryUser[deliveryUser].done += 1;
                if (status === 'PENDING') out.byDeliveryUser[deliveryUser].pending += 1;

                if (!out.byArea[areaId]) out.byArea[areaId] = { areaName, total: 0, done: 0 };
                out.byArea[areaId].total += 1;
                if (status === 'DONE') out.byArea[areaId].done += 1;

                if (!out.byMarketing[marketingBy]) out.byMarketing[marketingBy] = { total: 0, done: 0 };
                out.byMarketing[marketingBy].total += 1;
                if (status === 'DONE') out.byMarketing[marketingBy].done += 1;

                if (!out.byProduct[productId]) out.byProduct[productId] = { productName, total: 0, done: 0 };
                out.byProduct[productId].total += 1;
                if (status === 'DONE') out.byProduct[productId].done += 1;
            });
            return out;
        }

        async function trackMarkDone(deliveryId, qty) {
            if (!deliveryId) return;
            try {
                const role = String(_s.role || '').toUpperCase();
                let options = null;
                if (role === 'ADMIN') {
                    const ask = confirm('Create same-day clarification request for delivery staff?');
                    if (ask) {
                        const note = prompt(
                            'Clarification note for delivery staff',
                            'Admin confirmed delivery. Please clarify why it was still pending.'
                        );
                        options = { requestClarification: true, clarificationNote: note || '' };
                    } else {
                        options = { requestClarification: false };
                    }
                }
                await API.markDeliveryDone(deliveryId, Number(qty || 0), 'Confirmed from tracking panel', options || undefined);
                toast('Delivery marked done', 'ok');
                loadTracking();
            } catch (e) { toast(e.message || 'Unable to mark done', 'er'); }
        }

        async function trackSkipDelivery(deliveryId) {
            if (!deliveryId) return;
            const reason = prompt('Skip reason', 'Skipped from tracking panel');
            if (reason === null) return;
            try {
                await API.skipDelivery(deliveryId, reason || 'Skipped from tracking panel');
                toast('Delivery skipped', 'ok');
                loadTracking();
            } catch (e) { toast(e.message || 'Unable to skip delivery', 'er'); }
        }

        async function trackBackfillMissingLogs(filters) {
            const f = filters && typeof filters === 'object' ? filters : getTrackFilters();
            const date = String(f.date || '').slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
                throw new Error('Valid date is required for backfill');
            }
            const today = new Date().toISOString().slice(0, 10);
            if (date > today) {
                throw new Error('Backfill approval is allowed for today/past dates only');
            }
            const month = date.slice(0, 7);
            const dayIndex = Math.max(0, Number(date.slice(8, 10)) - 1);
            const params = {
                area: f.areaId || '',
                shift: f.shift || '',
                productId: f.productId || '',
                deliveryUserId: f.deliveryUserId || '',
                search: f.search || '',
                status: ''
            };
            const grid = await fetchMasterSheetGridChunked(month, params);
            const rows = Array.isArray(grid?.customers) ? grid.customers : [];
            const filteredRows = f.customerId
                ? rows.filter((r) => String(r.customerId || '').trim() === String(f.customerId || '').trim())
                : rows;

            let candidates = 0;
            let approved = 0;
            let failed = 0;

            for (const row of filteredRows) {
                const day = Array.isArray(row.days) ? (row.days[dayIndex] || {}) : {};
                const dayStatus = String(day.status || '').toUpperCase();
                if (dayStatus === 'DONE') continue;
                const dayQty = Number(day.qty || 0);
                const expectedQty = Number(day.expectedQty || 0);
                const qty = Number.isFinite(dayQty) && dayQty > 0 ? dayQty : expectedQty;
                if (!Number.isFinite(qty) || qty <= 0) continue;
                candidates += 1;
                try {
                    await API.updateCell(
                        String(row.customerId || '').trim(),
                        date,
                        qty,
                        String(row.productId || '').trim(),
                        String(row.subscriptionId || '').trim()
                    );
                    approved += 1;
                } catch (_e) {
                    failed += 1;
                }
            }

            return { candidates, approved, failed };
        }

        async function trackMarkAllDone() {
            const filters = getTrackFilters();
            if (!filters.date) { toast('Tracking date is required', 'er'); return; }
            if (filters.status && String(filters.status).toUpperCase() !== 'PENDING') {
                toast('Mark-all is supported for pending scope only. Clear status or select PENDING.', 'wa');
                return;
            }
            if (!confirm('Mark all pending deliveries in current filter as done?')) return;
            try {
                const role = String(_s.role || '').toUpperCase();
                const options = {};
                if (filters.deliveryUserId) options.deliveryUserId = filters.deliveryUserId;
                if (filters.areaId) options.areaId = filters.areaId;
                if (filters.productId) options.productId = filters.productId;
                if (filters.marketingBy) options.marketingBy = filters.marketingBy;
                if (filters.customerId) options.customerId = filters.customerId;
                if (filters.search) options.search = filters.search;
                if (role === 'ADMIN') {
                    const ask = confirm('Create same-day clarification requests for delivery staff?');
                    if (ask) {
                        const note = prompt(
                            'Clarification note for bulk confirmation',
                            'Admin confirmed pending deliveries in bulk. Please clarify why they were not closed on time.'
                        );
                        options.requestClarification = true;
                        options.clarificationNote = note || '';
                    } else {
                        options.requestClarification = false;
                    }
                }
                const out = await API.markAllDeliveriesDone(filters.date, filters.shift || '', options);
                const markedDone = Number(out?.markedDone || 0);
                toast('Marked done: ' + markedDone, 'ok');
                if (Number(out?.clarificationRequested || 0) > 0) {
                    toast('Clarification requests created: ' + Number(out.clarificationRequested), 'in');
                }
                if (role === 'ADMIN') {
                    const backfillPrompt = markedDone > 0
                        ? 'Also approve missing delivery logs for this date/filter (rows where app did not create logs)?'
                        : 'No pending delivery logs were updated. Approve missing delivery rows by backfill now?';
                    const doBackfill = confirm(backfillPrompt);
                    if (doBackfill) {
                        const backfill = await trackBackfillMissingLogs(filters);
                        if (Number(backfill.approved || 0) > 0) {
                            toast('Backfilled & approved: ' + Number(backfill.approved), 'ok');
                        } else if (Number(backfill.candidates || 0) === 0) {
                            toast('No missing rows found for backfill', 'in');
                        }
                        if (Number(backfill.failed || 0) > 0) {
                            toast('Backfill failed rows: ' + Number(backfill.failed), 'wa');
                        }
                    } else if (markedDone === 0) {
                        toast('No pending delivery logs found for direct bulk approval', 'in');
                    }
                }
                loadTracking();
            } catch (e) { toast(e.message || 'Unable to mark all done', 'er'); }
        }

        async function trackRespondClarification(requestId) {
            if (!requestId) return;
            const response = prompt('Enter clarification response');
            if (!response) return;
            try {
                await API.respondDeliveryClarification(requestId, response, 'RESOLVED');
                toast('Clarification submitted', 'ok');
                loadTracking();
            } catch (e) { toast(e.message || 'Unable to submit clarification', 'er'); }
        }

        function trackGetDeliveryRow(deliveryId) {
            const key = String(deliveryId || '').trim();
            if (!key) return null;
            if (_s.trackRowMap && _s.trackRowMap[key]) return _s.trackRowMap[key];
            const rows = Array.isArray(_s.trackRows) ? _s.trackRows : [];
            return rows.find((r) => String(r.deliveryId || r.id || '') === key) || null;
        }

        function trackBuildGeneratorStats(rows) {
            const list = Array.isArray(rows) ? rows : [];
            const out = {
                morning: 0,
                evening: 0,
                totalQty: 0,
                customers: 0,
                delivered: 0,
                pending: 0,
                notDelivered: 0
            };
            const customerSet = new Set();
            list.forEach((r) => {
                const shift = String(r?.shift || '').toUpperCase();
                const status = String(r?.status || 'PENDING').toUpperCase();
                const qty = Number(r?.qty || 0) || 0;
                if (shift === 'EVENING') out.evening += 1;
                else out.morning += 1;
                if (status !== 'SKIPPED') {
                    out.totalQty += qty;
                }
                if (status === 'DONE') {
                    out.delivered += 1;
                } else if (status === 'SKIPPED') {
                    out.notDelivered += 1;
                } else {
                    out.pending += 1;
                }
                const cid = String(r?.customerId || '').trim();
                if (cid) customerSet.add(cid);
            });
            out.customers = customerSet.size;
            return out;
        }

        function trackBuildMapLink(address) {
            const q = String(address || '').trim();
            if (!q) return '';
            return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
        }

        async function trackPromptQty(deliveryId) {
            const row = trackGetDeliveryRow(deliveryId);
            if (!row) {
                toast('Delivery row not found', 'er');
                return;
            }
            const currentQty = Number(row.qty || 0);
            const entered = prompt('Update quantity for this delivery', String(currentQty));
            if (entered === null) return;
            const nextQty = Number(entered);
            if (!Number.isFinite(nextQty) || nextQty < 0) {
                toast('Enter a valid quantity', 'er');
                return;
            }
            try {
                await API.updateDeliveryQty(String(row.deliveryId || row.id || ''), nextQty);
                toast('Quantity updated', 'ok');
                loadTracking();
            } catch (e) {
                toast(e.message || 'Unable to update quantity', 'er');
            }
        }

        async function trackAssignDeliveryBoy(deliveryId) {
            const row = trackGetDeliveryRow(deliveryId);
            if (!row) {
                toast('Delivery row not found', 'er');
                return;
            }
            await ensureUsersCache();
            const users = getDeliveryAssigneeUsers();
            const sample = users.slice(0, 12).map((u) => u.email).join(', ');
            const hint = sample ? ('\nAvailable: ' + sample) : '';
            const input = prompt(
                'Delivery user email for this day. Leave blank to clear assignment.' + hint,
                String(row.assignedDeliveryUser || '')
            );
            if (input === null) return;
            const target = String(input || '').trim();
            const subId = String(row.subId || '').trim();
            const date = String(row.date || '').slice(0, 10);
            if (!subId || !date) {
                await trackRaiseRequestFromRow(
                    deliveryId,
                    'CHANGE_DELIVERY_BOY',
                    {
                        note: 'Change delivery boy to ' + (target || 'AUTO_ASSIGN'),
                        withProduct: false,
                        details: { deliveryUserId: target || null }
                    }
                );
                return;
            }
            try {
                await API.setSubscriptionDeliveryAssigneeForDate(subId, date, target || null);
                toast('Delivery user updated for day', 'ok');
                loadTracking();
            } catch (e) {
                toast(e.message || 'Unable to update delivery user', 'er');
            }
        }

        async function trackRaiseRequestFromRow(deliveryId, type, options = {}) {
            const row = trackGetDeliveryRow(deliveryId);
            if (!row || !row.customerId) {
                toast('Customer context missing for request', 'er');
                return;
            }
            const requestType = String(type || 'GENERAL').trim().toUpperCase() || 'GENERAL';
            let note = options.note;
            if (note === undefined) {
                note = prompt(
                    options.promptLabel || ('Reason for ' + requestType),
                    options.noteDefault || (requestType + ' request from delivery generator')
                );
                if (note === null) return;
            }
            const payload = {
                type: requestType,
                customerId: String(row.customerId || '').trim(),
                notes: String(note || '').trim() || (requestType + ' request'),
                details: {
                    source: 'TRACK_GENERATOR',
                    date: String(row.date || '').slice(0, 10),
                    deliveryId: String(row.deliveryId || row.id || ''),
                    productId: row.productId || null,
                    productName: row.productName || null,
                    qty: Number(row.qty || 0),
                    shift: row.shift || null,
                    assignedDeliveryUser: row.assignedDeliveryUser || null,
                    ...(options.details && typeof options.details === 'object' ? options.details : {})
                }
            };
            if (options.withProduct !== false && row.productId) {
                payload.productId = String(row.productId);
            }
            try {
                await API.submitDeliveryRequest(payload);
                toast(requestType + ' request sent', 'ok');
                loadTracking();
            } catch (e) {
                toast(e.message || 'Unable to create request', 'er');
            }
        }

        async function trackHandleMoreAction(selectEl, deliveryId) {
            const action = String(selectEl && selectEl.value ? selectEl.value : '').trim();
            if (selectEl) selectEl.value = '';
            if (!action) return;
            const row = trackGetDeliveryRow(deliveryId);
            if (!row) {
                toast('Delivery row not found', 'er');
                return;
            }
            if (action === 'open_profile') {
                if (row.customerId) openDetail(String(row.customerId));
                else toast('Customer id missing', 'wa');
                return;
            }
            if (action === 'change_boy') {
                await trackAssignDeliveryBoy(deliveryId);
                return;
            }
            if (action === 'pause') {
                await trackRaiseRequestFromRow(deliveryId, 'PAUSE', {
                    promptLabel: 'Pause reason',
                    noteDefault: 'Pause requested from delivery generator'
                });
                return;
            }
            if (action === 'change_shift') {
                const rawShift = prompt('Requested shift (MORNING or EVENING)', String(row.shift || 'MORNING'));
                if (rawShift === null) return;
                const requestedShift = String(rawShift || '').trim().toUpperCase();
                if (requestedShift !== 'MORNING' && requestedShift !== 'EVENING') {
                    toast('Shift must be MORNING or EVENING', 'er');
                    return;
                }
                await trackRaiseRequestFromRow(deliveryId, 'SHIFT_CHANGE', {
                    note: 'Shift change to ' + requestedShift,
                    details: { requestedShift }
                });
                return;
            }
            if (action === 'add_product') {
                const requestedProductId = prompt('Product ID to add', '');
                if (requestedProductId === null) return;
                const pid = String(requestedProductId || '').trim();
                if (!pid) {
                    toast('Product ID is required', 'er');
                    return;
                }
                const qtyInput = prompt('Quantity for added product', '1');
                if (qtyInput === null) return;
                const requestedQty = Number(qtyInput);
                if (!Number.isFinite(requestedQty) || requestedQty <= 0) {
                    toast('Valid quantity is required', 'er');
                    return;
                }
                await trackRaiseRequestFromRow(deliveryId, 'ADD_PRODUCT', {
                    note: 'Additional product request',
                    withProduct: false,
                    details: { requestedProductId: pid, requestedQty }
                });
                return;
            }
            if (action === 'add_note') {
                const nextNote = prompt('Delivery note', String(row.notes || ''));
                if (nextNote === null) return;
                try {
                    await API.updateDeliveryQty(String(row.deliveryId || row.id || ''), Number(row.qty || 0), String(nextNote || ''));
                    toast('Delivery note saved', 'ok');
                    loadTracking();
                } catch (e) {
                    toast(e.message || 'Unable to save note', 'er');
                }
            }
        }

        async function loadTracking() {
            try {
                const filters = getTrackFilters();
                if (!filters.date) {
                    const today = new Date().toISOString().slice(0, 10);
                    filters.date = today;
                    if ($('trackDate')) $('trackDate').value = today;
                }

                const trackingParams = {
                    date: filters.date,
                    shift: filters.shift || '',
                    areaId: filters.areaId || '',
                    productId: filters.productId || '',
                    customerId: filters.customerId || '',
                    deliveryUserId: filters.deliveryUserId || '',
                    marketingBy: filters.marketingBy || '',
                    status: filters.status || '',
                    search: filters.search || ''
                };

                let deliveries = [];
                let deliveriesError = '';
                try {
                    const deliveriesOut = await API.getDeliveries(trackingParams);
                    deliveries = normalizeTrackDeliveryRows(deliveriesOut);
                } catch (e) {
                    deliveriesError = String(e?.message || 'Unable to load delivery rows');
                    deliveries = [];
                }
                deliveries = Array.isArray(deliveries) ? deliveries.slice() : [];
                deliveries.sort((a, b) => {
                    const aPending = String(a.status || '').toUpperCase() === 'PENDING' ? 1 : 0;
                    const bPending = String(b.status || '').toUpperCase() === 'PENDING' ? 1 : 0;
                    if (aPending !== bPending) return bPending - aPending;
                    const aArea = String(a.areaName || a.areaId || '');
                    const bArea = String(b.areaName || b.areaId || '');
                    if (aArea !== bArea) return aArea.localeCompare(bArea);
                    return String(a.customerName || '').localeCompare(String(b.customerName || ''));
                });

                _s.trackRows = deliveries.slice();
                _s.trackRowMap = {};
                deliveries.forEach((row) => {
                    const key = String(row.deliveryId || row.id || '').trim();
                    if (key) _s.trackRowMap[key] = row;
                });

                const summary = buildTrackSummaryFromRows(deliveries);
                if ((!deliveries || !deliveries.length) && Number(summary.total || 0) === 0 && deliveriesError) {
                    throw new Error(deliveriesError);
                }

                let clarifications = [];
                try {
                    const clarOut = await API.getDeliveryClarifications('PENDING', filters.date, 25);
                    clarifications = Array.isArray(clarOut?.items) ? clarOut.items : [];
                } catch (_e) {
                    clarifications = [];
                }

                const role = String(_s.role || '').toUpperCase();
                const shouldLoadDateDetail = role === 'ADMIN' && !!(
                    filters.customerId
                    || filters.areaId
                    || filters.deliveryUserId
                    || filters.productId
                    || filters.search
                    || filters.shift
                );
                let dateDetail = null;
                if (shouldLoadDateDetail) {
                    try {
                        dateDetail = await API.getAdminDateDetail({
                            date: filters.date,
                            customerId: filters.customerId || '',
                            shift: filters.shift || '',
                            status: ''
                        });
                    } catch (_e) {
                        dateDetail = null;
                    }
                }

                const stats = trackBuildGeneratorStats(deliveries);
                let h = '';
                h += '<div class="track-gen-header" style="margin-top:12px">';
                h += '<div><div class="track-gen-title">Delivery List Generator</div><div class="track-gen-subtitle">Filter, approve, and manage delivery actions from one panel</div></div>';
                h += '<div class="track-ops-actions">';
                h += '<button class="btn bp" onclick="loadTracking()">Refresh</button>';
                h += '<button class="btn bg" onclick="trackMarkAllDone()">Bulk Approve Pending</button>';
                h += '<button class="btn bm" onclick="trackExportCsv()">Export CSV</button>';
                h += '<button class="btn bm" onclick="trackPrintDeliverySheets()">Print Boy Sheets</button>';
                h += '<button class="btn bm" onclick="trackCopyBoySheets()">Copy Boy Lists</button>';
                h += '<button class="btn bm" onclick="trackCopyWhatsapp()">Copy WhatsApp</button>';
                h += '<button class="btn bm" onclick="shareTrackingFilter()">Save &amp; Share Filter</button>';
                h += '<button class="btn bm" onclick="openRequestsFromTracking()">Open Requests</button>';
                h += '</div></div>';

                if (deliveriesError) {
                    h += '<div class="muted" style="margin:4px 0 8px">Tracking loaded with fallback mode';
                    if (deliveriesError) h += ' | rows: ' + esc(deliveriesError);
                    h += '</div>';
                }

                h += '<div class="track-gen-kpis">';
                h += '<div class="sb"><span class="kl">Morning</span><span class="kv" style="color:#b45309">' + fmt(stats.morning) + '</span></div>';
                h += '<div class="sb"><span class="kl">Evening</span><span class="kv" style="color:#7c3aed">' + fmt(stats.evening) + '</span></div>';
                h += '<div class="sb"><span class="kl">Total Qty</span><span class="kv" style="color:#15803d">' + fmt(stats.totalQty) + '</span></div>';
                h += '<div class="sb"><span class="kl">Customers</span><span class="kv" style="color:#1d4ed8">' + fmt(stats.customers) + '</span></div>';
                h += '<div class="sb"><span class="kl">Delivered</span><span class="kv" style="color:var(--ok)">' + fmt(stats.delivered) + '</span></div>';
                h += '<div class="sb"><span class="kl">Pending</span><span class="kv" style="color:var(--warn)">' + fmt(stats.pending) + '</span></div>';
                h += '<div class="sb"><span class="kl">Not Delivered</span><span class="kv" style="color:var(--err)">' + fmt(stats.notDelivered) + '</span></div>';
                h += '</div>';

                h += '<div class="C" style="margin-top:12px"><h3>Delivery Rows</h3>';
                h += '<div class="track-ops-list"><table><thead><tr><th>#</th><th>Customer</th><th>Phone</th><th>Product</th><th>Qty</th><th>Area</th><th>Shift</th><th>Delivery Boy</th><th>Status</th><th>Actions</th></tr></thead><tbody>';
                if (!deliveries.length) {
                    h += '<tr><td colspan="10" class="track-gen-empty">No deliveries found for selected filters</td></tr>';
                } else {
                    deliveries.forEach((d, idx) => {
                        const st = String(d.status || '').toUpperCase() || 'PENDING';
                        const safeId = String(d.deliveryId || d.id || '').replace(/'/g, "\\'");
                        const safeCustomerId = String(d.customerId || '').replace(/'/g, "\\'");
                        const qty = Number(d.qty || 0);
                        const tel = normalizePhoneForTel(d.mobile || '');
                        const mapUrl = trackBuildMapLink(d.address || '');
                        h += '<tr>';
                        h += '<td>' + (idx + 1) + '</td>';
                        h += '<td><b>' + esc(d.customerName || d.customerId || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(d.customerId || '-') + '</div></td>';
                        h += '<td>' + esc(d.mobile || '-') + '</td>';
                        h += '<td>' + esc(d.productName || d.productId || '-') + '</td>';
                        h += '<td>' + qty + '</td>';
                        h += '<td>' + esc(d.areaName || d.areaId || '-') + '</td>';
                        h += '<td>' + esc(d.shift || '-') + '</td>';
                        h += '<td>' + esc(d.assignedDeliveryName || d.assignedDeliveryUser || '-') + '</td>';
                        h += '<td>' + trackStatusPill(st) + '</td>';
                        h += '<td><div class="track-gen-actions">';
                        if (st === 'PENDING') {
                            h += '<button class="tb-btn btn-done" onclick="trackMarkDone(\'' + safeId + '\',' + qty + ')">Done</button>';
                            h += '<button class="tb-btn btn-skip" onclick="trackSkipDelivery(\'' + safeId + '\')">Skip</button>';
                        } else {
                            h += '<span style="color:var(--muted);font-size:10px;padding:0 4px">Closed</span>';
                        }
                        h += '<button class="tb-btn" onclick="trackPromptQty(\'' + safeId + '\')">Qty</button>';
                        if (safeCustomerId) {
                            h += '<button class="tb-btn btn-prof" onclick="openDetail(\'' + safeCustomerId + '\')">Profile</button>';
                        }
                        if (tel) {
                            h += '<a class="tb-btn" href="tel:' + esc(tel) + '">Call</a>';
                        }
                        if (mapUrl) {
                            h += '<a class="tb-btn" href="' + esc(mapUrl) + '" target="_blank" rel="noopener noreferrer">Map</a>';
                        }
                        h += '<select class="track-gen-more" onchange="trackHandleMoreAction(this,\'' + safeId + '\')">';
                        h += '<option value="">More Actions</option>';
                        h += '<option value="change_boy">Change Boy</option>';
                        h += '<option value="pause">Pause Request</option>';
                        h += '<option value="change_shift">Shift Request</option>';
                        h += '<option value="add_product">Add Product Req</option>';
                        h += '<option value="add_note">Add Note</option>';
                        h += '<option value="open_profile">Open Profile</option>';
                        h += '</select>';
                        h += '</div></td>';
                        h += '</tr>';
                    });
                }
                h += '</tbody></table></div></div>';

                h += '<details class="C track-advanced" style="margin-top:12px"><summary>Advanced Delivery Breakdown</summary>';
                h += '<div class="track-ops-list"><table><thead><tr><th>Group</th><th>Total</th><th>Done</th><th>Pending</th><th>Open</th></tr></thead><tbody>';
                const byUser = summary.byDeliveryUser || {};
                const byUserEntries = Object.entries(byUser);
                if (!byUserEntries.length) {
                    h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No delivery-user breakdown</td></tr>';
                } else {
                    byUserEntries.forEach(([u, d]) => {
                        const safeUser = String(u || '').replace(/'/g, "\\'");
                        h += '<tr>';
                        h += '<td>' + esc(u || 'UNASSIGNED') + '</td>';
                        h += '<td>' + fmt(Number(d?.total || 0)) + '</td>';
                        h += '<td>' + fmt(Number(d?.done || 0)) + '</td>';
                        h += '<td>' + fmt(Number(d?.pending || 0)) + '</td>';
                        h += '<td><button class="tb-btn" onclick="applyTrackQuickFilter(\'trackUser\',\'' + safeUser + '\')">Filter</button></td>';
                        h += '</tr>';
                    });
                }
                h += '</tbody></table></div>';

                h += '<div class="track-ops-list" style="margin-top:10px"><table><thead><tr><th>Area</th><th>Total</th><th>Done</th><th>%</th><th>Open</th></tr></thead><tbody>';
                const byArea = summary.byArea || {};
                const byAreaEntries = Object.entries(byArea);
                if (!byAreaEntries.length) {
                    h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No area breakdown</td></tr>';
                } else {
                    byAreaEntries.forEach(([areaId, d]) => {
                        const safeArea = String(areaId || '').replace(/'/g, "\\'");
                        const total = Number(d?.total || 0);
                        const done = Number(d?.done || 0);
                        h += '<tr>';
                        h += '<td><b>' + esc(d?.areaName || areaId || 'UNASSIGNED') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(areaId || '-') + '</div></td>';
                        h += '<td>' + fmt(total) + '</td>';
                        h += '<td>' + fmt(done) + '</td>';
                        h += '<td>' + (total > 0 ? Math.round((done / total) * 100) : 0) + '%</td>';
                        h += '<td><button class="tb-btn" onclick="applyTrackQuickFilter(\'trackArea\',\'' + safeArea + '\')">Filter</button></td>';
                        h += '</tr>';
                    });
                }
                h += '</tbody></table></div>';

                h += '<div class="track-ops-list" style="margin-top:10px"><table><thead><tr><th>Marketing</th><th>Total</th><th>Done</th><th>%</th><th>Open</th></tr></thead><tbody>';
                const byMarketing = summary.byMarketing || {};
                const byMarketingEntries = Object.entries(byMarketing);
                if (!byMarketingEntries.length) {
                    h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No marketing breakdown</td></tr>';
                } else {
                    byMarketingEntries.forEach(([marketingEmail, d]) => {
                        const safeMarketing = String(marketingEmail || '').replace(/'/g, "\\'");
                        const total = Number(d?.total || 0);
                        const done = Number(d?.done || 0);
                        h += '<tr>';
                        h += '<td>' + esc(marketingEmail || 'UNASSIGNED') + '</td>';
                        h += '<td>' + fmt(total) + '</td>';
                        h += '<td>' + fmt(done) + '</td>';
                        h += '<td>' + (total > 0 ? Math.round((done / total) * 100) : 0) + '%</td>';
                        h += '<td><button class="tb-btn" onclick="applyTrackQuickFilter(\'trackMarketing\',\'' + safeMarketing + '\')">Filter</button></td>';
                        h += '</tr>';
                    });
                }
                h += '</tbody></table></div>';

                h += '<div class="track-ops-list" style="margin-top:10px"><table><thead><tr><th>Product</th><th>Total</th><th>Done</th><th>%</th><th>Open</th></tr></thead><tbody>';
                const byProduct = summary.byProduct || {};
                const byProductEntries = Object.entries(byProduct);
                if (!byProductEntries.length) {
                    h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No product breakdown</td></tr>';
                } else {
                    byProductEntries.forEach(([pid, d]) => {
                        const safeProduct = String(pid || '').replace(/'/g, "\\'");
                        const total = Number(d?.total || 0);
                        const done = Number(d?.done || 0);
                        h += '<tr>';
                        h += '<td><b>' + esc(d?.productName || pid || 'UNKNOWN') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(pid || '-') + '</div></td>';
                        h += '<td>' + fmt(total) + '</td>';
                        h += '<td>' + fmt(done) + '</td>';
                        h += '<td>' + (total > 0 ? Math.round((done / total) * 100) : 0) + '%</td>';
                        h += '<td><button class="tb-btn" onclick="applyTrackQuickFilter(\'trackProduct\',\'' + safeProduct + '\')">Filter</button></td>';
                        h += '</tr>';
                    });
                }
                h += '</tbody></table></div>';
                h += '</details>';

                h += '<div class="C" style="margin-top:12px"><h3>Pending Clarifications</h3><table><thead><tr><th>Request</th><th>Date</th><th>Customer</th><th>Product</th><th>Note</th><th>Status</th><th>Action</th></tr></thead><tbody>';
                if (!clarifications.length) {
                    h += '<tr><td colspan="7" style="text-align:center;color:var(--muted)">No pending clarifications</td></tr>';
                } else {
                    clarifications.forEach((r) => {
                        const reqId = String(r.requestId || '').replace(/'/g, "\\'");
                        h += '<tr>';
                        h += '<td>' + esc(r.requestId || '-') + '</td>';
                        h += '<td>' + esc(String(r.deliveryDate || r.createdAt || '').slice(0, 10)) + '</td>';
                        h += '<td>' + esc(r.customerName || r.customerId || '-') + '</td>';
                        h += '<td>' + esc(r.productName || r.productId || '-') + '</td>';
                        h += '<td style="max-width:260px">' + esc(r.note || '-') + '</td>';
                        h += '<td>' + esc(r.status || 'PENDING') + '</td>';
                        h += '<td><button class="tb-btn" onclick="trackRespondClarification(\'' + reqId + '\')">Respond</button></td>';
                        h += '</tr>';
                    });
                }
                h += '</tbody></table></div>';

                if (dateDetail && Array.isArray(dateDetail.timeline)) {
                    const ddSummary = dateDetail.summary || {};
                    const ddDeliveries = ddSummary.deliveries || {};
                    const ddPayments = ddSummary.payments || {};
                    const ddRequests = ddSummary.requests || {};
                    const ddOutstandingSummary = ddSummary.monthlyOutstanding || {};
                    const ddOutstanding = Array.isArray(dateDetail.monthlyOutstanding) ? dateDetail.monthlyOutstanding : [];
                    h += '<details class="C track-advanced" style="margin-top:12px"><summary>Date Detail Timeline (Admin)</summary>';
                    h += '<div style="font-size:11px;color:var(--muted);margin-bottom:8px">';
                    h += 'Deliveries: ' + Number(ddDeliveries.total || 0)
                        + ' | Payments: ' + Number(ddPayments.count || 0)
                        + ' | Requests: ' + Number(ddRequests.total || 0)
                        + ' | Outstanding: ' + Number(ddOutstandingSummary.count || ddOutstanding.length || 0)
                        + ' (Rs ' + fmt(Number(ddOutstandingSummary.balance || 0)) + ')'
                        + ' | Events: ' + Number(ddSummary.timelineEvents || 0);
                    h += '</div>';
                    h += '<div class="track-ops-list"><table><thead><tr><th>Time</th><th>Source</th><th>Label</th><th>State</th><th>Amount</th><th>Detail</th></tr></thead><tbody>';
                    if (!dateDetail.timeline.length) {
                        h += '<tr><td colspan="6" style="text-align:center;color:var(--muted)">No timeline events for selected date</td></tr>';
                    } else {
                        dateDetail.timeline.slice(0, 80).forEach((ev) => {
                            h += '<tr>';
                            h += '<td>' + esc(String(ev.at || '').replace('T', ' ').slice(0, 19)) + '</td>';
                            h += '<td>' + esc(ev.source || '-') + '</td>';
                            h += '<td>' + esc(ev.label || '-') + '</td>';
                            h += '<td>' + esc(ev.state || '-') + '</td>';
                            h += '<td>' + (ev.amount === null || ev.amount === undefined ? '-' : ('Rs ' + fmt(Number(ev.amount || 0)))) + '</td>';
                            h += '<td>' + esc(ev.detail || '-') + '</td>';
                            h += '</tr>';
                        });
                    }
                    h += '</tbody></table></div>';

                    h += '<div style="margin-top:12px"><h3>Collection Priority (Trust + Outstanding)</h3>';
                    h += '<div style="font-size:11px;color:var(--muted);margin-bottom:8px">';
                    h += 'Critical: ' + Number(ddOutstandingSummary.critical || 0)
                        + ' | High Risk: ' + Number(ddOutstandingSummary.highRisk || 0)
                        + ' | Medium: ' + Number(ddOutstandingSummary.mediumRisk || 0)
                        + ' | Low: ' + Number(ddOutstandingSummary.lowRisk || 0);
                    h += '</div>';
                    h += '<div class="track-ops-list"><table><thead><tr><th>Customer</th><th>Trust</th><th>Balance</th><th>Month</th><th>Status</th></tr></thead><tbody>';
                    if (!ddOutstanding.length) {
                        h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No outstanding bills for selected month/filter</td></tr>';
                    } else {
                        ddOutstanding.slice(0, 60).forEach((o) => {
                            const trustScore = (o.trustScore === null || o.trustScore === undefined || o.trustScore === '')
                                ? null
                                : Number(o.trustScore);
                            const trustBucket = String(o.trustBucket || '');
                            const trustCls = trustBucket === 'LOW_RISK'
                                ? 'trust-low'
                                : trustBucket === 'MEDIUM_RISK'
                                    ? 'trust-medium'
                                    : trustBucket === 'HIGH_RISK'
                                        ? 'trust-high'
                                        : trustBucket === 'CRITICAL'
                                            ? 'trust-critical'
                                            : '';
                            const trustLabel = o.trustLabel || (trustBucket ? trustBucket.replace(/_/g, ' ') : '');
                            h += '<tr>';
                            h += '<td><b>' + esc(o.customerName || o.customerId || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(o.customerId || '-') + '</div></td>';
                            h += '<td>' + (trustScore === null
                                ? '-'
                                : ('<span class="trust-badge ' + trustCls + '">' + trustScore + '</span> ' + esc(trustLabel))) + '</td>';
                            h += '<td style="font-weight:700;color:var(--err)">Rs ' + fmt(Number(o.balance || 0)) + '</td>';
                            h += '<td>' + esc(o.month || '-') + '</td>';
                            h += '<td>' + esc(o.status || '-') + '</td>';
                            h += '</tr>';
                        });
                    }
                    h += '</tbody></table></div></div>';
                    h += '</details>';
                }

                $('trackContent').innerHTML = h;
                ensureResponsiveTables('trackContent');
            } catch (e) {
                $('trackContent').innerHTML = '<div style="color:var(--err)">' + e.message + '</div>';
            }
        }

        /* --- ANALYTICS --- */
        async function loadAnalytics() {
            try {
                const a = await API.getAnalytics();
                const customers = (a && a.customers && typeof a.customers === 'object') ? a.customers : {};
                const revenue = (a && a.revenue && typeof a.revenue === 'object') ? a.revenue : {};
                const deliveries = (a && a.deliveries && typeof a.deliveries === 'object') ? a.deliveries : {};
                const areaStats = (a && a.areaStats && typeof a.areaStats === 'object') ? a.areaStats : {};
                const categoryStats = (a && a.categoryStats && typeof a.categoryStats === 'object') ? a.categoryStats : {};
                const productStats = (a && a.productStats && typeof a.productStats === 'object') ? a.productStats : {};

                const totalCustomers = Number(customers.total || 0);
                const activeCustomers = Number(customers.active || 0);
                const pausedCustomers = Number(customers.paused || Math.max(totalCustomers - activeCustomers, 0));
                const monthBill = Number(revenue.monthBill || revenue.thisMonth || revenue.totalBilled || 0);
                const monthPaid = Number(revenue.monthPaid || revenue.totalCollected || 0);
                const outstanding = Number(
                    revenue.outstanding !== undefined
                        ? revenue.outstanding
                        : Math.max(monthBill - monthPaid, 0)
                );
                const doneDeliveries = Number(deliveries.done || deliveries.todayDone || 0);
                const totalDeliveries = Number(deliveries.total || deliveries.today || 0);
                const deliveryRate = Number(
                    deliveries.rate !== undefined
                        ? deliveries.rate
                        : (totalDeliveries > 0 ? Math.round((doneDeliveries / totalDeliveries) * 100) : 0)
                );

                let h = '';
                h += '<div class="ac"><h3>Customers</h3><div class="bn">' + fmt(totalCustomers) + '</div><div class="sn">Active: ' + fmt(activeCustomers) + ' | Paused: ' + fmt(pausedCustomers) + '</div></div>';
                h += '<div class="ac"><h3>Revenue</h3><div class="bn">Rs ' + fmt(monthBill) + '</div><div class="sn">Paid: Rs ' + fmt(monthPaid) + ' | Outstanding: Rs ' + fmt(outstanding) + '</div></div>';
                h += '<div class="ac"><h3>Deliveries</h3><div class="bn">' + fmt(deliveryRate) + '%</div><div class="sn">' + fmt(doneDeliveries) + '/' + fmt(totalDeliveries) + ' completed</div></div>';

                h += '<div class="ac"><h3>By Area</h3><table><thead><tr><th>Area</th><th>Customers</th><th>Active</th></tr></thead><tbody>';
                const areaEntries = Object.entries(areaStats);
                if (!areaEntries.length) {
                    h += '<tr><td colspan="3" style="text-align:center;color:var(--muted)">No area analytics available</td></tr>';
                } else {
                    areaEntries.forEach(([area, s]) => {
                        h += '<tr><td>' + esc(area) + '</td><td>' + fmt(Number(s?.customers || 0)) + '</td><td>' + fmt(Number(s?.active || 0)) + '</td></tr>';
                    });
                }
                h += '</tbody></table></div>';

                h += '<div class="ac"><h3>By Category</h3><table><thead><tr><th>Category</th><th>Revenue</th><th>Qty</th></tr></thead><tbody>';
                const categoryEntries = Object.entries(categoryStats);
                if (!categoryEntries.length) {
                    h += '<tr><td colspan="3" style="text-align:center;color:var(--muted)">No category analytics available</td></tr>';
                } else {
                    categoryEntries.forEach(([cat, s]) => {
                        h += '<tr><td><b>' + esc(cat) + '</b></td><td>Rs ' + fmt(Number(s?.revenue || 0)) + '</td><td>' + fmt(Number(s?.qty || 0)) + '</td></tr>';
                    });
                }
                h += '</tbody></table></div>';

                h += '<div class="ac"><h3>By Product</h3><table><thead><tr><th>Product</th><th>Subscribers</th><th>Revenue</th></tr></thead><tbody>';
                const productEntries = Object.entries(productStats);
                if (!productEntries.length) {
                    h += '<tr><td colspan="3" style="text-align:center;color:var(--muted)">No product analytics available</td></tr>';
                } else {
                    productEntries.forEach(([_pid, s]) => {
                        h += '<tr><td>' + esc(s?.name || '-') + '</td><td>' + fmt(Number(s?.subscribers || 0)) + '</td><td>Rs ' + fmt(Number(s?.revenue || 0)) + '</td></tr>';
                    });
                }
                h += '</tbody></table></div>';

                $('analyticsContent').innerHTML = h;
                ensureResponsiveTables('analyticsContent');
            } catch (e) { $('analyticsContent').innerHTML = '<div style="color:var(--err)">' + e.message + '</div>'; }
        }

        async function loadCommissionSummary() {
            const hostSummary = $('commissionSummary');
            const hostList = $('commissionList');
            if (!hostSummary || !hostList) return;
            hostSummary.innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
            hostList.innerHTML = '';
            try {
                const month = $('cmMonth') ? $('cmMonth').value : new Date().toISOString().slice(0, 7);
                const status = $('cmStatusFilter') ? $('cmStatusFilter').value : '';
                const out = await API.getCommissionSummary({ month, status });
                const totals = out && out.totals ? out.totals : {};
                hostSummary.innerHTML =
                    '<div style="display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px">' +
                    '<div class="sb"><span class="kl">Entries</span><span class="kv">' + fmt(Number(totals.totalEntries || 0)) + '</span></div>' +
                    '<div class="sb"><span class="kl">Total</span><span class="kv">Rs ' + fmt(Number(totals.totalAmount || 0)) + '</span></div>' +
                    '<div class="sb"><span class="kl">Pending</span><span class="kv" style="color:var(--warn)">Rs ' + fmt(Number(totals.pendingAmount || 0)) + '</span></div>' +
                    '<div class="sb"><span class="kl">Settled</span><span class="kv" style="color:var(--ok)">Rs ' + fmt(Number(totals.settledAmount || 0)) + '</span></div>' +
                    '<div class="sb"><span class="kl">Cancelled</span><span class="kv" style="color:var(--err)">Rs ' + fmt(Number(totals.cancelledAmount || 0)) + '</span></div>' +
                    '</div>';

                const rows = Array.isArray(out && out.entries) ? out.entries : [];
                if (!rows.length) {
                    hostList.innerHTML = '<div class="muted">No commission/bonus entries for selected month.</div>';
                    return;
                }

                let h = '<table><thead><tr><th>Entry</th><th>User</th><th>Type</th><th>Reference</th><th>Amount</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead><tbody>';
                rows.forEach((r) => {
                    const statusText = String(r.status || 'PENDING').toUpperCase();
                    const safeEntryId = String(r.entryId || '').replace(/'/g, "\\'");
                    h += '<tr>';
                    h += '<td>' + esc(r.entryId || '-') + '</td>';
                    h += '<td>' + esc(r.userEmail || '-') + '</td>';
                    h += '<td>' + esc(r.sourceType || '-') + '</td>';
                    h += '<td>' + esc(r.referenceId || '-') + '</td>';
                    h += '<td>Rs ' + fmt(Number(r.amount || 0)) + '</td>';
                    h += '<td>' + esc(statusText) + '</td>';
                    h += '<td>' + esc(String(r.createdAt || '').replace('T', ' ').slice(0, 19) || '-') + '</td>';
                    h += '<td>';
                    if (statusText !== 'SETTLED') {
                        h += '<button class="tb-btn" onclick="updateCommissionEntryStatus(\'' + safeEntryId + '\',\'SETTLED\')">Settle</button> ';
                    }
                    if (statusText !== 'PENDING') {
                        h += '<button class="tb-btn" onclick="updateCommissionEntryStatus(\'' + safeEntryId + '\',\'PENDING\')">Reopen</button> ';
                    }
                    if (statusText !== 'CANCELLED') {
                        h += '<button class="tb-btn" onclick="updateCommissionEntryStatus(\'' + safeEntryId + '\',\'CANCELLED\')">Cancel</button>';
                    }
                    h += '</td>';
                    h += '</tr>';
                });
                h += '</tbody></table>';
                hostList.innerHTML = h;
                ensureResponsiveTables(hostList);
            } catch (e) {
                hostSummary.innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load commission summary') + '</div>';
                hostList.innerHTML = '';
            }
        }

        async function generateCommissionEntries() {
            const month = $('cmMonth') ? $('cmMonth').value : new Date().toISOString().slice(0, 7);
            const amountPerCustomer = Number($('cmPerCustomer') ? $('cmPerCustomer').value : 50);
            if (!Number.isFinite(amountPerCustomer) || amountPerCustomer <= 0) {
                toast('Valid commission amount is required', 'er');
                return;
            }
            try {
                const out = await API.generateCommission(month, amountPerCustomer);
                toast('Commission generated. Created: ' + Number(out.created || 0), 'ok');
                await loadCommissionSummary();
            } catch (e) {
                toast(e.message || 'Unable to generate commission', 'er');
            }
        }

        async function addCommissionBonus() {
            const userEmail = $('cmBonusUser') ? $('cmBonusUser').value : '';
            const amount = Number($('cmBonusAmount') ? $('cmBonusAmount').value : 0);
            const month = $('cmMonth') ? $('cmMonth').value : new Date().toISOString().slice(0, 7);
            const notes = $('cmBonusNotes') ? $('cmBonusNotes').value : '';
            const referenceId = $('cmBonusRef') ? $('cmBonusRef').value : '';
            if (!userEmail) {
                toast('Select user for bonus', 'er');
                return;
            }
            if (!Number.isFinite(amount) || amount <= 0) {
                toast('Enter valid bonus amount', 'er');
                return;
            }
            try {
                await API.addBonusEntry({
                    month,
                    userEmail,
                    amount,
                    notes,
                    referenceId
                });
                toast('Bonus entry added', 'ok');
                if ($('cmBonusAmount')) $('cmBonusAmount').value = '0';
                if ($('cmBonusRef')) $('cmBonusRef').value = '';
                if ($('cmBonusNotes')) $('cmBonusNotes').value = '';
                await loadCommissionSummary();
            } catch (e) {
                toast(e.message || 'Unable to add bonus', 'er');
            }
        }

        async function updateCommissionEntryStatus(entryId, status) {
            try {
                await API.updateCommissionStatus(entryId, status);
                toast('Entry updated: ' + status, 'ok');
                await loadCommissionSummary();
            } catch (e) {
                toast(e.message || 'Unable to update entry', 'er');
            }
        }

        /* --- SETTINGS --- */
        function cfr(key, val, label) {
            return '<div class="cr"><label>' + esc(label || key) + '</label><input id="cfg_' + key + '" value="' + esc(val || '') + '" data-key="' + key + '"/></div>';
        }

        async function loadCfg() {
            if (!$('cfgForm')) return;
            $('cfgForm').innerHTML = '<div class="ld"><div class="sp"></div> Loading settings...</div>';
            try {
                if (!API || typeof API.getAllConfig !== 'function') {
                    throw new Error('Settings API not loaded. Hard refresh (Ctrl + F5).');
                }
                const c = await API.getAllConfig();
                let h = '<h2>&#9881; Settings</h2>';
                h += '<h3>WhatsApp</h3>' + cfr('WHATSAPP_PHONE_ID', c.WHATSAPP_PHONE_ID, 'Phone ID') + cfr('WHATSAPP_TOKEN', c.WHATSAPP_TOKEN, 'Token') + cfr('WHATSAPP_BUSINESS_ID', c.WHATSAPP_BUSINESS_ID, 'Business ID');
                h += '<h3>UPI</h3>' + cfr('UPI_VPA', c.UPI_VPA, 'UPI VPA') + cfr('UPI_PAYEE_NAME', c.UPI_PAYEE_NAME, 'Payee Name');
                h += '<h3>Backup</h3>' + cfr('BACKUP_FOLDER_ID', c.BACKUP_FOLDER_ID, 'Folder ID');
                h += '<div style="margin-top:16px"><button class="btn bp" onclick="saveCfg()">Save Settings</button></div>';
                $('cfgForm').innerHTML = h;
            } catch (e) {
                const msg = String(e && e.message ? e.message : 'Unable to load settings');
                const hint = /unauthorized|forbidden|403/i.test(msg) ? 'Admin role is required for Settings.' : '';
                $('cfgForm').innerHTML = '<div class="C" style="padding:12px;border:1px solid var(--err);color:var(--err)"><b>Settings load failed</b><div style="margin-top:6px">' + esc(msg) + '</div><div style="margin-top:6px;color:var(--muted)">' + esc(hint) + '</div></div>';
            }
        }

        async function saveCfg() {
            const inputs = document.querySelectorAll('#cfgForm input[data-key]');
            const updates = {};
            inputs.forEach(inp => { updates[inp.getAttribute('data-key')] = inp.value; });
            try {
                await API.saveAllConfig(updates);
                toast('Settings saved!', 'ok');
            } catch (e) { toast(e.message, 'er'); }
        }

        /* --- MODAL HELPERS --- */
        function closeModal() {
            document.querySelectorAll('.modal-bg').forEach(m => m.classList.remove('open'));
            if ($('embeddedToolFrame')) $('embeddedToolFrame').src = 'about:blank';
            _s.openDetailCid = null;
            _s.detailEditMode = false;
            _s.detailViewModel = null;
            _s.detailCalCtx = null;
            _s.detailBillingCtx = null;
            queueLiveSync('modal-close', 80);
        }
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                closeNotifCenter();
                closeModal();
            }
        });

        /* --- START --- */
        window.addEventListener('resize', () => {
            if (_mobileResizeTimer) clearTimeout(_mobileResizeTimer);
            _mobileResizeTimer = setTimeout(() => {
                const wasMobile = _s.isMobile;
                const isMobile = updateMobileUiFlag();
                if (wasMobile !== isMobile && _s.gridData) {
                    renderGrid(_s.gridData);
                }
            }, 140);
        });
        window.addEventListener('orientationchange', () => {
            const wasMobile = _s.isMobile;
            const isMobile = updateMobileUiFlag();
            if (wasMobile !== isMobile && _s.gridData) {
                renderGrid(_s.gridData);
            }
        });
        updateMobileUiFlag();
        init();
        async function showLedger(cid) {
            $('ledgerModal').classList.add('open');
            $('ledgerContent').innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
            try {
                const entries = await API.getCustomerLedger(cid);
                if (!entries.length) {
                    $('ledgerContent').innerHTML = '<div class="muted">No ledger history found.</div>';
                    return;
                }
                let h = '<table><thead><tr><th>Date</th><th>Type</th><th>Amount</th><th>Method</th><th>Notes</th></tr></thead><tbody>';
                entries.forEach(p => {
                    const entryType = String(p.entryType || 'PAYMENT').toUpperCase();
                    const typeLabel = entryType === 'OPENING_BALANCE' ? 'OPENING BALANCE' : 'PAYMENT';
                    const amountClass = entryType === 'OPENING_BALANCE' ? 'color:var(--warn)' : 'color:var(--ok)';
                    h += '<tr>';
                    h += '<td>' + (p.date ? new Date(p.date).toLocaleDateString() : '-') + '</td>';
                    h += '<td>' + typeLabel + '</td>';
                    h += '<td style="font-weight:bold;' + amountClass + '">Rs ' + (Number(p.amount || 0)) + '</td>';
                    h += '<td>' + esc(p.method || '-') + '</td>';
                    h += '<td style="font-size:11px;color:var(--muted)">' + esc(p.notes || '') + '</td>';
                    h += '</tr>';
                });
                h += '</tbody></table>';
                $('ledgerContent').innerHTML = h;
                ensureResponsiveTables('ledgerContent');
            } catch (e) { $('ledgerContent').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Failed to load ledger') + '</div>'; }
        }
    