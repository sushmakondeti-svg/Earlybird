const express = require("express");
const router = express.Router();
const admin = require("firebase-admin");
const db = admin.firestore();
const { requireRole } = require("../middleware/auth");

router.get("/", async (req, res) => {
    try {
        const snap = await db.collection("areas").get();
        res.json(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post("/", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const { areaId, name, shifts } = req.body;
        if (!areaId) return res.status(400).json({ error: "areaId required" });
        await db.collection("areas").doc(areaId).set({
            areaId, name: name || areaId, shifts: shifts || "BOTH",
            createdAt: admin.firestore.FieldValue.serverTimestamp(), createdBy: req.user.email,
        });
        res.status(201).json({ areaId, success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put("/:id", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const updates = {};
        if (req.body.name) updates.name = req.body.name;
        if (req.body.shifts) updates.shifts = req.body.shifts;
        await db.collection("areas").doc(req.params.id).update(updates);
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
