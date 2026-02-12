/* ═══════════════════════════════════════
   MASTERSHEET GRID ROUTES
   /api/mastersheet
   The main 31-day grid — the most critical endpoint
   ═══════════════════════════════════════ */

const express = require("express");
const router = express.Router();
const admin = require("firebase-admin");
const db = admin.firestore();
const { requireRole } = require("../middleware/auth");
const { currentMonth, daysInMonth, paginate } = require("../utils/helpers");

// GET /api/mastersheet/grid?month=YYYY-MM&productId=XX&page=1&pageSize=50
router.get("/grid", requireRole(["ADMIN", "MARKETING"]), async (req, res) => {
    try {
        const month = req.query.month || currentMonth();
        const productId = req.query.productId || "";
        const page = parseInt(req.query.page) || 1;
        const pageSize = parseInt(req.query.pageSize) || 50;
        const user = req.user;

        const [yr, mn] = month.split("-").map(Number);
        const dim = daysInMonth(yr, mn);

        // ── Parallel data fetching (FAST in Firestore) ──
        const [custSnap, subsSnap, prodSnap] = await Promise.all([
            db.collection("customers").get(),
            db.collection("subscriptions").where("status", "in", ["ACTIVE", "PAUSED"]).get(),
            db.collection("products").get(),
        ]);

        // Build maps
        const prodMap = {};
        prodSnap.docs.forEach(d => { prodMap[d.id] = d.data(); });

        const subMap = {};
        subsSnap.docs.forEach(d => {
            const s = d.data();
            if (!subMap[s.customerId]) subMap[s.customerId] = [];
            subMap[s.customerId].push(s);
        });

        // Filter customers by role
        let customers = custSnap.docs.map(d => ({ id: d.id, ...d.data() }));
        if (user.role === "MARKETING") {
            customers = customers.filter(c => (c.marketingUser || "").toLowerCase() === user.email.toLowerCase());
        }

        // Sort
        customers.sort((a, b) => {
            const aa = ((a.areaId || "") + (a.subAreaId || "") + (a.name || "")).toLowerCase();
            const bb = ((b.areaId || "") + (b.subAreaId || "") + (b.name || "")).toLowerCase();
            return aa.localeCompare(bb);
        });

        const totalCustomers = customers.length;

        // Paginate BEFORE heavy processing
        const startIdx = (page - 1) * pageSize;
        const pagedCustomers = customers.slice(startIdx, startIdx + pageSize);

        // Get deliveries for THIS PAGE's customers only (targeted query)
        const pagedCustIds = pagedCustomers.map(c => c.customerId || c.id);

        // Firestore 'in' query limited to 10, so batch
        const deliveryMap = {};
        const overrideMap = {};

        for (let i = 0; i < pagedCustIds.length; i += 10) {
            const batch = pagedCustIds.slice(i, i + 10);
            const [delSnap, ovSnap] = await Promise.all([
                db.collection("deliveries")
                    .where("customerId", "in", batch)
                    .where("date", ">=", month + "-01")
                    .where("date", "<=", month + "-31")
                    .get(),
                db.collection("calendar_overrides")
                    .where("customerId", "in", batch)
                    .where("date", ">=", month + "-01")
                    .where("date", "<=", month + "-31")
                    .get(),
            ]);

            delSnap.docs.forEach(d => {
                const del = d.data();
                const key = del.customerId + "_" + del.date + "_" + del.productId;
                deliveryMap[key] = { qty: del.qty || 0, status: del.status };
            });

            ovSnap.docs.forEach(d => {
                const ov = d.data();
                overrideMap[ov.subId + "_" + ov.date] = ov.qty;
            });
        }

        // Get bills for paged customers
        const billMap = {};
        for (let i = 0; i < pagedCustIds.length; i += 10) {
            const batch = pagedCustIds.slice(i, i + 10);
            const billSnap = await db.collection("monthly_bills")
                .where("month", "==", month)
                .where("customerId", "in", batch)
                .get();
            billSnap.docs.forEach(d => {
                const b = d.data();
                billMap[b.customerId] = { monthBill: b.monthBill || 0, opening: b.opening || 0, paid: b.paid || 0, closing: b.closing || 0 };
            });
        }

        // ── Build grid rows ──
        const gridRows = pagedCustomers.map(cust => {
            const custId = cust.customerId || cust.id;
            const mySubs = subMap[custId] || [];

            // Find target subscription
            let targetSub = null;
            const otherProducts = [];
            mySubs.forEach(s => {
                if (s.status !== "ACTIVE" && s.status !== "PAUSED") return;
                if (productId && s.productId === productId) targetSub = s;
                else if (!productId && !targetSub) targetSub = s;
                else {
                    const p = prodMap[s.productId] || {};
                    otherProducts.push({ productId: s.productId, name: p.name || s.productId, unit: p.unit || "" });
                }
            });

            // Build 31-day array
            const days = [];
            let totalQty = 0;

            for (let d = 1; d <= dim; d++) {
                const dateStr = month + "-" + String(d).padStart(2, "0");
                let qty = 0, status = "", hasOverride = false, hasDelivery = false;

                if (targetSub) {
                    const delKey = custId + "_" + dateStr + "_" + targetSub.productId;
                    if (deliveryMap[delKey]) {
                        qty = deliveryMap[delKey].qty;
                        status = deliveryMap[delKey].status;
                        hasDelivery = true;
                    }

                    const ovKey = targetSub.subId + "_" + dateStr;
                    if (overrideMap[ovKey] !== undefined) {
                        hasOverride = true;
                        if (!hasDelivery) qty = overrideMap[ovKey];
                    }

                    if (!hasDelivery && !hasOverride) {
                        const dateObj = new Date(yr, mn - 1, d);
                        if (dateObj > new Date()) {
                            qty = targetSub.defaultQty;
                            status = "EXPECTED";
                        }
                    }
                }

                totalQty += qty;
                days.push({ day: d, qty, status, ov: hasOverride ? 1 : 0 });
            }

            const prodInfo = targetSub ? (prodMap[targetSub.productId] || {}) : {};
            const price = (targetSub && targetSub.customPrice) || prodInfo.price || 0;
            const bill = billMap[custId] || {};

            return {
                customerId: custId,
                name: cust.name,
                mobile: cust.mobile,
                address: cust.address || "",
                areaId: cust.areaId || "",
                subAreaId: cust.subAreaId || "",
                marketingUser: cust.marketingUser || "",
                deliveryUser: cust.deliveryUser || "",
                status: cust.status || "",
                paymentMode: cust.paymentMode || "",
                shift: targetSub ? targetSub.shift : "",
                trialOrRegular: cust.trialOrRegular || "Regular",
                productId: targetSub ? targetSub.productId : "",
                productName: prodInfo.name || "",
                productUnit: prodInfo.unit || "",
                price,
                subId: targetSub ? targetSub.subId : "",
                defaultQty: targetSub ? targetSub.defaultQty : 0,
                days,
                totalQty: Math.round(totalQty * 100) / 100,
                totalAmount: Math.round(totalQty * price),
                otherProducts,
                monthBill: bill.monthBill || 0,
                prevBalance: bill.opening || 0,
                monthPaid: bill.paid || 0,
                balance: bill.closing || 0,
            };
        });

        res.json({
            customers: gridRows,
            daysInMonth: dim,
            month,
            productId: productId || "",
            totalCustomers,
            page,
            pageSize,
        });
    } catch (err) {
        console.error("GET /mastersheet/grid error:", err);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/mastersheet/summary?month=YYYY-MM
router.get("/summary", requireRole(["ADMIN", "MARKETING"]), async (req, res) => {
    try {
        const month = req.query.month || currentMonth();
        const user = req.user;
        const today = new Date().toISOString().slice(0, 10);

        const [custSnap, billSnap, delSnap] = await Promise.all([
            db.collection("customers").get(),
            db.collection("monthly_bills").where("month", "==", month).get(),
            db.collection("deliveries").where("date", "==", today).get(),
        ]);

        let total = 0, active = 0;
        custSnap.docs.forEach(d => {
            const c = d.data();
            if (user.role === "MARKETING" && (c.marketingUser || "").toLowerCase() !== user.email) return;
            total++;
            if (c.status === "ACTIVE") active++;
        });

        let monthBill = 0, monthPaid = 0, outstanding = 0;
        billSnap.docs.forEach(d => {
            const b = d.data();
            monthBill += b.monthBill || 0;
            monthPaid += b.paid || 0;
            outstanding += b.closing || 0;
        });

        let todayDel = 0, todayDone = 0;
        delSnap.docs.forEach(d => {
            todayDel++;
            if (d.data().status === "DONE") todayDone++;
        });

        res.json({
            totalCustomers: total, activeCustomers: active,
            monthBill: Math.round(monthBill), monthPaid: Math.round(monthPaid),
            outstanding: Math.round(outstanding),
            todayDeliveries: todayDel, todayDone,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/mastersheet/cell — inline edit
router.put("/cell", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const { customerId, productId, day, newQty } = req.body;
        const month = req.body.month || currentMonth();
        const dateStr = month + "-" + String(day).padStart(2, "0");
        const today = new Date().toISOString().slice(0, 10);

        if (dateStr <= today) {
            // Update delivery record
            const delSnap = await db.collection("deliveries")
                .where("customerId", "==", customerId)
                .where("productId", "==", productId)
                .where("date", "==", dateStr)
                .limit(1).get();

            if (!delSnap.empty) {
                await delSnap.docs[0].ref.update({
                    qty: Number(newQty),
                    status: Number(newQty) > 0 ? "DONE" : "SKIPPED",
                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                });
                return res.json({ success: true, updated: "delivery" });
            }
        }

        // Future or no record: calendar override
        const subSnap = await db.collection("subscriptions")
            .where("customerId", "==", customerId)
            .where("productId", "==", productId)
            .where("status", "in", ["ACTIVE", "PAUSED"])
            .limit(1).get();

        if (subSnap.empty) return res.status(404).json({ error: "No active subscription found" });

        const subId = subSnap.docs[0].data().subId;
        await db.collection("calendar_overrides").add({
            subId, customerId, date: dateStr, qty: Number(newQty),
            reason: "Grid edit", source: "MANUAL",
            createdBy: req.user.email, createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });

        res.json({ success: true, updated: "override" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
