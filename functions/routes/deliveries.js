/* ═══════════════════════════════════════
   DELIVERY ROUTES
   /api/deliveries
   ═══════════════════════════════════════ */

const express = require("express");
const router = express.Router();
const admin = require("firebase-admin");
const db = admin.firestore();
const { requireRole } = require("../middleware/auth");
const { todayISO, generateId } = require("../utils/helpers");

// GET /api/deliveries?date=YYYY-MM-DD&deliveryUser=xxx&shift=MORNING
router.get("/", async (req, res) => {
    try {
        const date = req.query.date || todayISO();
        const { deliveryUser, shift, status, customerId } = req.query;
        const user = req.user;

        let query = db.collection("deliveries").where("date", "==", date);

        if (user.role === "DELIVERY") {
            query = query.where("deliveryUser", "==", user.email);
        } else if (deliveryUser) {
            query = query.where("deliveryUser", "==", deliveryUser);
        }

        if (shift) query = query.where("shift", "==", shift);
        if (status) query = query.where("status", "==", status);
        if (customerId) query = query.where("customerId", "==", customerId);

        const snap = await query.get();
        const deliveries = snap.docs.map(d => ({ id: d.id, ...d.data() }));

        // Sort by route order
        deliveries.sort((a, b) => (a.routeOrder || 999) - (b.routeOrder || 999));

        res.json(deliveries);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/deliveries/:id/done — mark delivery as done
router.put("/:id/done", async (req, res) => {
    try {
        const { qty, notes } = req.body;
        const docRef = db.collection("deliveries").doc(req.params.id);
        const doc = await docRef.get();
        if (!doc.exists) return res.status(404).json({ error: "Delivery not found" });

        const updates = {
            status: "DONE",
            qty: qty !== undefined ? Number(qty) : doc.data().qty,
            doneAt: admin.firestore.FieldValue.serverTimestamp(),
            doneBy: req.user.email,
            notes: notes || "",
        };

        await docRef.update(updates);

        res.json({ success: true, deliveryId: req.params.id });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/deliveries/:id/skip — skip delivery
router.put("/:id/skip", async (req, res) => {
    try {
        const { reason } = req.body;
        const docRef = db.collection("deliveries").doc(req.params.id);
        const doc = await docRef.get();
        if (!doc.exists) return res.status(404).json({ error: "Delivery not found" });

        await docRef.update({
            status: "SKIPPED",
            qty: 0,
            notes: reason || "Skipped",
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/deliveries/generate — generate deliveries for a date
router.post("/generate", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const date = req.body.date || todayISO();
        const shift = req.body.shift || null;

        // Check if already generated
        const existing = await db.collection("deliveries")
            .where("date", "==", date)
            .limit(1).get();
        if (!existing.empty) {
            return res.status(409).json({ error: "Deliveries already generated for " + date });
        }

        // Get active subscriptions
        const subsSnap = await db.collection("subscriptions")
            .where("status", "==", "ACTIVE")
            .get();

        const batch = db.batch();
        let count = 0;

        for (const subDoc of subsSnap.docs) {
            const sub = subDoc.data();
            if (shift && sub.shift !== shift) continue;

            // Check for calendar override
            const ovSnap = await db.collection("calendar_overrides")
                .where("subId", "==", sub.subId)
                .where("date", "==", date)
                .limit(1).get();

            let qty = sub.defaultQty;
            if (!ovSnap.empty) {
                qty = ovSnap.docs[0].data().qty;
                if (qty === 0) continue; // Skip if override is 0
            }

            // Get customer info
            const custDoc = await db.collection("customers").doc(sub.customerId).get();
            if (!custDoc.exists || custDoc.data().status !== "ACTIVE") continue;
            const cust = custDoc.data();

            const delId = generateId("DEL");
            const delRef = db.collection("deliveries").doc(delId);
            batch.set(delRef, {
                deliveryId: delId,
                date,
                customerId: sub.customerId,
                customerName: cust.name,
                productId: sub.productId,
                productName: sub.productName || sub.productId,
                subId: sub.subId,
                qty,
                price: sub.customPrice || 0,
                shift: sub.shift,
                deliveryUser: cust.deliveryUser || "",
                areaId: cust.areaId || "",
                status: "PENDING",
                routeOrder: 0,
                notes: "",
                latitude: null,
                longitude: null,
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
            });
            count++;
        }

        await batch.commit();
        res.json({ success: true, date, generated: count });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/deliveries/summary?date=YYYY-MM-DD
router.get("/summary", async (req, res) => {
    try {
        const date = req.query.date || todayISO();
        const snap = await db.collection("deliveries").where("date", "==", date).get();

        let total = 0, done = 0, pending = 0, skipped = 0, totalQty = 0;
        const byShift = { MORNING: { total: 0, done: 0 }, EVENING: { total: 0, done: 0 } };
        const byDeliveryUser = {};

        snap.docs.forEach(d => {
            const del = d.data();
            total++;
            if (del.status === "DONE") { done++; totalQty += del.qty || 0; }
            else if (del.status === "SKIPPED") skipped++;
            else pending++;

            const sh = del.shift || "MORNING";
            if (byShift[sh]) { byShift[sh].total++; if (del.status === "DONE") byShift[sh].done++; }

            const du = del.deliveryUser || "unassigned";
            if (!byDeliveryUser[du]) byDeliveryUser[du] = { total: 0, done: 0 };
            byDeliveryUser[du].total++;
            if (del.status === "DONE") byDeliveryUser[du].done++;
        });

        res.json({ date, total, done, pending, skipped, totalQty, byShift, byDeliveryUser });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
