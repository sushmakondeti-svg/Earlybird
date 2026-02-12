/* Scheduled: Monthly Bill Generation */
const admin = require("firebase-admin");
const db = admin.firestore();
const { currentMonth, generateId } = require("../utils/helpers");

function getPrevMonth(m) {
    const [y, mo] = m.split("-").map(Number);
    const d = new Date(y, mo - 2, 1);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
}

async function monthlyBillGeneration() {
    const month = currentMonth();
    console.log("Generating bills for", month);

    const existing = await db.collection("monthly_bills").where("month", "==", month).limit(1).get();
    if (!existing.empty) { console.log("Bills already exist for", month); return; }

    const delsSnap = await db.collection("deliveries")
        .where("date", ">=", month + "-01").where("date", "<=", month + "-31")
        .where("status", "==", "DONE").get();

    const custBills = {};
    delsSnap.docs.forEach(d => {
        const del = d.data();
        if (!custBills[del.customerId]) custBills[del.customerId] = { qty: 0, amount: 0, name: del.customerName };
        custBills[del.customerId].qty += del.qty || 0;
        custBills[del.customerId].amount += (del.qty || 0) * (del.price || 0);
    });

    const prevMonth = getPrevMonth(month);
    const prevSnap = await db.collection("monthly_bills").where("month", "==", prevMonth).get();
    const prevMap = {};
    prevSnap.docs.forEach(d => { prevMap[d.data().customerId] = d.data().closing || 0; });

    const paysSnap = await db.collection("payments")
        .where("date", ">=", month + "-01").where("date", "<=", month + "-31").get();
    const payMap = {};
    paysSnap.docs.forEach(d => { payMap[d.data().customerId] = (payMap[d.data().customerId] || 0) + d.data().amount; });

    const batch = db.batch();
    let count = 0;

    for (const [custId, bill] of Object.entries(custBills)) {
        const opening = prevMap[custId] || 0;
        const paid = payMap[custId] || 0;
        const billId = generateId("BILL");
        batch.set(db.collection("monthly_bills").doc(billId), {
            billId, month, customerId: custId, customerName: bill.name,
            opening, monthBill: Math.round(bill.amount), totalQty: Math.round(bill.qty * 100) / 100,
            paid: Math.round(paid), closing: Math.round(opening + bill.amount - paid),
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        count++;
    }

    await batch.commit();
    console.log("Generated", count, "bills for", month);
}

module.exports = { monthlyBillGeneration };
