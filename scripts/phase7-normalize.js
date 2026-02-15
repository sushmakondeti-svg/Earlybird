'use strict';

const HEADER_CACHE = new WeakMap();

function toArray(value) {
    return Array.isArray(value) ? value : [];
}

function text(value) {
    if (value === null || value === undefined) return '';
    return String(value).trim();
}

function normalizeHeader(value) {
    return text(value).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function getHeaderMap(row) {
    if (!row || typeof row !== 'object') return {};
    const existing = HEADER_CACHE.get(row);
    if (existing) return existing;
    const map = {};
    Object.keys(row).forEach((key) => {
        map[normalizeHeader(key)] = row[key];
    });
    HEADER_CACHE.set(row, map);
    return map;
}

function getField(row, keys, fallback = '') {
    if (!row || typeof row !== 'object') return fallback;
    for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(row, key)) {
            const value = row[key];
            if (value !== undefined && value !== null && text(value) !== '') return value;
        }
    }
    const map = getHeaderMap(row);
    for (const key of keys) {
        const value = map[normalizeHeader(key)];
        if (value !== undefined && value !== null && text(value) !== '') return value;
    }
    return fallback;
}

function toNumber(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function normalizeDate(value) {
    const raw = text(value);
    if (!raw) return '';

    const monthMatch = raw.match(/^(\d{4})[-/](\d{1,2})$/);
    if (monthMatch) {
        const y = monthMatch[1];
        const m = String(Number(monthMatch[2])).padStart(2, '0');
        return `${y}-${m}-01`;
    }

    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 10);
}

function normalizeMonth(value) {
    const raw = text(value);
    if (!raw) return '';

    const monthMatch = raw.match(/^(\d{4})[-/](\d{1,2})$/);
    if (monthMatch) {
        const y = monthMatch[1];
        const m = String(Number(monthMatch[2])).padStart(2, '0');
        return `${y}-${m}`;
    }

    const dateMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (dateMatch) {
        const y = dateMatch[1];
        const m = String(Number(dateMatch[2])).padStart(2, '0');
        return `${y}-${m}`;
    }

    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function normalizeBool(value, fallback = true) {
    if (value === null || value === undefined || text(value) === '') return fallback;
    const raw = text(value).toLowerCase();
    if (['1', 'true', 'yes', 'y', 'active'].includes(raw)) return true;
    if (['0', 'false', 'no', 'n', 'inactive'].includes(raw)) return false;
    return fallback;
}

function sanitizeFragment(value) {
    return text(value)
        .toUpperCase()
        .replace(/[^A-Z0-9_]+/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '');
}

function canonicalizePrefixedId(value, prefix, index) {
    const cleanPrefix = sanitizeFragment(prefix);
    const raw = sanitizeFragment(value);
    if (!raw) return `${cleanPrefix}_${String(index + 1).padStart(6, '0')}`;
    if (raw.startsWith(`${cleanPrefix}_`)) return raw;
    if (raw.startsWith(cleanPrefix)) {
        const suffix = raw.slice(cleanPrefix.length).replace(/^_+/, '');
        return suffix ? `${cleanPrefix}_${suffix}` : `${cleanPrefix}_${String(index + 1).padStart(6, '0')}`;
    }
    return `${cleanPrefix}_${raw}`;
}

function canonicalizeLooseId(value, fallbackPrefix, index) {
    const raw = sanitizeFragment(value);
    if (raw) return raw;
    return `${sanitizeFragment(fallbackPrefix)}_${String(index + 1).padStart(6, '0')}`;
}

function canonicalizeRequestId(value, type, index) {
    const raw = sanitizeFragment(value);
    const isDisputeType = text(type).toUpperCase().includes('DISPUTE');
    const rawLooksDispute = raw.startsWith('DSP_') || raw.startsWith('DSP');
    const prefix = (isDisputeType || rawLooksDispute) ? 'DSP' : 'REQ';
    if (!raw) return `${prefix}_${String(index + 1).padStart(6, '0')}`;
    if (raw.startsWith(`${prefix}_`)) return raw;
    if (raw.startsWith(prefix)) {
        const suffix = raw.slice(prefix.length).replace(/^_+/, '');
        return suffix ? `${prefix}_${suffix}` : `${prefix}_${String(index + 1).padStart(6, '0')}`;
    }
    return `${prefix}_${raw}`;
}

function parseMaybeJson(value, fallback = {}) {
    if (value === null || value === undefined) return fallback;
    if (typeof value === 'object') return value;
    const raw = text(value);
    if (!raw) return fallback;
    try {
        return JSON.parse(raw);
    } catch (_e) {
        return fallback;
    }
}

function ensureStringArray(value) {
    if (Array.isArray(value)) {
        return value.map((item) => text(item)).filter(Boolean);
    }
    const raw = text(value);
    if (!raw) return [];
    return raw.split(',').map((item) => item.trim()).filter(Boolean);
}

function dedupeBy(rows, key) {
    const map = new Map();
    for (const row of rows) {
        const id = text(row[key]);
        if (!id) continue;
        if (!map.has(id)) map.set(id, row);
    }
    return Array.from(map.values());
}

function sortBy(rows, key) {
    return [...rows].sort((a, b) => text(a[key]).localeCompare(text(b[key])));
}

function countDuplicates(rows, key) {
    const freq = new Map();
    rows.forEach((row) => {
        const id = text(row[key]);
        if (!id) return;
        freq.set(id, (freq.get(id) || 0) + 1);
    });
    const duplicateKeys = Array.from(freq.entries())
        .filter(([, count]) => count > 1)
        .map(([id]) => id)
        .sort((a, b) => a.localeCompare(b));
    return {
        duplicateCount: duplicateKeys.length,
        duplicateKeys
    };
}

function normalizeSourceData(rawInput = {}, options = {}) {
    const source = rawInput && typeof rawInput === 'object' && rawInput.entities
        ? rawInput.entities
        : rawInput;

    const sourceType = text(options.sourceType) || text(rawInput?.metadata?.sourceType) || 'json';
    const sourceLabel = text(options.sourceLabel) || text(rawInput?.metadata?.sourceLabel) || '';

    const sourceCounts = {
        areas: toArray(source.areas).length,
        products: toArray(source.products).length,
        users: toArray(source.users).length,
        customers: toArray(source.customers).length,
        subscriptions: toArray(source.subscriptions).length,
        deliveries: (toArray(source.deliveries).length + toArray(source.dailyDeliveries).length + toArray(source.Daily_Deliveries).length),
        calendarOverrides: (toArray(source.calendarOverrides).length + toArray(source.calendar_overrides).length + toArray(source.Calendar_Overrides).length),
        requests: (toArray(source.requests).length + toArray(source.changeRequests).length + toArray(source.change_requests).length + toArray(source.Change_Requests).length),
        payments: toArray(source.payments).length,
        bills: (toArray(source.bills).length + toArray(source.monthlyBills).length + toArray(source.Monthly_Bills).length),
        billingSnapshots: (toArray(source.billingSnapshots).length + toArray(source.billing_snapshots).length + toArray(source.Billing_Snapshots).length)
    };

    const customerIdMap = new Map();
    const subIdMap = new Map();
    const requestIdMap = new Map();
    const productIdMap = new Map();

    const idDomainRawInvalid = { customer: 0, subscription: 0, request: 0 };
    const idDomainTransformed = { customer: 0, subscription: 0, request: 0 };

    function mapCustomerId(raw, index) {
        const key = text(raw);
        if (key && customerIdMap.has(key)) return customerIdMap.get(key);
        const canonical = canonicalizePrefixedId(key, 'CUST', index);
        if (key) {
            const rawPatternOk = /^CUST_[A-Z0-9_]+$/i.test(key);
            if (!rawPatternOk) idDomainRawInvalid.customer += 1;
            if (canonical !== sanitizeFragment(key)) idDomainTransformed.customer += 1;
            customerIdMap.set(key, canonical);
        }
        customerIdMap.set(canonical, canonical);
        return canonical;
    }

    function mapSubId(raw, index) {
        const key = text(raw);
        if (key && subIdMap.has(key)) return subIdMap.get(key);
        const canonical = canonicalizePrefixedId(key, 'SUB', index);
        if (key) {
            const rawPatternOk = /^SUB_[A-Z0-9_]+$/i.test(key);
            if (!rawPatternOk) idDomainRawInvalid.subscription += 1;
            if (canonical !== sanitizeFragment(key)) idDomainTransformed.subscription += 1;
            subIdMap.set(key, canonical);
        }
        subIdMap.set(canonical, canonical);
        return canonical;
    }

    function mapRequestId(raw, reqType, index) {
        const key = text(raw);
        if (key && requestIdMap.has(key)) return requestIdMap.get(key);
        const canonical = canonicalizeRequestId(key, reqType, index);
        if (key) {
            const rawPatternOk = /^(REQ|DSP)_[A-Z0-9_]+$/i.test(key);
            if (!rawPatternOk) idDomainRawInvalid.request += 1;
            if (canonical !== sanitizeFragment(key)) idDomainTransformed.request += 1;
            requestIdMap.set(key, canonical);
        }
        requestIdMap.set(canonical, canonical);
        return canonical;
    }

    function mapProductId(raw, index) {
        const key = text(raw);
        if (key && productIdMap.has(key)) return productIdMap.get(key);
        const canonical = canonicalizeLooseId(key, 'PRD', index);
        if (key) productIdMap.set(key, canonical);
        productIdMap.set(canonical, canonical);
        return canonical;
    }

    const areas = dedupeBy(
        sortBy(toArray(source.areas).map((row, i) => {
            const areaId = canonicalizeLooseId(getField(row, ['areaId', 'AreaID', 'id', 'ID']), 'AREA', i);
            return {
                areaId,
                name: text(getField(row, ['name', 'areaName', 'AreaName'], areaId)) || areaId,
                shifts: text(getField(row, ['allowedShifts', 'shifts', 'AllowedShifts'], 'BOTH')).toUpperCase() || 'BOTH'
            };
        }), 'areaId'),
        'areaId'
    );

    const products = dedupeBy(
        sortBy(toArray(source.products).map((row, i) => {
            const productId = mapProductId(getField(row, ['productId', 'ProductID', 'id', 'ID']), i);
            return {
                productId,
                name: text(getField(row, ['name', 'productName', 'ProductName'], productId)) || productId,
                unit: text(getField(row, ['unit', 'Unit'], 'L')).toUpperCase() || 'L',
                price: toNumber(getField(row, ['price', 'Price'], 0), 0),
                status: text(getField(row, ['status', 'active', 'Active'], 'ACTIVE')).toUpperCase() === 'NO' ? 'INACTIVE' : 'ACTIVE',
                category: text(getField(row, ['category', 'Category'], 'General')) || 'General',
                upiId: text(getField(row, ['upiId', 'UPIID', 'UpiId'], ''))
            };
        }), 'productId'),
        'productId'
    );

    const users = dedupeBy(
        sortBy(toArray(source.users).map((row, i) => {
            const email = text(getField(row, ['email', 'Email'])).toLowerCase();
            if (!email) return null;
            const uid = text(getField(row, ['uid', 'UID'], `USR_${String(i + 1).padStart(6, '0')}`));
            return {
                uid,
                email,
                name: text(getField(row, ['name', 'Name'], email.split('@')[0])) || email.split('@')[0],
                role: text(getField(row, ['role', 'Role'], 'CUSTOMER')).toUpperCase() || 'CUSTOMER',
                active: normalizeBool(getField(row, ['active', 'Active'], true), true),
                areas: ensureStringArray(getField(row, ['areas', 'Areas'], [])),
                shift: text(getField(row, ['shift', 'Shift'], 'BOTH')).toUpperCase() || 'BOTH'
            };
        }).filter(Boolean), 'email'),
        'email'
    );

    const customers = dedupeBy(
        sortBy(toArray(source.customers).map((row, i) => {
            const customerId = mapCustomerId(getField(row, ['customerId', 'CustomerID', 'id', 'ID']), i);
            return {
                customerId,
                name: text(getField(row, ['name', 'Name'], customerId)) || customerId,
                mobile: text(getField(row, ['mobile', 'Mobile'])),
                address: text(getField(row, ['address', 'Address'])),
                areaId: canonicalizeLooseId(getField(row, ['areaId', 'AreaID']), 'AREA', i),
                subAreaId: text(getField(row, ['subAreaId', 'SubAreaID'])),
                marketingUser: text(getField(row, ['marketingUser', 'MarketingUser'])).toLowerCase(),
                deliveryUser: text(getField(row, ['deliveryUser', 'DeliveryUser'])).toLowerCase(),
                status: text(getField(row, ['status', 'Status'], 'ACTIVE')).toUpperCase() || 'ACTIVE',
                paymentMode: text(getField(row, ['paymentMode', 'Mode', 'PaymentMode'], 'CASH')).toUpperCase() || 'CASH',
                email: text(getField(row, ['email', 'Email'])).toLowerCase(),
                createdAt: text(getField(row, ['createdAt', 'CreatedOn', 'entryDate', 'EntryDate'])) || '',
                updatedAt: text(getField(row, ['updatedAt', 'UpdatedOn'])) || '',
                lat: toNumber(getField(row, ['lat', 'latitude', 'Latitude'], NaN), NaN),
                lng: toNumber(getField(row, ['lng', 'longitude', 'Longitude'], NaN), NaN)
            };
        }), 'customerId'),
        'customerId'
    );

    const subscriptions = dedupeBy(
        sortBy(toArray(source.subscriptions).map((row, i) => {
            const subId = mapSubId(getField(row, ['subId', 'SubID', 'id', 'ID']), i);
            const customerId = mapCustomerId(getField(row, ['customerId', 'CustomerID']), i);
            const productId = mapProductId(getField(row, ['productId', 'ProductID']), i);
            return {
                subId,
                customerId,
                productId,
                defaultQty: toNumber(getField(row, ['defaultQty', 'qty', 'DefaultQty'], 1), 1),
                shift: text(getField(row, ['shift', 'Shift'], 'MORNING')).toUpperCase() || 'MORNING',
                scheduleType: text(getField(row, ['scheduleType', 'ScheduleType'], 'DAILY')).toUpperCase() || 'DAILY',
                scheduleJson: parseMaybeJson(getField(row, ['schedule', 'scheduleJson', 'Schedule'], {}), {}),
                status: text(getField(row, ['status', 'Status'], 'ACTIVE')).toUpperCase() || 'ACTIVE',
                startDate: normalizeDate(getField(row, ['startDate', 'StartDate'])),
                endDate: normalizeDate(getField(row, ['endDate', 'EndDate'])),
                price: toNumber(getField(row, ['price', 'customPrice', 'CustomPrice'], NaN), NaN)
            };
        }), 'subId'),
        'subId'
    );

    const deliveriesRaw = [
        ...toArray(source.deliveries),
        ...toArray(source.dailyDeliveries),
        ...toArray(source.Daily_Deliveries)
    ];

    const deliveries = dedupeBy(
        sortBy(deliveriesRaw.map((row, i) => {
            const deliveryId = canonicalizeLooseId(getField(row, ['deliveryId', 'id', 'ID']), 'DEL', i);
            const rawSubId = getField(row, ['subId', 'SubID']);
            const subId = text(rawSubId) ? mapSubId(rawSubId, i) : '';
            const customerId = mapCustomerId(getField(row, ['customerId', 'CustomerID']), i);
            const productId = mapProductId(getField(row, ['productId', 'ProductID']), i);
            return {
                deliveryId,
                subId,
                customerId,
                productId,
                date: normalizeDate(getField(row, ['date', 'Date'])),
                qty: toNumber(getField(row, ['qty', 'Qty', 'quantity', 'Quantity'], 0), 0),
                status: text(getField(row, ['status', 'Status'], 'PENDING')).toUpperCase() || 'PENDING',
                notes: text(getField(row, ['notes', 'reason', 'Reason'])),
                shift: text(getField(row, ['shift', 'Shift'], 'MORNING')).toUpperCase() || 'MORNING'
            };
        }), 'deliveryId'),
        'deliveryId'
    );

    const overridesRaw = [
        ...toArray(source.calendarOverrides),
        ...toArray(source.calendar_overrides),
        ...toArray(source.Calendar_Overrides)
    ];

    const calendarOverrides = dedupeBy(
        sortBy(overridesRaw.map((row, i) => {
            const overrideId = canonicalizeLooseId(getField(row, ['overrideId', 'id', 'ID']), 'OVR', i);
            const subId = mapSubId(getField(row, ['subId', 'SubID']), i);
            const qtyRaw = getField(row, ['qty', 'Qty', 'newQty', 'NewQty'], '');
            const qty = text(qtyRaw) === '' ? null : toNumber(qtyRaw, 0);
            const actionRaw = text(getField(row, ['action', 'Action'])).toUpperCase();
            const action = actionRaw || ((qty !== null && qty <= 0) ? 'SKIP' : 'QTY_CHANGE');
            return {
                overrideId,
                subId,
                date: normalizeDate(getField(row, ['date', 'Date'])),
                action,
                qty,
                reason: text(getField(row, ['reason', 'Reason'])),
                createdBy: text(getField(row, ['createdBy', 'CreatedBy'])),
                createdAt: text(getField(row, ['createdOn', 'createdAt', 'CreatedOn']))
            };
        }), 'overrideId'),
        'overrideId'
    );

    const requestsRaw = [
        ...toArray(source.requests),
        ...toArray(source.changeRequests),
        ...toArray(source.change_requests),
        ...toArray(source.Change_Requests)
    ];

    const requests = dedupeBy(
        sortBy(requestsRaw.map((row, i) => {
            const reqType = text(getField(row, ['type', 'requestType', 'Type'], 'GENERAL')).toUpperCase() || 'GENERAL';
            const requestId = mapRequestId(getField(row, ['requestId', 'reqId', 'id', 'ID']), reqType, i);
            const customerIdRaw = text(getField(row, ['customerId', 'CustomerID']));
            const customerId = customerIdRaw ? mapCustomerId(customerIdRaw, i) : '';
            const payload = getField(row, ['payload', 'Payload', 'details', 'Details'], '');
            const details = typeof payload === 'string'
                ? payload
                : JSON.stringify(payload || {});
            return {
                requestId,
                customerId,
                type: reqType,
                status: text(getField(row, ['status', 'Status'], 'PENDING')).toUpperCase() || 'PENDING',
                details,
                source: text(getField(row, ['source', 'Source', 'role', 'Role'])),
                createdBy: text(getField(row, ['createdBy', 'Email', 'email'])).toLowerCase(),
                createdAt: text(getField(row, ['createdAt', 'CreatedOn', 'createdOn'])),
                effectiveDate: normalizeDate(getField(row, ['effectiveDate', 'EffectiveDate'])),
                note: text(getField(row, ['note', 'Reason']))
            };
        }), 'requestId'),
        'requestId'
    );

    const payments = dedupeBy(
        sortBy(toArray(source.payments).map((row, i) => {
            const paymentId = canonicalizeLooseId(getField(row, ['paymentId', 'PayID', 'id', 'ID']), 'PAY', i);
            return {
                paymentId,
                customerId: mapCustomerId(getField(row, ['customerId', 'CustomerID']), i),
                amount: toNumber(getField(row, ['amount', 'Amount'], 0), 0),
                date: text(getField(row, ['date', 'Date', 'collectedOn', 'CollectedOn'])),
                method: text(getField(row, ['method', 'mode', 'Mode'], 'CASH')).toUpperCase() || 'CASH',
                notes: text(getField(row, ['notes', 'note', 'Reference'])),
                approved: normalizeBool(getField(row, ['approved', 'Approved'], true), true)
            };
        }), 'paymentId'),
        'paymentId'
    );

    const billsRaw = [
        ...toArray(source.bills),
        ...toArray(source.monthlyBills),
        ...toArray(source.Monthly_Bills)
    ];

    const bills = dedupeBy(
        sortBy(billsRaw.map((row, i) => {
            const customerId = mapCustomerId(getField(row, ['customerId', 'CustomerID']), i);
            const month = normalizeMonth(getField(row, ['month', 'Month']));
            const amount = toNumber(getField(row, ['amount', 'total', 'Total', 'subAmt', 'SubAmt'], 0), 0);
            const paidAmount = toNumber(getField(row, ['paidAmount', 'paid', 'Paid'], 0), 0);
            const balanceRaw = getField(row, ['balance', 'closing', 'Closing'], '');
            const balance = text(balanceRaw) === '' ? (amount - paidAmount) : toNumber(balanceRaw, amount - paidAmount);
            const billId = canonicalizeLooseId(getField(row, ['billId', 'id', 'ID']), 'BILL', i);
            return {
                billId,
                customerId,
                month,
                totalQty: toNumber(getField(row, ['totalQty', 'TotalQty'], 0), 0),
                amount,
                paidAmount,
                balance,
                status: text(getField(row, ['status', 'Status'], 'OPEN')).toUpperCase() || 'OPEN',
                generatedAt: text(getField(row, ['generatedAt', 'updatedOn', 'UpdatedOn'])),
                opening: toNumber(getField(row, ['opening', 'Opening'], 0), 0),
                subAmount: toNumber(getField(row, ['subAmt', 'SubAmt'], 0), 0),
                oneTime: toNumber(getField(row, ['oneTime', 'OneTime'], 0), 0),
                adjustment: toNumber(getField(row, ['adj', 'Adj'], 0), 0),
                total: toNumber(getField(row, ['total', 'Total'], amount), amount),
                paid: toNumber(getField(row, ['paid', 'Paid'], paidAmount), paidAmount),
                closing: toNumber(getField(row, ['closing', 'Closing'], balance), balance)
            };
        }), 'billId'),
        'billId'
    );

    const snapshotsRaw = [
        ...toArray(source.billingSnapshots),
        ...toArray(source.billing_snapshots),
        ...toArray(source.Billing_Snapshots)
    ];

    let billingSnapshots = dedupeBy(
        sortBy(snapshotsRaw.map((row, i) => {
            const customerId = mapCustomerId(getField(row, ['customerId', 'CustomerID']), i);
            const month = normalizeMonth(getField(row, ['month', 'Month']));
            const snapshotId = canonicalizeLooseId(getField(row, ['snapshotId', 'id', 'ID']), 'SNAP', i);
            const snapshotJson = parseMaybeJson(getField(row, ['snapshotJson', 'snapshot_json', 'SnapshotJson'], {}), {});
            return {
                snapshotId,
                customerId,
                month,
                snapshotJson,
                createdAt: text(getField(row, ['createdAt', 'CreatedOn']))
            };
        }), 'snapshotId'),
        'snapshotId'
    );

    let billingSnapshotsDerivedFromBills = false;
    if (!billingSnapshots.length && bills.length) {
        billingSnapshotsDerivedFromBills = true;
        billingSnapshots = bills.map((bill, i) => ({
            snapshotId: `SNAP_${sanitizeFragment(bill.month)}_${sanitizeFragment(bill.customerId)}_${String(i + 1).padStart(4, '0')}`,
            customerId: bill.customerId,
            month: bill.month,
            snapshotJson: {
                source: 'DERIVED_FROM_BILLS',
                billId: bill.billId,
                opening: bill.opening,
                subAmount: bill.subAmount,
                oneTime: bill.oneTime,
                adjustment: bill.adjustment,
                total: bill.total,
                paid: bill.paid,
                closing: bill.closing
            },
            createdAt: bill.generatedAt || ''
        }));
    }

    const canonical = {
        metadata: {
            phase7Canonical: true,
            generatedAt: new Date().toISOString(),
            sourceType,
            sourceLabel
        },
        areas,
        products,
        users,
        customers,
        subscriptions,
        deliveries,
        calendarOverrides,
        requests,
        payments,
        bills,
        billingSnapshots
    };

    const idDomainNormalizedInvalid = {
        customer: customers.filter((row) => !/^CUST_[A-Z0-9_]+$/.test(row.customerId)).length,
        subscription: subscriptions.filter((row) => !/^SUB_[A-Z0-9_]+$/.test(row.subId)).length,
        request: requests.filter((row) => !/^(REQ|DSP)_[A-Z0-9_]+$/.test(row.requestId)).length
    };

    const duplicates = {
        customers: countDuplicates(toArray(source.customers).map((row) => ({ customerId: text(getField(row, ['customerId', 'CustomerID', 'id', 'ID'])) })), 'customerId'),
        subscriptions: countDuplicates(toArray(source.subscriptions).map((row) => ({ subId: text(getField(row, ['subId', 'SubID', 'id', 'ID'])) })), 'subId'),
        requests: countDuplicates(requestsRaw.map((row) => ({ requestId: text(getField(row, ['requestId', 'reqId', 'id', 'ID'])) })), 'requestId')
    };

    const normalizedCounts = {
        areas: areas.length,
        products: products.length,
        users: users.length,
        customers: customers.length,
        subscriptions: subscriptions.length,
        deliveries: deliveries.length,
        calendarOverrides: calendarOverrides.length,
        requests: requests.length,
        payments: payments.length,
        bills: bills.length,
        billingSnapshots: billingSnapshots.length
    };

    const report = {
        generatedAt: new Date().toISOString(),
        sourceType,
        sourceLabel,
        sourceCounts,
        normalizedCounts,
        idDomain: {
            rawInvalid: idDomainRawInvalid,
            transformed: idDomainTransformed,
            normalizedInvalid: idDomainNormalizedInvalid
        },
        duplicates,
        billingSnapshotsDerivedFromBills
    };

    return { canonical, report };
}

module.exports = {
    normalizeSourceData,
    normalizeMonth,
    normalizeDate,
    canonicalizePrefixedId,
    canonicalizeRequestId
};
