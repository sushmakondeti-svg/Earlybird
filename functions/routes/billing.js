/* ═══════════════════════════════════════
   BILLING ROUTES
   /api/billing
   ═══════════════════════════════════════ */

const express = require("express");
const router = express.Router();
const admin = require("firebase-admin");
const db = admin.firestore();
const { requireRole } = require("../middleware/auth");
const { currentMonth, generateId } = require("../utils/helpers");

// GET /api/billing?month=YYYY-MM&customerId=XXX
router.get("/", async (req, res) => {
    try {
        const month = req.query.month || currentMonth();
        let query = db.collection("monthly_bills").where("month", "==", month);
        if (req.query.customerId) query = query.where("customerId", "==", req.query.customerId);

        const snap = await query.get();
        const bills = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        res.json(bills);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/billing/payment — record payment
router.post("/payment", async (req, res) => {
    try {
        const { customerId, amount, mode, reference, date } = req.body;
        if (!customerId || !amount) return res.status(400).json({ error: "customerId and amount required" });

        const paymentId = generateId("PAY");
        await db.collection("payments").doc(paymentId).set({
            paymentId,
            customerId,
            amount: Number(amount),
            mode: mode || "CASH",
            reference: reference || "",
            date: date || new Date().toISOString().slice(0, 10),
            recordedBy: req.user.email,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });

        // Update current month's bill closing balance
        const month = currentMonth();
        const billSnap = await db.collection("monthly_bills")
            .where("month", "==", month)
            .where("customerId", "==", customerId)
            .limit(1).get();

        if (!billSnap.empty) {
            const billRef = billSnap.docs[0].ref;
            const bill = billSnap.docs[0].data();
            await billRef.update({
                paid: (bill.paid || 0) + Number(amount),
                closing: (bill.closing || 0) - Number(amount),
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
        }

        await db.collection("audit_log").add({
            action: "RECORD_PAYMENT", entity: "PAYMENT", entityId: paymentId,
            data: { customerId, amount, mode },
            user: req.user.email, timestamp: admin.firestore.FieldValue.serverTimestamp(),
        });

        res.status(201).json({ paymentId, success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/billing/payments?customerId=XXX
router.get("/payments", async (req, res) => {
    try {
        const { customerId, month } = req.query;
        let query = db.collection("payments");
        if (customerId) query = query.where("customerId", "==", customerId);
        query = query.orderBy("date", "desc").limit(100);

        const snap = await query.get();
        res.json(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/billing/generate — generate monthly bills
router.post("/generate", requireRole(["ADMIN"]), async (req, res) => {
    try {
        const month = req.body.month || currentMonth();

        // Check already generated
        const existing = await db.collection("monthly_bills")
            .where("month", "==", month).limit(1).get();
        if (!existing.empty) return res.status(409).json({ error: "Bills already generated for " + month });

        // Get all deliveries for month
        const delsSnap = await db.collection("deliveries")
            .where("date", ">=", month + "-01")
            .where("date", "<=", month + "-31")
            .where("status", "==", "DONE")
            .get();

        // Aggregate by customer
        const custBills = {};
        delsSnap.docs.forEach(d => {
            const del = d.data();
            if (!custBills[del.customerId]) {
                custBills[del.customerId] = { qty: 0, amount: 0, customerName: del.customerName };
            }
            custBills[del.customerId].qty += del.qty || 0;
            custBills[del.customerId].amount += (del.qty || 0) * (del.price || 0);
        });

        // Get previous month closing as opening  
        const prevMonth = getPrevMonth(month);
        const prevBillsSnap = await db.collection("monthly_bills")
            .where("month", "==", prevMonth).get();
        const prevBalMap = {};
        prevBillsSnap.docs.forEach(d => {
            prevBalMap[d.data().customerId] = d.data().closing || 0;
        });

        // Get payments for month
        const paysSnap = await db.collection("payments")
            .where("date", ">=", month + "-01")
            .where("date", "<=", month + "-31")
            .get();
        const payMap = {};
        paysSnap.docs.forEach(d => {
            const p = d.data();
            payMap[p.customerId] = (payMap[p.customerId] || 0) + p.amount;
        });

        const batch = db.batch();
        let count = 0;

        for (const [custId, bill] of Object.entries(custBills)) {
            const opening = prevBalMap[custId] || 0;
            const paid = payMap[custId] || 0;
            const closing = opening + bill.amount - paid;
            const billId = generateId("BILL");

            batch.set(db.collection("monthly_bills").doc(billId), {
                billId, month, customerId: custId,
                customerName: bill.customerName,
                opening, monthBill: Math.round(bill.amount),
                totalQty: Math.round(bill.qty * 100) / 100,
                paid: Math.round(paid), closing: Math.round(closing),
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
            });
            count++;
        }

        await batch.commit();
        res.json({ success: true, month, billsGenerated: count });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

function getPrevMonth(m) {
    const [y, mo] = m.split("-").map(Number);
    const d = new Date(y, mo - 2, 1);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
}

module.exports = router;
