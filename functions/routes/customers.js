/* ═══════════════════════════════════════
   CUSTOMER ROUTES
   /api/customers
   ═══════════════════════════════════════ */

const express = require("express");
const router = express.Router();
const admin = require("firebase-admin");
const db = admin.firestore();
const { requireRole } = require("../middleware/auth");
const { generateId, paginate } = require("../utils/helpers");

// GET /api/customers — list with pagination, search, filters
router.get("/", async (req, res) => {
    try {
        const { page = 1, pageSize = 50, search, area, status, deliveryUser, marketingUser, shift } = req.query;
        const user = req.user;

        let query = db.collection("customers");

        // Role-based filtering
        if (user.role === "MARKETING") {
            query = query.where("marketingUser", "==", user.email);
        } else if (user.role === "DELIVERY") {
            query = query.where("deliveryUser", "==", user.email);
        }

        // Status filter
        if (status) query = query.where("status", "==", status.toUpperCase());
        if (area) query = query.where("areaId", "==", area);
        if (deliveryUser) query = query.where("deliveryUser", "==", deliveryUser);
        if (shift) query = query.where("shift", "==", shift);

        const snapshot = await query.get();
        let customers = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));

        // Client-side search (Firestore doesn't support full-text search natively)
        if (search) {
            const q = search.toLowerCase();
            customers = customers.filter(c =>
                (c.name || "").toLowerCase().includes(q) ||
                (c.mobile || "").includes(q) ||
                (c.customerId || "").toLowerCase().includes(q) ||
                (c.areaId || "").toLowerCase().includes(q)
            );
        }

        // Sort
        customers.sort((a, b) => {
            const aa = ((a.areaId || "") + (a.subAreaId || "") + (a.name || "")).toLowerCase();
            const bb = ((b.areaId || "") + (b.subAreaId || "") + (b.name || "")).toLowerCase();
            return aa.localeCompare(bb);
        });

        const result = paginate(customers, parseInt(page), parseInt(pageSize));
        res.json(result);
    } catch (err) {
        console.error("GET /customers error:", err);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/customers/:id — single customer detail
router.get("/:id", async (req, res) => {
    try {
        const doc = await db.collection("customers").doc(req.params.id).get();
        if (!doc.exists) return res.status(404).json({ error: "Customer not found" });

        const customer = { id: doc.id, ...doc.data() };

        // Get subscriptions
        const subsSnap = await db.collection("subscriptions")
            .where("customerId", "==", req.params.id)
            .get();
        customer.subscriptions = subsSnap.docs.map(d => ({ id: d.id, ...d.data() }));

        // Get balance from latest bill
        const billSnap = await db.collection("monthly_bills")
            .where("customerId", "==", req.params.id)
            .orderBy("month", "desc")
            .limit(1)
            .get();
        if (!billSnap.empty) {
            customer.balance = billSnap.docs[0].data().closing || 0;
        }

        res.json(customer);
    } catch (err) {
        console.error("GET /customers/:id error:", err);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/customers — create new customer
router.post("/", async (req, res) => {
    try {
        const { name, mobile, address, areaId, subAreaId, marketingUser, deliveryUser, paymentMode, trialOrRegular, email } = req.body;

        if (!name || !mobile) return res.status(400).json({ error: "Name and mobile are required" });

        // Check duplicate mobile
        const existing = await db.collection("customers").where("mobile", "==", mobile).limit(1).get();
        if (!existing.empty) return res.status(409).json({ error: "Customer with this mobile already exists" });

        const customerId = generateId("CUST");
        const customerData = {
            customerId,
            name: name.trim(),
            mobile: String(mobile).trim(),
            address: address || "",
            areaId: areaId || "",
            subAreaId: subAreaId || "",
            marketingUser: (marketingUser || req.user.email).toLowerCase(),
            deliveryUser: (deliveryUser || "").toLowerCase(),
            status: "ACTIVE",
            paymentMode: paymentMode || "",
            entryDate: new Date().toISOString().slice(0, 10),
            trialOrRegular: trialOrRegular || "Regular",
            email: email || "",
            latitude: null,
            longitude: null,
            housePhotoUrl: "",
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            createdBy: req.user.email,
        };

        await db.collection("customers").doc(customerId).set(customerData);

        // Audit log
        await db.collection("audit_log").add({
            action: "CREATE_CUSTOMER",
            entity: "CUSTOMER",
            entityId: customerId,
            data: { name, mobile },
            user: req.user.email,
            timestamp: admin.firestore.FieldValue.serverTimestamp(),
        });

        res.status(201).json({ customerId, ...customerData });
    } catch (err) {
        console.error("POST /customers error:", err);
        res.status(500).json({ error: err.message });
    }
});

// PUT /api/customers/:id — update customer
router.put("/:id", async (req, res) => {
    try {
        const docRef = db.collection("customers").doc(req.params.id);
        const doc = await docRef.get();
        if (!doc.exists) return res.status(404).json({ error: "Customer not found" });

        const updates = {};
        const allowed = ["name", "mobile", "address", "areaId", "subAreaId", "marketingUser",
            "deliveryUser", "status", "paymentMode", "trialOrRegular", "email",
            "latitude", "longitude", "housePhotoUrl", "shift"];

        allowed.forEach(field => {
            if (req.body[field] !== undefined) updates[field] = req.body[field];
        });

        updates.updatedAt = admin.firestore.FieldValue.serverTimestamp();
        updates.updatedBy = req.user.email;

        await docRef.update(updates);

        await db.collection("audit_log").add({
            action: "UPDATE_CUSTOMER",
            entity: "CUSTOMER",
            entityId: req.params.id,
            data: updates,
            user: req.user.email,
            timestamp: admin.firestore.FieldValue.serverTimestamp(),
        });

        res.json({ success: true, updated: req.params.id });
    } catch (err) {
        console.error("PUT /customers/:id error:", err);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/customers/overdue — customers with balance > 0
router.get("/overdue", async (req, res) => {
    try {
        // Get all bills with closing > 0
        const billsSnap = await db.collection("monthly_bills")
            .where("closing", ">", 0)
            .get();

        const custIds = [...new Set(billsSnap.docs.map(d => d.data().customerId))];
        const overdueCustomers = [];

        for (const cid of custIds.slice(0, 100)) {
            const cdoc = await db.collection("customers").doc(cid).get();
            if (cdoc.exists && cdoc.data().status === "ACTIVE") {
                const bill = billsSnap.docs.find(d => d.data().customerId === cid);
                overdueCustomers.push({
                    customerId: cid,
                    name: cdoc.data().name,
                    mobile: cdoc.data().mobile,
                    balance: bill ? bill.data().closing : 0,
                });
            }
        }

        res.json(overdueCustomers);
    } catch (err) {
        console.error("GET /customers/overdue error:", err);
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
