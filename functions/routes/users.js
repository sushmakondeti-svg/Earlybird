const express = require("express");
const router = express.Router();
const admin = require("firebase-admin");
const db = admin.firestore();
const { requireRole } = require("../middleware/auth");

router.get("/", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const snap = await db.collection("users").get();
        res.json(snap.docs.map(d => ({ email: d.id, ...d.data() })));
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get("/me", async (req, res) => {
    res.json(req.user);
});

router.get("/role", async (req, res) => {
    res.json({ role: req.user.role });
});

router.post("/", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const { email, name, role, areas, shift } = req.body;
        if (!email || !name) return res.status(400).json({ error: "email and name required" });

        await db.collection("users").doc(email.toLowerCase()).set({
            email: email.toLowerCase(), name, role: role || "DELIVERY",
            active: "YES", areas: areas || [], shift: shift || "BOTH",
            createdAt: admin.firestore.FieldValue.serverTimestamp(), createdBy: req.user.email,
        });
        res.status(201).json({ email, success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put("/:email", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const updates = {};
        ["name", "role", "active", "areas", "shift"].forEach(f => {
            if (req.body[f] !== undefined) updates[f] = req.body[f];
        });
        await db.collection("users").doc(req.params.email).update(updates);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
