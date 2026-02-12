/* ═══════════════════════════════════════════════════════
   MIGRATION SCRIPT: Google Sheets → Firestore
   
   Run this ONCE to import all data from your existing 
   Google Sheets into Firestore.

   USAGE:
   1. Set up Firebase Admin SDK credentials
   2. Download your Google Sheets as CSV or use Sheets API
   3. Run: node scripts/migrate-sheets.js
   ═══════════════════════════════════════════════════════ */

const admin = require("firebase-admin");
const fs = require("fs");
const path = require("path");

// ── Initialize Firebase Admin ──
// Download serviceAccountKey.json from Firebase Console → Settings → Service Accounts
const serviceAccount = require("../serviceAccountKey.json");

admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
});

const db = admin.firestore();

// ── CSV Parser ──
function parseCSV(filePath) {
    const content = fs.readFileSync(filePath, "utf-8");
    const lines = content.split("\n").filter(l => l.trim());
    if (lines.length < 2) return [];

    const headers = lines[0].split(",").map(h => h.trim().replace(/"/g, ""));
    return lines.slice(1).map(line => {
        const values = line.match(/(".*?"|[^",]+)/g) || [];
        const row = {};
        headers.forEach((h, i) => {
            row[h] = (values[i] || "").replace(/^"|"$/g, "").trim();
        });
        return row;
    });
}

// ── Migrate Customers ──
async function migrateCustomers(csvFile) {
    console.log("📦 Migrating Customers...");
    const rows = parseCSV(csvFile);
    const batch = db.batch();
    let count = 0;

    for (const row of rows) {
        const custId = row["Customer ID"] || row["customerId"] || ("CUST_" + count);
        const docRef = db.collection("customers").doc(custId);
        batch.set(docRef, {
            customerId: custId,
            name: row["Name"] || row["name"] || "",
            mobile: row["Mobile"] || row["mobile"] || "",
            address: row["Address"] || row["address"] || "",
            areaId: row["Area ID"] || row["areaId"] || row["Area"] || "",
            subAreaId: row["Sub Area ID"] || row["subAreaId"] || "",
            marketingUser: (row["Marketing User"] || row["marketingUser"] || "").toLowerCase(),
            deliveryUser: (row["Delivery User"] || row["deliveryUser"] || "").toLowerCase(),
            status: (row["Status"] || row["status"] || "ACTIVE").toUpperCase(),
            paymentMode: row["Payment Mode"] || row["paymentMode"] || "",
            entryDate: row["Entry Date"] || row["entryDate"] || new Date().toISOString().slice(0, 10),
            trialOrRegular: row["Trial/Regular"] || row["trialOrRegular"] || "Regular",
            email: row["Email"] || row["email"] || "",
            shift: row["Shift"] || row["shift"] || "",
            latitude: row["Latitude"] ? Number(row["Latitude"]) : null,
            longitude: row["Longitude"] ? Number(row["Longitude"]) : null,
            housePhotoUrl: row["House Photo URL"] || "",
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        count++;

        // Firestore batch limit is 500
        if (count % 450 === 0) {
            await batch.commit();
            console.log("  Committed", count, "customers...");
        }
    }

    await batch.commit();
    console.log("✅ Migrated", count, "customers");
}

// ── Migrate Products ──
async function migrateProducts(csvFile) {
    console.log("📦 Migrating Products...");
    const rows = parseCSV(csvFile);
    let count = 0;

    for (const row of rows) {
        const prodId = row["Product ID"] || row["productId"] || row["ID"];
        await db.collection("products").doc(prodId).set({
            productId: prodId,
            name: row["Name"] || row["name"] || prodId,
            unit: row["Unit"] || row["unit"] || "LTR",
            price: Number(row["Price"] || row["price"] || 0),
            upiId: row["UPI ID"] || row["upiId"] || "",
            status: "ACTIVE",
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        count++;
    }
    console.log("✅ Migrated", count, "products");
}

// ── Migrate Areas ──
async function migrateAreas(csvFile) {
    console.log("📦 Migrating Areas...");
    const rows = parseCSV(csvFile);
    let count = 0;

    for (const row of rows) {
        const areaId = row["Area ID"] || row["areaId"] || row["ID"];
        await db.collection("areas").doc(areaId).set({
            areaId,
            name: row["Name"] || row["name"] || areaId,
            shifts: row["Shifts"] || row["shifts"] || "BOTH",
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        count++;
    }
    console.log("✅ Migrated", count, "areas");
}

// ── Migrate Subscriptions ──
async function migrateSubscriptions(csvFile) {
    console.log("📦 Migrating Subscriptions...");
    const rows = parseCSV(csvFile);
    const batch = db.batch();
    let count = 0;

    for (const row of rows) {
        const subId = row["Sub ID"] || row["subId"] || ("SUB_" + count);
        batch.set(db.collection("subscriptions").doc(subId), {
            subId,
            customerId: row["Customer ID"] || row["customerId"] || "",
            productId: row["Product ID"] || row["productId"] || "",
            productName: row["Product Name"] || row["productName"] || "",
            defaultQty: Number(row["Default Qty"] || row["defaultQty"] || 1),
            shift: (row["Shift"] || row["shift"] || "MORNING").toUpperCase(),
            customPrice: row["Custom Price"] ? Number(row["Custom Price"]) : null,
            status: (row["Status"] || row["status"] || "ACTIVE").toUpperCase(),
            startDate: row["Start Date"] || row["startDate"] || "",
            pauseDate: row["Pause Date"] || null,
            stopDate: row["Stop Date"] || null,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        count++;
        if (count % 450 === 0) { await batch.commit(); console.log("  Committed", count, "subs..."); }
    }

    await batch.commit();
    console.log("✅ Migrated", count, "subscriptions");
}

// ── Migrate Users ──
async function migrateUsers(csvFile) {
    console.log("📦 Migrating Users...");
    const rows = parseCSV(csvFile);
    let count = 0;

    for (const row of rows) {
        const email = (row["Email"] || row["email"] || "").toLowerCase();
        if (!email) continue;
        await db.collection("users").doc(email).set({
            email,
            name: row["Name"] || row["name"] || "",
            role: (row["Role"] || row["role"] || "DELIVERY").toUpperCase(),
            active: row["Active"] || row["active"] || "YES",
            areas: (row["Areas"] || row["areas"] || "").split(",").map(a => a.trim()).filter(Boolean),
            shift: row["Shift"] || row["shift"] || "BOTH",
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        count++;
    }
    console.log("✅ Migrated", count, "users");
}

// ── Main ──
async function main() {
    console.log("═══════════════════════════════════");
    console.log("  EarlyBird: Sheets → Firestore");
    console.log("═══════════════════════════════════");
    console.log("");
    console.log("Place your CSV exports in scripts/data/ folder:");
    console.log("  - customers.csv");
    console.log("  - products.csv");
    console.log("  - areas.csv");
    console.log("  - subscriptions.csv");
    console.log("  - users.csv");
    console.log("");

    const dataDir = path.join(__dirname, "data");

    if (fs.existsSync(path.join(dataDir, "products.csv"))) await migrateProducts(path.join(dataDir, "products.csv"));
    if (fs.existsSync(path.join(dataDir, "areas.csv"))) await migrateAreas(path.join(dataDir, "areas.csv"));
    if (fs.existsSync(path.join(dataDir, "users.csv"))) await migrateUsers(path.join(dataDir, "users.csv"));
    if (fs.existsSync(path.join(dataDir, "customers.csv"))) await migrateCustomers(path.join(dataDir, "customers.csv"));
    if (fs.existsSync(path.join(dataDir, "subscriptions.csv"))) await migrateSubscriptions(path.join(dataDir, "subscriptions.csv"));

    console.log("");
    console.log("🎉 Migration complete!");
    process.exit(0);
}

main().catch(e => { console.error("Migration failed:", e); process.exit(1); });
