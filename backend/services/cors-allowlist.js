'use strict';

const DEFAULT_DEV_CORS_ALLOWLIST = [
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5016',
    'http://127.0.0.1:5016'
];

function resolveCorsAllowlist() {
    const explicit = String(
        process.env.EARLYBIRD_CORS_ALLOWLIST ||
        process.env.CORS_ALLOWLIST ||
        ''
    ).trim();

    if (explicit) {
        return new Set(
            explicit
                .split(',')
                .map((item) => item.trim())
                .filter(Boolean)
        );
    }

    const env = String(process.env.NODE_ENV || '').toLowerCase();
    if (env === 'production') {
        return new Set([
            'https://earlybird-df5af.web.app',
            'https://earlybird-df5af.firebaseapp.com'
        ]);
    }
    return new Set(DEFAULT_DEV_CORS_ALLOWLIST);
}

module.exports = {
    resolveCorsAllowlist,
    DEFAULT_DEV_CORS_ALLOWLIST
};
