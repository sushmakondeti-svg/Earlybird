'use strict';
let qrProfileSchemaReady = false;

function parseJsonSafe(raw, fallback = {}) {
    try {
        if (raw === undefined || raw === null || raw === '') return fallback;
        if (typeof raw === 'object') return raw;
        return JSON.parse(raw);
    } catch (_e) {
        return fallback;
    }
}

function getConfigValue(db, key) {
    const row = db.prepare('SELECT value FROM config WHERE key = ? LIMIT 1').get(String(key || ''));
    return row?.value;
}

function normalizeConfigText(raw) {
    if (raw === undefined || raw === null) return '';
    if (typeof raw === 'string') return raw.trim();
    if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw).trim();
    if (typeof raw === 'object') {
        const nested = raw.value;
        if (typeof nested === 'string' || typeof nested === 'number' || typeof nested === 'boolean') {
            return String(nested).trim();
        }
        return '';
    }
    return String(raw).trim();
}

function getConfigText(db, key) {
    return normalizeConfigText(getConfigValue(db, key));
}

function ensureCustomerQrProfileSchema(db) {
    if (!db || typeof db.exec !== 'function') return;
    if (qrProfileSchemaReady) return;

    db.exec(`
        CREATE TABLE IF NOT EXISTS customer_qr_profiles (
            customer_id INTEGER PRIMARY KEY,
            customer_mobile TEXT,
            note TEXT NOT NULL,
            upi_vpa TEXT NOT NULL,
            payee_name TEXT NOT NULL,
            merchant_code TEXT,
            currency TEXT DEFAULT 'INR',
            upi_link TEXT NOT NULL,
            qr_image_url TEXT NOT NULL,
            customer_link TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);

    const ensureColumnIfMissing = (columnSql) => {
        try {
            db.exec(`ALTER TABLE customer_qr_profiles ADD COLUMN ${columnSql}`);
        } catch (_e) {
            // Ignore "already exists" and adapter-specific duplicate-column errors.
        }
    };

    ensureColumnIfMissing('customer_mobile TEXT');
    ensureColumnIfMissing('note TEXT');
    ensureColumnIfMissing('upi_vpa TEXT');
    ensureColumnIfMissing('payee_name TEXT');
    ensureColumnIfMissing('merchant_code TEXT');
    ensureColumnIfMissing('currency TEXT DEFAULT \'INR\'');
    ensureColumnIfMissing('upi_link TEXT');
    ensureColumnIfMissing('qr_image_url TEXT');
    ensureColumnIfMissing('customer_link TEXT');
    ensureColumnIfMissing('created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP');
    ensureColumnIfMissing('updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP');

    qrProfileSchemaReady = true;
}

function getQrConfig(db) {
    const qr = parseJsonSafe(getConfigValue(db, 'qr'), {});

    const upiVpa = String(
        qr.upiVpa
        || qr.vpa
        || getConfigText(db, 'UPI_VPA')
        || 'earlybird@upi'
    ).trim();
    const upiPayeeName = String(
        qr.upiPayeeName
        || qr.merchantName
        || getConfigText(db, 'UPI_PAYEE_NAME')
        || 'EarlyBird Dairy'
    ).trim();
    const upiMerchantCode = String(
        qr.upiMerchantCode
        || qr.merchantCode
        || getConfigText(db, 'UPI_MERCHANT_CODE')
        || ''
    ).trim();
    const currency = String(
        qr.currency
        || getConfigText(db, 'UPI_CURRENCY')
        || 'INR'
    ).trim().toUpperCase() || 'INR';

    return {
        upiVpa,
        upiPayeeName,
        upiMerchantCode,
        currency,
        placeholderVpa: upiVpa.toLowerCase() === 'earlybird@upi'
    };
}

function saveQrConfig(db, payload = {}) {
    const current = getQrConfig(db);
    const next = {
        upiVpa: String(payload.upiVpa || payload.vpa || current.upiVpa || '').trim(),
        upiPayeeName: String(payload.upiPayeeName || payload.merchantName || current.upiPayeeName || '').trim(),
        upiMerchantCode: String(payload.upiMerchantCode || payload.merchantCode || current.upiMerchantCode || '').trim(),
        currency: String(payload.currency || current.currency || 'INR').trim().toUpperCase() || 'INR'
    };

    db.prepare(`
        INSERT INTO config (key, value, updated_at)
        VALUES ('qr', ?, CURRENT_TIMESTAMP)
        ON CONFLICT(key) DO UPDATE SET
            value = excluded.value,
            updated_at = CURRENT_TIMESTAMP
    `).run(JSON.stringify(next));

    return getQrConfig(db);
}

function normalizeNoteFromMobile(mobile, fallbackCustomerId) {
    const digits = String(mobile || '').replace(/\D/g, '');
    if (digits.length >= 10) return digits.slice(-10);
    if (digits.length > 0) return digits;
    const fallback = String(fallbackCustomerId || '').trim();
    return fallback || 'EARLYBIRD';
}

function normalizeReferenceMobile(mobile) {
    const digits = String(mobile || '').replace(/\D/g, '');
    if (!digits) return '';
    return digits.length >= 10 ? digits.slice(-10) : digits;
}

function buildPaymentReference(customerId, month, mobile) {
    const parts = [];
    const cid = String(customerId || '').trim();
    const mon = String(month || '').trim();
    const mobilePart = normalizeReferenceMobile(mobile);
    if (cid) parts.push(cid);
    if (mon) parts.push(mon);
    if (mobilePart) parts.push(mobilePart);
    return parts.join('_') || 'EARLYBIRD';
}

function buildUpiLink({ upiVpa, upiPayeeName, upiMerchantCode, currency, note, reference }) {
    const params = new URLSearchParams();
    params.set('pa', String(upiVpa || '').trim());
    params.set('pn', String(upiPayeeName || '').trim() || 'EarlyBird');
    params.set('tn', String(note || '').trim());
    const ref = String(reference || '').trim();
    if (ref) params.set('tr', ref);
    params.set('cu', String(currency || 'INR').trim().toUpperCase() || 'INR');
    const merchantCode = String(upiMerchantCode || '').trim();
    if (merchantCode) params.set('mc', merchantCode);
    return `upi://pay?${params.toString()}`;
}

function buildQrImageUrl(upiLink, size = 400) {
    const safeSize = Number.isFinite(Number(size)) ? Math.max(100, Math.min(1200, Number(size))) : 400;
    return `https://chart.googleapis.com/chart?cht=qr&chs=${safeSize}x${safeSize}&chl=${encodeURIComponent(String(upiLink || ''))}&choe=UTF-8`;
}

function buildCustomerLink(customerId, mobile) {
    const cid = encodeURIComponent(String(customerId || '').trim());
    const mobileParam = encodeURIComponent(String(mobile || '').trim());
    if (!cid) return '/customer-summary.html';
    if (!mobileParam) return `/customer-summary.html?customerId=${cid}`;
    return `/customer-summary.html?customerId=${cid}&mobile=${mobileParam}`;
}

function mapQrProfileRow(row, customer = null) {
    if (!row) return null;
    return {
        customerId: String(customer?.customerId || row.customerId || '').trim(),
        customerName: String(customer?.name || row.customerName || '').trim(),
        mobile: String(customer?.mobile || row.customerMobile || '').trim(),
        note: String(row.note || '').trim(),
        upiVpa: String(row.upiVpa || '').trim(),
        payeeName: String(row.payeeName || '').trim(),
        merchantCode: String(row.merchantCode || '').trim(),
        currency: String(row.currency || 'INR').trim().toUpperCase() || 'INR',
        upiLink: String(row.upiLink || '').trim(),
        qrImageUrl: String(row.qrImageUrl || '').trim(),
        qrData: String(row.qrImageUrl || '').trim(),
        customerLink: String(row.customerLink || '').trim(),
        placeholderVpa: String(row.upiVpa || '').trim().toLowerCase() === 'earlybird@upi'
    };
}

function getCustomerByPk(db, customerPk) {
    return db.prepare(`
        SELECT
            c.id as customerPk,
            c.customer_id as customerId,
            c.name,
            c.mobile
        FROM customers c
        WHERE c.id = ?
        LIMIT 1
    `).get(Number(customerPk));
}

function getStoredProfileByPk(db, customerPk) {
    return db.prepare(`
        SELECT
            p.customer_id as customerPk,
            p.customer_mobile as customerMobile,
            p.note,
            p.upi_vpa as upiVpa,
            p.payee_name as payeeName,
            p.merchant_code as merchantCode,
            p.currency,
            p.upi_link as upiLink,
            p.qr_image_url as qrImageUrl,
            p.customer_link as customerLink
        FROM customer_qr_profiles p
        WHERE p.customer_id = ?
        LIMIT 1
    `).get(Number(customerPk));
}

function ensureCustomerQrProfileByPk(db, customerPk, options = {}) {
    ensureCustomerQrProfileSchema(db);
    const customer = getCustomerByPk(db, customerPk);
    if (!customer) return null;

    const note = normalizeNoteFromMobile(customer.mobile, customer.customerId);
    const customerLink = buildCustomerLink(customer.customerId, customer.mobile);
    const cfg = getQrConfig(db);
    const existing = getStoredProfileByPk(db, customer.customerPk);
    const forceRegenerate = options && options.forceRegenerate === true;
    const shouldRegenerate = forceRegenerate
        || !existing
        || !existing.upiLink
        || !existing.qrImageUrl
        || String(existing.note || '').trim() !== note
        || String(existing.customerMobile || '').trim() !== String(customer.mobile || '').trim()
        || String(existing.upiVpa || '').trim() !== String(cfg.upiVpa || '').trim()
        || String(existing.payeeName || '').trim() !== String(cfg.upiPayeeName || '').trim()
        || String(existing.merchantCode || '').trim() !== String(cfg.upiMerchantCode || '').trim()
        || !existing.customerLink
        || String(existing.customerLink || '').trim() !== customerLink
        || String(existing.currency || 'INR').trim().toUpperCase() !== String(cfg.currency || 'INR').trim().toUpperCase();

    if (!shouldRegenerate) {
        return mapQrProfileRow(existing, customer);
    }

    const upiLink = buildUpiLink({
        upiVpa: cfg.upiVpa,
        upiPayeeName: cfg.upiPayeeName,
        upiMerchantCode: cfg.upiMerchantCode,
        currency: cfg.currency,
        note
    });
    const qrImageUrl = buildQrImageUrl(upiLink, 400);
    const upsertSql = `
        INSERT INTO customer_qr_profiles (
            customer_id, customer_mobile, note, upi_vpa, payee_name, merchant_code, currency,
            upi_link, qr_image_url, customer_link, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT(customer_id) DO UPDATE SET
            customer_mobile = excluded.customer_mobile,
            note = excluded.note,
            upi_vpa = excluded.upi_vpa,
            payee_name = excluded.payee_name,
            merchant_code = excluded.merchant_code,
            currency = excluded.currency,
            upi_link = excluded.upi_link,
            qr_image_url = excluded.qr_image_url,
            customer_link = excluded.customer_link,
            updated_at = CURRENT_TIMESTAMP
    `;
    const sql = String(process.env.USE_POSTGRES || '').toLowerCase() === 'true'
        ? `${upsertSql}\nRETURNING customer_id`
        : upsertSql;

    db.prepare(sql).run(
        customer.customerPk,
        String(customer.mobile || '').trim(),
        note,
        cfg.upiVpa,
        cfg.upiPayeeName,
        cfg.upiMerchantCode,
        cfg.currency,
        upiLink,
        qrImageUrl,
        customerLink
    );

    const stored = getStoredProfileByPk(db, customer.customerPk);
    return mapQrProfileRow(stored, customer);
}

function ensureCustomerQrProfileByExternalId(db, customerId, options = {}) {
    const customer = db.prepare(`
        SELECT id as customerPk
        FROM customers
        WHERE customer_id = ?
        LIMIT 1
    `).get(String(customerId || '').trim());
    if (!customer) return null;
    return ensureCustomerQrProfileByPk(db, customer.customerPk, options);
}

module.exports = {
    getQrConfig,
    saveQrConfig,
    ensureCustomerQrProfileByPk,
    ensureCustomerQrProfileByExternalId,
    buildPaymentReference,
    buildUpiLink
};
