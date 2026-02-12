/* ═══════════════════════════════════════
   ANALYTICS ROUTES
   /api/analytics
   ═══════════════════════════════════════ */

const express = require("express");
const router = express.Router();
const admin = require("firebase-admin");
const db = admin.firestore();
const { requireRole } = require("../middleware/auth");
const { currentMonth } = require("../utils/helpers");

router.get("/", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const month = req.query.month || currentMonth();

        const [custSnap, billSnap, delSnap, subSnap] = await Promise.all([
            db.collection("customers").get(),
            db.collection("monthly_bills").where("month", "==", month).get(),
            db.collection("deliveries").where("date", ">=", month + "-01").where("date", "<=", month + "-31").get(),
            db.collection("subscriptions").where("status", "==", "ACTIVE").get(),
        ]);

        // Customer stats
        const total = custSnap.size;
        const active = custSnap.docs.filter(d => d.data().status === "ACTIVE").length;
        const paused = custSnap.docs.filter(d => d.data().status === "PAUSED" || d.data().status === "STOPPED").length;

        // Revenue stats
        let totalBill = 0, totalPaid = 0, totalBal = 0;
        billSnap.docs.forEach(d => {
            totalBill += d.data().monthBill || 0;
            totalPaid += d.data().paid || 0;
            totalBal += d.data().closing || 0;
        });

        // Delivery stats
        const totalDel = delSnap.size;
        const doneDel = delSnap.docs.filter(d => d.data().status === "DONE").length;

        // Area breakdown
        const areaStats = {};
        custSnap.docs.forEach(d => {
            const area = d.data().areaId || "Unknown";
            if (!areaStats[area]) areaStats[area] = { customers: 0, active: 0 };
            areaStats[area].customers++;
            if (d.data().status === "ACTIVE") areaStats[area].active++;
        });

        // Product breakdown
        const productStats = {};
        subSnap.docs.forEach(d => {
            const pid = d.data().productId;
            if (!productStats[pid]) productStats[pid] = { name: d.data().productName || pid, subscribers: 0 };
            productStats[pid].subscribers++;
        });

        res.json({
            month,
            customers: { total, active, paused },
            revenue: { monthBill: Math.round(totalBill), monthPaid: Math.round(totalPaid), outstanding: Math.round(totalBal) },
            deliveries: { total: totalDel, done: doneDel, rate: totalDel > 0 ? Math.round(doneDel / totalDel * 100) : 0 },
            areaStats,
            productStats,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
