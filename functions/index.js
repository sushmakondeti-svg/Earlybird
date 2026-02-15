/* ═══════════════════════════════════════
   EARLYBIRD — CLOUD FUNCTIONS ENTRY POINT
   Express API mounted as Firebase Function
   ═══════════════════════════════════════ */

const functions = require("firebase-functions");
const admin = require("firebase-admin");
const express = require("express");
const cors = require("cors");

admin.initializeApp();

const app = express();
app.use(cors({ origin: true }));
app.use(express.json());

// ── Auth Middleware ──
const { authMiddleware } = require("./middleware/auth");
app.use("/api", authMiddleware);

// ── Route Imports ──
const customerRoutes = require("./routes/customers");
const subscriptionRoutes = require("./routes/subscriptions");
const deliveryRoutes = require("./routes/deliveries");
const billingRoutes = require("./routes/billing");
const productRoutes = require("./routes/products");
const areaRoutes = require("./routes/areas");
const userRoutes = require("./routes/users");
const configRoutes = require("./routes/config");
const analyticsRoutes = require("./routes/analytics");
const mastersheetRoutes = require("./routes/mastersheet");
const marketingRoutes = require("./routes/marketing");
// WhatsApp routes are intentionally not mounted in functions.
// Canonical implementation path is earlybirdrealapp/serve-local-v7.js.

// ── Mount Routes ──
app.use("/api/customers", customerRoutes);
app.use("/api/subscriptions", subscriptionRoutes);
app.use("/api/deliveries", deliveryRoutes);
app.use("/api/billing", billingRoutes);
app.use("/api/products", productRoutes);
app.use("/api/areas", areaRoutes);
app.use("/api/users", userRoutes);
app.use("/api/config", configRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/mastersheet", mastersheetRoutes);
app.use("/api/marketing", marketingRoutes);

// ── Health Check ──
app.get("/api/health", (req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// ── Export ──
exports.api = functions.https.onRequest(app);

// ── Scheduled Functions ──
const { dailyDeliveryGeneration } = require("./scheduled/deliveries");
const { monthlyBillGeneration } = require("./scheduled/billing");

exports.generateDailyDeliveries = functions.pubsub
    .schedule("0 4 * * *") // 4 AM daily
    .timeZone("Asia/Kolkata")
    .onRun(dailyDeliveryGeneration);

exports.generateMonthlyBills = functions.pubsub
    .schedule("0 0 1 * *") // 1st of every month
    .timeZone("Asia/Kolkata")
    .onRun(monthlyBillGeneration);
