# serve-local-v7 Audit

Generated: 2026-02-15T00:40:53.694Z
Source: `backend/serve-local-v7.js`
Total lines: 4947
Function declarations: 67
Route declarations: 94

## Split Candidates

|Group|Routes|First Line|Last Line|Proposed Module|
|---|---:|---:|---:|---|
|subscriptions|15|908|2932|backend/routes/subscriptions-routes.js|
|customers|14|621|2679|backend/routes/customers-routes.js|
|billing|9|1801|3074|backend/routes/billing-routes.js|
|auth|7|336|2458|backend/routes/auth-routes.js|
|users|7|1308|3346|backend/routes/users-routes.js|
|deliveries|7|1864|2269|backend/routes/deliveries-routes.js|
|admin|6|396|3316|backend/routes/admin-routes.js|
|mastersheet|5|533|3155|backend/routes/mastersheet-routes.js|
|products|4|1271|2144|backend/routes/products-routes.js|
|areas|4|1294|3213|backend/routes/areas-routes.js|
|config|4|1360|3299|backend/routes/config-routes.js|
|portal|4|2703|2793|backend/routes/portal-routes.js|

## Functions (Name + Line)

|Name|Type|Line|
|---|---|---:|
|authenticate|async function|135|
|requireAdmin|arrow function|177|
|requireAuth|arrow function|184|
|requireRoles|arrow function|191|
|resolveAccessibleCustomerForPreferences|function|200|
|mapCustomerPreferencesRow|function|223|
|inferAuditEntity|function|273|
|log|function|494|
|mapSupplierRow|function|510|
|applySearch|function|612|
|parseProductsJson|function|989|
|hasTemplateItemPayload|function|1005|
|collectTemplateItemPayload|function|1015|
|normalizeTemplateItems|function|1033|
|toTemplateProductsJson|function|1079|
|getSubscriptionTemplateBundles|function|1089|
|getSubscriptionTemplateBundleById|function|1180|
|csvEscapeCell|function|3381|
|rowsToCsv|function|3387|
|parseCsvText|function|3394|
|parseLine|arrow function|3398|
|normalizeImportExportType|function|3441|
|resolveImportExportSheetName|function|3445|
|buildExportPayloadByType|function|3460|
|importSheetData|function|3586|
|toSnake|arrow function|3610|
|resolveFk|arrow function|3673|
|buildInsertStatement|function|3696|
|getCustomerPkFromExternalId|function|3882|
|createSqlAlert|function|3888|
|isoDate|function|3905|
|currentMonthStr|function|3909|
|buildDefaultTriggerSchedulerConfig|function|3916|
|isValidTimezone|function|3924|
|validateTriggerSchedulerConfig|function|3935|
|normalizeTriggerSchedulerConfig|function|3952|
|mergeTriggerSchedulerConfig|function|3978|
|loadPersistedTriggerSchedulerConfig|function|4007|
|persistTriggerSchedulerConfig|function|4020|
|hasTriggerBlueprintChanged|function|4031|
|encodeSchedulerResult|function|4039|
|markSchedulerRunComplete|function|4049|
|recordSchedulerRunStart|function|4068|
|buildTriggerScheduler|function|4083|
|createSummaryAlert|function|4159|
|runDailyAttendanceAutomation|function|4170|
|getDailyMorningSummary|function|4188|
|getDailyEveningSummary|function|4231|
|getMonthlyRevenueSummary|function|4258|
|getHourInTimezone|function|4284|
|hasAlertForDay|function|4302|
|triggerHighBalanceAlerts|function|4320|
|triggerOverdue40Alerts|function|4344|
|triggerConsecutiveMissesAlerts|function|4366|
|triggerDeliveryDelayedAlert|function|4405|
|triggerLowStockAlerts|function|4489|
|runMorningAutomation|function|4560|
|runMidMorningAutomation|function|4572|
|runEveningAutomation|function|4577|
|runMonthlyAutomation|function|4593|
|runAutoBackupAutomation|function|4605|
|getTriggerSchedulerApiConfig|function|4635|
|resolveTriggerJobName|function|4644|
|setupTriggerScheduler|async function|4669|
|sqlitePathForSql|function|4762|
|createSqliteBackup|function|4766|
|restoreSqliteBackup|function|4791|

## Routes (Method + Path + Line)

|Method|Path|Top Group|Line|
|---|---|---|---:|
|GET|/api/auth/session|auth|336|
|GET|/api/auth/csrf-token|auth|343|
|GET|/api/auth/user-map|auth|347|
|POST|/api/auth/check-role|auth|358|
|POST|/api/auth/invalidate-cache|auth|368|
|GET|/api/health|health|372|
|GET|/api/admin/outbox/stats|admin|396|
|POST|/api/admin/outbox/process|admin|411|
|GET|/api/admin/outbox/worker|admin|429|
|POST|/api/admin/outbox/worker/run|admin|443|
|GET|/api/admin/sagas|admin|457|
|GET|/api/mastersheet/grid|mastersheet|533|
|GET|/api/mastersheet/summary|mastersheet|544|
|PUT|/api/mastersheet/cell|mastersheet|555|
|GET|/api/customers|customers|621|
|GET|/api/customers/overdue|customers|632|
|GET|/api/customers/:id|customers|642|
|POST|/api/customers|customers|726|
|PUT|/api/customers/:id|customers|737|
|DELETE|/api/customers/:id|customers|853|
|GET|/api/customers/:id/ledger|customers|875|
|PUT|/api/customers/:id/location|customers|886|
|GET|/api/subscriptions|subscriptions|908|
|POST|/api/subscriptions|subscriptions|920|
|PUT|/api/subscriptions/:id/status|subscriptions|930|
|PUT|/api/subscriptions/:id|subscriptions|941|
|GET|/api/subscriptions/templates|subscriptions|1187|
|POST|/api/subscriptions/templates/apply|subscriptions|1195|
|GET|/api/products|products|1271|
|GET|/api/products/active|products|1280|
|GET|/api/areas|areas|1294|
|GET|/api/users|users|1308|
|GET|/api/users/me|users|1324|
|GET|/api/users/role|users|1350|
|GET|/api/config|config|1360|
|PUT|/api/config|config|1378|
|GET|/api/analytics|analytics|1405|
|GET|/api/marketing/dashboard|marketing|1513|
|POST|/api/marketing/onboard|marketing|1563|
|POST|/api/billing/generate|billing|1801|
|GET|/api/billing|billing|1810|
|POST|/api/billing/payment|billing|1826|
|GET|/api/deliveries|deliveries|1864|
|GET|/api/deliveries/summary|deliveries|1876|
|POST|/api/deliveries/generate|deliveries|1888|
|POST|/api/deliveries|deliveries|1900|
|POST|/api/subscriptions/:id/override|subscriptions|1968|
|POST|/api/subscriptions/:id/pause-range|subscriptions|1985|
|PUT|/api/subscriptions/:id/day-qty|subscriptions|2001|
|DELETE|/api/subscriptions/:id/override/:date|subscriptions|2017|
|POST|/api/areas|areas|2031|
|PUT|/api/areas/:id|areas|2049|
|POST|/api/users|users|2068|
|PUT|/api/users/:email|users|2091|
|POST|/api/products|products|2120|
|PUT|/api/products/:id|products|2144|
|PUT|/api/deliveries/:id/done|deliveries|2174|
|PUT|/api/deliveries/:id/skip|deliveries|2213|
|POST|/api/marketing/request|marketing|2235|
|POST|/api/deliveries/optimize|deliveries|2269|
|GET|/api/payments|payments|2337|
|GET|/api/billing/dues|billing|2355|
|GET|/api/mastersheet/export|mastersheet|2369|
|POST|/api/auth/check-permission|auth|2450|
|POST|/api/auth/check-area|auth|2458|
|POST|/api/customers/:id/photo|customers|2475|
|GET|/api/customers/:id/location|customers|2493|
|GET|/api/customers/mine|customers|2515|
|GET|/api/customers/:id/preferences|customers|2559|
|PUT|/api/customers/:id/preferences|customers|2587|
|DELETE|/api/customers/clear-all|customers|2679|
|POST|/api/portal/login|portal|2703|
|GET|/api/portal/history/:id|portal|2742|
|POST|/api/portal/order|portal|2768|
|POST|/api/portal/request|portal|2793|
|PUT|/api/subscriptions/:id/schedule|subscriptions|2828|
|POST|/api/subscriptions/:id/skip-day|subscriptions|2840|
|POST|/api/subscriptions/:id/bulk-update|subscriptions|2857|
|GET|/api/subscriptions/calendar/:customerId|subscriptions|2872|
|POST|/api/subscriptions/:id/cost-impact|subscriptions|2932|
|PUT|/api/billing/payments/:id/approve|billing|2968|
|PUT|/api/billing/close|billing|3024|
|PUT|/api/billing/reopen|billing|3045|
|GET|/api/billing/locks|billing|3066|
|POST|/api/billing/snapshot|billing|3074|
|GET|/api/mastersheet/export-excel|mastersheet|3155|
|DELETE|/api/areas/:id|areas|3213|
|POST|/api/subareas|subareas|3223|
|GET|/api/subareas|subareas|3250|
|GET|/api/config/:key|config|3282|
|PUT|/api/config/:key|config|3299|
|GET|/api/admin/init-data|admin|3316|
|GET|/api/users/delivery|users|3332|
|GET|/api/users/marketing|users|3346|
