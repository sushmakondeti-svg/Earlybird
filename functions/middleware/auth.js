/* ═══════════════════════════════════════
   AUTH MIDDLEWARE
   Verifies Firebase ID token from Authorization header
   Attaches user info to req.user
   ═══════════════════════════════════════ */

const admin = require("firebase-admin");
const db = admin.firestore();

async function authMiddleware(req, res, next) {
    // Skip auth for health check
    if (req.path === "/health") return next();

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Missing or invalid Authorization header" });
    }

    const idToken = authHeader.split("Bearer ")[1];

    try {
        const decoded = await admin.auth().verifyIdToken(idToken);
        const email = decoded.email.toLowerCase();

        // Look up user in Firestore
        const userDoc = await db.collection("users").doc(email).get();
        if (!userDoc.exists) {
            return res.status(403).json({ error: "User not registered in system" });
        }

        const userData = userDoc.data();
        if (userData.active !== "YES") {
            return res.status(403).json({ error: "User account is inactive" });
        }

        req.user = {
            email,
            name: userData.name || "",
            role: userData.role || "VIEWER",
            areas: userData.areas || [],
            shift: userData.shift || "BOTH",
            uid: decoded.uid,
        };

        next();
    } catch (err) {
        console.error("Auth error:", err.message);
        return res.status(401).json({ error: "Invalid or expired token" });
    }
}

function requireRole(allowedRoles) {
    return (req, res, next) => {
        if (!req.user) return res.status(401).json({ error: "Not authenticated" });
        if (!allowedRoles.includes(req.user.role)) {
            return res.status(403).json({ error: "Access denied. Required role: " + allowedRoles.join(" or ") });
        }
        next();
    };
}

module.exports = { authMiddleware, requireRole };
