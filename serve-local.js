/* ═══════════════════════════════════════════
   LOCAL DEVELOPMENT SERVER
   Run the full app locally without Firebase
   emulators or Java.
   
   Usage: node serve-local.js
   Then open: http://localhost:5000
   ═══════════════════════════════════════════ */

const express = require("express");
const path = require("path");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json());

// Serve static files from public/
app.use(express.static(path.join(__dirname, "public")));

// ── Mount the Cloud Functions API ──
// Import the routes (they use firebase-admin so we need to init first)
const admin = require("firebase-admin");

// Initialize with service account or default credentials
try {
    const serviceAccount = require("./serviceAccountKey.json");
    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
} catch (e) {
    // Fall back to default credentials or application default
    try {
        admin.initializeApp();
    } catch (e2) {
        console.warn("⚠️  Firebase Admin not initialized — API calls will fail.");
        console.warn("   Place serviceAccountKey.json in earlybirdrealapp/ folder.");
        console.warn("   Download from: Firebase Console → Settings → Service Accounts");
    }
}

// ── MIDDLEWARE: Skip auth in local dev (or verify if token provided) ──
const localAuth = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
        const token = authHeader.split("Bearer ")[1];
        try {
            const decoded = await admin.auth().verifyIdToken(token);
            const userDoc = await admin.firestore().collection("users").doc(decoded.email).get();
            const role = userDoc.exists ? userDoc.data().role : "ADMIN";
            req.user = {
                email: decoded.email, uid: decoded.uid, name: decoded.name || "",
                role: role, areas: userDoc.exists ? (userDoc.data().areas || []) : [], shift: "BOTH",
            };
        } catch (e) {
            req.user = { email: "local@dev.com", uid: "local-dev", name: "Local Dev", role: "ADMIN", areas: [], shift: "BOTH" };
        }
    } else {
        req.user = { email: "local@dev.com", uid: "local-dev", name: "Local Dev", role: "ADMIN", areas: [], shift: "BOTH" };
    }
    next();
};

app.use("/api", localAuth);

// Mount route handlers
const customers = require("./functions/routes/customers");
const subscriptions = require("./functions/routes/subscriptions");
const deliveries = require("./functions/routes/deliveries");
const billing = require("./functions/routes/billing");
const products = require("./functions/routes/products");
const areas = require("./functions/routes/areas");
const users = require("./functions/routes/users");
const config = require("./functions/routes/config");
const mastersheet = require("./functions/routes/mastersheet");
const marketing = require("./functions/routes/marketing");
const analytics = require("./functions/routes/analytics");

app.use("/api/customers", customers);
app.use("/api/subscriptions", subscriptions);
app.use("/api/deliveries", deliveries);
app.use("/api/billing", billing);
app.use("/api/products", products);
app.use("/api/areas", areas);
app.use("/api/users", users);
app.use("/api/config", config);
app.use("/api/mastersheet", mastersheet);
app.use("/api/marketing", marketing);
app.use("/api/analytics", analytics);

// Fallback: serve index.html for any unmatched route
app.get("*", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "index.html"));
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log("");
    console.log("  ╔═══════════════════════════════════╗");
    console.log("  ║   🐄 EarlyBird Local Server       ║");
    console.log("  ║                                   ║");
    console.log("  ║   http://localhost:" + PORT + "            ║");
    console.log("  ║                                   ║");
    console.log("  ║   Login:     http://localhost:" + PORT + "  ║");
    console.log("  ║   Admin:     /mastersheet.html    ║");
    console.log("  ║   Delivery:  /delivery.html       ║");
    console.log("  ║   Marketing: /marketing.html      ║");
    console.log("  ║   Customer:  /customer.html       ║");
    console.log("  ╚═══════════════════════════════════╝");
    console.log("");
});
