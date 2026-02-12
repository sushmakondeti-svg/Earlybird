/* ═══════════════════════════════════════
   SUBSCRIPTION ROUTES
   /api/subscriptions
   ═══════════════════════════════════════ */

const express = require("express");
const router = express.Router();
const admin = require("firebase-admin");
const db = admin.firestore();
const { requireRole } = require("../middleware/auth");
const { generateId } = require("../utils/helpers");

// GET /api/subscriptions?customerId=XXX
router.get("/", async (req, res) => {
    try {
        const { customerId, status } = req.query;
        let query = db.collection("subscriptions");
        if (customerId) query = query.where("customerId", "==", customerId);
        if (status) query = query.where("status", "==", status.toUpperCase());

        const snap = await query.get();
        const subs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        res.json(subs);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/subscriptions — create
router.post("/", async (req, res) => {
    try {
        const { customerId, productId, defaultQty, shift, customPrice, startDate } = req.body;
        if (!customerId || !productId) return res.status(400).json({ error: "customerId and productId required" });

        // Check customer exists
        const custDoc = await db.collection("customers").doc(customerId).get();
        if (!custDoc.exists) return res.status(404).json({ error: "Customer not found" });

        // Check product exists
        const prodDoc = await db.collection("products").doc(productId).get();
        if (!prodDoc.exists) return res.status(404).json({ error: "Product not found" });

        // Check duplicate active sub
        const dupSnap = await db.collection("subscriptions")
            .where("customerId", "==", customerId)
            .where("productId", "==", productId)
            .where("status", "==", "ACTIVE")
            .limit(1).get();
        if (!dupSnap.empty) return res.status(409).json({ error: "Active subscription already exists for this product" });

        const subId = generateId("SUB");
        const subData = {
            subId,
            customerId,
            productId,
            productName: prodDoc.data().name || productId,
            defaultQty: Number(defaultQty) || 1,
            shift: shift || "MORNING",
            customPrice: customPrice ? Number(customPrice) : null,
            status: "ACTIVE",
            startDate: startDate || new Date().toISOString().slice(0, 10),
            pauseDate: null,
            stopDate: null,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            createdBy: req.user.email,
        };

        await db.collection("subscriptions").doc(subId).set(subData);

        await db.collection("audit_log").add({
            action: "CREATE_SUBSCRIPTION", entity: "SUBSCRIPTION", entityId: subId,
            data: { customerId, productId, defaultQty: subData.defaultQty },
            user: req.user.email, timestamp: admin.firestore.FieldValue.serverTimestamp(),
        });

        res.status(201).json(subData);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/subscriptions/:id/status — pause, resume, stop
router.put("/:id/status", async (req, res) => {
    try {
        const { status, reason } = req.body;
        if (!["ACTIVE", "PAUSED", "STOPPED"].includes(status)) {
            return res.status(400).json({ error: "Invalid status" });
        }

        const docRef = db.collection("subscriptions").doc(req.params.id);
        const doc = await docRef.get();
        if (!doc.exists) return res.status(404).json({ error: "Subscription not found" });

        const updates = {
            status,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedBy: req.user.email,
        };

        if (status === "PAUSED") updates.pauseDate = new Date().toISOString().slice(0, 10);
        if (status === "STOPPED") updates.stopDate = new Date().toISOString().slice(0, 10);
        if (status === "ACTIVE") { updates.pauseDate = null; updates.stopDate = null; }

        await docRef.update(updates);

        await db.collection("audit_log").add({
            action: "CHANGE_SUB_STATUS", entity: "SUBSCRIPTION", entityId: req.params.id,
            data: { oldStatus: doc.data().status, newStatus: status, reason },
            user: req.user.email, timestamp: admin.firestore.FieldValue.serverTimestamp(),
        });

        res.json({ success: true, status });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/subscriptions/:id — update qty, price, shift
router.put("/:id", async (req, res) => {
    try {
        const docRef = db.collection("subscriptions").doc(req.params.id);
        const doc = await docRef.get();
        if (!doc.exists) return res.status(404).json({ error: "Subscription not found" });

        const updates = {};
        if (req.body.defaultQty !== undefined) updates.defaultQty = Number(req.body.defaultQty);
        if (req.body.customPrice !== undefined) updates.customPrice = Number(req.body.customPrice);
        if (req.body.shift) updates.shift = req.body.shift;
        updates.updatedAt = admin.firestore.FieldValue.serverTimestamp();

        await docRef.update(updates);
        res.json({ success: true, updated: updates });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
