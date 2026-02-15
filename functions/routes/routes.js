/* ═══════════════════════════════════════
   ROUTE OPTIMIZATION ROUTES
   /api/routes
   ═══════════════════════════════════════ */

const express = require("express");
const router = express.Router();
const admin = require("firebase-admin");
const db = admin.firestore();
const { requireRole } = require("../middleware/auth");
const { generateId, todayISO } = require("../utils/helpers");

// POST /api/routes/optimize — Generate optimal route order
router.post("/optimize", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const { areaId, deliveryUser, date } = req.body;
        if (!areaId) return res.status(400).json({ error: "Area ID required" });

        const targetDate = date || todayISO();

        // 1. Get Customers in Area
        const custSnap = await db.collection("customers")
            .where("areaId", "==", areaId)
            .get();

        // 2. Get Deliveries for Date (to filter only those receiving milk?)
        //    Legacy GAS logic included everyone but prioritized those with deliveries.
        //    For simplicity, we'll list ALL active customers in the area, 
        //    but mark if they have a delivery today.

        const delSnap = await db.collection("deliveries")
            .where("date", "==", targetDate)
            .where("areaId", "==", areaId)
            .get();

        const hasDeliveryMap = {};
        delSnap.docs.forEach(d => { hasDeliveryMap[d.data().customerId] = true; });

        let customers = custSnap.docs.map(d => {
            const c = d.data();
            return {
                customerId: d.id,
                name: c.name,
                mobile: c.mobile,
                address: c.address,
                subAreaId: c.subAreaId || "",
                hasDelivery: !!hasDeliveryMap[d.id],
                status: c.status,
                routeOrder: c.routeOrder || 9999
            };
        });

        // Filter: Only Active/Paused (ignore Stopped)
        customers = customers.filter(c => c.status !== "STOPPED");

        // 3. Optimize Sort
        //    Primary: SubArea
        //    Secondary: Existing RouteOrder
        //    Tertiary: Name
        customers.sort((a, b) => {
            const sa = (a.subAreaId || "ZZZ").localeCompare(b.subAreaId || "ZZZ");
            if (sa !== 0) return sa;

            const ro = (a.routeOrder || 9999) - (b.routeOrder || 9999);
            if (ro !== 0) return ro;

            return a.name.localeCompare(b.name);
        });

        res.json({
            areaId, date: targetDate,
            count: customers.length,
            customers
        });

    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/routes/save — Save route order
router.post("/save", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const { areaId, deliveryUser, customerIds } = req.body;
        if (!customerIds || !Array.isArray(customerIds)) return res.status(400).json({ error: "Customer IDs array required" });

        const batch = db.batch();

        // 1. Update Route Order on Customers
        customerIds.forEach((cid, idx) => {
            const ref = db.collection("customers").doc(cid);
            batch.update(ref, {
                routeOrder: idx + 1,
                deliveryUser: deliveryUser || admin.firestore.FieldValue.delete(), // Assign boy if provided
                updatedAt: admin.firestore.FieldValue.serverTimestamp()
            });
        });

        // 2. Save Route Manifest (History)
        const routeId = generateId("RT");
        const summary = {
            routeId, areaId, deliveryUser: deliveryUser || "UNASSIGNED",
            count: customerIds.length,
            customers: customerIds,
            createdAt: admin.firestore.FieldValue.serverTimestamp()
        };
        batch.set(db.collection("routes").doc(routeId), summary);

        await batch.commit();
        res.json({ success: true, routeId, count: customerIds.length });

    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/routes — List saved routes
router.get("/", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const snap = await db.collection("routes").orderBy("createdAt", "desc").limit(20).get();
        const routes = snap.docs.map(d => d.data());
        res.json(routes);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
