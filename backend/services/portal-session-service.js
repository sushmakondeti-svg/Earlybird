'use strict';

const crypto = require('crypto');

function toBase64Url(input) {
    return Buffer.from(String(input), 'utf8')
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');
}

function fromBase64Url(input) {
    const normalized = String(input || '').replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (normalized.length % 4)) % 4;
    return Buffer.from(normalized + '='.repeat(padLength), 'base64').toString('utf8');
}

function createPortalSessionService(options = {}) {
    const ttlMs = Math.max(
        60000,
        Number(options.ttlMs || process.env.PORTAL_SESSION_TTL_MS || 15 * 60 * 1000)
    );
    const secret = String(options.secret || process.env.PORTAL_SESSION_SECRET || 'earlybird_portal_dev_secret');

    function createPortalSessionToken(customerId) {
        const issuedAt = Date.now();
        const payload = JSON.stringify({
            customerId: String(customerId),
            iat: issuedAt,
            exp: issuedAt + ttlMs
        });
        const payloadPart = toBase64Url(payload);
        const signaturePart = crypto
            .createHmac('sha256', secret)
            .update(payloadPart)
            .digest('base64')
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/g, '');
        return `${payloadPart}.${signaturePart}`;
    }

    function verifyPortalSessionToken(token, expectedCustomerId) {
        const parts = String(token || '').split('.');
        if (parts.length !== 2) return null;
        const [payloadPart, signaturePart] = parts;
        if (!payloadPart || !signaturePart) return null;

        const expectedSignature = crypto
            .createHmac('sha256', secret)
            .update(payloadPart)
            .digest('base64')
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/g, '');

        const actualSigBuf = Buffer.from(signaturePart);
        const expectedSigBuf = Buffer.from(expectedSignature);
        if (actualSigBuf.length !== expectedSigBuf.length) return null;
        if (!crypto.timingSafeEqual(actualSigBuf, expectedSigBuf)) return null;

        let payload;
        try {
            payload = JSON.parse(fromBase64Url(payloadPart));
        } catch (_e) {
            return null;
        }
        if (!payload || typeof payload !== 'object') return null;

        const tokenCustomerId = String(payload.customerId || '');
        if (!tokenCustomerId || tokenCustomerId !== String(expectedCustomerId || '')) return null;

        const exp = Number(payload.exp || 0);
        if (!Number.isFinite(exp) || exp <= Date.now()) return null;

        return payload;
    }

    function resolvePortalToken(req) {
        const headerToken = String(req.headers['x-portal-token'] || '').trim();
        if (headerToken) return headerToken;
        const bodyToken = String(req.body?.portalToken || req.body?.token || '').trim();
        if (bodyToken) return bodyToken;
        const queryToken = String(req.query?.portalToken || '').trim();
        return queryToken;
    }

    function requirePortalSession(req, res, next) {
        const customerId =
            String(req.params?.id || req.body?.customerId || req.query?.customerId || '').trim();
        if (!customerId) {
            return res.status(400).json({ error: 'customerId is required' });
        }
        const token = resolvePortalToken(req);
        if (!token) {
            return res.status(401).json({ error: 'Portal authentication required' });
        }
        const portalAuth = verifyPortalSessionToken(token, customerId);
        if (!portalAuth) {
            return res.status(401).json({ error: 'Invalid or expired portal session' });
        }
        req.portalAuth = portalAuth;
        next();
    }

    return {
        createPortalSessionToken,
        requirePortalSession
    };
}

module.exports = { createPortalSessionService };
