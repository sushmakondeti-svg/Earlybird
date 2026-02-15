/* ═══════════════════════════════════════
   IMPORT / EXPORT ROUTES
   /api/import-export
   ═══════════════════════════════════════ */

const express = require("express");
const router = express.Router();
const admin = require("firebase-admin");
const db = admin.firestore();
const { requireRole } = require("../middleware/auth");
const { generateId, todayISO } = require("../utils/helpers");

// Helper to convert array of objects to CSV
function toCSV(data, fields) {
    if (!data.length) return "";
    const header = fields.join(",");
    const rows = data.map(row => {
        return fields.map(f => {
            let val = row[f] === undefined || row[f] === null ? "" : String(row[f]);
            if (val.includes(",") || val.includes('"') || val.includes("\n")) {
                val = '"' + val.replace(/"/g, '""') + '"';
            }
            return val;
        }).join(",");
    });
    return [header, ...rows].join("\n");
}

// GET /api/import-export/export?type=XXX
router.get("/export", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const type = req.query.type;
        let data = [];
        let fields = [];

        if (type === "CUSTOMERS") {
            const snap = await db.collection("customers").get();
            data = snap.docs.map(d => d.data());
            fields = ["customerId", "name", "mobile", "address", "areaId", "subAreaId", "status", "marketingUser", "paymentMode"];
        } else if (type === "SUBSCRIPTIONS") {
            const snap = await db.collection("subscriptions").get();
            data = snap.docs.map(d => d.data());
            fields = ["subId", "customerId", "productId", "status", "defaultQty", "shift", "startDate"];
        } else if (type === "PRODUCTS") {
            const snap = await db.collection("products").get();
            data = snap.docs.map(d => d.data());
            fields = ["productId", "name", "unit", "price", "category"];
        } else if (type === "AREAS") {
            const snap = await db.collection("areas").get();
            data = snap.docs.map(d => d.data());
            fields = ["areaId", "name", "city"];
        } else if (type === "DELIVERIES") {
            // Limit to last 30 days to avoid timeout
            const month = new Date().toISOString().slice(0, 7);
            const snap = await db.collection("deliveries").where("date", ">=", month + "-01").limit(5000).get();
            data = snap.docs.map(d => d.data());
            fields = ["date", "customerId", "productId", "qty", "status", "shift", "deliveryUser"];
        } else {
            return res.status(400).json({ error: "Invalid type" });
        }

        const csv = toCSV(data, fields);
        res.header("Content-Type", "text/csv");
        res.attachment(type.toLowerCase() + ".csv");
        res.send(csv);

    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/import-export/import
router.post("/import", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const { type, csvData } = req.body;
        if (!csvData) return res.status(400).json({ error: "No CSV data" });

        const rows = parseCSV(csvData); // see helper below
        if (!rows.length) return res.status(400).json({ error: "No rows found" });

        const batch = db.batch();
        let count = 0;

        rows.forEach(row => {
            let ref;
            if (type === "CUSTOMERS") {
                if (!row.name || !row.mobile) return;
                const id = row.customerId || generateId("CUST");
                ref = db.collection("customers").doc(id);
                batch.set(ref, {
                    customerId: id,
                    name: row.name, mobile: row.mobile,
                    address: row.address || "",
                    areaId: row.areaId || "",
                    status: row.status || "ACTIVE",
                    createdAt: admin.firestore.FieldValue.serverTimestamp()
                }, { merge: true });
            } else if (type === "PRODUCTS") {
                if (!row.productId || !row.name) return;
                ref = db.collection("products").doc(row.productId);
                batch.set(ref, {
                    productId: row.productId,
                    name: row.name,
                    unit: row.unit || "",
                    price: Number(row.price) || 0,
                    active: true
                }, { merge: true });
            } else if (type === "AREAS") {
                if (!row.areaId || !row.name) return;
                ref = db.collection("areas").doc(row.areaId);
                batch.set(ref, { areaId: row.areaId, name: row.name }, { merge: true });
            }
            count++;
        });

        await batch.commit();
        res.json({ success: true, count, type });

    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

function parseCSV(text) {
    const lines = text.split("\n").filter(l => l.trim());
    if (lines.length < 2) return [];
    const headers = lines[0].split(",");

    return lines.slice(1).map(line => {
        // Simple split, doesn't handle quoted commas well, but consistent with GAS "simple" version
        // For a robust one we'd need a regex parser
        const vals = line.split(",");
        const obj = {};
        headers.forEach((h, i) => {
            obj[h.trim()] = (vals[i] || "").trim();
        });
        return obj;
    });
}

module.exports = router;
