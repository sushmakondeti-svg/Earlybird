    1: 
    2:         /* --- STATE --- */
    3:         const _s = (window.EarlyBirdMastersheetState && typeof window.EarlyBirdMastersheetState.createLegacyState === 'function')
    4:             ? window.EarlyBirdMastersheetState.createLegacyState()
    5:             : {
    6:                 page: 1, pageSize: 2000, gridData: null, role: null, gridParticularFilter: '', gridProductFilter: '', gridNameFilter: '', gridMobileFilter: '', gridAreaFilter: '', gridQtyFilter: '', gridDeliveryBoyFilter: '', gridMarketingBoyFilter: '', gridParticularSort: '', gridBillingSort: '', gridSortKey: '', gridSortDir: '', gridHideZeroBlankBilling: false,
    7:                 users: [],
    8:                 subCalCtx: null,
    9:                 detailCalCtx: null,
   10:                 detailBillingCtx: null,
   11:                 detailViewModel: null,
   12:                 detailEditMode: false,
   13:                 detailSubFilter: 'ALL',
   14:                 overrideCtx: null,
   15:                 pauseCtx: null,
   16:                 dayLogCtx: null,
   17:                 reqQuickSubId: null,
   18:                 hideDayColumns: false,
   19:                 gridReqSeq: 0,
   20:                 kpiReqSeq: 0,
   21:                 isMobile: false,
   22:                 notifOpen: false,
   23:                 notifItems: [],
   24:                 notifLastLoadAt: 0,
   25:                 notifPollTimer: null,
   26:                 liveSyncTimer: null,
   27:                 liveSyncStartTimer: null,
   28:                 liveSyncInFlight: false,
   29:                 liveSyncMs: 30000, // Every 30s ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â was 12s; callPgSync blocks for 3-20s so 12s caused permanent queue buildup
   30:                 liveSyncKickTimer: null,
   31:                 mobileDayDate: '',
   32:                 mobileGridMode: 'ALL',
   33:                 openDetailCid: null,
   34:                 trackRows: []
   35:             };
   36:         let _areaSubMap = {};
   37:         let _mobileResizeTimer = null;
   38: 
   39:         function isDeliveryRoleUi(role) {
   40:             const normalized = String(role || '').trim().toUpperCase();
   41:             return normalized === 'DELIVERY' || normalized === 'DELIVERY_BOY';
   42:         }
   43: 
   44:         function updateMobileUiFlag() {
   45:             const isMobile = window.matchMedia('(max-width: 960px)').matches;
   46:             _s.isMobile = isMobile;
   47:             if (document && document.body) {
   48:                 document.body.setAttribute('data-mobile', isMobile ? 'true' : 'false');
   49:             }
   50:             return isMobile;
   51:         }
   52: 
   53:         function ensureResponsiveTables(rootOrId) {
   54:             const root = typeof rootOrId === 'string' ? $(rootOrId) : rootOrId;
   55:             if (!root || !root.querySelectorAll) return;
   56:             root.querySelectorAll('table').forEach((tbl) => {
   57:                 if (tbl.closest('.table-mobile-wrap')) return;
   58:                 const parent = tbl.parentElement;
   59:                 if (!parent) return;
   60:                 const wrap = document.createElement('div');
   61:                 wrap.className = 'table-mobile-wrap';
   62:                 parent.insertBefore(wrap, tbl);
   63:                 wrap.appendChild(tbl);
   64:             });
   65:         }
   66: 
   67:         function updateAdminNetworkUi() {
   68:             const badge = $('offlineBadgeAdmin');
   69:             if (!badge) return;
   70:             const online = navigator.onLine !== false;
   71:             badge.style.display = online ? 'none' : 'inline-flex';
   72:         }
   73: 
   74:         async function triggerInstallAppAdmin() {
   75:             try {
   76:                 if (!window.EarlyBirdPwa || typeof window.EarlyBirdPwa.promptInstall !== 'function') {
   77:                     toast('Install is not supported on this browser', 'wa');
   78:                     return;
   79:                 }
   80:                 const result = await window.EarlyBirdPwa.promptInstall();
   81:                 if (result && result.ok) {
   82:                     if ($('installAppBtnAdmin')) $('installAppBtnAdmin').style.display = 'none';
   83:                     toast('App installed', 'ok');
   84:                     return;
   85:                 }
   86:                 toast(result && result.outcome === 'dismissed' ? 'Install dismissed' : 'Install not available', 'in');
   87:             } catch (_e) {
   88:                 toast('Install failed on this browser', 'er');
   89:             }
   90:         }
   91: 
   92:         function bindAdminPwaUi() {
   93:             updateAdminNetworkUi();
   94:             window.addEventListener('online', updateAdminNetworkUi);
   95:             window.addEventListener('offline', updateAdminNetworkUi);
   96:             window.addEventListener('earlybird:pwa-install-available', () => {
   97:                 if ($('installAppBtnAdmin')) $('installAppBtnAdmin').style.display = 'inline-flex';
   98:             });
   99:             window.addEventListener('earlybird:pwa-installed', () => {
  100:                 if ($('installAppBtnAdmin')) $('installAppBtnAdmin').style.display = 'none';
  101:                 toast('App installed', 'ok');
  102:             });
  103:         }
  104: 
  105:         /* --- INIT --- */
  106:         async function init() {
  107:             const session = (window.EarlyBirdMastersheetInit && typeof window.EarlyBirdMastersheetInit.initializeSession === 'function')
  108:                 ? await window.EarlyBirdMastersheetInit.initializeSession({ pageId: 'mastersheet' })
  109:                 : await EarlyBirdPageBootstrap.bootstrapPage({ pageId: 'mastersheet' });
  110:             if (!session.ok) { return; }
  111:             bindAdminPwaUi();
  112:             const user = session.user;
  113:             const useMasterModules = (window.EarlyBirdMastersheetInit && typeof window.EarlyBirdMastersheetInit.shouldUseMasterModules === 'function')
  114:                 ? window.EarlyBirdMastersheetInit.shouldUseMasterModules()
  115:                 : true;
  116: 
  117:             updateMobileUiFlag();
  118:             _s.hideDayColumns = false;
  119:             localStorage.removeItem('EB_HIDE_DAY_COLS');
  120:             updateDayColumnToggleBtn();
  121: 
  122:             $('userInfo').textContent = user.email;
  123:             _s.userEmail = String(user.email || '').toLowerCase();
  124:             _s.role = String(session.role || '').trim().toUpperCase() || null;
  125:             if ($('adminMonitorBtn')) $('adminMonitorBtn').style.display = _s.role === 'ADMIN' ? 'inline-flex' : 'none';
  126: 
  127:             // Bug #6 fix: Hide admin-only UI controls for DELIVERY / DELIVERY_BOY roles
  128:             const _isDeliveryRole = isDeliveryRoleUi(_s.role);
  129:             if (_isDeliveryRole) {
  130:                 // Hide Settings tab (admin only)
  131:                 document.querySelectorAll('.tab.admin-only').forEach(el => { el.style.display = 'none'; });
  132:                 // Hide Add Customer button
  133:                 const addCustTab = document.querySelector('.tab[onclick*="openNewCustModal"]');
  134:                 if (addCustTab) addCustTab.style.display = 'none';
  135:                 // Hide Monthly Actions, Overdue and Request badge buttons (financial controls)
  136:                 const monthlyActBtn = document.querySelector('.month-control-chip');
  137:                 if (monthlyActBtn) monthlyActBtn.style.display = 'none';
  138:                 // Hide Import/Export buttons (write operations)
  139:                 document.querySelectorAll('.t-act-btn.gn, .t-menu-wrap .t-act-btn.yw').forEach(el => { el.style.display = 'none'; });
  140:                 // Hide Delivery Generator, QR Billing, Reconcile buttons (admin/billing)
  141:                 document.querySelectorAll('button[onclick="openQrBilling()"], button[onclick="openDeliveryGenerator()"]').forEach(el => { el.style.display = 'none'; });
  142:                 document.querySelectorAll('.t-menu-wrap').forEach(el => { if (el.querySelector('.t-act-btn.bm')) el.style.display = 'none'; });
  143:             }
  144: 
  145:             if (useMasterModules && window.EarlyBirdMastersheetBootstrap && typeof window.EarlyBirdMastersheetBootstrap.populateMonthSelectors === 'function') {
  146:                 window.EarlyBirdMastersheetBootstrap.populateMonthSelectors({
  147:                     getPreviousMonthString: getPreviousMonthString
  148:                 });
  149:             } else {
  150:                 // Populate month selector (last 12 months)
  151:                 const sel = $('monthSel');
  152:                 for (let i = 0; i < 12; i++) {
  153:                     const d = new Date(); d.setMonth(d.getMonth() - i);
  154:                     const m = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  155:                     sel.innerHTML += '<option value="' + m + '">' + m + '</option>';
  156:                 }
  157:                 if ($('cmMonth')) $('cmMonth').value = new Date().toISOString().slice(0, 7);
  158:                 if ($('reqAuditMonth')) $('reqAuditMonth').value = getPreviousMonthString();
  159:                 if ($('reqAuditLimit')) $('reqAuditLimit').value = '500';
  160:                 if ($('monthCtrlMonth')) $('monthCtrlMonth').value = $('monthSel') ? $('monthSel').value : getPreviousMonthString();
  161:                 if ($('monthCtrlAuditLimit')) $('monthCtrlAuditLimit').value = '500';
  162:             }
  163:             const bootstrapMonth = $('monthSel') ? $('monthSel').value : new Date().toISOString().slice(0, 7);
  164:             const lookupsPromise = (window.EarlyBirdMastersheetApi && typeof window.EarlyBirdMastersheetApi.loadBootstrapLookups === 'function')
  165:                 ? window.EarlyBirdMastersheetApi.loadBootstrapLookups({ month: bootstrapMonth })
  166:                 : Promise.allSettled([API.getAreas(), API.getUsers(), API.getProducts()]).then((results) => ({
  167:                     areasResult: results[0],
  168:                     usersResult: results[1],
  169:                     productsResult: results[2]
  170:                 }));
  171:             const kpiPromise = loadKPIs();
  172:             await loadGrid({ refreshKPIs: false });
  173:             const lookups = await lookupsPromise;
  174:             await kpiPromise;
  175:             if (useMasterModules && window.EarlyBirdMastersheetBootstrap && typeof window.EarlyBirdMastersheetBootstrap.applyBootstrapLookups === 'function') {
  176:                 window.EarlyBirdMastersheetBootstrap.applyBootstrapLookups({
  177:                     lookups: lookups,
  178:                     state: _s,
  179:                     esc: esc,
  180:                     refreshAreaSelectors: refreshAreaSelectors
  181:                 });
  182:             } else {
  183:                 const areasResult = lookups.areasResult;
  184:                 const usersResult = lookups.usersResult;
  185:                 const productsResult = lookups.productsResult;
  186: 
  187:                 if (areasResult.status === 'fulfilled') {
  188:                     refreshAreaSelectors(areasResult.value);
  189:                 } else {
  190:                     console.error('Areas load error:', areasResult.reason);
  191:                 }
  192: 
  193:                 if (usersResult.status === 'fulfilled') {
  194:                     const users = Array.isArray(usersResult.value) ? usersResult.value : [];
  195:                     _s.users = users;
  196:                     const dboySel = $('dboySel');
  197:                     const ncDboy = $('ncDboy');
  198:                     const ncMarket = $('ncMarket');
  199:                     const trackUser = $('trackUser');
  200:                     const trackMarketing = $('trackMarketing');
  201:                     const reqDelivery = $('reqDeliveryFilter');
  202:                     const reqMarketing = $('reqMarketingFilter');
  203:                     const cmBonusUser = $('cmBonusUser');
  204:                     users.forEach(u => {
  205:                         const role = String(u.role || '').toUpperCase();
  206:                         if (isDeliveryRoleUi(role)) {
  207:                             const opt = '<option value="' + u.email + '">' + esc(u.name || u.email) + '</option>';
  208:                             if (dboySel) dboySel.innerHTML += opt;
  209:                             if (ncDboy) ncDboy.innerHTML += opt;
  210:                             if (trackUser) trackUser.innerHTML += opt;
  211:                             if (reqDelivery) reqDelivery.innerHTML += opt;
  212:                         }
  213:                         if (ncMarket) {
  214:                             ncMarket.innerHTML += '<option value="' + u.email + '">' + esc(u.name || u.email) + '</option>';
  215:                         }
  216:                         if (trackMarketing && role === 'MARKETING') {
  217:                             trackMarketing.innerHTML += '<option value="' + u.email + '">' + esc(u.name || u.email) + '</option>';
  218:                         }
  219:                         if (reqMarketing && role === 'MARKETING') {
  220:                             reqMarketing.innerHTML += '<option value="' + u.email + '">' + esc(u.name || u.email) + '</option>';
  221:                         }
  222:                         if (cmBonusUser && (role === 'MARKETING' || isDeliveryRoleUi(role))) {
  223:                             cmBonusUser.innerHTML += '<option value="' + u.email + '">' + esc(u.name || u.email) + ' (' + role + ')</option>';
  224:                         }
  225:                     });
  226:                 } else {
  227:                     console.error('Users load error:', usersResult.reason);
  228:                 }
  229: 
  230:                 if (productsResult.status === 'fulfilled') {
  231:                     const prods = Array.isArray(productsResult.value) ? productsResult.value : [];
  232:                     const psel = $('productSel');
  233:                     const ncProd = $('ncProd');
  234:                     const trackProduct = $('trackProduct');
  235:                     const reqProduct = $('reqProduct');
  236:                     prods.forEach(p => {
  237:                         const opt = '<option value="' + p.productId + '">' + esc(p.name) + '</option>';
  238:                         if (psel) psel.innerHTML += opt;
  239:                         if (ncProd) ncProd.innerHTML += opt;
  240:                         if (trackProduct) trackProduct.innerHTML += opt;
  241:                         if (reqProduct) reqProduct.innerHTML += opt;
  242:                     });
  243:                 } else {
  244:                     console.error('Products load error:', productsResult.reason);
  245:                 }
  246:             }
  247: 
  248:             // Tab setup
  249:             if (useMasterModules && window.EarlyBirdMastersheetBootstrap && typeof window.EarlyBirdMastersheetBootstrap.wireTabs === 'function') {
  250:                 window.EarlyBirdMastersheetBootstrap.wireTabs(function (tabId) {
  251:                     showTab(tabId);
  252:                 });
  253:             } else {
  254:                 document.querySelectorAll('.tab[data-tab]').forEach(t => {
  255:                     t.addEventListener('click', () => showTab(t.dataset.tab));
  256:                 });
  257:             }
  258:             if ($('ncArea')) $('ncArea').addEventListener('change', refreshNcSubAreaOptions);
  259: 
  260:             // Set today for track date
  261:             $('trackDate').value = new Date().toISOString().slice(0, 10);
  262: 
  263:             // Defer badge refreshes ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â cosmetic only; delay so they don't contend with
  264:             // the critical initial data load on the spawnSync-blocked server.
  265:             setTimeout(() => refreshRequestBadges().catch(() => { }), 15000);
  266:             setTimeout(() => refreshNotifBadge().catch(() => { }), 18000);
  267: 
  268:             if (_s.notifPollTimer) clearInterval(_s.notifPollTimer);
  269:             _s.notifPollTimer = setInterval(() => {
  270:                 refreshNotifBadge();
  271:                 if (_s.notifOpen) loadNotifCenter({ force: true });
  272:             }, 60000);
  273: 
  274:             document.addEventListener('click', (event) => {
  275:                 const panel = $('notifPanel');
  276:                 const bell = $('notifBell');
  277:                 if (!panel || !panel.classList.contains('open')) return;
  278:                 const target = event && event.target;
  279:                 if (!target) return;
  280:                 if (panel.contains(target)) return;
  281:                 if (bell && bell.contains(target)) return;
  282:                 closeNotifCenter();
  283:             });
  284:             window.addEventListener('eb:data-mutated', () => {
  285:                 queueLiveSync('mutation', 120);
  286:             });
  287:             window.addEventListener('storage', (event) => {
  288:                 if (!event || event.key !== 'EB_DATA_TOUCH' || !event.newValue) return;
  289:                 queueLiveSync('storage', 120);
  290:             });
  291:             window.addEventListener('online', () => {
  292:                 updateLiveSyncState('Live: On', true);
  293:                 queueLiveSync('online', 40);
  294:             });
  295:             window.addEventListener('offline', () => {
  296:                 updateLiveSyncState('Live: Offline', false);
  297:             });
  298:             document.addEventListener('visibilitychange', () => {
  299:                 if (!document.hidden) queueLiveSync('visible', 40);
  300:             });
  301:             window.addEventListener('beforeunload', () => {
  302:                 stopLiveSync();
  303:                 if (_s.notifPollTimer) {
  304:                     clearInterval(_s.notifPollTimer);
  305:                     _s.notifPollTimer = null;
  306:                 }
  307:             });
  308:             startLiveSync();
  309: 
  310:             const shouldOpenTracking = applyTrackingFiltersFromUrl();
  311:             if (shouldOpenTracking) {
  312:                 showTab('pTrack');
  313:                 loadTracking();
  314:             }
  315:         }
  316: 
  317:         /* --- TABS --- */
  318:         function showTab(id) {
  319:             const panel = $(id);
  320:             const tab = document.querySelector('[data-tab="' + id + '"]');
  321:             if (!panel || !tab) {
  322:                 toast('Unable to open tab: ' + id, 'er');
  323:                 return;
  324:             }
  325:             document.querySelectorAll('.tab').forEach(t => t.classList.remove('act'));
  326:             document.querySelectorAll('.panel').forEach(p => p.classList.remove('show'));
  327:             panel.classList.add('show');
  328:             tab.classList.add('act');
  329: 
  330:             // Toggle toolbar visibility
  331:             $('gridToolbar').style.display = id === 'pGrid' ? 'flex' : 'none';
  332:             $('kpiBar').style.display = id === 'pGrid' || id === 'pMonitor' ? 'flex' : 'none';
  333: 
  334:             // Lazy load panel content
  335:             if (id === 'pMonitor') loadMonitor();
  336:             if (id === 'pAreas') loadAreas();
  337:             if (id === 'pProducts') loadProducts();
  338:             if (id === 'pUsers') loadUsers();
  339:             if (id === 'pTrack') loadTracking();
  340:             if (id === 'pRequests') {
  341:                 loadRequests();
  342:                 loadMonthWorkflowStatus();
  343:             }
  344:             if (id === 'pAnalytics') loadAnalytics();
  345:             if (id === 'pCommission') loadCommissionSummary();
  346:             if (id === 'pSettings') loadCfg();
  347:         }
  348: 
  349:         /* --- KPIs --- */
  350:         function syncFinancialKpisFromGridData(data) {
  351:             const rows = getGridVisibleRows(Array.isArray(data && data.customers) ? data.customers : []);
  352:             if (!rows.length) {
  353:                 $('kpiBill').textContent = 'Rs ' + fmt(0);
  354:                 $('kpiPaid').textContent = 'Rs ' + fmt(0);
  355:                 $('kpiOut').textContent = 'Rs ' + fmt(0);
  356:                 return;
  357:             }
  358:             const totals = computeGridBillingTotals(rows);
  359:             $('kpiBill').textContent = 'Rs ' + fmt(Number(totals.tentativeAmount || 0));
  360:             $('kpiPaid').textContent = 'Rs ' + fmt(Number(totals.monthPaid || 0));
  361:             $('kpiOut').textContent = 'Rs ' + fmt(Number(totals.pendingAmount || 0));
  362:         }
  363: 
  364:         async function loadKPIs(options = {}) {
  365:             const reqSeq = ++_s.kpiReqSeq;
  366:             try {
  367:                 const month = $('monthSel').value;
  368:                 const noCache = options && options.noCache === true;
  369:                 const s = await API.getGridSummary(month, noCache ? { noCache: 1 } : {});
  370:                 if (reqSeq !== _s.kpiReqSeq) return;
  371:                 $('kpiCust').textContent = fmt(s.totalCustomers || 0);
  372:                 $('kpiActive').textContent = fmt(s.activeCustomers || 0);
  373:                 $('kpiOverdue').textContent = fmt(s.overdueCount || 0);
  374:                 $('kpiOut').textContent = 'Rs ' + fmt(s.outstanding || 0);
  375:                 $('kpiTodayTotal').textContent = fmt(s.todayDeliveries || 0);
  376:                 $('kpiTodayDone').textContent = fmt(s.todayDone || 0);
  377:                 $('kpiBill').textContent = 'Rs ' + fmt(s.monthBill || 0);
  378:                 $('kpiPaid').textContent = 'Rs ' + fmt(s.monthPaid || 0);
  379:                 if (_s.gridData && _s.gridData.month === month) {
  380:                     syncFinancialKpisFromGridData(_s.gridData);
  381:                 }
  382: 
  383:                 if ($('badgeOverdue')) $('badgeOverdue').textContent = s.overdueCount || 0;
  384:                 refreshRequestBadges();
  385:             } catch (e) { console.error('KPI error:', e); }
  386:         }
  387: 
  388:         function resolveGridChunkSize() {
  389:             const raw = Number(
  390:                 (typeof window.MASTERSHEET_GRID_CHUNK_SIZE !== 'undefined')
  391:                     ? window.MASTERSHEET_GRID_CHUNK_SIZE
  392:                     : (_s.pageSize || 2000)
  393:             );
  394:             const normalized = Number.isFinite(raw) ? Math.round(raw) : 2000;
  395:             return Math.min(Math.max(normalized, 100), 5000);
  396:         }
  397: 
  398:         async function fetchMasterSheetGridChunked(month, params, options = {}) {
  399:             const isAborted = typeof options.isAborted === 'function'
  400:                 ? options.isAborted
  401:                 : function () { return false; };
  402:             const chunkSize = resolveGridChunkSize();
  403: 
  404:             try {
  405:                 const full = await API.getMasterSheetGrid(month, params, null, null);
  406:                 if (isAborted()) return null;
  407: 
  408:                 const rows = Array.isArray(full && full.customers) ? full.customers : [];
  409:                 const totalCustomers = Number(
  410:                     (full && full.totalCustomers)
  411:                     || (full && full.totalRows)
  412:                     || rows.length
  413:                     || 0
  414:                 );
  415: 
  416:                 if (rows.length || totalCustomers === 0) {
  417:                     return Object.assign({}, full, {
  418:                         page: 1,
  419:                         customers: rows,
  420:                         totalRows: Number((full && full.totalRows) || rows.length || 0),
  421:                         totalCustomers: totalCustomers || rows.length
  422:                     });
  423:                 }
  424:             } catch (_e) {
  425:             }
  426: 
  427:             const first = await API.getMasterSheetGrid(month, params, 1, chunkSize);
  428:             if (isAborted()) return null;
  429: 
  430:             const firstRows = Array.isArray(first && first.customers) ? first.customers : [];
  431:             const totalCustomers = Number(
  432:                 (first && first.totalCustomers)
  433:                 || (first && first.totalRows)
  434:                 || firstRows.length
  435:                 || 0
  436:             );
  437:             const totalPages = Math.max(1, Math.ceil(totalCustomers / chunkSize));
  438: 
  439:             if (totalPages <= 1) {
  440:                 return Object.assign({}, first, {
  441:                     page: 1,
  442:                     pageSize: chunkSize,
  443:                     customers: firstRows,
  444:                     totalRows: Number((first && first.totalRows) || firstRows.length || 0),
  445:                     totalCustomers: totalCustomers || firstRows.length
  446:                 });
  447:             }
  448: 
  449:             const rows = firstRows.slice();
  450:             for (let page = 2; page <= totalPages; page += 1) {
  451:                 if (isAborted()) return null;
  452:                 const part = await API.getMasterSheetGrid(month, params, page, chunkSize);
  453:                 if (isAborted()) return null;
  454:                 const partRows = Array.isArray(part && part.customers) ? part.customers : [];
  455:                 rows.push(...partRows);
  456:             }
  457: 
  458:             return Object.assign({}, first, {
  459:                 page: 1,
  460:                 pageSize: chunkSize,
  461:                 customers: rows,
  462:                 totalRows: rows.length,
  463:                 totalCustomers: totalCustomers || rows.length
  464:             });
  465:         }
  466:         /* --- GRID --- */
  467:         async function loadGrid(options = {}) {
  468:             const showLoading = options.showLoading !== false;
  469:             const refreshKPIs = options.refreshKPIs !== false;
  470:             const noCache = options && options.noCache === true;
  471:             const month = $('monthSel').value;
  472:             const productId = $('productSel').value;
  473:             const areaId = $('areaSel') ? $('areaSel').value : '';
  474:             const shift = $('shiftSel') ? $('shiftSel').value : '';
  475:             const status = $('statusSel') ? $('statusSel').value : '';
  476:             const dboy = $('dboySel') ? $('dboySel').value : '';
  477:             const reqSeq = ++_s.gridReqSeq;
  478: 
  479:             if (showLoading) {
  480:                 $('gridLoading').style.display = 'flex';
  481:                 $('sheetWrap').style.display = 'none';
  482:             }
  483: 
  484:             try {
  485:                 const searchTerm = ($('searchBox').value || '').trim();
  486:                 const params = {
  487:                     productId,
  488:                     area: areaId,
  489:                     shift,
  490:                     status,
  491:                     deliveryUserId: dboy,
  492:                     search: searchTerm
  493:                 };
  494:                 if (noCache) params.noCache = 1;
  495:                 _s.pageSize = resolveGridChunkSize();
  496:                 const data = await fetchMasterSheetGridChunked(month, params, {
  497:                     isAborted: function () { return reqSeq !== _s.gridReqSeq; }
  498:                 });
  499:                 if (!data) return;
  500:                 if (reqSeq !== _s.gridReqSeq) return;
  501:                 _s.gridData = data;
  502:                 renderGrid(data);
  503:                 syncFinancialKpisFromGridData(data);
  504: 
  505:                 const totalRows = getGridVisibleRows(Array.isArray(data.customers) ? data.customers : []).length;
  506:                 if ($('rowCounter')) $('rowCounter').textContent = totalRows + ' Records';
  507: 
  508:                 $('gridLoading').style.display = 'none';
  509:                 $('sheetWrap').style.display = 'block';
  510:                 if (refreshKPIs) loadKPIs(noCache ? { noCache: true } : {});
  511:             } catch (e) {
  512:                 if (reqSeq !== _s.gridReqSeq) return;
  513:                 $('gridLoading').innerHTML = '<div style="color:var(--err)">' + e.message + '</div>';
  514:                 console.error('Grid error:', e);
  515:             }
  516:         }
  517: 
  518:         function getGridRowCustomerBilling(row) {
  519:             const tentative = Number(
  520:                 row && row.customerTentativeAmount !== undefined
  521:                     ? row.customerTentativeAmount
  522:                     : (row && row.customerTotalAmount !== undefined
  523:                         ? row.customerTotalAmount
  524:                         : (row && row.totalAmount !== undefined ? row.totalAmount : 0))
  525:             ) || 0;
  526:             const hasMonthBill = !!(
  527:                 row && (
  528:                     row.customerHasMonthBill === true
  529:                     || row.hasMonthBill === true
  530:                 )
  531:             );
  532:             const billed = Number(
  533:                 row && row.customerBilledAmount !== undefined
  534:                     ? row.customerBilledAmount
  535:                     : (
  536:                         row && row.monthBillAmount !== undefined
  537:                             ? row.monthBillAmount
  538:                             : (hasMonthBill ? 0 : tentative)
  539:                     )
  540:             ) || 0;
  541:             const unbilled = Number(
  542:                 row && row.customerUnbilledAmount !== undefined
  543:                     ? row.customerUnbilledAmount
  544:                     : Math.max(tentative - billed, 0)
  545:             ) || 0;
  546:             const paid = Number(
  547:                 row && row.customerMonthPaid !== undefined
  548:                     ? row.customerMonthPaid
  549:                     : (row && row.monthPaid !== undefined ? row.monthPaid : 0)
  550:             ) || 0;
  551:             const derivedPending = Math.max(billed - paid, 0) + unbilled;
  552:             const pending = Number(
  553:                 row && row.customerPendingAmount !== undefined
  554:                     ? row.customerPendingAmount
  555:                     : (
  556:                         row && row.customerBalance !== undefined
  557:                             ? row.customerBalance
  558:                             : (
  559:                                 hasMonthBill
  560:                                     ? Number((row && row.balance !== undefined) ? row.balance : 0)
  561:                                     : derivedPending
  562:                             )
  563:                     )
  564:             ) || 0;
  565:             const prev = Number(
  566:                 row && row.customerPrevBalance !== undefined
  567:                     ? row.customerPrevBalance
  568:                     : (row && row.prevBalance !== undefined ? row.prevBalance : 0)
  569:             ) || 0;
  570:             const billedDue = Math.max(billed - paid, 0);
  571:             return {
  572:                 tentative,
  573:                 billed,
  574:                 unbilled,
  575:                 billedDue,
  576:                 paid,
  577:                 pending,
  578:                 prev,
  579:                 total: tentative,
  580:                 balance: pending
  581:             };
  582:         }
  583: 
  584:         function computeGridBillingTotals(rows) {
  585:             const seen = new Set();
  586:             const totals = {
  587:                 tentativeAmount: 0,
  588:                 billedAmount: 0,
  589:                 unbilledAmount: 0,
  590:                 prevBalance: 0,
  591:                 monthPaid: 0,
  592:                 pendingAmount: 0
  593:             };
  594:             (Array.isArray(rows) ? rows : []).forEach((row) => {
  595:                 const key = String((row && row.customerId) || '');
  596:                 if (!key || seen.has(key)) return;
  597:                 seen.add(key);
  598:                 const b = getGridRowCustomerBilling(row);
  599:                 totals.tentativeAmount += Number(b.tentative || 0);
  600:                 totals.billedAmount += Number(b.billed || 0);
  601:                 totals.unbilledAmount += Number(b.unbilled || 0);
  602:                 totals.prevBalance += Number(b.prev || 0);
  603:                 totals.monthPaid += Number(b.paid || 0);
  604:                 totals.pendingAmount += Number(b.pending || 0);
  605:             });
  606:             totals.totalAmount = totals.tentativeAmount;
  607:             totals.balance = totals.pendingAmount;
  608:             return totals;
  609:         }
  610: 
  611:         function getGridDayCellToken(day) {
  612:             const status = String(day && day.status ? day.status : '').toUpperCase();
  613:             if (status === 'NOT_DELIVERED') return 'ND';
  614:             if (status === 'PENDING') return 'PD';
  615:             if (status === 'MISSED') return 'MS';
  616:             if (status === 'SKIPPED') return 'SK';
  617:             if (status === 'NONE') return '';
  618:             return '';
  619:         }
  620: 
  621:         function getGridDayCellStatusClass(day) {
  622:             const status = String(day && day.status ? day.status : '').toUpperCase();
  623:             if (status === 'DELIVERED' || status === 'DONE') return 'gs-delivered';
  624:             if (status === 'NOT_DELIVERED' || status === 'MISSED' || status === 'SKIPPED') return 'gs-not-delivered';
  625:             if (status === 'EXPECTED' || status === 'AUTO' || status === 'UPCOMING' || status === 'PENDING') return 'gs-tentative';
  626:             return '';
  627:         }
  628:         function normalizeGridFilterToken(value) {
  629:             return String(value || '').trim().toLowerCase();
  630:         }
  631: 
  632:         function getGridNameLabel(row) {
  633:             return String(row && row.name || '').trim();
  634:         }
  635: 
  636:         function getGridMobileLabel(row) {
  637:             return String(row && row.mobile || '').trim();
  638:         }
  639: 
  640:         function getGridProductLabel(row) {
  641:             return String(row && (row.productName || row.productId || row.product_id) || '').trim();
  642:         }
  643: 
  644:         function getGridParticularLabel(row) {
  645:             return getGridProductLabel(row);
  646:         }
  647: 
  648:         function getGridAreaLabel(row) {
  649:             return String(row && (row.areaName || row.areaId || row.areaid || row.area) || '').trim();
  650:         }
  651: 
  652:         function getGridDeliveryBoyLabel(row) {
  653:             return String(row && (row.deliveryBoy || row.deliveryboy || row.deliveryUserEmail || row.deliveryuseremail || row.deliveryUserId || row.deliveryuserid) || '').trim();
  654:         }
  655: 
  656:         function getGridMarketingBoyLabel(row) {
  657:             return String(row && (row.marketingBy || row.marketingby || row.marketing_by) || '').trim();
  658:         }
  659: 
  660:         function getGridQtyLabel(row) {
  661:             const qty = Number(row && (row.defaultQty || (row.subscription ? row.subscription.default_qty : 0)) || 0);
  662:             return Number.isFinite(qty) ? String(qty) : '';
  663:         }
  664: 
  665:         function getGridOptionList(rows, labelGetter, sortMode) {
  666:             const seen = new Map();
  667:             (Array.isArray(rows) ? rows : []).forEach((row) => {
  668:                 const label = String(labelGetter(row) || '').trim();
  669:                 if (!label) return;
  670:                 const value = normalizeGridFilterToken(label);
  671:                 if (!seen.has(value)) seen.set(value, label);
  672:             });
  673:             const items = Array.from(seen.entries()).map(([value, label]) => ({ value, label }));
  674:             if (String(sortMode || 'text').toLowerCase() === 'number') {
  675:                 return items.sort((a, b) => Number(a.label || 0) - Number(b.label || 0));
  676:             }
  677:             return items.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base', numeric: true }));
  678:         }
  679: 
  680:         function ensureGridFilterSelectionValid(stateKey, options) {
  681:             const current = normalizeGridFilterToken(_s[stateKey]);
  682:             if (!current) {
  683:                 _s[stateKey] = '';
  684:                 return;
  685:             }
  686:             if (!Array.isArray(options) || !options.some((opt) => opt.value === current)) {
  687:                 _s[stateKey] = '';
  688:             }
  689:         }
  690: 
  691:         function getGridTentativeBillingValue(row) {
  692:             const billing = getGridRowCustomerBilling(row);
  693:             return Number(billing && billing.tentative !== undefined ? billing.tentative : (row && row.totalAmount)) || 0;
  694:         }
  695: 
  696:         function compareGridText(a, b) {
  697:             return String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'base', numeric: true });
  698:         }
  699: 
  700:         function compareGridNumber(a, b) {
  701:             return Number(a || 0) - Number(b || 0);
  702:         }
  703: 
  704:         function getGridHeaderDefinitions() {
  705:             return [
  706:                 { columnKey: 'name', label: 'Name', stateKey: 'gridNameFilter', labelGetter: getGridNameLabel, sortMode: 'text' },
  707:                 { columnKey: 'mobile', label: 'Mobile', stateKey: 'gridMobileFilter', labelGetter: getGridMobileLabel, sortMode: 'text' },
  708:                 { columnKey: 'area', label: 'Area', stateKey: 'gridAreaFilter', labelGetter: getGridAreaLabel, sortMode: 'text' },
  709:                 { columnKey: 'product', label: 'Product', stateKey: 'gridProductFilter', labelGetter: getGridProductLabel, sortMode: 'text' },
  710:                 { columnKey: 'qty', label: 'Qty', stateKey: 'gridQtyFilter', labelGetter: getGridQtyLabel, sortMode: 'number' }
  711:             ];
  712:         }
  713: 
  714:         function getGridHeaderDefinition(columnKey) {
  715:             return getGridHeaderDefinitions().find((def) => def.columnKey === columnKey) || null;
  716:         }
  717: 
  718:         function getGridHeaderFilterValue(def) {
  719:             return normalizeGridFilterToken(def && def.stateKey ? _s[def.stateKey] : '');
  720:         }
  721: 
  722:         function getGridVisibleRows(rows) {
  723:             let out = Array.isArray(rows) ? rows.slice() : [];
  724:             if (!out.length) return out;
  725: 
  726:             getGridHeaderDefinitions().forEach((def) => {
  727:                 const filterValue = getGridHeaderFilterValue(def);
  728:                 if (!filterValue) return;
  729:                 out = out.filter((row) => normalizeGridFilterToken(def.labelGetter(row)) === filterValue);
  730:             });
  731: 
  732:             const sortKey = String(_s.gridSortKey || '').trim();
  733:             const sortDir = String(_s.gridSortDir || '').toUpperCase();
  734:             const sortDef = getGridHeaderDefinition(sortKey);
  735:             if (sortDef && (sortDir === 'ASC' || sortDir === 'DESC')) {
  736:                 out.sort((a, b) => {
  737:                     const cmp = sortDef.sortMode === 'number'
  738:                         ? compareGridNumber(sortDef.labelGetter(a), sortDef.labelGetter(b))
  739:                         : compareGridText(sortDef.labelGetter(a), sortDef.labelGetter(b));
  740:                     if (cmp !== 0) return sortDir === 'DESC' ? -cmp : cmp;
  741:                     return compareGridText(getGridNameLabel(a), getGridNameLabel(b));
  742:                 });
  743:             }
  744: 
  745:             return out;
  746:         }
  747: 
  748:         function refreshGridView() {
  749:             if (_s.gridData) {
  750:                 renderGrid(_s.gridData);
  751:                 syncFinancialKpisFromGridData(_s.gridData);
  752:                 const totalRows = getGridVisibleRows(Array.isArray(_s.gridData.customers) ? _s.gridData.customers : []).length;
  753:                 if ($('rowCounter')) $('rowCounter').textContent = totalRows + ' Records';
  754:             }
  755:         }
  756: 
  757:         function setGridHeaderFilter(columnKey, value) {
  758:             const def = getGridHeaderDefinition(columnKey);
  759:             if (!def) return;
  760:             _s[def.stateKey] = normalizeGridFilterToken(value);
  761:             refreshGridView();
  762:         }
  763: 
  764:         function setGridHeaderSort(columnKey, value) {
  765:             _s.gridSortKey = String(columnKey || '').trim();
  766:             _s.gridSortDir = String(value || '').toUpperCase();
  767:             refreshGridView();
  768:         }
  769: 
  770:         function closeGridHeaderMenu(node) {
  771:             const menu = node && node.closest ? node.closest('details') : null;
  772:             if (menu) menu.removeAttribute('open');
  773:         }
  774: 
  775:         function filterGridHeaderOptions(input) {
  776:             const wrap = input && input.closest ? input.closest('.grid-header-menu__card') : null;
  777:             if (!wrap) return;
  778:             const query = normalizeGridFilterToken(input.value);
  779:             wrap.querySelectorAll('.grid-header-menu__option[data-option-label]').forEach((btn) => {
  780:                 const label = normalizeGridFilterToken(btn.getAttribute('data-option-label'));
  781:                 btn.style.display = !query || label.indexOf(query) !== -1 ? '' : 'none';
  782:             });
  783:         }
  784: 
  785:         function setGridParticularFilter(value) {
  786:             setGridHeaderFilter('product', value);
  787:         }
  788: 
  789:         function setGridAreaFilter(value) {
  790:             setGridHeaderFilter('area', value);
  791:         }
  792: 
  793:         function setGridDeliveryBoyFilter(value) {
  794:             _s.gridDeliveryBoyFilter = normalizeGridFilterToken(value);
  795:             refreshGridView();
  796:         }
  797: 
  798:         function setGridMarketingBoyFilter(value) {
  799:             _s.gridMarketingBoyFilter = normalizeGridFilterToken(value);
  800:             refreshGridView();
  801:         }
  802: 
  803:         function setGridParticularSort(value) {
  804:             setGridHeaderSort('product', value);
  805:         }
  806: 
  807:         function setGridBillingSort(value) {
  808:             _s.gridBillingSort = String(value || '').toUpperCase();
  809:             if (_s.gridBillingSort) {
  810:                 _s.gridSortKey = '';
  811:                 _s.gridSortDir = '';
  812:             }
  813:             refreshGridView();
  814:         }
  815: 
  816:         function setGridHideZeroBlankBilling(checked) {
  817:             _s.gridHideZeroBlankBilling = !!checked;
  818:             refreshGridView();
  819:         }
  820: 
  821:         function resetGridViewFilters() {
  822:             getGridHeaderDefinitions().forEach((def) => { _s[def.stateKey] = ''; });
  823:             _s.gridParticularFilter = '';
  824:             _s.gridDeliveryBoyFilter = '';
  825:             _s.gridMarketingBoyFilter = '';
  826:             _s.gridParticularSort = '';
  827:             _s.gridBillingSort = '';
  828:             _s.gridSortKey = '';
  829:             _s.gridSortDir = '';
  830:             _s.gridHideZeroBlankBilling = false;
  831:             refreshGridView();
  832:         }
  833: 
  834:         function renderGridFilterSelect(label, selectedValue, options, allLabel, onChangeFn) {
  835:             let h = '<div class="fi" style="margin:0">';
  836:             h += '<label>' + esc(label) + '</label>';
  837:             h += '<select class="tb-sel" style="width:100%" onchange="' + onChangeFn + '(this.value)">';
  838:             h += '<option value="">' + esc(allLabel) + '</option>';
  839:             (Array.isArray(options) ? options : []).forEach((opt) => {
  840:                 h += '<option value="' + esc(opt.value) + '"' + (selectedValue === opt.value ? ' selected' : '') + '>' + esc(opt.label) + '</option>';
  841:             });
  842:             h += '</select></div>';
  843:             return h;
  844:         }
  845: 
  846:         function buildGridViewControls(rows, visibleCount, isMobile) {
  847:             return '';
  848:         }
  849: 
  850:         function renderGridHeaderMenu(columnKey, rows) {
  851:             const def = getGridHeaderDefinition(columnKey);
  852:             if (!def) return '<th>' + esc(columnKey || '') + '</th>';
  853:             const options = getGridOptionList(rows, def.labelGetter, def.sortMode);
  854:             ensureGridFilterSelectionValid(def.stateKey, options);
  855:             const activeFilter = getGridHeaderFilterValue(def);
  856:             const activeSort = String(_s.gridSortKey || '') === def.columnKey ? String(_s.gridSortDir || '').toUpperCase() : '';
  857:             const isActive = !!(activeFilter || activeSort);
  858:             const sortAscLabel = def.sortMode === 'number' ? 'Sort Low-High' : 'Sort A-Z';
  859:             const sortDescLabel = def.sortMode === 'number' ? 'Sort High-Low' : 'Sort Z-A';
  860: 
  861:             let h = '<th class="grid-filter-th">';
  862:             h += '<div class="grid-filter-head">';
  863:             h += '<span class="grid-filter-head__label">' + esc(def.label) + '</span>';
  864:             h += '<details class="grid-header-menu">';
  865:             h += '<summary class="grid-header-menu__trigger' + (isActive ? ' is-active' : '') + '" title="Filter and sort ' + esc(def.label) + '">';
  866:             h += '<span class="grid-header-menu__trigger-icon">&#9662;</span>';
  867:             h += '</summary>';
  868:             h += '<div class="grid-header-menu__card">';
  869:             h += '<div class="grid-header-menu__section">';
  870:             h += '<input type="text" class="grid-header-menu__search" placeholder="Search ' + esc(def.label) + '" oninput="filterGridHeaderOptions(this)" onclick="event.stopPropagation()" onkeydown="event.stopPropagation()">';
  871:             h += '<button type="button" class="grid-header-menu__action' + (activeSort === 'ASC' ? ' is-active' : '') + '" data-sort="ASC" data-col="' + esc(def.columnKey) + '" onclick="setGridHeaderSort(this.dataset.col, this.dataset.sort); closeGridHeaderMenu(this)">' + sortAscLabel + '</button>';
  872:             h += '<button type="button" class="grid-header-menu__action' + (activeSort === 'DESC' ? ' is-active' : '') + '" data-sort="DESC" data-col="' + esc(def.columnKey) + '" onclick="setGridHeaderSort(this.dataset.col, this.dataset.sort); closeGridHeaderMenu(this)">' + sortDescLabel + '</button>';
  873:             h += '<button type="button" class="grid-header-menu__action' + ((!activeFilter && !activeSort) ? ' is-active' : '') + '" data-col="' + esc(def.columnKey) + '" onclick="resetGridHeaderMenu(this.dataset.col); closeGridHeaderMenu(this)">Clear</button>';
  874:             h += '</div>';
  875:             h += '<div class="grid-header-menu__section grid-header-menu__options">';
  876:             h += '<button type="button" class="grid-header-menu__option' + (!activeFilter ? ' is-active' : '') + '" data-option-label="all" data-filter="" data-col="' + esc(def.columnKey) + '" onclick="setGridHeaderFilter(this.dataset.col, this.dataset.filter); closeGridHeaderMenu(this)">All ' + esc(def.label) + '</button>';
  877:             options.forEach((opt) => {
  878:                 const encodedValue = encodeURIComponent(opt.value);
  879:                 h += '<button type="button" class="grid-header-menu__option' + (activeFilter === opt.value ? ' is-active' : '') + '" data-option-label="' + esc(opt.label) + '" data-filter="' + encodedValue + '" data-col="' + esc(def.columnKey) + '" onclick="setGridHeaderFilter(this.dataset.col, decodeURIComponent(this.dataset.filter)); closeGridHeaderMenu(this)">' + esc(opt.label) + '</button>';
  880:             });
  881:             h += '</div>';
  882:             h += '</div>';
  883:             h += '</details>';
  884:             h += '</div>';
  885:             h += '</th>';
  886:             return h;
  887:         }
  888: 
  889:         function resetGridHeaderMenu(columnKey) {
  890:             const def = getGridHeaderDefinition(columnKey);
  891:             if (def && def.stateKey) _s[def.stateKey] = '';
  892:             if (String(_s.gridSortKey || '') === String(columnKey || '')) {
  893:                 _s.gridSortKey = '';
  894:                 _s.gridSortDir = '';
  895:             }
  896:             refreshGridView();
  897:         }
  898: 
  899:         function resetGridParticularHeaderMenu() {
  900:             resetGridHeaderMenu('product');
  901:         }
  902: 
  903:         function renderGrid(data) {
  904:         function renderGrid(data) {
  905: 
  906:             updateMobileUiFlag();
  907:             if (_s.isMobile) {
  908:                 renderGridMobile(data);
  909:                 return;
  910:             }
  911: 
  912:             $('sheetWrap').classList.remove('mobile-cards');
  913:             const dim = data.daysInMonth;
  914:             const today = new Date().getDate();
  915:             const curMonth = new Date().getFullYear() + '-' + String(new Date().getMonth() + 1).padStart(2, '0');
  916:             const isCurrentMonth = data.month === curMonth;
  917: 
  918:             let h = '<table class="sheet monitor-grid"><thead><tr>';
  919:             const rows = Array.isArray(data && data.customers) ? data.customers : [];
  920:             const visibleRows = getGridVisibleRows(rows);
  921:             h += '<th>#</th>' + renderGridHeaderMenu('name', rows) + renderGridHeaderMenu('mobile', rows) + renderGridHeaderMenu('area', rows) + renderGridHeaderMenu('product', rows) + renderGridHeaderMenu('qty', rows);
  922:             for (let d = 1; d <= dim; d++) {
  923:                 const dt = new Date(data.month + '-' + String(d).padStart(2, '0'));
  924:                 const isSun = dt.getDay() === 0;
  925:                 const isToday = isCurrentMonth && d === today;
  926:                 h += '<th class="day-hdr day-col' + (isToday ? ' today' : '') + (isSun ? ' sun' : '') + '">' + d + '</th>';
  927:             }
  928:             h += '<th>Total</th><th>Tentative</th><th>Billed</th><th>Unbilled</th><th>Prev</th><th>Paid</th><th>Pending</th></tr></thead><tbody>';
  929: 
  930:             if (!Array.isArray(data.customers)) {
  931:                 h += '<tr><td colspan="' + (dim + 13) + '" style="text-align:center;padding:20px;color:var(--muted)">No customers found for this selection.</td></tr>';
  932:                 h += '</tbody></table>';
  933:                 $('sheetWrap').innerHTML = h;
  934:                 applyDayColumnVisibility();
  935:                 return;
  936:             }
  937: 
  938:             if (!visibleRows.length) {
  939:                 h += '<tr><td colspan="' + (dim + 13) + '" style="text-align:center;padding:20px;color:var(--muted)">No customers match the current grid filters.</td></tr>';
  940:                 h += '</tbody></table>';
  941:                 $('sheetWrap').innerHTML = h;
  942:                 applyDayColumnVisibility();
  943:                 if ($('rowCounter')) $('rowCounter').textContent = '0 Records';
  944:                 return;
  945:             }
  946: 
  947:             const dayTotals = Array.from({ length: dim }, () => 0);
  948:             let sumTotalQty = 0;
  949:             const customerBillingTotals = computeGridBillingTotals(visibleRows);
  950: 
  951:             visibleRows.forEach((c, idx) => {
  952:                 const rowNum = idx + 1;
  953:                 const stCls = c.status === 'ACTIVE' ? 'st-a' : c.status === 'PAUSED' ? 'st-p' : 'st-s';
  954:                 const trustScore = (c.trustScore === null || c.trustScore === undefined || c.trustScore === '')
  955:                     ? null
  956:                     : Number(c.trustScore);
  957:                 const trustBucket = String(c.trustBucket || '');
  958:                 const trustCls = trustBucket === 'LOW_RISK'
  959:                     ? 'trust-low'
  960:                     : trustBucket === 'MEDIUM_RISK'
  961:                         ? 'trust-medium'
  962:                         : trustBucket === 'HIGH_RISK'
  963:                             ? 'trust-high'
  964:                             : trustBucket === 'CRITICAL'
  965:                                 ? 'trust-critical'
  966:                                 : '';
  967:                 const trustBadge = trustScore === null
  968:                     ? ''
  969:                     : (' <span class="trust-badge ' + trustCls + '" title="Trust Score ' + trustScore + '">' + trustScore + '</span>');
  970:                 h += '<tr>';
  971:                 h += '<td style="font-size:10px;color:var(--muted)">' + rowNum + '</td>';
  972:                 // Name click is the single entry point to Customer Detail (all actions live there).
  973:                 h += '<td class="name" style="cursor:pointer" onclick="openDetail(\'' + String(c.customerId || '').replace(/'/g, "\\'") + '\')">' +
  974:                     esc(c.name) + ' <span class="st ' + stCls + '">' + (c.status || '')[0] + '</span>' + trustBadge + '</td>';
  975:                 h += '<td>' + esc(c.mobile) + '</td>';
  976:                 h += '<td style="font-size:10px">' + esc(c.areaId) + '</td>';
  977:                 h += '<td style="font-size:10px">' + esc(c.productName) + '</td>';
  978:                 h += '<td class="num">' + (c.defaultQty || (c.subscription ? c.subscription.default_qty : 0)) + '</td>';
  979: 
  980:                 for (let d = 1; d <= dim; d++) {
  981:                     const day = c.days[d - 1] || {};
  982:                     const q = day.qty || 0;
  983:                     dayTotals[d - 1] += Number(q || 0);
  984:                     let cls = 'dc';
  985:                     if (q === 0) cls += ' z';
  986:                     else cls += ' v';
  987:                     if (day.ov) cls += ' ov';
  988:                     if (day.status === 'EXPECTED' || day.status === 'AUTO') cls += ' fu';
  989:                     const meta = [];
  990:                     if (day.status) meta.push('Status: ' + day.status);
  991:                     if (day.expectedQty !== undefined) meta.push('Expected: ' + day.expectedQty);
  992:                     if (day.ov) {
  993:                         meta.push('Override: ' + (day.action || 'YES'));
  994:                         if (day.reason) meta.push('Reason: ' + day.reason);
  995:                     }
  996:                     const titleAttr = meta.length ? ' title="' + esc(meta.join(' | ')) + '"' : '';
  997:                     const ovMarker = day.ov ? '<span class="ov-dot">&#x2022;</span>' : '';
  998: 
  999:                     // Add click handler for editing
 1000:                     h += '<td class="day-col ' + cls + ' editable"' + titleAttr + ' onclick="editCell(this, \'' + c.customerId + '\', \'' + (c.productId || '').replace(/'/g, "\\'") + '\', \'' + String(c.subscriptionId || c.subscriptionPk || '').replace(/'/g, "\\'") + '\', ' + d + ')">' + (q || '') + ovMarker + '</td>';
 1001:                 }
 1002: 
 1003:                 const customerBilling = getGridRowCustomerBilling(c);
 1004:                 const balCls = customerBilling.pending > 0 ? 'bal-pos' : 'bal-zero';
 1005:                 sumTotalQty += Number(c.totalQty || 0);
 1006:                 h += '<td class="num" style="font-weight:700">' + c.totalQty + '</td>';
 1007:                 h += '<td class="num bill-col">Rs ' + fmt(customerBilling.tentative) + '</td>';
 1008:                 h += '<td class="num">Rs ' + fmt(customerBilling.billed) + '</td>';
 1009:                 h += '<td class="num">Rs ' + fmt(customerBilling.unbilled) + '</td>';
 1010:                 h += '<td class="num">' + fmt(customerBilling.prev) + '</td>';
 1011:                 h += '<td class="num" style="color:var(--ok)">' + fmt(customerBilling.paid) + '</td>';
 1012:                 h += '<td class="num ' + balCls + '">' + fmt(customerBilling.pending) + '</td>';
 1013:                 h += '</tr>';
 1014:             });
 1015: 
 1016:             h += '<tr class="grid-summary-row">';
 1017:             h += '<td colspan="6"><b>Filtered Totals</b> (' + visibleRows.length + ' rows)</td>';
 1018:             for (let d = 1; d <= dim; d++) {
 1019:                 h += '<td class="num day-col">' + fmt(dayTotals[d - 1]) + '</td>';
 1020:             }
 1021:             h += '<td class="num"><b>' + fmt(sumTotalQty) + '</b></td>';
 1022:             h += '<td class="num bill-col"><b>Rs ' + fmt(customerBillingTotals.tentativeAmount) + '</b></td>';
 1023:             h += '<td class="num"><b>Rs ' + fmt(customerBillingTotals.billedAmount) + '</b></td>';
 1024:             h += '<td class="num"><b>Rs ' + fmt(customerBillingTotals.unbilledAmount) + '</b></td>';
 1025:             h += '<td class="num"><b>' + fmt(customerBillingTotals.prevBalance) + '</b></td>';
 1026:             h += '<td class="num" style="color:var(--ok)"><b>' + fmt(customerBillingTotals.monthPaid) + '</b></td>';
 1027:             h += '<td class="num ' + (customerBillingTotals.pendingAmount > 0 ? 'bal-pos' : 'bal-zero') + '"><b>' + fmt(customerBillingTotals.pendingAmount) + '</b></td>';
 1028:             h += '</tr>';
 1029: 
 1030:             h += '</tbody></table>';
 1031:             $('sheetWrap').innerHTML = h;
 1032:             applyDayColumnVisibility();
 1033:             if ($('rowCounter')) $('rowCounter').textContent = visibleRows.length + ' Records';
 1034:         }
 1035: 
 1036:         function renderGridMobile(data) {
 1037:             const wrap = $('sheetWrap');
 1038:             if (!wrap) return;
 1039:             wrap.classList.add('mobile-cards');
 1040: 
 1041:             const dim = Number(data?.daysInMonth || 31);
 1042:             const rows = Array.isArray(data?.customers) ? data.customers : [];
 1043:             if (!rows.length) {
 1044:                 wrap.innerHTML = '<div class="grid-mobile-empty">No customers found for this selection.</div>';
 1045:                 if ($('rowCounter')) $('rowCounter').textContent = '0 Records';
 1046:                 updateDayColumnToggleBtn();
 1047:                 return;
 1048:             }
 1049: 
 1050:             const selectedDate = resolveMobileGridDate(data.month, dim);
 1051:             const selectedDay = Math.max(1, Math.min(dim, Number(String(selectedDate || '').slice(8, 10)) || 1));
 1052:             const selectedIdx = selectedDay - 1;
 1053:             const mode = normalizeMobileGridMode(_s.mobileGridMode);
 1054:             const visibleRows = getGridVisibleRows(rows).filter((c) => {
 1055:                 const dayRows = Array.isArray(c.days) ? c.days : [];
 1056:                 const day = dayRows[selectedIdx] || {};
 1057:                 const dayQty = Number(day.qty || 0);
 1058:                 if (mode === 'QTY_POS') return dayQty > 0;
 1059:                 if (mode === 'BAL_POS') return Number(getGridRowCustomerBilling(c).balance || 0) > 0;
 1060:                 if (mode === 'OVERRIDE') return !!day.ov;
 1061:                 return true;
 1062:             });
 1063: 
 1064:             let sumTotalQty = 0;
 1065:             const customerBillingTotals = computeGridBillingTotals(visibleRows);
 1066: 
 1067:             let h = '<div class="grid-mobile-list">';
 1068:             h += '<article class="grid-mobile-filter-card">';
 1069:             h += '<div class="grid-mobile-filter-title">Mobile Grid Controls</div>';
 1070:             h += '<div class="grid-mobile-filter-row">';
 1071:             h += '<div class="grid-mobile-filter-cell">';
 1072:             h += '<label>Date</label>';
 1073:             h += '<input type="date" class="mobile-grid-date-input" value="' + esc(selectedDate) + '" onchange="setMobileGridDate(this.value)">';
 1074:             h += '</div>';
 1075:             h += '<div class="grid-mobile-filter-cell">';
 1076:             h += '<label>Visibility</label>';
 1077:             h += '<select class="mobile-grid-mode-select" onchange="setMobileGridVisibility(this.value)">';
 1078:             h += '<option value="ALL"' + (mode === 'ALL' ? ' selected' : '') + '>All Filtered Rows</option>';
 1079:             h += '<option value="QTY_POS"' + (mode === 'QTY_POS' ? ' selected' : '') + '>Qty > 0 On Date</option>';
 1080:             h += '<option value="BAL_POS"' + (mode === 'BAL_POS' ? ' selected' : '') + '>Balance Due Only</option>';
 1081:             h += '<option value="OVERRIDE"' + (mode === 'OVERRIDE' ? ' selected' : '') + '>Overrides On Date</option>';
 1082:             h += '</select>';
 1083:             h += '</div>';
 1084:             h += '</div>';
 1085:             h += buildGridViewControls(rows, visibleRows.length, true);
 1086:             h += '<div class="grid-mobile-filter-hint">Editing date qty is enabled directly on each card for ' + esc(selectedDate) + '.</div>';
 1087:             h += '</article>';
 1088: 
 1089:             if (!visibleRows.length) {
 1090:                 h += '<article class="grid-mobile-empty">No rows match the current mobile filters.</article>';
 1091:             }
 1092: 
 1093:             visibleRows.forEach((c) => {
 1094:                 const customerId = String(c.customerId || '');
 1095:                 const safeCid = customerId.replace(/'/g, "\\'");
 1096:                 const safePid = String(c.productId || '').replace(/'/g, "\\'");
 1097:                 const safeSubId = String(c.subscriptionId || c.subscriptionPk || '').replace(/'/g, "\\'");
 1098:                 const trustScore = (c.trustScore === null || c.trustScore === undefined || c.trustScore === '')
 1099:                     ? null
 1100:                     : Number(c.trustScore);
 1101:                 const trustBucket = String(c.trustBucket || '');
 1102:                 const trustCls = trustBucket === 'LOW_RISK'
 1103:                     ? 'trust-low'
 1104:                     : trustBucket === 'MEDIUM_RISK'
 1105:                         ? 'trust-medium'
 1106:                         : trustBucket === 'HIGH_RISK'
 1107:                             ? 'trust-high'
 1108:                             : trustBucket === 'CRITICAL'
 1109:                                 ? 'trust-critical'
 1110:                                 : '';
 1111:                 const statusRaw = String(c.status || '').toUpperCase();
 1112:                 const statusChip = statusRaw === 'ACTIVE' ? 'st-a' : statusRaw === 'PAUSED' ? 'st-p' : 'st-s';
 1113:                 const dayRows = Array.isArray(c.days) ? c.days : [];
 1114:                 const deliveredDays = dayRows.filter((d) => Number(d?.qty || 0) > 0).length;
 1115:                 const overriddenDays = dayRows.filter((d) => !!d?.ov).length;
 1116:                 const dayPoint = dayRows[selectedIdx] || {};
 1117:                 const selectedDayQty = Number(dayPoint.qty || 0);
 1118:                 const selectedDayStatus = String(dayPoint.status || '');
 1119:                 const totalQty = Number(c.totalQty || 0);
 1120:                 const customerBilling = getGridRowCustomerBilling(c);
 1121:                 const tentativeAmount = Number(customerBilling.tentative || 0);
 1122:                 const billedAmount = Number(customerBilling.billed || 0);
 1123:                 const unbilledAmount = Number(customerBilling.unbilled || 0);
 1124:                 const prevBalance = Number(customerBilling.prev || 0);
 1125:                 const monthPaid = Number(customerBilling.paid || 0);
 1126:                 const pendingAmount = Number(customerBilling.pending || 0);
 1127:                 const balCls = pendingAmount > 0 ? 'bal-pos' : 'bal-zero';
 1128: 
 1129:                 sumTotalQty += totalQty;
 1130: 
 1131:                 h += '<article class="grid-mobile-card">';
 1132:                 h += '<div class="grid-mobile-head">';
 1133:                 h += '<button class="grid-mobile-name" onclick="openDetail(\'' + safeCid + '\')">' + esc(c.name || customerId || '-') + '</button>';
 1134:                 h += '<span class="st ' + statusChip + '">' + esc(statusRaw || '-') + '</span>';
 1135:                 h += '</div>';
 1136:                 h += '<div class="grid-mobile-meta">' + esc(c.mobile || '-') + ' | ' + esc(c.areaId || '-') + ' | ' + esc(c.productName || '-') + '</div>';
 1137:                 if (trustScore !== null) {
 1138:                     h += '<div class="grid-mobile-trust"><span class="trust-badge ' + trustCls + '">Trust ' + trustScore + '</span></div>';
 1139:                 }
 1140:                 h += '<div class="grid-mobile-kpis">';
 1141:                 h += '<div class="grid-mobile-kpi"><span>Qty</span><b>' + fmt(totalQty) + '</b></div>';
 1142:                 h += '<div class="grid-mobile-kpi"><span>Tentative</span><b>Rs ' + fmt(tentativeAmount) + '</b></div>';
 1143:                 h += '<div class="grid-mobile-kpi"><span>Billed</span><b>Rs ' + fmt(billedAmount) + '</b></div>';
 1144:                 h += '<div class="grid-mobile-kpi"><span>Unbilled</span><b>Rs ' + fmt(unbilledAmount) + '</b></div>';
 1145:                 h += '<div class="grid-mobile-kpi"><span>Paid</span><b>Rs ' + fmt(monthPaid) + '</b></div>';
 1146:                 h += '<div class="grid-mobile-kpi"><span>Pending</span><b class="' + balCls + '">Rs ' + fmt(pendingAmount) + '</b></div>';
 1147:                 h += '</div>';
 1148:                 h += '<div class="grid-mobile-days">Days delivered ' + fmt(deliveredDays) + '/' + fmt(dim);
 1149:                 if (overriddenDays > 0) h += ' | Overrides ' + fmt(overriddenDays);
 1150:                 h += '</div>';
 1151:                 h += '<div class="grid-mobile-day-edit">';
 1152:                 h += '<div class="grid-mobile-day-label">Qty for ' + esc(selectedDate);
 1153:                 if (selectedDayStatus) h += ' (' + esc(selectedDayStatus) + ')';
 1154:                 if (dayPoint.ov) h += ' | Override';
 1155:                 h += '</div>';
 1156:                 h += '<div class="grid-mobile-day-row">';
 1157:                 h += '<input class="mobile-day-qty-input" type="number" step="0.5" min="0" value="' + (selectedDayQty > 0 ? esc(String(selectedDayQty)) : '') + '" placeholder="0">';
 1158:                 h += '<button class="tb-btn" onclick="saveMobileDayQty(this,\'' + safeCid + '\',\'' + safePid + '\',\'' + safeSubId + '\')">Save Qty</button>';
 1159:                 h += '</div>';
 1160:                 h += '</div>';
 1161:                 h += '</article>';
 1162:             });
 1163: 
 1164:             h += '<article class="grid-mobile-summary">';
 1165:             h += '<h3>Filtered Totals</h3>';
 1166:             h += '<div class="grid-mobile-kpis">';
 1167:             h += '<div class="grid-mobile-kpi"><span>Qty</span><b>' + fmt(sumTotalQty) + '</b></div>';
 1168:             h += '<div class="grid-mobile-kpi"><span>Tentative</span><b>Rs ' + fmt(customerBillingTotals.tentativeAmount) + '</b></div>';
 1169:             h += '<div class="grid-mobile-kpi"><span>Billed</span><b>Rs ' + fmt(customerBillingTotals.billedAmount) + '</b></div>';
 1170:             h += '<div class="grid-mobile-kpi"><span>Unbilled</span><b>Rs ' + fmt(customerBillingTotals.unbilledAmount) + '</b></div>';
 1171:             h += '<div class="grid-mobile-kpi"><span>Prev</span><b>Rs ' + fmt(customerBillingTotals.prevBalance) + '</b></div>';
 1172:             h += '<div class="grid-mobile-kpi"><span>Paid</span><b>Rs ' + fmt(customerBillingTotals.monthPaid) + '</b></div>';
 1173:             h += '<div class="grid-mobile-kpi"><span>Pending</span><b class="' + (customerBillingTotals.pendingAmount > 0 ? 'bal-pos' : 'bal-zero') + '">Rs ' + fmt(customerBillingTotals.pendingAmount) + '</b></div>';
 1174:             h += '</div>';
 1175:             h += '</article>';
 1176:             h += '</div>';
 1177: 
 1178:             wrap.innerHTML = h;
 1179:             if ($('rowCounter')) $('rowCounter').textContent = visibleRows.length + ' Records';
 1180:             updateDayColumnToggleBtn();
 1181:         }
 1182: 
 1183:         function normalizeMobileGridMode(mode) {
 1184:             const m = String(mode || 'ALL').toUpperCase();
 1185:             if (m === 'QTY_POS' || m === 'BAL_POS' || m === 'OVERRIDE') return m;
 1186:             return 'ALL';
 1187:         }
 1188: 
 1189:         function resolveMobileGridDate(month, dim) {
 1190:             const safeMonth = String(month || '');
 1191:             const safeDim = Math.max(1, Number(dim || 31));
 1192:             const today = new Date().toISOString().slice(0, 10);
 1193:             let out = String(_s.mobileDayDate || '');
 1194: 
 1195:             if (!out || out.slice(0, 7) !== safeMonth) {
 1196:                 out = today.slice(0, 7) === safeMonth ? today : (safeMonth + '-01');
 1197:             }
 1198: 
 1199:             const day = Number(out.slice(8, 10));
 1200:             if (!Number.isFinite(day) || day < 1 || day > safeDim) {
 1201:                 out = safeMonth + '-' + String(Math.min(Math.max(day || 1, 1), safeDim)).padStart(2, '0');
 1202:             }
 1203:             _s.mobileDayDate = out;
 1204:             return out;
 1205:         }
 1206: 
 1207:         function setMobileGridDate(value) {
 1208:             const month = $('monthSel') ? String($('monthSel').value || '') : '';
 1209:             const date = String(value || '');
 1210:             if (!date || !month) return;
 1211:             if (date.slice(0, 7) !== month) {
 1212:                 toast('Choose a date inside selected month ' + month, 'wa');
 1213:                 return;
 1214:             }
 1215:             _s.mobileDayDate = date;
 1216:             loadGrid({ showLoading: false, refreshKPIs: false });
 1217:         }
 1218: 
 1219:         function setMobileGridVisibility(mode) {
 1220:             _s.mobileGridMode = normalizeMobileGridMode(mode);
 1221:             loadGrid({ showLoading: false, refreshKPIs: false });
 1222:         }
 1223: 
 1224:         async function saveMobileDayQty(btn, cid, productId, subscriptionId) {
 1225:             const customerId = String(cid || '').trim();
 1226:             if (!customerId) { toast('Customer not found', 'er'); return; }
 1227: 
 1228:             const month = $('monthSel') ? String($('monthSel').value || '') : '';
 1229:             const date = String(_s.mobileDayDate || '');
 1230:             if (!month || !date || date.slice(0, 7) !== month) {
 1231:                 toast('Select a valid date in current month first', 'wa');
 1232:                 return;
 1233:             }
 1234: 
 1235:             const row = btn && btn.closest ? btn.closest('.grid-mobile-day-row') : null;
 1236:             const inp = row ? row.querySelector('.mobile-day-qty-input') : null;
 1237:             if (!inp) { toast('Qty input not found', 'er'); return; }
 1238: 
 1239:             const raw = String(inp.value || '').trim();
 1240:             const qty = raw === '' ? 0 : Number(raw);
 1241:             if (!Number.isFinite(qty) || qty < 0) {
 1242:                 toast('Enter valid qty (0 or more)', 'er');
 1243:                 inp.focus();
 1244:                 return;
 1245:             }
 1246: 
 1247:             if (btn) btn.disabled = true;
 1248:             try {
 1249:                 await API.updateCell(customerId, date, qty, String(productId || ''), String(subscriptionId || ''));
 1250:                 toast('Qty saved for ' + date, 'ok');
 1251:                 await Promise.all([
 1252:                     loadGrid({ showLoading: false, refreshKPIs: false, noCache: true }),
 1253:                     loadKPIs({ noCache: true })
 1254:                 ]);
 1255:             } catch (e) {
 1256:                 toast(e.message || 'Unable to save qty', 'er');
 1257:             } finally {
 1258:                 if (btn) btn.disabled = false;
 1259:             }
 1260:         }
 1261: 
 1262:         function updateDayColumnToggleBtn() {
 1263:             const btn = $('toggleDayColsBtn');
 1264:             if (!btn) return;
 1265:             if (_s.isMobile) {
 1266:                 btn.textContent = 'Dates: Mobile';
 1267:                 btn.title = 'Use Mobile Grid Controls card for date-based qty editing and visibility filters';
 1268:                 btn.disabled = true;
 1269:                 return;
 1270:             }
 1271:             btn.disabled = false;
 1272:             btn.textContent = _s.hideDayColumns ? 'Show Dates' : 'Hide Dates';
 1273:             btn.title = _s.hideDayColumns
 1274:                 ? 'Show all date columns 1-31'
 1275:                 : 'Hide date columns 1-31';
 1276:         }
 1277: 
 1278:         function applyDayColumnVisibility() {
 1279:             const wrap = $('sheetWrap');
 1280:             if (!wrap) return;
 1281:             wrap.classList.toggle('hide-day-cols', !!_s.hideDayColumns);
 1282:             updateDayColumnToggleBtn();
 1283:         }
 1284: 
 1285:         function toggleDayColumns() {
 1286:             if (_s.isMobile) {
 1287:                 toast('Date columns are available in desktop grid mode', 'in');
 1288:                 return;
 1289:             }
 1290:             _s.hideDayColumns = !_s.hideDayColumns;
 1291:             localStorage.setItem('EB_HIDE_DAY_COLS', _s.hideDayColumns ? '1' : '0');
 1292:             applyDayColumnVisibility();
 1293:         }
 1294: 
 1295:         async function openPayModal(cid, bal) {
 1296:             $('payModal').classList.add('open');
 1297:             $('payCid').value = cid;
 1298:             $('payAmt').value = bal > 0 ? Math.ceil(bal) : '';
 1299:             if ($('payNotes')) $('payNotes').value = '';
 1300:             if ($('payMethod')) $('payMethod').selectedIndex = 0;
 1301:             $('payAmt').focus();
 1302:         }
 1303: 
 1304:         function closePayModal() {
 1305:             const pm = $('payModal');
 1306:             if (pm) pm.classList.remove('open');
 1307:         }
 1308: 
 1309:         async function savePayment() {
 1310:             const cid = $('payCid').value;
 1311:             const amt = Number($('payAmt').value);
 1312:             const method = $('payMethod').value;
 1313:             const notes = $('payNotes').value;
 1314: 
 1315:             if (!cid) { toast('No customer selected', 'er'); return; }
 1316:             if (!amt || amt <= 0) { toast('Valid amount required', 'er'); return; }
 1317: 
 1318:             const btn = $('paySubmitBtn');
 1319:             if (btn) { btn.disabled = true; btn.textContent = 'SavingÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦'; }
 1320: 
 1321:             try {
 1322:                 const result = await API.recordPayment({ customerId: cid, amount: amt, method: method, notes: notes });
 1323:                 toast('Payment recorded! #' + (result && result.paymentId ? result.paymentId : 'ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã¢â‚¬Å“ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦ÃƒÂ¢Ã¢â€šÂ¬Ã…â€œ'), 'ok');
 1324:                 closePayModal();
 1325:                 // Refresh customer detail if it's still open (keep modal open, just reload data)
 1326:                 if (_s.openDetailCid && $('custDetailModal') && $('custDetailModal').classList.contains('open')) {
 1327:                     _s.detailBillingCtx = null; // bust billing cache so balance reloads
 1328:                     _s.detailViewModel = null;  // force full re-render
 1329:                     openDetail(cid);            // reload using the paid cid
 1330:                 }
 1331:                 // Refresh grid KPIs in background
 1332:                 Promise.all([
 1333:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 1334:                     loadKPIs()
 1335:                 ]).catch(() => { });
 1336:             } catch (e) {
 1337:                 toast(e.message || 'Payment failed', 'er');
 1338:             } finally {
 1339:                 if (btn) { btn.disabled = false; btn.textContent = 'Record Payment'; }
 1340:             }
 1341:         }
 1342: 
 1343:         async function togglePause(cid) {
 1344:             try {
 1345:                 const c = await API.getCustomerDetail(cid);
 1346:                 const sub = (c.subscriptions && c.subscriptions.length) ? c.subscriptions[0] : null;
 1347:                 if (!sub) { toast('No subscription found', 'wa'); return; }
 1348: 
 1349:                 const newStatus = sub.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
 1350:                 await API.changeSubscriptionStatus(sub.subId || sub.id, newStatus, 'Grid quick toggle');
 1351:                 toast('Customer ' + newStatus.toLowerCase(), 'ok');
 1352:                 await Promise.all([
 1353:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 1354:                     loadKPIs()
 1355:                 ]);
 1356:             } catch (e) {
 1357:                 toast(e.message, 'er');
 1358:             }
 1359:         }
 1360: 
 1361:         /* --- INLINE EDITING --- */
 1362:         let _editing = null;
 1363: 
 1364:         function editCell(td, cid, productId, subscriptionId, day) {
 1365:             if (_editing === td) return;
 1366:             if (_editing) saveCell(_editing); // Save previous
 1367: 
 1368:             _editing = td;
 1369:             td.classList.add('editing');
 1370:             const rawText = td.textContent.trim();
 1371:             // Extract the leading numeric part only ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â override cells render as "1ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢" (qty + bullet dot)
 1372:             // and setting "1ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢" or "ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢" as a type="number" value causes a browser "cannot be parsed" warning.
 1373:             const numMatch = /^[\d.]+/.exec(rawText);
 1374:             const inputVal = numMatch ? numMatch[0] : '';
 1375:             td.innerHTML = '<input id="cellInput" type="number" step="0.5" value="' + inputVal + '" onblur="saveCell(this.parentNode)" onkeydown="if(event.key===\'Enter\') saveCell(this.parentNode)">';
 1376:             const inp = $('cellInput');
 1377:             inp.focus();
 1378:             inp.select();
 1379: 
 1380:             // Store metadata on the cell for saving
 1381:             td.dataset.cid = cid;
 1382:             td.dataset.productId = productId || '';
 1383:             td.dataset.subscriptionId = subscriptionId || '';
 1384:             td.dataset.day = day;
 1385:             // Use the numeric part only ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â rawText may include "ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢" (override dot) which would
 1386:             // cause the "normalizedVal === oldVal" no-change check in saveCell to always fail.
 1387:             td.dataset.oldVal = inputVal || '0';
 1388:         }
 1389: 
 1390:         async function saveCell(td) {
 1391:             if (!td || !td.classList.contains('editing')) return;
 1392: 
 1393:             // Remove 'editing' class immediately ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â BEFORE any innerHTML change ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â so that
 1394:             // the blur event fired by innerHTML mutation cannot re-enter saveCell via the guard.
 1395:             td.classList.remove('editing');
 1396: 
 1397:             const inp = td.querySelector('input');
 1398:             if (!inp) return; // Already removed (re-entry guard: should not reach here now)
 1399:             const rawVal = inp.value.trim();
 1400:             const normalizedVal = rawVal === '' ? '0' : rawVal;
 1401:             const parsedVal = Number(normalizedVal);
 1402:             const cid = td.dataset.cid;
 1403:             const productId = td.dataset.productId || '';
 1404:             const subscriptionId = td.dataset.subscriptionId || '';
 1405:             const day = td.dataset.day;
 1406:             const oldVal = td.dataset.oldVal;
 1407: 
 1408:             if (normalizedVal === oldVal) {
 1409:                 td.innerHTML = oldVal || ''; // Revert if no change
 1410:                 _editing = null;
 1411:                 return;
 1412:             }
 1413: 
 1414:             if (!Number.isFinite(parsedVal) || parsedVal < 0) {
 1415:                 td.innerHTML = oldVal || '';
 1416:                 _editing = null;
 1417:                 toast('Enter valid qty (0 or more)', 'er');
 1418:                 return;
 1419:             }
 1420: 
 1421:             // Optimistic update ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â keep _editing set during the API call so live sync
 1422:             // does not reload the grid and overwrite the optimistic value before save completes.
 1423:             td.innerHTML = normalizedVal || '';
 1424:             if (normalizedVal !== '0') td.classList.remove('z');
 1425: 
 1426:             // Update row total locally ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â no server round-trip needed for visual feedback.
 1427:             _updateRowTotalLocal(td);
 1428: 
 1429:             try {
 1430:                 const month = $('monthSel').value;
 1431:                 const fullDate = month + '-' + String(day).padStart(2, '0');
 1432: 
 1433:                 await API.updateCell(cid, fullDate, parsedVal, productId, subscriptionId);
 1434: 
 1435:                 // Clear editing flag AFTER save so live sync was blocked during the call.
 1436:                 _editing = null;
 1437: 
 1438:                 // Schedule a debounced background sync so KPIs and full state stay fresh
 1439:                 // without reloading the entire grid on every single keystroke.
 1440:                 _scheduleCellSaveSync();
 1441:                 toast('Saved', 'ok');
 1442:             } catch (e) {
 1443:                 td.innerHTML = oldVal; // Revert
 1444:                 td.classList.remove('editing');
 1445:                 _editing = null;
 1446:                 toast(e.message, 'er');
 1447:             }
 1448:         }
 1449: 
 1450:         // Debounce timer ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â resets on each successful cell save.
 1451:         let _cellSaveSyncTimer = null;
 1452:         function _scheduleCellSaveSync() {
 1453:             if (_cellSaveSyncTimer) clearTimeout(_cellSaveSyncTimer);
 1454:             _cellSaveSyncTimer = setTimeout(() => {
 1455:                 _cellSaveSyncTimer = null;
 1456:                 // Only reload if the user is not actively editing another cell.
 1457:                 if (!_editing) {
 1458:                     void Promise.all([
 1459:                         loadGrid({ showLoading: false, refreshKPIs: false, noCache: true }),
 1460:                         loadKPIs({ noCache: true })
 1461:                     ]);
 1462:                 }
 1463:             }, 4000);
 1464:         }
 1465: 
 1466:         // Update the row total qty cell immediately after an optimistic cell edit.
 1467:         function _updateRowTotalLocal(td) {
 1468:             const tr = td.parentNode;
 1469:             if (!tr) return;
 1470:             const dayCells = tr.querySelectorAll('td.day-col');
 1471:             let total = 0;
 1472:             dayCells.forEach(function (cell) {
 1473:                 const numMatch = /^[\d.]+/.exec(cell.textContent.trim());
 1474:                 if (numMatch) total += Number(numMatch[0]) || 0;
 1475:             });
 1476:             // Row total is the first bold numeric td after the day columns.
 1477:             const totalTd = tr.querySelector('td.num[style*="font-weight:700"]');
 1478:             if (totalTd) totalTd.textContent = total > 0 ? String(total) : '';
 1479:         }
 1480: 
 1481:         let _searchDebounce = null;
 1482:         function onMainFilterChanged() {
 1483:             _s.page = 1;
 1484:             loadGrid({ showLoading: false });
 1485:         }
 1486: 
 1487:         function filterGrid() {
 1488:             if (_searchDebounce) clearTimeout(_searchDebounce);
 1489:             _searchDebounce = setTimeout(() => {
 1490:                 _s.page = 1;
 1491:                 loadGrid({ showLoading: false });
 1492:             }, 300);
 1493:         }
 1494: 
 1495:         /* --- CUSTOMER DETAIL --- */
 1496:         function formatMonthLabel(monthValue) {
 1497:             const monthStr = String(monthValue || '').trim();
 1498:             if (!/^\d{4}-\d{2}$/.test(monthStr)) return monthStr || '-';
 1499:             const [year, month] = monthStr.split('-').map(Number);
 1500:             return new Date(year, month - 1, 1).toLocaleDateString('en-US', {
 1501:                 month: 'long',
 1502:                 year: 'numeric'
 1503:             });
 1504:         }
 1505: 
 1506:         function getSubStatusClass(statusValue) {
 1507:             const status = String(statusValue || '').toUpperCase();
 1508:             if (status === 'ACTIVE') return 'st-a';
 1509:             if (status === 'PAUSED') return 'st-p';
 1510:             return 'st-s';
 1511:         }
 1512: 
 1513:         function buildRoleSelectOptions(roles, selectedValue, placeholder) {
 1514:             const roleList = Array.isArray(roles) ? roles : [roles];
 1515:             const selected = String(selectedValue || '').trim().toLowerCase();
 1516:             const users = (Array.isArray(_s.users) ? _s.users : [])
 1517:                 .filter((u) => roleList.includes(String(u.role || '').toUpperCase()));
 1518: 
 1519:             const seen = new Set();
 1520:             let hasSelected = false;
 1521:             let out = '<option value="">' + esc(placeholder || '-- Unassigned --') + '</option>';
 1522:             users.forEach((u) => {
 1523:                 const email = String(u.email || '').trim();
 1524:                 if (!email) return;
 1525:                 const key = email.toLowerCase();
 1526:                 if (seen.has(key)) return;
 1527:                 seen.add(key);
 1528:                 const isSel = key === selected;
 1529:                 if (isSel) hasSelected = true;
 1530:                 out += '<option value="' + esc(email) + '"' + (isSel ? ' selected' : '') + '>' + esc(u.name || email) + '</option>';
 1531:             });
 1532:             if (selected && !hasSelected) {
 1533:                 out += '<option value="' + esc(selectedValue) + '" selected>' + esc(selectedValue) + '</option>';
 1534:             }
 1535:             return out;
 1536:         }
 1537: 
 1538:         function setCustomerDetailEditMode(enable) {
 1539:             _s.detailEditMode = !!enable;
 1540:             renderCustomerDetailView();
 1541:         }
 1542: 
 1543:         function setCustomerDetailSubFilter(statusValue) {
 1544:             _s.detailSubFilter = String(statusValue || 'ALL').toUpperCase();
 1545:             renderCustomerDetailView();
 1546:         }
 1547: 
 1548:         function setCustomerDetailCalendarFilter(kind, value) {
 1549:             if (!_s.detailCalCtx) return;
 1550:             const nextValue = String(value || '').trim();
 1551:             if (kind === 'sub') _s.detailCalCtx.subFilter = nextValue;
 1552:             if (kind === 'product') _s.detailCalCtx.productFilter = nextValue;
 1553:             renderCustomerDetailCalendarGrid();
 1554:         }
 1555: 
 1556:         function openUniversalCustomerCalendar(cid) {
 1557:             const customerId = String(cid || '').trim();
 1558:             if (!customerId) return;
 1559:             openDetail(customerId, { focusCalendar: true });
 1560:         }
 1561: 
 1562:         async function changeCustomerDetailMonth(monthValue) {
 1563:             const customerId = String(_s.openDetailCid || '').trim();
 1564:             if (!customerId) return;
 1565:             const safeMonth = /^\d{4}-\d{2}$/.test(String(monthValue || '').trim())
 1566:                 ? String(monthValue).trim()
 1567:                 : new Date().toISOString().slice(0, 7);
 1568:             if (!$('cdCalendarGrid')) return;
 1569:             $('cdCalendarGrid').innerHTML = '<div class="ld"><div class="sp"></div> Loading calendar...</div>';
 1570:             try {
 1571:                 const [calendarOut, billsOut] = await Promise.all([
 1572:                     API.getCustomerCalendar(customerId, safeMonth).catch(() => null),
 1573:                     API.getBills(safeMonth, customerId).catch(() => [])
 1574:                 ]);
 1575:                 const current = _s.detailCalCtx || {};
 1576:                 _s.detailCalCtx = {
 1577:                     customerId,
 1578:                     customerName: current.customerName || customerId,
 1579:                     month: safeMonth,
 1580:                     calendar: calendarOut || { month: safeMonth, days: [], summary: {} },
 1581:                     subFilter: current.subFilter || '',
 1582:                     productFilter: current.productFilter || ''
 1583:                 };
 1584:                 _s.detailBillingCtx = {
 1585:                     customerId,
 1586:                     month: safeMonth,
 1587:                     rows: Array.isArray(billsOut) ? billsOut : []
 1588:                 };
 1589:                 if (_s.detailViewModel) _s.detailViewModel.month = safeMonth;
 1590:                 _s.subCalCtx = {
 1591:                     customerId,
 1592:                     customerName: _s.detailCalCtx.customerName || customerId,
 1593:                     month: safeMonth,
 1594:                     view: 'GRID',
 1595:                     productFilter: '',
 1596:                     calendar: _s.detailCalCtx.calendar,
 1597:                     customerDetail: _s.detailViewModel && _s.detailViewModel.customer
 1598:                         ? {
 1599:                             customerId: _s.detailViewModel.customer.customerId,
 1600:                             name: _s.detailViewModel.customer.name,
 1601:                             mobile: _s.detailViewModel.customer.mobile,
 1602:                             address: _s.detailViewModel.customer.address,
 1603:                             areaId: _s.detailViewModel.customer.areaId,
 1604:                             lat: _s.detailViewModel.customer.lat,
 1605:                             lng: _s.detailViewModel.customer.lng
 1606:                         }
 1607:                         : null
 1608:                 };
 1609:                 renderCustomerDetailView();
 1610:             } catch (e) {
 1611:                 if ($('cdCalendarGrid')) {
 1612:                     $('cdCalendarGrid').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load calendar') + '</div>';
 1613:                 }
 1614:             }
 1615:         }
 1616: 
 1617:         async function createCustomerShareLinkFromDetail() {
 1618:             if (!_s.detailCalCtx) return;
 1619:             const customerId = String(_s.detailCalCtx.customerId || '').trim();
 1620:             const month = String(_s.detailCalCtx.month || '').trim();
 1621:             if (!customerId || !month) {
 1622:                 toast('Customer/month missing', 'er');
 1623:                 return;
 1624:             }
 1625:             const box = $('cdShareBox');
 1626:             if (box) {
 1627:                 box.style.display = 'block';
 1628:                 box.innerHTML = '<div class="ld"><div class="sp"></div> Generating customer link...</div>';
 1629:             }
 1630:             try {
 1631:                 const out = await API.getCustomerPortalShareLink(customerId, month);
 1632:                 const url = String(out?.url || '').trim();
 1633:                 if (!url) throw new Error('Share link not generated');
 1634:                 const qrImageUrl = String(out?.qrData ? ('/api/qr/image?size=320&data=' + encodeURIComponent(out.qrData)) : (out?.qrImageUrl ? ('/api/qr/image?size=320&url=' + encodeURIComponent(out.qrImageUrl)) : ('/api/qr/image?size=320&data=' + encodeURIComponent(url)))).trim();
 1635:                 if (box) {
 1636:                     box.style.display = 'block';
 1637:                     box.innerHTML =
 1638:                         '<div class="cdp-share-head">Customer Summary Link + QR</div>' +
 1639:                         '<div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap">' +
 1640:                         '<img src="' + esc(qrImageUrl) + '" alt="Customer summary QR" style="width:160px;height:160px;border-radius:12px;border:1px solid var(--border);background:#fff;padding:8px;object-fit:contain">' +
 1641:                         '<div style="flex:1;min-width:220px">' +
 1642:                         '<div class="cdp-share-url">' + esc(url) + '</div>' +
 1643:                         '<div class="cdp-share-actions">' +
 1644:                         '<button class="tb-btn" onclick="copySubCalShareLinkFromUrl(\'' + esc(url) + '\')">Copy Link</button>' +
 1645:                         '<a class="tb-btn" target="_blank" rel="noopener noreferrer" href="' + esc(url) + '" style="text-decoration:none">Open</a>' +
 1646:                         '</div>' +
 1647:                         '</div>' +
 1648:                         '</div>';
 1649:                 }
 1650:                 toast('Customer share link ready', 'ok');
 1651:             } catch (e) {
 1652:                 if (box) box.innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to generate share link') + '</div>';
 1653:                 toast(e.message || 'Unable to generate share link', 'er');
 1654:             }
 1655:         }
 1656: 
 1657:         async function copySubCalShareLinkFromUrl(urlValue) {
 1658:             const url = String(urlValue || '').trim();
 1659:             if (!url) return;
 1660:             try {
 1661:                 if (navigator.clipboard && navigator.clipboard.writeText) {
 1662:                     await navigator.clipboard.writeText(url);
 1663:                     toast('Link copied', 'ok');
 1664:                     return;
 1665:                 }
 1666:             } catch (_e) { }
 1667:             prompt('Copy this link', url);
 1668:         }
 1669: 
 1670:         function getCurrentCalendarCustomerContext() {
 1671:             const detailCustomer = _s.detailViewModel && _s.detailViewModel.customer
 1672:                 ? _s.detailViewModel.customer
 1673:                 : null;
 1674:             if (detailCustomer) {
 1675:                 return {
 1676:                     customerId: String(detailCustomer.customerId || '').trim(),
 1677:                     name: String(detailCustomer.name || '').trim(),
 1678:                     mobile: String(detailCustomer.mobile || '').trim(),
 1679:                     address: String(detailCustomer.address || '').trim(),
 1680:                     areaId: String(detailCustomer.areaId || '').trim(),
 1681:                     lat: detailCustomer.lat,
 1682:                     lng: detailCustomer.lng
 1683:                 };
 1684:             }
 1685:             const subDetail = _s.subCalCtx && _s.subCalCtx.customerDetail ? _s.subCalCtx.customerDetail : null;
 1686:             if (subDetail) {
 1687:                 return {
 1688:                     customerId: String(subDetail.customerId || _s.subCalCtx.customerId || '').trim(),
 1689:                     name: String(subDetail.name || _s.subCalCtx.customerName || '').trim(),
 1690:                     mobile: String(subDetail.mobile || '').trim(),
 1691:                     address: String(subDetail.address || '').trim(),
 1692:                     areaId: String(subDetail.areaId || '').trim(),
 1693:                     lat: subDetail.lat,
 1694:                     lng: subDetail.lng
 1695:                 };
 1696:             }
 1697:             return null;
 1698:         }
 1699: 
 1700:         function normalizePhoneForWhatsApp(rawPhone) {
 1701:             const digits = String(rawPhone || '').replace(/\D/g, '');
 1702:             if (!digits) return '';
 1703:             if (digits.length === 10) return '91' + digits;
 1704:             if (digits.length === 11 && digits.startsWith('0')) return '91' + digits.slice(1);
 1705:             return digits;
 1706:         }
 1707: 
 1708:         function normalizePhoneForTel(rawPhone) {
 1709:             const digits = String(rawPhone || '').replace(/\D/g, '');
 1710:             if (!digits) return '';
 1711:             if (digits.length === 10) return '+91' + digits;
 1712:             if (digits.length === 11 && digits.startsWith('0')) return '+91' + digits.slice(1);
 1713:             return '+' + digits;
 1714:         }
 1715: 
 1716:         function buildCustomerMapUrl(ctx) {
 1717:             const lat = Number(ctx && ctx.lat);
 1718:             const lng = Number(ctx && ctx.lng);
 1719:             if (Number.isFinite(lat) && Number.isFinite(lng)) {
 1720:                 return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(lat + ',' + lng);
 1721:             }
 1722:             const query = [
 1723:                 ctx && ctx.address ? String(ctx.address).trim() : '',
 1724:                 ctx && ctx.areaId ? String(ctx.areaId).trim() : '',
 1725:                 ctx && ctx.name ? String(ctx.name).trim() : '',
 1726:                 ctx && ctx.mobile ? String(ctx.mobile).trim() : ''
 1727:             ].filter(Boolean).join(', ');
 1728:             if (!query) return '';
 1729:             return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query);
 1730:         }
 1731: 
 1732:         function openCustomerWhatsappWidget() {
 1733:             const ctx = getCurrentCalendarCustomerContext();
 1734:             if (!ctx) {
 1735:                 toast('Open a customer calendar first', 'wa');
 1736:                 return;
 1737:             }
 1738:             const phone = normalizePhoneForWhatsApp(ctx.mobile);
 1739:             if (!phone) {
 1740:                 toast('Customer mobile is missing', 'wa');
 1741:                 return;
 1742:             }
 1743:             const month = String((_s.detailCalCtx && _s.detailCalCtx.month) || (_s.subCalCtx && _s.subCalCtx.month) || '').trim();
 1744:             const intro = 'Hello ' + (ctx.name || 'Customer') + (month ? (', summary for ' + month + '.') : '.');
 1745:             const url = 'https://wa.me/' + phone + '?text=' + encodeURIComponent(intro);
 1746:             window.open(url, '_blank', 'noopener,noreferrer');
 1747:         }
 1748: 
 1749:         function openCustomerCallLink() {
 1750:             const ctx = getCurrentCalendarCustomerContext();
 1751:             if (!ctx) {
 1752:                 toast('Open a customer calendar first', 'wa');
 1753:                 return;
 1754:             }
 1755:             const tel = normalizePhoneForTel(ctx.mobile);
 1756:             if (!tel) {
 1757:                 toast('Customer mobile is missing', 'wa');
 1758:                 return;
 1759:             }
 1760:             window.location.href = 'tel:' + tel;
 1761:         }
 1762: 
 1763:         function openCustomerMapLink() {
 1764:             const ctx = getCurrentCalendarCustomerContext();
 1765:             if (!ctx) {
 1766:                 toast('Open a customer calendar first', 'wa');
 1767:                 return;
 1768:             }
 1769:             const url = buildCustomerMapUrl(ctx);
 1770:             if (!url) {
 1771:                 toast('Customer location/address is missing', 'wa');
 1772:                 return;
 1773:             }
 1774:             window.open(url, '_blank', 'noopener,noreferrer');
 1775:         }
 1776: 
 1777:         async function editCustomerSubscriptionQty(subId, currentQty, cid) {
 1778:             const subscriptionId = String(subId || '').trim();
 1779:             if (!subscriptionId) {
 1780:                 toast('Subscription id missing', 'er');
 1781:                 return;
 1782:             }
 1783:             const nextVal = prompt('Update default quantity', String(Number(currentQty || 0)));
 1784:             if (nextVal === null) return;
 1785:             const qty = Number(nextVal);
 1786:             if (!Number.isFinite(qty) || qty < 0) {
 1787:                 toast('Enter valid quantity', 'er');
 1788:                 return;
 1789:             }
 1790:             try {
 1791:                 const out = await API.updateSubscription(subscriptionId, { defaultQty: qty });
 1792:                 if (out && out.pendingApproval) toast('Qty change queued for approval', 'in');
 1793:                 else toast('Subscription quantity updated', 'ok');
 1794:                 await Promise.all([
 1795:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 1796:                     loadKPIs()
 1797:                 ]);
 1798:                 _s.detailEditMode = false;
 1799:                 await openDetail(cid);
 1800:             } catch (e) {
 1801:                 toast(e.message || 'Unable to update quantity', 'er');
 1802:             }
 1803:         }
 1804: 
 1805:         function renderCustomerDetailCalendarGrid() {
 1806:             const root = $('cdCalendarGrid');
 1807:             if (!root) return;
 1808:             if (!_s.detailCalCtx || !_s.detailCalCtx.calendar) {
 1809:                 root.innerHTML = '<div class="muted">No calendar data available.</div>';
 1810:                 return;
 1811:             }
 1812: 
 1813:             const cal = _s.detailCalCtx.calendar;
 1814:             const days = Array.isArray(cal.days) ? cal.days : [];
 1815:             const subFilter = String(_s.detailCalCtx.subFilter || '').trim();
 1816:             const productFilter = String(_s.detailCalCtx.productFilter || '').trim();
 1817:             const customerId = String(_s.detailCalCtx.customerId || '').trim();
 1818: 
 1819:             const subSelect = $('cdCalSubFilter');
 1820:             if (subSelect) {
 1821:                 const subscriptions = Array.isArray(cal.subscriptions) ? cal.subscriptions : [];
 1822:                 let subOptions = '<option value="">All Subscriptions</option>';
 1823:                 subscriptions.forEach((s) => {
 1824:                     const sid = String(s.subId || '').trim();
 1825:                     if (!sid) return;
 1826:                     const label = (s.productName || s.productId || sid) + ' | ' + (s.shift || 'MORNING');
 1827:                     subOptions += '<option value="' + esc(sid) + '"' + (sid === subFilter ? ' selected' : '') + '>' + esc(label) + '</option>';
 1828:                 });
 1829:                 subSelect.innerHTML = subOptions;
 1830:             }
 1831: 
 1832:             const productSeen = new Set();
 1833:             const productOptions = [];
 1834:             days.forEach((d) => {
 1835:                 (d.products || []).forEach((p) => {
 1836:                     const token = productFilterToken(p);
 1837:                     if (!token || productSeen.has(token)) return;
 1838:                     productSeen.add(token);
 1839:                     productOptions.push({
 1840:                         token,
 1841:                         label: String(p.productName || p.productId || token).trim()
 1842:                     });
 1843:                 });
 1844:             });
 1845:             productOptions.sort((a, b) => String(a.label || '').localeCompare(String(b.label || '')));
 1846: 
 1847:             const productSelect = $('cdCalProdFilter');
 1848:             if (productSelect) {
 1849:                 let productOptionsHtml = '<option value="">All Products</option>';
 1850:                 productOptions.forEach((opt) => {
 1851:                     productOptionsHtml += '<option value="' + esc(opt.token) + '"' + (opt.token === productFilter ? ' selected' : '') + '>' + esc(opt.label) + '</option>';
 1852:                 });
 1853:                 productSelect.innerHTML = productOptionsHtml;
 1854:             }
 1855: 
 1856:             const filteredDays = days.map((d) => ({
 1857:                 ...d,
 1858:                 products: (d.products || []).filter((p) => {
 1859:                     if (subFilter && String(p.subId || '') !== subFilter) return false;
 1860:                     if (productFilter && productFilterToken(p) !== productFilter) return false;
 1861:                     return true;
 1862:                 })
 1863:             }));
 1864: 
 1865:             const month = String(_s.detailCalCtx.month || cal.month || '');
 1866:             const [yearValue, monthValue] = month.split('-').map(Number);
 1867:             const firstDay = new Date(yearValue, (monthValue || 1) - 1, 1).getDay();
 1868:             const priority = {
 1869:                 'state-pending': 0,
 1870:                 'state-done': 1,
 1871:                 'state-override': 2,
 1872:                 'state-paused': 3,
 1873:                 'state-skipped': 4,
 1874:                 'state-missed': 5
 1875:             };
 1876: 
 1877:             let h = '<div class="cdp-calendar-grid">';
 1878:             ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].forEach((d) => {
 1879:                 h += '<div class="cdp-weekday">' + d + '</div>';
 1880:             });
 1881:             for (let i = 0; i < firstDay; i += 1) h += '<div class="cal-empty-slot"></div>';
 1882: 
 1883:             filteredDays.forEach((d) => {
 1884:                 const products = Array.isArray(d.products) ? d.products : [];
 1885:                 let dayClass = 'state-pending';
 1886:                 const disputeCount = Array.isArray(d.disputes) ? d.disputes.length : 0;
 1887:                 let dayCost = 0;
 1888:                 let lines = '';
 1889: 
 1890:                 if (products.length) {
 1891:                     products.forEach((p) => {
 1892:                         const chip = getCalChipDisplay(p);
 1893:                         if ((priority[chip.dayClass] || 0) > (priority[dayClass] || 0)) dayClass = chip.dayClass;
 1894:                         const unit = p.unit ? (' ' + p.unit) : '';
 1895:                         dayCost += Number(p.cost || (Number(p.expectedQty || 0) * Number(p.price || 0)) || 0);
 1896:                         const payload = encodeURIComponent(JSON.stringify({
 1897:                             date: d.date,
 1898:                             subId: p.subId,
 1899:                             productId: p.productId,
 1900:                             productName: p.productName,
 1901:                             expectedQty: p.expectedQty,
 1902:                             actualQty: p.actualQty,
 1903:                             status: p.status,
 1904:                             hasOverride: !!p.hasOverride,
 1905:                             overrideType: p.overrideType || '',
 1906:                             overrideReason: p.overrideReason || ''
 1907:                         }));
 1908:                         lines += '<button type="button" class="cdp-day-line ' + chip.chipClass + (p.hasOverride ? ' ov' : '') + (chip.strike ? ' strike' : '') + '" title="' + esc(buildCalProductMeta(p)) + '" onclick="event.stopPropagation();openDayOverride(\'' + payload + '\')">';
 1909:                         lines += '<span class="cdp-line-name">' + esc(p.productName || p.productId || '-') + '</span>';
 1910:                         lines += '<span class="cdp-line-qty">' + fmt(Number(p.expectedQty || 0)) + unit + '</span>';
 1911:                         lines += '<span class="cdp-line-action">Change</span>';
 1912:                         lines += '</button>';
 1913:                     });
 1914:                 } else {
 1915:                     lines = '<div class="cal-empty">No deliveries</div>';
 1916:                 }
 1917: 
 1918:                 h += '<div class="cdp-day-card ' + dayClass + (disputeCount > 0 ? ' has-dispute' : '') + '" onclick="openDayLogs(\'' + esc(d.date) + '\')">';
 1919:                 h += '<div class="cdp-day-head">';
 1920:                 h += '<span class="cdp-day-num">' + Number(d.dayNum || 0) + '</span>';
 1921:                 h += '<span class="cdp-day-cost">Rs ' + fmt(dayCost) + '</span>';
 1922:                 h += '</div>';
 1923:                 h += '<div class="cdp-day-lines">' + lines + '</div>';
 1924:                 h += '<div class="cdp-day-actions">';
 1925:                 h += '<button class="tb-btn" onclick="event.stopPropagation();openDayLogs(\'' + esc(d.date) + '\')">Logs</button>';
 1926:                 h += '<button class="tb-btn" onclick="event.stopPropagation();openAddSub(\'' + esc(customerId) + '\')">+ Add</button>';
 1927:                 if (disputeCount > 0) h += '<span class="cdp-dispute-pill">' + disputeCount + ' issue</span>';
 1928:                 h += '</div>';
 1929:                 h += '</div>';
 1930:             });
 1931:             h += '</div>';
 1932:             h += '<div class="cdp-calendar-legend">';
 1933:             h += '<span><i class="dot done"></i> Active Delivery</span>';
 1934:             h += '<span><i class="dot pause"></i> Paused</span>';
 1935:             h += '<span><i class="dot stop"></i> Skipped/Stopped</span>';
 1936:             h += '<span><i class="dot trial"></i> Trial/Override</span>';
 1937:             h += '<span><i class="dot issue"></i> Dispute / Request</span>';
 1938:             h += '</div>';
 1939:             root.innerHTML = h;
 1940:         }
 1941: 
 1942:         function renderCustomerDetailView() {
 1943:             const vm = _s.detailViewModel;
 1944:             if (!vm || !vm.customer) {
 1945:                 if ($('cdView')) $('cdView').innerHTML = '<div class="muted">Customer details unavailable.</div>';
 1946:                 return;
 1947:             }
 1948: 
 1949:             const c = vm.customer;
 1950:             const pref = vm.pref || {};
 1951:             const customerId = String(c.customerId || _s.openDetailCid || '').trim();
 1952:             const monthValue = String((_s.detailCalCtx && _s.detailCalCtx.month) || vm.month || (($('monthSel') && $('monthSel').value) ? $('monthSel').value : new Date().toISOString().slice(0, 7)));
 1953:             const contactNumbers = Array.isArray(pref.contactNumbers) ? pref.contactNumbers : [];
 1954:             const subscriptions = Array.isArray(c.subscriptions) ? c.subscriptions : [];
 1955:             const activeSubs = subscriptions.filter((s) => !s.deletedAt);
 1956:             const deletedSubs = subscriptions.filter((s) => !!s.deletedAt);
 1957:             const isAdminRole = String(_s.role || '').toUpperCase() === 'ADMIN';
 1958:             const detailSubFilter = String(_s.detailSubFilter || 'ALL').toUpperCase();
 1959:             const filteredSubscriptions = detailSubFilter === 'DELETED'
 1960:                 ? deletedSubs
 1961:                 : activeSubs.filter((s) => {
 1962:                     if (detailSubFilter === 'ALL') return true;
 1963:                     return String(s.status || '').toUpperCase() === detailSubFilter;
 1964:                 });
 1965: 
 1966:             const trustScore = (c.trustScore === null || c.trustScore === undefined || c.trustScore === '')
 1967:                 ? null
 1968:                 : Number(c.trustScore);
 1969:             const trustBucket = String(c.trustBucket || '');
 1970:             const trustCls = trustBucket === 'LOW_RISK'
 1971:                 ? 'trust-low'
 1972:                 : trustBucket === 'MEDIUM_RISK'
 1973:                     ? 'trust-medium'
 1974:                     : trustBucket === 'HIGH_RISK'
 1975:                         ? 'trust-high'
 1976:                         : trustBucket === 'CRITICAL'
 1977:                             ? 'trust-critical'
 1978:                             : '';
 1979:             const trustLabel = c.trustLabel || (trustBucket ? trustBucket.replace(/_/g, ' ') : '');
 1980: 
 1981:             const billRows = (_s.detailBillingCtx
 1982:                 && String(_s.detailBillingCtx.customerId || '') === customerId
 1983:                 && String(_s.detailBillingCtx.month || '') === monthValue)
 1984:                 ? (Array.isArray(_s.detailBillingCtx.rows) ? _s.detailBillingCtx.rows : [])
 1985:                 : [];
 1986:             const billTotals = billRows.reduce((acc, row) => {
 1987:                 acc.amount += Number(row && row.amount !== undefined ? row.amount : 0) || 0;
 1988:                 acc.paid += Number(
 1989:                     row && row.paidAmount !== undefined
 1990:                         ? row.paidAmount
 1991:                         : (row && row.paid_amount !== undefined ? row.paid_amount : 0)
 1992:                 ) || 0;
 1993:                 acc.balance += Number(row && row.balance !== undefined ? row.balance : 0) || 0;
 1994:                 return acc;
 1995:             }, { amount: 0, paid: 0, balance: 0 });
 1996:             const calSummary = (_s.detailCalCtx && _s.detailCalCtx.calendar && _s.detailCalCtx.calendar.summary)
 1997:                 ? _s.detailCalCtx.calendar.summary
 1998:                 : {};
 1999:             const calBilling = (calSummary && typeof calSummary.billing === 'object') ? calSummary.billing : {};
 2000:             const monthTentative = Number(
 2001:                 calBilling.tentativeAmount !== undefined
 2002:                     ? calBilling.tentativeAmount
 2003:                     : (calSummary.totalCost || 0)
 2004:             ) || 0;
 2005:             const monthBilled = Number(
 2006:                 calBilling.billedAmount !== undefined
 2007:                     ? calBilling.billedAmount
 2008:                     : (billRows.length ? billTotals.amount : 0)
 2009:             ) || 0;
 2010:             const monthPaid = Number(
 2011:                 calBilling.paidAmount !== undefined
 2012:                     ? calBilling.paidAmount
 2013:                     : (billRows.length ? billTotals.paid : 0)
 2014:             ) || 0;
 2015:             const monthUnbilled = Number(
 2016:                 calBilling.unbilledAmount !== undefined
 2017:                     ? calBilling.unbilledAmount
 2018:                     : Math.max(monthTentative - monthBilled, 0)
 2019:             ) || 0;
 2020:             const monthPending = Number(
 2021:                 calBilling.pendingAmount !== undefined
 2022:                     ? calBilling.pendingAmount
 2023:                     : (Math.max(monthBilled - monthPaid, 0) + monthUnbilled)
 2024:             ) || 0;
 2025:             const monthBilledDue = Number(
 2026:                 calBilling.billedDueAmount !== undefined
 2027:                     ? calBilling.billedDueAmount
 2028:                     : Math.max(monthBilled - monthPaid, 0)
 2029:             ) || 0;
 2030:             const subBillingRows = Array.isArray(calSummary.productBreakdown) ? calSummary.productBreakdown : [];
 2031:             const subBillingMap = {};
 2032:             subBillingRows.forEach((row) => {
 2033:                 const key = String(row && row.subId ? row.subId : '');
 2034:                 if (!key) return;
 2035:                 subBillingMap[key] = {
 2036:                     tentativeAmount: Number(row.tentativeAmount !== undefined ? row.tentativeAmount : row.total || 0) || 0,
 2037:                     billedAmount: Number(row.billedAmount || 0) || 0,
 2038:                     unbilledAmount: Number(row.unbilledAmount || 0) || 0,
 2039:                     paidAmount: Number(row.paidAmount || 0) || 0,
 2040:                     pendingAmount: Number(row.pendingAmount || 0) || 0
 2041:                 };
 2042:             });
 2043:             const outstandingAllTime = Number(c.balance || 0) || 0;
 2044:             const accountPayable = (Number(c.prevBalance || 0) || 0) + Math.max(0, monthPending);
 2045: 
 2046:             const statusCounts = { ALL: activeSubs.length, DELETED: deletedSubs.length };
 2047:             activeSubs.forEach((s) => {
 2048:                 const st = String(s.status || 'ACTIVE').toUpperCase();
 2049:                 statusCounts[st] = Number(statusCounts[st] || 0) + 1;
 2050:             });
 2051:             const subFilterButtons = ['ALL', 'ACTIVE', 'PAUSED', 'STOPPED'];
 2052:             if (isAdminRole && deletedSubs.length > 0) subFilterButtons.push('DELETED');
 2053: 
 2054:             const deliveryUserName = c.deliveryUserId || 'Unassigned';
 2055:             const marketingUserName = c.marketingBy || 'Unassigned';
 2056: 
 2057:             const deliveryOptions = buildRoleSelectOptions('DELIVERY', c.deliveryUserId || '', '-- Unassigned --');
 2058:             const marketingOptions = buildRoleSelectOptions(['MARKETING', 'ADMIN'], c.marketingBy || '', '-- Unassigned --');
 2059: 
 2060:             let monthOptions = '';
 2061:             for (let i = 0; i < 18; i += 1) {
 2062:                 const d = new Date();
 2063:                 d.setMonth(d.getMonth() - i);
 2064:                 const optionValue = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
 2065:                 monthOptions += '<option value="' + optionValue + '"' + (optionValue === monthValue ? ' selected' : '') + '>' + formatMonthLabel(optionValue) + '</option>';
 2066:             }
 2067: 
 2068:             const currentSubFilter = (_s.detailCalCtx && _s.detailCalCtx.subFilter) ? _s.detailCalCtx.subFilter : '';
 2069:             const currentProductFilter = (_s.detailCalCtx && _s.detailCalCtx.productFilter) ? _s.detailCalCtx.productFilter : '';
 2070: 
 2071:             let h = '<div class="cdp-shell">';
 2072:             h += '<div class="cdp-head">';
 2073:             h += '<div class="cdp-title-wrap">';
 2074:             h += '<h2>' + esc(c.name || '-') + ' - Customer Profile</h2>';
 2075:             h += '<div class="cdp-subtitle">' + esc(c.areaId || '-') + ' - ' + esc(c.mobile || '-') + '</div>';
 2076:             h += '</div>';
 2077:             h += '<div class="cdp-head-actions">';
 2078:             h += '<button class="tb-btn" onclick="setCustomerDetailEditMode(' + (_s.detailEditMode ? 'false' : 'true') + ')">' + (_s.detailEditMode ? 'Cancel Edit' : 'Edit Info') + '</button>';
 2079:             h += '<button class="tb-btn red" onclick="deleteCustomerFromDetail(\'' + esc(customerId) + '\')">Delete Customer</button>';
 2080:             h += '<button class="tb-btn" onclick="closeModal()">Close</button>';
 2081:             h += '</div>';
 2082:             h += '</div>';
 2083: 
 2084:             h += '<div class="cdp-section-title">Customer Summary</div>';
 2085:             h += '<div class="cdp-summary-grid">';
 2086: 
 2087:             h += '<section class="cdp-card cdp-card-details">';
 2088:             h += '<h3>Customer Details</h3>';
 2089:             h += '<div class="cdp-detail-line"><span>Name</span><b>' + esc(c.name || '-') + '</b></div>';
 2090:             h += '<div class="cdp-detail-line"><span>Status</span><b><span class="st ' + getSubStatusClass(c.status || 'ACTIVE') + '">' + esc(String(c.status || 'ACTIVE').toUpperCase()) + '</span></b></div>';
 2091:             h += '<div class="cdp-detail-line"><span>Mobile</span><b>' + esc(c.mobile || '-') + '</b></div>';
 2092:             h += '<div class="cdp-detail-line"><span>Address</span><b>' + esc(c.address || '-') + '</b></div>';
 2093:             h += '<div class="cdp-detail-line"><span>Area</span><b>' + esc(c.areaId || '-') + '</b></div>';
 2094:             h += '<div class="cdp-detail-line"><span>Shift</span><b>' + esc(subscriptions.length ? (subscriptions[0].shift || 'MORNING') : 'MORNING') + '</b></div>';
 2095:             h += '<div class="cdp-detail-line"><span>Trust</span><b>' + (trustScore === null ? '-' : ('<span class="trust-badge ' + trustCls + '">' + trustScore + '</span> ' + esc(trustLabel))) + '</b></div>';
 2096:             h += '<div class="cdp-detail-line"><span>Delivery Boy</span><b>' + esc(deliveryUserName) + '</b></div>';
 2097:             h += '<div class="cdp-detail-line"><span>Marketing Boy</span><b>' + esc(marketingUserName) + '</b></div>';
 2098:             if (contactNumbers.length) {
 2099:                 h += '<div class="cdp-detail-line"><span>Extra Numbers</span><b>' + esc(contactNumbers.join(', ')) + '</b></div>';
 2100:             }
 2101:             if (_s.detailEditMode) {
 2102:                 h += '<div class="cdp-edit-panel">';
 2103:                 h += '<div class="fg">';
 2104:                 h += '<div class="fi"><label>Name</label><input id="cdName" value="' + esc(c.name || '') + '"></div>';
 2105:                 h += '<div class="fi"><label>Primary Mobile</label><input id="cdMobile" value="' + esc(c.mobile || '') + '"></div>';
 2106:                 h += '<div class="fi"><label>Email</label><input id="cdEmail" value="' + esc(c.email || '') + '" placeholder="email@domain.com"></div>';
 2107:                 h += '<div class="fi"><label>Address</label><input id="cdAddress" value="' + esc(c.address || '') + '"></div>';
 2108:                 h += '<div class="fi"><label>Area ID</label><input id="cdAreaId" value="' + esc(c.areaId || '') + '"></div>';
 2109:                 h += '<div class="fi"><label>Sub Area</label><input id="cdSubArea" value="' + esc(c.subArea || '') + '"></div>';
 2110:                 h += '<div class="fi"><label>Delivery User</label><select id="cdDeliveryUser">' + deliveryOptions + '</select></div>';
 2111:                 h += '<div class="fi"><label>Marketing</label><select id="cdMarketingBy">' + marketingOptions + '</select></div>';
 2112:                 h += '<div class="fi"><label>Payment Mode</label><select id="cdPaymentMode">';
 2113:                 ['CASH', 'UPI', 'BANK'].forEach((mode) => {
 2114:                     h += '<option value="' + mode + '"' + (String(c.paymentMode || '').toUpperCase() === mode ? ' selected' : '') + '>' + mode + '</option>';
 2115:                 });
 2116:                 h += '</select></div>';
 2117:                 h += '<div class="fi"><label>Status</label><select id="cdStatus">';
 2118:                 ['ACTIVE', 'PAUSED', 'STOPPED', 'TRIAL', 'REGULAR'].forEach((statusValue) => {
 2119:                     h += '<option value="' + statusValue + '"' + (String(c.status || '').toUpperCase() === statusValue ? ' selected' : '') + '>' + statusValue + '</option>';
 2120:                 });
 2121:                 h += '</select></div>';
 2122:                 h += '<div class="fi"><label>Previous Balance</label><input id="cdPrevBalance" type="number" step="0.01" value="' + Number(c.prevBalance || 0) + '"></div>';
 2123:                 h += '<div class="fi"><label>Current Balance</label><input id="cdBalance" type="number" step="0.01" value="' + Number(c.balance || 0) + '"></div>';
 2124:                 h += '<div class="fi" style="grid-column:1/-1"><label>Additional Mobile Numbers (comma separated)</label><input id="cdContactNumbers" value="' + esc(contactNumbers.join(', ')) + '" placeholder="9876543210, 9123456789"></div>';
 2125:                 h += '</div>';
 2126:                 h += '<div class="brow" style="margin-top:8px">';
 2127:                 h += '<button class="btn bp" onclick="saveCustomerProfile(\'' + esc(customerId) + '\')">Save Profile</button>';
 2128:                 h += '<button class="btn bm" onclick="setCustomerDetailEditMode(false)">Cancel</button>';
 2129:                 h += '</div>';
 2130:                 h += '<div id="cdSaveMsg" class="muted" style="margin-top:6px"></div>';
 2131:                 h += '</div>';
 2132:             }
 2133:             h += '</section>';
 2134: 
 2135:             h += '<section class="cdp-card cdp-card-subs">';
 2136:             h += '<div class="cdp-card-head">';
 2137:             h += '<h3>Subscriptions (' + activeSubs.length + (deletedSubs.length && isAdminRole ? ' + ' + deletedSubs.length + ' deleted' : '') + ')</h3>';
 2138:             h += '<button class="tb-btn" onclick="openAddSub(\'' + esc(customerId) + '\')">+ Add</button>';
 2139:             h += '</div>';
 2140:             h += '<div class="cdp-sub-filter-row">';
 2141:             subFilterButtons.forEach((filterLabel) => {
 2142:                 const count = Number(statusCounts[filterLabel] || 0);
 2143:                 h += '<button class="tb-btn ' + (detailSubFilter === filterLabel ? 'act' : '') + '" onclick="setCustomerDetailSubFilter(\'' + filterLabel + '\')">' + filterLabel + ' (' + count + ')</button>';
 2144:             });
 2145:             h += '</div>';
 2146:             h += '<div class="cdp-sub-list">';
 2147:             if (!filteredSubscriptions.length) {
 2148:                 h += '<div class="muted">No subscriptions for selected filter.</div>';
 2149:             } else {
 2150:                 filteredSubscriptions.forEach((s) => {
 2151:                     const actionSubId = String(s.subId || s.subPk || s.id || '');
 2152:                     const safeActionSubId = actionSubId.replace(/'/g, "\\'");
 2153:                     const subQty = (s.defaultQty !== null && s.defaultQty !== undefined) ? Number(s.defaultQty) : Number(s.qty || 0);
 2154:                     const subStatus = String(s.status || 'ACTIVE').toUpperCase();
 2155:                     const isDeleted = !!s.deletedAt;
 2156:                     const subBilling = subBillingMap[actionSubId] || {
 2157:                         tentativeAmount: 0,
 2158:                         billedAmount: 0,
 2159:                         unbilledAmount: 0,
 2160:                         paidAmount: 0,
 2161:                         pendingAmount: 0
 2162:                     };
 2163:                     h += '<div class="cdp-sub-item' + (isDeleted ? ' cdp-sub-deleted' : '') + '">';
 2164:                     h += '<div class="cdp-sub-top"><b>' + esc(s.productName || s.productId || '-') + '</b><span class="st ' + getSubStatusClass(subStatus) + '">' + esc(subStatus) + '</span></div>';
 2165:                     h += '<div class="cdp-sub-meta">' + fmt(subQty) + ' / day - ' + esc(String(s.shift || 'MORNING').toLowerCase()) + (Number(s.price || 0) > 0 ? (' - Rs ' + fmt(Number(s.price || 0)) + '/L') : '') + '</div>';
 2166:                     if (isDeleted) {
 2167:                         h += '<div class="cdp-sub-meta" style="margin-top:4px;font-size:11px;color:var(--err)">&#x1F5D1; Deleted' + (s.deletedBy ? ' by ' + esc(s.deletedBy) : '') + (s.deletedAt ? ' on ' + s.deletedAt.slice(0, 10) : '') + '</div>';
 2168:                     } else {
 2169:                         h += '<div class="cdp-sub-meta" style="margin-top:4px;font-size:11px;color:var(--muted)">';
 2170:                         h += 'Tentative Rs ' + fmt(subBilling.tentativeAmount) + ' | ';
 2171:                         h += 'Billed Rs ' + fmt(subBilling.billedAmount) + ' | ';
 2172:                         h += 'Unbilled Rs ' + fmt(subBilling.unbilledAmount) + ' | ';
 2173:                         h += 'Pending Rs ' + fmt(subBilling.pendingAmount);
 2174:                         h += '</div>';
 2175:                     }
 2176:                     h += '<div class="cdp-sub-actions">';
 2177:                     if (isDeleted) {
 2178:                         h += '<button class="ib ib-g" onclick="restoreSubscriptionFromDetail(\'' + safeActionSubId + '\',\'' + esc(customerId) + '\')">&#x21A9; Restore</button>';
 2179:                     } else {
 2180:                         h += '<button class="ib ib-m" onclick="editCustomerSubscriptionQty(\'' + actionSubId + '\',' + Number(subQty || 0) + ',\'' + esc(customerId) + '\')">Edit</button>';
 2181:                         if (subStatus === 'ACTIVE') h += '<button class="ib ib-y" onclick="changeSubStatus(\'' + actionSubId + '\',\'PAUSED\',\'' + esc(customerId) + '\')">Pause</button>';
 2182:                         if (subStatus === 'PAUSED') h += '<button class="ib ib-g" onclick="changeSubStatus(\'' + actionSubId + '\',\'ACTIVE\',\'' + esc(customerId) + '\')">Resume</button>';
 2183:                         h += '<button class="ib ib-r" onclick="changeSubStatus(\'' + actionSubId + '\',\'STOPPED\',\'' + esc(customerId) + '\')">Stop</button>';
 2184:                         h += '<button class="ib ib-r" onclick="deleteSubscriptionFromDetail(\'' + safeActionSubId + '\',\'' + esc(customerId) + '\')">Delete</button>';
 2185:                     }
 2186:                     h += '</div>';
 2187:                     h += '</div>';
 2188:                 });
 2189:             }
 2190:             h += '</div>';
 2191:             h += '</section>';
 2192: 
 2193:             h += '<section class="cdp-card cdp-card-billing">';
 2194:             h += '<h3>Billing & Payments</h3>';
 2195:             h += '<div class="cdp-billing-block">';
 2196:             h += '<div class="cdp-billing-title">Current Month (' + esc(monthValue) + ')</div>';
 2197:             h += '<div class="cdp-detail-line"><span>Tentative Total:</span><b>Rs ' + fmt(monthTentative) + '</b></div>';
 2198:             h += '<div class="cdp-detail-line"><span>Billed:</span><b>Rs ' + fmt(monthBilled) + '</b></div>';
 2199:             h += '<div class="cdp-detail-line"><span>Unbilled:</span><b>Rs ' + fmt(monthUnbilled) + '</b></div>';
 2200:             h += '<div class="cdp-detail-line"><span>Paid:</span><b class="cdp-paid">Rs ' + fmt(monthPaid) + '</b></div>';
 2201:             h += '<div class="cdp-detail-line"><span>Pending (Full Month):</span><b class="' + (monthPending > 0 ? 'cdp-due' : 'cdp-paid') + '">Rs ' + fmt(monthPending) + '</b></div>';
 2202:             h += '<div class="cdp-detail-line"><span>Billed Due:</span><b class="' + (monthBilledDue > 0 ? 'cdp-due' : 'cdp-paid') + '">Rs ' + fmt(monthBilledDue) + '</b></div>';
 2203:             h += '</div>';
 2204:             h += '<div class="cdp-billing-block">';
 2205:             h += '<div class="cdp-billing-title">Overall</div>';
 2206:             h += '<div class="cdp-detail-line"><span>Total Payable (Account):</span><b>Rs ' + fmt(accountPayable) + '</b></div>';
 2207:             h += '<div class="cdp-detail-line"><span>Outstanding Balance:</span><b class="' + (outstandingAllTime > 0 ? 'cdp-due' : 'cdp-paid') + '">Rs ' + fmt(outstandingAllTime) + '</b></div>';
 2208:             h += '</div>';
 2209:             h += '<div class="cdp-billing-actions">';
 2210:             h += '<button class="tb-btn" onclick="openPayModal(\'' + esc(customerId) + '\',' + Math.max(0, monthPending) + ')">Record Payment</button>';
 2211:             h += '<button class="tb-btn" onclick="showLedger(\'' + esc(customerId) + '\')">Payment History</button>';
 2212:             h += '</div>';
 2213:             h += '</section>';
 2214: 
 2215:             h += '</div>';
 2216: 
 2217:             h += '<div class="cdp-section-title">Delivery Calendar</div>';
 2218:             h += '<div class="cdp-calendar-toolbar">';
 2219:             h += '<div class="fi"><label>Select Month</label><select id="cdCalMonth" onchange="changeCustomerDetailMonth(this.value)">' + monthOptions + '</select></div>';
 2220:             h += '<div class="fi"><label>Show Subscription</label><select id="cdCalSubFilter" onchange="setCustomerDetailCalendarFilter(\'sub\', this.value)"><option value="' + esc(currentSubFilter) + '">' + (currentSubFilter ? esc(currentSubFilter) : 'All Subscriptions') + '</option></select></div>';
 2221:             h += '<div class="fi"><label>Filter by Product</label><select id="cdCalProdFilter" onchange="setCustomerDetailCalendarFilter(\'product\', this.value)"><option value="' + esc(currentProductFilter) + '">' + (currentProductFilter ? esc(currentProductFilter) : 'All Products') + '</option></select></div>';
 2222:             h += '</div>';
 2223:             h += '<div class="cdp-calendar-actions">';
 2224:             h += '<button class="tb-btn" onclick="createCustomerShareLinkFromDetail()">Customer Link + QR</button>';
 2225:             h += '<button class="tb-btn" onclick="openSubCal(\'' + esc(customerId) + '\',\'' + esc(c.name || customerId).replace(/'/g, "\\'") + '\')">Advanced Calendar</button>';
 2226:             h += '<button class="tb-btn" onclick="openCustomerWhatsappWidget()">WhatsApp Customer</button>';
 2227:             h += '<button class="tb-btn" onclick="openCustomerCallLink()">Call Customer</button>';
 2228:             h += '<button class="tb-btn" onclick="openCustomerMapLink()">Map</button>';
 2229:             h += '<button class="tb-btn" onclick="changeCustomerDetailMonth(\'' + esc(monthValue) + '\')">Refresh Calendar</button>';
 2230:             h += '</div>';
 2231:             h += '<div id="cdShareBox" class="cdp-share-box" style="display:none"></div>';
 2232:             h += '<div id="cdCalendarGrid" class="cdp-calendar-shell"></div>';
 2233:             h += '<div class="cdp-calendar-hint">Click a day for day logs. Click product line to change qty / pause / skip. Use customer link for shareable summary + QR.</div>';
 2234:             h += '</div>';
 2235: 
 2236:             if ($('cdView')) $('cdView').innerHTML = h;
 2237:             renderCustomerDetailCalendarGrid();
 2238:         }
 2239: 
 2240:         async function openDetail(cid, options = {}) {
 2241:             const opts = options && typeof options === 'object' ? options : {};
 2242:             const background = !!opts.background;
 2243:             const focusCalendar = !!opts.focusCalendar;
 2244:             const customerId = String(cid || '').trim();
 2245:             if (!customerId) return;
 2246:             $('custDetailModal').classList.add('open');
 2247:             const previousOpenCid = String(_s.openDetailCid || '');
 2248:             if (String(_s.openDetailCid || '') !== customerId) {
 2249:                 _s.detailEditMode = false;
 2250:                 _s.detailSubFilter = 'ALL';
 2251:             }
 2252:             _s.openDetailCid = customerId;
 2253:             const canKeepView = background
 2254:                 && previousOpenCid === customerId
 2255:                 && $('custDetailModal')
 2256:                 && $('custDetailModal').classList.contains('open')
 2257:                 && $('cdView')
 2258:                 && String($('cdView').innerHTML || '').trim().length > 0;
 2259:             if ($('cdView') && !canKeepView) {
 2260:                 $('cdView').innerHTML = '<div class="ld"><div class="sp"></div> Loading customer profile...</div>';
 2261:             }
 2262: 
 2263:             try {
 2264:                 await ensureUsersCache();
 2265:                 const sameCustomerCal = _s.detailCalCtx && String(_s.detailCalCtx.customerId || '') === customerId;
 2266:                 const currentMonth = sameCustomerCal && _s.detailCalCtx.month
 2267:                     ? _s.detailCalCtx.month
 2268:                     : (($('monthSel') && $('monthSel').value) ? $('monthSel').value : new Date().toISOString().slice(0, 7));
 2269: 
 2270:                 const canReuseCalendar = sameCustomerCal
 2271:                     && String(_s.detailCalCtx.month || '') === currentMonth
 2272:                     && _s.detailCalCtx.calendar;
 2273:                 const canReuseBills = _s.detailBillingCtx
 2274:                     && String(_s.detailBillingCtx.customerId || '') === customerId
 2275:                     && String(_s.detailBillingCtx.month || '') === currentMonth;
 2276: 
 2277:                 const [customerOut, prefOut, calOut, billsOut, subsOut] = await Promise.all([
 2278:                     API.getCustomerDetail(customerId),
 2279:                     API.getCustomerPreferences(customerId).catch(() => ({})),
 2280:                     canReuseCalendar ? Promise.resolve(_s.detailCalCtx.calendar) : API.getCustomerCalendar(customerId, currentMonth).catch(() => null),
 2281:                     canReuseBills ? Promise.resolve(_s.detailBillingCtx.rows || []) : API.getBills(currentMonth, customerId).catch(() => []),
 2282:                     API.getSubscriptions(customerId).catch(() => [])
 2283:                 ]);
 2284: 
 2285:                 const normalizeDetailSub = (row) => {
 2286:                     const src = row && typeof row === 'object' ? row : {};
 2287:                     const subId = String(src.subId || src.sub_id || src.subscriptionId || src.id || '').trim();
 2288:                     const qtyValue = src.defaultQty !== undefined && src.defaultQty !== null
 2289:                         ? src.defaultQty
 2290:                         : (src.qty !== undefined ? src.qty : src.default_qty);
 2291:                     return {
 2292:                         subPk: src.subPk !== undefined && src.subPk !== null ? Number(src.subPk) : (src.id !== undefined && src.id !== null ? Number(src.id) : null),
 2293:                         subId,
 2294:                         customerId: String(src.customerId || customerId || '').trim(),
 2295:                         productId: String(src.productId || src.product_id || '').trim(),
 2296:                         productName: String(src.productName || src.product_name || src.productId || src.product_id || '').trim(),
 2297:                         qty: Number(qtyValue || 0),
 2298:                         defaultQty: Number(qtyValue || 0),
 2299:                         pattern: String(src.pattern || src.scheduleType || src.schedule_type || 'DAILY').toUpperCase(),
 2300:                         schedule: src.schedule !== undefined ? src.schedule : (src.scheduleJson !== undefined ? src.scheduleJson : src.schedule_json),
 2301:                         shift: String(src.shift || 'MORNING').toUpperCase(),
 2302:                         status: String(src.status || 'ACTIVE').toUpperCase(),
 2303:                         startDate: src.startDate || src.start_date || null,
 2304:                         price: Number(src.price || 0)
 2305:                     };
 2306:                 };
 2307: 
 2308:                 const detailSubsPrimary = Array.isArray(customerOut && customerOut.subscriptions) ? customerOut.subscriptions : [];
 2309:                 const detailSubsFallback = Array.isArray(subsOut) ? subsOut : [];
 2310:                 const primaryById = new Set(
 2311:                     detailSubsPrimary
 2312:                         .map((s) => String(s && (s.subId || s.sub_id || s.subscriptionId || s.id) || '').trim())
 2313:                         .filter(Boolean)
 2314:                 );
 2315:                 const mergedSubs = [
 2316:                     ...detailSubsPrimary.map(normalizeDetailSub),
 2317:                     ...detailSubsFallback
 2318:                         .filter((s) => {
 2319:                             const id = String(s && (s.subId || s.sub_id || s.subscriptionId || s.id) || '').trim();
 2320:                             return id && !primaryById.has(id);
 2321:                         })
 2322:                         .map(normalizeDetailSub)
 2323:                 ];
 2324:                 const detailCustomer = {
 2325:                     ...(customerOut || {}),
 2326:                     subscriptions: mergedSubs.length ? mergedSubs : detailSubsPrimary
 2327:                 };
 2328: 
 2329:                 const previousCtx = sameCustomerCal ? _s.detailCalCtx : null;
 2330:                 _s.detailViewModel = {
 2331:                     customer: detailCustomer,
 2332:                     pref: prefOut || {},
 2333:                     month: currentMonth
 2334:                 };
 2335:                 _s.detailCalCtx = {
 2336:                     customerId,
 2337:                     customerName: detailCustomer.name || customerId,
 2338:                     month: currentMonth,
 2339:                     calendar: calOut || { month: currentMonth, days: [], summary: {} },
 2340:                     subFilter: previousCtx ? (previousCtx.subFilter || '') : '',
 2341:                     productFilter: previousCtx ? (previousCtx.productFilter || '') : ''
 2342:                 };
 2343:                 _s.detailBillingCtx = {
 2344:                     customerId,
 2345:                     month: currentMonth,
 2346:                     rows: Array.isArray(billsOut) ? billsOut : []
 2347:                 };
 2348:                 _s.subCalCtx = {
 2349:                     customerId,
 2350:                     customerName: detailCustomer.name || customerId,
 2351:                     month: currentMonth,
 2352:                     view: 'GRID',
 2353:                     productFilter: '',
 2354:                     calendar: _s.detailCalCtx.calendar,
 2355:                     customerDetail: {
 2356:                         customerId: detailCustomer.customerId,
 2357:                         name: detailCustomer.name,
 2358:                         mobile: detailCustomer.mobile,
 2359:                         address: detailCustomer.address,
 2360:                         areaId: detailCustomer.areaId,
 2361:                         lat: detailCustomer.lat,
 2362:                         lng: detailCustomer.lng
 2363:                     }
 2364:                 };
 2365: 
 2366:                 renderCustomerDetailView();
 2367:                 if (focusCalendar) {
 2368:                     setTimeout(() => {
 2369:                         const calendarRoot = $('cdCalendarGrid');
 2370:                         if (calendarRoot && calendarRoot.scrollIntoView) {
 2371:                             calendarRoot.scrollIntoView({ behavior: 'smooth', block: 'start' });
 2372:                         }
 2373:                     }, 40);
 2374:                 }
 2375:             } catch (e) {
 2376:                 if ($('cdView')) $('cdView').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load customer profile') + '</div>';
 2377:             }
 2378:         }
 2379: 
 2380:         function parseContactNumbers(raw) {
 2381:             return Array.from(new Set(
 2382:                 String(raw || '')
 2383:                     .split(/[\n,]/)
 2384:                     .map((item) => String(item || '').trim())
 2385:                     .filter(Boolean)
 2386:             ));
 2387:         }
 2388: 
 2389:         async function saveCustomerProfile(cid) {
 2390:             try {
 2391:                 const payload = {
 2392:                     name: String($('cdName') ? $('cdName').value : '').trim(),
 2393:                     mobile: String($('cdMobile') ? $('cdMobile').value : '').trim(),
 2394:                     address: String($('cdAddress') ? $('cdAddress').value : '').trim(),
 2395:                     areaId: String($('cdAreaId') ? $('cdAreaId').value : '').trim(),
 2396:                     subArea: String($('cdSubArea') ? $('cdSubArea').value : '').trim(),
 2397:                     deliveryUserId: String($('cdDeliveryUser') ? $('cdDeliveryUser').value : '').trim() || null,
 2398:                     marketingBy: String($('cdMarketingBy') ? $('cdMarketingBy').value : '').trim() || null,
 2399:                     paymentMode: String($('cdPaymentMode') ? $('cdPaymentMode').value : 'CASH').toUpperCase(),
 2400:                     status: String($('cdStatus') ? $('cdStatus').value : 'ACTIVE').toUpperCase(),
 2401:                     prevBalance: Number($('cdPrevBalance') ? $('cdPrevBalance').value : 0) || 0,
 2402:                     balance: Number($('cdBalance') ? $('cdBalance').value : 0) || 0,
 2403:                     email: String($('cdEmail') ? $('cdEmail').value : '').trim() || null
 2404:                 };
 2405:                 if (!payload.name || !payload.mobile) {
 2406:                     if ($('cdSaveMsg')) $('cdSaveMsg').innerHTML = '<span style="color:var(--err)">Name and Primary Mobile are required</span>';
 2407:                     return;
 2408:                 }
 2409:                 const customerResult = await API.updateCustomer(cid, payload);
 2410:                 const contactNumbers = parseContactNumbers($('cdContactNumbers') ? $('cdContactNumbers').value : '');
 2411:                 await API.updateCustomerPreferences(cid, { contactNumbers });
 2412:                 if (customerResult && customerResult.pendingApproval) {
 2413:                     toast('Profile update request submitted for approval', 'in');
 2414:                     if ($('cdSaveMsg')) $('cdSaveMsg').innerHTML = '<span style="color:var(--warn)">Update queued for admin approval</span>';
 2415:                 } else {
 2416:                     toast('Customer profile updated', 'ok');
 2417:                     if ($('cdSaveMsg')) $('cdSaveMsg').innerHTML = '<span style="color:var(--ok)">Saved successfully</span>';
 2418:                 }
 2419:                 await Promise.all([
 2420:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 2421:                     loadKPIs()
 2422:                 ]);
 2423:                 await openDetail(cid);
 2424:             } catch (e) {
 2425:                 if ($('cdSaveMsg')) $('cdSaveMsg').innerHTML = '<span style="color:var(--err)">' + esc(e.message || 'Unable to save profile') + '</span>';
 2426:                 toast(e.message || 'Unable to save profile', 'er');
 2427:             }
 2428:         }
 2429: 
 2430:         async function changeSubStatus(subId, status, cid) {
 2431:             try {
 2432:                 if (!subId) {
 2433:                     toast('Subscription identifier missing. Refresh and try again.', 'er');
 2434:                     return;
 2435:                 }
 2436:                 await API.changeSubscriptionStatus(subId, status, 'Admin action');
 2437:                 toast('Subscription ' + status.toLowerCase(), 'ok');
 2438:                 openDetail(cid);
 2439:             } catch (e) { toast(e.message, 'er'); }
 2440:         }
 2441: 
 2442:         async function deleteSubscriptionFromDetail(subId, cid) {
 2443:             const subscriptionId = String(subId || '').trim();
 2444:             const customerId = String(cid || '').trim();
 2445:             if (!subscriptionId) { toast('Subscription identifier missing', 'er'); return; }
 2446: 
 2447:             const isAdmin = String(_s.role || '').toUpperCase() === 'ADMIN';
 2448:             const confirmMsg = isAdmin
 2449:                 ? 'Delete this subscription?\n\nAs admin, this is a SOFT DELETE ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â it can be restored later from the "Deleted" filter in the customer\'s subscription list.'
 2450:                 : 'Request deletion of this subscription?\n\nA request will be sent to the admin for approval. The subscription will NOT be deleted until an admin approves it.';
 2451: 
 2452:             if (!confirm(confirmMsg)) return;
 2453:             try {
 2454:                 const out = await API.deleteSubscription(subscriptionId);
 2455:                 if (out && out.pendingApproval) {
 2456:                     toast('Deletion request raised ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â pending admin approval', 'in');
 2457:                 } else {
 2458:                     toast('Subscription deleted (can be restored by admin)', 'ok');
 2459:                 }
 2460:                 if (_s.openDetailCid && $('custDetailModal') && $('custDetailModal').classList.contains('open')) {
 2461:                     _s.detailViewModel = null;
 2462:                     await openDetail(customerId || _s.openDetailCid);
 2463:                 }
 2464:                 Promise.all([
 2465:                     loadGrid({ showLoading: false, refreshKPIs: false, noCache: true }),
 2466:                     loadKPIs({ noCache: true })
 2467:                 ]).catch(() => { });
 2468:             } catch (e) {
 2469:                 toast(e.message || 'Unable to delete subscription', 'er');
 2470:             }
 2471:         }
 2472: 
 2473:         async function restoreSubscriptionFromDetail(subId, cid) {
 2474:             const subscriptionId = String(subId || '').trim();
 2475:             const customerId = String(cid || '').trim();
 2476:             if (!subscriptionId) { toast('Subscription identifier missing', 'er'); return; }
 2477:             if (!confirm('Restore this deleted subscription? It will be set back to ACTIVE.')) return;
 2478:             try {
 2479:                 await API.restoreSubscription(subscriptionId);
 2480:                 toast('Subscription restored!', 'ok');
 2481:                 if (_s.openDetailCid && $('custDetailModal') && $('custDetailModal').classList.contains('open')) {
 2482:                     _s.detailViewModel = null;
 2483:                     await openDetail(customerId || _s.openDetailCid);
 2484:                 }
 2485:                 Promise.all([
 2486:                     loadGrid({ showLoading: false, refreshKPIs: false, noCache: true }),
 2487:                     loadKPIs({ noCache: true })
 2488:                 ]).catch(() => { });
 2489:             } catch (e) {
 2490:                 toast(e.message || 'Unable to restore subscription', 'er');
 2491:             }
 2492:         }
 2493: 
 2494:         async function deleteCustomerFromDetail(cid) {
 2495:             const customerId = String(cid || '').trim();
 2496:             if (!customerId) {
 2497:                 toast('Customer identifier missing', 'er');
 2498:                 return;
 2499:             }
 2500: 
 2501:             const modeInput = prompt(
 2502:                 'Delete customer mode:\n1 = Delete customer + all subscription/delivery history\n2 = Delete customer only and keep old subscription/delivery history\nEnter 1 or 2',
 2503:                 '1'
 2504:             );
 2505:             if (modeInput === null) return;
 2506:             const mode = String(modeInput || '').trim().toUpperCase();
 2507:             let deleteLinkedData = true;
 2508:             if (mode === '1' || mode === 'DELETE' || mode === 'ALL') {
 2509:                 deleteLinkedData = true;
 2510:             } else if (mode === '2' || mode === 'KEEP' || mode === 'HISTORY') {
 2511:                 deleteLinkedData = false;
 2512:             } else {
 2513:                 toast('Invalid option. Use 1 (delete all) or 2 (keep history).', 'wa');
 2514:                 return;
 2515:             }
 2516: 
 2517:             const finalMsg = deleteLinkedData
 2518:                 ? 'Confirm hard delete? Customer + linked subscriptions + delivery history will be permanently removed.'
 2519:                 : 'Confirm customer delete with history kept? Customer will be hidden and active subscriptions will be stopped.';
 2520:             if (!confirm(finalMsg)) return;
 2521: 
 2522:             try {
 2523:                 const out = await API.deleteCustomer(customerId, { deleteLinkedData });
 2524:                 if (out && out.pendingApproval) {
 2525:                     toast('Customer delete request queued for approval', 'in');
 2526:                 } else if (String(out?.mode || '') === 'SOFT_DELETE_KEEP_HISTORY') {
 2527:                     toast('Customer deleted and history kept', 'ok');
 2528:                 } else {
 2529:                     toast('Customer and linked data deleted', 'ok');
 2530:                 }
 2531:                 closeModal();
 2532:                 await Promise.all([
 2533:                     loadGrid({ showLoading: false, refreshKPIs: false, noCache: true }),
 2534:                     loadKPIs({ noCache: true })
 2535:                 ]);
 2536:             } catch (e) {
 2537:                 toast(e.message || 'Unable to delete customer', 'er');
 2538:             }
 2539:         }
 2540: 
 2541:         /* --- CREATE CUSTOMER --- */
 2542:         function openNewCustModal() {
 2543:             $('newCustModal').classList.add('open');
 2544:             $('ncName').value = '';
 2545:             $('ncMobile').value = '';
 2546:             $('ncAddr').value = '';
 2547:             $('ncArea').value = '';
 2548:             $('ncSubArea').value = '';
 2549:             $('ncPay').value = 'CASH';
 2550:             $('ncEmail').value = '';
 2551:             $('ncStatus').value = 'REGULAR';
 2552:             $('ncBal').value = 0;
 2553:             $('ncLat').value = '';
 2554:             $('ncLng').value = '';
 2555:             $('ncPhoto').value = '';
 2556:             $('gpsStatus').textContent = 'Not Set';
 2557:             $('photoStatus').textContent = 'Not Captured';
 2558:             $('ncMsg').innerHTML = '';
 2559:             _s.newCustomerExistingId = null;
 2560:             _s.newCustomerMobileMatches = [];
 2561:             renderNewCustomerMobileMatches([]);
 2562:             if ($('ncMarket')) {
 2563:                 $('ncMarket').value = _s.role === 'MARKETING' && _s.userEmail ? _s.userEmail : '';
 2564:             }
 2565:             const radios = document.getElementsByName('custType');
 2566:             if (radios && radios.length > 0) {
 2567:                 radios[0].checked = true;
 2568:             }
 2569:             toggleCustType();
 2570:             refreshNcSubAreaOptions();
 2571:             if ($('ncMobile')) {
 2572:                 $('ncMobile').oninput = queueNewCustomerMobileLookup;
 2573:                 $('ncMobile').onblur = lookupNewCustomerMobileMatches;
 2574:             }
 2575:         }
 2576: 
 2577:         function toggleCustType() {
 2578:             const selectedType = document.querySelector('input[name="custType"]:checked');
 2579:             const balanceWrap = $('divNcBal');
 2580:             const balanceInput = $('ncBal');
 2581:             if (!balanceWrap) return;
 2582:             const type = selectedType ? selectedType.value : 'new';
 2583:             balanceWrap.style.display = type === 'existing' ? 'block' : 'none';
 2584:             if (type !== 'existing' && balanceInput) {
 2585:                 balanceInput.value = 0;
 2586:             }
 2587:         }
 2588: 
 2589:         function normalizeNewCustomerMobile(value) {
 2590:             return String(value || '').replace(/\D/g, '').slice(-10);
 2591:         }
 2592: 
 2593:         function renderNewCustomerMobileMatches(matches) {
 2594:             const host = $('ncMobileMatches');
 2595:             if (!host) return;
 2596:             const list = Array.isArray(matches) ? matches : [];
 2597:             _s.newCustomerMobileMatches = list;
 2598:             if (!list.length) {
 2599:                 host.style.display = 'none';
 2600:                 host.innerHTML = '';
 2601:                 return;
 2602:             }
 2603: 
 2604:             const selectedId = String(_s.newCustomerExistingId || '');
 2605:             let h = '<div style="display:flex;justify-content:space-between;gap:10px;align-items:center;margin-bottom:8px"><div><b>Existing mobile found</b><div style="font-size:11px;color:var(--muted)">Pick an existing customer to reuse the same mobile, or continue to create a new address entry with this mobile.</div></div><button class="btn bm" type="button" onclick="continueNewCustomerWithSameMobile()">Continue As New Entry</button></div>';
 2606:             list.forEach((row) => {
 2607:                 const cid = String(row.customerId || '').replace(/'/g, '&#39;');
 2608:                 const selected = String(row.customerId || '') === selectedId;
 2609:                 h += '<div style="border:1px solid ' + (selected ? 'var(--pri)' : '#cbd5e1') + ';border-radius:10px;padding:10px;margin-bottom:8px;background:' + (selected ? '#eff6ff' : '#fff') + '">';
 2610:                 h += '<div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start">';
 2611:                 h += '<div><div style="font-weight:700">' + esc(row.name || row.customerId || '-') + '</div>';
 2612:                 h += '<div style="font-size:12px;color:var(--muted)">' + esc(row.customerId || '-') + ' | ' + esc(row.mobile || '-') + '</div>';
 2613:                 h += '<div style="font-size:12px;color:#334155;margin-top:4px">' + esc(row.address || '-') + '</div>';
 2614:                 h += '<div style="font-size:11px;color:var(--muted);margin-top:4px">Area: ' + esc(row.areaId || '-') + ' | Sub Area: ' + esc(row.subArea || '-') + ' | Marketed By: ' + esc(row.marketingBy || 'Unassigned') + '</div>';
 2615:                 h += '<div style="font-size:11px;color:var(--muted)">Status: ' + esc(row.status || '-') + ' | Active Subs: ' + esc(String(row.activeSubscriptionCount || 0)) + '</div></div>';
 2616:                 h += '<button class="btn ' + (selected ? 'bp' : 'bm') + '" type="button" onclick="selectExistingNewCustomerMatch(\'' + cid + '\')">' + (selected ? 'Selected' : 'Use Existing') + '</button>';
 2617:                 h += '</div></div>';
 2618:             });
 2619:             if (selectedId) {
 2620:                 h += '<div style="font-size:11px;color:var(--muted);margin-top:6px">Selected existing customer will keep the same customer record and update Marketing By to the current marketer when you save.</div>';
 2621:             }
 2622:             host.innerHTML = h;
 2623:             host.style.display = 'block';
 2624:         }
 2625: 
 2626:         function continueNewCustomerWithSameMobile() {
 2627:             _s.newCustomerExistingId = null;
 2628:             renderNewCustomerMobileMatches(_s.newCustomerMobileMatches || []);
 2629:             $('ncMsg').innerHTML = '<span style="color:var(--pri)">This mobile will be saved as a new customer entry, useful for second address delivery.</span>';
 2630:         }
 2631: 
 2632:         function selectExistingNewCustomerMatch(customerId) {
 2633:             const match = (Array.isArray(_s.newCustomerMobileMatches) ? _s.newCustomerMobileMatches : []).find((row) => String(row.customerId || '') === String(customerId || ''));
 2634:             if (!match) return;
 2635:             _s.newCustomerExistingId = String(match.customerId || '');
 2636:             $('ncName').value = match.name || '';
 2637:             $('ncAddr').value = match.address || '';
 2638:             $('ncArea').value = match.areaId || '';
 2639:             refreshNcSubAreaOptions();
 2640:             $('ncSubArea').value = match.subArea || '';
 2641:             $('ncPay').value = match.paymentMode || 'CASH';
 2642:             $('ncEmail').value = match.email || '';
 2643:             if ($('ncMarket')) {
 2644:                 $('ncMarket').value = _s.role === 'MARKETING' && _s.userEmail ? _s.userEmail : (match.marketingBy || '');
 2645:             }
 2646:             renderNewCustomerMobileMatches(_s.newCustomerMobileMatches || []);
 2647:             $('ncMsg').innerHTML = '<span style="color:var(--ok)">Existing customer selected. Saving will reuse this customer and transfer Marketing By to the current marketer.</span>';
 2648:         }
 2649: 
 2650:         let _ncMobileLookupTimer = null;
 2651:         function queueNewCustomerMobileLookup() {
 2652:             clearTimeout(_ncMobileLookupTimer);
 2653:             _ncMobileLookupTimer = setTimeout(lookupNewCustomerMobileMatches, 300);
 2654:         }
 2655: 
 2656:         async function lookupNewCustomerMobileMatches() {
 2657:             const rawMobile = $('ncMobile') ? $('ncMobile').value.trim() : '';
 2658:             const normalized = normalizeNewCustomerMobile(rawMobile);
 2659:             if (normalized.length < 7) {
 2660:                 _s.newCustomerExistingId = null;
 2661:                 renderNewCustomerMobileMatches([]);
 2662:                 return;
 2663:             }
 2664: 
 2665:             const requestedMobile = rawMobile;
 2666:             try {
 2667:                 const out = await API.findOnboardingMobileMatches(requestedMobile);
 2668:                 if (($('ncMobile') ? $('ncMobile').value.trim() : '') !== requestedMobile) return;
 2669:                 const matches = Array.isArray(out && out.matches) ? out.matches : [];
 2670:                 if (_s.newCustomerExistingId && !matches.some((row) => String(row.customerId || '') === String(_s.newCustomerExistingId || ''))) {
 2671:                     _s.newCustomerExistingId = null;
 2672:                 }
 2673:                 renderNewCustomerMobileMatches(matches);
 2674:             } catch (e) {
 2675:                 console.error('Mobile match lookup failed:', e);
 2676:             }
 2677:         }
 2678: 
 2679:         async function createCustomer() {
 2680:             try {
 2681:                 const deliveryOverrideEl = $('ncDboy');
 2682:                 const data = {
 2683:                     existingCustomerId: _s.newCustomerExistingId || null,
 2684:                     name: $('ncName').value.trim(),
 2685:                     mobile: $('ncMobile').value.trim(),
 2686:                     address: $('ncAddr').value.trim(),
 2687:                     areaId: $('ncArea').value,
 2688:                     subArea: $('ncSubArea').value.trim(),
 2689:                     deliveryUserId: deliveryOverrideEl && deliveryOverrideEl.value ? deliveryOverrideEl.value : null,
 2690:                     marketingBy: $('ncMarket').value || (_s.role === 'MARKETING' ? _s.userEmail : ''),
 2691:                     status: $('ncStatus').value,
 2692:                     paymentMode: $('ncPay').value,
 2693:                     initialBalance: Number($('ncBal').value) || 0,
 2694:                     lat: $('ncLat').value ? Number($('ncLat').value) : null,
 2695:                     lng: $('ncLng').value ? Number($('ncLng').value) : null,
 2696:                     housePhotoUrl: $('ncPhoto').value || null,
 2697:                     email: $('ncEmail').value.trim()
 2698:                 };
 2699: 
 2700:                 if (!data.name || !data.mobile || !data.areaId) {
 2701:                     $('ncMsg').innerHTML = '<span style="color:var(--err)">Name, Mobile and Area are required</span>';
 2702:                     return;
 2703:                 }
 2704: 
 2705:                 $('ncMsg').innerHTML = '<span style="color:var(--pri)">&#x23F3; Saving customer...</span>';
 2706:                 const result = await API.onboardCustomer(data);
 2707: 
 2708:                 $('ncMsg').innerHTML = '<span style="color:var(--ok)">&#x2705; ' + (result && result.reusedExistingCustomer ? 'Updated existing customer: ' : 'Created: ') + (result.customerId || '-') + '</span>';
 2709:                 toast(result && result.reusedExistingCustomer ? 'Existing customer updated' : 'Customer created!', 'ok');
 2710:                 closeModal();
 2711:                 await Promise.all([
 2712:                     loadGrid({ showLoading: false }),
 2713:                     loadKPIs()
 2714:                 ]);
 2715:             } catch (e) {
 2716:                 $('ncMsg').innerHTML = '<span style="color:var(--err)">' + e.message + '</span>';
 2717:             }
 2718:         }
 2719: 
 2720:         // Stubs for GPS and Photo (GAS parity)
 2721:         function getGPS() {
 2722:             if (!navigator.geolocation) { toast('Geolocation not supported', 'er'); return; }
 2723:             $('gpsStatus').textContent = '&#x1F4CD; Fetching...';
 2724:             navigator.geolocation.getCurrentPosition(pos => {
 2725:                 $('ncLat').value = pos.coords.latitude;
 2726:                 $('ncLng').value = pos.coords.longitude;
 2727:                 $('gpsStatus').textContent = '&#x1F4CD; Linked (' + pos.coords.latitude.toFixed(4) + ')';
 2728:                 toast('Location captured!', 'ok');
 2729:             }, err => {
 2730:                 $('gpsStatus').textContent = '? Failed';
 2731:                 toast('GPS Error: ' + err.message, 'er');
 2732:             });
 2733:         }
 2734: 
 2735:         function takePhoto() {
 2736:             toast('Camera widget coming soon. Using placeholder link.', 'in');
 2737:             $('ncPhoto').value = 'https://via.placeholder.com/300?text=House+Photo';
 2738:             $('photoStatus').textContent = '? Captured';
 2739:         }
 2740: 
 2741:         /* --- ADD SUBSCRIPTION --- */
 2742:         async function openAddSub(cid) {
 2743:             $('addSubModal').classList.add('open');
 2744:             $('asCid').value = cid;
 2745:             $('asQty').value = 1;
 2746:             $('asScheduleType').value = 'DAILY';
 2747:             $('asStartDate').value = new Date().toISOString().slice(0, 10);
 2748:             $('asPrice').value = '';
 2749:             seedWeekdaysQty(1);
 2750:             onAddSubScheduleTypeChange();
 2751:             // Populate products
 2752:             const prods = await API.getProducts();
 2753:             const sel = $('asProd');
 2754:             sel.innerHTML = '';
 2755:             prods.forEach(p => sel.innerHTML += `<option value="${p.productId}">${p.name}</option>`);
 2756:         }
 2757: 
 2758:         function seedWeekdaysQty(defaultQty) {
 2759:             const qty = Number(defaultQty) || 1;
 2760:             $('asSunQty').value = 0;
 2761:             $('asMonQty').value = qty;
 2762:             $('asTueQty').value = qty;
 2763:             $('asWedQty').value = qty;
 2764:             $('asThuQty').value = qty;
 2765:             $('asFriQty').value = qty;
 2766:             $('asSatQty').value = qty;
 2767:         }
 2768: 
 2769:         function onAddSubScheduleTypeChange() {
 2770:             const isWeekdays = String($('asScheduleType').value || '').toUpperCase() === 'WEEKDAYS';
 2771:             $('asWeekdaysEditor').style.display = isWeekdays ? '' : 'none';
 2772:             if (!isWeekdays) return;
 2773: 
 2774:             const hasValue = ['asSunQty', 'asMonQty', 'asTueQty', 'asWedQty', 'asThuQty', 'asFriQty', 'asSatQty']
 2775:                 .some(id => String($(id).value || '').trim() !== '');
 2776:             if (!hasValue) {
 2777:                 seedWeekdaysQty(Number($('asQty').value) || 1);
 2778:             }
 2779:         }
 2780: 
 2781:         function readWeekdayScheduleFromForm(defaultQty) {
 2782:             const fallback = Number(defaultQty) || 1;
 2783:             const val = (id, fb = fallback) => {
 2784:                 const n = Number($(id).value);
 2785:                 return Number.isFinite(n) ? Math.max(0, n) : Math.max(0, fb);
 2786:             };
 2787:             return {
 2788:                 sun: val('asSunQty', 0),
 2789:                 mon: val('asMonQty'),
 2790:                 tue: val('asTueQty'),
 2791:                 wed: val('asWedQty'),
 2792:                 thu: val('asThuQty'),
 2793:                 fri: val('asFriQty'),
 2794:                 sat: val('asSatQty')
 2795:             };
 2796:         }
 2797: 
 2798:         async function saveNewSub() {
 2799:             try {
 2800:                 const cid = $('asCid').value;
 2801:                 const parsedDefaultQty = Number($('asQty').value);
 2802:                 const defaultQty = Number.isFinite(parsedDefaultQty) ? Math.max(0, parsedDefaultQty) : 1;
 2803:                 const scheduleType = String($('asScheduleType').value || 'DAILY').toUpperCase();
 2804:                 const rawPrice = String($('asPrice').value || '').trim();
 2805:                 const payload = {
 2806:                     customerId: cid,
 2807:                     productId: $('asProd').value,
 2808:                     defaultQty,
 2809:                     shift: $('asShift').value,
 2810:                     startDate: $('asStartDate').value || null,
 2811:                     scheduleType,
 2812:                     price: rawPrice === '' ? null : Number(rawPrice)
 2813:                 };
 2814: 
 2815:                 if (payload.price !== null && !Number.isFinite(payload.price)) {
 2816:                     throw new Error('Invalid custom price');
 2817:                 }
 2818:                 if (scheduleType === 'WEEKDAYS') {
 2819:                     payload.scheduleJson = readWeekdayScheduleFromForm(defaultQty);
 2820:                 }
 2821: 
 2822:                 await API.createSubscription(payload);
 2823:                 toast('Subscription added!', 'ok');
 2824:                 closeModal();
 2825:                 openDetail(cid); // Refresh details
 2826:                 await Promise.all([
 2827:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 2828:                     loadKPIs()
 2829:                 ]);
 2830:             } catch (e) { toast(e.message, 'er'); }
 2831:         }
 2832: 
 2833:         /* --- EDIT PRODUCT --- */
 2834:         function openEditProd(pid, name, cat, unit, price, status) {
 2835:             $('editProdModal').classList.add('open');
 2836:             $('epId').value = pid;
 2837:             $('epName').value = name;
 2838:             $('epCat').value = cat || 'Dairy';
 2839:             $('epUnit').value = unit;
 2840:             $('epPrice').value = price;
 2841:             $('epStatus').value = status;
 2842:         }
 2843: 
 2844:         async function saveProdEdit() {
 2845:             try {
 2846:                 await API.updateProduct($('epId').value, {
 2847:                     name: $('epName').value,
 2848:                     category: $('epCat').value,
 2849:                     unit: $('epUnit').value,
 2850:                     price: Number($('epPrice').value),
 2851:                     status: $('epStatus').value
 2852:                 });
 2853:                 toast('Product updated!', 'ok');
 2854:                 closeModal();
 2855:                 loadProducts();
 2856:             } catch (e) { toast(e.message, 'er'); }
 2857:         }
 2858: 
 2859:         /* --- GENERATE DELIVERIES --- */
 2860:         function openGenModal() {
 2861:             $('genModal').classList.add('open');
 2862:             $('genDate').value = new Date().toISOString().slice(0, 10);
 2863:             $('genMonth').value = new Date().toISOString().slice(0, 7); // YYYY-MM
 2864:             $('genMsg').innerHTML = '';
 2865:         }
 2866: 
 2867:         async function generateDel() {
 2868:             const date = $('genDate').value;
 2869:             const shift = $('genShift').value;
 2870:             $('genMsg').innerHTML = '<div class="ld"><div class="sp"></div> Generating Deliveries...</div>';
 2871: 
 2872:             try {
 2873:                 const res = await API.generateDeliveries(date, shift);
 2874:                 $('genMsg').innerHTML = '<span style="color:var(--ok)">&#x2705; Generated ' + res.generated + ' deliveries</span>';
 2875:                 toast('Delivery generation complete!', 'ok');
 2876:                 await Promise.all([
 2877:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 2878:                     loadKPIs()
 2879:                 ]);
 2880:             } catch (e) {
 2881:                 $('genMsg').innerHTML = '<span style="color:var(--err)">' + e.message + '</span>';
 2882:             }
 2883:         }
 2884: 
 2885:         async function generateBills() {
 2886:             const month = (($('genMonth') && $('genMonth').value) || ($('monthSel') && $('monthSel').value) || new Date().toISOString().slice(0, 7));
 2887:             $('genMsg').innerHTML = '<div class="ld"><div class="sp"></div> Generating Bills...</div>';
 2888: 
 2889:             try {
 2890:                 const res = await API.generateBills(month);
 2891:                 const generated = Number(
 2892:                     (res && res.billsGenerated !== undefined) ? res.billsGenerated
 2893:                         : ((res && res.generated !== undefined) ? res.generated
 2894:                             : ((res && res.count !== undefined) ? res.count : 0))
 2895:                 ) || 0;
 2896:                 $('genMsg').innerHTML = '<span style="color:var(--ok)">&#x2705; Generated ' + generated + ' bills</span>';
 2897:                 toast('Bill generation complete!', 'ok');
 2898:                 await Promise.all([
 2899:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 2900:                     loadKPIs()
 2901:                 ]);
 2902:             } catch (e) {
 2903:                 $('genMsg').innerHTML = '<span style="color:var(--err)">' + e.message + '</span>';
 2904:             }
 2905:         }
 2906: 
 2907:         async function generateBillsForSelectedMonth() {
 2908:             const month = (($('monthSel') && $('monthSel').value) || new Date().toISOString().slice(0, 7));
 2909:             if (!month) {
 2910:                 toast('Select a month first', 'wa');
 2911:                 return;
 2912:             }
 2913:             if (!confirm('Generate bills for ' + month + '?')) return;
 2914:             closeModal();
 2915:             try {
 2916:                 const res = await API.generateBills(month);
 2917:                 const generated = Number(
 2918:                     (res && res.billsGenerated !== undefined) ? res.billsGenerated
 2919:                         : ((res && res.generated !== undefined) ? res.generated
 2920:                             : ((res && res.count !== undefined) ? res.count : 0))
 2921:                 ) || 0;
 2922:                 toast('Bills generated for ' + month + ': ' + generated, 'ok');
 2923:                 await Promise.all([
 2924:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 2925:                     loadKPIs({ noCache: true })
 2926:                 ]);
 2927:             } catch (e) {
 2928:                 toast(e.message || 'Unable to generate bills', 'er');
 2929:             }
 2930:         }
 2931: 
 2932:         /* --- MONITOR --- */
 2933:         function openMonitorTrackQuick(date, field, value, status) {
 2934:             const day = String(date || new Date().toISOString().slice(0, 10));
 2935:             showTab('pTrack');
 2936:             if ($('trackDate')) $('trackDate').value = day;
 2937:             if ($('trackShift')) $('trackShift').value = '';
 2938:             if ($('trackArea')) $('trackArea').value = '';
 2939:             if ($('trackProduct')) $('trackProduct').value = '';
 2940:             if ($('trackUser')) $('trackUser').value = '';
 2941:             if ($('trackMarketing')) $('trackMarketing').value = '';
 2942:             if ($('trackCustomerId')) $('trackCustomerId').value = '';
 2943:             if ($('trackSearch')) $('trackSearch').value = '';
 2944:             if ($('trackStatus')) $('trackStatus').value = status || '';
 2945:             if (field && $(field)) $(field).value = value || '';
 2946:             loadTracking();
 2947:         }
 2948: 
 2949:         function openMonitorRequestsQuick() {
 2950:             showTab('pRequests');
 2951:             if ($('reqStatusFilter')) $('reqStatusFilter').value = 'PENDING';
 2952:             loadRequests();
 2953:         }
 2954: 
 2955:         async function loadMonitor() {
 2956:             const host = $('monitorContent');
 2957:             if (!host) return;
 2958:             host.innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
 2959:             try {
 2960:                 const monitorDate = new Date().toISOString().slice(0, 10);
 2961:                 const [summaryRs, dailyRs] = await Promise.allSettled([
 2962:                     API.getGridSummary($('monthSel').value),
 2963:                     API.getDailyMonitor(monitorDate, '')
 2964:                 ]);
 2965:                 if (summaryRs.status !== 'fulfilled') {
 2966:                     throw summaryRs.reason || new Error('Unable to load monitor summary');
 2967:                 }
 2968: 
 2969:                 const s = summaryRs.value || {};
 2970:                 let h = '<div class="kpis">';
 2971:                 h += '<div class="sb" style="cursor:pointer" onclick="openKpiDrill(\'CUSTOMERS\')"><span class="kl">Total Customers</span><span class="kv" style="color:var(--pri)">' + fmt(s.totalCustomers || 0) + '</span></div>';
 2972:                 h += '<div class="sb" style="cursor:pointer" onclick="openKpiDrill(\'ACTIVE\')"><span class="kl">Active</span><span class="kv" style="color:var(--ok)">' + fmt(s.activeCustomers || 0) + '</span></div>';
 2973:                 h += '<div class="sb" style="cursor:pointer" onclick="openKpiDrill(\'MONTH_BILL\')"><span class="kl">Month Bill</span><span class="kv">Rs ' + fmt(s.monthBill || 0) + '</span></div>';
 2974:                 h += '<div class="sb" style="cursor:pointer" onclick="openKpiDrill(\'MONTH_PAID\')"><span class="kl">Paid</span><span class="kv" style="color:var(--ok)">Rs ' + fmt(s.monthPaid || 0) + '</span></div>';
 2975:                 h += '<div class="sb" style="cursor:pointer" onclick="openKpiDrill(\'OUTSTANDING\')"><span class="kl">Outstanding</span><span class="kv" style="color:var(--err)">Rs ' + fmt(s.outstanding || 0) + '</span></div>';
 2976:                 h += '<div class="sb" style="cursor:pointer" onclick="openMonitorTrackQuick(\'' + monitorDate + '\',\'\',\'\',\'\')"><span class="kl">Today Done</span><span class="kv">' + fmt(s.todayDone || 0) + '/' + fmt(s.todayDeliveries || 0) + '</span></div>';
 2977:                 h += '</div>';
 2978: 
 2979:                 if (dailyRs.status === 'fulfilled') {
 2980:                     const dm = dailyRs.value || {};
 2981:                     const ex = dm.exceptionSummary || {};
 2982:                     const ord = dm.orderSummary || {};
 2983:                     const wf = dm.workflowSummary || {};
 2984:                     const rows = Array.isArray(dm.rows) ? dm.rows : [];
 2985:                     const byArea = {};
 2986:                     const byMarketing = {};
 2987:                     const byDelivery = {};
 2988: 
 2989:                     rows.forEach((r) => {
 2990:                         const status = String(r.status || '').toUpperCase();
 2991:                         const areaId = String(r.areaId || r.area || 'UNASSIGNED');
 2992:                         const marketingBy = String(r.marketingBy || '');
 2993:                         const deliveryBoy = String(r.deliveryBoy || '');
 2994:                         if (!byArea[areaId]) byArea[areaId] = { label: String(r.area || areaId), total: 0, done: 0, pending: 0 };
 2995:                         byArea[areaId].total += 1;
 2996:                         if (status === 'DONE') byArea[areaId].done += 1;
 2997:                         if (status === 'PENDING') byArea[areaId].pending += 1;
 2998: 
 2999:                         if (marketingBy) {
 3000:                             if (!byMarketing[marketingBy]) byMarketing[marketingBy] = { total: 0, done: 0, pending: 0 };
 3001:                             byMarketing[marketingBy].total += 1;
 3002:                             if (status === 'DONE') byMarketing[marketingBy].done += 1;
 3003:                             if (status === 'PENDING') byMarketing[marketingBy].pending += 1;
 3004:                         }
 3005: 
 3006:                         if (deliveryBoy) {
 3007:                             if (!byDelivery[deliveryBoy]) byDelivery[deliveryBoy] = { total: 0, done: 0, pending: 0 };
 3008:                             byDelivery[deliveryBoy].total += 1;
 3009:                             if (status === 'DONE') byDelivery[deliveryBoy].done += 1;
 3010:                             if (status === 'PENDING') byDelivery[deliveryBoy].pending += 1;
 3011:                         }
 3012:                     });
 3013: 
 3014:                     h += '<div style="display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px;margin-top:12px">';
 3015:                     h += '<div class="sb" style="cursor:pointer" onclick="openMonitorTrackQuick(\'' + monitorDate + '\',\'\',\'\',\'\')"><span class="kl">Today Deliveries</span><span class="kv">' + fmt(dm.totalDeliveries || 0) + '</span></div>';
 3016:                     h += '<div class="sb" style="cursor:pointer" onclick="openMonitorTrackQuick(\'' + monitorDate + '\',\'\',\'\',\'PENDING\')"><span class="kl">Pending</span><span class="kv" style="color:var(--warn)">' + fmt(dm.pending || 0) + '</span></div>';
 3017:                     h += '<div class="sb" style="cursor:pointer" onclick="openMonitorTrackQuick(\'' + monitorDate + '\',\'\',\'\',\'DONE\')"><span class="kl">Completed</span><span class="kv" style="color:var(--ok)">' + fmt(dm.completed || 0) + '</span></div>';
 3018:                     h += '<div class="sb"><span class="kl">Delivery Boys Active</span><span class="kv">' + fmt(dm.boysActive || 0) + '</span></div>';
 3019:                     h += '<div class="sb" style="cursor:pointer" onclick="openMonitorRequestsQuick()"><span class="kl">Exceptions Open</span><span class="kv" style="color:var(--err)">' + fmt(ex.open || 0) + '</span></div>';
 3020:                     h += '<div class="sb"><span class="kl">Workflow Issues</span><span class="kv" style="color:var(--warn)">' + fmt((wf.outboxDead || 0) + (wf.sagaFailed || 0)) + '</span></div>';
 3021:                     h += '</div>';
 3022: 
 3023:                     h += '<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:12px">';
 3024:                     h += '<div class="C" style="padding:0;overflow:auto"><h3 style="padding:10px 10px 0 10px">By Area</h3><table><thead><tr><th>Area</th><th>Total</th><th>Done</th><th>Pending</th><th></th></tr></thead><tbody>';
 3025:                     const areaEntries = Object.entries(byArea).sort((a, b) => b[1].total - a[1].total);
 3026:                     if (!areaEntries.length) {
 3027:                         h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No area rows</td></tr>';
 3028:                     } else {
 3029:                         areaEntries.slice(0, 8).forEach(([areaId, stat]) => {
 3030:                             const safeArea = String(areaId || '').replace(/'/g, "\\'");
 3031:                             h += '<tr><td><b>' + esc(stat.label || areaId) + '</b><div style="font-size:11px;color:var(--muted)">' + esc(areaId) + '</div></td><td>' + stat.total + '</td><td>' + stat.done + '</td><td>' + stat.pending + '</td><td><button class="tb-btn" onclick="openMonitorTrackQuick(\'' + monitorDate + '\',\'trackArea\',\'' + safeArea + '\',\'\')">Open</button></td></tr>';
 3032:                         });
 3033:                     }
 3034:                     h += '</tbody></table></div>';
 3035: 
 3036:                     h += '<div class="C" style="padding:0;overflow:auto"><h3 style="padding:10px 10px 0 10px">By Marketing</h3><table><thead><tr><th>Marketing</th><th>Total</th><th>Done</th><th>Pending</th><th></th></tr></thead><tbody>';
 3037:                     const marketingEntries = Object.entries(byMarketing).sort((a, b) => b[1].total - a[1].total);
 3038:                     if (!marketingEntries.length) {
 3039:                         h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No marketing rows</td></tr>';
 3040:                     } else {
 3041:                         marketingEntries.slice(0, 8).forEach(([marketingBy, stat]) => {
 3042:                             const safeMarketing = String(marketingBy || '').replace(/'/g, "\\'");
 3043:                             h += '<tr><td>' + esc(marketingBy) + '</td><td>' + stat.total + '</td><td>' + stat.done + '</td><td>' + stat.pending + '</td><td><button class="tb-btn" onclick="openMonitorTrackQuick(\'' + monitorDate + '\',\'trackMarketing\',\'' + safeMarketing + '\',\'\')">Open</button></td></tr>';
 3044:                         });
 3045:                     }
 3046:                     h += '</tbody></table></div>';
 3047: 
 3048:                     h += '<div class="C" style="padding:0;overflow:auto"><h3 style="padding:10px 10px 0 10px">By Delivery Boy</h3><table><thead><tr><th>Delivery</th><th>Total</th><th>Done</th><th>Pending</th><th></th></tr></thead><tbody>';
 3049:                     const deliveryEntries = Object.entries(byDelivery).sort((a, b) => b[1].total - a[1].total);
 3050:                     if (!deliveryEntries.length) {
 3051:                         h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No delivery rows</td></tr>';
 3052:                     } else {
 3053:                         deliveryEntries.slice(0, 8).forEach(([deliveryBoy, stat]) => {
 3054:                             const safeDelivery = String(deliveryBoy || '').replace(/'/g, "\\'");
 3055:                             h += '<tr><td>' + esc(deliveryBoy) + '</td><td>' + stat.total + '</td><td>' + stat.done + '</td><td>' + stat.pending + '</td><td><button class="tb-btn" onclick="openMonitorTrackQuick(\'' + monitorDate + '\',\'trackUser\',\'' + safeDelivery + '\',\'\')">Open</button></td></tr>';
 3056:                         });
 3057:                     }
 3058:                     h += '</tbody></table></div>';
 3059:                     h += '</div>';
 3060: 
 3061:                     h += '<div class="C" style="margin-top:12px;padding:0;overflow:auto">';
 3062:                     h += '<h3 style="padding:10px 10px 0 10px">Today Delivery Rows</h3>';
 3063:                     h += '<table><thead><tr><th>Customer</th><th>Area</th><th>Product</th><th>Shift</th><th>Qty</th><th>Status</th><th>Delivery</th><th>Marketing</th><th>Action</th></tr></thead><tbody>';
 3064:                     if (!rows.length) {
 3065:                         h += '<tr><td colspan="9" style="text-align:center;color:var(--muted)">No deliveries for selected date</td></tr>';
 3066:                     } else {
 3067:                         rows.slice(0, 60).forEach((r) => {
 3068:                             const safeCid = String(r.customerId || '').replace(/'/g, "\\'");
 3069:                             h += '<tr>';
 3070:                             h += '<td><b>' + esc(r.customer || r.customerId || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(r.customerId || '-') + '</div></td>';
 3071:                             h += '<td>' + esc(r.area || r.areaId || '-') + '</td>';
 3072:                             h += '<td>' + esc(r.product || r.productId || '-') + '</td>';
 3073:                             h += '<td>' + esc(r.shift || '-') + '</td>';
 3074:                             h += '<td>' + fmt(Number(r.quantity || 0)) + '</td>';
 3075:                             h += '<td>' + esc(r.status || '-') + '</td>';
 3076:                             h += '<td>' + esc(r.deliveryBoy || '-') + '</td>';
 3077:                             h += '<td>' + esc(r.marketingBy || '-') + '</td>';
 3078:                             h += '<td>' + (safeCid ? ('<button class="tb-btn" onclick="openDetail(\'' + safeCid + '\')">Profile</button>') : '-') + '</td>';
 3079:                             h += '</tr>';
 3080:                         });
 3081:                     }
 3082:                     h += '</tbody></table></div>';
 3083: 
 3084:                     h += '<div class="C" style="margin-top:12px">';
 3085:                     h += '<div style="font-size:12px"><b>Workflow:</b> Outbox Pending ' + fmt(wf.outboxPending || 0) + ', Outbox Dead ' + fmt(wf.outboxDead || 0) + ', Saga Failed ' + fmt(wf.sagaFailed || 0) + '</div>';
 3086:                     h += '<div style="font-size:12px;margin-top:4px"><b>Orders:</b> Total ' + fmt(ord.total || 0) + ' | NEW ' + fmt(ord.byState?.NEW || 0) + ' | ASSIGNED ' + fmt(ord.byState?.ASSIGNED || 0) + ' | FAILED ' + fmt(ord.byState?.FAILED || 0) + '</div>';
 3087:                     h += '<div style="font-size:12px;margin-top:4px"><b>ETA:</b> evaluated ' + fmt(dm.etaSummary?.evaluatedDeliveries || 0) + ' | on-time ' + fmt(dm.etaSummary?.onTimeRate || 0) + '%</div>';
 3088:                     h += '</div>';
 3089:                 } else {
 3090:                     h += '<div class="C" style="margin-top:12px;color:var(--muted)">Detailed daily monitor is available for admin users.</div>';
 3091:                 }
 3092: 
 3093:                 host.innerHTML = h;
 3094:                 ensureResponsiveTables(host);
 3095:             } catch (e) {
 3096:                 host.innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load monitor') + '</div>';
 3097:             }
 3098:         }
 3099: 
 3100:         /* --- AREAS --- */
 3101:         function parseSubAreaInput(text) {
 3102:             return String(text || '')
 3103:                 .split(/[\n,]/g)
 3104:                 .map(x => x.trim())
 3105:                 .filter(Boolean)
 3106:                 .filter((v, i, arr) => arr.findIndex(a => a.toLowerCase() === v.toLowerCase()) === i);
 3107:         }
 3108: 
 3109:         function refreshAreaSelectors(areas) {
 3110:             const list = Array.isArray(areas) ? areas : [];
 3111:             _areaSubMap = {};
 3112:             const ncArea = $('ncArea');
 3113:             const areaSel = $('areaSel');
 3114:             const apAreaSel = $('apAreaSel');
 3115:             const trackArea = $('trackArea');
 3116:             if (ncArea) ncArea.innerHTML = '<option value="">-- Select Area --</option>';
 3117:             if (areaSel) areaSel.innerHTML = '<option value="">All Areas</option>';
 3118:             if (apAreaSel) apAreaSel.innerHTML = '<option value="">-- Select Area --</option>';
 3119:             if (trackArea) trackArea.innerHTML = '<option value="">All Areas</option>';
 3120:             list.forEach(a => {
 3121:                 const opt = '<option value="' + a.areaId + '">' + esc(a.name || a.areaId) + '</option>';
 3122:                 if (ncArea) ncArea.innerHTML += opt;
 3123:                 if (areaSel) areaSel.innerHTML += opt;
 3124:                 if (apAreaSel) apAreaSel.innerHTML += opt;
 3125:                 if (trackArea) trackArea.innerHTML += opt;
 3126:                 _areaSubMap[a.areaId] = Array.isArray(a.subAreas) ? a.subAreas : [];
 3127:             });
 3128:             refreshNcSubAreaOptions();
 3129:         }
 3130: 
 3131:         function refreshNcSubAreaOptions() {
 3132:             const areaId = $('ncArea') ? $('ncArea').value : '';
 3133:             const list = _areaSubMap[areaId] || [];
 3134:             const dl = $('ncSubAreaList');
 3135:             if (!dl) return;
 3136:             dl.innerHTML = list.map(x => '<option value="' + esc(x) + '"></option>').join('');
 3137:         }
 3138: 
 3139:         async function loadAreas() {
 3140:             try {
 3141:                 const areas = await API.getAreas();
 3142:                 refreshAreaSelectors(areas);
 3143:                 let h = '<table><thead><tr><th>ID</th><th>Name</th><th>Sub Areas</th><th>Edit</th></tr></thead><tbody>';
 3144:                 areas.forEach(a => {
 3145:                     const subAreas = Array.isArray(a.subAreas) && a.subAreas.length ? a.subAreas.join(', ') : '-';
 3146:                     const subEsc = (Array.isArray(a.subAreas) ? a.subAreas : []).join('|').replace(/'/g, '&#39;');
 3147:                     h += `<tr><td>${esc(a.areaId)}</td><td>${esc(a.name || '-')}</td><td>${esc(subAreas)}</td>
 3148:                     <td><button class="tb-btn" onclick="openEditArea('${a.areaId}','${esc(a.name || '')}','${subEsc}')">Edit</button></td></tr>`;
 3149:                 });
 3150:                 h += '</tbody></table>';
 3151:                 $('areaList').innerHTML = h;
 3152:                 ensureResponsiveTables('areaList');
 3153:                 await ensureUsersCache();
 3154:                 refreshAreaAssignmentDeliveryOptions();
 3155:                 await loadAreaProductAssignmentsPanel();
 3156:             } catch (e) { $('areaList').innerHTML = `<div style="color:var(--err)">${esc(e.message)}</div>`; }
 3157:         }
 3158: 
 3159:         function refreshAreaAssignmentDeliveryOptions() {
 3160:             const sel = $('apQuickDelivery');
 3161:             if (!sel) return;
 3162:             const previous = String(sel.value || '');
 3163:             let h = '<option value="">-- Keep per-row --</option>';
 3164:             const users = getDeliveryAssigneeUsers();
 3165:             users.forEach((u) => {
 3166:                 h += '<option value="' + esc(u.email) + '">' + esc(u.name || u.email) + '</option>';
 3167:             });
 3168:             sel.innerHTML = h;
 3169:             if (previous && users.some((u) => String(u.email) === previous)) {
 3170:                 sel.value = previous;
 3171:             }
 3172:         }
 3173: 
 3174:         async function loadAreaProductAssignmentsPanel() {
 3175:             const host = $('areaProductAssignList');
 3176:             if (!host) return;
 3177:             const areaId = $('apAreaSel') ? String($('apAreaSel').value || '') : '';
 3178:             if (!areaId) {
 3179:                 host.innerHTML = '<div class="muted">Select an area to manage product-level delivery assignment.</div>';
 3180:                 return;
 3181:             }
 3182:             host.innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
 3183:             try {
 3184:                 await ensureUsersCache();
 3185:                 refreshAreaAssignmentDeliveryOptions();
 3186:                 const [products, assignments] = await Promise.all([
 3187:                     API.getProducts(),
 3188:                     API.getAreaProductAssignments({ areaId })
 3189:                 ]);
 3190:                 const search = $('apProdSearch') ? String($('apProdSearch').value || '').trim().toLowerCase() : '';
 3191:                 const rows = Array.isArray(products) ? products : [];
 3192:                 const assignmentMap = new Map();
 3193:                 (Array.isArray(assignments) ? assignments : []).forEach((a) => {
 3194:                     assignmentMap.set(String(a.productId || ''), a);
 3195:                 });
 3196: 
 3197:                 let h = '<table><thead><tr><th>Product ID</th><th>Product</th><th>Current Assignee</th><th>Set Assignee</th></tr></thead><tbody>';
 3198:                 let count = 0;
 3199:                 rows.forEach((p, idx) => {
 3200:                     const pid = String(p.productId || p.product_id || '');
 3201:                     const pname = String(p.name || pid);
 3202:                     const hay = (pid + ' ' + pname).toLowerCase();
 3203:                     if (search && !hay.includes(search)) return;
 3204:                     const asn = assignmentMap.get(pid) || null;
 3205:                     const currentName = asn ? (asn.deliveryUserName || asn.deliveryUserId || '-') : '-';
 3206:                     const currentEmail = asn ? (asn.deliveryUserId || '') : '';
 3207:                     const rowSelId = 'apAssignSel_' + idx;
 3208:                     count += 1;
 3209: 
 3210:                     h += '<tr data-ap-product="' + esc(pid) + '">';
 3211:                     h += '<td>' + esc(pid) + '</td>';
 3212:                     h += '<td>' + esc(pname) + '</td>';
 3213:                     h += '<td><div>' + esc(currentName) + '</div><div style="font-size:11px;color:var(--muted)">' + esc(currentEmail || '-') + '</div></td>';
 3214:                     h += '<td><select id="' + rowSelId + '" data-ap-product-select="' + esc(pid) + '">';
 3215:                     h += '<option value="">-- Unassign --</option>';
 3216:                     getDeliveryAssigneeUsers().forEach((u) => {
 3217:                         const sel = String(u.email || '') === String(currentEmail || '') ? ' selected' : '';
 3218:                         h += '<option value="' + esc(u.email) + '"' + sel + '>' + esc(u.name || u.email) + '</option>';
 3219:                     });
 3220:                     h += '</select></td>';
 3221:                     h += '</tr>';
 3222:                 });
 3223:                 if (!count) {
 3224:                     h += '<tr><td colspan="4" style="text-align:center;color:var(--muted)">No products match this filter</td></tr>';
 3225:                 }
 3226:                 h += '</tbody></table>';
 3227:                 host.innerHTML = h;
 3228:                 ensureResponsiveTables(host);
 3229:             } catch (e) {
 3230:                 host.innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Failed to load area-product assignments') + '</div>';
 3231:             }
 3232:         }
 3233: 
 3234:         async function saveAreaProductAssignmentsBulk() {
 3235:             const areaId = $('apAreaSel') ? String($('apAreaSel').value || '') : '';
 3236:             if (!areaId) {
 3237:                 toast('Select area first', 'er');
 3238:                 return;
 3239:             }
 3240:             const quick = $('apQuickDelivery') ? String($('apQuickDelivery').value || '') : '';
 3241:             const rows = Array.from(document.querySelectorAll('#areaProductAssignList [data-ap-product]'));
 3242:             if (!rows.length) {
 3243:                 toast('No products to assign', 'wa');
 3244:                 return;
 3245:             }
 3246: 
 3247:             const items = rows.map((row) => {
 3248:                 const productId = String(row.getAttribute('data-ap-product') || '');
 3249:                 const sel = row.querySelector('select[data-ap-product-select]');
 3250:                 const selected = quick || String(sel && sel.value ? sel.value : '');
 3251:                 return { areaId, productId, deliveryUserId: selected };
 3252:             }).filter((x) => x.areaId && x.productId);
 3253: 
 3254:             try {
 3255:                 const out = await API.bulkUpsertAreaProductAssignments(items, { replaceArea: false, areaId });
 3256:                 toast('Area-product assignment saved: ' + Number(out?.applied || items.length), 'ok');
 3257:                 await loadAreaProductAssignmentsPanel();
 3258:             } catch (e) {
 3259:                 toast(e.message || 'Unable to save area-product assignment', 'er');
 3260:             }
 3261:         }
 3262: 
 3263:         async function addArea() {
 3264:             try {
 3265:                 await API.createArea({
 3266:                     areaId: $('newAreaId').value.trim(),
 3267:                     name: $('newAreaName').value.trim(),
 3268:                     subAreas: parseSubAreaInput($('newAreaSubs').value)
 3269:                 });
 3270:                 $('newAreaSubs').value = '';
 3271:                 toast('Area added!', 'ok'); loadAreas();
 3272:             } catch (e) { toast(e.message, 'er'); }
 3273:         }
 3274: 
 3275:         function openEditArea(id, name, subAreasText) {
 3276:             $('editAreaModal').classList.add('open');
 3277:             $('eaId').value = id;
 3278:             $('eaName').value = name;
 3279:             $('eaSubs').value = String(subAreasText || '').split('|').filter(Boolean).join(', ');
 3280:         }
 3281: 
 3282:         async function saveAreaEdit() {
 3283:             try {
 3284:                 await API.updateArea($('eaId').value, {
 3285:                     name: $('eaName').value,
 3286:                     subAreas: parseSubAreaInput($('eaSubs').value)
 3287:                 });
 3288:                 toast('Area updated', 'ok');
 3289:                 $('editAreaModal').classList.remove('open');
 3290:                 loadAreas();
 3291:             } catch (e) { toast(e.message, 'er'); }
 3292:         }
 3293: 
 3294:         /* --- EXPORT --- */
 3295:         function doExport() {
 3296:             if (!_s.gridData || !_s.gridData.customers) { toast('No data to export', 'wa'); return; }
 3297:             const month = $('monthSel').value;
 3298:             const dim = new Date(parseInt(month.split('-')[0]), parseInt(month.split('-')[1]), 0).getDate();
 3299:             const rows = getGridVisibleRows(_s.gridData.customers);
 3300:             let csv = 'Name,Mobile,Area,Product,Qty';
 3301:             for (let d = 1; d <= dim; d++) csv += ',' + d;
 3302:             csv += ',Total,Amount,PrevBal,Paid,Balance\n';
 3303:             rows.forEach(c => {
 3304:                 const billing = getGridRowCustomerBilling(c);
 3305:                 csv += '"' + (c.name || '').replace(/"/g, '""') + '",' + c.mobile + ',' + c.areaId + ',' + (c.productName || '') + ',' + c.defaultQty;
 3306:                 for (let d = 1; d <= dim; d++) { csv += ',' + ((c.days[d - 1] && c.days[d - 1].qty) || ''); }
 3307:                 csv += ',' + c.totalQty + ',' + billing.total + ',' + billing.prev + ',' + billing.paid + ',' + billing.balance + '\n';
 3308:             });
 3309:             const blob = new Blob([csv], { type: 'text/csv' });
 3310:             const url = URL.createObjectURL(blob);
 3311:             const a = document.createElement('a'); a.href = url; a.download = 'EarlyBird_' + month + '.csv'; a.click();
 3312:             URL.revokeObjectURL(url);
 3313:             toast('Exported ' + rows.length + ' rows', 'ok');
 3314:         }
 3315: 
 3316:         async function sendAllBills() {
 3317:             const month = $('monthSel') ? $('monthSel').value : new Date().toISOString().slice(0, 7);
 3318:             if (!month) { toast('Month is required', 'er'); return; }
 3319:             if (!confirm('Send monthly bills for ' + month + '?')) return;
 3320:             try {
 3321:                 const out = await API.bulkSendBills(month);
 3322:                 const sent = Number(out?.sent || out?.successCount || out?.count || out?.total || 0);
 3323:                 toast('Bills sent via WhatsApp' + (sent > 0 ? (': ' + sent) : ''), 'ok');
 3324:                 await loadKPIs();
 3325:             } catch (e) {
 3326:                 toast(e.message || 'Unable to send bills', 'er');
 3327:             }
 3328:         }
 3329: 
 3330:         function showSendBillsInfo() {
 3331:             alert(
 3332:                 'Send All Bills flow:\n' +
 3333:                 '1. Uses selected month from the grid filter.\n' +
 3334:                 '2. Calls API endpoint /api/whatsapp/bulk-send-bills.\n' +
 3335:                 '3. Sends monthly bill message to customer mobiles via configured WhatsApp setup.\n' +
 3336:                 '4. Success count is shown after dispatch.'
 3337:             );
 3338:         }
 3339: 
 3340:         async function downloadImportTemplate(entity) {
 3341:             try {
 3342:                 const key = String(entity || 'customers').toLowerCase();
 3343:                 const csv = await API.getImportTemplate(key);
 3344:                 const fileName = key + '_template.csv';
 3345:                 downloadTextAsFileLocal(String(csv || ''), fileName, 'text/csv');
 3346:                 toast('Template downloaded: ' + fileName, 'ok');
 3347:             } catch (e) {
 3348:                 toast(e.message || 'Unable to download template', 'er');
 3349:             }
 3350:         }
 3351: 
 3352:         function downloadReconcileTemplate() {
 3353:             const header = [
 3354:                 'date',
 3355:                 'description',
 3356:                 'amount',
 3357:                 'ref'
 3358:             ];
 3359:             const sample = [
 3360:                 '2026-02-01',
 3361:                 'UPI COLLECTION CUST001',
 3362:                 '520',
 3363:                 'UPIREF12345'
 3364:             ];
 3365:             const csv = header.join(',') + '\n' + sample.join(',') + '\n';
 3366:             downloadTextAsFileLocal(csv, 'reconciliation_template.csv', 'text/csv');
 3367:             toast('Template downloaded: reconciliation_template.csv', 'ok');
 3368:         }
 3369: 
 3370:         function downloadTextAsFileLocal(text, fileName, mimeType) {
 3371:             const writer = window.EarlyBirdDownloadTextAsFile;
 3372:             if (typeof writer === 'function') {
 3373:                 writer(text, fileName, mimeType || 'text/plain');
 3374:                 return;
 3375:             }
 3376:             const blob = new Blob([String(text || '')], { type: mimeType || 'text/plain' });
 3377:             const url = URL.createObjectURL(blob);
 3378:             const a = document.createElement('a');
 3379:             a.href = url;
 3380:             a.download = fileName || 'download.txt';
 3381:             a.click();
 3382:             URL.revokeObjectURL(url);
 3383:         }
 3384: 
 3385:         function openQuickListModal(title) {
 3386:             if (!$('quickListModal')) return;
 3387:             $('quickListModal').classList.add('open');
 3388:             if ($('quickListTitle')) $('quickListTitle').textContent = title || 'Quick View';
 3389:             if ($('quickListBody')) $('quickListBody').innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
 3390:         }
 3391: 
 3392:         function closeQuickListModal() {
 3393:             if ($('quickListModal')) $('quickListModal').classList.remove('open');
 3394:             if ($('quickListBody')) $('quickListBody').innerHTML = '';
 3395:         }
 3396: 
 3397:         function buildKpiCustomerEntriesFromGrid(mode) {
 3398:             const rows = getGridVisibleRows(Array.isArray(_s.gridData && _s.gridData.customers) ? _s.gridData.customers : []);
 3399:             const byCustomer = new Map();
 3400:             rows.forEach((row) => {
 3401:                 const customerId = String(row && row.customerId || '').trim();
 3402:                 if (!customerId) return;
 3403:                 if (!byCustomer.has(customerId)) {
 3404:                     byCustomer.set(customerId, {
 3405:                         customerId,
 3406:                         name: row && row.name || customerId,
 3407:                         mobile: row && row.mobile || '',
 3408:                         areaId: row && row.areaId || '',
 3409:                         customerStatus: String(row && row.status || '').toUpperCase(),
 3410:                         subscriptions: [],
 3411:                         tentative: 0,
 3412:                         billed: 0,
 3413:                         paid: 0,
 3414:                         pending: 0,
 3415:                         prev: 0,
 3416:                         countedFinancials: false
 3417:                     });
 3418:                 }
 3419:                 const entry = byCustomer.get(customerId);
 3420:                 const productLabel = String(row && (row.productName || row.productId) || '').trim();
 3421:                 const subLabel = String(row && (row.subscriptionId || row.subscriptionPk || '') || '').trim();
 3422:                 entry.subscriptions.push(productLabel + (subLabel ? (' [' + subLabel + ']') : ''));
 3423:                 if (!entry.countedFinancials) {
 3424:                     const billing = getGridRowCustomerBilling(row);
 3425:                     entry.tentative = Number(billing.tentative || 0);
 3426:                     entry.billed = Number(billing.billed || 0);
 3427:                     entry.paid = Number(billing.paid || 0);
 3428:                     entry.pending = Number(billing.pending || 0);
 3429:                     entry.prev = Number(billing.prev || 0);
 3430:                     entry.countedFinancials = true;
 3431:                 }
 3432:             });
 3433:             const entries = Array.from(byCustomer.values()).map((entry) => ({
 3434:                 customerId: entry.customerId,
 3435:                 name: entry.name,
 3436:                 mobile: entry.mobile,
 3437:                 areaId: entry.areaId,
 3438:                 customerStatus: entry.customerStatus,
 3439:                 subscriptions: Array.from(new Set(entry.subscriptions.filter(Boolean))),
 3440:                 tentative: entry.tentative,
 3441:                 billed: entry.billed,
 3442:                 paid: entry.paid,
 3443:                 pending: entry.pending,
 3444:                 prev: entry.prev
 3445:             }));
 3446:             if (mode === 'ACTIVE') {
 3447:                 return entries.filter((entry) => entry.customerStatus === 'ACTIVE');
 3448:             }
 3449:             if (mode === 'MONTH_BILL') {
 3450:                 return entries.filter((entry) => Number(entry.tentative || 0) > 0)
 3451:                     .sort((a, b) => Number(b.tentative || 0) - Number(a.tentative || 0));
 3452:             }
 3453:             if (mode === 'MONTH_PAID') {
 3454:                 return entries.filter((entry) => Number(entry.paid || 0) > 0)
 3455:                     .sort((a, b) => Number(b.paid || 0) - Number(a.paid || 0));
 3456:             }
 3457:             if (mode === 'OUTSTANDING') {
 3458:                 return entries.filter((entry) => Number(entry.pending || 0) > 0)
 3459:                     .sort((a, b) => Number(b.pending || 0) - Number(a.pending || 0));
 3460:             }
 3461:             return entries.sort((a, b) => String(a.name || a.customerId).localeCompare(String(b.name || b.customerId)));
 3462:         }
 3463: 
 3464:         function showGridKpiCustomerList(mode) {
 3465:             const entries = buildKpiCustomerEntriesFromGrid(mode);
 3466:             const month = $('monthSel') ? $('monthSel').value : new Date().toISOString().slice(0, 7);
 3467:             const titleMap = {
 3468:                 CUSTOMERS: 'Customers - ' + month,
 3469:                 ACTIVE: 'Active Customers - ' + month,
 3470:                 MONTH_BILL: 'Month Bill Contributors - ' + month,
 3471:                 MONTH_PAID: 'Month Paid Contributors - ' + month,
 3472:                 OUTSTANDING: 'Outstanding Customers - ' + month
 3473:             };
 3474:             openQuickListModal(titleMap[mode] || 'KPI Customers');
 3475:             if (!entries.length) {
 3476:                 $('quickListBody').innerHTML = '<div class="muted">No customers found for this KPI in current grid.</div>';
 3477:                 return;
 3478:             }
 3479:             let h = '<table><thead><tr><th>Customer</th><th>Mobile</th><th>Area</th><th>Subscriptions</th><th>Tentative</th><th>Paid</th><th>Pending</th><th>Actions</th></tr></thead><tbody>';
 3480:             entries.forEach((entry) => {
 3481:                 const safeCid = String(entry.customerId || '').replace(/'/g, "\\'");
 3482:                 h += '<tr>';
 3483:                 h += '<td><b>' + esc(entry.name || entry.customerId || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(entry.customerId || '-') + ' | ' + esc(entry.customerStatus || '-') + '</div></td>';
 3484:                 h += '<td>' + esc(entry.mobile || '-') + '</td>';
 3485:                 h += '<td>' + esc(entry.areaId || '-') + '</td>';
 3486:                 h += '<td style="max-width:360px">' + esc(entry.subscriptions.join(', ') || '-') + '</td>';
 3487:                 h += '<td>Rs ' + fmt(Number(entry.tentative || 0)) + '</td>';
 3488:                 h += '<td style="color:var(--ok)">Rs ' + fmt(Number(entry.paid || 0)) + '</td>';
 3489:                 h += '<td style="color:' + (Number(entry.pending || 0) > 0 ? 'var(--err)' : 'var(--ok)') + ';font-weight:700">Rs ' + fmt(Number(entry.pending || 0)) + '</td>';
 3490:                 h += '<td class="quick-actions"><button class="tb-btn" onclick="openQuickCustomer(\'' + safeCid + '\')">Profile</button></td>';
 3491:                 h += '</tr>';
 3492:             });
 3493:             h += '</tbody></table>';
 3494:             $('quickListBody').innerHTML = h;
 3495:             ensureResponsiveTables('quickListBody');
 3496:         }
 3497: 
 3498:         function openQuickCustomer(customerId) {
 3499:             closeQuickListModal();
 3500:             if (!customerId) return;
 3501:             openDetail(String(customerId));
 3502:         }
 3503: 
 3504:         function quickPayCustomer(customerId, amount) {
 3505:             closeQuickListModal();
 3506:             if (!customerId) return;
 3507:             openPayModal(String(customerId), Number(amount || 0));
 3508:         }
 3509: 
 3510:         function openKpiDrill(type) {
 3511:             const mode = String(type || '').toUpperCase();
 3512:             const today = new Date().toISOString().slice(0, 10);
 3513:             if (mode === 'CUSTOMERS' || mode === 'ACTIVE' || mode === 'OUTSTANDING' || mode === 'MONTH_BILL' || mode === 'MONTH_PAID') {
 3514:                 if (_s.gridData && Array.isArray(_s.gridData.customers)) {
 3515:                     showGridKpiCustomerList(mode);
 3516:                     return;
 3517:                 }
 3518:             }
 3519:             if (mode === 'CUSTOMERS') {
 3520:                 showTab('pGrid');
 3521:                 if ($('statusSel')) $('statusSel').value = '';
 3522:                 if ($('searchBox')) $('searchBox').value = '';
 3523:                 _s.page = 1;
 3524:                 loadGrid({ showLoading: false });
 3525:                 return;
 3526:             }
 3527:             if (mode === 'ACTIVE') {
 3528:                 showTab('pGrid');
 3529:                 if ($('statusSel')) $('statusSel').value = 'ACTIVE';
 3530:                 _s.page = 1;
 3531:                 loadGrid({ showLoading: false });
 3532:                 return;
 3533:             }
 3534:             if (mode === 'OVERDUE') {
 3535:                 showOverdue();
 3536:                 return;
 3537:             }
 3538:             if (mode === 'OUTSTANDING') {
 3539:                 showPendingBills();
 3540:                 return;
 3541:             }
 3542:             if (mode === 'TODAY_TOTAL') {
 3543:                 showTab('pTrack');
 3544:                 if ($('trackDate')) $('trackDate').value = today;
 3545:                 if ($('trackStatus')) $('trackStatus').value = '';
 3546:                 loadTracking();
 3547:                 return;
 3548:             }
 3549:             if (mode === 'TODAY_DONE') {
 3550:                 showTab('pTrack');
 3551:                 if ($('trackDate')) $('trackDate').value = today;
 3552:                 if ($('trackStatus')) $('trackStatus').value = 'DONE';
 3553:                 loadTracking();
 3554:                 return;
 3555:             }
 3556:             if (mode === 'MONTH_BILL') {
 3557:                 showMonthBills();
 3558:                 return;
 3559:             }
 3560:             if (mode === 'MONTH_PAID') {
 3561:                 showMonthPayments();
 3562:             }
 3563:         }
 3564:         async function showPendingBills() {
 3565:             const month = $('monthSel') ? $('monthSel').value : new Date().toISOString().slice(0, 7);
 3566:             openQuickListModal('Pending Bills - ' + month);
 3567:             try {
 3568:                 const rowsRaw = await API.getBills(month, '', '', 'UNPAID');
 3569:                 const rows = (Array.isArray(rowsRaw) ? rowsRaw : [])
 3570:                     .filter((r) => Number(r.balance || 0) > 0)
 3571:                     .sort((a, b) => Number(b.balance || 0) - Number(a.balance || 0));
 3572:                 if (!rows.length) {
 3573:                     $('quickListBody').innerHTML = '<div class="muted">No pending bills found for ' + esc(month) + '.</div>';
 3574:                     return;
 3575:                 }
 3576:                 let h = '<table><thead><tr><th>Customer</th><th>Bill Amount</th><th>Paid</th><th>Balance</th><th>Status</th><th>Actions</th></tr></thead><tbody>';
 3577:                 rows.forEach((r) => {
 3578:                     const cid = String(r.customerId || '');
 3579:                     const safeCid = cid.replace(/'/g, "\\'");
 3580:                     const bal = Number(r.balance || 0);
 3581:                     const amount = Number(r.amount || 0);
 3582:                     const paid = Number(r.paidAmount || r.paid_amount || 0);
 3583:                     h += '<tr>';
 3584:                     h += '<td><b>' + esc(r.name || cid || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(cid || '-') + '</div></td>';
 3585:                     h += '<td>Rs ' + fmt(amount) + '</td>';
 3586:                     h += '<td style="color:var(--ok)">Rs ' + fmt(paid) + '</td>';
 3587:                     h += '<td style="color:var(--err);font-weight:700">Rs ' + fmt(bal) + '</td>';
 3588:                     h += '<td>' + esc(r.status || 'UNPAID') + '</td>';
 3589:                     h += '<td class="quick-actions">';
 3590:                     h += `<button class="tb-btn" onclick="openQuickCustomer('${safeCid}')">Profile</button> `;
 3591:                     h += `<button class="tb-btn" onclick="quickPayCustomer('${safeCid}',${bal})">Pay</button>`;
 3592:                     h += '</td>';
 3593:                     h += '</tr>';
 3594:                 });
 3595:                 h += '</tbody></table>';
 3596:                 $('quickListBody').innerHTML = h;
 3597:                 ensureResponsiveTables('quickListBody');
 3598:             } catch (e) {
 3599:                 $('quickListBody').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load pending bills') + '</div>';
 3600:             }
 3601:         }
 3602: 
 3603:         async function showMonthBills() {
 3604:             const month = $('monthSel') ? $('monthSel').value : new Date().toISOString().slice(0, 7);
 3605:             openQuickListModal('Month Bills - ' + month);
 3606:             try {
 3607:                 const rowsRaw = await API.getBills(month);
 3608:                 const rows = Array.isArray(rowsRaw) ? rowsRaw : [];
 3609:                 if (!rows.length) {
 3610:                     $('quickListBody').innerHTML = '<div class="muted">No bills found for ' + esc(month) + '.</div>';
 3611:                     return;
 3612:                 }
 3613:                 let h = '<table><thead><tr><th>Customer</th><th>Bill</th><th>Paid</th><th>Balance</th><th>Status</th><th>Actions</th></tr></thead><tbody>';
 3614:                 rows.forEach((r) => {
 3615:                     const cid = String(r.customerId || '');
 3616:                     const safeCid = cid.replace(/'/g, "\\'");
 3617:                     const amount = Number(r.amount || 0);
 3618:                     const paid = Number(r.paidAmount || r.paid_amount || 0);
 3619:                     const bal = Number(r.balance || 0);
 3620:                     h += '<tr>';
 3621:                     h += '<td><b>' + esc(r.name || cid || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(cid || '-') + '</div></td>';
 3622:                     h += '<td>Rs ' + fmt(amount) + '</td>';
 3623:                     h += '<td style="color:var(--ok)">Rs ' + fmt(paid) + '</td>';
 3624:                     h += '<td style="color:' + (bal > 0 ? 'var(--err)' : 'var(--ok)') + ';font-weight:700">Rs ' + fmt(bal) + '</td>';
 3625:                     h += '<td>' + esc(r.status || '-') + '</td>';
 3626:                     h += '<td class="quick-actions">';
 3627:                     h += `<button class="tb-btn" onclick="openQuickCustomer('${safeCid}')">Profile</button>`;
 3628:                     if (bal > 0) h += ` <button class="tb-btn" onclick="quickPayCustomer('${safeCid}',${bal})">Pay</button>`;
 3629:                     h += '</td>';
 3630:                     h += '</tr>';
 3631:                 });
 3632:                 h += '</tbody></table>';
 3633:                 $('quickListBody').innerHTML = h;
 3634:                 ensureResponsiveTables('quickListBody');
 3635:             } catch (e) {
 3636:                 $('quickListBody').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load month bills') + '</div>';
 3637:             }
 3638:         }
 3639: 
 3640:         async function showMonthPayments() {
 3641:             const month = $('monthSel') ? $('monthSel').value : new Date().toISOString().slice(0, 7);
 3642:             openQuickListModal('Month Payments - ' + month);
 3643:             try {
 3644:                 const rowsRaw = await API.getPayments({ month });
 3645:                 const rows = Array.isArray(rowsRaw) ? rowsRaw : [];
 3646:                 if (!rows.length) {
 3647:                     $('quickListBody').innerHTML = '<div class="muted">No payments found for ' + esc(month) + '.</div>';
 3648:                     return;
 3649:                 }
 3650:                 let h = '<table><thead><tr><th>Customer</th><th>Amount</th><th>Method</th><th>Date</th><th>Reference/Notes</th><th>Actions</th></tr></thead><tbody>';
 3651:                 rows.forEach((r) => {
 3652:                     const cid = String(r.customerId || '');
 3653:                     const safeCid = cid.replace(/'/g, "\\'");
 3654:                     h += '<tr>';
 3655:                     h += '<td><b>' + esc(r.customerName || cid || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(cid || '-') + '</div></td>';
 3656:                     h += '<td style="color:var(--ok);font-weight:700">Rs ' + fmt(Number(r.amount || 0)) + '</td>';
 3657:                     h += '<td>' + esc(r.method || r.mode || '-') + '</td>';
 3658:                     h += '<td>' + esc(String(r.date || '').replace('T', ' ').slice(0, 19) || '-') + '</td>';
 3659:                     h += '<td style="max-width:320px">' + esc(r.notes || r.reference || '-') + '</td>';
 3660:                     h += `<td><button class="tb-btn" onclick="openQuickCustomer('${safeCid}')">Profile</button></td>`;
 3661:                     h += '</tr>';
 3662:                 });
 3663:                 h += '</tbody></table>';
 3664:                 $('quickListBody').innerHTML = h;
 3665:                 ensureResponsiveTables('quickListBody');
 3666:             } catch (e) {
 3667:                 $('quickListBody').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load month payments') + '</div>';
 3668:             }
 3669:         }
 3670: 
 3671:         async function showOverdue() {
 3672:             const overdueDays = 40;
 3673:             openQuickListModal('Overdue (' + overdueDays + '+ Days)');
 3674:             try {
 3675:                 const rowsRaw = await API.getOverdueCustomers({ minDays: overdueDays });
 3676:                 const rows = (Array.isArray(rowsRaw) ? rowsRaw : [])
 3677:                     .filter((r) => Number(r.totalDue || r.balance || 0) > 0)
 3678:                     .sort((a, b) => Number(b.totalDue || b.balance || 0) - Number(a.totalDue || a.balance || 0));
 3679:                 if (!rows.length) {
 3680:                     $('quickListBody').innerHTML = '<div class="muted">No overdue ' + overdueDays + '+ day customers found.</div>';
 3681:                     return;
 3682:                 }
 3683:                 let h = '<table><thead><tr><th>Customer</th><th>Mobile</th><th>Overdue</th><th>Months</th><th>Oldest Due (Days)</th><th>Trust</th><th>Actions</th></tr></thead><tbody>';
 3684:                 rows.forEach((r) => {
 3685:                     const cid = String(r.customerId || r.customer_id || '');
 3686:                     const safeCid = cid.replace(/'/g, "\\'");
 3687:                     const due = Number(r.totalDue || r.balance || 0);
 3688:                     h += '<tr>';
 3689:                     h += '<td><b>' + esc(r.name || cid || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(cid || '-') + '</div></td>';
 3690:                     h += '<td>' + esc(r.mobile || '-') + '</td>';
 3691:                     h += '<td style="color:var(--err);font-weight:700">Rs ' + fmt(due) + '</td>';
 3692:                     h += '<td>' + fmt(Number(r.overdueMonths || 0)) + '</td>';
 3693:                     h += '<td>' + fmt(Number(r.oldestDueDays || 0)) + '</td>';
 3694:                     h += '<td>' + (r.trustScore !== null && r.trustScore !== undefined ? (fmt(Number(r.trustScore)) + ' (' + esc(r.trustLabel || r.trustBucket || '-') + ')') : '-') + '</td>';
 3695:                     h += '<td class="quick-actions">';
 3696:                     h += '<button class="tb-btn" onclick="openQuickCustomer(\'' + safeCid + '\')">Profile</button> ';
 3697:                     h += '<button class="tb-btn" onclick="quickPayCustomer(\'' + safeCid + '\',' + due + ')">Pay</button>';
 3698:                     h += '</td>';
 3699:                     h += '</tr>';
 3700:                 });
 3701:                 h += '</tbody></table>';
 3702:                 $('quickListBody').innerHTML = h;
 3703:                 ensureResponsiveTables('quickListBody');
 3704:             } catch (e) {
 3705:                 $('quickListBody').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load overdue customers') + '</div>';
 3706:             }
 3707:         }
 3708: 
 3709:         function showRequests() {
 3710:             showTab('pRequests');
 3711:             loadRequests();
 3712:             loadMonthWorkflowStatus();
 3713:         }
 3714: 
 3715:         function getPreviousMonthString() {
 3716:             const d = new Date();
 3717:             d.setDate(1);
 3718:             d.setMonth(d.getMonth() - 1);
 3719:             return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
 3720:         }
 3721: 
 3722:         function getRequestAuditMonth() {
 3723:             const raw = String($('reqAuditMonth') ? $('reqAuditMonth').value : '').trim();
 3724:             if (/^\d{4}-\d{2}$/.test(raw)) return raw;
 3725:             const fallback = String(($('monthSel') && $('monthSel').value) || getPreviousMonthString());
 3726:             if ($('reqAuditMonth')) $('reqAuditMonth').value = fallback;
 3727:             return fallback;
 3728:         }
 3729: 
 3730:         function getMonthControlSelectedMonth() {
 3731:             const raw = String($('monthCtrlMonth') ? $('monthCtrlMonth').value : '').trim();
 3732:             if (/^\d{4}-\d{2}$/.test(raw)) return raw;
 3733:             const fallback = String(($('monthSel') && $('monthSel').value) || getPreviousMonthString());
 3734:             if ($('monthCtrlMonth')) $('monthCtrlMonth').value = fallback;
 3735:             return fallback;
 3736:         }
 3737: 
 3738:         function openMonthControlModal() {
 3739:             const defaultMonth = String(($('monthSel') && $('monthSel').value) || getPreviousMonthString());
 3740:             if ($('monthCtrlMonth')) {
 3741:                 $('monthCtrlMonth').value = defaultMonth;
 3742:             }
 3743:             if ($('monthCtrlAuditLimit') && $('reqAuditLimit')) {
 3744:                 $('monthCtrlAuditLimit').value = $('reqAuditLimit').value || '500';
 3745:             }
 3746:             if ($('monthControlModal')) $('monthControlModal').classList.add('open');
 3747:             loadMonthControlStatus();
 3748:         }
 3749: 
 3750:         function renderMonthControlStatus(status) {
 3751:             if (!$('monthCtrlStatus')) return;
 3752:             if (!status || typeof status !== 'object') {
 3753:                 $('monthCtrlStatus').innerHTML = '<span style="color:var(--warn)">No month status available</span>';
 3754:                 return;
 3755:             }
 3756:             const lockColor = status.locked ? 'var(--err)' : 'var(--ok)';
 3757:             const lockLabel = status.locked ? 'LOCKED' : 'UNLOCKED';
 3758:             const lockReason = status?.lock?.reason ? (' | ' + esc(status.lock.reason)) : '';
 3759:             const lockBy = status?.lock?.updatedBy ? (' | by ' + esc(status.lock.updatedBy)) : '';
 3760:             const lockAt = status?.lock?.updatedAt ? (' | ' + esc(String(status.lock.updatedAt).replace('T', ' ').slice(0, 19))) : '';
 3761:             let h = '';
 3762:             h += '<div class="sb"><span class="kl">Month</span><span class="kv">' + esc(status.month || '-') + '</span></div>';
 3763:             h += '<div class="sb"><span class="kl">Lock</span><span class="kv" style="color:' + lockColor + '">' + lockLabel + '</span></div>';
 3764:             h += '<div class="sb"><span class="kl">Requests</span><span class="kv">' + fmt(Number(status?.requests?.total || 0)) + ' (P:' + fmt(Number(status?.requests?.pending || 0)) + ')</span></div>';
 3765:             h += '<div class="sb"><span class="kl">Payments</span><span class="kv">' + fmt(Number(status?.payments?.total || 0)) + ' | Rs ' + fmt(Number(status?.payments?.amount || 0)) + '</span></div>';
 3766:             h += '<div class="sb"><span class="kl">Reconciliation</span><span class="kv">' + fmt(Number(status?.reconciliation?.applied || 0)) + ' | Rs ' + fmt(Number(status?.reconciliation?.amount || 0)) + '</span></div>';
 3767:             h += '<div class="sb"><span class="kl">Bills</span><span class="kv">Total ' + fmt(Number(status?.bills?.total || 0)) + ' | Closed ' + fmt(Number(status?.bills?.closed || 0)) + '</span></div>';
 3768:             h += '<div style="margin-top:8px;font-size:12px;color:var(--muted)">Lock audit: ' + lockReason + lockBy + lockAt + '</div>';
 3769:             $('monthCtrlStatus').innerHTML = h;
 3770:         }
 3771: 
 3772:         async function loadMonthControlStatus() {
 3773:             if (!$('monthCtrlStatus')) return;
 3774:             $('monthCtrlStatus').innerHTML = '<div class="ld"><div class="sp"></div> Loading month status...</div>';
 3775:             try {
 3776:                 if (!API || typeof API.getMonthWorkflowStatus !== 'function') {
 3777:                     throw new Error('Month control API is not loaded. Hard refresh (Ctrl + F5).');
 3778:                 }
 3779:                 const month = getMonthControlSelectedMonth();
 3780:                 const status = await API.getMonthWorkflowStatus(month);
 3781:                 renderMonthControlStatus(status);
 3782:             } catch (e) {
 3783:                 $('monthCtrlStatus').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load month status') + '</div>';
 3784:             }
 3785:         }
 3786: 
 3787:         async function unlockMonthManual() {
 3788:             try {
 3789:                 const month = getMonthControlSelectedMonth();
 3790:                 const reason = prompt('Reason for unlocking month', 'Manual admin unlock');
 3791:                 if (reason === null) return;
 3792:                 if (!confirm('Unlock ' + month + ' now? Admin can edit this month immediately.')) return;
 3793:                 await API.reopenMonthForAdjustments(month, reason || 'Manual admin unlock');
 3794:                 toast('Month unlocked: ' + month, 'ok');
 3795:                 if ($('reqAuditMonth')) $('reqAuditMonth').value = month;
 3796:                 await Promise.all([
 3797:                     loadMonthControlStatus(),
 3798:                     loadMonthWorkflowStatus(),
 3799:                     loadRequests()
 3800:                 ]);
 3801:             } catch (e) {
 3802:                 toast(e.message || 'Unable to unlock month', 'er');
 3803:             }
 3804:         }
 3805: 
 3806:         async function lockMonthManual() {
 3807:             try {
 3808:                 const month = getMonthControlSelectedMonth();
 3809:                 const reason = prompt('Reason for locking month', 'Manual admin lock');
 3810:                 if (reason === null) return;
 3811:                 if (!confirm('Lock ' + month + ' now? This will regenerate bills/snapshot and stop edits.')) return;
 3812:                 await API.recloseMonthAfterAdjustments(month, {
 3813:                     regenerateBills: true,
 3814:                     snapshot: true,
 3815:                     reason: reason || 'Manual admin lock'
 3816:                 });
 3817:                 toast('Month locked: ' + month, 'ok');
 3818:                 if ($('reqAuditMonth')) $('reqAuditMonth').value = month;
 3819:                 await Promise.all([
 3820:                     loadMonthControlStatus(),
 3821:                     loadMonthWorkflowStatus(),
 3822:                     loadRequests(),
 3823:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 3824:                     loadKPIs()
 3825:                 ]);
 3826:             } catch (e) {
 3827:                 toast(e.message || 'Unable to lock month', 'er');
 3828:             }
 3829:         }
 3830: 
 3831:         async function exportMonthControlCsv() {
 3832:             try {
 3833:                 const month = getMonthControlSelectedMonth();
 3834:                 const auditLimit = Number($('monthCtrlAuditLimit') ? $('monthCtrlAuditLimit').value : 500);
 3835:                 if ($('reqAuditLimit')) $('reqAuditLimit').value = String(auditLimit || 500);
 3836:                 await API.downloadMonthlyAccountabilityCsv(month, auditLimit);
 3837:                 toast('Accountability CSV exported for ' + month, 'ok');
 3838:             } catch (e) {
 3839:                 toast(e.message || 'Unable to export accountability CSV', 'er');
 3840:             }
 3841:         }
 3842: 
 3843:         function renderMonthWorkflowStatus(status) {
 3844:             if (!$('reqMonthWorkflow')) return;
 3845:             if (!status || typeof status !== 'object') {
 3846:                 $('reqMonthWorkflow').innerHTML = '<span style="color:var(--warn)">No month status available</span>';
 3847:                 return;
 3848:             }
 3849:             const lockColor = status.locked ? 'var(--err)' : 'var(--ok)';
 3850:             const lockLabel = status.locked ? 'LOCKED' : 'OPEN FOR ADJUSTMENTS';
 3851:             const lockReason = status?.lock?.reason ? (' | ' + esc(status.lock.reason)) : '';
 3852:             const lockBy = status?.lock?.updatedBy ? (' | by ' + esc(status.lock.updatedBy)) : '';
 3853:             const lockAt = status?.lock?.updatedAt ? (' | ' + esc(String(status.lock.updatedAt).replace('T', ' ').slice(0, 19))) : '';
 3854:             let h = '';
 3855:             h += '<div class="sb"><span class="kl">Month</span><span class="kv">' + esc(status.month || '-') + '</span></div>';
 3856:             h += '<div class="sb"><span class="kl">Lock</span><span class="kv" style="color:' + lockColor + '">' + lockLabel + '</span></div>';
 3857:             h += '<div class="sb"><span class="kl">Requests</span><span class="kv">' + fmt(Number(status?.requests?.total || 0)) + ' (P:' + fmt(Number(status?.requests?.pending || 0)) + ')</span></div>';
 3858:             h += '<div class="sb"><span class="kl">Payments</span><span class="kv">' + fmt(Number(status?.payments?.total || 0)) + ' | Rs ' + fmt(Number(status?.payments?.amount || 0)) + '</span></div>';
 3859:             h += '<div class="sb"><span class="kl">Reconciliation</span><span class="kv">' + fmt(Number(status?.reconciliation?.applied || 0)) + ' | Rs ' + fmt(Number(status?.reconciliation?.amount || 0)) + '</span></div>';
 3860:             h += '<div class="sb"><span class="kl">Bills</span><span class="kv">Total ' + fmt(Number(status?.bills?.total || 0)) + ' | Closed ' + fmt(Number(status?.bills?.closed || 0)) + '</span></div>';
 3861:             h += '<div style="margin-top:8px;font-size:12px;color:var(--muted)">Lock audit: ' + lockReason + lockBy + lockAt + '</div>';
 3862:             $('reqMonthWorkflow').innerHTML = h;
 3863:         }
 3864: 
 3865:         async function loadMonthWorkflowStatus() {
 3866:             if (!$('reqMonthWorkflow')) return;
 3867:             $('reqMonthWorkflow').innerHTML = '<div class="ld"><div class="sp"></div> Loading month workflow...</div>';
 3868:             try {
 3869:                 if (!API || typeof API.getMonthWorkflowStatus !== 'function') {
 3870:                     throw new Error('Month control API is not loaded. Hard refresh (Ctrl + F5).');
 3871:                 }
 3872:                 const month = getRequestAuditMonth();
 3873:                 const status = await API.getMonthWorkflowStatus(month);
 3874:                 renderMonthWorkflowStatus(status);
 3875:             } catch (e) {
 3876:                 $('reqMonthWorkflow').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load month workflow status') + '</div>';
 3877:             }
 3878:         }
 3879: 
 3880:         async function reopenMonthAdjustments() {
 3881:             try {
 3882:                 const month = getRequestAuditMonth();
 3883:                 const reason = prompt('Reason for reopening month', 'Adjustment window opened by admin');
 3884:                 if (reason === null) return;
 3885:                 if (!confirm('Reopen and unlock ' + month + ' for previous month adjustments?')) return;
 3886:                 await API.reopenMonthForAdjustments(month, reason || 'Adjustment window opened by admin');
 3887:                 toast('Month reopened: ' + month, 'ok');
 3888:                 await Promise.all([
 3889:                     loadMonthWorkflowStatus(),
 3890:                     loadRequests()
 3891:                 ]);
 3892:             } catch (e) {
 3893:                 toast(e.message || 'Unable to reopen month', 'er');
 3894:             }
 3895:         }
 3896: 
 3897:         async function recloseMonthAdjustments() {
 3898:             try {
 3899:                 const month = getRequestAuditMonth();
 3900:                 const reason = prompt('Reason for reclosing month', 'Adjustment window closed by admin');
 3901:                 if (reason === null) return;
 3902:                 if (!confirm('Reclose and lock ' + month + '? Bills and snapshot will be regenerated.')) return;
 3903:                 await API.recloseMonthAfterAdjustments(month, {
 3904:                     regenerateBills: true,
 3905:                     snapshot: true,
 3906:                     reason: reason || 'Adjustment window closed by admin'
 3907:                 });
 3908:                 toast('Month reclosed and locked: ' + month, 'ok');
 3909:                 await Promise.all([
 3910:                     loadMonthWorkflowStatus(),
 3911:                     loadRequests(),
 3912:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 3913:                     loadKPIs()
 3914:                 ]);
 3915:             } catch (e) {
 3916:                 toast(e.message || 'Unable to reclose month', 'er');
 3917:             }
 3918:         }
 3919: 
 3920:         async function exportMonthAccountabilityCsv() {
 3921:             try {
 3922:                 const month = getRequestAuditMonth();
 3923:                 const auditLimit = Number($('reqAuditLimit') ? $('reqAuditLimit').value : 500);
 3924:                 await API.downloadMonthlyAccountabilityCsv(month, auditLimit);
 3925:                 toast('Accountability CSV exported for ' + month, 'ok');
 3926:             } catch (e) {
 3927:                 toast(e.message || 'Unable to export accountability CSV', 'er');
 3928:             }
 3929:         }
 3930: 
 3931:         function openMonthlyActionsMenu() {
 3932:             if ($('monthlyActionsMonthLabel')) {
 3933:                 $('monthlyActionsMonthLabel').textContent = ($('monthSel') && $('monthSel').value) ? $('monthSel').value : '-';
 3934:             }
 3935:             if ($('monthlyActionsModal')) $('monthlyActionsModal').classList.add('open');
 3936:         }
 3937: 
 3938:         function openEmbeddedToolModal(kind) {
 3939:             const tool = String(kind || '').toLowerCase();
 3940:             const map = {
 3941:                 import: { title: 'Smart Import', url: '/smart-import.html', template: 'import' },
 3942:                 reconcile: { title: 'Reconciliation', url: '/reconciliation.html', template: 'reconcile' },
 3943:                 delivery: { title: 'Delivery List Generator', url: '/delivery.html', template: '' }
 3944:             };
 3945:             const cfg = map[tool];
 3946:             if (!cfg) return;
 3947:             if ($('embeddedToolTitle')) $('embeddedToolTitle').textContent = cfg.title;
 3948:             if ($('embeddedToolModal')) $('embeddedToolModal').setAttribute('data-tool', tool);
 3949:             if ($('embeddedToolTemplateBtn')) $('embeddedToolTemplateBtn').style.display = cfg.template ? '' : 'none';
 3950:             if ($('embeddedToolFrame')) {
 3951:                 const params = new URLSearchParams();
 3952:                 if (tool === 'delivery') {
 3953:                     const trkParams = buildTrackingShareParams(getTrackFilters());
 3954:                     trkParams.forEach((val, key) => params.set(key, val));
 3955:                 }
 3956:                 params.set('embedded', '1');
 3957:                 const join = cfg.url.includes('?') ? '&' : '?';
 3958:                 $('embeddedToolFrame').src = cfg.url + join + params.toString();
 3959:             }
 3960:             if ($('embeddedToolModal')) $('embeddedToolModal').classList.add('open');
 3961:         }
 3962: 
 3963:         function closeEmbeddedToolModal() {
 3964:             if ($('embeddedToolModal')) $('embeddedToolModal').classList.remove('open');
 3965:             if ($('embeddedToolFrame')) $('embeddedToolFrame').src = 'about:blank';
 3966:             queueLiveSync('embedded-close', 80);
 3967:         }
 3968: 
 3969:         function downloadEmbeddedToolTemplate() {
 3970:             const tool = $('embeddedToolModal') ? String($('embeddedToolModal').getAttribute('data-tool') || '') : '';
 3971:             if (tool === 'import') {
 3972:                 downloadImportTemplate('customers');
 3973:                 return;
 3974:             }
 3975:             if (tool === 'reconcile') {
 3976:                 downloadReconcileTemplate();
 3977:                 return;
 3978:             }
 3979:             toast('Template not available for this module', 'wa');
 3980:         }
 3981: 
 3982:         function doImport() {
 3983:             openEmbeddedToolModal('import');
 3984:         }
 3985: 
 3986:         function openQrBilling() {
 3987:             window.location.href = '/qr-billing.html';
 3988:         }
 3989: 
 3990:         function openReconciliation() {
 3991:             openEmbeddedToolModal('reconcile');
 3992:         }
 3993: 
 3994:         function openDeliveryGenerator() {
 3995:             showTab('pTrack');
 3996:             if ($('trackDate') && !$('trackDate').value) {
 3997:                 $('trackDate').value = new Date().toISOString().slice(0, 10);
 3998:             }
 3999:             if ($('trackArea') && $('areaSel') && $('areaSel').value) $('trackArea').value = $('areaSel').value;
 4000:             if ($('trackShift') && $('shiftSel') && $('shiftSel').value) $('trackShift').value = $('shiftSel').value;
 4001:             if ($('trackProduct') && $('productSel') && $('productSel').value) $('trackProduct').value = $('productSel').value;
 4002:             if ($('trackSearch') && $('searchBox') && $('searchBox').value) $('trackSearch').value = String($('searchBox').value || '').trim();
 4003:             loadTracking();
 4004:         }
 4005: 
 4006:         function closeActionMenu(node) {
 4007:             const wrap = node && node.closest ? node.closest('details') : null;
 4008:             if (wrap) wrap.removeAttribute('open');
 4009:         }
 4010: 
 4011:         function toggleAdvancedFilter() {
 4012:             const next = !Boolean(_s.advancedFiltersVisible);
 4013:             _s.advancedFiltersVisible = next;
 4014:             ['shiftSel', 'dboySel', 'statusSel', 'productSel'].forEach((id) => {
 4015:                 const el = $(id);
 4016:                 if (el) el.style.display = next ? '' : 'none';
 4017:             });
 4018:             toast(next ? 'Advanced filters shown' : 'Advanced filters hidden', 'in');
 4019:         }
 4020: 
 4021:         function getNotifTitle(row) {
 4022:             const data = (row && typeof row.data === 'object') ? row.data : {};
 4023:             return String(data.title || data.subject || row.type || 'Alert').trim() || 'Alert';
 4024:         }
 4025: 
 4026:         function getNotifMessage(row) {
 4027:             const data = (row && typeof row.data === 'object') ? row.data : {};
 4028:             const direct = String(data.message || data.note || data.details || '').trim();
 4029:             if (direct) return direct;
 4030:             const parts = [];
 4031:             if (row.customerId) parts.push('Customer: ' + row.customerId);
 4032:             if (row.category) parts.push('Category: ' + row.category);
 4033:             if (row.type) parts.push('Type: ' + row.type);
 4034:             return parts.join(' | ') || 'No additional details';
 4035:         }
 4036: 
 4037:         function findNotifById(alertId) {
 4038:             const id = String(alertId || '').trim();
 4039:             if (!id) return null;
 4040:             const rows = Array.isArray(_s.notifItems) ? _s.notifItems : [];
 4041:             return rows.find((r) => String(r.alertId || '').trim() === id) || null;
 4042:         }
 4043: 
 4044:         function extractNotifCustomerId(row) {
 4045:             if (!row || typeof row !== 'object') return '';
 4046:             const data = (row.data && typeof row.data === 'object') ? row.data : {};
 4047:             const candidates = [
 4048:                 row.customerId,
 4049:                 data.customerId,
 4050:                 data.customer_id,
 4051:                 data.cid,
 4052:                 data.customer
 4053:             ];
 4054:             for (const c of candidates) {
 4055:                 const v = String(c || '').trim();
 4056:                 if (v) return v;
 4057:             }
 4058:             return '';
 4059:         }
 4060: 
 4061:         function extractNotifMonth(row) {
 4062:             if (!row || typeof row !== 'object') return '';
 4063:             const data = (row.data && typeof row.data === 'object') ? row.data : {};
 4064:             const candidates = [data.month, data.billingMonth, data.billMonth];
 4065:             for (const c of candidates) {
 4066:                 const v = String(c || '').trim();
 4067:                 if (/^\d{4}-\d{2}$/.test(v)) return v;
 4068:             }
 4069:             return '';
 4070:         }
 4071: 
 4072:         function extractNotifLink(row) {
 4073:             if (!row || typeof row !== 'object') return '';
 4074:             const data = (row.data && typeof row.data === 'object') ? row.data : {};
 4075:             const candidates = [
 4076:                 data.link,
 4077:                 data.url,
 4078:                 data.href,
 4079:                 data.route,
 4080:                 data.path,
 4081:                 row.link,
 4082:                 row.url
 4083:             ];
 4084:             for (const c of candidates) {
 4085:                 const v = String(c || '').trim();
 4086:                 if (!v) continue;
 4087:                 if (/^https?:\/\//i.test(v)) return v;
 4088:                 if (v.startsWith('/')) return v;
 4089:                 if (/^[a-z0-9_\-./]+(\?.*)?(#.*)?$/i.test(v)) return v;
 4090:             }
 4091:             const msg = getNotifMessage(row);
 4092:             const match = String(msg || '').match(/https?:\/\/[^\s]+/i);
 4093:             return match ? String(match[0] || '') : '';
 4094:         }
 4095: 
 4096:         function openNotificationUrl(rawLink) {
 4097:             const link = String(rawLink || '').trim();
 4098:             if (!link) return false;
 4099:             if (/^https?:\/\//i.test(link)) {
 4100:                 window.location.href = link;
 4101:                 return true;
 4102:             }
 4103:             if (link.startsWith('/')) {
 4104:                 window.location.href = link;
 4105:                 return true;
 4106:             }
 4107:             if (/^[a-z0-9_\-./]+(\?.*)?(#.*)?$/i.test(link)) {
 4108:                 window.location.href = '/' + link.replace(/^\/+/, '');
 4109:                 return true;
 4110:             }
 4111:             return false;
 4112:         }
 4113: 
 4114:         function formatNotifTime(iso) {
 4115:             const d = new Date(String(iso || ''));
 4116:             if (Number.isNaN(d.getTime())) return '-';
 4117:             const diffMin = Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000));
 4118:             if (diffMin < 1) return 'Just now';
 4119:             if (diffMin < 60) return diffMin + 'm ago';
 4120:             const diffHour = Math.floor(diffMin / 60);
 4121:             if (diffHour < 24) return diffHour + 'h ago';
 4122:             return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
 4123:         }
 4124: 
 4125:         function renderNotifCenter(rows) {
 4126:             const list = $('notifList');
 4127:             const summary = $('notifSummary');
 4128:             const items = Array.isArray(rows) ? rows : [];
 4129:             const unread = items.filter((r) => String(r.status || '').toUpperCase() === 'UNREAD').length;
 4130: 
 4131:             if (summary) {
 4132:                 summary.textContent = items.length + ' alerts | ' + unread + ' unread';
 4133:             }
 4134:             if (!list) return;
 4135: 
 4136:             if (!items.length) {
 4137:                 list.innerHTML = '<div class="muted">No notifications available.</div>';
 4138:                 return;
 4139:             }
 4140: 
 4141:             const h = items.map((r) => {
 4142:                 const alertId = String(r.alertId || '').replace(/'/g, "\\'");
 4143:                 const isUnread = String(r.status || '').toUpperCase() === 'UNREAD';
 4144:                 return '<div class="notif-item' + (isUnread ? ' unread' : '') + '">' +
 4145:                     '<b>' + esc(getNotifTitle(r)) + '</b>' +
 4146:                     '<div class="nt">' + esc(getNotifMessage(r)) + '</div>' +
 4147:                     '<div class="nt">[' + esc(String(r.category || 'GENERAL')) + '] ' + esc(formatNotifTime(r.createdAt)) + '</div>' +
 4148:                     '<div class="notif-row-actions">' +
 4149:                     '<button class="tb-btn" onclick="openNotifContext(\'' + alertId + '\')">Open</button>' +
 4150:                     (isUnread ? '<button class="tb-btn" onclick="markNotifRead(\'' + alertId + '\')">Read</button>' : '') +
 4151:                     '<button class="tb-btn" onclick="dismissNotif(\'' + alertId + '\')">Dismiss</button>' +
 4152:                     '</div>' +
 4153:                     '</div>';
 4154:             }).join('');
 4155:             list.innerHTML = h;
 4156:         }
 4157: 
 4158:         let _notifBadgeLastMs = 0;
 4159:         const _NOTIF_BADGE_MIN_INTERVAL_MS = 30000; // 30-second minimum between DB calls
 4160:         async function refreshNotifBadge(force) {
 4161:             const now = Date.now();
 4162:             if (!force && (now - _notifBadgeLastMs) < _NOTIF_BADGE_MIN_INTERVAL_MS) return;
 4163:             _notifBadgeLastMs = now;
 4164:             try {
 4165:                 const out = await API.getUnreadAlertCount();
 4166:                 const unread = Number(out?.count || 0);
 4167:                 if ($('nBdg')) {
 4168:                     $('nBdg').textContent = unread > 99 ? '99+' : String(unread);
 4169:                     $('nBdg').style.display = unread > 0 ? 'inline-block' : 'none';
 4170:                 }
 4171:             } catch (_e) {
 4172:                 if ($('nBdg')) $('nBdg').style.display = 'none';
 4173:             }
 4174:         }
 4175: 
 4176:         async function loadNotifCenter(options = {}) {
 4177:             const force = !!options.force;
 4178:             const now = Date.now();
 4179:             if (!force && Array.isArray(_s.notifItems) && _s.notifItems.length && (now - Number(_s.notifLastLoadAt || 0) < 15000)) {
 4180:                 renderNotifCenter(_s.notifItems);
 4181:                 return;
 4182:             }
 4183:             if ($('notifList')) $('notifList').innerHTML = '<div class="ld"><div class="sp"></div> Loading notifications...</div>';
 4184:             try {
 4185:                 const limit = Number(options.limit || 40);
 4186:                 const rows = await API.getMyAlerts(Number.isFinite(limit) ? limit : 40);
 4187:                 _s.notifItems = Array.isArray(rows) ? rows : [];
 4188:                 _s.notifLastLoadAt = Date.now();
 4189:                 renderNotifCenter(_s.notifItems);
 4190:             } catch (e) {
 4191:                 if ($('notifList')) $('notifList').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load notifications') + '</div>';
 4192:             } finally {
 4193:                 refreshNotifBadge();
 4194:             }
 4195:         }
 4196: 
 4197:         async function refreshNotifCenter() {
 4198:             await loadNotifCenter({ force: true });
 4199:         }
 4200: 
 4201:         function openAlertsCenterPage() {
 4202:             window.location.href = '/alerts.html';
 4203:         }
 4204: 
 4205:         function closeNotifCenter() {
 4206:             const panel = $('notifPanel');
 4207:             if (!panel) return;
 4208:             panel.classList.remove('open');
 4209:             _s.notifOpen = false;
 4210:         }
 4211: 
 4212:         async function toggleNotifCenter(evt) {
 4213:             if (evt && evt.stopPropagation) evt.stopPropagation();
 4214:             const panel = $('notifPanel');
 4215:             if (!panel) return;
 4216:             const nextOpen = !panel.classList.contains('open');
 4217:             if (!nextOpen) {
 4218:                 closeNotifCenter();
 4219:                 return;
 4220:             }
 4221:             panel.classList.add('open');
 4222:             _s.notifOpen = true;
 4223:             await loadNotifCenter({ force: true });
 4224:         }
 4225: 
 4226:         async function markNotifRead(alertId) {
 4227:             const id = String(alertId || '').trim();
 4228:             if (!id) return;
 4229:             try {
 4230:                 await API.markAlertRead(id);
 4231:                 _s.notifItems = (_s.notifItems || []).map((r) => String(r.alertId || '') === id ? { ...r, status: 'READ' } : r);
 4232:                 renderNotifCenter(_s.notifItems);
 4233:                 refreshNotifBadge();
 4234:             } catch (e) {
 4235:                 toast(e.message || 'Unable to mark as read', 'er');
 4236:             }
 4237:         }
 4238: 
 4239:         async function markNotifReadSilent(alertId) {
 4240:             const id = String(alertId || '').trim();
 4241:             if (!id) return;
 4242:             const row = findNotifById(id);
 4243:             const isUnread = String(row?.status || '').toUpperCase() === 'UNREAD';
 4244:             if (!isUnread) return;
 4245:             try {
 4246:                 await API.markAlertRead(id);
 4247:             } catch (_e) {
 4248:                 // Continue navigation even if read call fails.
 4249:             }
 4250:             _s.notifItems = (_s.notifItems || []).map((r) => String(r.alertId || '') === id ? { ...r, status: 'READ' } : r);
 4251:             renderNotifCenter(_s.notifItems);
 4252:             refreshNotifBadge();
 4253:         }
 4254: 
 4255:         async function dismissNotif(alertId) {
 4256:             const id = String(alertId || '').trim();
 4257:             if (!id) return;
 4258:             try {
 4259:                 await API.dismissAlert(id);
 4260:                 _s.notifItems = (_s.notifItems || []).filter((r) => String(r.alertId || '') !== id);
 4261:                 renderNotifCenter(_s.notifItems);
 4262:                 refreshNotifBadge();
 4263:             } catch (e) {
 4264:                 toast(e.message || 'Unable to dismiss notification', 'er');
 4265:             }
 4266:         }
 4267: 
 4268:         async function markAllNotifRead() {
 4269:             const unread = (_s.notifItems || []).filter((r) => String(r.status || '').toUpperCase() === 'UNREAD');
 4270:             if (!unread.length) {
 4271:                 toast('No unread notifications', 'in');
 4272:                 return;
 4273:             }
 4274:             try {
 4275:                 await Promise.all(unread.map((r) => API.markAlertRead(r.alertId)));
 4276:                 _s.notifItems = (_s.notifItems || []).map((r) => ({ ...r, status: 'READ' }));
 4277:                 renderNotifCenter(_s.notifItems);
 4278:                 refreshNotifBadge();
 4279:                 toast('All notifications marked read', 'ok');
 4280:             } catch (e) {
 4281:                 toast(e.message || 'Unable to mark all as read', 'er');
 4282:             }
 4283:         }
 4284: 
 4285:         async function openNotifContext(alertId) {
 4286:             const id = String(alertId || '').trim();
 4287:             if (!id) return;
 4288:             const row = findNotifById(id);
 4289:             if (!row) {
 4290:                 toast('Notification context not found', 'wa');
 4291:                 return;
 4292:             }
 4293: 
 4294:             await markNotifReadSilent(id);
 4295: 
 4296:             const directLink = extractNotifLink(row);
 4297:             if (openNotificationUrl(directLink)) {
 4298:                 closeNotifCenter();
 4299:                 return;
 4300:             }
 4301: 
 4302:             const data = (row.data && typeof row.data === 'object') ? row.data : {};
 4303:             const type = String(row.type || data.type || '').toUpperCase();
 4304:             const category = String(row.category || data.category || '').toUpperCase();
 4305:             const customerId = extractNotifCustomerId(row);
 4306:             const month = extractNotifMonth(row);
 4307:             const alertDate = String(data.date || '').trim();
 4308:             const alertUser = String(data.user || data.deliveryUserId || '').trim();
 4309: 
 4310:             if (month && $('monthSel')) {
 4311:                 $('monthSel').value = month;
 4312:             }
 4313: 
 4314:             closeNotifCenter();
 4315: 
 4316:             if (customerId) {
 4317:                 showTab('pGrid');
 4318:                 if ($('searchBox')) $('searchBox').value = customerId;
 4319:                 await Promise.all([
 4320:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 4321:                     loadKPIs()
 4322:                 ]);
 4323:                 await openDetail(customerId, {
 4324:                     focusCalendar: category === 'OPERATIONAL' || type === 'CONSECUTIVE_MISS'
 4325:                 });
 4326:                 return;
 4327:             }
 4328: 
 4329:             if (type === 'NEW_REQUEST' || category === 'REQUEST' || category === 'ADMIN') {
 4330:                 showRequests();
 4331:                 return;
 4332:             }
 4333: 
 4334:             if (type === 'DELIVERY_DELAYED' || category === 'OPERATIONAL') {
 4335:                 showTab('pTrack');
 4336:                 if (alertDate && $('trackDate')) $('trackDate').value = alertDate;
 4337:                 if (alertUser && $('trackUser')) {
 4338:                     const hasOption = Array.from($('trackUser').options || []).some((o) => String(o.value || '').toLowerCase() === alertUser.toLowerCase());
 4339:                     if (hasOption) $('trackUser').value = alertUser;
 4340:                 }
 4341:                 loadTracking();
 4342:                 return;
 4343:             }
 4344: 
 4345:             if (type === 'LOW_STOCK' || category === 'SUPPLY') {
 4346:                 showTab('pProducts');
 4347:                 loadProducts();
 4348:                 return;
 4349:             }
 4350: 
 4351:             if (category === 'ANALYTICS' || type === 'SUMMARY') {
 4352:                 showTab('pMonitor');
 4353:                 loadMonitor();
 4354:                 return;
 4355:             }
 4356: 
 4357:             showTab('pGrid');
 4358:             await Promise.all([
 4359:                 loadGrid({ showLoading: false, refreshKPIs: false }),
 4360:                 loadKPIs()
 4361:             ]);
 4362:         }
 4363: 
 4364:         function updateLiveSyncState(text, ok) {
 4365:             if (!$('liveSyncState')) return;
 4366:             $('liveSyncState').textContent = String(text || 'Live: --');
 4367:             $('liveSyncState').style.color = ok === false ? 'var(--err)' : '#8fb8ff';
 4368:         }
 4369: 
 4370:         function isTypingInForm() {
 4371:             const active = document.activeElement;
 4372:             if (!active) return false;
 4373:             const tag = String(active.tagName || '').toUpperCase();
 4374:             return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable;
 4375:         }
 4376: 
 4377:         function currentVisiblePanelId() {
 4378:             const panel = document.querySelector('.panel.show');
 4379:             return panel ? String(panel.id || '') : '';
 4380:         }
 4381: 
 4382:         function hasOpenEditingModal() {
 4383:             const openModal = document.querySelector('.modal-bg.open');
 4384:             return !!openModal;
 4385:         }
 4386: 
 4387:         function queueLiveSync(reason = 'queued', delayMs = 120) {
 4388:             const wait = Math.max(0, Number(delayMs) || 0);
 4389:             if (_s.liveSyncKickTimer) clearTimeout(_s.liveSyncKickTimer);
 4390:             _s.liveSyncKickTimer = setTimeout(() => {
 4391:                 _s.liveSyncKickTimer = null;
 4392:                 runLiveSyncTick(reason);
 4393:             }, wait);
 4394:         }
 4395: 
 4396:         async function runLiveSyncTick(reason = 'auto') {
 4397:             if (_s.liveSyncInFlight) return;
 4398:             if (document.hidden) return;
 4399:             if (!navigator.onLine) {
 4400:                 updateLiveSyncState('Live: Offline', false);
 4401:                 return;
 4402:             }
 4403:             const typing = isTypingInForm();
 4404:             const modalOpen = hasOpenEditingModal();
 4405:             const editingActive = Boolean(_editing) || Boolean(_s.detailEditMode) || typing || modalOpen;
 4406:             if (editingActive) {
 4407:                 updateLiveSyncState('Live: Paused (editing)', true);
 4408:                 return;
 4409:             }
 4410: 
 4411:             _s.liveSyncInFlight = true;
 4412:             try {
 4413:                 const isInterval = reason === 'interval';
 4414:                 const panelId = currentVisiblePanelId();
 4415:                 const forceFresh = reason === 'mutation' || reason === 'storage' || reason === 'modal-close' || reason === 'embedded-close';
 4416:                 const allowPanelReload = !isInterval || forceFresh;
 4417:                 if (!isInterval) updateLiveSyncState('Live: Syncing...', true);
 4418:                 const jobs = [refreshNotifBadge(), refreshRequestBadges()];
 4419: 
 4420:                 if (panelId === 'pGrid') {
 4421:                     if (allowPanelReload) jobs.push(loadGrid({ showLoading: false, refreshKPIs: false, noCache: forceFresh }));
 4422:                     jobs.push(loadKPIs(forceFresh ? { noCache: true } : {}));
 4423:                     if (allowPanelReload) jobs.push(loadMonthWorkflowStatus());
 4424:                 } else if (panelId === 'pMonitor') {
 4425:                     if (allowPanelReload) jobs.push(loadMonitor());
 4426:                     jobs.push(loadKPIs(forceFresh ? { noCache: true } : {}));
 4427:                 } else if (panelId === 'pRequests') {
 4428:                     if (allowPanelReload) {
 4429:                         jobs.push(loadRequests());
 4430:                         jobs.push(loadMonthWorkflowStatus());
 4431:                     }
 4432:                 } else if (panelId === 'pTrack') {
 4433:                     // Keep Track UI stable while user is filtering/actioning.
 4434:                     // Auto-interval refresh causes visible filter flicker and detail collapse.
 4435:                     if (allowPanelReload) {
 4436:                         jobs.push(loadTracking());
 4437:                     }
 4438:                 } else if (panelId === 'pAnalytics' && !typing && allowPanelReload) {
 4439:                     jobs.push(loadAnalytics());
 4440:                 } else if (panelId === 'pCommission' && !typing && allowPanelReload) {
 4441:                     jobs.push(loadCommissionSummary());
 4442:                 } else if (panelId === 'pSettings' && !typing && allowPanelReload) {
 4443:                     jobs.push(loadCfg());
 4444:                 } else if (panelId === 'pAreas' && !typing && allowPanelReload) {
 4445:                     jobs.push(loadAreas());
 4446:                 } else if (panelId === 'pProducts' && !typing && allowPanelReload) {
 4447:                     jobs.push(loadProducts());
 4448:                 } else if (panelId === 'pUsers' && !typing && allowPanelReload) {
 4449:                     jobs.push(loadUsers());
 4450:                 }
 4451: 
 4452:                 const detailOpen = $('custDetailModal') && $('custDetailModal').classList.contains('open');
 4453:                 if (detailOpen && _s.openDetailCid && !typing && allowPanelReload) {
 4454:                     jobs.push(openDetail(_s.openDetailCid, { background: true }));
 4455:                 }
 4456: 
 4457:                 await Promise.allSettled(jobs);
 4458:                 updateLiveSyncState('Live: On', true);
 4459:             } catch (_e) {
 4460:                 updateLiveSyncState('Live: Error', false);
 4461:             } finally {
 4462:                 _s.liveSyncInFlight = false;
 4463:             }
 4464:         }
 4465: 
 4466:         function getLiveSyncStartDelayMs() {
 4467:             const raw = Number(window.LIVE_SYNC_START_DELAY_MS);
 4468:             if (Number.isFinite(raw)) return Math.max(0, Math.round(raw));
 4469:             return 20000; // Default 20s head-start ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â was 8s; lets the init Promise.all(grid+KPIs) complete before sync adds more requests
 4470:         }
 4471: 
 4472:         function startLiveSync() {
 4473:             if (_s.liveSyncTimer) clearInterval(_s.liveSyncTimer);
 4474:             if (_s.liveSyncStartTimer) {
 4475:                 clearTimeout(_s.liveSyncStartTimer);
 4476:                 _s.liveSyncStartTimer = null;
 4477:             }
 4478:             _s.liveSyncTimer = setInterval(() => {
 4479:                 runLiveSyncTick('interval');
 4480:             }, Number(_s.liveSyncMs || 12000));
 4481: 
 4482:             const startDelayMs = getLiveSyncStartDelayMs();
 4483:             if (startDelayMs <= 0) {
 4484:                 runLiveSyncTick('start');
 4485:                 return;
 4486:             }
 4487:             updateLiveSyncState('Live: Warming up...', true);
 4488:             _s.liveSyncStartTimer = setTimeout(() => {
 4489:                 _s.liveSyncStartTimer = null;
 4490:                 runLiveSyncTick('start-delay');
 4491:             }, startDelayMs);
 4492:         }
 4493: 
 4494:         function stopLiveSync() {
 4495:             if (_s.liveSyncTimer) {
 4496:                 clearInterval(_s.liveSyncTimer);
 4497:                 _s.liveSyncTimer = null;
 4498:             }
 4499:             if (_s.liveSyncStartTimer) {
 4500:                 clearTimeout(_s.liveSyncStartTimer);
 4501:                 _s.liveSyncStartTimer = null;
 4502:             }
 4503:             if (_s.liveSyncKickTimer) {
 4504:                 clearTimeout(_s.liveSyncKickTimer);
 4505:                 _s.liveSyncKickTimer = null;
 4506:             }
 4507:         }
 4508: 
 4509:         async function refreshRequestBadges() {
 4510:             try {
 4511:                 const c = await API.getPendingRequestCounts();
 4512:                 const total = Number(c?.total || 0);
 4513:                 if ($('reqBadge')) {
 4514:                     $('reqBadge').textContent = total;
 4515:                     $('reqBadge').style.display = total > 0 ? 'inline-block' : 'none';
 4516:                 }
 4517:                 if ($('badgeReq')) $('badgeReq').textContent = total;
 4518:             } catch (_e) {
 4519:                 // keep UI quiet if counts endpoint is unavailable
 4520:             }
 4521:         }
 4522: 
 4523:         async function approveReq(requestId) {
 4524:             try {
 4525:                 await API.approveRequest(requestId);
 4526:                 toast('Request approved', 'ok');
 4527:                 await Promise.all([
 4528:                     loadRequests(),
 4529:                     loadMonthWorkflowStatus(),
 4530:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 4531:                     loadKPIs()
 4532:                 ]);
 4533:             } catch (e) {
 4534:                 toast(e.message || 'Unable to approve request', 'er');
 4535:             }
 4536:         }
 4537: 
 4538:         async function rejectReq(requestId) {
 4539:             const reason = prompt('Rejection reason', 'Rejected by admin');
 4540:             if (reason === null) return;
 4541:             try {
 4542:                 await API.rejectRequest(requestId, reason || 'Rejected by admin');
 4543:                 toast('Request rejected', 'ok');
 4544:                 await Promise.all([
 4545:                     loadRequests(),
 4546:                     loadMonthWorkflowStatus(),
 4547:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 4548:                     loadKPIs()
 4549:                 ]);
 4550:             } catch (e) {
 4551:                 toast(e.message || 'Unable to reject request', 'er');
 4552:             }
 4553:         }
 4554: 
 4555:         function reqQuickSelectedSubId() {
 4556:             const fromSelect = String($('reqQuickSubId') ? $('reqQuickSubId').value : '').trim();
 4557:             if (fromSelect) return fromSelect;
 4558:             return String(_s.reqQuickSubId || '').trim();
 4559:         }
 4560: 
 4561:         async function loadReqQuickCustomer() {
 4562:             const cid = String($('reqQuickCustomerId') ? $('reqQuickCustomerId').value : '').trim();
 4563:             if (!cid) {
 4564:                 toast('Customer ID is required', 'er');
 4565:                 return;
 4566:             }
 4567:             try {
 4568:                 const customer = await API.getCustomerDetail(cid);
 4569:                 const subs = Array.isArray(customer?.subscriptions) ? customer.subscriptions : [];
 4570:                 let opts = '<option value="">Select subscription</option>';
 4571:                 subs.forEach((s) => {
 4572:                     const subId = String(s.subId || s.id || '').trim();
 4573:                     if (!subId) return;
 4574:                     const qty = Number(s.defaultQty ?? s.qty ?? 0);
 4575:                     opts += '<option value="' + esc(subId) + '">' + esc((s.productName || s.productId || subId) + ' | Qty ' + qty + ' | ' + (s.status || 'ACTIVE')) + '</option>';
 4576:                 });
 4577:                 if ($('reqQuickSubId')) $('reqQuickSubId').innerHTML = opts;
 4578:                 _s.reqQuickSubId = subs.length ? String(subs[0].subId || subs[0].id || '') : '';
 4579:                 if ($('reqQuickSubId') && _s.reqQuickSubId) $('reqQuickSubId').value = _s.reqQuickSubId;
 4580:                 if ($('reqQuickMeta')) {
 4581:                     $('reqQuickMeta').innerHTML =
 4582:                         '<b>' + esc(customer.name || cid) + '</b> | Primary: ' + esc(customer.mobile || '-') +
 4583:                         ' | Status: ' + esc(customer.status || '-') +
 4584:                         ' | Active Subscriptions: ' + fmt(subs.length);
 4585:                 }
 4586:                 toast('Customer loaded', 'ok');
 4587:             } catch (e) {
 4588:                 if ($('reqQuickMeta')) $('reqQuickMeta').innerHTML = '<span style="color:var(--err)">' + esc(e.message || 'Unable to load customer') + '</span>';
 4589:                 toast(e.message || 'Unable to load customer', 'er');
 4590:             }
 4591:         }
 4592: 
 4593:         async function reqQuickRecordPayment() {
 4594:             const cid = String($('reqQuickCustomerId') ? $('reqQuickCustomerId').value : '').trim();
 4595:             const amount = Number($('reqQuickAmount') ? $('reqQuickAmount').value : 0);
 4596:             const note = String($('reqQuickNote') ? $('reqQuickNote').value : '').trim();
 4597:             if (!cid || !Number.isFinite(amount) || amount <= 0) {
 4598:                 toast('Customer ID and valid amount are required', 'er');
 4599:                 return;
 4600:             }
 4601:             try {
 4602:                 await API.recordPayment({
 4603:                     customerId: cid,
 4604:                     amount,
 4605:                     method: 'ADMIN_PANEL',
 4606:                     notes: note || 'Global action from Requests tab'
 4607:                 });
 4608:                 toast('Payment recorded', 'ok');
 4609:                 await Promise.all([
 4610:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 4611:                     loadKPIs(),
 4612:                     loadReqQuickCustomer()
 4613:                 ]);
 4614:             } catch (e) {
 4615:                 toast(e.message || 'Unable to record payment', 'er');
 4616:             }
 4617:         }
 4618: 
 4619:         async function reqQuickChangeQty() {
 4620:             const subId = reqQuickSelectedSubId();
 4621:             const qty = Number($('reqQuickQty') ? $('reqQuickQty').value : 0);
 4622:             if (!subId || !Number.isFinite(qty) || qty < 0) {
 4623:                 toast('Subscription and valid qty are required', 'er');
 4624:                 return;
 4625:             }
 4626:             try {
 4627:                 const out = await API.updateSubscription(subId, { defaultQty: qty });
 4628:                 if (out && out.pendingApproval) toast('Qty change request queued for approval', 'in');
 4629:                 else toast('Quantity updated', 'ok');
 4630:                 await Promise.all([
 4631:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 4632:                     loadKPIs(),
 4633:                     loadReqQuickCustomer()
 4634:                 ]);
 4635:             } catch (e) {
 4636:                 toast(e.message || 'Unable to update quantity', 'er');
 4637:             }
 4638:         }
 4639: 
 4640:         async function reqQuickSetStatus(status) {
 4641:             const subId = reqQuickSelectedSubId();
 4642:             const note = String($('reqQuickNote') ? $('reqQuickNote').value : '').trim();
 4643:             if (!subId) {
 4644:                 toast('Select a subscription first', 'er');
 4645:                 return;
 4646:             }
 4647:             try {
 4648:                 const out = await API.changeSubscriptionStatus(subId, String(status || 'ACTIVE').toUpperCase(), note || 'Global action from Requests tab');
 4649:                 if (out && out.pendingApproval) toast('Status change queued for approval', 'in');
 4650:                 else toast('Subscription status updated', 'ok');
 4651:                 await Promise.all([
 4652:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 4653:                     loadKPIs(),
 4654:                     loadReqQuickCustomer()
 4655:                 ]);
 4656:             } catch (e) {
 4657:                 toast(e.message || 'Unable to update status', 'er');
 4658:             }
 4659:         }
 4660: 
 4661:         function reqQuickOpenProfile() {
 4662:             const cid = String($('reqQuickCustomerId') ? $('reqQuickCustomerId').value : '').trim();
 4663:             if (!cid) {
 4664:                 toast('Customer ID is required', 'er');
 4665:                 return;
 4666:             }
 4667:             openDetail(cid);
 4668:         }
 4669: 
 4670:         async function loadRequests() {
 4671:             if (!$('reqList')) return;
 4672:             $('reqList').innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
 4673:             try {
 4674:                 const params = {
 4675:                     status: $('reqStatus') ? $('reqStatus').value : 'PENDING',
 4676:                     type: $('reqType') ? $('reqType').value : '',
 4677:                     productId: $('reqProduct') ? $('reqProduct').value : '',
 4678:                     deliveryUserId: $('reqDeliveryFilter') ? $('reqDeliveryFilter').value : '',
 4679:                     marketingBy: $('reqMarketingFilter') ? $('reqMarketingFilter').value : '',
 4680:                     customerId: $('reqCustomerId') ? String($('reqCustomerId').value || '').trim() : '',
 4681:                     search: $('reqSearch') ? String($('reqSearch').value || '').trim() : ''
 4682:                 };
 4683:                 const out = await API.listPendingRequests(params);
 4684:                 const rows = Array.isArray(out) ? out : (Array.isArray(out?.requests) ? out.requests : []);
 4685:                 await refreshRequestBadges();
 4686:                 if (!rows.length) {
 4687:                     $('reqList').innerHTML = '<div class="muted">No requests for selected filters</div>';
 4688:                     return;
 4689:                 }
 4690: 
 4691:                 const isAdmin = String(_s.role || '').toUpperCase() === 'ADMIN';
 4692:                 let h = '<table><thead><tr><th>Request ID</th><th>Type</th><th>Status</th><th>Customer</th><th>Product</th><th>Delivery</th><th>Marketing</th><th>Area</th><th>Created</th><th>By</th><th>Note</th><th>Source</th><th>Actions</th></tr></thead><tbody>';
 4693:                 rows.forEach((r) => {
 4694:                     const requestId = String(r.requestId || r.id || '');
 4695:                     const safeId = requestId.replace(/'/g, "\\'");
 4696:                     h += '<tr>';
 4697:                     h += '<td>' + esc(requestId || '-') + '</td>';
 4698:                     h += '<td>' + esc(r.type || '-') + '</td>';
 4699:                     h += '<td>' + esc(r.status || '-') + '</td>';
 4700:                     h += '<td><b>' + esc(r.customerName || r.customerId || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(r.customerId || '-') + '</div></td>';
 4701:                     h += '<td>' + esc(r.productId || '-') + '</td>';
 4702:                     h += '<td>' + esc(r.deliveryUserId || '-') + '</td>';
 4703:                     h += '<td>' + esc(r.marketingBy || '-') + '</td>';
 4704:                     h += '<td>' + esc(r.areaId || '-') + '</td>';
 4705:                     h += '<td>' + esc(String(r.createdAt || '').replace('T', ' ').slice(0, 19)) + '</td>';
 4706:                     h += '<td>' + esc(r.createdBy || '-') + '</td>';
 4707:                     h += '<td style="max-width:280px">' + esc(r.note || r.details || '-') + '</td>';
 4708:                     h += '<td>' + esc(r.source || '-') + '</td>';
 4709:                     if (isAdmin) {
 4710:                         h += '<td><button class="btn bp" style="padding:4px 8px" onclick="approveReq(\'' + safeId + '\')">Approve</button> ';
 4711:                         h += '<button class="btn bm" style="padding:4px 8px" onclick="rejectReq(\'' + safeId + '\')">Reject</button></td>';
 4712:                     } else {
 4713:                         h += '<td><span style="color:var(--muted)">View only</span></td>';
 4714:                     }
 4715:                     h += '</tr>';
 4716:                 });
 4717:                 h += '</tbody></table>';
 4718:                 $('reqList').innerHTML = h;
 4719:                 ensureResponsiveTables('reqList');
 4720:             } catch (e) {
 4721:                 $('reqList').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load requests') + '</div>';
 4722:             }
 4723:         }
 4724: 
 4725:         /* --- SUBSCRIPTION CALENDAR --- */
 4726:         function buildCalProductMeta(p) {
 4727:             const parts = [];
 4728:             parts.push((p.productName || 'Product') + ' (' + (p.shift || 'MORNING') + ')');
 4729:             parts.push('Status: ' + (p.status || 'N/A'));
 4730:             parts.push('Expected: ' + Number(p.expectedQty || 0));
 4731:             if (p.actualQty !== null && p.actualQty !== undefined) parts.push('Actual: ' + Number(p.actualQty || 0));
 4732:             if (p.hasOverride) {
 4733:                 parts.push('Override: ' + (p.overrideType || 'QTY_CHANGE'));
 4734:                 if (p.overrideReason) parts.push('Reason: ' + p.overrideReason);
 4735:             }
 4736:             return parts.join(' | ');
 4737:         }
 4738: 
 4739:         function getCalChipDisplay(p) {
 4740:             const status = String(p.status || '').toUpperCase();
 4741:             let chipClass = 'status-pending';
 4742:             let labelPrefix = 'QTY';
 4743:             let dayClass = 'state-pending';
 4744: 
 4745:             if (status === 'DONE') {
 4746:                 chipClass = 'status-done';
 4747:                 labelPrefix = 'DONE';
 4748:                 dayClass = 'state-done';
 4749:             } else if (status === 'SKIPPED' || status === 'SKIPPED_OV') {
 4750:                 chipClass = 'status-skipped';
 4751:                 labelPrefix = 'SKIP';
 4752:                 dayClass = 'state-skipped';
 4753:             } else if (status === 'PAUSED') {
 4754:                 chipClass = 'status-paused';
 4755:                 labelPrefix = 'PAUSE';
 4756:                 dayClass = 'state-paused';
 4757:             } else if (status === 'OVERRIDE' || p.hasOverride) {
 4758:                 chipClass = 'status-override';
 4759:                 labelPrefix = 'OVR';
 4760:                 dayClass = 'state-override';
 4761:             } else if (status === 'MISSED') {
 4762:                 chipClass = 'status-missed';
 4763:                 labelPrefix = 'MISSED';
 4764:                 dayClass = 'state-missed';
 4765:             }
 4766: 
 4767:             return {
 4768:                 chipClass,
 4769:                 dayClass,
 4770:                 valueText: String(Number(p.expectedQty || 0)),
 4771:                 strike: status === 'SKIPPED' || status === 'SKIPPED_OV',
 4772:                 labelPrefix
 4773:             };
 4774:         }
 4775: 
 4776:         function openDayOverride(payloadEncoded) {
 4777:             try {
 4778:                 const payload = JSON.parse(decodeURIComponent(payloadEncoded));
 4779:                 _s.overrideCtx = payload;
 4780:                 $('dayOverrideModal').classList.add('open');
 4781:                 $('ovTitle').textContent = 'Day Override - ' + (payload.date || '');
 4782:                 $('ovMeta').innerHTML =
 4783:                     '<b>' + esc(payload.productName || payload.productId || '') + '</b> | Sub: ' + esc(payload.subId || '-') +
 4784:                     ' | Status: ' + esc(payload.status || '-') +
 4785:                     (payload.hasOverride ? ' | Existing: <b>' + esc(payload.overrideType || 'QTY_CHANGE') + '</b>' : '');
 4786: 
 4787:                 const defaultAction = payload.hasOverride && (payload.overrideType === 'SKIP' || payload.overrideType === 'PAUSE')
 4788:                     ? payload.overrideType
 4789:                     : 'QTY_CHANGE';
 4790:                 $('ovAction').value = defaultAction;
 4791:                 $('ovQty').value = Number(payload.expectedQty || 0);
 4792:                 $('ovReason').value = payload.overrideReason || '';
 4793:                 $('ovMsg').innerHTML = '';
 4794:                 $('ovImpact').innerHTML = '';
 4795:                 onOverrideActionChange();
 4796:             } catch (_e) {
 4797:                 toast('Could not open override editor', 'er');
 4798:             }
 4799:         }
 4800: 
 4801:         async function onOverrideActionChange() {
 4802:             const action = $('ovAction').value;
 4803:             $('ovQtyWrap').style.display = action === 'QTY_CHANGE' ? '' : 'none';
 4804:             $('ovReason').placeholder = action === 'QTY_CHANGE'
 4805:                 ? 'Optional reason for qty change'
 4806:                 : 'Reason (recommended)';
 4807:             await previewDayOverrideImpact();
 4808:         }
 4809: 
 4810:         async function previewDayOverrideImpact() {
 4811:             if (!_s.overrideCtx) return;
 4812:             const ctx = _s.overrideCtx;
 4813:             const action = $('ovAction').value;
 4814:             const qtyVal = Number($('ovQty').value);
 4815:             if (action === 'QTY_CHANGE' && !Number.isFinite(qtyVal)) {
 4816:                 $('ovImpact').innerHTML = '<span style="color:var(--warn)">Enter valid qty to preview impact</span>';
 4817:                 return;
 4818:             }
 4819:             if (action === 'CLEAR_OVERRIDE') {
 4820:                 $('ovImpact').innerHTML = '';
 4821:                 return;
 4822:             }
 4823: 
 4824:             $('ovImpact').innerHTML = '<span style="color:var(--muted)">Computing cost impact...</span>';
 4825:             try {
 4826:                 const impact = await API.computeCostImpact(ctx.subId, {
 4827:                     action,
 4828:                     dates: [ctx.date],
 4829:                     newQty: action === 'QTY_CHANGE' ? qtyVal : undefined
 4830:                 });
 4831:                 const delta = Number(impact.costImpact || 0);
 4832:                 const color = delta < 0 ? 'var(--ok)' : (delta > 0 ? 'var(--err)' : 'var(--muted)');
 4833:                 const sign = delta > 0 ? '+' : '';
 4834:                 $('ovImpact').innerHTML = '<span style="color:' + color + '">Estimated bill impact: ' + sign + Math.round(delta * 100) / 100 + '</span>';
 4835:             } catch (_e) {
 4836:                 $('ovImpact').innerHTML = '<span style="color:var(--warn)">Cost impact unavailable</span>';
 4837:             }
 4838:         }
 4839: 
 4840:         function closeDayOverride() {
 4841:             $('dayOverrideModal').classList.remove('open');
 4842:             _s.overrideCtx = null;
 4843:             if ($('ovMsg')) $('ovMsg').innerHTML = '';
 4844:             if ($('ovImpact')) $('ovImpact').innerHTML = '';
 4845:         }
 4846: 
 4847:         function openPauseOptionsFromOverride() {
 4848:             if (!_s.overrideCtx) return;
 4849:             openPauseOptions(_s.overrideCtx.subId, _s.overrideCtx.date);
 4850:         }
 4851: 
 4852:         function openPauseOptions(subId, dateStr) {
 4853:             const safeDate = String(dateStr || new Date().toISOString().slice(0, 10));
 4854:             _s.pauseCtx = { subId: String(subId || ''), date: safeDate };
 4855:             $('pauseOptionsModal').classList.add('open');
 4856:             $('pauseTitle').textContent = 'Pause Options - ' + safeDate;
 4857:             $('pauseMeta').innerHTML = 'Sub: <b>' + esc(String(subId || '-')) + '</b>';
 4858:             $('poStartDate').value = safeDate;
 4859:             $('poEndDate').value = safeDate;
 4860:             $('poReason').value = $('ovReason').value || '';
 4861:             $('poMsg').innerHTML = '';
 4862:         }
 4863: 
 4864:         function closePauseOptions() {
 4865:             $('pauseOptionsModal').classList.remove('open');
 4866:             _s.pauseCtx = null;
 4867:             if ($('poMsg')) $('poMsg').innerHTML = '';
 4868:         }
 4869: 
 4870:         async function refreshCalendarAfterPauseAction() {
 4871:             closePauseOptions();
 4872:             closeDayOverride();
 4873:             const subCalOpen = $('subCalModal') && $('subCalModal').classList.contains('open');
 4874:             const detailOpen = $('custDetailModal') && $('custDetailModal').classList.contains('open');
 4875:             if (subCalOpen && _s.subCalCtx) {
 4876:                 await openSubCal(_s.subCalCtx.customerId, _s.subCalCtx.customerName);
 4877:             } else if (detailOpen && _s.detailCalCtx) {
 4878:                 await changeCustomerDetailMonth(_s.detailCalCtx.month);
 4879:             }
 4880:             await Promise.all([
 4881:                 loadGrid({ showLoading: false, refreshKPIs: false }),
 4882:                 loadKPIs()
 4883:             ]);
 4884:         }
 4885: 
 4886:         async function pauseThisDay() {
 4887:             if (!_s.pauseCtx) return;
 4888:             const reason = String($('poReason').value || '').trim();
 4889:             $('poPauseDayBtn').disabled = true;
 4890:             try {
 4891:                 await API.setCalendarOverride(_s.pauseCtx.subId, {
 4892:                     date: $('poStartDate').value || _s.pauseCtx.date,
 4893:                     action: 'PAUSE',
 4894:                     reason: reason || 'Paused'
 4895:                 });
 4896:                 toast('Day paused', 'ok');
 4897:                 await refreshCalendarAfterPauseAction();
 4898:             } catch (e) {
 4899:                 $('poMsg').innerHTML = '<span style="color:var(--err)">' + esc(e.message) + '</span>';
 4900:             } finally {
 4901:                 $('poPauseDayBtn').disabled = false;
 4902:             }
 4903:         }
 4904: 
 4905:         async function pauseSelectedRange() {
 4906:             if (!_s.pauseCtx) return;
 4907:             const startDate = $('poStartDate').value;
 4908:             const endDate = $('poEndDate').value;
 4909:             if (!startDate || !endDate) {
 4910:                 $('poMsg').innerHTML = '<span style="color:var(--err)">Start and end dates are required</span>';
 4911:                 return;
 4912:             }
 4913:             if (startDate > endDate) {
 4914:                 $('poMsg').innerHTML = '<span style="color:var(--err)">End date must be on or after start date</span>';
 4915:                 return;
 4916:             }
 4917:             const reason = String($('poReason').value || '').trim();
 4918:             $('poPauseRangeBtn').disabled = true;
 4919:             try {
 4920:                 await API.pauseDateRange(_s.pauseCtx.subId, startDate, endDate, reason || null);
 4921:                 toast('Pause range saved', 'ok');
 4922:                 await refreshCalendarAfterPauseAction();
 4923:             } catch (e) {
 4924:                 $('poMsg').innerHTML = '<span style="color:var(--err)">' + esc(e.message) + '</span>';
 4925:             } finally {
 4926:                 $('poPauseRangeBtn').disabled = false;
 4927:             }
 4928:         }
 4929: 
 4930:         async function pauseSubscriptionNow() {
 4931:             if (!_s.pauseCtx) return;
 4932:             const reason = String($('poReason').value || '').trim();
 4933:             const effectiveDate = $('poStartDate').value || _s.pauseCtx.date;
 4934:             $('poPauseNowBtn').disabled = true;
 4935:             try {
 4936:                 const out = await API.changeSubscriptionStatus(
 4937:                     _s.pauseCtx.subId,
 4938:                     'PAUSED',
 4939:                     reason || 'Paused from calendar',
 4940:                     effectiveDate
 4941:                 );
 4942:                 if (out && out.pendingApproval) {
 4943:                     toast('Pause request queued for approval', 'in');
 4944:                 } else {
 4945:                     toast('Subscription pause updated', 'ok');
 4946:                 }
 4947:                 await refreshCalendarAfterPauseAction();
 4948:             } catch (e) {
 4949:                 $('poMsg').innerHTML = '<span style="color:var(--err)">' + esc(e.message) + '</span>';
 4950:             } finally {
 4951:                 $('poPauseNowBtn').disabled = false;
 4952:             }
 4953:         }
 4954: 
 4955:         async function saveDayOverride() {
 4956:             if (!_s.overrideCtx) return;
 4957:             const action = $('ovAction').value;
 4958:             const reason = ($('ovReason').value || '').trim();
 4959:             const qtyVal = Number($('ovQty').value);
 4960:             const ctx = _s.overrideCtx;
 4961: 
 4962:             if (action === 'QTY_CHANGE' && !Number.isFinite(qtyVal)) {
 4963:                 $('ovMsg').innerHTML = '<span style="color:var(--err)">Valid qty is required</span>';
 4964:                 return;
 4965:             }
 4966: 
 4967:             $('ovSaveBtn').disabled = true;
 4968:             try {
 4969:                 if (action === 'CLEAR_OVERRIDE') {
 4970:                     await API.removeCalendarOverride(ctx.subId, ctx.date);
 4971:                 } else if (action === 'SKIP') {
 4972:                     await API.skipDay(ctx.subId, ctx.date, reason || 'Skipped by admin');
 4973:                 } else if (action === 'PAUSE') {
 4974:                     await API.setCalendarOverride(ctx.subId, { date: ctx.date, action: 'PAUSE', reason: reason || null });
 4975:                 } else {
 4976:                     await API.editDayQty(ctx.subId, ctx.date, qtyVal, reason || null);
 4977:                 }
 4978: 
 4979:                 toast('Override saved', 'ok');
 4980:                 closeDayOverride();
 4981:                 const subCalOpen = $('subCalModal') && $('subCalModal').classList.contains('open');
 4982:                 const detailOpen = $('custDetailModal') && $('custDetailModal').classList.contains('open');
 4983:                 if (subCalOpen && _s.subCalCtx) {
 4984:                     await openSubCal(_s.subCalCtx.customerId, _s.subCalCtx.customerName);
 4985:                 } else if (detailOpen && _s.detailCalCtx) {
 4986:                     await changeCustomerDetailMonth(_s.detailCalCtx.month);
 4987:                 }
 4988:                 await Promise.all([
 4989:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 4990:                     loadKPIs()
 4991:                 ]);
 4992:             } catch (e) {
 4993:                 $('ovMsg').innerHTML = '<span style="color:var(--err)">' + esc(e.message) + '</span>';
 4994:             } finally {
 4995:                 $('ovSaveBtn').disabled = false;
 4996:             }
 4997:         }
 4998: 
 4999:         function setSubCalView(view) {
 5000:             if (!_s.subCalCtx) return;
 5001:             _s.subCalCtx.view = String(view || 'GRID').toUpperCase() === 'LIST' ? 'LIST' : 'GRID';
 5002:             renderSubCalCalendar();
 5003:         }
 5004: 
 5005:         function productFilterToken(p) {
 5006:             const productId = String(p?.productId || '').trim();
 5007:             if (productId) return productId;
 5008:             return String(p?.productName || '').trim().toLowerCase();
 5009:         }
 5010: 
 5011:         function setSubCalProductFilter(value) {
 5012:             if (!_s.subCalCtx) return;
 5013:             _s.subCalCtx.productFilter = String(value || '').trim();
 5014:             renderSubCalCalendar();
 5015:         }
 5016: 
 5017:         function buildSubCalShareText() {
 5018:             if (!_s.subCalCtx || !_s.subCalCtx.calendar) return '';
 5019:             const cal = _s.subCalCtx.calendar;
 5020:             const summary = cal.summary || {};
 5021:             const days = Array.isArray(cal.days) ? cal.days : [];
 5022:             const customerName = _s.subCalCtx.customerName || _s.subCalCtx.customerId || 'Customer';
 5023:             const month = _s.subCalCtx.month || cal.month || '';
 5024:             let doneCount = 0;
 5025:             let upcomingCount = 0;
 5026:             let pausedOrSkippedCount = 0;
 5027:             let missedCount = 0;
 5028: 
 5029:             days.forEach((d) => {
 5030:                 (d.products || []).forEach((p) => {
 5031:                     const status = String(p.status || '').toUpperCase();
 5032:                     if (status === 'DONE') doneCount += 1;
 5033:                     else if (status === 'UPCOMING' || status === 'AUTO' || status === 'EXPECTED') upcomingCount += 1;
 5034:                     else if (status === 'PAUSED' || status === 'SKIPPED' || status === 'SKIPPED_OV') pausedOrSkippedCount += 1;
 5035:                     else if (status === 'MISSED') missedCount += 1;
 5036:                 });
 5037:             });
 5038: 
 5039:             const lines = [
 5040:                 'EarlyBird Delivery Summary',
 5041:                 'Customer: ' + customerName,
 5042:                 'Month: ' + month,
 5043:                 'Planned Deliveries: ' + Number(summary.totalDeliveries || 0),
 5044:                 'Done: ' + doneCount,
 5045:                 'Upcoming: ' + upcomingCount,
 5046:                 'Paused/Skipped: ' + pausedOrSkippedCount,
 5047:                 'Missed: ' + missedCount,
 5048:                 'Estimated Cost: Rs ' + fmt(Math.round(Number(summary.totalCost || 0))),
 5049:                 'Generated: ' + new Date().toLocaleString()
 5050:             ];
 5051:             return lines.join('\n');
 5052:         }
 5053: 
 5054:         async function shareSubCal() {
 5055:             const text = buildSubCalShareText();
 5056:             if (!text) {
 5057:                 toast('No calendar data to share', 'wa');
 5058:                 return;
 5059:             }
 5060:             try {
 5061:                 if (navigator.share) {
 5062:                     await navigator.share({ title: 'EarlyBird Delivery Summary', text });
 5063:                     toast('Shared successfully', 'ok');
 5064:                     return;
 5065:                 }
 5066:             } catch (_e) {
 5067:                 // Fallback to clipboard.
 5068:             }
 5069:             try {
 5070:                 if (navigator.clipboard && navigator.clipboard.writeText) {
 5071:                     await navigator.clipboard.writeText(text);
 5072:                     toast('Summary copied to clipboard', 'ok');
 5073:                 } else {
 5074:                     throw new Error('Clipboard unavailable');
 5075:                 }
 5076:             } catch (_e) {
 5077:                 toast('Unable to share summary on this device', 'er');
 5078:             }
 5079:         }
 5080: 
 5081:         function resetSubCalShareBox() {
 5082:             if (!$('subCalShareBox')) return;
 5083:             $('subCalShareBox').style.display = 'none';
 5084:             $('subCalShareBox').removeAttribute('data-link');
 5085:             $('subCalShareBox').innerHTML = '';
 5086:         }
 5087: 
 5088:         async function copySubCalShareLink() {
 5089:             const box = $('subCalShareBox');
 5090:             if (!box) return;
 5091:             const url = box.getAttribute('data-link') || '';
 5092:             if (!url) return;
 5093:             try {
 5094:                 if (navigator.clipboard && navigator.clipboard.writeText) {
 5095:                     await navigator.clipboard.writeText(url);
 5096:                     toast('Customer link copied', 'ok');
 5097:                     return;
 5098:                 }
 5099:             } catch (_e) { }
 5100:             prompt('Copy customer link', url);
 5101:         }
 5102: 
 5103:         async function createSubCalCustomerShareLink() {
 5104:             if (!_s.subCalCtx) return;
 5105:             const customerId = String(_s.subCalCtx.customerId || '').trim();
 5106:             const month = String(_s.subCalCtx.month || '').trim();
 5107:             if (!customerId || !month) {
 5108:                 toast('Customer and month are required', 'er');
 5109:                 return;
 5110:             }
 5111:             const box = $('subCalShareBox');
 5112:             if (box) {
 5113:                 box.style.display = 'block';
 5114:                 box.innerHTML = '<div class="ld"><div class="sp"></div> Generating secure share link...</div>';
 5115:             }
 5116:             try {
 5117:                 const out = await API.getCustomerPortalShareLink(customerId, month);
 5118:                 const link = String(out?.url || '').trim();
 5119:                 if (!link) throw new Error('Share URL not generated');
 5120:                 const qrImageUrl = String(out?.qrData ? ('/api/qr/image?size=320&data=' + encodeURIComponent(out.qrData)) : (out?.qrImageUrl ? ('/api/qr/image?size=320&url=' + encodeURIComponent(out.qrImageUrl)) : ('/api/qr/image?size=320&data=' + encodeURIComponent(link)))).trim();
 5121:                 if (box) {
 5122:                     box.setAttribute('data-link', link);
 5123:                     box.style.display = 'block';
 5124:                     box.innerHTML =
 5125:                         '<div style="font-size:12px;font-weight:700;margin-bottom:6px">Customer Summary Link (includes QR)</div>' +
 5126:                         '<div style="font-size:11px;color:var(--muted);margin-bottom:8px">Expires: ' + esc(out?.expiresAt || '-') + '</div>' +
 5127:                         '<div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap">' +
 5128:                         '<img src="' + esc(qrImageUrl) + '" alt="Customer summary QR" style="width:160px;height:160px;border-radius:12px;border:1px solid var(--border);background:#fff;padding:8px;object-fit:contain">' +
 5129:                         '<div style="flex:1;min-width:220px">' +
 5130:                         '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
 5131:                         '<button class="tb-btn" onclick="copySubCalShareLink()">Copy Link</button>' +
 5132:                         '<a class="tb-btn" href="' + esc(link) + '" target="_blank" rel="noopener noreferrer" style="text-decoration:none;display:inline-flex;align-items:center">Open Link</a>' +
 5133:                         '</div>' +
 5134:                         '<div style="word-break:break-all;font-size:11px;background:rgba(15,23,42,.08);border:1px solid var(--border);padding:8px;border-radius:8px">' + esc(link) + '</div>' +
 5135:                         '</div>' +
 5136:                         '</div>';
 5137:                 }
 5138:                 try {
 5139:                     if (navigator.clipboard && navigator.clipboard.writeText) {
 5140:                         await navigator.clipboard.writeText(link);
 5141:                         toast('Customer summary link ready and copied', 'ok');
 5142:                     } else {
 5143:                         toast('Customer summary link ready', 'ok');
 5144:                     }
 5145:                 } catch (_e) {
 5146:                     toast('Customer summary link ready', 'ok');
 5147:                 }
 5148:             } catch (e) {
 5149:                 if (box) {
 5150:                     box.style.display = 'block';
 5151:                     box.innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to generate share link') + '</div>';
 5152:                 }
 5153:                 toast(e.message || 'Unable to generate share link', 'er');
 5154:             }
 5155:         }
 5156: 
 5157:         async function openSubCalPayment() {
 5158:             if (!_s.subCalCtx) return;
 5159:             const customerId = _s.subCalCtx.customerId;
 5160:             let suggestedAmount = 0;
 5161:             try {
 5162:                 const bills = await API.getBills(_s.subCalCtx.month, customerId);
 5163:                 const row = Array.isArray(bills) && bills.length ? bills[0] : null;
 5164:                 if (row) suggestedAmount = Number(row.balance || row.amount || 0) || 0;
 5165:             } catch (_e) {
 5166:                 // Fallback amount stays 0.
 5167:             }
 5168:             openPayModal(customerId, suggestedAmount);
 5169:             if ($('payNotes')) $('payNotes').value = 'Calendar payment - ' + (_s.subCalCtx.month || '');
 5170:             toast('Payment modal opened', 'in');
 5171:         }
 5172: 
 5173:         function openCustomerDetailsFromSubCal() {
 5174:             if (!_s.subCalCtx || !_s.subCalCtx.customerId) return;
 5175:             if ($('subCalModal')) $('subCalModal').classList.remove('open');
 5176:             openDetail(_s.subCalCtx.customerId, { focusCalendar: true });
 5177:         }
 5178: 
 5179:         async function ensureUsersCache() {
 5180:             if (Array.isArray(_s.users) && _s.users.length) return;
 5181:             try {
 5182:                 const users = await API.getUsers();
 5183:                 _s.users = Array.isArray(users) ? users : [];
 5184:             } catch (_e) {
 5185:                 _s.users = [];
 5186:             }
 5187:         }
 5188: 
 5189:         function getDeliveryAssigneeUsers() {
 5190:             const users = Array.isArray(_s.users) ? _s.users : [];
 5191:             return users
 5192:                 .filter((u) => String(u.role || '').toUpperCase() === 'DELIVERY')
 5193:                 .filter((u) => {
 5194:                     const active = u.active;
 5195:                     if (active === undefined || active === null || active === '') return true;
 5196:                     return Number(active) === 1 || active === true || String(active).toUpperCase() === 'ACTIVE';
 5197:                 })
 5198:                 .map((u) => ({
 5199:                     uid: String(u.uid || '').trim(),
 5200:                     email: String(u.email || '').trim(),
 5201:                     name: String(u.name || u.email || '').trim()
 5202:                 }))
 5203:                 .filter((u) => u.email)
 5204:                 .sort((a, b) => a.name.localeCompare(b.name));
 5205:         }
 5206: 
 5207:         function buildDeliveryAssigneeOptions(selectedEmail) {
 5208:             const selected = String(selectedEmail || '').trim().toLowerCase();
 5209:             let out = '<option value="">Use customer default</option>';
 5210:             getDeliveryAssigneeUsers().forEach((u) => {
 5211:                 const isSel = String(u.email || '').toLowerCase() === selected;
 5212:                 out += '<option value="' + esc(u.email) + '"' + (isSel ? ' selected' : '') + '>' + esc(u.name || u.email) + '</option>';
 5213:             });
 5214:             return out;
 5215:         }
 5216: 
 5217:         async function saveProductDeliveryAssignee(subId, dateStr, selectId, mode) {
 5218:             const externalSubId = String(subId || '').trim();
 5219:             if (!externalSubId) {
 5220:                 toast('Subscription id missing', 'er');
 5221:                 return;
 5222:             }
 5223:             const selected = ($(selectId) && $(selectId).value) ? $(selectId).value : '';
 5224:             const safeDate = String(dateStr || '').slice(0, 10);
 5225:             const applyMode = String(mode || 'DAY').toUpperCase();
 5226:             try {
 5227:                 if (applyMode === 'DEFAULT') {
 5228:                     await API.setSubscriptionDeliveryAssignee(externalSubId, selected || null);
 5229:                     toast('Default assignee updated', 'ok');
 5230:                 } else {
 5231:                     await API.setSubscriptionDeliveryAssigneeForDate(externalSubId, safeDate, selected || null);
 5232:                     toast('Day assignee updated', 'ok');
 5233:                 }
 5234:                 const currentDay = _s.dayLogCtx && _s.dayLogCtx.date ? _s.dayLogCtx.date : safeDate;
 5235:                 const subCalOpen = $('subCalModal') && $('subCalModal').classList.contains('open');
 5236:                 const detailOpen = $('custDetailModal') && $('custDetailModal').classList.contains('open');
 5237:                 if (subCalOpen && _s.subCalCtx) {
 5238:                     await openSubCal(_s.subCalCtx.customerId, _s.subCalCtx.customerName);
 5239:                 } else if (detailOpen && _s.detailCalCtx) {
 5240:                     await changeCustomerDetailMonth(_s.detailCalCtx.month);
 5241:                 }
 5242:                 await openDayLogs(currentDay);
 5243:             } catch (e) {
 5244:                 toast(e.message || 'Unable to update assignee', 'er');
 5245:             }
 5246:         }
 5247: 
 5248:         function closeDayLogs() {
 5249:             if ($('dayLogModal')) $('dayLogModal').classList.remove('open');
 5250:             if ($('dayLogBody')) $('dayLogBody').innerHTML = '';
 5251:             _s.dayLogCtx = null;
 5252:         }
 5253: 
 5254:         function openTrackingForDay(dateStr) {
 5255:             const d = String(dateStr || '').slice(0, 10);
 5256:             closeDayLogs();
 5257:             showTab('pTrack');
 5258:             if ($('trackDate')) $('trackDate').value = d;
 5259:             if ($('trackCustomerId') && _s.subCalCtx) $('trackCustomerId').value = _s.subCalCtx.customerId || '';
 5260:             if ($('trackSearch')) $('trackSearch').value = '';
 5261:             loadTracking();
 5262:         }
 5263: 
 5264:         function getDayLogApprovalQty(payload) {
 5265:             const candidates = [
 5266:                 Number(payload?.rowQty),
 5267:                 Number(payload?.actualQty),
 5268:                 Number(payload?.expectedQty)
 5269:             ];
 5270:             const found = candidates.find((v) => Number.isFinite(v) && v > 0);
 5271:             if (Number.isFinite(found) && found > 0) return found;
 5272:             const asked = Number(prompt('Qty to approve for this delivery row', '1'));
 5273:             return Number.isFinite(asked) && asked > 0 ? asked : 0;
 5274:         }
 5275: 
 5276:         async function approveDayLogDelivery(encodedPayload, options = {}) {
 5277:             const role = String(_s.role || '').toUpperCase();
 5278:             if (role !== 'ADMIN') {
 5279:                 toast('Only admin can approve delivery logs from calendar', 'wa');
 5280:                 return;
 5281:             }
 5282:             let payload = null;
 5283:             try {
 5284:                 payload = JSON.parse(decodeURIComponent(String(encodedPayload || '')));
 5285:             } catch (_e) {
 5286:                 toast('Invalid delivery payload', 'er');
 5287:                 return;
 5288:             }
 5289: 
 5290:             const customerId = String(payload?.customerId || _s.dayLogCtx?.customerId || '').trim();
 5291:             const date = String(payload?.date || _s.dayLogCtx?.date || '').slice(0, 10);
 5292:             const deliveryId = String(payload?.deliveryId || '').trim();
 5293:             const productId = String(payload?.productId || '').trim();
 5294:             const subId = String(payload?.subId || '').trim();
 5295:             const qty = getDayLogApprovalQty(payload);
 5296: 
 5297:             if (!customerId || !date) {
 5298:                 toast('Customer/day context missing', 'er');
 5299:                 return;
 5300:             }
 5301:             if (!qty || qty <= 0) {
 5302:                 toast('Valid qty required to approve delivery', 'er');
 5303:                 return;
 5304:             }
 5305: 
 5306:             try {
 5307:                 if (deliveryId) {
 5308:                     await API.markDeliveryDone(
 5309:                         deliveryId,
 5310:                         qty,
 5311:                         'Admin approved from customer calendar',
 5312:                         {
 5313:                             requestClarification: false,
 5314:                             clarificationNote: 'Approved by admin from customer calendar'
 5315:                         }
 5316:                     );
 5317:                 } else {
 5318:                     await API.updateCell(customerId, date, qty, productId || '', subId || '');
 5319:                 }
 5320:                 if (!options.silent) {
 5321:                     toast('Delivery approved', 'ok');
 5322:                     await Promise.all([
 5323:                         loadGrid({ showLoading: false, refreshKPIs: false }),
 5324:                         loadKPIs()
 5325:                     ]);
 5326:                     const subCalOpen = $('subCalModal') && $('subCalModal').classList.contains('open');
 5327:                     const detailOpen = $('custDetailModal') && $('custDetailModal').classList.contains('open');
 5328:                     if (subCalOpen && _s.subCalCtx) {
 5329:                         await openSubCal(_s.subCalCtx.customerId, _s.subCalCtx.customerName);
 5330:                     } else if (detailOpen && _s.detailCalCtx) {
 5331:                         await changeCustomerDetailMonth(_s.detailCalCtx.month);
 5332:                     }
 5333:                     await openDayLogs(date);
 5334:                 }
 5335:             } catch (e) {
 5336:                 if (!options.silent) toast(e.message || 'Unable to approve delivery', 'er');
 5337:                 throw e;
 5338:             }
 5339:         }
 5340: 
 5341:         async function approveAllDayLogDeliveries(dateStr) {
 5342:             const role = String(_s.role || '').toUpperCase();
 5343:             if (role !== 'ADMIN') {
 5344:                 toast('Only admin can bulk approve day logs', 'wa');
 5345:                 return;
 5346:             }
 5347:             const dayDate = String(dateStr || _s.dayLogCtx?.date || '').slice(0, 10);
 5348:             if (!dayDate) {
 5349:                 toast('Date is required', 'er');
 5350:                 return;
 5351:             }
 5352:             const customerId = String(_s.dayLogCtx?.customerId || '').trim();
 5353:             const products = Array.isArray(_s.dayLogCtx?.dayProducts) ? _s.dayLogCtx.dayProducts : [];
 5354:             const deliveries = Array.isArray(_s.dayLogCtx?.deliveries) ? _s.dayLogCtx.deliveries : [];
 5355:             if (!customerId || !products.length) {
 5356:                 toast('No day-log rows found for bulk approval', 'wa');
 5357:                 return;
 5358:             }
 5359:             if (!confirm('Approve all pending/missing delivery rows for this customer on ' + dayDate + '?')) return;
 5360: 
 5361:             let approved = 0;
 5362:             let failed = 0;
 5363:             for (const p of products) {
 5364:                 const drow = deliveries.find((d) => {
 5365:                     const bySub = String(d.subId || '') && String(p.subId || '') && String(d.subId || '') === String(p.subId || '');
 5366:                     if (bySub) return true;
 5367:                     const byProduct = String(d.productId || '') && String(d.productId || '') === String(p.productId || '');
 5368:                     const byName = String(d.productName || '').trim().toLowerCase() === String(p.productName || '').trim().toLowerCase();
 5369:                     return byProduct || byName;
 5370:                 }) || null;
 5371:                 const status = String(drow?.status || p?.status || '').toUpperCase();
 5372:                 if (status === 'DONE') continue;
 5373: 
 5374:                 const payload = {
 5375:                     date: dayDate,
 5376:                     customerId,
 5377:                     productId: p.productId || '',
 5378:                     subId: p.subId || '',
 5379:                     deliveryId: drow ? (drow.deliveryId || drow.id || '') : '',
 5380:                     expectedQty: Number(p.expectedQty || 0),
 5381:                     actualQty: p.actualQty === null || p.actualQty === undefined ? null : Number(p.actualQty || 0),
 5382:                     rowQty: Number(drow?.qty || 0),
 5383:                     status
 5384:                 };
 5385:                 try {
 5386:                     await approveDayLogDelivery(encodeURIComponent(JSON.stringify(payload)), { silent: true });
 5387:                     approved += 1;
 5388:                 } catch (_e) {
 5389:                     failed += 1;
 5390:                 }
 5391:             }
 5392: 
 5393:             if (approved === 0 && failed === 0) {
 5394:                 toast('Nothing pending to approve for this day', 'in');
 5395:                 return;
 5396:             }
 5397:             if (approved > 0) toast('Approved rows: ' + approved, 'ok');
 5398:             if (failed > 0) toast('Failed rows: ' + failed, 'wa');
 5399: 
 5400:             await Promise.all([
 5401:                 loadGrid({ showLoading: false, refreshKPIs: false }),
 5402:                 loadKPIs()
 5403:             ]);
 5404:             const subCalOpen = $('subCalModal') && $('subCalModal').classList.contains('open');
 5405:             const detailOpen = $('custDetailModal') && $('custDetailModal').classList.contains('open');
 5406:             if (subCalOpen && _s.subCalCtx) {
 5407:                 await openSubCal(_s.subCalCtx.customerId, _s.subCalCtx.customerName);
 5408:             } else if (detailOpen && _s.detailCalCtx) {
 5409:                 await changeCustomerDetailMonth(_s.detailCalCtx.month);
 5410:             }
 5411:             await openDayLogs(dayDate);
 5412:         }
 5413: 
 5414:         async function saveDayLogPayment() {
 5415:             if (!_s.dayLogCtx || !_s.dayLogCtx.customerId) return;
 5416:             const amount = Number($('dlPayAmt') ? $('dlPayAmt').value : 0);
 5417:             const method = $('dlPayMethod') ? $('dlPayMethod').value : 'CASH';
 5418:             const notes = $('dlPayNotes') ? $('dlPayNotes').value : '';
 5419:             if (!Number.isFinite(amount) || amount <= 0) {
 5420:                 toast('Valid payment amount required', 'er');
 5421:                 return;
 5422:             }
 5423:             try {
 5424:                 await API.recordPayment({
 5425:                     customerId: _s.dayLogCtx.customerId,
 5426:                     amount,
 5427:                     method,
 5428:                     notes: notes || ('Day log payment - ' + _s.dayLogCtx.date)
 5429:                 });
 5430:                 toast('Payment saved', 'ok');
 5431:                 await Promise.all([
 5432:                     loadGrid({ showLoading: false, refreshKPIs: false }),
 5433:                     loadKPIs()
 5434:                 ]);
 5435:                 await openDayLogs(_s.dayLogCtx.date);
 5436:             } catch (e) {
 5437:                 toast(e.message || 'Unable to save payment', 'er');
 5438:             }
 5439:         }
 5440: 
 5441:         async function openDayLogs(dateStr) {
 5442:             if (!_s.subCalCtx || !_s.subCalCtx.calendar) {
 5443:                 toast('Open customer calendar first', 'wa');
 5444:                 return;
 5445:             }
 5446:             const dayDate = String(dateStr || '').slice(0, 10);
 5447:             const days = Array.isArray(_s.subCalCtx.calendar.days) ? _s.subCalCtx.calendar.days : [];
 5448:             const day = days.find((d) => String(d.date || '') === dayDate);
 5449:             if (!day) {
 5450:                 toast('Day data not found', 'wa');
 5451:                 return;
 5452:             }
 5453: 
 5454:             _s.dayLogCtx = { date: dayDate, customerId: _s.subCalCtx.customerId };
 5455:             $('dayLogModal').classList.add('open');
 5456:             $('dayLogTitle').textContent = 'Day Logs - ' + dayDate + ' - ' + (_s.subCalCtx.customerName || _s.subCalCtx.customerId || '');
 5457:             $('dayLogBody').innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
 5458:             await ensureUsersCache();
 5459: 
 5460:             const plannedQty = (day.products || []).reduce((sum, p) => sum + Number(p.expectedQty || 0), 0);
 5461:             const actualQty = (day.products || []).reduce((sum, p) => sum + Number(p.actualQty || 0), 0);
 5462:             const doneCount = (day.products || []).filter((p) => String(p.status || '').toUpperCase() === 'DONE').length;
 5463:             const requestsInCalendar = Array.isArray(day.disputes) ? day.disputes : [];
 5464: 
 5465:             let dateDetail = null;
 5466:             if (String(_s.role || '').toUpperCase() === 'ADMIN') {
 5467:                 try {
 5468:                     dateDetail = await API.getAdminDateDetail({
 5469:                         date: dayDate,
 5470:                         customerId: _s.subCalCtx.customerId || '',
 5471:                         shift: '',
 5472:                         status: ''
 5473:                     });
 5474:                 } catch (_e) {
 5475:                     dateDetail = null;
 5476:                 }
 5477:             }
 5478: 
 5479:             const deliveriesRaw = Array.isArray(dateDetail?.deliveries) ? dateDetail.deliveries : [];
 5480:             const paymentsRaw = Array.isArray(dateDetail?.payments) ? dateDetail.payments : [];
 5481:             const requestsRaw = Array.isArray(dateDetail?.requests) ? dateDetail.requests : [];
 5482:             const timelineRaw = Array.isArray(dateDetail?.timeline) ? dateDetail.timeline : [];
 5483:             const cid = String(_s.subCalCtx.customerId || '');
 5484:             const deliveries = deliveriesRaw.filter((d) => String(d.customerId || '') === cid);
 5485:             const payments = paymentsRaw.filter((p) => String(p.customerId || '') === cid);
 5486:             const requests = requestsRaw.filter((r) => String(r.customerId || '') === cid);
 5487:             const timeline = timelineRaw.filter((e) => String(e.customerId || '') === cid || !e.customerId);
 5488:             _s.dayLogCtx = {
 5489:                 date: dayDate,
 5490:                 customerId: cid,
 5491:                 dayProducts: Array.isArray(day.products) ? day.products : [],
 5492:                 deliveries
 5493:             };
 5494:             const assignedUsers = Array.from(new Set([
 5495:                 ...deliveries.map((d) => String(d.deliveryBoy || d.assignedDeliveryUser || '').trim()),
 5496:                 ...(day.products || []).map((p) => String(p.assignedDeliveryUser || '').trim())
 5497:             ].filter(Boolean)));
 5498:             let outstanding = 0;
 5499:             if (Array.isArray(dateDetail?.monthlyOutstanding)) {
 5500:                 const row = dateDetail.monthlyOutstanding.find((o) => String(o.customerId || '') === cid);
 5501:                 outstanding = Number((row && row.balance) || 0) || 0;
 5502:             }
 5503: 
 5504:             let h = '<div style="display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px;margin-bottom:12px">';
 5505:             h += '<div class="sb"><span class="kl">Planned Qty</span><span class="kv">' + fmt(plannedQty) + '</span></div>';
 5506:             h += '<div class="sb"><span class="kl">Actual Qty</span><span class="kv">' + fmt(actualQty) + '</span></div>';
 5507:             h += '<div class="sb"><span class="kl">Products Done</span><span class="kv" style="color:var(--ok)">' + fmt(doneCount) + '</span></div>';
 5508:             h += '<div class="sb"><span class="kl">Requests</span><span class="kv" style="color:var(--warn)">' + fmt(requestsInCalendar.length + requests.length) + '</span></div>';
 5509:             h += '<div class="sb"><span class="kl">Delivery Boy</span><span class="kv">' + esc(assignedUsers.join(', ') || '-') + '</span></div>';
 5510:             h += '<div class="sb"><span class="kl">Outstanding</span><span class="kv" style="color:var(--err)">Rs ' + fmt(outstanding) + '</span></div>';
 5511:             h += '</div>';
 5512: 
 5513:             h += '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">';
 5514:             h += '<button class="tb-btn" onclick="openTrackingForDay(\'' + esc(dayDate) + '\')">Open Day Tracking</button>';
 5515:             h += '<button class="tb-btn" onclick="approveAllDayLogDeliveries(\'' + esc(dayDate) + '\')">Approve All (This Day)</button>';
 5516:             h += '<button class="tb-btn" onclick="openSubCalPayment()">Open Payment Modal</button>';
 5517:             h += '<button class="tb-btn" onclick="openDeliveryGenerator()">Assign Delivery Boy</button>';
 5518:             h += '</div>';
 5519: 
 5520:             h += '<div class="C" style="margin-bottom:10px">';
 5521:             h += '<h3>Billing and Payment Entry</h3>';
 5522:             h += '<div class="fg">';
 5523:             h += '<div class="fi"><label>Amount Received</label><input id="dlPayAmt" type="number" min="0" step="1" value="' + (outstanding > 0 ? Math.ceil(outstanding) : '') + '"></div>';
 5524:             h += '<div class="fi"><label>Method</label><select id="dlPayMethod"><option>CASH</option><option>UPI</option><option>BANK</option></select></div>';
 5525:             h += '<div class="fi"><label>Notes</label><input id="dlPayNotes" type="text" value="Day log payment - ' + esc(dayDate) + '"></div>';
 5526:             h += '</div>';
 5527:             h += '<div class="brow"><button class="btn bp" onclick="saveDayLogPayment()">Save Payment</button></div>';
 5528:             h += '</div>';
 5529: 
 5530:             h += '<div class="C" style="margin-bottom:10px;padding:0;overflow:auto">';
 5531:             h += '<h3 style="padding:10px 10px 0 10px">Product Deliveries</h3>';
 5532:             h += '<table><thead><tr><th>Product</th><th>Shift</th><th>Expected</th><th>Actual</th><th>Status</th><th>Delivered Time</th><th>Assignee</th><th>Action</th></tr></thead><tbody>';
 5533:             if (!(day.products || []).length) {
 5534:                 h += '<tr><td colspan="8" style="text-align:center;color:var(--muted)">No product rows</td></tr>';
 5535:             } else {
 5536:                 (day.products || []).forEach((p, idx) => {
 5537:                     const payload = encodeURIComponent(JSON.stringify({
 5538:                         date: dayDate,
 5539:                         subId: p.subId,
 5540:                         productId: p.productId,
 5541:                         productName: p.productName,
 5542:                         expectedQty: p.expectedQty,
 5543:                         actualQty: p.actualQty,
 5544:                         status: p.status,
 5545:                         hasOverride: !!p.hasOverride,
 5546:                         overrideType: p.overrideType || '',
 5547:                         overrideReason: p.overrideReason || ''
 5548:                     }));
 5549:                     const drow = deliveries.find((d) => {
 5550:                         const subMatch = String(d.subId || '') && String(p.subId || '') && String(d.subId || '') === String(p.subId || '');
 5551:                         if (subMatch) return true;
 5552:                         const productMatch = String(d.productId || '') && String(d.productId || '') === String(p.productId || '');
 5553:                         const nameMatch = String(d.productName || '').trim().toLowerCase() === String(p.productName || '').trim().toLowerCase();
 5554:                         return productMatch || nameMatch;
 5555:                     });
 5556:                     const selectId = 'dlAssign_' + idx;
 5557:                     const subIdSafe = String(p.subId || '').replace(/'/g, "\\'");
 5558:                     const selectedAssignee = String(
 5559:                         drow?.deliveryBoy
 5560:                         || drow?.assignedDeliveryUser
 5561:                         || p.assignedDeliveryUser
 5562:                         || ''
 5563:                     ).trim();
 5564:                     const assignmentScope = String(
 5565:                         drow?.assignmentScope
 5566:                         || p.assignmentScope
 5567:                         || (selectedAssignee ? 'ASSIGNED' : 'UNASSIGNED')
 5568:                     ).trim();
 5569:                     const approvalPayload = encodeURIComponent(JSON.stringify({
 5570:                         date: dayDate,
 5571:                         customerId: cid,
 5572:                         productId: p.productId || '',
 5573:                         subId: p.subId || '',
 5574:                         deliveryId: drow ? (drow.deliveryId || drow.id || '') : '',
 5575:                         expectedQty: Number(p.expectedQty || 0),
 5576:                         actualQty: p.actualQty === null || p.actualQty === undefined ? null : Number(p.actualQty || 0),
 5577:                         rowQty: Number(drow?.qty || 0),
 5578:                         status: String(drow?.status || p.status || '')
 5579:                     }));
 5580:                     h += '<tr>';
 5581:                     h += '<td>' + esc(p.productName || p.productId || '-') + '</td>';
 5582:                     h += '<td>' + esc(p.shift || '-') + '</td>';
 5583:                     h += '<td>' + fmt(Number(p.expectedQty || 0)) + '</td>';
 5584:                     h += '<td>' + (p.actualQty === null || p.actualQty === undefined ? '-' : fmt(Number(p.actualQty || 0))) + '</td>';
 5585:                     h += '<td>' + esc(p.status || '-') + '</td>';
 5586:                     h += '<td>' + esc(String(drow?.doneAt || '').replace('T', ' ').slice(0, 19) || '-') + '</td>';
 5587:                     h += '<td><div>' + esc(selectedAssignee || '-') + '</div><div style="font-size:10px;color:var(--muted)">' + esc(assignmentScope) + '</div></td>';
 5588:                     h += '<td style="min-width:260px">';
 5589:                     h += '<select id="' + selectId + '" style="min-width:160px">' + buildDeliveryAssigneeOptions(selectedAssignee) + '</select>';
 5590:                     h += '<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px">';
 5591:                     h += '<button class="tb-btn" onclick="saveProductDeliveryAssignee(\'' + subIdSafe + '\',\'' + esc(dayDate) + '\',\'' + selectId + '\',\'DAY\')">Save Day</button>';
 5592:                     h += '<button class="tb-btn" onclick="saveProductDeliveryAssignee(\'' + subIdSafe + '\',\'' + esc(dayDate) + '\',\'' + selectId + '\',\'DEFAULT\')">Set Default</button>';
 5593:                     h += '<button class="tb-btn" onclick="approveDayLogDelivery(\'' + approvalPayload + '\')">Approve Delivery</button>';
 5594:                     h += '<button class="tb-btn" onclick="openDayOverride(\'' + payload + '\')">Edit Override</button>';
 5595:                     h += '</div>';
 5596:                     h += '</td>';
 5597:                     h += '</tr>';
 5598:                 });
 5599:             }
 5600:             h += '</tbody></table></div>';
 5601: 
 5602:             h += '<div class="C" style="margin-bottom:10px;padding:0;overflow:auto">';
 5603:             h += '<h3 style="padding:10px 10px 0 10px">Requests and Disputes</h3>';
 5604:             h += '<table><thead><tr><th>Type</th><th>Status</th><th>Source</th><th>Note</th></tr></thead><tbody>';
 5605:             const mergedReqs = [];
 5606:             requestsInCalendar.forEach((r) => mergedReqs.push({
 5607:                 type: r.type || 'REQUEST',
 5608:                 status: r.status || 'PENDING',
 5609:                 source: 'CALENDAR',
 5610:                 note: r.note || '-'
 5611:             }));
 5612:             requests.forEach((r) => mergedReqs.push({
 5613:                 type: r.type || 'REQUEST',
 5614:                 status: r.status || 'PENDING',
 5615:                 source: r.source || 'REQUEST',
 5616:                 note: r.note || r.details || '-'
 5617:             }));
 5618:             if (!mergedReqs.length) {
 5619:                 h += '<tr><td colspan="4" style="text-align:center;color:var(--muted)">No requests for this day</td></tr>';
 5620:             } else {
 5621:                 mergedReqs.forEach((r) => {
 5622:                     h += '<tr>';
 5623:                     h += '<td>' + esc(r.type || '-') + '</td>';
 5624:                     h += '<td>' + esc(r.status || '-') + '</td>';
 5625:                     h += '<td>' + esc(r.source || '-') + '</td>';
 5626:                     h += '<td style="max-width:400px">' + esc(r.note || '-') + '</td>';
 5627:                     h += '</tr>';
 5628:                 });
 5629:             }
 5630:             h += '</tbody></table></div>';
 5631: 
 5632:             h += '<div class="C" style="padding:0;overflow:auto">';
 5633:             h += '<h3 style="padding:10px 10px 0 10px">Day Timeline</h3>';
 5634:             h += '<table><thead><tr><th>Time</th><th>Source</th><th>Label</th><th>Status</th><th>Amount</th><th>Detail</th></tr></thead><tbody>';
 5635:             if (!timeline.length) {
 5636:                 h += '<tr><td colspan="6" style="text-align:center;color:var(--muted)">No timeline events for this day</td></tr>';
 5637:             } else {
 5638:                 timeline.slice(0, 100).forEach((t) => {
 5639:                     h += '<tr>';
 5640:                     h += '<td>' + esc(String(t.at || '').replace('T', ' ').slice(0, 19) || '-') + '</td>';
 5641:                     h += '<td>' + esc(t.source || '-') + '</td>';
 5642:                     h += '<td>' + esc(t.label || '-') + '</td>';
 5643:                     h += '<td>' + esc(t.state || '-') + '</td>';
 5644:                     h += '<td>' + (t.amount === null || t.amount === undefined ? '-' : ('Rs ' + fmt(Number(t.amount || 0)))) + '</td>';
 5645:                     h += '<td style="max-width:340px">' + esc(t.detail || '-') + '</td>';
 5646:                     h += '</tr>';
 5647:                 });
 5648:             }
 5649:             h += '</tbody></table></div>';
 5650: 
 5651:             $('dayLogBody').innerHTML = h;
 5652:             ensureResponsiveTables('dayLogBody');
 5653:         }
 5654: 
 5655:         function renderSubCalCalendar() {
 5656:             if (!_s.subCalCtx || !_s.subCalCtx.calendar) {
 5657:                 $('subCalGrid').innerHTML = '<div style="color:var(--muted)">No calendar data</div>';
 5658:                 return;
 5659:             }
 5660: 
 5661:             const month = _s.subCalCtx.month;
 5662:             const cal = _s.subCalCtx.calendar;
 5663:             const days = cal.days || [];
 5664:             const summary = cal.summary || {};
 5665:             const activeView = String(_s.subCalCtx.view || 'GRID').toUpperCase();
 5666:             const selectedProductFilter = String(_s.subCalCtx.productFilter || '').trim();
 5667: 
 5668:             const productSeen = new Set();
 5669:             const productOptions = [];
 5670:             days.forEach((d) => {
 5671:                 (d.products || []).forEach((p) => {
 5672:                     const token = productFilterToken(p);
 5673:                     if (!token || productSeen.has(token)) return;
 5674:                     productSeen.add(token);
 5675:                     productOptions.push({
 5676:                         token,
 5677:                         label: String(p.productName || p.productId || token).trim()
 5678:                     });
 5679:                 });
 5680:             });
 5681:             productOptions.sort((a, b) => String(a.label || '').localeCompare(String(b.label || '')));
 5682: 
 5683:             const filterSelect = $('subCalProdFilter');
 5684:             if (filterSelect) {
 5685:                 let optionsHtml = '<option value="">All Products</option>';
 5686:                 productOptions.forEach((opt) => {
 5687:                     optionsHtml += '<option value="' + esc(opt.token) + '"' + (opt.token === selectedProductFilter ? ' selected' : '') + '>' + esc(opt.label) + '</option>';
 5688:                 });
 5689:                 filterSelect.innerHTML = optionsHtml;
 5690:             }
 5691:             const productFilterActive = selectedProductFilter !== '';
 5692:             const productFilterLabel = productFilterActive
 5693:                 ? (productOptions.find((p) => p.token === selectedProductFilter)?.label || selectedProductFilter)
 5694:                 : '';
 5695:             const filteredDays = days.map((d) => ({
 5696:                 ...d,
 5697:                 products: (d.products || []).filter((p) => {
 5698:                     if (!productFilterActive) return true;
 5699:                     return productFilterToken(p) === selectedProductFilter;
 5700:                 })
 5701:             }));
 5702: 
 5703:             const totalCost = Number(summary.totalCost || 0);
 5704:             const totalDeliveries = Number(summary.totalDeliveries || 0);
 5705:             const skippedDays = Number(summary.skippedDays || 0);
 5706:             const avgPerDay = Number(summary.avgPerDay || 0);
 5707:             const disputedDays = filteredDays.filter(d => Array.isArray(d.disputes) && d.disputes.length > 0).length;
 5708:             const pauseRequests = Array.isArray(cal.pauseRequests) ? cal.pauseRequests : [];
 5709: 
 5710:             let h = '<div class="subcal-hint">Click a product line to edit override. Dispute days are highlighted.</div>';
 5711:             h += '<div class="subcal-kpis">';
 5712:             h += '<div class="sb"><span class="kl">Total Cost</span><span class="kv">Rs ' + fmt(Math.round(totalCost)) + '</span></div>';
 5713:             h += '<div class="sb"><span class="kl">Deliveries</span><span class="kv">' + fmt(totalDeliveries) + '</span></div>';
 5714:             h += '<div class="sb"><span class="kl">Skipped</span><span class="kv cal-kpi-err">' + fmt(skippedDays) + '</span></div>';
 5715:             h += '<div class="sb"><span class="kl">Avg/Day</span><span class="kv">Rs ' + fmt(Math.round(avgPerDay)) + '</span></div>';
 5716:             h += '<div class="sb"><span class="kl">Dispute Days</span><span class="kv cal-kpi-err">' + fmt(disputedDays) + '</span></div>';
 5717:             h += '<div class="sb"><span class="kl">Pause Requests</span><span class="kv cal-kpi-ok">' + fmt(pauseRequests.length) + '</span></div>';
 5718:             h += '</div>';
 5719:             h += '<div class="subcal-toolbar">';
 5720:             h += '<button class="tb-btn ' + (activeView === 'GRID' ? 'act' : '') + '" onclick="setSubCalView(\'GRID\')">Grid</button>';
 5721:             h += '<button class="tb-btn ' + (activeView === 'LIST' ? 'act' : '') + '" onclick="setSubCalView(\'LIST\')">List</button>';
 5722:             h += '<button class="tb-btn" onclick="shareSubCal()">Share</button>';
 5723:             h += '<button class="tb-btn" onclick="openCustomerDetailsFromSubCal()">Customer Details</button>';
 5724:             h += '<button class="tb-btn" onclick="createSubCalCustomerShareLink()">Customer Link + QR</button>';
 5725:             h += '<button class="tb-btn" onclick="openCustomerWhatsappWidget()">WhatsApp</button>';
 5726:             h += '<button class="tb-btn" onclick="openCustomerCallLink()">Call</button>';
 5727:             h += '<button class="tb-btn" onclick="openCustomerMapLink()">Map</button>';
 5728:             h += '<button class="tb-btn" onclick="openSubCalPayment()">Accept Payment</button>';
 5729:             h += '</div>';
 5730:             if (productFilterActive) {
 5731:                 h += '<div class="subcal-filter-chip">';
 5732:                 h += '<span>Showing product: <b>' + esc(productFilterLabel) + '</b></span>';
 5733:                 h += '<button class="tb-btn" onclick="setSubCalProductFilter(\'\')">Clear Filter</button>';
 5734:                 h += '</div>';
 5735:             }
 5736: 
 5737:             if (pauseRequests.length) {
 5738:                 h += '<div class="C subcal-pause-req">';
 5739:                 h += '<div class="subcal-pause-title">Pause Request Tracker</div>';
 5740:                 h += '<div class="subcal-pause-list">';
 5741:                 pauseRequests.slice(0, 6).forEach((req) => {
 5742:                     const rangeText = (req.startDate && req.endDate)
 5743:                         ? (req.startDate + ' to ' + req.endDate)
 5744:                         : (req.startDate || req.endDate || '-');
 5745:                     h += '<div class="subcal-pause-item">';
 5746:                     h += '<div><b>' + esc(req.requestId || '-') + '</b> <span class="muted">[' + esc(req.status || 'PENDING') + ']</span></div>';
 5747:                     h += '<div class="muted">Range: ' + esc(rangeText) + ' | Reason: ' + esc(req.reason || req.note || '-') + '</div>';
 5748:                     h += '</div>';
 5749:                 });
 5750:                 h += '</div>';
 5751:                 h += '</div>';
 5752:             }
 5753: 
 5754:             if (activeView === 'LIST') {
 5755:                 h += '<div class="C subcal-list-wrap">';
 5756:                 h += '<table><thead><tr><th>Date</th><th>Product</th><th>Expected</th><th>Actual</th><th>Status</th><th>Flags</th><th>Action</th><th>Day Logs</th></tr></thead><tbody>';
 5757: 
 5758:                 let rowCount = 0;
 5759:                 filteredDays.forEach(d => {
 5760:                     const disputeCount = Array.isArray(d.disputes) ? d.disputes.length : 0;
 5761:                     (d.products || []).forEach(p => {
 5762:                         rowCount += 1;
 5763:                         const payload = encodeURIComponent(JSON.stringify({
 5764:                             date: d.date,
 5765:                             subId: p.subId,
 5766:                             productId: p.productId,
 5767:                             productName: p.productName,
 5768:                             expectedQty: p.expectedQty,
 5769:                             actualQty: p.actualQty,
 5770:                             status: p.status,
 5771:                             hasOverride: !!p.hasOverride,
 5772:                             overrideType: p.overrideType || '',
 5773:                             overrideReason: p.overrideReason || ''
 5774:                         }));
 5775:                         const flags = [];
 5776:                         if (p.hasOverride) flags.push('Override');
 5777:                         if (disputeCount > 0) flags.push(disputeCount + ' dispute');
 5778: 
 5779:                         h += '<tr>';
 5780:                         h += '<td>' + esc(d.date) + '</td>';
 5781:                         h += '<td>' + esc(p.productName || p.productId || '-') + '</td>';
 5782:                         h += '<td>' + Number(p.expectedQty || 0) + '</td>';
 5783:                         h += '<td>' + (p.actualQty === null || p.actualQty === undefined ? '-' : Number(p.actualQty || 0)) + '</td>';
 5784:                         h += '<td>' + esc(p.status || '-') + '</td>';
 5785:                         h += '<td>' + (flags.length ? esc(flags.join(' | ')) : '-') + '</td>';
 5786:                         h += '<td><button class="tb-btn" onclick="openDayOverride(\'' + payload + '\')">Edit</button></td>';
 5787:                         h += '<td><button class="tb-btn" onclick="openDayLogs(\'' + esc(d.date) + '\')">Logs</button></td>';
 5788:                         h += '</tr>';
 5789:                     });
 5790:                 });
 5791: 
 5792:                 if (!rowCount) {
 5793:                     h += '<tr><td colspan="8" style="text-align:center;color:var(--muted)">No calendar rows for this month</td></tr>';
 5794:                 }
 5795: 
 5796:                 h += '</tbody></table></div>';
 5797:                 $('subCalGrid').innerHTML = h;
 5798:                 ensureResponsiveTables('subCalGrid');
 5799:                 return;
 5800:             }
 5801: 
 5802:             h += '<div class="subcal-grid">';
 5803:             ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].forEach(d => h += '<div class="subcal-weekday">' + d + '</div>');
 5804: 
 5805:             const y = parseInt(month.split('-')[0], 10);
 5806:             const m = parseInt(month.split('-')[1], 10) - 1;
 5807:             const firstDay = new Date(y, m, 1).getDay();
 5808:             for (let i = 0; i < firstDay; i++) h += '<div class="cal-empty-slot"></div>';
 5809: 
 5810:             filteredDays.forEach(d => {
 5811:                 let content = '';
 5812:                 let overrideCount = 0;
 5813:                 const disputeCount = Array.isArray(d.disputes) ? d.disputes.length : 0;
 5814:                 let dayClass = 'state-pending';
 5815: 
 5816:                 if (d.products && d.products.length > 0) {
 5817:                     d.products.forEach(p => {
 5818:                         const chip = getCalChipDisplay(p);
 5819:                         dayClass = chip.dayClass || dayClass;
 5820:                         if (p.hasOverride) overrideCount++;
 5821:                         const payload = encodeURIComponent(JSON.stringify({
 5822:                             date: d.date,
 5823:                             subId: p.subId,
 5824:                             productId: p.productId,
 5825:                             productName: p.productName,
 5826:                             expectedQty: p.expectedQty,
 5827:                             actualQty: p.actualQty,
 5828:                             status: p.status,
 5829:                             hasOverride: !!p.hasOverride,
 5830:                             overrideType: p.overrideType || '',
 5831:                             overrideReason: p.overrideReason || ''
 5832:                         }));
 5833:                         const shortName = esc((p.productName || p.productId || '').substring(0, 3));
 5834:                         content += '<button type="button" class="cal-chip ' + chip.chipClass + (p.hasOverride ? ' ov' : '') + (chip.strike ? ' strike' : '') + '" title="' + esc(buildCalProductMeta(p)) + '" onclick="event.stopPropagation();openDayOverride(\'' + payload + '\')"><span class="cal-chip-name">' + shortName + '</span><span class="cal-chip-sep">:</span><span class="cal-chip-label">' + esc(chip.labelPrefix) + '</span><span class="cal-chip-qty">' + esc(chip.valueText) + '</span></button>';
 5835:                     });
 5836:                 } else {
 5837:                     content = '<div class="cal-empty">-</div>';
 5838:                 }
 5839: 
 5840:                 h += '<div class="cal-day ' + dayClass + (disputeCount > 0 ? ' has-dispute' : '') + '" onclick="openDayLogs(\'' + esc(d.date) + '\')">';
 5841:                 h += '<div class="cal-day-head">';
 5842:                 h += '<span class="cal-day-num">' + d.dayNum + '</span>';
 5843:                 h += '<span class="cal-day-badges">';
 5844:                 if (overrideCount > 0) h += '<span class="cal-ov-count">' + overrideCount + ' ov</span>';
 5845:                 if (disputeCount > 0) h += '<span class="cal-dispute-count">' + disputeCount + ' dispute</span>';
 5846:                 h += '<button type="button" class="tb-btn cal-log-btn" onclick="event.stopPropagation();openDayLogs(\'' + esc(d.date) + '\')">Logs</button>';
 5847:                 h += '</span>';
 5848:                 h += '</div>';
 5849:                 h += '<div class="cal-chip-wrap">' + content + '</div>';
 5850:                 h += '</div>';
 5851:             });
 5852: 
 5853:             h += '</div>';
 5854:             $('subCalGrid').innerHTML = h;
 5855:             ensureResponsiveTables('subCalGrid');
 5856:         }
 5857: 
 5858:         async function openSubCal(cid, name) {
 5859:             $('subCalModal').classList.add('open');
 5860:             $('subCalTitle').textContent = '&#x1F4C5; ' + name + ' - Calendar';
 5861:             $('subCalGrid').innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
 5862:             resetSubCalShareBox();
 5863: 
 5864:             const currentView = _s.subCalCtx && _s.subCalCtx.view ? _s.subCalCtx.view : 'GRID';
 5865:             const sameCustomer = _s.subCalCtx && String(_s.subCalCtx.customerId || '') === String(cid || '');
 5866:             const currentProductFilter = sameCustomer && _s.subCalCtx && _s.subCalCtx.productFilter ? _s.subCalCtx.productFilter : '';
 5867:             _s.subCalCtx = {
 5868:                 customerId: cid,
 5869:                 customerName: name,
 5870:                 month: $('monthSel').value,
 5871:                 view: currentView,
 5872:                 productFilter: currentProductFilter,
 5873:                 calendar: null,
 5874:                 customerDetail: (sameCustomer && _s.subCalCtx && _s.subCalCtx.customerDetail) ? _s.subCalCtx.customerDetail : null
 5875:             };
 5876: 
 5877:             try {
 5878:                 const month = $('monthSel').value;
 5879:                 const [cal, customerOut] = await Promise.all([
 5880:                     API.getCustomerCalendar(cid, month),
 5881:                     API.getCustomerDetail(cid).catch(() => null)
 5882:                 ]);
 5883:                 _s.subCalCtx.calendar = cal;
 5884:                 if (customerOut) {
 5885:                     _s.subCalCtx.customerDetail = {
 5886:                         customerId: customerOut.customerId,
 5887:                         name: customerOut.name,
 5888:                         mobile: customerOut.mobile,
 5889:                         address: customerOut.address,
 5890:                         areaId: customerOut.areaId,
 5891:                         lat: customerOut.lat,
 5892:                         lng: customerOut.lng
 5893:                     };
 5894:                 }
 5895:                 renderSubCalCalendar();
 5896:             } catch (e) {
 5897:                 $('subCalGrid').innerHTML = '<div style="color:var(--err)">' + e.message + '</div>';
 5898:             }
 5899:         }
 5900: 
 5901:         async function loadProducts() {
 5902:             try {
 5903:                 const prods = await API.getProducts();
 5904:                 let h = '<table><thead><tr><th>ID</th><th>Name</th><th>Category</th><th>Unit</th><th>Price</th><th>Status</th><th>Edit</th></tr></thead><tbody>';
 5905:                 prods.forEach(p => {
 5906:                     h += '<tr><td>' + esc(p.productId) + '</td><td>' + esc(p.name) + '</td><td>' + (p.category || '-') + '</td><td>' + (p.unit || '') + '</td>';
 5907:                     h += '<td>Rs ' + (p.price || 0) + '</td><td><span class="st ' + (p.status === 'ACTIVE' ? 'st-a' : 'st-s') + '">' + p.status + '</span></td>';
 5908:                     h += '<td><button class="tb-btn" onclick="openEditProd(\'' + p.productId + '\',\'' + esc(p.name) + '\',\'' + (p.category || '') + '\',\'' + (p.unit || '') + '\',' + (p.price || 0) + ',\'' + p.status + '\')">&#x270E;</button></td></tr>';
 5909:                 });
 5910:                 h += '</tbody></table>';
 5911:                 $('prodList').innerHTML = h;
 5912:                 ensureResponsiveTables('prodList');
 5913:             } catch (e) { $('prodList').innerHTML = '<div style="color:var(--err)">' + e.message + '</div>'; }
 5914:         }
 5915: 
 5916:         async function addProduct() {
 5917:             try {
 5918:                 await API.createProduct({
 5919:                     productId: $('newProdId').value.trim(), name: $('newProdName').value.trim(),
 5920:                     unit: $('newProdUnit').value.trim(), price: Number($('newProdPrice').value) || 0,
 5921:                     category: $('newProdCat').value
 5922:                 });
 5923:                 toast('Product added!', 'ok'); loadProducts();
 5924:             } catch (e) { toast(e.message, 'er'); }
 5925:         }
 5926: 
 5927:         /* --- USERS --- */
 5928:         async function loadUsers() {
 5929:             try {
 5930:                 const users = await API.getUsers();
 5931:                 _s.users = Array.isArray(users) ? users : [];
 5932:                 let h = '<table><thead><tr><th>Email</th><th>Name</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead><tbody>';
 5933:                 users.forEach(u => {
 5934:                     const safeEmail = String(u.email || '').replace(/'/g, "\\'");
 5935:                     h += `<tr><td>${esc(u.email)}</td><td>${esc(u.name || '')}</td><td>${u.role}</td>
 5936:                     <td><span class="st ${u.status === 'ACTIVE' ? 'st-a' : 'st-s'}">${u.status}</span></td>
 5937:                     <td>
 5938:                         <button class="tb-btn" onclick="openEditUser('${safeEmail}','${esc(u.name || '')}', '${u.role}', '${u.status}')">&#x270E;</button>
 5939:                         <button class="tb-btn" onclick="resetUserPasswordFlow('${safeEmail}')">Reset Password</button>
 5940:                     </td></tr>`;
 5941:                 });
 5942:                 h += '</tbody></table>';
 5943:                 $('userList').innerHTML = h;
 5944:                 ensureResponsiveTables('userList');
 5945:             } catch (e) { $('userList').innerHTML = `<div style="color:var(--err)">${esc(e.message)}</div>`; }
 5946:         }
 5947: 
 5948:         async function addUser() {
 5949:             try {
 5950:                 await API.createUser({ email: $('newUserEmail').value.trim(), name: $('newUserName').value.trim(), role: $('newUserRole').value });
 5951:                 toast('User added!', 'ok'); loadUsers();
 5952:             } catch (e) { toast(e.message, 'er'); }
 5953:         }
 5954: 
 5955:         async function resetUserPasswordFlow(email) {
 5956:             const targetEmail = String(email || '').trim().toLowerCase();
 5957:             if (!targetEmail) {
 5958:                 toast('Invalid user email', 'er');
 5959:                 return;
 5960:             }
 5961:             const reason = prompt('Reason for hard reset', 'Admin hard reset');
 5962:             if (reason === null) return;
 5963:             const customPassword = prompt('Set custom password (leave blank for auto-generated)', '');
 5964: 
 5965:             const payload = {
 5966:                 reason: String(reason || 'Admin hard reset').trim(),
 5967:                 forceSignOut: true
 5968:             };
 5969:             if (customPassword !== null && String(customPassword).trim()) {
 5970:                 payload.newPassword = String(customPassword).trim();
 5971:             }
 5972: 
 5973:             try {
 5974:                 const out = await API.resetUserPassword(targetEmail, payload);
 5975:                 const tempPassword = String(out?.temporaryPassword || '');
 5976:                 if (tempPassword && navigator.clipboard && navigator.clipboard.writeText) {
 5977:                     await navigator.clipboard.writeText(tempPassword);
 5978:                 }
 5979:                 const mode = out?.simulated ? 'SIMULATED (dev mode)' : 'SUCCESS';
 5980:                 alert(
 5981:                     'Password reset completed for ' + targetEmail + '\n' +
 5982:                     'Status: ' + mode + '\n' +
 5983:                     'Temporary Password: ' + tempPassword + '\n\n' +
 5984:                     'Temporary password copied to clipboard when supported.'
 5985:                 );
 5986:                 toast('Password reset complete', 'ok');
 5987:                 await loadUsers();
 5988:             } catch (e) {
 5989:                 toast(e.message || 'Unable to reset password', 'er');
 5990:             }
 5991:         }
 5992: 
 5993:         async function showPasswordResetAudit() {
 5994:             openQuickListModal('Password Reset Audit');
 5995:             try {
 5996:                 const rows = await API.listUserPasswordResets({ limit: 50 });
 5997:                 if (!Array.isArray(rows) || !rows.length) {
 5998:                     $('quickListBody').innerHTML = '<div class="muted">No password reset records found.</div>';
 5999:                     return;
 6000:                 }
 6001:                 let h = '<table><thead><tr><th>Time</th><th>User</th><th>Status</th><th>Mode</th><th>By</th><th>Reason</th><th>Error</th></tr></thead><tbody>';
 6002:                 rows.forEach((r) => {
 6003:                     h += '<tr>';
 6004:                     h += '<td>' + esc(String(r.createdAt || '').replace('T', ' ').slice(0, 19) || '-') + '</td>';
 6005:                     h += '<td><b>' + esc(r.userEmail || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(r.userUid || '-') + '</div></td>';
 6006:                     h += '<td>' + esc(r.status || '-') + '</td>';
 6007:                     h += '<td>' + esc(r.firebaseMode || '-') + '</td>';
 6008:                     h += '<td>' + esc(r.initiatedBy || '-') + '</td>';
 6009:                     h += '<td>' + esc(r.reason || '-') + '</td>';
 6010:                     h += '<td>' + esc(r.errorMessage || '-') + '</td>';
 6011:                     h += '</tr>';
 6012:                 });
 6013:                 h += '</tbody></table>';
 6014:                 $('quickListBody').innerHTML = h;
 6015:                 ensureResponsiveTables('quickListBody');
 6016:             } catch (e) {
 6017:                 $('quickListBody').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load reset audit') + '</div>';
 6018:             }
 6019:         }
 6020: 
 6021:         function openEditUser(email, name, role, status) {
 6022:             $('editUserModal').classList.add('open');
 6023:             $('euEmail').value = email;
 6024:             $('euName').value = name;
 6025:             $('euRole').value = role;
 6026:             $('euStatus').value = status;
 6027:         }
 6028: 
 6029:         async function saveUserEdit() {
 6030:             try {
 6031:                 await API.updateUser($('euEmail').value, {
 6032:                     name: $('euName').value,
 6033:                     role: $('euRole').value,
 6034:                     status: $('euStatus').value
 6035:                 });
 6036:                 toast('User updated', 'ok');
 6037:                 $('editUserModal').classList.remove('open');
 6038:                 loadUsers();
 6039:             } catch (e) { toast(e.message, 'er'); }
 6040:         }
 6041: 
 6042:         /* --- TRACKING --- */
 6043:         function getTrackFilters() {
 6044:             return {
 6045:                 date: $('trackDate') ? $('trackDate').value : '',
 6046:                 shift: $('trackShift') ? $('trackShift').value : '',
 6047:                 areaId: $('trackArea') ? $('trackArea').value : '',
 6048:                 productId: $('trackProduct') ? $('trackProduct').value : '',
 6049:                 deliveryUserId: $('trackUser') ? $('trackUser').value : '',
 6050:                 marketingBy: $('trackMarketing') ? $('trackMarketing').value : '',
 6051:                 status: $('trackStatus') ? $('trackStatus').value : '',
 6052:                 orderMode: $('trackOrderMode') ? $('trackOrderMode').value : 'IMPORT',
 6053:                 customerId: $('trackCustomerId') ? String($('trackCustomerId').value || '').trim() : '',
 6054:                 search: $('trackSearch') ? String($('trackSearch').value || '').trim() : ''
 6055:             };
 6056:         }
 6057: 
 6058:         function applyTrackQuickFilter(field, value) {
 6059:             const target = $(field);
 6060:             if (!target) return;
 6061:             target.value = value || '';
 6062:             loadTracking();
 6063:         }
 6064: 
 6065:         function applyTrackingFiltersFromUrl() {
 6066:             const params = new URLSearchParams(window.location.search || '');
 6067:             const hasTrackingIntent = params.get('view') === 'track' || params.get('trk_date') || params.get('trk_customer') || params.get('trk_order');
 6068:             if (!hasTrackingIntent) return false;
 6069:             const mappings = [
 6070:                 ['trackDate', 'trk_date'],
 6071:                 ['trackShift', 'trk_shift'],
 6072:                 ['trackArea', 'trk_area'],
 6073:                 ['trackProduct', 'trk_product'],
 6074:                 ['trackUser', 'trk_user'],
 6075:                 ['trackMarketing', 'trk_marketing'],
 6076:                 ['trackStatus', 'trk_status'],
 6077:                 ['trackOrderMode', 'trk_order'],
 6078:                 ['trackCustomerId', 'trk_customer'],
 6079:                 ['trackSearch', 'trk_search']
 6080:             ];
 6081:             mappings.forEach(([id, key]) => {
 6082:                 const el = $(id);
 6083:                 if (!el) return;
 6084:                 const value = params.get(key);
 6085:                 if (value !== null) el.value = value;
 6086:             });
 6087:             return true;
 6088:         }
 6089: 
 6090:         async function shareTrackingFilter() {
 6091:             const filters = getTrackFilters();
 6092:             if (!filters.date) {
 6093:                 toast('Date is required for sharing', 'wa');
 6094:                 return;
 6095:             }
 6096:             const params = buildTrackingShareParams(filters);
 6097:             const deliveryTrackPath = '/delivery.html';
 6098:             const shareUrl = window.location.origin + deliveryTrackPath + '?' + params.toString();
 6099:             try {
 6100:                 if (navigator.clipboard && navigator.clipboard.writeText) {
 6101:                     await navigator.clipboard.writeText(shareUrl);
 6102:                     toast('Delivery filter link copied', 'ok');
 6103:                 } else {
 6104:                     throw new Error('Clipboard unavailable');
 6105:                 }
 6106:             } catch (_e) {
 6107:                 toast('Unable to copy filter link', 'er');
 6108:             }
 6109:         }
 6110: 
 6111:         function buildTrackingShareParams(filters) {
 6112:             const f = filters && typeof filters === 'object' ? filters : getTrackFilters();
 6113:             const params = new URLSearchParams(window.location.search || '');
 6114:             params.set('view', 'track');
 6115:             const map = {
 6116:                 trk_date: f.date,
 6117:                 trk_shift: f.shift,
 6118:                 trk_area: f.areaId,
 6119:                 trk_product: f.productId,
 6120:                 trk_user: f.deliveryUserId,
 6121:                 trk_marketing: f.marketingBy,
 6122:                 trk_status: f.status,
 6123:                 trk_order: f.orderMode,
 6124:                 trk_customer: f.customerId,
 6125:                 trk_search: f.search
 6126:             };
 6127:             Object.keys(map).forEach((k) => {
 6128:                 const v = String(map[k] || '').trim();
 6129:                 if (v) params.set(k, v);
 6130:                 else params.delete(k);
 6131:             });
 6132:             return params;
 6133:         }
 6134: 
 6135:         function openRequestsFromTracking() {
 6136:             const filters = getTrackFilters();
 6137:             showTab('pRequests');
 6138:             if ($('reqDeliveryFilter')) $('reqDeliveryFilter').value = filters.deliveryUserId || '';
 6139:             if ($('reqMarketingFilter')) $('reqMarketingFilter').value = filters.marketingBy || '';
 6140:             if ($('reqProduct')) $('reqProduct').value = filters.productId || '';
 6141:             if ($('reqCustomerId')) $('reqCustomerId').value = filters.customerId || '';
 6142:             if ($('reqSearch')) $('reqSearch').value = filters.search || '';
 6143:             if ($('reqStatus')) $('reqStatus').value = 'PENDING';
 6144:             loadRequests();
 6145:         }
 6146: 
 6147:         function getTrackOrderMode(filters) {
 6148:             const src = filters && typeof filters === 'object' ? filters : getTrackFilters();
 6149:             return String(src.orderMode || 'IMPORT').trim().toUpperCase() || 'IMPORT';
 6150:         }
 6151: 
 6152:         function compareTrackImportOrder(a, b) {
 6153:             const aPk = Number(a.customerPk || 0) || Number.MAX_SAFE_INTEGER;
 6154:             const bPk = Number(b.customerPk || 0) || Number.MAX_SAFE_INTEGER;
 6155:             if (aPk !== bPk) return aPk - bPk;
 6156:             const aDelivery = Number(a.deliveryId || a.id || 0) || 0;
 6157:             const bDelivery = Number(b.deliveryId || b.id || 0) || 0;
 6158:             if (aDelivery !== bDelivery) return aDelivery - bDelivery;
 6159:             return String(a.productName || a.productId || '').localeCompare(String(b.productName || b.productId || ''));
 6160:         }
 6161: 
 6162:         function trackExtractSavedRouteCustomerIds(entry) {
 6163:             const route = entry && entry.route && typeof entry.route === 'object' ? entry.route : {};
 6164:             const ids = Array.isArray(route.customerIds)
 6165:                 ? route.customerIds
 6166:                 : Array.isArray(route.customers)
 6167:                     ? route.customers.map((row) => row && (row.customerId || row.id || row.customer_id)).filter(Boolean)
 6168:                     : [];
 6169:             return ids.map((id) => String(id || '').trim()).filter(Boolean);
 6170:         }
 6171: 
 6172:         async function trackLoadSavedRouteSequenceMap(filters, rows) {
 6173:             const explicitAreaId = String(filters?.areaId || '').trim();
 6174:             let areaId = explicitAreaId;
 6175:             if (!areaId) {
 6176:                 const uniqueAreas = Array.from(new Set((Array.isArray(rows) ? rows : []).map((row) => String(row.areaId || '').trim()).filter(Boolean)));
 6177:                 if (uniqueAreas.length === 1) areaId = uniqueAreas[0];
 6178:             }
 6179:             if (!areaId) return new Map();
 6180: 
 6181:             const date = String(filters?.date || '').trim();
 6182:             const shift = String(filters?.shift || '').trim().toUpperCase();
 6183:             const deliveryUserId = String(filters?.deliveryUserId || '').trim().toLowerCase();
 6184:             const routesOut = await API.getSavedRoutes();
 6185:             const routes = Array.isArray(routesOut) ? routesOut : [];
 6186:             const matches = routes.filter((entry) => {
 6187:                 if (String(entry?.areaId || '').trim() !== areaId) return false;
 6188:                 if (date && entry?.date && String(entry.date).trim() !== date) return false;
 6189:                 if (shift && entry?.shift && String(entry.shift).trim().toUpperCase() !== shift) return false;
 6190:                 if (deliveryUserId) {
 6191:                     const savedDeliveryUser = String(entry?.route?.deliveryUser || entry?.route?.driverId || '').trim().toLowerCase();
 6192:                     if (savedDeliveryUser && savedDeliveryUser !== deliveryUserId) return false;
 6193:                 }
 6194:                 return trackExtractSavedRouteCustomerIds(entry).length > 0;
 6195:             });
 6196:             matches.sort((a, b) => new Date(b?.savedAt || 0).getTime() - new Date(a?.savedAt || 0).getTime());
 6197:             const customerIds = matches.length ? trackExtractSavedRouteCustomerIds(matches[0]) : [];
 6198:             return new Map(customerIds.map((customerId, idx) => [String(customerId), idx + 1]));
 6199:         }
 6200: 
 6201:         function sortTrackDeliveries(deliveries, orderMode) {
 6202:             const rows = Array.isArray(deliveries) ? deliveries.slice() : [];
 6203:             const mode = String(orderMode || 'IMPORT').trim().toUpperCase() || 'IMPORT';
 6204:             rows.sort((a, b) => {
 6205:                 if (mode === 'SAVED_ROUTE') {
 6206:                     const aSeq = Number(a.savedSequence || 0) || Number.MAX_SAFE_INTEGER;
 6207:                     const bSeq = Number(b.savedSequence || 0) || Number.MAX_SAFE_INTEGER;
 6208:                     if (aSeq !== bSeq) return aSeq - bSeq;
 6209:                     return compareTrackImportOrder(a, b);
 6210:                 }
 6211:                 if (mode === 'NAME') {
 6212:                     const byName = String(a.customerName || '').localeCompare(String(b.customerName || ''));
 6213:                     if (byName !== 0) return byName;
 6214:                     return compareTrackImportOrder(a, b);
 6215:                 }
 6216:                 return compareTrackImportOrder(a, b);
 6217:             });
 6218:             return rows;
 6219:         }
 6220:         function trackStatusPill(status) {
 6221:             const st = String(status || '').toUpperCase();
 6222:             if (st === 'DONE') return '<span class="track-ops-pill done">DONE</span>';
 6223:             if (st === 'SKIPPED') return '<span class="track-ops-pill skipped">SKIPPED</span>';
 6224:             return '<span class="track-ops-pill pending">PENDING</span>';
 6225:         }
 6226: 
 6227:         function normalizeTrackDeliveryRows(payload) {
 6228:             if (Array.isArray(payload)) return payload;
 6229:             if (payload && Array.isArray(payload.deliveries)) return payload.deliveries;
 6230:             if (payload && Array.isArray(payload.customers)) return payload.customers;
 6231:             if (payload && Array.isArray(payload.items)) return payload.items;
 6232:             return [];
 6233:         }
 6234: 
 6235:         function toCsvField(value) {
 6236:             const raw = String(value === null || value === undefined ? '' : value);
 6237:             if (!/[",\n]/.test(raw)) return raw;
 6238:             return '"' + raw.replace(/"/g, '""') + '"';
 6239:         }
 6240: 
 6241:         function trackExportCsv() {
 6242:             const rows = Array.isArray(_s.trackRows) ? _s.trackRows : [];
 6243:             if (!rows.length) {
 6244:                 toast('No delivery rows to export', 'wa');
 6245:                 return;
 6246:             }
 6247:             const header = [
 6248:                 'Date',
 6249:                 'Customer',
 6250:                 'Customer ID',
 6251:                 'Phone',
 6252:                 'Product',
 6253:                 'Qty',
 6254:                 'Area',
 6255:                 'Shift',
 6256:                 'Delivery User',
 6257:                 'Marketing',
 6258:                 'Status'
 6259:             ];
 6260:             const body = rows.map((r) => [
 6261:                 String(r.date || '').slice(0, 10),
 6262:                 r.customerName || '',
 6263:                 r.customerId || '',
 6264:                 r.mobile || '',
 6265:                 r.productName || r.productId || '',
 6266:                 Number(r.qty || 0),
 6267:                 r.areaName || r.areaId || '',
 6268:                 r.shift || '',
 6269:                 r.assignedDeliveryUser || '',
 6270:                 r.marketingBy || '',
 6271:                 r.status || ''
 6272:             ]);
 6273:             const csv = [header, ...body]
 6274:                 .map((line) => line.map((v) => toCsvField(v)).join(','))
 6275:                 .join('\n');
 6276:             const fileName = 'delivery_list_' + String(($('trackDate') && $('trackDate').value) || new Date().toISOString().slice(0, 10)) + '.csv';
 6277:             if (typeof window.EarlyBirdDownloadTextAsFile === 'function') {
 6278:                 window.EarlyBirdDownloadTextAsFile(csv, fileName, 'text/csv');
 6279:                 toast('CSV exported', 'ok');
 6280:                 return;
 6281:             }
 6282:             const blob = new Blob([csv], { type: 'text/csv' });
 6283:             const url = URL.createObjectURL(blob);
 6284:             const a = document.createElement('a');
 6285:             a.href = url;
 6286:             a.download = fileName;
 6287:             a.click();
 6288:             URL.revokeObjectURL(url);
 6289:             toast('CSV exported', 'ok');
 6290:         }
 6291: 
 6292:         async function trackCopyWhatsapp() {
 6293:             const rows = Array.isArray(_s.trackRows) ? _s.trackRows : [];
 6294:             if (!rows.length) {
 6295:                 toast('No delivery rows to copy', 'wa');
 6296:                 return;
 6297:             }
 6298:             const lines = [];
 6299:             lines.push('EarlyBird Delivery List');
 6300:             lines.push('Date: ' + String(($('trackDate') && $('trackDate').value) || new Date().toISOString().slice(0, 10)));
 6301:             lines.push('Total Rows: ' + rows.length);
 6302:             lines.push('');
 6303:             rows.forEach((r, idx) => {
 6304:                 lines.push(
 6305:                     (idx + 1) + '. '
 6306:                     + String(r.customerName || r.customerId || '-')
 6307:                     + ' | ' + String(r.mobile || '-')
 6308:                     + ' | ' + String(r.productName || r.productId || '-')
 6309:                     + ' | Qty ' + Number(r.qty || 0)
 6310:                     + ' | ' + String(r.areaName || r.areaId || '-')
 6311:                     + ' | ' + String(r.shift || '-')
 6312:                     + ' | ' + String(r.assignedDeliveryUser || '-')
 6313:                 );
 6314:             });
 6315:             const text = lines.join('\n');
 6316:             try {
 6317:                 if (navigator.clipboard && navigator.clipboard.writeText) {
 6318:                     await navigator.clipboard.writeText(text);
 6319:                     toast('Delivery list copied for WhatsApp', 'ok');
 6320:                     return;
 6321:                 }
 6322:             } catch (_e) {
 6323:                 // fall through
 6324:             }
 6325:             prompt('Copy delivery list text', text);
 6326:         }
 6327: 
 6328:         function trackBuildBoySheetGroups(rows) {
 6329:             const safeRows = Array.isArray(rows) ? rows : [];
 6330:             const groups = new Map();
 6331:             safeRows.forEach((row) => {
 6332:                 const key = String(row?.assignedDeliveryName || row?.assignedDeliveryUser || 'UNASSIGNED').trim() || 'UNASSIGNED';
 6333:                 if (!groups.has(key)) {
 6334:                     groups.set(key, {
 6335:                         boyName: key,
 6336:                         totalQty: 0,
 6337:                         totalRows: 0,
 6338:                         pending: 0,
 6339:                         done: 0,
 6340:                         skipped: 0,
 6341:                         rows: []
 6342:                     });
 6343:                 }
 6344:                 const group = groups.get(key);
 6345:                 const qty = Number(row?.qty || 0) || 0;
 6346:                 const status = String(row?.status || 'PENDING').toUpperCase();
 6347:                 group.totalRows += 1;
 6348:                 if (status !== 'SKIPPED') group.totalQty += qty;
 6349:                 if (status === 'DONE') group.done += 1;
 6350:                 else if (status === 'SKIPPED') group.skipped += 1;
 6351:                 else group.pending += 1;
 6352:                 group.rows.push(row);
 6353:             });
 6354:             return Array.from(groups.values())
 6355:                 .sort((a, b) => a.boyName.localeCompare(b.boyName));
 6356:         }
 6357: 
 6358:         function trackBuildBoySheetText(rows) {
 6359:             const groups = trackBuildBoySheetGroups(rows);
 6360:             const dateValue = String(($('trackDate') && $('trackDate').value) || new Date().toISOString().slice(0, 10));
 6361:             const shiftValue = String(($('trackShift') && $('trackShift').value) || 'ALL');
 6362:             const lines = [];
 6363:             lines.push('EarlyBird Delivery Boy Sheets');
 6364:             lines.push('Date: ' + dateValue + ' | Shift: ' + shiftValue);
 6365:             lines.push('');
 6366:             groups.forEach((group) => {
 6367:                 lines.push('Delivery Boy: ' + group.boyName);
 6368:                 lines.push('Customers: ' + group.totalRows + ' | Total Qty: ' + fmt(group.totalQty) + ' | Pending: ' + group.pending + ' | Done: ' + group.done);
 6369:                 group.rows.forEach((row, idx) => {
 6370:                     const status = String(row?.status || 'PENDING').toUpperCase();
 6371:                     const parts = [
 6372:                         (idx + 1) + '. ' + String(row?.customerName || row?.customerId || '-'),
 6373:                         'Qty ' + fmt(Number(row?.qty || 0) || 0),
 6374:                         String(row?.areaName || row?.areaId || '-'),
 6375:                         String(row?.mobile || '-'),
 6376:                         String(row?.address || '-'),
 6377:                         String(row?.productName || row?.productId || '-'),
 6378:                         status
 6379:                     ];
 6380:                     lines.push(parts.join(' | '));
 6381:                 });
 6382:                 lines.push('');
 6383:             });
 6384:             return lines.join('\n').trim();
 6385:         }
 6386: 
 6387:         async function trackCopyBoySheets() {
 6388:             const rows = Array.isArray(_s.trackRows) ? _s.trackRows : [];
 6389:             if (!rows.length) {
 6390:                 toast('No delivery rows to share', 'wa');
 6391:                 return;
 6392:             }
 6393:             const text = trackBuildBoySheetText(rows);
 6394:             try {
 6395:                 if (navigator.clipboard && navigator.clipboard.writeText) {
 6396:                     await navigator.clipboard.writeText(text);
 6397:                     toast('Delivery-boy lists copied', 'ok');
 6398:                     return;
 6399:                 }
 6400:             } catch (_e) {
 6401:                 // fall through
 6402:             }
 6403:             prompt('Copy delivery-boy lists', text);
 6404:         }
 6405: 
 6406:         function trackPrintDeliverySheets() {
 6407:             const rows = Array.isArray(_s.trackRows) ? _s.trackRows : [];
 6408:             if (!rows.length) {
 6409:                 toast('No delivery rows to print', 'wa');
 6410:                 return;
 6411:             }
 6412:             const groups = trackBuildBoySheetGroups(rows);
 6413:             const dateValue = String(($('trackDate') && $('trackDate').value) || new Date().toISOString().slice(0, 10));
 6414:             const shiftValue = String(($('trackShift') && $('trackShift').value) || 'ALL');
 6415:             const escHtml = (value) => String(value === null || value === undefined ? '' : value)
 6416:                 .replace(/&/g, '&amp;')
 6417:                 .replace(/</g, '&lt;')
 6418:                 .replace(/>/g, '&gt;')
 6419:                 .replace(/"/g, '&quot;');
 6420:             const sections = groups.map((group) => {
 6421:                 const body = group.rows.map((row, idx) => {
 6422:                     const status = String(row?.status || 'PENDING').toUpperCase();
 6423:                     return '<tr>'
 6424:                         + '<td>' + (idx + 1) + '</td>'
 6425:                         + '<td><strong>' + escHtml(row?.customerName || row?.customerId || '-') + '</strong><div class="sheet-sub">' + escHtml(row?.customerId || '-') + '</div></td>'
 6426:                         + '<td>' + fmt(Number(row?.qty || 0) || 0) + '</td>'
 6427:                         + '<td>' + escHtml(row?.address || '-') + '</td>'
 6428:                         + '<td>' + escHtml(row?.mobile || '-') + '</td>'
 6429:                         + '<td>' + escHtml(row?.productName || row?.productId || '-') + '</td>'
 6430:                         + '<td>' + escHtml(row?.areaName || row?.areaId || '-') + '</td>'
 6431:                         + '<td>' + escHtml(status) + '</td>'
 6432:                         + '</tr>';
 6433:                 }).join('');
 6434:                 return '<section class="sheet-page">'
 6435:                     + '<div class="sheet-head">'
 6436:                     + '<div><div class="sheet-title">Delivery List</div><div class="sheet-meta">Date: ' + escHtml(dateValue) + ' | Shift: ' + escHtml(shiftValue) + '</div></div>'
 6437:                     + '<div class="sheet-boy">' + escHtml(group.boyName) + '</div>'
 6438:                     + '</div>'
 6439:                     + '<div class="sheet-kpis">'
 6440:                     + '<div class="sheet-kpi"><span>Customers</span><strong>' + group.totalRows + '</strong></div>'
 6441:                     + '<div class="sheet-kpi"><span>Total Qty</span><strong>' + fmt(group.totalQty) + '</strong></div>'
 6442:                     + '<div class="sheet-kpi"><span>Pending</span><strong>' + group.pending + '</strong></div>'
 6443:                     + '<div class="sheet-kpi"><span>Done</span><strong>' + group.done + '</strong></div>'
 6444:                     + '</div>'
 6445:                     + '<table class="sheet-table"><thead><tr><th>#</th><th>Name</th><th>Qty</th><th>Address</th><th>Mobile</th><th>Product</th><th>Area</th><th>Status</th></tr></thead><tbody>' + body + '</tbody></table>'
 6446:                     + '</section>';
 6447:             }).join('');
 6448:             const html = '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Delivery Boy Sheets</title><style>'
 6449:                 + 'body{font-family:Arial,sans-serif;margin:0;padding:24px;background:#f8fafc;color:#0f172a}'
 6450:                 + '.sheet-page{background:#fff;border:1px solid #cbd5e1;border-radius:14px;padding:20px;margin:0 auto 24px;max-width:1100px;page-break-after:always;box-shadow:0 10px 30px rgba(15,23,42,.08)}'
 6451:                 + '.sheet-page:last-child{page-break-after:auto}'
 6452:                 + '.sheet-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:16px}'
 6453:                 + '.sheet-title{font-size:24px;font-weight:700}'
 6454:                 + '.sheet-meta{font-size:13px;color:#475569;margin-top:4px}'
 6455:                 + '.sheet-boy{font-size:20px;font-weight:700;background:#dbeafe;color:#1d4ed8;padding:10px 14px;border-radius:12px}'
 6456:                 + '.sheet-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:16px}'
 6457:                 + '.sheet-kpi{background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:10px 12px}'
 6458:                 + '.sheet-kpi span{display:block;font-size:11px;color:#475569;text-transform:uppercase;letter-spacing:.04em}'
 6459:                 + '.sheet-kpi strong{display:block;font-size:20px;margin-top:4px}'
 6460:                 + '.sheet-table{width:100%;border-collapse:collapse;font-size:13px}'
 6461:                 + '.sheet-table th,.sheet-table td{border:1px solid #cbd5e1;padding:8px 10px;text-align:left;vertical-align:top}'
 6462:                 + '.sheet-table th{background:#e2e8f0;font-size:12px;text-transform:uppercase;letter-spacing:.03em}'
 6463:                 + '.sheet-sub{font-size:11px;color:#64748b;margin-top:2px}'
 6464:                 + '@media print{body{background:#fff;padding:0}.sheet-page{box-shadow:none;border:0;border-radius:0;margin:0;max-width:none;padding:12mm}}'
 6465:                 + '</style></head><body>' + sections + '<script>window.onload=function(){setTimeout(function(){window.print();},150);};<\/script></body></html>';
 6466:             const win = window.open('', '_blank', 'noopener,noreferrer');
 6467:             if (!win) {
 6468:                 toast('Popup blocked. Allow popups to print delivery sheets', 'wa');
 6469:                 return;
 6470:             }
 6471:             win.document.open();
 6472:             win.document.write(html);
 6473:             win.document.close();
 6474:         }
 6475: 
 6476:         function buildTrackSummaryFromRows(rows) {
 6477:             const safeRows = Array.isArray(rows) ? rows : [];
 6478:             const out = {
 6479:                 total: 0,
 6480:                 done: 0,
 6481:                 pending: 0,
 6482:                 skipped: 0,
 6483:                 totalQty: 0,
 6484:                 byDeliveryUser: {},
 6485:                 byArea: {},
 6486:                 byMarketing: {},
 6487:                 byProduct: {}
 6488:             };
 6489:             safeRows.forEach((row) => {
 6490:                 const status = String(row?.status || 'PENDING').toUpperCase();
 6491:                 const qty = Number(row?.qty || 0) || 0;
 6492:                 const deliveryUser = String(row?.assignedDeliveryUser || 'UNASSIGNED').trim() || 'UNASSIGNED';
 6493:                 const areaId = String(row?.areaId || 'UNASSIGNED').trim() || 'UNASSIGNED';
 6494:                 const areaName = String(row?.areaName || areaId || 'Unassigned').trim() || areaId;
 6495:                 const marketingBy = String(row?.marketingBy || 'UNASSIGNED').trim().toLowerCase() || 'UNASSIGNED';
 6496:                 const productId = String(row?.productId || 'UNKNOWN').trim() || 'UNKNOWN';
 6497:                 const productName = String(row?.productName || productId || 'Unknown Product').trim() || productId;
 6498: 
 6499:                 out.total += 1;
 6500:                 if (status !== 'SKIPPED') {
 6501:                     out.totalQty += qty;
 6502:                 }
 6503:                 if (status === 'DONE') {
 6504:                     out.done += 1;
 6505:                 } else if (status === 'SKIPPED') {
 6506:                     out.skipped += 1;
 6507:                 } else {
 6508:                     out.pending += 1;
 6509:                 }
 6510: 
 6511:                 if (!out.byDeliveryUser[deliveryUser]) out.byDeliveryUser[deliveryUser] = { total: 0, done: 0, pending: 0 };
 6512:                 out.byDeliveryUser[deliveryUser].total += 1;
 6513:                 if (status === 'DONE') out.byDeliveryUser[deliveryUser].done += 1;
 6514:                 if (status === 'PENDING') out.byDeliveryUser[deliveryUser].pending += 1;
 6515: 
 6516:                 if (!out.byArea[areaId]) out.byArea[areaId] = { areaName, total: 0, done: 0 };
 6517:                 out.byArea[areaId].total += 1;
 6518:                 if (status === 'DONE') out.byArea[areaId].done += 1;
 6519: 
 6520:                 if (!out.byMarketing[marketingBy]) out.byMarketing[marketingBy] = { total: 0, done: 0 };
 6521:                 out.byMarketing[marketingBy].total += 1;
 6522:                 if (status === 'DONE') out.byMarketing[marketingBy].done += 1;
 6523: 
 6524:                 if (!out.byProduct[productId]) out.byProduct[productId] = { productName, total: 0, done: 0 };
 6525:                 out.byProduct[productId].total += 1;
 6526:                 if (status === 'DONE') out.byProduct[productId].done += 1;
 6527:             });
 6528:             return out;
 6529:         }
 6530: 
 6531:         async function trackMarkDone(deliveryId, qty) {
 6532:             if (!deliveryId) return;
 6533:             try {
 6534:                 const role = String(_s.role || '').toUpperCase();
 6535:                 let options = null;
 6536:                 if (role === 'ADMIN') {
 6537:                     const ask = confirm('Create same-day clarification request for delivery staff?');
 6538:                     if (ask) {
 6539:                         const note = prompt(
 6540:                             'Clarification note for delivery staff',
 6541:                             'Admin confirmed delivery. Please clarify why it was still pending.'
 6542:                         );
 6543:                         options = { requestClarification: true, clarificationNote: note || '' };
 6544:                     } else {
 6545:                         options = { requestClarification: false };
 6546:                     }
 6547:                 }
 6548:                 await API.markDeliveryDone(deliveryId, Number(qty || 0), 'Confirmed from tracking panel', options || undefined);
 6549:                 toast('Delivery marked done', 'ok');
 6550:                 loadTracking();
 6551:             } catch (e) { toast(e.message || 'Unable to mark done', 'er'); }
 6552:         }
 6553: 
 6554:         async function trackSkipDelivery(deliveryId) {
 6555:             if (!deliveryId) return;
 6556:             const reason = prompt('Skip reason', 'Skipped from tracking panel');
 6557:             if (reason === null) return;
 6558:             try {
 6559:                 await API.skipDelivery(deliveryId, reason || 'Skipped from tracking panel');
 6560:                 toast('Delivery skipped', 'ok');
 6561:                 loadTracking();
 6562:             } catch (e) { toast(e.message || 'Unable to skip delivery', 'er'); }
 6563:         }
 6564: 
 6565:         async function trackBackfillMissingLogs(filters) {
 6566:             const f = filters && typeof filters === 'object' ? filters : getTrackFilters();
 6567:             const date = String(f.date || '').slice(0, 10);
 6568:             if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
 6569:                 throw new Error('Valid date is required for backfill');
 6570:             }
 6571:             const today = new Date().toISOString().slice(0, 10);
 6572:             if (date > today) {
 6573:                 throw new Error('Backfill approval is allowed for today/past dates only');
 6574:             }
 6575:             const month = date.slice(0, 7);
 6576:             const dayIndex = Math.max(0, Number(date.slice(8, 10)) - 1);
 6577:             const params = {
 6578:                 area: f.areaId || '',
 6579:                 shift: f.shift || '',
 6580:                 productId: f.productId || '',
 6581:                 deliveryUserId: f.deliveryUserId || '',
 6582:                 search: f.search || '',
 6583:                 status: ''
 6584:             };
 6585:             const grid = await fetchMasterSheetGridChunked(month, params);
 6586:             const rows = Array.isArray(grid?.customers) ? grid.customers : [];
 6587:             const filteredRows = f.customerId
 6588:                 ? rows.filter((r) => String(r.customerId || '').trim() === String(f.customerId || '').trim())
 6589:                 : rows;
 6590: 
 6591:             let candidates = 0;
 6592:             let approved = 0;
 6593:             let failed = 0;
 6594: 
 6595:             for (const row of filteredRows) {
 6596:                 const day = Array.isArray(row.days) ? (row.days[dayIndex] || {}) : {};
 6597:                 const dayStatus = String(day.status || '').toUpperCase();
 6598:                 if (dayStatus === 'DONE') continue;
 6599:                 const dayQty = Number(day.qty || 0);
 6600:                 const expectedQty = Number(day.expectedQty || 0);
 6601:                 const qty = Number.isFinite(dayQty) && dayQty > 0 ? dayQty : expectedQty;
 6602:                 if (!Number.isFinite(qty) || qty <= 0) continue;
 6603:                 candidates += 1;
 6604:                 try {
 6605:                     await API.updateCell(
 6606:                         String(row.customerId || '').trim(),
 6607:                         date,
 6608:                         qty,
 6609:                         String(row.productId || '').trim(),
 6610:                         String(row.subscriptionId || '').trim()
 6611:                     );
 6612:                     approved += 1;
 6613:                 } catch (_e) {
 6614:                     failed += 1;
 6615:                 }
 6616:             }
 6617: 
 6618:             return { candidates, approved, failed };
 6619:         }
 6620: 
 6621:         async function trackMarkAllDone() {
 6622:             const filters = getTrackFilters();
 6623:             if (!filters.date) { toast('Tracking date is required', 'er'); return; }
 6624:             if (filters.status && String(filters.status).toUpperCase() !== 'PENDING') {
 6625:                 toast('Mark-all is supported for pending scope only. Clear status or select PENDING.', 'wa');
 6626:                 return;
 6627:             }
 6628:             if (!confirm('Mark all pending deliveries in current filter as done?')) return;
 6629:             try {
 6630:                 const role = String(_s.role || '').toUpperCase();
 6631:                 const options = {};
 6632:                 if (filters.deliveryUserId) options.deliveryUserId = filters.deliveryUserId;
 6633:                 if (filters.areaId) options.areaId = filters.areaId;
 6634:                 if (filters.productId) options.productId = filters.productId;
 6635:                 if (filters.marketingBy) options.marketingBy = filters.marketingBy;
 6636:                 if (filters.customerId) options.customerId = filters.customerId;
 6637:                 if (filters.search) options.search = filters.search;
 6638:                 if (role === 'ADMIN') {
 6639:                     const ask = confirm('Create same-day clarification requests for delivery staff?');
 6640:                     if (ask) {
 6641:                         const note = prompt(
 6642:                             'Clarification note for bulk confirmation',
 6643:                             'Admin confirmed pending deliveries in bulk. Please clarify why they were not closed on time.'
 6644:                         );
 6645:                         options.requestClarification = true;
 6646:                         options.clarificationNote = note || '';
 6647:                     } else {
 6648:                         options.requestClarification = false;
 6649:                     }
 6650:                 }
 6651:                 const out = await API.markAllDeliveriesDone(filters.date, filters.shift || '', options);
 6652:                 const markedDone = Number(out?.markedDone || 0);
 6653:                 toast('Marked done: ' + markedDone, 'ok');
 6654:                 if (Number(out?.clarificationRequested || 0) > 0) {
 6655:                     toast('Clarification requests created: ' + Number(out.clarificationRequested), 'in');
 6656:                 }
 6657:                 if (role === 'ADMIN') {
 6658:                     const backfillPrompt = markedDone > 0
 6659:                         ? 'Also approve missing delivery logs for this date/filter (rows where app did not create logs)?'
 6660:                         : 'No pending delivery logs were updated. Approve missing delivery rows by backfill now?';
 6661:                     const doBackfill = confirm(backfillPrompt);
 6662:                     if (doBackfill) {
 6663:                         const backfill = await trackBackfillMissingLogs(filters);
 6664:                         if (Number(backfill.approved || 0) > 0) {
 6665:                             toast('Backfilled & approved: ' + Number(backfill.approved), 'ok');
 6666:                         } else if (Number(backfill.candidates || 0) === 0) {
 6667:                             toast('No missing rows found for backfill', 'in');
 6668:                         }
 6669:                         if (Number(backfill.failed || 0) > 0) {
 6670:                             toast('Backfill failed rows: ' + Number(backfill.failed), 'wa');
 6671:                         }
 6672:                     } else if (markedDone === 0) {
 6673:                         toast('No pending delivery logs found for direct bulk approval', 'in');
 6674:                     }
 6675:                 }
 6676:                 loadTracking();
 6677:             } catch (e) { toast(e.message || 'Unable to mark all done', 'er'); }
 6678:         }
 6679: 
 6680:         async function trackRespondClarification(requestId) {
 6681:             if (!requestId) return;
 6682:             const response = prompt('Enter clarification response');
 6683:             if (!response) return;
 6684:             try {
 6685:                 await API.respondDeliveryClarification(requestId, response, 'RESOLVED');
 6686:                 toast('Clarification submitted', 'ok');
 6687:                 loadTracking();
 6688:             } catch (e) { toast(e.message || 'Unable to submit clarification', 'er'); }
 6689:         }
 6690: 
 6691:         function trackGetDeliveryRow(deliveryId) {
 6692:             const key = String(deliveryId || '').trim();
 6693:             if (!key) return null;
 6694:             if (_s.trackRowMap && _s.trackRowMap[key]) return _s.trackRowMap[key];
 6695:             const rows = Array.isArray(_s.trackRows) ? _s.trackRows : [];
 6696:             return rows.find((r) => String(r.deliveryId || r.id || '') === key) || null;
 6697:         }
 6698: 
 6699:         function trackBuildGeneratorStats(rows) {
 6700:             const list = Array.isArray(rows) ? rows : [];
 6701:             const out = {
 6702:                 morning: 0,
 6703:                 evening: 0,
 6704:                 totalQty: 0,
 6705:                 customers: 0,
 6706:                 delivered: 0,
 6707:                 pending: 0,
 6708:                 notDelivered: 0
 6709:             };
 6710:             const customerSet = new Set();
 6711:             list.forEach((r) => {
 6712:                 const shift = String(r?.shift || '').toUpperCase();
 6713:                 const status = String(r?.status || 'PENDING').toUpperCase();
 6714:                 const qty = Number(r?.qty || 0) || 0;
 6715:                 if (shift === 'EVENING') out.evening += 1;
 6716:                 else out.morning += 1;
 6717:                 if (status !== 'SKIPPED') {
 6718:                     out.totalQty += qty;
 6719:                 }
 6720:                 if (status === 'DONE') {
 6721:                     out.delivered += 1;
 6722:                 } else if (status === 'SKIPPED') {
 6723:                     out.notDelivered += 1;
 6724:                 } else {
 6725:                     out.pending += 1;
 6726:                 }
 6727:                 const cid = String(r?.customerId || '').trim();
 6728:                 if (cid) customerSet.add(cid);
 6729:             });
 6730:             out.customers = customerSet.size;
 6731:             return out;
 6732:         }
 6733: 
 6734:         function trackBuildMapLink(address) {
 6735:             const q = String(address || '').trim();
 6736:             if (!q) return '';
 6737:             return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
 6738:         }
 6739: 
 6740:         async function trackPromptQty(deliveryId) {
 6741:             const row = trackGetDeliveryRow(deliveryId);
 6742:             if (!row) {
 6743:                 toast('Delivery row not found', 'er');
 6744:                 return;
 6745:             }
 6746:             const currentQty = Number(row.qty || 0);
 6747:             const entered = prompt('Update quantity for this delivery', String(currentQty));
 6748:             if (entered === null) return;
 6749:             const nextQty = Number(entered);
 6750:             if (!Number.isFinite(nextQty) || nextQty < 0) {
 6751:                 toast('Enter a valid quantity', 'er');
 6752:                 return;
 6753:             }
 6754:             try {
 6755:                 await API.updateDeliveryQty(String(row.deliveryId || row.id || ''), nextQty);
 6756:                 toast('Quantity updated', 'ok');
 6757:                 loadTracking();
 6758:             } catch (e) {
 6759:                 toast(e.message || 'Unable to update quantity', 'er');
 6760:             }
 6761:         }
 6762: 
 6763:         async function trackAssignDeliveryBoy(deliveryId) {
 6764:             const row = trackGetDeliveryRow(deliveryId);
 6765:             if (!row) {
 6766:                 toast('Delivery row not found', 'er');
 6767:                 return;
 6768:             }
 6769:             await ensureUsersCache();
 6770:             const users = getDeliveryAssigneeUsers();
 6771:             const sample = users.slice(0, 12).map((u) => u.email).join(', ');
 6772:             const hint = sample ? ('\nAvailable: ' + sample) : '';
 6773:             const input = prompt(
 6774:                 'Delivery user email for this day. Leave blank to clear assignment.' + hint,
 6775:                 String(row.assignedDeliveryUser || '')
 6776:             );
 6777:             if (input === null) return;
 6778:             const target = String(input || '').trim();
 6779:             const subId = String(row.subId || '').trim();
 6780:             const date = String(row.date || '').slice(0, 10);
 6781:             if (!subId || !date) {
 6782:                 await trackRaiseRequestFromRow(
 6783:                     deliveryId,
 6784:                     'CHANGE_DELIVERY_BOY',
 6785:                     {
 6786:                         note: 'Change delivery boy to ' + (target || 'AUTO_ASSIGN'),
 6787:                         withProduct: false,
 6788:                         details: { deliveryUserId: target || null }
 6789:                     }
 6790:                 );
 6791:                 return;
 6792:             }
 6793:             try {
 6794:                 await API.setSubscriptionDeliveryAssigneeForDate(subId, date, target || null);
 6795:                 toast('Delivery user updated for day', 'ok');
 6796:                 loadTracking();
 6797:             } catch (e) {
 6798:                 toast(e.message || 'Unable to update delivery user', 'er');
 6799:             }
 6800:         }
 6801: 
 6802:         async function trackRaiseRequestFromRow(deliveryId, type, options = {}) {
 6803:             const row = trackGetDeliveryRow(deliveryId);
 6804:             if (!row || !row.customerId) {
 6805:                 toast('Customer context missing for request', 'er');
 6806:                 return;
 6807:             }
 6808:             const requestType = String(type || 'GENERAL').trim().toUpperCase() || 'GENERAL';
 6809:             let note = options.note;
 6810:             if (note === undefined) {
 6811:                 note = prompt(
 6812:                     options.promptLabel || ('Reason for ' + requestType),
 6813:                     options.noteDefault || (requestType + ' request from delivery generator')
 6814:                 );
 6815:                 if (note === null) return;
 6816:             }
 6817:             const payload = {
 6818:                 type: requestType,
 6819:                 customerId: String(row.customerId || '').trim(),
 6820:                 notes: String(note || '').trim() || (requestType + ' request'),
 6821:                 details: {
 6822:                     source: 'TRACK_GENERATOR',
 6823:                     date: String(row.date || '').slice(0, 10),
 6824:                     deliveryId: String(row.deliveryId || row.id || ''),
 6825:                     productId: row.productId || null,
 6826:                     productName: row.productName || null,
 6827:                     qty: Number(row.qty || 0),
 6828:                     shift: row.shift || null,
 6829:                     assignedDeliveryUser: row.assignedDeliveryUser || null,
 6830:                     ...(options.details && typeof options.details === 'object' ? options.details : {})
 6831:                 }
 6832:             };
 6833:             if (options.withProduct !== false && row.productId) {
 6834:                 payload.productId = String(row.productId);
 6835:             }
 6836:             try {
 6837:                 await API.submitDeliveryRequest(payload);
 6838:                 toast(requestType + ' request sent', 'ok');
 6839:                 loadTracking();
 6840:             } catch (e) {
 6841:                 toast(e.message || 'Unable to create request', 'er');
 6842:             }
 6843:         }
 6844: 
 6845:         async function trackHandleMoreAction(selectEl, deliveryId) {
 6846:             const action = String(selectEl && selectEl.value ? selectEl.value : '').trim();
 6847:             if (selectEl) selectEl.value = '';
 6848:             if (!action) return;
 6849:             const row = trackGetDeliveryRow(deliveryId);
 6850:             if (!row) {
 6851:                 toast('Delivery row not found', 'er');
 6852:                 return;
 6853:             }
 6854:             if (action === 'open_profile') {
 6855:                 if (row.customerId) openDetail(String(row.customerId));
 6856:                 else toast('Customer id missing', 'wa');
 6857:                 return;
 6858:             }
 6859:             if (action === 'change_boy') {
 6860:                 await trackAssignDeliveryBoy(deliveryId);
 6861:                 return;
 6862:             }
 6863:             if (action === 'pause') {
 6864:                 await trackRaiseRequestFromRow(deliveryId, 'PAUSE', {
 6865:                     promptLabel: 'Pause reason',
 6866:                     noteDefault: 'Pause requested from delivery generator'
 6867:                 });
 6868:                 return;
 6869:             }
 6870:             if (action === 'change_shift') {
 6871:                 const rawShift = prompt('Requested shift (MORNING or EVENING)', String(row.shift || 'MORNING'));
 6872:                 if (rawShift === null) return;
 6873:                 const requestedShift = String(rawShift || '').trim().toUpperCase();
 6874:                 if (requestedShift !== 'MORNING' && requestedShift !== 'EVENING') {
 6875:                     toast('Shift must be MORNING or EVENING', 'er');
 6876:                     return;
 6877:                 }
 6878:                 await trackRaiseRequestFromRow(deliveryId, 'SHIFT_CHANGE', {
 6879:                     note: 'Shift change to ' + requestedShift,
 6880:                     details: { requestedShift }
 6881:                 });
 6882:                 return;
 6883:             }
 6884:             if (action === 'add_product') {
 6885:                 const requestedProductId = prompt('Product ID to add', '');
 6886:                 if (requestedProductId === null) return;
 6887:                 const pid = String(requestedProductId || '').trim();
 6888:                 if (!pid) {
 6889:                     toast('Product ID is required', 'er');
 6890:                     return;
 6891:                 }
 6892:                 const qtyInput = prompt('Quantity for added product', '1');
 6893:                 if (qtyInput === null) return;
 6894:                 const requestedQty = Number(qtyInput);
 6895:                 if (!Number.isFinite(requestedQty) || requestedQty <= 0) {
 6896:                     toast('Valid quantity is required', 'er');
 6897:                     return;
 6898:                 }
 6899:                 await trackRaiseRequestFromRow(deliveryId, 'ADD_PRODUCT', {
 6900:                     note: 'Additional product request',
 6901:                     withProduct: false,
 6902:                     details: { requestedProductId: pid, requestedQty }
 6903:                 });
 6904:                 return;
 6905:             }
 6906:             if (action === 'add_note') {
 6907:                 const nextNote = prompt('Delivery note', String(row.notes || ''));
 6908:                 if (nextNote === null) return;
 6909:                 try {
 6910:                     await API.updateDeliveryQty(String(row.deliveryId || row.id || ''), Number(row.qty || 0), String(nextNote || ''));
 6911:                     toast('Delivery note saved', 'ok');
 6912:                     loadTracking();
 6913:                 } catch (e) {
 6914:                     toast(e.message || 'Unable to save note', 'er');
 6915:                 }
 6916:             }
 6917:         }
 6918: 
 6919:         async function loadTracking() {
 6920:             try {
 6921:                 const filters = getTrackFilters();
 6922:                 if (!filters.date) {
 6923:                     const today = new Date().toISOString().slice(0, 10);
 6924:                     filters.date = today;
 6925:                     if ($('trackDate')) $('trackDate').value = today;
 6926:                 }
 6927: 
 6928:                 const trackingParams = {
 6929:                     date: filters.date,
 6930:                     shift: filters.shift || '',
 6931:                     areaId: filters.areaId || '',
 6932:                     productId: filters.productId || '',
 6933:                     customerId: filters.customerId || '',
 6934:                     deliveryUserId: filters.deliveryUserId || '',
 6935:                     marketingBy: filters.marketingBy || '',
 6936:                     status: filters.status || '',
 6937:                     search: filters.search || ''
 6938:                 };
 6939: 
 6940:                 let deliveries = [];
 6941:                 let deliveriesError = '';
 6942:                 try {
 6943:                     const deliveriesOut = await API.getDeliveries(trackingParams);
 6944:                     deliveries = normalizeTrackDeliveryRows(deliveriesOut);
 6945:                 } catch (e) {
 6946:                     deliveriesError = String(e?.message || 'Unable to load delivery rows');
 6947:                     deliveries = [];
 6948:                 }
 6949:                 deliveries = Array.isArray(deliveries) ? deliveries.slice() : [];
 6950:                 const orderMode = getTrackOrderMode(filters);
 6951:                 if (orderMode === 'SAVED_ROUTE') {
 6952:                     try {
 6953:                         const savedRouteMap = await trackLoadSavedRouteSequenceMap(filters, deliveries);
 6954:                         deliveries.forEach((row) => {
 6955:                             row.savedSequence = savedRouteMap.get(String(row.customerId || '')) || null;
 6956:                         });
 6957:                     } catch (_e) {
 6958:                         deliveries.forEach((row) => { row.savedSequence = null; });
 6959:                     }
 6960:                 }
 6961:                 deliveries = sortTrackDeliveries(deliveries, orderMode);
 6962: 
 6963:                 _s.trackRows = deliveries.slice();
 6964:                 _s.trackRowMap = {};
 6965:                 deliveries.forEach((row) => {
 6966:                     const key = String(row.deliveryId || row.id || '').trim();
 6967:                     if (key) _s.trackRowMap[key] = row;
 6968:                 });
 6969: 
 6970:                 const summary = buildTrackSummaryFromRows(deliveries);
 6971:                 if ((!deliveries || !deliveries.length) && Number(summary.total || 0) === 0 && deliveriesError) {
 6972:                     throw new Error(deliveriesError);
 6973:                 }
 6974: 
 6975:                 let clarifications = [];
 6976:                 try {
 6977:                     const clarOut = await API.getDeliveryClarifications('PENDING', filters.date, 25);
 6978:                     clarifications = Array.isArray(clarOut?.items) ? clarOut.items : [];
 6979:                 } catch (_e) {
 6980:                     clarifications = [];
 6981:                 }
 6982: 
 6983:                 const role = String(_s.role || '').toUpperCase();
 6984:                 const shouldLoadDateDetail = role === 'ADMIN' && !!(
 6985:                     filters.customerId
 6986:                     || filters.areaId
 6987:                     || filters.deliveryUserId
 6988:                     || filters.productId
 6989:                     || filters.search
 6990:                     || filters.shift
 6991:                 );
 6992:                 let dateDetail = null;
 6993:                 if (shouldLoadDateDetail) {
 6994:                     try {
 6995:                         dateDetail = await API.getAdminDateDetail({
 6996:                             date: filters.date,
 6997:                             customerId: filters.customerId || '',
 6998:                             shift: filters.shift || '',
 6999:                             status: ''
 7000:                         });
 7001:                     } catch (_e) {
 7002:                         dateDetail = null;
 7003:                     }
 7004:                 }
 7005: 
 7006:                 const stats = trackBuildGeneratorStats(deliveries);
 7007:                 let h = '';
 7008:                 h += '<div class="track-gen-header" style="margin-top:12px">';
 7009:                 h += '<div><div class="track-gen-title">Delivery List Generator</div><div class="track-gen-subtitle">Filter, approve, and manage delivery actions from one panel</div></div>';
 7010:                 h += '<div class="track-ops-actions">';
 7011:                 h += '<button class="btn bp" onclick="loadTracking()">Refresh</button>';
 7012:                 h += '<button class="btn bg" onclick="trackMarkAllDone()">Bulk Approve Pending</button>';
 7013:                 h += '<button class="btn bm" onclick="trackExportCsv()">Export CSV</button>';
 7014:                 h += '<button class="btn bm" onclick="trackPrintDeliverySheets()">Print Boy Sheets</button>';
 7015:                 h += '<button class="btn bm" onclick="trackCopyBoySheets()">Copy Boy Lists</button>';
 7016:                 h += '<button class="btn bm" onclick="trackCopyWhatsapp()">Copy WhatsApp</button>';
 7017:                 h += '<button class="btn bm" onclick="shareTrackingFilter()">Save &amp; Share Filter</button>';
 7018:                 h += '<button class="btn bm" onclick="openRequestsFromTracking()">Open Requests</button>';
 7019:                 h += '</div></div>';
 7020: 
 7021:                 if (deliveriesError) {
 7022:                     h += '<div class="muted" style="margin:4px 0 8px">Tracking loaded with fallback mode';
 7023:                     if (deliveriesError) h += ' | rows: ' + esc(deliveriesError);
 7024:                     h += '</div>';
 7025:                 }
 7026: 
 7027:                 h += '<div class="track-gen-kpis">';
 7028:                 h += '<div class="sb"><span class="kl">Morning</span><span class="kv" style="color:#b45309">' + fmt(stats.morning) + '</span></div>';
 7029:                 h += '<div class="sb"><span class="kl">Evening</span><span class="kv" style="color:#7c3aed">' + fmt(stats.evening) + '</span></div>';
 7030:                 h += '<div class="sb"><span class="kl">Total Qty</span><span class="kv" style="color:#15803d">' + fmt(stats.totalQty) + '</span></div>';
 7031:                 h += '<div class="sb"><span class="kl">Customers</span><span class="kv" style="color:#1d4ed8">' + fmt(stats.customers) + '</span></div>';
 7032:                 h += '<div class="sb"><span class="kl">Delivered</span><span class="kv" style="color:var(--ok)">' + fmt(stats.delivered) + '</span></div>';
 7033:                 h += '<div class="sb"><span class="kl">Pending</span><span class="kv" style="color:var(--warn)">' + fmt(stats.pending) + '</span></div>';
 7034:                 h += '<div class="sb"><span class="kl">Not Delivered</span><span class="kv" style="color:var(--err)">' + fmt(stats.notDelivered) + '</span></div>';
 7035:                 h += '</div>';
 7036: 
 7037:                 h += '<div class="C" style="margin-top:12px"><h3>Delivery Rows</h3>';
 7038:                 h += '<div class="track-ops-list"><table><thead><tr><th>#</th><th>Customer</th><th>Phone</th><th>Product</th><th>Qty</th><th>Area</th><th>Shift</th><th>Delivery Boy</th><th>Status</th><th>Actions</th></tr></thead><tbody>';
 7039:                 if (!deliveries.length) {
 7040:                     h += '<tr><td colspan="10" class="track-gen-empty">No deliveries found for selected filters</td></tr>';
 7041:                 } else {
 7042:                     deliveries.forEach((d, idx) => {
 7043:                         const st = String(d.status || '').toUpperCase() || 'PENDING';
 7044:                         const safeId = String(d.deliveryId || d.id || '').replace(/'/g, "\\'");
 7045:                         const safeCustomerId = String(d.customerId || '').replace(/'/g, "\\'");
 7046:                         const qty = Number(d.qty || 0);
 7047:                         const tel = normalizePhoneForTel(d.mobile || '');
 7048:                         const mapUrl = trackBuildMapLink(d.address || '');
 7049:                         h += '<tr>';
 7050:                         h += '<td>' + (idx + 1) + '</td>';
 7051:                         h += '<td><b>' + esc(d.customerName || d.customerId || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(d.customerId || '-') + '</div></td>';
 7052:                         h += '<td>' + esc(d.mobile || '-') + '</td>';
 7053:                         h += '<td>' + esc(d.productName || d.productId || '-') + '</td>';
 7054:                         h += '<td>' + qty + '</td>';
 7055:                         h += '<td>' + esc(d.areaName || d.areaId || '-') + '</td>';
 7056:                         h += '<td>' + esc(d.shift || '-') + '</td>';
 7057:                         h += '<td>' + esc(d.assignedDeliveryName || d.assignedDeliveryUser || '-') + '</td>';
 7058:                         h += '<td>' + trackStatusPill(st) + '</td>';
 7059:                         h += '<td><div class="track-gen-actions">';
 7060:                         if (st === 'PENDING') {
 7061:                             h += '<button class="tb-btn btn-done" onclick="trackMarkDone(\'' + safeId + '\',' + qty + ')">Done</button>';
 7062:                             h += '<button class="tb-btn btn-skip" onclick="trackSkipDelivery(\'' + safeId + '\')">Skip</button>';
 7063:                         } else {
 7064:                             h += '<span style="color:var(--muted);font-size:10px;padding:0 4px">Closed</span>';
 7065:                         }
 7066:                         h += '<button class="tb-btn" onclick="trackPromptQty(\'' + safeId + '\')">Qty</button>';
 7067:                         if (safeCustomerId) {
 7068:                             h += '<button class="tb-btn btn-prof" onclick="openDetail(\'' + safeCustomerId + '\')">Profile</button>';
 7069:                         }
 7070:                         if (tel) {
 7071:                             h += '<a class="tb-btn" href="tel:' + esc(tel) + '">Call</a>';
 7072:                         }
 7073:                         if (mapUrl) {
 7074:                             h += '<a class="tb-btn" href="' + esc(mapUrl) + '" target="_blank" rel="noopener noreferrer">Map</a>';
 7075:                         }
 7076:                         h += '<select class="track-gen-more" onchange="trackHandleMoreAction(this,\'' + safeId + '\')">';
 7077:                         h += '<option value="">More Actions</option>';
 7078:                         h += '<option value="change_boy">Change Boy</option>';
 7079:                         h += '<option value="pause">Pause Request</option>';
 7080:                         h += '<option value="change_shift">Shift Request</option>';
 7081:                         h += '<option value="add_product">Add Product Req</option>';
 7082:                         h += '<option value="add_note">Add Note</option>';
 7083:                         h += '<option value="open_profile">Open Profile</option>';
 7084:                         h += '</select>';
 7085:                         h += '</div></td>';
 7086:                         h += '</tr>';
 7087:                     });
 7088:                 }
 7089:                 h += '</tbody></table></div></div>';
 7090: 
 7091:                 h += '<details class="C track-advanced" style="margin-top:12px"><summary>Advanced Delivery Breakdown</summary>';
 7092:                 h += '<div class="track-ops-list"><table><thead><tr><th>Group</th><th>Total</th><th>Done</th><th>Pending</th><th>Open</th></tr></thead><tbody>';
 7093:                 const byUser = summary.byDeliveryUser || {};
 7094:                 const byUserEntries = Object.entries(byUser);
 7095:                 if (!byUserEntries.length) {
 7096:                     h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No delivery-user breakdown</td></tr>';
 7097:                 } else {
 7098:                     byUserEntries.forEach(([u, d]) => {
 7099:                         const safeUser = String(u || '').replace(/'/g, "\\'");
 7100:                         h += '<tr>';
 7101:                         h += '<td>' + esc(u || 'UNASSIGNED') + '</td>';
 7102:                         h += '<td>' + fmt(Number(d?.total || 0)) + '</td>';
 7103:                         h += '<td>' + fmt(Number(d?.done || 0)) + '</td>';
 7104:                         h += '<td>' + fmt(Number(d?.pending || 0)) + '</td>';
 7105:                         h += '<td><button class="tb-btn" onclick="applyTrackQuickFilter(\'trackUser\',\'' + safeUser + '\')">Filter</button></td>';
 7106:                         h += '</tr>';
 7107:                     });
 7108:                 }
 7109:                 h += '</tbody></table></div>';
 7110: 
 7111:                 h += '<div class="track-ops-list" style="margin-top:10px"><table><thead><tr><th>Area</th><th>Total</th><th>Done</th><th>%</th><th>Open</th></tr></thead><tbody>';
 7112:                 const byArea = summary.byArea || {};
 7113:                 const byAreaEntries = Object.entries(byArea);
 7114:                 if (!byAreaEntries.length) {
 7115:                     h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No area breakdown</td></tr>';
 7116:                 } else {
 7117:                     byAreaEntries.forEach(([areaId, d]) => {
 7118:                         const safeArea = String(areaId || '').replace(/'/g, "\\'");
 7119:                         const total = Number(d?.total || 0);
 7120:                         const done = Number(d?.done || 0);
 7121:                         h += '<tr>';
 7122:                         h += '<td><b>' + esc(d?.areaName || areaId || 'UNASSIGNED') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(areaId || '-') + '</div></td>';
 7123:                         h += '<td>' + fmt(total) + '</td>';
 7124:                         h += '<td>' + fmt(done) + '</td>';
 7125:                         h += '<td>' + (total > 0 ? Math.round((done / total) * 100) : 0) + '%</td>';
 7126:                         h += '<td><button class="tb-btn" onclick="applyTrackQuickFilter(\'trackArea\',\'' + safeArea + '\')">Filter</button></td>';
 7127:                         h += '</tr>';
 7128:                     });
 7129:                 }
 7130:                 h += '</tbody></table></div>';
 7131: 
 7132:                 h += '<div class="track-ops-list" style="margin-top:10px"><table><thead><tr><th>Marketing</th><th>Total</th><th>Done</th><th>%</th><th>Open</th></tr></thead><tbody>';
 7133:                 const byMarketing = summary.byMarketing || {};
 7134:                 const byMarketingEntries = Object.entries(byMarketing);
 7135:                 if (!byMarketingEntries.length) {
 7136:                     h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No marketing breakdown</td></tr>';
 7137:                 } else {
 7138:                     byMarketingEntries.forEach(([marketingEmail, d]) => {
 7139:                         const safeMarketing = String(marketingEmail || '').replace(/'/g, "\\'");
 7140:                         const total = Number(d?.total || 0);
 7141:                         const done = Number(d?.done || 0);
 7142:                         h += '<tr>';
 7143:                         h += '<td>' + esc(marketingEmail || 'UNASSIGNED') + '</td>';
 7144:                         h += '<td>' + fmt(total) + '</td>';
 7145:                         h += '<td>' + fmt(done) + '</td>';
 7146:                         h += '<td>' + (total > 0 ? Math.round((done / total) * 100) : 0) + '%</td>';
 7147:                         h += '<td><button class="tb-btn" onclick="applyTrackQuickFilter(\'trackMarketing\',\'' + safeMarketing + '\')">Filter</button></td>';
 7148:                         h += '</tr>';
 7149:                     });
 7150:                 }
 7151:                 h += '</tbody></table></div>';
 7152: 
 7153:                 h += '<div class="track-ops-list" style="margin-top:10px"><table><thead><tr><th>Product</th><th>Total</th><th>Done</th><th>%</th><th>Open</th></tr></thead><tbody>';
 7154:                 const byProduct = summary.byProduct || {};
 7155:                 const byProductEntries = Object.entries(byProduct);
 7156:                 if (!byProductEntries.length) {
 7157:                     h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No product breakdown</td></tr>';
 7158:                 } else {
 7159:                     byProductEntries.forEach(([pid, d]) => {
 7160:                         const safeProduct = String(pid || '').replace(/'/g, "\\'");
 7161:                         const total = Number(d?.total || 0);
 7162:                         const done = Number(d?.done || 0);
 7163:                         h += '<tr>';
 7164:                         h += '<td><b>' + esc(d?.productName || pid || 'UNKNOWN') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(pid || '-') + '</div></td>';
 7165:                         h += '<td>' + fmt(total) + '</td>';
 7166:                         h += '<td>' + fmt(done) + '</td>';
 7167:                         h += '<td>' + (total > 0 ? Math.round((done / total) * 100) : 0) + '%</td>';
 7168:                         h += '<td><button class="tb-btn" onclick="applyTrackQuickFilter(\'trackProduct\',\'' + safeProduct + '\')">Filter</button></td>';
 7169:                         h += '</tr>';
 7170:                     });
 7171:                 }
 7172:                 h += '</tbody></table></div>';
 7173:                 h += '</details>';
 7174: 
 7175:                 h += '<div class="C" style="margin-top:12px"><h3>Pending Clarifications</h3><table><thead><tr><th>Request</th><th>Date</th><th>Customer</th><th>Product</th><th>Note</th><th>Status</th><th>Action</th></tr></thead><tbody>';
 7176:                 if (!clarifications.length) {
 7177:                     h += '<tr><td colspan="7" style="text-align:center;color:var(--muted)">No pending clarifications</td></tr>';
 7178:                 } else {
 7179:                     clarifications.forEach((r) => {
 7180:                         const reqId = String(r.requestId || '').replace(/'/g, "\\'");
 7181:                         h += '<tr>';
 7182:                         h += '<td>' + esc(r.requestId || '-') + '</td>';
 7183:                         h += '<td>' + esc(String(r.deliveryDate || r.createdAt || '').slice(0, 10)) + '</td>';
 7184:                         h += '<td>' + esc(r.customerName || r.customerId || '-') + '</td>';
 7185:                         h += '<td>' + esc(r.productName || r.productId || '-') + '</td>';
 7186:                         h += '<td style="max-width:260px">' + esc(r.note || '-') + '</td>';
 7187:                         h += '<td>' + esc(r.status || 'PENDING') + '</td>';
 7188:                         h += '<td><button class="tb-btn" onclick="trackRespondClarification(\'' + reqId + '\')">Respond</button></td>';
 7189:                         h += '</tr>';
 7190:                     });
 7191:                 }
 7192:                 h += '</tbody></table></div>';
 7193: 
 7194:                 if (dateDetail && Array.isArray(dateDetail.timeline)) {
 7195:                     const ddSummary = dateDetail.summary || {};
 7196:                     const ddDeliveries = ddSummary.deliveries || {};
 7197:                     const ddPayments = ddSummary.payments || {};
 7198:                     const ddRequests = ddSummary.requests || {};
 7199:                     const ddOutstandingSummary = ddSummary.monthlyOutstanding || {};
 7200:                     const ddOutstanding = Array.isArray(dateDetail.monthlyOutstanding) ? dateDetail.monthlyOutstanding : [];
 7201:                     h += '<details class="C track-advanced" style="margin-top:12px"><summary>Date Detail Timeline (Admin)</summary>';
 7202:                     h += '<div style="font-size:11px;color:var(--muted);margin-bottom:8px">';
 7203:                     h += 'Deliveries: ' + Number(ddDeliveries.total || 0)
 7204:                         + ' | Payments: ' + Number(ddPayments.count || 0)
 7205:                         + ' | Requests: ' + Number(ddRequests.total || 0)
 7206:                         + ' | Outstanding: ' + Number(ddOutstandingSummary.count || ddOutstanding.length || 0)
 7207:                         + ' (Rs ' + fmt(Number(ddOutstandingSummary.balance || 0)) + ')'
 7208:                         + ' | Events: ' + Number(ddSummary.timelineEvents || 0);
 7209:                     h += '</div>';
 7210:                     h += '<div class="track-ops-list"><table><thead><tr><th>Time</th><th>Source</th><th>Label</th><th>State</th><th>Amount</th><th>Detail</th></tr></thead><tbody>';
 7211:                     if (!dateDetail.timeline.length) {
 7212:                         h += '<tr><td colspan="6" style="text-align:center;color:var(--muted)">No timeline events for selected date</td></tr>';
 7213:                     } else {
 7214:                         dateDetail.timeline.slice(0, 80).forEach((ev) => {
 7215:                             h += '<tr>';
 7216:                             h += '<td>' + esc(String(ev.at || '').replace('T', ' ').slice(0, 19)) + '</td>';
 7217:                             h += '<td>' + esc(ev.source || '-') + '</td>';
 7218:                             h += '<td>' + esc(ev.label || '-') + '</td>';
 7219:                             h += '<td>' + esc(ev.state || '-') + '</td>';
 7220:                             h += '<td>' + (ev.amount === null || ev.amount === undefined ? '-' : ('Rs ' + fmt(Number(ev.amount || 0)))) + '</td>';
 7221:                             h += '<td>' + esc(ev.detail || '-') + '</td>';
 7222:                             h += '</tr>';
 7223:                         });
 7224:                     }
 7225:                     h += '</tbody></table></div>';
 7226: 
 7227:                     h += '<div style="margin-top:12px"><h3>Collection Priority (Trust + Outstanding)</h3>';
 7228:                     h += '<div style="font-size:11px;color:var(--muted);margin-bottom:8px">';
 7229:                     h += 'Critical: ' + Number(ddOutstandingSummary.critical || 0)
 7230:                         + ' | High Risk: ' + Number(ddOutstandingSummary.highRisk || 0)
 7231:                         + ' | Medium: ' + Number(ddOutstandingSummary.mediumRisk || 0)
 7232:                         + ' | Low: ' + Number(ddOutstandingSummary.lowRisk || 0);
 7233:                     h += '</div>';
 7234:                     h += '<div class="track-ops-list"><table><thead><tr><th>Customer</th><th>Trust</th><th>Balance</th><th>Month</th><th>Status</th></tr></thead><tbody>';
 7235:                     if (!ddOutstanding.length) {
 7236:                         h += '<tr><td colspan="5" style="text-align:center;color:var(--muted)">No outstanding bills for selected month/filter</td></tr>';
 7237:                     } else {
 7238:                         ddOutstanding.slice(0, 60).forEach((o) => {
 7239:                             const trustScore = (o.trustScore === null || o.trustScore === undefined || o.trustScore === '')
 7240:                                 ? null
 7241:                                 : Number(o.trustScore);
 7242:                             const trustBucket = String(o.trustBucket || '');
 7243:                             const trustCls = trustBucket === 'LOW_RISK'
 7244:                                 ? 'trust-low'
 7245:                                 : trustBucket === 'MEDIUM_RISK'
 7246:                                     ? 'trust-medium'
 7247:                                     : trustBucket === 'HIGH_RISK'
 7248:                                         ? 'trust-high'
 7249:                                         : trustBucket === 'CRITICAL'
 7250:                                             ? 'trust-critical'
 7251:                                             : '';
 7252:                             const trustLabel = o.trustLabel || (trustBucket ? trustBucket.replace(/_/g, ' ') : '');
 7253:                             h += '<tr>';
 7254:                             h += '<td><b>' + esc(o.customerName || o.customerId || '-') + '</b><div style="font-size:11px;color:var(--muted)">' + esc(o.customerId || '-') + '</div></td>';
 7255:                             h += '<td>' + (trustScore === null
 7256:                                 ? '-'
 7257:                                 : ('<span class="trust-badge ' + trustCls + '">' + trustScore + '</span> ' + esc(trustLabel))) + '</td>';
 7258:                             h += '<td style="font-weight:700;color:var(--err)">Rs ' + fmt(Number(o.balance || 0)) + '</td>';
 7259:                             h += '<td>' + esc(o.month || '-') + '</td>';
 7260:                             h += '<td>' + esc(o.status || '-') + '</td>';
 7261:                             h += '</tr>';
 7262:                         });
 7263:                     }
 7264:                     h += '</tbody></table></div></div>';
 7265:                     h += '</details>';
 7266:                 }
 7267: 
 7268:                 $('trackContent').innerHTML = h;
 7269:                 ensureResponsiveTables('trackContent');
 7270:             } catch (e) {
 7271:                 $('trackContent').innerHTML = '<div style="color:var(--err)">' + e.message + '</div>';
 7272:             }
 7273:         }
 7274: 
 7275:         /* --- ANALYTICS --- */
 7276:         async function loadAnalytics() {
 7277:             try {
 7278:                 const a = await API.getAnalytics();
 7279:                 const customers = (a && a.customers && typeof a.customers === 'object') ? a.customers : {};
 7280:                 const revenue = (a && a.revenue && typeof a.revenue === 'object') ? a.revenue : {};
 7281:                 const deliveries = (a && a.deliveries && typeof a.deliveries === 'object') ? a.deliveries : {};
 7282:                 const areaStats = (a && a.areaStats && typeof a.areaStats === 'object') ? a.areaStats : {};
 7283:                 const categoryStats = (a && a.categoryStats && typeof a.categoryStats === 'object') ? a.categoryStats : {};
 7284:                 const productStats = (a && a.productStats && typeof a.productStats === 'object') ? a.productStats : {};
 7285: 
 7286:                 const totalCustomers = Number(customers.total || 0);
 7287:                 const activeCustomers = Number(customers.active || 0);
 7288:                 const pausedCustomers = Number(customers.paused || Math.max(totalCustomers - activeCustomers, 0));
 7289:                 const monthBill = Number(revenue.monthBill || revenue.thisMonth || revenue.totalBilled || 0);
 7290:                 const monthPaid = Number(revenue.monthPaid || revenue.totalCollected || 0);
 7291:                 const outstanding = Number(
 7292:                     revenue.outstanding !== undefined
 7293:                         ? revenue.outstanding
 7294:                         : Math.max(monthBill - monthPaid, 0)
 7295:                 );
 7296:                 const doneDeliveries = Number(deliveries.done || deliveries.todayDone || 0);
 7297:                 const totalDeliveries = Number(deliveries.total || deliveries.today || 0);
 7298:                 const deliveryRate = Number(
 7299:                     deliveries.rate !== undefined
 7300:                         ? deliveries.rate
 7301:                         : (totalDeliveries > 0 ? Math.round((doneDeliveries / totalDeliveries) * 100) : 0)
 7302:                 );
 7303: 
 7304:                 let h = '';
 7305:                 h += '<div class="ac"><h3>Customers</h3><div class="bn">' + fmt(totalCustomers) + '</div><div class="sn">Active: ' + fmt(activeCustomers) + ' | Paused: ' + fmt(pausedCustomers) + '</div></div>';
 7306:                 h += '<div class="ac"><h3>Revenue</h3><div class="bn">Rs ' + fmt(monthBill) + '</div><div class="sn">Paid: Rs ' + fmt(monthPaid) + ' | Outstanding: Rs ' + fmt(outstanding) + '</div></div>';
 7307:                 h += '<div class="ac"><h3>Deliveries</h3><div class="bn">' + fmt(deliveryRate) + '%</div><div class="sn">' + fmt(doneDeliveries) + '/' + fmt(totalDeliveries) + ' completed</div></div>';
 7308: 
 7309:                 h += '<div class="ac"><h3>By Area</h3><table><thead><tr><th>Area</th><th>Customers</th><th>Active</th></tr></thead><tbody>';
 7310:                 const areaEntries = Object.entries(areaStats);
 7311:                 if (!areaEntries.length) {
 7312:                     h += '<tr><td colspan="3" style="text-align:center;color:var(--muted)">No area analytics available</td></tr>';
 7313:                 } else {
 7314:                     areaEntries.forEach(([area, s]) => {
 7315:                         h += '<tr><td>' + esc(area) + '</td><td>' + fmt(Number(s?.customers || 0)) + '</td><td>' + fmt(Number(s?.active || 0)) + '</td></tr>';
 7316:                     });
 7317:                 }
 7318:                 h += '</tbody></table></div>';
 7319: 
 7320:                 h += '<div class="ac"><h3>By Category</h3><table><thead><tr><th>Category</th><th>Revenue</th><th>Qty</th></tr></thead><tbody>';
 7321:                 const categoryEntries = Object.entries(categoryStats);
 7322:                 if (!categoryEntries.length) {
 7323:                     h += '<tr><td colspan="3" style="text-align:center;color:var(--muted)">No category analytics available</td></tr>';
 7324:                 } else {
 7325:                     categoryEntries.forEach(([cat, s]) => {
 7326:                         h += '<tr><td><b>' + esc(cat) + '</b></td><td>Rs ' + fmt(Number(s?.revenue || 0)) + '</td><td>' + fmt(Number(s?.qty || 0)) + '</td></tr>';
 7327:                     });
 7328:                 }
 7329:                 h += '</tbody></table></div>';
 7330: 
 7331:                 h += '<div class="ac"><h3>By Product</h3><table><thead><tr><th>Product</th><th>Subscribers</th><th>Revenue</th></tr></thead><tbody>';
 7332:                 const productEntries = Object.entries(productStats);
 7333:                 if (!productEntries.length) {
 7334:                     h += '<tr><td colspan="3" style="text-align:center;color:var(--muted)">No product analytics available</td></tr>';
 7335:                 } else {
 7336:                     productEntries.forEach(([_pid, s]) => {
 7337:                         h += '<tr><td>' + esc(s?.name || '-') + '</td><td>' + fmt(Number(s?.subscribers || 0)) + '</td><td>Rs ' + fmt(Number(s?.revenue || 0)) + '</td></tr>';
 7338:                     });
 7339:                 }
 7340:                 h += '</tbody></table></div>';
 7341: 
 7342:                 $('analyticsContent').innerHTML = h;
 7343:                 ensureResponsiveTables('analyticsContent');
 7344:             } catch (e) { $('analyticsContent').innerHTML = '<div style="color:var(--err)">' + e.message + '</div>'; }
 7345:         }
 7346: 
 7347:         async function loadCommissionSummary() {
 7348:             const hostSummary = $('commissionSummary');
 7349:             const hostList = $('commissionList');
 7350:             if (!hostSummary || !hostList) return;
 7351:             hostSummary.innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
 7352:             hostList.innerHTML = '';
 7353:             try {
 7354:                 const month = $('cmMonth') ? $('cmMonth').value : new Date().toISOString().slice(0, 7);
 7355:                 const status = $('cmStatusFilter') ? $('cmStatusFilter').value : '';
 7356:                 const out = await API.getCommissionSummary({ month, status });
 7357:                 const totals = out && out.totals ? out.totals : {};
 7358:                 hostSummary.innerHTML =
 7359:                     '<div style="display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px">' +
 7360:                     '<div class="sb"><span class="kl">Entries</span><span class="kv">' + fmt(Number(totals.totalEntries || 0)) + '</span></div>' +
 7361:                     '<div class="sb"><span class="kl">Total</span><span class="kv">Rs ' + fmt(Number(totals.totalAmount || 0)) + '</span></div>' +
 7362:                     '<div class="sb"><span class="kl">Pending</span><span class="kv" style="color:var(--warn)">Rs ' + fmt(Number(totals.pendingAmount || 0)) + '</span></div>' +
 7363:                     '<div class="sb"><span class="kl">Settled</span><span class="kv" style="color:var(--ok)">Rs ' + fmt(Number(totals.settledAmount || 0)) + '</span></div>' +
 7364:                     '<div class="sb"><span class="kl">Cancelled</span><span class="kv" style="color:var(--err)">Rs ' + fmt(Number(totals.cancelledAmount || 0)) + '</span></div>' +
 7365:                     '</div>';
 7366: 
 7367:                 const rows = Array.isArray(out && out.entries) ? out.entries : [];
 7368:                 if (!rows.length) {
 7369:                     hostList.innerHTML = '<div class="muted">No commission/bonus entries for selected month.</div>';
 7370:                     return;
 7371:                 }
 7372: 
 7373:                 let h = '<table><thead><tr><th>Entry</th><th>User</th><th>Type</th><th>Reference</th><th>Amount</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead><tbody>';
 7374:                 rows.forEach((r) => {
 7375:                     const statusText = String(r.status || 'PENDING').toUpperCase();
 7376:                     const safeEntryId = String(r.entryId || '').replace(/'/g, "\\'");
 7377:                     h += '<tr>';
 7378:                     h += '<td>' + esc(r.entryId || '-') + '</td>';
 7379:                     h += '<td>' + esc(r.userEmail || '-') + '</td>';
 7380:                     h += '<td>' + esc(r.sourceType || '-') + '</td>';
 7381:                     h += '<td>' + esc(r.referenceId || '-') + '</td>';
 7382:                     h += '<td>Rs ' + fmt(Number(r.amount || 0)) + '</td>';
 7383:                     h += '<td>' + esc(statusText) + '</td>';
 7384:                     h += '<td>' + esc(String(r.createdAt || '').replace('T', ' ').slice(0, 19) || '-') + '</td>';
 7385:                     h += '<td>';
 7386:                     if (statusText !== 'SETTLED') {
 7387:                         h += '<button class="tb-btn" onclick="updateCommissionEntryStatus(\'' + safeEntryId + '\',\'SETTLED\')">Settle</button> ';
 7388:                     }
 7389:                     if (statusText !== 'PENDING') {
 7390:                         h += '<button class="tb-btn" onclick="updateCommissionEntryStatus(\'' + safeEntryId + '\',\'PENDING\')">Reopen</button> ';
 7391:                     }
 7392:                     if (statusText !== 'CANCELLED') {
 7393:                         h += '<button class="tb-btn" onclick="updateCommissionEntryStatus(\'' + safeEntryId + '\',\'CANCELLED\')">Cancel</button>';
 7394:                     }
 7395:                     h += '</td>';
 7396:                     h += '</tr>';
 7397:                 });
 7398:                 h += '</tbody></table>';
 7399:                 hostList.innerHTML = h;
 7400:                 ensureResponsiveTables(hostList);
 7401:             } catch (e) {
 7402:                 hostSummary.innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Unable to load commission summary') + '</div>';
 7403:                 hostList.innerHTML = '';
 7404:             }
 7405:         }
 7406: 
 7407:         async function generateCommissionEntries() {
 7408:             const month = $('cmMonth') ? $('cmMonth').value : new Date().toISOString().slice(0, 7);
 7409:             const amountPerCustomer = Number($('cmPerCustomer') ? $('cmPerCustomer').value : 50);
 7410:             if (!Number.isFinite(amountPerCustomer) || amountPerCustomer <= 0) {
 7411:                 toast('Valid commission amount is required', 'er');
 7412:                 return;
 7413:             }
 7414:             try {
 7415:                 const out = await API.generateCommission(month, amountPerCustomer);
 7416:                 toast('Commission generated. Created: ' + Number(out.created || 0), 'ok');
 7417:                 await loadCommissionSummary();
 7418:             } catch (e) {
 7419:                 toast(e.message || 'Unable to generate commission', 'er');
 7420:             }
 7421:         }
 7422: 
 7423:         async function addCommissionBonus() {
 7424:             const userEmail = $('cmBonusUser') ? $('cmBonusUser').value : '';
 7425:             const amount = Number($('cmBonusAmount') ? $('cmBonusAmount').value : 0);
 7426:             const month = $('cmMonth') ? $('cmMonth').value : new Date().toISOString().slice(0, 7);
 7427:             const notes = $('cmBonusNotes') ? $('cmBonusNotes').value : '';
 7428:             const referenceId = $('cmBonusRef') ? $('cmBonusRef').value : '';
 7429:             if (!userEmail) {
 7430:                 toast('Select user for bonus', 'er');
 7431:                 return;
 7432:             }
 7433:             if (!Number.isFinite(amount) || amount <= 0) {
 7434:                 toast('Enter valid bonus amount', 'er');
 7435:                 return;
 7436:             }
 7437:             try {
 7438:                 await API.addBonusEntry({
 7439:                     month,
 7440:                     userEmail,
 7441:                     amount,
 7442:                     notes,
 7443:                     referenceId
 7444:                 });
 7445:                 toast('Bonus entry added', 'ok');
 7446:                 if ($('cmBonusAmount')) $('cmBonusAmount').value = '0';
 7447:                 if ($('cmBonusRef')) $('cmBonusRef').value = '';
 7448:                 if ($('cmBonusNotes')) $('cmBonusNotes').value = '';
 7449:                 await loadCommissionSummary();
 7450:             } catch (e) {
 7451:                 toast(e.message || 'Unable to add bonus', 'er');
 7452:             }
 7453:         }
 7454: 
 7455:         async function updateCommissionEntryStatus(entryId, status) {
 7456:             try {
 7457:                 await API.updateCommissionStatus(entryId, status);
 7458:                 toast('Entry updated: ' + status, 'ok');
 7459:                 await loadCommissionSummary();
 7460:             } catch (e) {
 7461:                 toast(e.message || 'Unable to update entry', 'er');
 7462:             }
 7463:         }
 7464: 
 7465:         /* --- SETTINGS --- */
 7466:         function cfr(key, val, label) {
 7467:             return '<div class="cr"><label>' + esc(label || key) + '</label><input id="cfg_' + key + '" value="' + esc(val || '') + '" data-key="' + key + '"/></div>';
 7468:         }
 7469: 
 7470:         async function loadCfg() {
 7471:             if (!$('cfgForm')) return;
 7472:             $('cfgForm').innerHTML = '<div class="ld"><div class="sp"></div> Loading settings...</div>';
 7473:             try {
 7474:                 if (!API || typeof API.getAllConfig !== 'function') {
 7475:                     throw new Error('Settings API not loaded. Hard refresh (Ctrl + F5).');
 7476:                 }
 7477:                 const c = await API.getAllConfig();
 7478:                 let h = '<h2>&#9881; Settings</h2>';
 7479:                 h += '<h3>Branding</h3>' + cfr('BRAND_NAME', c.BRAND_NAME, 'Brand Name') + cfr('BRAND_LOGO_URL', c.BRAND_LOGO_URL, 'Logo URL') + '<div class="cr"><label>Upload Logo</label><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><input id="cfgBrandLogoFile" type="file" accept="image/png,image/jpeg,image/webp" style="max-width:260px"><button class="btn" type="button" onclick="uploadBrandingAsset(\'logo\')">Upload Logo</button></div></div>' + cfr('BRAND_ICON_URL', c.BRAND_ICON_URL, 'Icon URL') + '<div class="cr"><label>Upload Icon</label><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><input id="cfgBrandIconFile" type="file" accept="image/png,image/jpeg,image/webp" style="max-width:260px"><button class="btn" type="button" onclick="uploadBrandingAsset(\'icon\')">Upload Icon</button></div></div>' + '<div id="cfgBrandPreview" style="display:flex;gap:12px;flex-wrap:wrap;margin:10px 0 16px"></div>';
 7480:                 h += '<h3>WhatsApp</h3>' + cfr('WHATSAPP_PHONE_ID', c.WHATSAPP_PHONE_ID, 'Phone ID') + cfr('WHATSAPP_TOKEN', c.WHATSAPP_TOKEN, 'Token') + cfr('WHATSAPP_BUSINESS_ID', c.WHATSAPP_BUSINESS_ID, 'Business ID');
 7481:                 h += '<h3>UPI</h3>' + cfr('UPI_VPA', c.UPI_VPA, 'UPI VPA') + cfr('UPI_PAYEE_NAME', c.UPI_PAYEE_NAME, 'Payee Name');
 7482:                 h += '<h3>Backup</h3>' + cfr('BACKUP_FOLDER_ID', c.BACKUP_FOLDER_ID, 'Folder ID');
 7483:                 h += '<div style="margin-top:16px"><button class="btn bp" onclick="saveCfg()">Save Settings</button></div>';
 7484:                 $('cfgForm').innerHTML = h;
 7485:                 renderBrandingPreview();
 7486:                 ['cfg_BRAND_NAME', 'cfg_BRAND_LOGO_URL', 'cfg_BRAND_ICON_URL'].forEach((id) => { const node = $(id); if (node) node.addEventListener('input', renderBrandingPreview); });
 7487:             } catch (e) {
 7488:                 const msg = String(e && e.message ? e.message : 'Unable to load settings');
 7489:                 const hint = /unauthorized|forbidden|403/i.test(msg) ? 'Admin role is required for Settings.' : '';
 7490:                 $('cfgForm').innerHTML = '<div class="C" style="padding:12px;border:1px solid var(--err);color:var(--err)"><b>Settings load failed</b><div style="margin-top:6px">' + esc(msg) + '</div><div style="margin-top:6px;color:var(--muted)">' + esc(hint) + '</div></div>';
 7491:             }
 7492:         }
 7493: 
 7494:         function renderBrandingPreview() {
 7495:             const box = $('cfgBrandPreview');
 7496:             if (!box) return;
 7497:             const brandName = String($('cfg_BRAND_NAME')?.value || 'EarlyBird').trim() || 'EarlyBird';
 7498:             const logoUrl = String($('cfg_BRAND_LOGO_URL')?.value || '').trim();
 7499:             const iconUrl = String($('cfg_BRAND_ICON_URL')?.value || '').trim();
 7500:             box.innerHTML = '' +
 7501:                 '<div style="min-width:180px;padding:10px;border:1px solid var(--border);border-radius:12px;background:rgba(255,255,255,.7)">' +
 7502:                 '<div style="font-size:11px;color:var(--muted);margin-bottom:6px">Logo Preview</div>' +
 7503:                 '<div style="display:flex;align-items:center;gap:10px">' +
 7504:                 (logoUrl ? ('<img src="' + esc(logoUrl) + '" alt="' + esc(brandName) + '" style="width:48px;height:48px;object-fit:contain;border-radius:10px;background:#fff;border:1px solid var(--border);padding:4px">') : '<div style="width:48px;height:48px;display:flex;align-items:center;justify-content:center;border-radius:10px;background:#e2e8f0;color:#0f172a;font-weight:800">' + esc(brandName.slice(0, 2).toUpperCase()) + '</div>') +
 7505:                 '<div style="font-weight:700">' + esc(brandName) + '</div>' +
 7506:                 '</div></div>' +
 7507:                 '<div style="min-width:140px;padding:10px;border:1px solid var(--border);border-radius:12px;background:rgba(255,255,255,.7)">' +
 7508:                 '<div style="font-size:11px;color:var(--muted);margin-bottom:6px">Icon Preview</div>' +
 7509:                 (iconUrl ? ('<img src="' + esc(iconUrl) + '" alt="Brand Icon" style="width:40px;height:40px;object-fit:contain;border-radius:10px;background:#fff;border:1px solid var(--border);padding:4px">') : '<div style="font-size:11px;color:var(--muted)">No icon</div>') +
 7510:                 '</div>';
 7511:         }
 7512: 
 7513:         async function uploadBrandingAsset(kind) {
 7514:             try {
 7515:                 const inputId = kind === 'icon' ? 'cfgBrandIconFile' : 'cfgBrandLogoFile';
 7516:                 const targetId = kind === 'icon' ? 'cfg_BRAND_ICON_URL' : 'cfg_BRAND_LOGO_URL';
 7517:                 const fileInput = $(inputId);
 7518:                 const file = fileInput && fileInput.files && fileInput.files[0];
 7519:                 if (!file) {
 7520:                     toast('Choose an image first', 'er');
 7521:                     return;
 7522:                 }
 7523:                 if (!/^image\/(png|jpeg|jpg|webp)$/i.test(String(file.type || ''))) {
 7524:                     toast('Use PNG, JPEG, or WEBP image', 'er');
 7525:                     return;
 7526:                 }
 7527:                 if (file.size > 450 * 1024) {
 7528:                     toast('Image must be under 450 KB', 'er');
 7529:                     return;
 7530:                 }
 7531:                 const dataUrl = await new Promise((resolve, reject) => {
 7532:                     const reader = new FileReader();
 7533:                     reader.onload = () => resolve(String(reader.result || ''));
 7534:                     reader.onerror = () => reject(new Error('Unable to read image'));
 7535:                     reader.readAsDataURL(file);
 7536:                 });
 7537:                 const out = await API.uploadBrandingAsset(kind, dataUrl, file.name || (kind + '.png'));
 7538:                 if ($(targetId)) $(targetId).value = String(out?.url || '').trim();
 7539:                 if (fileInput) fileInput.value = '';
 7540:                 renderBrandingPreview();
 7541:                 if (window.EarlyBirdNav && typeof window.EarlyBirdNav.refreshBranding === 'function') {
 7542:                     window.EarlyBirdNav.refreshBranding();
 7543:                 }
 7544:                 toast((kind === 'icon' ? 'Icon' : 'Logo') + ' uploaded', 'ok');
 7545:             } catch (e) {
 7546:                 toast(e.message || 'Upload failed', 'er');
 7547:             }
 7548:         }
 7549: 
 7550:         async function saveCfg() {
 7551:             const inputs = document.querySelectorAll('#cfgForm input[data-key]');
 7552:             const updates = {};
 7553:             inputs.forEach(inp => { updates[inp.getAttribute('data-key')] = inp.value; });
 7554:             try {
 7555:                 await API.saveAllConfig(updates);
 7556:                 renderBrandingPreview();
 7557:                 if (window.EarlyBirdNav && typeof window.EarlyBirdNav.refreshBranding === 'function') {
 7558:                     window.EarlyBirdNav.refreshBranding();
 7559:                 }
 7560:                 toast('Settings saved!', 'ok');
 7561:             } catch (e) { toast(e.message, 'er'); }
 7562:         }
 7563: 
 7564:         /* --- MODAL HELPERS --- */
 7565:         function closeModal() {
 7566:             document.querySelectorAll('.modal-bg').forEach(m => m.classList.remove('open'));
 7567:             if ($('embeddedToolFrame')) $('embeddedToolFrame').src = 'about:blank';
 7568:             _s.openDetailCid = null;
 7569:             _s.detailEditMode = false;
 7570:             _s.detailViewModel = null;
 7571:             _s.detailCalCtx = null;
 7572:             _s.detailBillingCtx = null;
 7573:             queueLiveSync('modal-close', 80);
 7574:         }
 7575:         document.addEventListener('keydown', e => {
 7576:             if (e.key === 'Escape') {
 7577:                 closeNotifCenter();
 7578:                 closeModal();
 7579:             }
 7580:         });
 7581: 
 7582:         /* --- START --- */
 7583:         window.addEventListener('resize', () => {
 7584:             if (_mobileResizeTimer) clearTimeout(_mobileResizeTimer);
 7585:             _mobileResizeTimer = setTimeout(() => {
 7586:                 const wasMobile = _s.isMobile;
 7587:                 const isMobile = updateMobileUiFlag();
 7588:                 if (wasMobile !== isMobile && _s.gridData) {
 7589:                     renderGrid(_s.gridData);
 7590:                 }
 7591:             }, 140);
 7592:         });
 7593:         window.addEventListener('orientationchange', () => {
 7594:             const wasMobile = _s.isMobile;
 7595:             const isMobile = updateMobileUiFlag();
 7596:             if (wasMobile !== isMobile && _s.gridData) {
 7597:                 renderGrid(_s.gridData);
 7598:             }
 7599:         });
 7600:         updateMobileUiFlag();
 7601:         init();
 7602:         async function showLedger(cid) {
 7603:             $('ledgerModal').classList.add('open');
 7604:             $('ledgerContent').innerHTML = '<div class="ld"><div class="sp"></div> Loading...</div>';
 7605:             try {
 7606:                 const entries = await API.getCustomerLedger(cid);
 7607:                 if (!entries.length) {
 7608:                     $('ledgerContent').innerHTML = '<div class="muted">No ledger history found.</div>';
 7609:                     return;
 7610:                 }
 7611:                 let h = '<table><thead><tr><th>Date</th><th>Type</th><th>Amount</th><th>Method</th><th>Notes</th></tr></thead><tbody>';
 7612:                 entries.forEach(p => {
 7613:                     const entryType = String(p.entryType || 'PAYMENT').toUpperCase();
 7614:                     const typeLabel = entryType === 'OPENING_BALANCE' ? 'OPENING BALANCE' : 'PAYMENT';
 7615:                     const amountClass = entryType === 'OPENING_BALANCE' ? 'color:var(--warn)' : 'color:var(--ok)';
 7616:                     h += '<tr>';
 7617:                     h += '<td>' + (p.date ? new Date(p.date).toLocaleDateString() : '-') + '</td>';
 7618:                     h += '<td>' + typeLabel + '</td>';
 7619:                     h += '<td style="font-weight:bold;' + amountClass + '">Rs ' + (Number(p.amount || 0)) + '</td>';
 7620:                     h += '<td>' + esc(p.method || '-') + '</td>';
 7621:                     h += '<td style="font-size:11px;color:var(--muted)">' + esc(p.notes || '') + '</td>';
 7622:                     h += '</tr>';
 7623:                 });
 7624:                 h += '</tbody></table>';
 7625:                 $('ledgerContent').innerHTML = h;
 7626:                 ensureResponsiveTables('ledgerContent');
 7627:             } catch (e) { $('ledgerContent').innerHTML = '<div style="color:var(--err)">' + esc(e.message || 'Failed to load ledger') + '</div>'; }
 7628:         }
 7629:     