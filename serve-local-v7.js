'use strict';

const { app } = require('./backend/serve-local-v7');

if (require.main === module) {
    const port = Number(process.env.PORT || 5016);
    app.listen(port, () => {
        console.log(`[RUNTIME] serve-local-v7.js proxy on port ${port} via backend/serve-local-v7.js.`);
    });
}

module.exports = { app };
