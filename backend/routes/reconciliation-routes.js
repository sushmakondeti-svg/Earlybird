'use strict';

function registerReconciliationRoutes({
    app,
    requireAdmin,
    reconciliationService,
    sendError,
    appendScopedAreaCondition
}) {
    if (!app || typeof requireAdmin !== 'function' || !reconciliationService) {
        throw new Error('registerReconciliationRoutes requires app, requireAdmin, and reconciliationService');
    }

    app.post('/api/reconciliation/detect-format', requireAdmin, (req, res) => {
        try {
            const out = reconciliationService.detectFormat({
                headers: req.body?.headers
            });
            res.json(out);
        } catch (e) {
            sendError(res, e);
        }
    });

    app.post('/api/reconciliation/parse', requireAdmin, (req, res) => {
        try {
            const out = reconciliationService.parseStatement({
                data: req.body?.data,
                format: req.body?.format
            });
            res.json(out);
        } catch (e) {
            sendError(res, e);
        }
    });

    app.post('/api/reconciliation/match', requireAdmin, (req, res) => {
        try {
            const out = reconciliationService.matchPayments({
                transactions: req.body?.transactions
            });
            res.json(out);
        } catch (e) {
            sendError(res, e);
        }
    });

    app.post('/api/reconciliation/apply', requireAdmin, (req, res) => {
        try {
            const out = reconciliationService.applyReconciledPayments({
                payments: req.body?.payments || [],
                importId: req.body?.importId,
                month: req.body?.month,
                createdBy: req.user?.email || 'system',
                tenantId: req.tenantId || 'CITY_DEFAULT'
            });
            res.json(out);
        } catch (e) {
            sendError(res, e);
        }
    });

    app.post('/api/reconciliation/manual-match', requireAdmin, (req, res) => {
        const out = reconciliationService.manualMatch({
            transactionRef: req.body?.transactionRef,
            customerId: req.body?.customerId,
            amount: req.body?.amount
        });
        res.json(out);
    });

    app.get('/api/reconciliation/summary', (req, res) => {
        try {
            const out = reconciliationService.getSummary({
                month: req.query?.month,
                applyScope: (conditions) => appendScopedAreaCondition(req, conditions, 'c.area_id')
            });
            res.json(out);
        } catch (e) {
            sendError(res, e);
        }
    });

    app.get('/api/reconciliation/recent', (req, res) => {
        try {
            const out = reconciliationService.getRecent({
                limit: req.query?.limit,
                applyScope: (conditions) => appendScopedAreaCondition(req, conditions, 'c.area_id')
            });
            res.json(out);
        } catch (e) {
            sendError(res, e);
        }
    });

    app.post('/api/reconciliation/export-unmatched', requireAdmin, (req, res) => {
        const csv = reconciliationService.exportUnmatchedCsv({
            unmatched: req.body?.unmatched
        });
        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename=unmatched.csv');
        res.send(csv);
    });
}

module.exports = { registerReconciliationRoutes };
