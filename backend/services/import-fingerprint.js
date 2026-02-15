'use strict';

const crypto = require('crypto');

function sortDeep(value) {
    if (Array.isArray(value)) {
        return value.map((item) => sortDeep(item));
    }
    if (!value || typeof value !== 'object') {
        return value;
    }
    const output = {};
    Object.keys(value)
        .sort((a, b) => a.localeCompare(b))
        .forEach((key) => {
            output[key] = sortDeep(value[key]);
        });
    return output;
}

function stableStringify(value) {
    return JSON.stringify(sortDeep(value));
}

function createImportFingerprint(payload) {
    const normalized = stableStringify(payload || {});
    return crypto.createHash('sha256').update(normalized).digest('hex');
}

module.exports = {
    createImportFingerprint,
    stableStringify
};
