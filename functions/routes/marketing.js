/* ═══════════════════════════════════════
   MARKETING ROUTES
   /api/marketing
   ═══════════════════════════════════════ */

const express = require("express");
const router = express.Router();
const admin = require("firebase-admin");
const db = admin.firestore();
const { requireRole } = require("../middleware/auth");
const { currentMonth, todayISO, generateId } = require("../utils/helpers");

// GET /api/marketing/dashboard
router.get("/dashboard", requireRole(["ADMIN", "MARKETING"]), async (req, res) => {
    try {
        const user = req.user;
        const email = user.email.toLowerCase();

        // Get my customers
        const custSnap = await db.collection("customers")
            .where("marketingUser", "==", email).get();
        let customers = custSnap.docs.map(d => ({ id: d.id, ...d.data() }));

        const active = customers.filter(c => c.status === "ACTIVE").length;
        const paused = customers.filter(c => c.status === "PAUSED" || c.status === "STOPPED").length;

        // Get balances
        const month = currentMonth();
        const custIds = customers.map(c => c.customerId || c.id);
        let totalBalance = 0;

        for (let i = 0; i < custIds.length; i += 10) {
            const batch = custIds.slice(i, i + 10);
            const billSnap = await db.collection("monthly_bills")
                .where("month", "==", month)
                .where("customerId", "in", batch)
                .get();
            billSnap.docs.forEach(d => { totalBalance += d.data().closing || 0; });
        }

        res.json({
            totalCustomers: customers.length,
            activeCustomers: active,
            pausedCustomers: paused,
            totalBalance: Math.round(totalBalance),
            customers,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/marketing/onboard — onboard new customer
router.post("/onboard", requireRole(["ADMIN", "MARKETING"]), async (req, res) => {
    try {
        const { name, mobile, address, areaId, subAreaId, productId, qty, shift, paymentMode, trialOrRegular } = req.body;
        if (!name || !mobile) return res.status(400).json({ error: "Name and mobile required" });

        const customerId = generateId("CUST");
        const custData = {
            customerId, name: name.trim(), mobile: String(mobile).trim(),
            address: address || "", areaId: areaId || "", subAreaId: subAreaId || "",
            marketingUser: req.user.email.toLowerCase(),
            deliveryUser: "", status: "ACTIVE",
            paymentMode: paymentMode || "", trialOrRegular: trialOrRegular || "Regular",
            entryDate: todayISO(), email: "",
            createdAt: admin.firestore.FieldValue.serverTimestamp(), createdBy: req.user.email,
        };

        await db.collection("customers").doc(customerId).set(custData);

        // Create subscription if product provided
        let subId = null;
        if (productId) {
            subId = generateId("SUB");
            const prodDoc = await db.collection("products").doc(productId).get();
            await db.collection("subscriptions").doc(subId).set({
                subId, customerId, productId,
                productName: prodDoc.exists ? prodDoc.data().name : productId,
                defaultQty: Number(qty) || 1, shift: shift || "MORNING",
                customPrice: null, status: "ACTIVE",
                startDate: todayISO(),
                createdAt: admin.firestore.FieldValue.serverTimestamp(), createdBy: req.user.email,
            });
        }

        res.status(201).json({ customerId, subId, success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/marketing/request — submit request (pause, stop, qty change, etc.)
router.post("/request", requireRole(["ADMIN", "MARKETING"]), async (req, res) => {
    try {
        const { type, customerId, subId, details } = req.body;
        const reqId = generateId("REQ");

        await db.collection("requests").doc(reqId).set({
            reqId, type: type || "OTHER",
            customerId: customerId || "", subId: subId || "",
            details: details || {},
            status: "PENDING",
            requestedBy: req.user.email,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });

        res.status(201).json({ reqId, success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/marketing/requests — get my requests
router.get("/requests", requireRole(["ADMIN", "MARKETING"]), async (req, res) => {
    try {
        let query = db.collection("requests").orderBy("createdAt", "desc").limit(100);
        if (req.user.role === "MARKETING") {
            query = query.where("requestedBy", "==", req.user.email);
        }
        const snap = await query.get();
        res.json(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
