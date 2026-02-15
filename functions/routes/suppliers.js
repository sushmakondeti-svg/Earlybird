/* ═══════════════════════════════════════
   SUPPLIER ROUTES
   /api/suppliers
   ═══════════════════════════════════════ */

const express = require("express");
const router = express.Router();
const admin = require("firebase-admin");
const db = admin.firestore();
const { requireRole } = require("../middleware/auth");
const { currentMonth, generateId, todayISO } = require("../utils/helpers");

// GET /api/suppliers — List all suppliers
router.get("/", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const snap = await db.collection("suppliers").get();
        const suppliers = snap.docs.map(d => ({ supplierId: d.id, ...d.data() }));
        res.json(suppliers);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/suppliers — Add new supplier
router.post("/", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const { name, mobile, address, products, paymentTerms } = req.body;
        if (!name || !mobile) return res.status(400).json({ error: "Name and Mobile required" });

        const supplierId = generateId("SUP");
        await db.collection("suppliers").doc(supplierId).set({
            supplierId, name, mobile, address: address || "",
            products: products || "", paymentTerms: paymentTerms || "COD",
            active: "YES", createdAt: admin.firestore.FieldValue.serverTimestamp()
        });
        res.status(201).json({ supplierId, success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/suppliers/log — Get supply logs
router.get("/log", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const { supplierId, productId, fromDate, toDate } = req.query;
        let query = db.collection("supply_log").orderBy("date", "desc");

        if (supplierId) query = query.where("supplierId", "==", supplierId);
        if (productId) query = query.where("productId", "==", productId);
        if (fromDate) query = query.where("date", ">=", fromDate);
        if (toDate) query = query.where("date", "<=", toDate);

        const snap = await query.limit(100).get();
        const logs = snap.docs.map(d => ({ logId: d.id, ...d.data() }));
        res.json(logs);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/suppliers/log — Record supply
router.post("/log", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const { date, supplierId, productId, qty, rate, batchNo, quality, notes } = req.body;
        if (!supplierId || !productId || !qty) return res.status(400).json({ error: "Supplier, Product and Qty required" });

        // Get details for denormalization
        const [supDoc, prodDoc] = await Promise.all([
            db.collection("suppliers").doc(supplierId).get(),
            db.collection("products").doc(productId).get()
        ]);

        const logId = generateId("SL");
        const amount = Number(qty) * (Number(rate) || 0);

        await db.collection("supply_log").doc(logId).set({
            logId, date: date || todayISO(),
            supplierId, supplierName: supDoc.exists ? supDoc.data().name : supplierId,
            productId, productName: prodDoc.exists ? prodDoc.data().name : productId,
            qty: Number(qty), rate: Number(rate) || 0, amount,
            batchNo: batchNo || "", quality: quality || "GOOD", notes: notes || "",
            receivedBy: req.user.email,
            createdAt: admin.firestore.FieldValue.serverTimestamp()
        });

        res.status(201).json({ logId, success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/suppliers/stock — Stock summary for a month
router.get("/stock", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const month = req.query.month || currentMonth();

        // 1. Get Supplies
        const supplySnap = await db.collection("supply_log")
            .where("date", ">=", month + "-01")
            .where("date", "<=", month + "-31")
            .get();

        const supplied = {};
        supplySnap.docs.forEach(d => {
            const p = d.data();
            supplied[p.productId] = (supplied[p.productId] || 0) + (p.qty || 0);
        });

        // 2. Get Deliveries
        const delSnap = await db.collection("deliveries")
            .where("date", ">=", month + "-01")
            .where("date", "<=", month + "-31")
            .where("status", "in", ["DONE", "PENDING"])
            .get();

        const delivered = {};
        delSnap.docs.forEach(d => {
            const p = d.data();
            delivered[p.productId] = (delivered[p.productId] || 0) + (p.qty || 0);
        });

        // 3. Build Result
        const prodSnap = await db.collection("products").get();
        const results = prodSnap.docs.map(d => {
            const p = d.data();
            const pid = d.id;
            const s = supplied[pid] || 0;
            const dist = delivered[pid] || 0;
            return {
                productId: pid, productName: p.name, unit: p.unit, price: p.price,
                supplied: s, delivered: dist, balance: s - dist
            };
        });

        res.json(results);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/suppliers/payments — Payment summary
router.get("/payments", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const month = req.query.month || currentMonth();

        const supplySnap = await db.collection("supply_log")
            .where("date", ">=", month + "-01")
            .where("date", "<=", month + "-31")
            .get();

        const summary = {};
        supplySnap.docs.forEach(d => {
            const p = d.data();
            const sid = p.supplierId;
            if (!summary[sid]) summary[sid] = { totalQty: 0, totalAmount: 0, entries: 0, name: p.supplierName };
            summary[sid].totalQty += p.qty;
            summary[sid].totalAmount += p.amount;
            summary[sid].entries++;
        });

        // Attach payment terms from supplier details
        const results = [];
        for (const [sid, val] of Object.entries(summary)) {
            const doc = await db.collection("suppliers").doc(sid).get();
            const terms = doc.exists ? doc.data().paymentTerms : "Unknown";
            results.push({ supplierId: sid, ...val, paymentTerms: terms });
        }

        res.json(results);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
