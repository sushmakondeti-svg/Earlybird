/* Scheduled: Daily Delivery Generation */
const admin = require("firebase-admin");
const db = admin.firestore();
const { todayISO, generateId } = require("../utils/helpers");

async function dailyDeliveryGeneration() {
    const date = todayISO();
    console.log("Generating deliveries for", date);

    const existing = await db.collection("deliveries").where("date", "==", date).limit(1).get();
    if (!existing.empty) { console.log("Already generated for", date); return; }

    const subsSnap = await db.collection("subscriptions").where("status", "==", "ACTIVE").get();
    const batch = db.batch();
    let count = 0;

    for (const subDoc of subsSnap.docs) {
        const sub = subDoc.data();
        const custDoc = await db.collection("customers").doc(sub.customerId).get();
        if (!custDoc.exists || custDoc.data().status !== "ACTIVE") continue;
        const cust = custDoc.data();

        const ovSnap = await db.collection("calendar_overrides")
            .where("subId", "==", sub.subId).where("date", "==", date).limit(1).get();
        let qty = sub.defaultQty;
        if (!ovSnap.empty) { qty = ovSnap.docs[0].data().qty; if (qty === 0) continue; }

        const delId = generateId("DEL");
        batch.set(db.collection("deliveries").doc(delId), {
            deliveryId: delId, date, customerId: sub.customerId, customerName: cust.name,
            productId: sub.productId, productName: sub.productName || sub.productId,
            subId: sub.subId, qty, price: sub.customPrice || 0,
            shift: sub.shift, deliveryUser: cust.deliveryUser || "",
            areaId: cust.areaId || "", status: "PENDING", routeOrder: 0, notes: "",
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        count++;
    }

    await batch.commit();
    console.log("Generated", count, "deliveries for", date);
}

module.exports = { dailyDeliveryGeneration };
