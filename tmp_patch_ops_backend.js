const fs = require('fs');
const file = 'backend/routes/ops-chat-routes.js';
let text = fs.readFileSync(file, 'utf8');
function replaceOnce(from, to) {
  if (!text.includes(from)) {
    throw new Error('Missing pattern:\n' + from);
  }
  text = text.replace(from, to);
}
replaceOnce(`    function listPreviewActions(preview) {
        const extras = Array.isArray(preview && preview.additionalActions) ? preview.additionalActions.filter(Boolean) : [];
        return preview ? [preview].concat(extras) : extras;
    }

    function canDirectExecuteAction(action) {
        const intent = String(action && action.intent || '').toUpperCase();
        if (intent === 'PAYMENT_UPDATE') {
            return Boolean(billingService && action && action.selectedCustomerId && Number(action.payment && action.payment.amount || 0) > 0);
        }
        if (intent === 'ORDER_CREATE') {
            return Boolean(action && action.selectedCustomerId && Array.isArray(action.orderItems) && action.orderItems.some((item) => item.productId));
        }
        if (intent === 'ORDER_UPDATE') {
            return Boolean(action && action.selectedCustomerId && (action.selectedOrder || action.orderId) && (String(action.orderStatus || '').trim() || (Array.isArray(action.orderItems) && action.orderItems.some((item) => item.productId))));
        }
        if (intent === 'CUSTOMER_UPDATE') {
            return Boolean(action && action.selectedCustomerId && action.customerUpdate && Array.isArray(action.customerUpdate.fields) && action.customerUpdate.fields.length);
        }
        if (intent === 'ONBOARD_CUSTOMER' || intent === 'TRIAL_ONBOARD') {
            return Boolean(action && action.onboarding && action.onboarding.name && action.onboarding.mobile && action.onboarding.areaId && action.onboarding.productId && Number(action.onboarding.qty || 0) > 0);
        }
        if (intent === 'ADD_PRODUCT') {
            return Boolean(action && action.selectedCustomerId && action.product && action.product.productId);
        }
        if (['PAUSE', 'START', 'STOP', 'QTY_CHANGE', 'DAY_BY_DAY', 'SKIP_DAY', 'DELETE_SUBSCRIPTION', 'RESTORE_SUBSCRIPTION'].includes(intent)) {
            return Boolean(action && action.selectedCustomerId && action.selectedSubscription && action.selectedSubscription.subId);
        }
        if (intent === 'SHIFT_CHANGE') {
            return Boolean(action && action.selectedCustomerId && action.selectedSubscription && action.selectedSubscription.subId && action.shift);
        }
        if (intent === 'PRODUCT_REPLACE') {
            return Boolean(action && action.selectedCustomerId && action.selectedSubscription && action.selectedSubscription.subId && action.replacementProduct && action.replacementProduct.productId);
        }
        if (intent === 'MODE_CHANGE') {
            return Boolean(action && action.selectedCustomerId && action.selectedSubscription && action.selectedSubscription.subId && action.scheduleType);
        }
        return false;
    }

    function buildDirectAction(preview, req) {
        const role = String(req.user?.role || '').toUpperCase();
        if (!['ADMIN', 'MARKETING'].includes(role) || !preview || preview.needsClarification) return null;
        const actions = listPreviewActions(preview);
        if (!actions.length || actions.some((action) => !canDirectExecuteAction(action))) return null;
        if (actions.length > 1) {
            return { kind: 'MULTI_ACTION', label: 'Execute ' + String(actions.length) + ' Actions Now', available: true };
        }
        const labelMap = {
            PAYMENT_UPDATE: 'Record Payment Now',
            ORDER_CREATE: 'Create Order Now',
            ORDER_UPDATE: 'Update Order Now',
            CUSTOMER_UPDATE: 'Update Profile Now',
            ONBOARD_CUSTOMER: 'Create Customer Now',
            TRIAL_ONBOARD: 'Create Trial Now',
            ADD_PRODUCT: 'Add Subscription Now',
            PAUSE: 'Pause Subscription Now',
            SKIP_DAY: 'Skip Delivery Now',
            START: 'Resume Subscription Now',
            STOP: 'Stop Subscription Now',
            QTY_CHANGE: 'Apply Qty Change Now',
            DAY_BY_DAY: 'Apply Schedule Now',
            DELETE_SUBSCRIPTION: 'Delete Subscription Now',
            RESTORE_SUBSCRIPTION: 'Restore Subscription Now',
            SHIFT_CHANGE: 'Change Shift Now',
            PRODUCT_REPLACE: 'Replace Product Now',
            MODE_CHANGE: 'Change Mode Now'
        };
        const intent = String(preview.intent || '').toUpperCase();
        return { kind: intent, label: labelMap[intent] || 'Apply Now', available: true };
    }
`, `REPLACE_HELPERS`);
replaceOnce(`        additionalActions.forEach((action) => {
`, `        const primaryClarificationReasons = Array.from(new Set(needsClarification));
        additionalActions.forEach((action) => {
`);
replaceOnce(`            onboarding,
            needsClarification: needsClarification.length > 0,
`, `            onboarding,
            primaryClarificationReasons,
            needsClarification: needsClarification.length > 0,
`);
replaceOnce(`        preview.handoff = buildHandoff(preview);
        preview.directAction = buildDirectAction(preview, req);
`, `        preview.handoff = buildHandoff(preview);
        preview.effectTargets = getActionEffectTargets(preview);
        preview.actionPlan = buildActionPlan(preview, req);
        preview.directAction = buildDirectAction(preview, req);
`);
replaceOnce(`    function buildQueuedActionDetails(action, preview, linkedRequestId) {
        const details = {
            source: 'OPS_CHAT',
            rawText: preview.rawText,
            summary: action.summary,
            targetText: action.targetText || preview.targetText,
            customerId: String(action.selectedCustomerId || preview.selectedCustomerId || '').trim(),
            quantity: action.quantity,
            quantityMode: action.quantityMode || 'SET',
            startDate: action.startDate || '',
            endDate: action.endDate || '',
            durationDays: action.durationDays || 0,
            scheduleType: action.scheduleType || '',
            shift: action.shift || '',
            scheduleEntries: action.scheduleEntries || [],
            orderId: action.orderId || (action.selectedOrder ? action.selectedOrder.orderId : ''),
            orderStatus: action.orderStatus || '',
            orderItems: action.orderItems || [],
            product: action.product || null,
            replacementProduct: action.replacementProduct || null,
            selectedCustomer: preview.selectedCustomer || null,
            selectedOrder: action.selectedOrder || preview.selectedOrder || null,
            selectedSubscription: action.selectedSubscription || preview.selectedSubscription || null,
            linkedRequestId,
            handoff: preview.handoff || null,
            actionRule: action.actionRule || null
        };
        if (action.payment) {
            details.payment = {
                customerId: String(action.selectedCustomerId || '').trim(),
                amount: Number(action.payment.amount || 0) || 0,
                method: normalizePaymentMethod(action.payment.method || 'CASH'),
                paymentDate: String(action.payment.paymentDate || ''),
                month: String(action.payment.month || ''),
                notes: String(action.payment.notes || action.rawText || preview.rawText || '').trim()
            };
        }
        return details;
    }
`, `REPLACE_QUEUED_DETAILS`);
replaceOnce(`    async function queueAdditionalActionRequest(req, preview, action, requestSeed, actionIndex, customerPk, selectedCustomerId, requestId) {
        const intent = String(action && action.intent || '').toUpperCase();
        if (!intent) return null;
        const queuedActionId = 'CHAT' + requestSeed + 'A' + String(actionIndex + 1);
        const detailsPayload = buildQueuedActionDetails(action, preview, requestId);
        const metaPayload = JSON.stringify({
            source: 'OPS_CHAT',
            requestedBy: req.user?.email || 'system',
            requestedRole: req.user?.role || 'UNKNOWN',
            correlationId: req.correlationId || null,
            customerId: selectedCustomerId || null,
            customerName: preview.selectedCustomer ? preview.selectedCustomer.name : '',
            areaId: preview.selectedCustomer ? preview.selectedCustomer.areaId : '',
            deliveryUserId: preview.selectedCustomer ? preview.selectedCustomer.deliveryUserId : '',
            marketingBy: preview.selectedCustomer ? preview.selectedCustomer.marketingBy : '',
            productId: action.product ? action.product.productId : '',
            linkedRequestId: requestId
        });
        if (isQueuedChangeRequestIntent(intent)) {
            await db.runAsync(
                "INSERT INTO change_requests (request_id, customer_id, type, effective_date, details, status, created_by, note, meta_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
                [
                    queuedActionId,
                    customerPk,
                    intent,
                    action.startDate || null,
                    JSON.stringify(detailsPayload),
                    req.user?.email || 'system',
                    action.summary,
                    metaPayload
                ]
            );
        } else {
            await db.runAsync(
                "INSERT INTO requests (request_id, customer_id, type, details, status, created_by, note, meta_json, created_at, updated_at) VALUES (?, ?, ?, ?, 'PENDING', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
                [
                    queuedActionId,
                    customerPk,
                    intent,
                    JSON.stringify(detailsPayload),
                    req.user?.email || 'system',
                    action.summary,
                    metaPayload
                ]
            );
        }
        return queuedActionId;
    }
`, `REPLACE_QUEUE_HELPERS`);
replaceOnce(`    function buildExecuteResponse(preview, results) {
        const primary = Array.isArray(results) && results.length ? results[0] : {};
        const mode = String(preview && preview.intent || '').toUpperCase();
        const response = { success: true, mode, results, preview };
        if (mode === 'PAYMENT_UPDATE') {
            response.customerId = primary.customerId || preview.selectedCustomerId;
            response.paymentId = primary.paymentId || null;
            response.month = primary.month || '';
            return response;
        }
        if (mode === 'ORDER_CREATE' || mode === 'ORDER_UPDATE') {
            response.orderId = primary.orderId || null;
            response.status = primary.status || null;
            response.customerId = primary.customerId || preview.selectedCustomerId;
            response.result = primary.result || null;
            return response;
        }
        if (mode === 'CUSTOMER_UPDATE') {
            response.customerId = primary.customerId || preview.selectedCustomerId;
            response.updatedFields = primary.updatedFields || [];
            response.customer = primary.customer || null;
            return response;
        }
        if (mode === 'ONBOARD_CUSTOMER' || mode === 'TRIAL_ONBOARD') {
            response.customerId = primary.customerId || null;
            response.subId = primary.subId || null;
            response.customer = primary.customer || null;
            return response;
        }
        if (mode === 'ADD_PRODUCT') {
            response.customerId = primary.customerId || preview.selectedCustomerId;
            response.subId = primary.subId || null;
            return response;
        }
        if (['PAUSE', 'START', 'STOP', 'SKIP_DAY', 'QTY_CHANGE', 'DAY_BY_DAY', 'DELETE_SUBSCRIPTION', 'RESTORE_SUBSCRIPTION', 'SHIFT_CHANGE', 'PRODUCT_REPLACE', 'MODE_CHANGE'].includes(mode)) {
            response.customerId = primary.customerId || preview.selectedCustomerId;
            response.subId = primary.subId || null;
            response.result = primary.result || null;
            return response;
        }
        return response;
    }
`, `REPLACE_EXECUTE_RESPONSE`);
replaceOnce(`    async function insertPendingRequest(req, preview) {
        const requestSeed = Date.now();
        const requestId = 'CHAT' + requestSeed;
        const selectedCustomerId = String(preview.selectedCustomerId || (preview.payment && preview.payment.customerId) || '').trim();
        const customerPk = await resolveScopedCustomerPk(req, selectedCustomerId);
        const detailsPayload = {
            source: 'OPS_CHAT',
            rawText: preview.rawText,
            summary: preview.summary,
            targetText: preview.targetText,
            customerId: selectedCustomerId,
            quantity: preview.quantity,
            quantityMode: preview.quantityMode,
            startDate: preview.startDate,
            endDate: preview.endDate,
            durationDays: preview.durationDays,
            shift: preview.shift || '',
            scheduleType: preview.scheduleType || '',
            scheduleEntries: preview.scheduleEntries,
            orderId: preview.orderId || (preview.selectedOrder ? preview.selectedOrder.orderId : ''),
            orderStatus: preview.orderStatus || '',
            orderItems: preview.orderItems,
            area: preview.area,
            product: preview.product,
            replacementProduct: preview.replacementProduct || null,
            selectedCustomer: preview.selectedCustomer,
            selectedOrder: preview.selectedOrder || null,
            onboarding: preview.onboarding,
            handoff: preview.handoff || null,
            actionRule: preview.actionRule || null,
            selectedSubscription: preview.selectedSubscription || null
        };
        if (preview.intent === 'PAYMENT_UPDATE') {
            detailsPayload.payment = {
                customerId: selectedCustomerId,
                amount: Number(preview.payment && preview.payment.amount || 0) || 0,
                method: normalizePaymentMethod(preview.payment && preview.payment.method || 'CASH'),
                paymentDate: String(preview.payment && preview.payment.paymentDate || ''),
                month: String(preview.payment && preview.payment.month || ''),
                notes: String(preview.payment && preview.payment.notes || preview.rawText || '').trim()
            };
        }
        if (preview.intent === 'CUSTOMER_UPDATE') {
            detailsPayload.customerUpdate = preview.customerUpdate || null;
        }
        await db.runAsync(
            "INSERT INTO requests (request_id, customer_id, type, details, status, created_by, note, meta_json, created_at, updated_at) VALUES (?, ?, ?, ?, 'PENDING', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
            [
                requestId,
                customerPk,
                preview.intent,
                JSON.stringify(detailsPayload),
                req.user?.email || 'system',
                preview.summary,
                JSON.stringify({
                    source: 'OPS_CHAT',
                    requestedBy: req.user?.email || 'system',
                    requestedRole: req.user?.role || 'UNKNOWN',
                    correlationId: req.correlationId || null,
                    customerId: selectedCustomerId || null,
                    customerName: preview.selectedCustomer ? preview.selectedCustomer.name : '',
                    areaId: preview.selectedCustomer ? preview.selectedCustomer.areaId : (preview.area ? preview.area.areaId : ''),
                    deliveryUserId: preview.selectedCustomer ? preview.selectedCustomer.deliveryUserId : '',
                    marketingBy: preview.selectedCustomer ? preview.selectedCustomer.marketingBy : '',
                    productId: preview.product ? preview.product.productId : (preview.onboarding ? preview.onboarding.productId : '')
                })
            ]
        );
        const requestIds = [requestId];
        const extraActions = Array.isArray(preview.additionalActions) ? preview.additionalActions : [];
        for (let index = 0; index < extraActions.length; index += 1) {
            const action = extraActions[index];
            if (!action) continue;
            const queuedId = await queueAdditionalActionRequest(req, preview, action, requestSeed, index, customerPk, selectedCustomerId, requestId);
            if (queuedId) requestIds.push(queuedId);
        }
        return { requestId, requestIds };
    }
`, `REPLACE_INSERT_PENDING`);
replaceOnce(`    app.post('/api/ops-chat/execute', requireRoles(['ADMIN', 'MARKETING']), async (req, res) => {
        try {
            const preview = await buildPreview(req, req.body?.message, req.body?.selectedCustomerId);
            if (preview.needsClarification) {
                return res.status(400).json({ error: 'More details are required before direct execution.', preview });
            }
            const actions = listPreviewActions(preview);
            if (!actions.length) {
                return res.status(400).json({ error: 'No executable actions were detected.', preview });
            }
            const results = [];
            const baseExecutionKey = compactText(req.body?.executionKey || ('OPSCHATEXEC ' + Date.now() + ' ' + preview.selectedCustomerId + ' ' + preview.rawText));
            for (let index = 0; index < actions.length; index += 1) {
                results.push(await executeSingleAction(req, actions[index], baseExecutionKey + ':' + String(index + 1)));
            }
            return res.json(buildExecuteResponse(preview, results));
        } catch (error) {
            res.status(error.statusCode || 500).json({ error: error.message || 'Unable to execute ops chat action' });
        }
    });
`, `REPLACE_EXECUTE_ENDPOINT`);
replaceOnce(`    app.post('/api/ops-chat/submit', requireRoles(['ADMIN', 'MARKETING', 'DELIVERY', 'DELIVERY_BOY']), async (req, res) => {
        try {
            const preview = await buildPreview(req, req.body?.message, req.body?.selectedCustomerId);
            if (preview.needsClarification) {
                return res.status(400).json({ error: 'More details are required before this action can be queued.', preview });
            }
            const queued = await insertPendingRequest(req, preview);
            res.json({
                success: true,
                requestId: queued.requestId,
                requestIds: queued.requestIds,
                preview
            });
        } catch (error) {
            res.status(error.statusCode || 500).json({ error: error.message || 'Unable to queue ops chat action', preview: error.preview || null });
        }
    });
`, `REPLACE_SUBMIT_ENDPOINT`);
const replacements = {
  REPLACE_HELPERS: fs.readFileSync('tmp_replace_helpers.txt','utf8'),
  REPLACE_QUEUED_DETAILS: fs.readFileSync('tmp_replace_queued_details.txt','utf8'),
  REPLACE_QUEUE_HELPERS: fs.readFileSync('tmp_replace_queue_helpers.txt','utf8'),
  REPLACE_EXECUTE_RESPONSE: fs.readFileSync('tmp_replace_execute_response.txt','utf8'),
  REPLACE_INSERT_PENDING: fs.readFileSync('tmp_replace_insert_pending.txt','utf8'),
  REPLACE_EXECUTE_ENDPOINT: fs.readFileSync('tmp_replace_execute_endpoint.txt','utf8'),
  REPLACE_SUBMIT_ENDPOINT: fs.readFileSync('tmp_replace_submit_endpoint.txt','utf8')
};
for (const [key, value] of Object.entries(replacements)) {
  text = text.replace(key, value);
}
fs.writeFileSync(file, text);
console.log('Patched ops-chat backend for partial action planning/execution.');
