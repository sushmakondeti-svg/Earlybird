'use strict';

const { createImportFingerprint } = require('./import-fingerprint');
const { createIdGenerator } = require('./id-generator');

let sequenceWarningLogged = false;
let sequenceColumnsSupported = null;

async function hasImportSequenceColumns(tableName, db, tx) {
    const rows = await db.allAsync(`PRAGMA table_info(${tableName})`, [], tx);
    const names = new Set((rows || []).map((row) => String(row.name || '').toLowerCase()));
    return names.has('import_sequence_index') && names.has('import_sequence_label');
}

async function canPersistImportSequence(db, tx) {
    if (sequenceColumnsSupported !== null) return sequenceColumnsSupported;
    const [customerOk, subscriptionOk] = await Promise.all([
        hasImportSequenceColumns('customers', db, tx),
        hasImportSequenceColumns('subscriptions', db, tx)
    ]);
    sequenceColumnsSupported = !!(customerOk && subscriptionOk);
    return sequenceColumnsSupported;
}

function normalizeMonthToken(value, monthLockService) {
    const normalized = monthLockService && typeof monthLockService.normalizeMonth === 'function'
        ? monthLockService.normalizeMonth(value)
        : String(value || '').trim();
    return /^\d{4}-\d{2}$/.test(String(normalized || '')) ? String(normalized) : '';
}

function normalizeShift(value) {
    const raw = String(value || '').trim().toUpperCase();
    return raw || 'MORNING';
}

function normalizeText(value) {
    if (value === undefined || value === null) return '';
    return String(value).trim();
}

function firstText(...values) {
    for (const value of values) {
        const text = normalizeText(value);
        if (text) return text;
    }
    return '';
}

function toNumberOrNull(value) {
    if (value === undefined || value === null || value === '') return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
}

function parseActualTillDay(row, daysInMonth) {
    const raw = row.actualTillDay ?? row.actual_till_day ?? row.actualTill ?? row.actual_till ?? row.actualUptoDay ?? row.actual_upto_day;
    if (raw === undefined || raw === null || raw === '') return null;
    const value = Math.round(Number(raw));
    if (!Number.isFinite(value)) return null;
    if (value < 0) return null;
    return Math.max(0, Math.min(daysInMonth, value));
}

function parseDayCell(raw) {
    if (raw === undefined || raw === null) return { kind: 'blank' };
    const text = String(raw).trim();
    if (!text) return { kind: 'blank' };
    const upper = text.toUpperCase();
    if (upper === '-' || upper === '--' || upper === 'NA' || upper === 'N/A') return { kind: 'blank' };
    if (upper === 'PAUSE' || upper === 'P' || upper === 'HOLD') return { kind: 'pause', raw: text };
    if (upper === 'SKIP' || upper === 'S' || upper === 'X') return { kind: 'skip', raw: text };
    const qty = Number(text);
    if (Number.isFinite(qty)) return { kind: 'qty', qty, raw: text };
    return { kind: 'invalid', raw: text };
}

function findInvalidDayCell(row, daysInMonth) {
    for (let day = 1; day <= daysInMonth; day++) {
        const parsed = parseDayCell(row[String(day)]);
        if (parsed.kind === 'invalid') {
            return 'Invalid value for day ' + day + ': ' + parsed.raw;
        }
    }
    return '';
}

function normalizeRow(raw) {
    const row = {};
    Object.entries(raw || {}).forEach(([key, value]) => {
        row[String(key || '').trim()] = value;
    });
    return row;
}

function readPrevBalance(row) {
    return toNumberOrNull(
        row.previousBalance ?? row.previous_balance ?? row.prevBalance ?? row.prev_balance ?? row.initialBalance ?? row.initial_balance ?? row.carryForwardBalance ?? row.carry_forward_balance
    );
}

function readCurrentBalance(row) {
    return toNumberOrNull(
        row.currentBalance ?? row.current_balance ?? row.balance ?? row.liveBalance ?? row.live_balance
    );
}

function readMarketingBy(row) {
    const value = firstText(row.marketingBy, row.marketing_by, row.marketedBy, row.marketed_by);
    return value ? value.toLowerCase() : '';
}

function readPaymentMode(row) {
    const value = firstText(row.paymentMode, row.payment_mode);
    return value ? value.toUpperCase() : '';
}

function readStatus(row) {
    const value = firstText(row.status, row.customerStatus, row.customer_status);
    if (!value) return '';
    const normalized = value.toUpperCase();
    const canonical = {
        REG: 'REGULAR',
        REGULAR: 'REGULAR',
        IRREGULAR: 'IRREGULAR',
        DAY_BY_DAY: 'DAY_BY_DAY',
        'DAY BY DAY': 'DAY_BY_DAY',
        DAYBYDAY: 'DAY_BY_DAY',
        PAUSE: 'PAUSED',
        HOLD: 'PAUSED'
    };
    return canonical[normalized] || normalized;
}

function composeRouteLabel(row) {
    const routeNumber = firstText(row.routeNumber, row.route_number, row.routeNo, row.route_no, row.routeNum, row.route_num);
    const baseLabel = firstText(row.subArea, row.sub_area, row.routeName, row.route_name, row.route, row.landmark);
    if (routeNumber && baseLabel) return routeNumber + ' | ' + baseLabel;
    return routeNumber || baseLabel || '';
}

async function resolveArea(row, db, tx) {
    const areaRef = firstText(row.areaId, row.area_id, row.areaCode, row.area_code);
    const areaName = firstText(row.areaName, row.area_name, row.area);
    if (!areaRef && !areaName) return { provided: false, areaPk: null, areaId: '', reason: '' };
    const area = await db.getAsync(`
        SELECT id, area_id as areaId, name
        FROM areas
        WHERE area_id = ? OR LOWER(COALESCE(name, '')) = LOWER(?)
        LIMIT 1
    `, [areaRef || areaName, areaName || areaRef], tx);
    if (!area) {
        return { provided: true, areaPk: null, areaId: areaRef || areaName, reason: 'Area not found' };
    }
    return { provided: true, areaPk: Number(area.id || 0) || null, areaId: area.areaId || '', reason: '' };
}

async function resolveUserByIdentity(ref, db, tx) {
    const normalized = normalizeText(ref);
    if (!normalized) return null;
    return db.getAsync(`
        SELECT id, email, name
        FROM users
        WHERE email = ?
           OR uid = ?
           OR LOWER(COALESCE(name, '')) = LOWER(?)
        LIMIT 1
    `, [normalized, normalized, normalized], tx);
}

async function resolveDeliveryUser(row, db, tx) {
    const ref = firstText(row.deliveryUserId, row.delivery_user_id, row.deliveryUser, row.deliveryBy, row.delivery_by, row.deliveryBoy, row.delivery_boy);
    if (!ref) return { provided: false, userPk: null, reason: '' };
    const user = await resolveUserByIdentity(ref, db, tx);
    if (!user) return { provided: true, userPk: null, reason: 'Delivery user not found' };
    return { provided: true, userPk: Number(user.id || 0) || null, reason: '' };
}

async function resolveMarketingByValue(row, db, tx) {
    const ref = firstText(row.marketingBy, row.marketing_by, row.marketedBy, row.marketed_by);
    if (!ref) return '';
    const user = await resolveUserByIdentity(ref, db, tx);
    if (user && user.email) return String(user.email).trim().toLowerCase();
    return String(ref).trim().toLowerCase();
}

async function ensureSubAreaRecord(areaPk, subAreaName, db, tx, idGenerator) {
    const normalized = normalizeText(subAreaName);
    if (!areaPk || !normalized) return;
    const existing = await db.getAsync(`
        SELECT id
        FROM sub_areas
        WHERE area_id = ? AND LOWER(COALESCE(name, '')) = LOWER(?)
        LIMIT 1
    `, [areaPk, normalized], tx);
    if (existing) return;
    let subAreaId = idGenerator.nextSubAreaId();
    while (await db.getAsync('SELECT id FROM sub_areas WHERE sub_area_id = ? LIMIT 1', [subAreaId], tx)) {
        subAreaId = idGenerator.nextSubAreaId();
    }
    await db.runAsync(`
        INSERT INTO sub_areas (sub_area_id, area_id, name, created_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    `, [subAreaId, areaPk, normalized], tx);
}

async function loadCustomer(db, customerId, tx) {
    return db.getAsync(`
        SELECT
            id,
            customer_id as customerId,
            name,
            mobile,
            address,
            area_id as areaPk,
            sub_area as subArea,
            delivery_user_id as deliveryUserPk,
            marketing_by as marketingBy,
            payment_mode as paymentMode,
            status,
            COALESCE(prev_balance, 0) as prevBalance,
            COALESCE(balance, 0) as balance,
            lat,
            lng,
            house_photo_url as housePhotoUrl,
            email
        FROM customers
        WHERE customer_id = ?
        LIMIT 1
    `, [customerId], tx);
}

async function findCustomerForMonthlyRow(row, db, tx) {
    const explicitCustomerId = firstText(row.customerId, row.customer_id);
    if (explicitCustomerId) {
        const byId = await loadCustomer(db, explicitCustomerId, tx);
        if (byId) return byId;
    }
    const mobile = firstText(row.mobile, row.phone, row.phoneNumber, row.phone_number);
    if (mobile) {
        const byMobile = await db.getAsync(`
            SELECT
                id,
                customer_id as customerId,
                name,
                mobile,
                address,
                area_id as areaPk,
                sub_area as subArea,
                delivery_user_id as deliveryUserPk,
                marketing_by as marketingBy,
                payment_mode as paymentMode,
                status,
                COALESCE(prev_balance, 0) as prevBalance,
                COALESCE(balance, 0) as balance,
                lat,
                lng,
                house_photo_url as housePhotoUrl,
                email
            FROM customers
            WHERE mobile = ?
            ORDER BY id ASC
            LIMIT 1
        `, [mobile], tx);
        if (byMobile) return byMobile;
    }
    const name = firstText(row.name, row.customerName, row.customer_name);
    if (name) {
        const byName = await db.getAsync(`
            SELECT
                id,
                customer_id as customerId,
                name,
                mobile,
                address,
                area_id as areaPk,
                sub_area as subArea,
                delivery_user_id as deliveryUserPk,
                marketing_by as marketingBy,
                payment_mode as paymentMode,
                status,
                COALESCE(prev_balance, 0) as prevBalance,
                COALESCE(balance, 0) as balance,
                lat,
                lng,
                house_photo_url as housePhotoUrl,
                email
            FROM customers
            WHERE LOWER(COALESCE(name, '')) = LOWER(?)
            ORDER BY id ASC
            LIMIT 1
        `, [name], tx);
        if (byName) return byName;
    }
    return null;
}

async function upsertCustomerFromMonthlyRow(row, monthStart, db, tx, idGenerator) {
    const requestedCustomerId = firstText(row.customerId, row.customer_id);

    const areaInfo = await resolveArea(row, db, tx);
    if (areaInfo.provided && !areaInfo.areaPk) return { ok: false, reason: areaInfo.reason || 'Invalid area' };

    const deliveryInfo = await resolveDeliveryUser(row, db, tx);
    if (deliveryInfo.provided && !deliveryInfo.userPk) return { ok: false, reason: deliveryInfo.reason || 'Invalid delivery user' };

    const name = firstText(row.name, row.customerName, row.customer_name);
    const mobile = firstText(row.mobile, row.phone, row.phoneNumber, row.phone_number);
    const address = firstText(row.address);
    const subArea = composeRouteLabel(row);
    const marketingBy = await resolveMarketingByValue(row, db, tx);
    const paymentMode = readPaymentMode(row);
    const status = readStatus(row);
    const prevBalance = readPrevBalance(row);
    const currentBalance = readCurrentBalance(row);
    const email = firstText(row.email).toLowerCase();
    const housePhotoUrl = firstText(row.housePhotoUrl, row.house_photo_url);
    const lat = toNumberOrNull(row.lat);
    const lng = toNumberOrNull(row.lng);

    let customer = await findCustomerForMonthlyRow(row, db, tx);
    const customerId = requestedCustomerId || (customer && customer.customerId) || idGenerator.nextCustomerId();
    if (!customer) {
        if (!name || !mobile) {
            return { ok: false, reason: 'Customer not found and name/mobile are missing for create' };
        }
        const startingPrev = prevBalance !== null ? prevBalance : 0;
        const startingBalance = currentBalance !== null ? currentBalance : startingPrev;
        await db.runAsync(`
            INSERT INTO customers (
                customer_id, name, mobile, address, area_id, sub_area,
                delivery_user_id, marketing_by, payment_mode, status,
                prev_balance, balance, lat, lng, house_photo_url, email,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        `, [
            customerId,
            name,
            mobile,
            address || '',
            areaInfo.areaPk,
            subArea || null,
            deliveryInfo.userPk,
            marketingBy || null,
            paymentMode || null,
            status || 'ACTIVE',
            startingPrev,
            startingBalance,
            lat,
            lng,
            housePhotoUrl || null,
            email || null
        ], tx);
        customer = await loadCustomer(db, customerId, tx);
    } else {
        const mergedPrev = prevBalance !== null ? prevBalance : Number(customer.prevBalance || 0);
        const mergedBalance = currentBalance !== null ? currentBalance : Number(customer.balance || mergedPrev || 0);
        const mergedAreaPk = areaInfo.provided ? areaInfo.areaPk : customer.areaPk;
        const mergedSubArea = subArea || customer.subArea || null;
        const mergedDeliveryUserPk = deliveryInfo.provided ? deliveryInfo.userPk : customer.deliveryUserPk;
        await db.runAsync(`
            UPDATE customers
            SET
                name = ?,
                mobile = ?,
                address = ?,
                area_id = ?,
                sub_area = ?,
                delivery_user_id = ?,
                marketing_by = ?,
                payment_mode = ?,
                status = ?,
                prev_balance = ?,
                balance = ?,
                lat = ?,
                lng = ?,
                house_photo_url = ?,
                email = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [
            name || customer.name,
            mobile || customer.mobile || '',
            address || customer.address || '',
            mergedAreaPk,
            mergedSubArea,
            mergedDeliveryUserPk,
            marketingBy || customer.marketingBy || null,
            paymentMode || customer.paymentMode || null,
            status || customer.status || 'ACTIVE',
            mergedPrev,
            mergedBalance,
            lat !== null ? lat : customer.lat,
            lng !== null ? lng : customer.lng,
            housePhotoUrl || customer.housePhotoUrl || null,
            email || customer.email || null,
            customer.id
        ], tx);
        customer = await loadCustomer(db, customerId, tx);
    }

    if (customer && customer.areaPk && (subArea || customer.subArea)) {
        await ensureSubAreaRecord(customer.areaPk, subArea || customer.subArea, db, tx, idGenerator);
    }

    return { ok: !!customer, customer, reason: customer ? '' : 'Customer upsert failed' };
}

async function resolveProductForMonthlyRow(row, db, tx) {
    const productId = firstText(row.productId, row.product_id);
    const productName = firstText(row.productName, row.product_name, row.product);
    if (productId) {
        const byId = await db.getAsync('SELECT id, product_id as productId, name, price FROM products WHERE product_id = ? LIMIT 1', [productId], tx);
        if (byId) return byId;
    }
    if (productName) {
        const byName = await db.getAsync(`
            SELECT id, product_id as productId, name, price
            FROM products
            WHERE LOWER(COALESCE(name, '')) = LOWER(?)
            LIMIT 1
        `, [productName], tx);
        if (byName) return byName;
    }
    return null;
}

async function upsertSubscriptionFromMonthlyRow(row, customerPk, product, shift, defaultQty, monthStart, db, tx, idGenerator) {
    let subscription = await db.getAsync(`
        SELECT id, sub_id as subId, default_qty as defaultQty, shift, price, status
        FROM subscriptions
        WHERE customer_id = ?
          AND product_id = ?
          AND UPPER(COALESCE(shift, 'MORNING')) = ?
        ORDER BY id ASC
        LIMIT 1
    `, [customerPk, product.id, shift], tx);
    if (!subscription) {
        subscription = await db.getAsync(`
            SELECT id, sub_id as subId, default_qty as defaultQty, shift, price, status
            FROM subscriptions
            WHERE customer_id = ?
              AND product_id = ?
            ORDER BY id ASC
            LIMIT 1
        `, [customerPk, product.id], tx);
    }

    const effectiveDefaultQty = defaultQty !== null ? defaultQty : Number(subscription?.defaultQty || 0);
    const explicitPrice = toNumberOrNull(row.price);
    const effectivePrice = explicitPrice !== null ? explicitPrice : (Number(product.price || 0) || null);
    const subscriptionStatus = readStatus(row) || String(subscription?.status || 'ACTIVE').toUpperCase();

    if (!subscription) {
        const subId = firstText(row.subId, row.sub_id, row.subscriptionId, row.subscription_id) || idGenerator.nextSubscriptionId();
        await db.runAsync(`
            INSERT INTO subscriptions (
                sub_id, customer_id, product_id, default_qty, schedule_type, schedule_json, shift, status, start_date, price, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        `, [
            subId,
            customerPk,
            product.id,
            effectiveDefaultQty,
            'DAILY',
            null,
            shift,
            subscriptionStatus,
            monthStart,
            effectivePrice
        ], tx);
        subscription = await db.getAsync(`
            SELECT id, sub_id as subId, default_qty as defaultQty, shift, price, status
            FROM subscriptions
            WHERE sub_id = ?
            LIMIT 1
        `, [subId], tx);
    } else {
        await db.runAsync(`
            UPDATE subscriptions
            SET shift = ?, default_qty = ?, status = ?, price = COALESCE(?, price), updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [shift, effectiveDefaultQty, subscriptionStatus, explicitPrice, subscription.id], tx);
        subscription = await db.getAsync(`
            SELECT id, sub_id as subId, default_qty as defaultQty, shift, price, status
            FROM subscriptions
            WHERE id = ?
            LIMIT 1
        `, [subscription.id], tx);
    }

    return subscription;
}

async function tryPersistImportSequence(customerPk, subscriptionPk, rowNo, label, db, tx) {
    const canPersist = await canPersistImportSequence(db, tx);
    if (!canPersist) {
        if (!sequenceWarningLogged) {
            sequenceWarningLogged = true;
            console.warn('[MONTHLY_GRID] Import sequence columns unavailable, continuing without sequence persistence');
        }
        return;
    }

    if (customerPk) {
        await db.runAsync(`
            UPDATE customers
            SET import_sequence_index = ?, import_sequence_label = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [rowNo, label, customerPk], tx);
    }
    if (subscriptionPk) {
        await db.runAsync(`
            UPDATE subscriptions
            SET import_sequence_index = ?, import_sequence_label = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `, [rowNo, label, subscriptionPk], tx);
    }
}

async function createRowSavepoint(rowNo, db, tx) {
    const name = `monthly_grid_row_${Number(rowNo) || 0}`;
    await db.execAsync(`SAVEPOINT ${name}`, tx);
    return name;
}

async function rollbackRowSavepoint(name, db, tx) {
    await db.execAsync(`ROLLBACK TO SAVEPOINT ${name}`, tx);
    await db.execAsync(`RELEASE SAVEPOINT ${name}`, tx);
}

async function releaseRowSavepoint(name, db, tx) {
    await db.execAsync(`RELEASE SAVEPOINT ${name}`, tx);
}

async function importMonthlyGridData(rows, deps) {
    const db = deps && deps.db;
    const monthLockService = deps && deps.monthLockService;
    if (!db || !monthLockService) {
        throw new Error('importMonthlyGridData requires db and monthLockService');
    }
    if (!Array.isArray(rows)) {
        const err = new Error('data[] is required');
        err.statusCode = 400;
        throw err;
    }

    const cleanedRows = rows.map(normalizeRow).filter((row) => Object.keys(row).length > 0);
    if (!cleanedRows.length) {
        const err = new Error('No rows found');
        err.statusCode = 400;
        throw err;
    }

    const monthSet = new Set();
    cleanedRows.forEach((row) => {
        const month = normalizeMonthToken(row.month, monthLockService);
        if (month) monthSet.add(month);
    });
    if (monthSet.size !== 1) {
        const err = new Error('Monthly grid import requires exactly one valid month across all rows');
        err.statusCode = 400;
        throw err;
    }

    const month = Array.from(monthSet)[0];
    await monthLockService.assertMonthWritable(month, 'Monthly grid import blocked for locked month');

    const fingerprint = createImportFingerprint({
        source: 'MONTHLY_GRID_IMPORT',
        entityType: 'monthly_grid',
        rows: cleanedRows
    });
    const existingImport = await db.getAsync(`
        SELECT import_id as importId
        FROM import_history
        WHERE entity_type = ?
          AND fingerprint = ?
          AND status = 'COMPLETED'
        ORDER BY datetime(committed_at) DESC
        LIMIT 1
    `, ['monthly_grid', fingerprint]);
    if (existingImport) {
        return {
            importId: existingImport.importId,
            entity: 'monthly_grid',
            month,
            inserted: 0,
            skipped: cleanedRows.length,
            replay: true,
            fingerprint,
            rowCount: cleanedRows.length,
            deliveryCount: 0,
            overrideCount: 0
        };
    }

    const [year, monthNum] = month.split('-').map(Number);
    const daysInMonth = new Date(year, monthNum, 0).getDate();
    const monthStart = month + '-01';
    const nextMonthStart = new Date(Date.UTC(year, monthNum, 1)).toISOString().slice(0, 10);
    const idGenerator = createIdGenerator(db);

    const importId = 'IMP' + Date.now();
    const details = [];
    let inserted = 0;
    let skipped = 0;
    let deliveryCount = 0;
    let overrideCount = 0;
    const firstCustomerSequence = new Map();

    await db.transactionAsync(async (tx) => {
        for (let idx = 0; idx < cleanedRows.length; idx++) {
            const row = cleanedRows[idx];
            const rowNo = idx + 1;
            const customerIdentity = firstText(row.customerId, row.customer_id, row.mobile, row.phone, row.phoneNumber, row.phone_number, row.name, row.customerName, row.customer_name);
            const productIdentity = firstText(row.productName, row.product_name, row.product, row.productId, row.product_id);
            const shift = normalizeShift(row.shift);
            const serialNo = firstText(row.serialNo, row.serial_no, row.serial);
            const defaultQty = toNumberOrNull(row.defaultQty ?? row.default_qty);
            const actualTillDay = parseActualTillDay(row, daysInMonth);
            const invalidCell = findInvalidDayCell(row, daysInMonth);

            if (!customerIdentity || !productIdentity || actualTillDay === null || invalidCell) {
                skipped++;
                details.push({
                    row: rowNo,
                    customerId: customerIdentity,
                    productId: productIdentity,
                    status: 'SKIPPED',
                    reason: invalidCell || 'Missing customer/mobile/name or product/productName or actualTillDay'
                });
                continue;
            }

            const product = await resolveProductForMonthlyRow(row, db, tx);
            if (!product) {
                skipped++;
                details.push({ row: rowNo, customerId: customerIdentity, productId: productIdentity, status: 'SKIPPED', reason: 'Product not found' });
                continue;
            }

            const savepointName = await createRowSavepoint(rowNo, db, tx);
            try {
                const customerResult = await upsertCustomerFromMonthlyRow(row, monthStart, db, tx, idGenerator);
                if (!customerResult.ok || !customerResult.customer) {
                    throw new Error(customerResult.reason || 'Customer upsert failed');
                }
                const customer = customerResult.customer;

                const subscription = await upsertSubscriptionFromMonthlyRow(row, customer.id, product, shift, defaultQty, monthStart, db, tx, idGenerator);
                if (!subscription) {
                    throw new Error('Subscription upsert failed');
                }

                if (!firstCustomerSequence.has(customer.id)) {
                    firstCustomerSequence.set(customer.id, rowNo);
                    await tryPersistImportSequence(customer.id, null, rowNo, serialNo || String(rowNo), db, tx);
                }
                await tryPersistImportSequence(null, subscription.id, rowNo, serialNo || String(rowNo), db, tx);

                await db.runAsync('DELETE FROM deliveries WHERE sub_id = ? AND date >= ? AND date < ?', [subscription.id, monthStart, nextMonthStart], tx);
                await db.runAsync('DELETE FROM calendar_overrides WHERE sub_id = ? AND date >= ? AND date < ?', [subscription.id, monthStart, nextMonthStart], tx);

                let rowDeliveryCount = 0;
                let rowOverrideCount = 0;
                for (let day = 1; day <= daysInMonth; day++) {
                    const parsed = parseDayCell(row[String(day)]);
                    if (parsed.kind === 'blank') continue;
                    const dateStr = month + '-' + String(day).padStart(2, '0');
                    if (day <= actualTillDay) {
                        const qty = parsed.kind === 'qty' ? Number(parsed.qty || 0) : 0;
                        const status = qty > 0 ? 'DONE' : 'SKIPPED';
                        const note = parsed.kind === 'pause'
                            ? 'MONTHLY_GRID_IMPORT:PAUSE'
                            : (parsed.kind === 'skip' ? 'MONTHLY_GRID_IMPORT:SKIP' : 'MONTHLY_GRID_IMPORT');
                        await db.runAsync(`
                            INSERT INTO deliveries (sub_id, customer_id, product_id, shift, date, qty, status, notes, updated_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                        `, [subscription.id, customer.id, product.id, shift, dateStr, qty, status, note], tx);
                        rowDeliveryCount++;
                        continue;
                    }

                    if (parsed.kind === 'pause' || parsed.kind === 'skip') {
                        const action = parsed.kind === 'pause' ? 'PAUSE' : 'SKIP';
                        await db.runAsync(`
                            INSERT INTO calendar_overrides (sub_id, date, action, new_qty, reason)
                            VALUES (?, ?, ?, ?, ?)
                            ON CONFLICT(sub_id, date) DO UPDATE SET
                                action = excluded.action,
                                new_qty = excluded.new_qty,
                                reason = excluded.reason
                        `, [subscription.id, dateStr, action, action === 'SKIP' ? 0 : null, 'MONTHLY_GRID_IMPORT'], tx);
                        rowOverrideCount++;
                        continue;
                    }

                    const qty = Number(parsed.qty || 0);
                    const action = qty <= 0 ? 'SKIP' : 'QTY_CHANGE';
                    await db.runAsync(`
                        INSERT INTO calendar_overrides (sub_id, date, action, new_qty, reason)
                        VALUES (?, ?, ?, ?, ?)
                        ON CONFLICT(sub_id, date) DO UPDATE SET
                            action = excluded.action,
                            new_qty = excluded.new_qty,
                            reason = excluded.reason
                    `, [subscription.id, dateStr, action, action === 'SKIP' ? 0 : qty, 'MONTHLY_GRID_IMPORT'], tx);
                    rowOverrideCount++;
                }

                await releaseRowSavepoint(savepointName, db, tx);
                deliveryCount += rowDeliveryCount;
                overrideCount += rowOverrideCount;
                inserted++;
                details.push({
                    row: rowNo,
                    customerId: customer.customerId || customerIdentity,
                    productId: product.productId || productIdentity,
                    subId: subscription.subId,
                    status: 'IMPORTED',
                    deliveries: rowDeliveryCount,
                    overrides: rowOverrideCount,
                    routeLabel: customer.subArea || ''
                });
            } catch (rowError) {
                await rollbackRowSavepoint(savepointName, db, tx);
                skipped++;
                details.push({
                    row: rowNo,
                    customerId: customerIdentity,
                    productId: product.productId || productIdentity,
                    status: 'SKIPPED',
                    reason: rowError && rowError.message ? rowError.message : 'Row import failed'
                });
            }
        }

        await db.runAsync(`
            INSERT INTO import_history (import_id, entity_type, source, fingerprint, row_count, status, details_json, committed_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        `, [
            importId,
            'monthly_grid',
            'MONTHLY_GRID_IMPORT',
            fingerprint,
            inserted,
            'COMPLETED',
            JSON.stringify({ requested: cleanedRows.length, inserted, skipped, deliveryCount, overrideCount, month, details })
        ], tx);
    });

    return {
        importId,
        entity: 'monthly_grid',
        month,
        inserted,
        skipped,
        replay: false,
        fingerprint,
        rowCount: cleanedRows.length,
        deliveryCount,
        overrideCount,
        details
    };
}

module.exports = {
    importMonthlyGridData
};
