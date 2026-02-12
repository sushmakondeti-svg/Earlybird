const express = require("express");
const router = express.Router();
const admin = require("firebase-admin");
const db = admin.firestore();
const { requireRole } = require("../middleware/auth");

router.get("/", async (req, res) => {
    try {
        const snap = await db.collection("config").get();
        const config = {};
        snap.docs.forEach(d => { config[d.id] = d.data().value; });
        res.json(config);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get("/:key", async (req, res) => {
    try {
        const doc = await db.collection("config").doc(req.params.key).get();
        res.json({ key: req.params.key, value: doc.exists ? doc.data().value : null });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

router.put("/", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const updates = req.body;
        const batch = db.batch();
        Object.entries(updates).forEach(([key, value]) => {
            batch.set(db.collection("config").doc(key), { value, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        });
        await batch.commit();
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
