/* ═══════════════════════════════════════════
   CLOUD RUN PRODUCTION SERVER
   Runs the Express API on Cloud Run
   
   Cloud Run provides the service account
   credentials automatically via 
   GOOGLE_APPLICATION_CREDENTIALS.
   ═══════════════════════════════════════════ */

const express = require("express");
const cors = require("cors");
const admin = require("firebase-admin");

// Initialize Firebase Admin — Cloud Run provides credentials automatically
admin.initializeApp();

const app = express();

// Allow requests from Firebase Hosting domain
app.use(cors({
    origin: [
        "https://earlybirdgas-22a1d.web.app",
        "https://earlybirdgas-22a1d.firebaseapp.com",
        "http://localhost:5000",
        "http://localhost:3000",
    ],
    credentials: true,
}));

app.use(express.json());

// ── Health check ──
app.get("/health", (req, res) => res.json({ status: "ok", timestamp: new Date().toISOString() }));

// ── Auth Middleware ──
const { authMiddleware } = require("./functions/middleware/auth");
app.use("/api", authMiddleware);

// ── Mount Routes ──
app.use("/api/customers", require("./functions/routes/customers"));
app.use("/api/subscriptions", require("./functions/routes/subscriptions"));
app.use("/api/deliveries", require("./functions/routes/deliveries"));
app.use("/api/billing", require("./functions/routes/billing"));
app.use("/api/products", require("./functions/routes/products"));
app.use("/api/areas", require("./functions/routes/areas"));
app.use("/api/users", require("./functions/routes/users"));
app.use("/api/config", require("./functions/routes/config"));
app.use("/api/mastersheet", require("./functions/routes/mastersheet"));
app.use("/api/marketing", require("./functions/routes/marketing"));
app.use("/api/analytics", require("./functions/routes/analytics"));

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
    console.log(`🐄 EarlyBird API running on port ${PORT}`);
});
