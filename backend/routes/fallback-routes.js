'use strict';

const path = require('path');

function registerFallbackRoutes({ app, frontendPublicDir }) {
    if (!app || !frontendPublicDir) {
        throw new Error('registerFallbackRoutes requires app and frontendPublicDir');
    }

    app.use((req, res) => {
        if (req.method === 'GET' && !req.path.startsWith('/api')) {
            return res.sendFile(path.join(frontendPublicDir, 'index.html'));
        }
        res.status(404).json({ error: 'Not Found' });
    });

    // GLOBAL ERROR HANDLER
    app.use((err, req, res, next) => {
        console.error(`[SERVER_ERROR] ${err.stack}`);
        res.status(500).json({ error: 'Internal Server Error', message: err.message });
    });
}

module.exports = { registerFallbackRoutes };
