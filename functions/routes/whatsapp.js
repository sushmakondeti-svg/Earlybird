/*
   DEPRECATED: WhatsApp routes in Firebase Functions are intentionally disabled.
   Canonical WhatsApp implementation lives in earlybirdrealapp/serve-local-v7.js.
*/

const express = require('express');

const router = express.Router();

router.all('*', (req, res) => {
    res.status(501).json({
        error: 'Deprecated route: use SQL monolith WhatsApp endpoints',
        canonical: 'serve-local-v7.js',
        path: req.path
    });
});

module.exports = router;
