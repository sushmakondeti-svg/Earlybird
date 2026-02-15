'use strict';

const { app } = require('./serve-local-v7');

const LEGACY_RUNTIME = 'serve-local-real-v2.js';
const CANONICAL_RUNTIME = 'serve-local-v7.js';
const PHASE8_FROZEN_RUNTIME = true;

console.warn(`[DEPRECATED RUNTIME] ${LEGACY_RUNTIME} is frozen in Phase 8. Use ${CANONICAL_RUNTIME}.`);

if (require.main === module) {
    const port = Number(process.env.PORT || 5016);
    app.listen(port, () => {
        console.log(`[DEPRECATED RUNTIME] ${LEGACY_RUNTIME} forwarding on port ${port} via ${CANONICAL_RUNTIME}.`);
    });
}

module.exports = {
    app,
    PHASE8_FROZEN_RUNTIME,
    legacyRuntime: LEGACY_RUNTIME,
    canonicalRuntime: CANONICAL_RUNTIME
};
