'use strict';
const { createIdGenerator } = require('../services/id-generator');

function registerSubscriptionTemplateRoutes({
    app,
    db,
    requireRoles,
    getSubscriptionTemplateBundles,
    hasTemplateItemPayload,
    collectTemplateItemPayload,
    normalizeTemplateItems,
    toTemplateProductsJson,
    getSubscriptionTemplateBundleById
}) {
    if (!app) {
        throw new Error('registerSubscriptionTemplateRoutes requires app');
    }
    const idGenerator = createIdGenerator(db);

    app.get('/api/subscription-templates', requireRoles(['ADMIN', 'SUPPLIER', 'MARKETING']), (req, res) => {
        try {
            res.json(getSubscriptionTemplateBundles());
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/subscription-templates', requireRoles(['ADMIN', 'SUPPLIER', 'MARKETING']), (req, res) => {
        try {
            const templateId = idGenerator.nextTemplateId();
            const name = String(req.body?.name || '').trim();
            const description = String(req.body?.description || '').trim();
            if (!name) return res.status(400).json({ error: 'name is required' });

            const rawItems = collectTemplateItemPayload(req.body || {});
            const items = normalizeTemplateItems(rawItems);
            if (!items.length) {
                return res.status(400).json({ error: 'at least one template item is required' });
            }
            const first = items[0];

            const createTx = db.transaction(() => {
                const insert = db.prepare(`
                    INSERT INTO subscription_templates (
                        template_id, name, description, product_id, product_ref, qty, pattern, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                `);
                const info = insert.run(
                    templateId,
                    name,
                    description || null,
                    first.productPk,
                    first.productId,
                    Number(first.defaultQty || 0),
                    String(first.pattern || 'DAILY').toUpperCase()
                );
                const templatePk = Number(info.lastInsertRowid);

                const insertItem = db.prepare(`
                    INSERT INTO subscription_template_items (
                        template_pk, product_id, product_ref, default_qty, shift, pattern, sort_order, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                `);
                items.forEach((item, idx) => {
                    insertItem.run(
                        templatePk,
                        item.productPk,
                        item.productId,
                        Number(item.defaultQty || 0),
                        String(item.shift || 'MORNING').toUpperCase(),
                        String(item.pattern || 'DAILY').toUpperCase(),
                        Number.isInteger(item.sortOrder) ? item.sortOrder : idx
                    );
                });
            });
            createTx();

            const created = getSubscriptionTemplateBundleById(templateId);
            res.json(created || {
                templateId,
                id: templateId,
                name,
                description,
                productId: first.productId,
                qty: Number(first.defaultQty || 0),
                pattern: String(first.pattern || 'DAILY').toUpperCase(),
                productsJson: toTemplateProductsJson(items),
                items
            });
        } catch (e) {
            res.status(e.statusCode || 500).json({ error: e.message });
        }
    });

    app.put('/api/subscription-templates/:id', requireRoles(['ADMIN', 'SUPPLIER', 'MARKETING']), (req, res) => {
        try {
            const templateId = String(req.params.id || '').trim();
            const existing = db.prepare(`
                SELECT id
                FROM subscription_templates
                WHERE template_id = ?
                LIMIT 1
            `).get(templateId);
            if (!existing) return res.status(404).json({ error: 'Not found' });

            const sets = [];
            const values = [];

            if (req.body?.name !== undefined) {
                const nextName = String(req.body.name || '').trim();
                if (!nextName) return res.status(400).json({ error: 'name cannot be empty' });
                sets.push('name = ?');
                values.push(nextName);
            }
            if (req.body?.description !== undefined) {
                sets.push('description = ?');
                values.push(String(req.body.description || '').trim() || null);
            }

            const shouldReplaceItems = hasTemplateItemPayload(req.body || {});
            let items = [];
            if (shouldReplaceItems) {
                items = normalizeTemplateItems(collectTemplateItemPayload(req.body || {}));
                if (!items.length) {
                    return res.status(400).json({ error: 'at least one template item is required' });
                }
                const first = items[0];
                sets.push('product_id = ?');
                values.push(first.productPk);
                sets.push('product_ref = ?');
                values.push(first.productId);
                sets.push('qty = ?');
                values.push(Number(first.defaultQty || 0));
                sets.push('pattern = ?');
                values.push(String(first.pattern || 'DAILY').toUpperCase());
            }

            if (!sets.length && !shouldReplaceItems) {
                return res.status(400).json({ error: 'No fields to update' });
            }

            const updateTx = db.transaction(() => {
                if (sets.length) {
                    db.prepare(`
                        UPDATE subscription_templates
                        SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP
                        WHERE id = ?
                    `).run(...values, existing.id);
                } else {
                    db.prepare(`
                        UPDATE subscription_templates
                        SET updated_at = CURRENT_TIMESTAMP
                        WHERE id = ?
                    `).run(existing.id);
                }

                if (shouldReplaceItems) {
                    db.prepare('DELETE FROM subscription_template_items WHERE template_pk = ?').run(existing.id);
                    const insertItem = db.prepare(`
                        INSERT INTO subscription_template_items (
                            template_pk, product_id, product_ref, default_qty, shift, pattern, sort_order, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                    `);
                    items.forEach((item, idx) => {
                        insertItem.run(
                            existing.id,
                            item.productPk,
                            item.productId,
                            Number(item.defaultQty || 0),
                            String(item.shift || 'MORNING').toUpperCase(),
                            String(item.pattern || 'DAILY').toUpperCase(),
                            Number.isInteger(item.sortOrder) ? item.sortOrder : idx
                        );
                    });
                }
            });
            updateTx();

            res.json({ success: true, template: getSubscriptionTemplateBundleById(templateId) });
        } catch (e) {
            res.status(e.statusCode || 500).json({ error: e.message });
        }
    });

    app.delete('/api/subscription-templates/:id', requireRoles(['ADMIN', 'SUPPLIER', 'MARKETING']), (req, res) => {
        try {
            const info = db.prepare('DELETE FROM subscription_templates WHERE template_id = ?').run(String(req.params.id));
            if (!info.changes) return res.status(404).json({ error: 'Not found' });
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
}

module.exports = { registerSubscriptionTemplateRoutes };
