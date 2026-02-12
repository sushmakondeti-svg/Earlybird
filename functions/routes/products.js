/* ═══════════════════════════════════════
   PRODUCT & AREA & USER & CONFIG ROUTES
   ═══════════════════════════════════════ */

const express = require("express");
const router = express.Router();
const admin = require("firebase-admin");
const db = admin.firestore();
const { requireRole } = require("../middleware/auth");
const { generateId } = require("../utils/helpers");

// ── GET all products ──
router.get("/", async (req, res) => {
    try {
        const snap = await db.collection("products").get();
        const products = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        products.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
        res.json(products);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── GET active products only ──
router.get("/active", async (req, res) => {
    try {
        const snap = await db.collection("products").where("status", "==", "ACTIVE").get();
        res.json(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── POST create product ──
router.post("/", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const { productId, name, unit, price, upiId } = req.body;
        if (!productId || !name) return res.status(400).json({ error: "productId and name required" });

        await db.collection("products").doc(productId).set({
            productId, name, unit: unit || "LTR", price: Number(price) || 0,
            upiId: upiId || "", status: "ACTIVE",
            createdAt: admin.firestore.FieldValue.serverTimestamp(), createdBy: req.user.email,
        });
        res.status(201).json({ productId, success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ── PUT update product ──
router.put("/:id", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const updates = {};
        ["name", "unit", "price", "upiId", "status"].forEach(f => {
            if (req.body[f] !== undefined) updates[f] = f === "price" ? Number(req.body[f]) : req.body[f];
        });
        await db.collection("products").doc(req.params.id).update(updates);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
