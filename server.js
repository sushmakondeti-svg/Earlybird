/* ═══════════════════════════════════════════
   CLOUD RUN PRODUCTION SERVER
   Runs the SQL-based Express API on Cloud Run
   ═══════════════════════════════════════════ */

const { app } = require('./backend/serve-local-v7');


const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
    console.log(`🐄 EarlyBird SQL API running on port ${PORT}`);
});
