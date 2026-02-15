const Database = require('better-sqlite3');
const { Client } = require('pg');
const path = require('path');

// CONFIG
const SQLITE_PATH = path.join(__dirname, '..', 'data', 'earlybird.db');
const PW = encodeURIComponent('9063261909@Rr');
const PG_CONNECTION_STRING = `postgresql://postgres:${PW}@db.vzcqcyqcalzuejkqnpcb.supabase.co:5432/postgres`;

// CONNECT SQLITE
console.log('[MIGRATE] Connecting to SQLite:', SQLITE_PATH);
const sqlite = new Database(SQLITE_PATH);

// CONNECT POSTGRES
console.log('[MIGRATE] Connecting to Supabase...');
const pg = new Client({
    connectionString: PG_CONNECTION_STRING,
    ssl: { rejectUnauthorized: false }
});

const SCHEMA = [
    `CREATE TABLE IF NOT EXISTS areas (
        id SERIAL PRIMARY KEY,
        area_id TEXT UNIQUE NOT NULL,
        name TEXT,
        shifts TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS products (
        id SERIAL PRIMARY KEY,
        product_id TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        unit TEXT,
        price DOUBLE PRECISION DEFAULT 0,
        status TEXT DEFAULT 'ACTIVE',
        category TEXT,
        stock_qty DOUBLE PRECISION DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        uid TEXT UNIQUE,
        email TEXT UNIQUE NOT NULL,
        role TEXT DEFAULT 'CUSTOMER',
        active BOOLEAN DEFAULT TRUE,
        name TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS user_areas (
        user_id INTEGER,
        area_id INTEGER,
        PRIMARY KEY (user_id, area_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (area_id) REFERENCES areas(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS customers (
        id SERIAL PRIMARY KEY,
        customer_id TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        mobile TEXT,
        address TEXT,
        area_id INTEGER,
        sub_area TEXT,
        delivery_user_id INTEGER,
        marketing_by TEXT,
        payment_mode TEXT,
        status TEXT DEFAULT 'ACTIVE',
        prev_balance DOUBLE PRECISION DEFAULT 0,
        balance DOUBLE PRECISION DEFAULT 0,
        lat DOUBLE PRECISION,
        lng DOUBLE PRECISION,
        house_photo_url TEXT,
        house_photo_id TEXT,
        email TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP,
        FOREIGN KEY (area_id) REFERENCES areas(id),
        FOREIGN KEY (delivery_user_id) REFERENCES users(id)
    )`,
    `CREATE TABLE IF NOT EXISTS customer_preferences (
        id SERIAL PRIMARY KEY,
        customer_id INTEGER UNIQUE NOT NULL,
        family_size INTEGER,
        diet_type TEXT,
        allergies_json TEXT,
        taste_notes TEXT,
        preferred_shift TEXT,
        preferred_products_json TEXT,
        updated_by TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS subscriptions (
        id SERIAL PRIMARY KEY,
        sub_id TEXT UNIQUE NOT NULL,
        customer_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        default_qty DOUBLE PRECISION DEFAULT 1,
        schedule_type TEXT DEFAULT 'DAILY',
        schedule_json TEXT,
        shift TEXT DEFAULT 'MORNING',
        status TEXT DEFAULT 'ACTIVE',
        start_date DATE,
        price DOUBLE PRECISION,
        updated_at TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products(id)
    )`,
    `CREATE TABLE IF NOT EXISTS deliveries (
        id SERIAL PRIMARY KEY,
        sub_id INTEGER NOT NULL,
        customer_id INTEGER,
        product_id INTEGER,
        shift TEXT DEFAULT 'MORNING',
        date DATE NOT NULL,
        qty DOUBLE PRECISION DEFAULT 0,
        status TEXT DEFAULT 'PENDING',
        notes TEXT,
        done_at TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (sub_id) REFERENCES subscriptions(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS calendar_overrides (
        id SERIAL PRIMARY KEY,
        sub_id INTEGER NOT NULL,
        date DATE NOT NULL,
        action TEXT NOT NULL,
        new_qty DOUBLE PRECISION,
        reason TEXT,
        FOREIGN KEY (sub_id) REFERENCES subscriptions(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS payments (
        id SERIAL PRIMARY KEY,
        customer_id INTEGER NOT NULL,
        tenant_id TEXT DEFAULT 'CITY_DEFAULT',
        amount DOUBLE PRECISION NOT NULL,
        date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        method TEXT,
        notes TEXT,
        approved BOOLEAN DEFAULT FALSE,
        approved_by TEXT,
        approved_at TIMESTAMP,
        source TEXT,
        reference TEXT,
        idempotency_key TEXT,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS bills (
        id SERIAL PRIMARY KEY,
        customer_id INTEGER NOT NULL,
        month TEXT NOT NULL,
        total_qty DOUBLE PRECISION DEFAULT 0,
        amount DOUBLE PRECISION DEFAULT 0,
        paid_amount DOUBLE PRECISION DEFAULT 0,
        balance DOUBLE PRECISION DEFAULT 0,
        status TEXT DEFAULT 'UNPAID',
        generated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS config (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS requests (
        id SERIAL PRIMARY KEY,
        request_id TEXT UNIQUE,
        customer_id INTEGER,
        type TEXT,
        details TEXT,
        status TEXT DEFAULT 'PENDING',
        created_by TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        reviewed_by TEXT,
        reviewed_at TIMESTAMP,
        note TEXT,
        meta_json TEXT,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
    )`,
    `CREATE TABLE IF NOT EXISTS change_requests (
        id SERIAL PRIMARY KEY,
        request_id TEXT UNIQUE,
        customer_id INTEGER,
        type TEXT,
        effective_date DATE,
        details TEXT,
        status TEXT DEFAULT 'PENDING',
        created_by TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        reviewed_by TEXT,
        reviewed_at TIMESTAMP,
        note TEXT,
        meta_json TEXT,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
    )`,
    `CREATE TABLE IF NOT EXISTS alerts (
        id SERIAL PRIMARY KEY,
        alert_id TEXT UNIQUE,
        type TEXT,
        category TEXT,
        customer_id INTEGER,
        data_json TEXT,
        status TEXT DEFAULT 'UNREAD',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        read_at TIMESTAMP,
        dismissed_at TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
    )`,
    `CREATE TABLE IF NOT EXISTS duty_logs (
        id SERIAL PRIMARY KEY,
        log_id TEXT UNIQUE,
        user_email TEXT,
        type TEXT, 
        date DATE,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS tracking_logs (
        id SERIAL PRIMARY KEY,
        track_id TEXT UNIQUE,
        driver_id TEXT,
        lat DOUBLE PRECISION,
        lng DOUBLE PRECISION,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS suppliers (
        id SERIAL PRIMARY KEY,
        supplier_id TEXT UNIQUE,
        name TEXT NOT NULL,
        mobile TEXT,
        address TEXT,
        status TEXT DEFAULT 'ACTIVE',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        products TEXT DEFAULT '',
        payment_terms TEXT DEFAULT 'COD'
    )`,
    `CREATE TABLE IF NOT EXISTS supply_logs (
        id SERIAL PRIMARY KEY,
        log_id TEXT UNIQUE,
        supplier_id INTEGER NOT NULL,
        date DATE NOT NULL,
        product_id INTEGER,
        qty DOUBLE PRECISION DEFAULT 0,
        cost DOUBLE PRECISION DEFAULT 0,
        rate DOUBLE PRECISION DEFAULT 0,
        amount DOUBLE PRECISION DEFAULT 0,
        batch_no TEXT,
        quality TEXT DEFAULT 'GOOD',
        notes TEXT,
        received_by TEXT,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
    )`,
    `CREATE TABLE IF NOT EXISTS supplier_payments (
        id SERIAL PRIMARY KEY,
        payment_id TEXT UNIQUE,
        supplier_id INTEGER NOT NULL,
        amount DOUBLE PRECISION DEFAULT 0,
        date DATE NOT NULL,
        mode TEXT DEFAULT 'CASH',
        notes TEXT,
        created_by TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS saved_routes (
        id SERIAL PRIMARY KEY,
        route_id TEXT UNIQUE,
        date DATE,
        shift TEXT,
        area_id INTEGER,
        route_json TEXT,
        saved_by TEXT,
        saved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (area_id) REFERENCES areas(id) ON DELETE SET NULL
    )`,
    `CREATE TABLE IF NOT EXISTS area_assignments (
        id SERIAL PRIMARY KEY,
        area_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(area_id),
        FOREIGN KEY (area_id) REFERENCES areas(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS sub_areas (
        id SERIAL PRIMARY KEY,
        sub_area_id TEXT UNIQUE NOT NULL,
        area_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (area_id) REFERENCES areas(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS subscription_templates (
        id SERIAL PRIMARY KEY,
        template_id TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        product_id INTEGER,
        product_ref TEXT,
        qty DOUBLE PRECISION DEFAULT 1,
        pattern TEXT DEFAULT 'DAILY',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
    )`,
    `CREATE TABLE IF NOT EXISTS subscription_template_items (
        id SERIAL PRIMARY KEY,
        template_pk INTEGER NOT NULL,
        product_id INTEGER,
        product_ref TEXT,
        default_qty DOUBLE PRECISION DEFAULT 1,
        shift TEXT DEFAULT 'MORNING',
        pattern TEXT DEFAULT 'DAILY',
        sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (template_pk) REFERENCES subscription_templates(id) ON DELETE CASCADE,
        FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
    )`,
    `CREATE TABLE IF NOT EXISTS whatsapp_templates (
        id SERIAL PRIMARY KEY,
        template_id TEXT UNIQUE,
        name TEXT,
        category TEXT,
        language TEXT,
        body TEXT,
        status TEXT DEFAULT 'PENDING',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS whatsapp_messages (
        id SERIAL PRIMARY KEY,
        message_id TEXT UNIQUE,
        phone TEXT,
        type TEXT,
        payload_json TEXT,
        status TEXT DEFAULT 'SENT',
        sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS import_history (
        id SERIAL PRIMARY KEY,
        import_id TEXT UNIQUE,
        entity_type TEXT,
        source TEXT,
        fingerprint TEXT,
        row_count INTEGER DEFAULT 0,
        status TEXT DEFAULT 'COMPLETED',
        details_json TEXT,
        committed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS reconciliation_runs (
        id SERIAL PRIMARY KEY,
        import_id TEXT UNIQUE,
        month TEXT,
        status TEXT DEFAULT 'PENDING',
        summary_json TEXT,
        created_by TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS reconciliation_matches (
        id SERIAL PRIMARY KEY,
        recon_id TEXT UNIQUE,
        import_id TEXT,
        row_index INTEGER,
        txn_date DATE,
        ref TEXT,
        note TEXT,
        amount DOUBLE PRECISION DEFAULT 0,
        customer_id INTEGER,
        match_type TEXT,
        confidence DOUBLE PRECISION DEFAULT 0,
        status TEXT DEFAULT 'UNMATCHED',
        payment_id INTEGER,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        apply_fingerprint TEXT,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
        FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE SET NULL
    )`,
    `CREATE TABLE IF NOT EXISTS smart_import_pending (
        id SERIAL PRIMARY KEY,
        pending_id TEXT UNIQUE,
        entity_type TEXT NOT NULL,
        entity_name TEXT,
        payload_json TEXT,
        status TEXT DEFAULT 'PENDING_REVIEW',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS smart_import_resolutions (
        id SERIAL PRIMARY KEY,
        resolution_id TEXT UNIQUE,
        row_index INTEGER,
        resolution_json TEXT,
        created_by TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS whatsapp_events (
        id SERIAL PRIMARY KEY,
        event_id TEXT UNIQUE,
        payload_json TEXT,
        status TEXT DEFAULT 'PENDING',
        retries INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS billing_snapshots (
        id SERIAL PRIMARY KEY,
        month TEXT NOT NULL,
        customer_id INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS backups (
        id SERIAL PRIMARY KEY,
        backup_id TEXT UNIQUE,
        label TEXT,
        filename TEXT,
        size INTEGER DEFAULT 0,
        type TEXT DEFAULT 'MANUAL',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS error_log (
        id SERIAL PRIMARY KEY,
        error_id TEXT UNIQUE,
        severity TEXT DEFAULT 'MEDIUM',
        message TEXT,
        details_json TEXT,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS portal_orders (
        id SERIAL PRIMARY KEY,
        order_id TEXT UNIQUE NOT NULL,
        customer_id INTEGER NOT NULL,
        status TEXT DEFAULT 'PENDING',
        payload_json TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS audit_log (
        id SERIAL PRIMARY KEY,
        audit_id TEXT UNIQUE,
        user_email TEXT,
        user_role TEXT,
        method TEXT,
        path TEXT,
        correlation_id TEXT,
        tenant_id TEXT DEFAULT 'CITY_DEFAULT',
        entity TEXT,
        entity_id TEXT,
        payload_json TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS scheduler_runs (
        id SERIAL PRIMARY KEY,
        run_id TEXT UNIQUE,
        job_name TEXT NOT NULL,
        source TEXT,
        status TEXT NOT NULL,
        started_at TIMESTAMP NOT NULL,
        finished_at TIMESTAMP,
        duration_ms INTEGER,
        error_message TEXT,
        result_json TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS journal_entries (
        id SERIAL PRIMARY KEY,
        entry_id TEXT UNIQUE,
        tenant_id TEXT DEFAULT 'CITY_DEFAULT',
        reference TEXT UNIQUE,
        tx_date DATE NOT NULL,
        description TEXT,
        source TEXT,
        metadata_json TEXT,
        created_by TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS journal_lines (
        id SERIAL PRIMARY KEY,
        entry_pk INTEGER NOT NULL,
        account_code TEXT NOT NULL,
        account_name TEXT,
        debit DOUBLE PRECISION DEFAULT 0,
        credit DOUBLE PRECISION DEFAULT 0,
        customer_id INTEGER,
        entity_type TEXT,
        entity_id TEXT,
        FOREIGN KEY (entry_pk) REFERENCES journal_entries(id) ON DELETE CASCADE,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
    )`,
    `CREATE TABLE IF NOT EXISTS outbox_events (
        id SERIAL PRIMARY KEY,
        event_id TEXT UNIQUE,
        tenant_id TEXT DEFAULT 'CITY_DEFAULT',
        event_type TEXT NOT NULL,
        aggregate_type TEXT,
        aggregate_id TEXT,
        payload_json TEXT NOT NULL,
        status TEXT DEFAULT 'PENDING',
        attempts INTEGER DEFAULT 0,
        next_attempt_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        last_error TEXT,
        worker_id TEXT,
        claimed_at TIMESTAMP,
        processed_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS dead_letter_events (
        id SERIAL PRIMARY KEY,
        source_event_id INTEGER,
        event_id TEXT,
        tenant_id TEXT DEFAULT 'CITY_DEFAULT',
        event_type TEXT NOT NULL,
        aggregate_type TEXT,
        aggregate_id TEXT,
        payload_json TEXT NOT NULL,
        attempts INTEGER DEFAULT 0,
        last_error TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS saga_instances (
        id SERIAL PRIMARY KEY,
        saga_id TEXT UNIQUE,
        saga_key TEXT UNIQUE,
        tenant_id TEXT DEFAULT 'CITY_DEFAULT',
        saga_type TEXT NOT NULL,
        event_type TEXT,
        aggregate_type TEXT,
        aggregate_id TEXT,
        state TEXT DEFAULT 'PENDING',
        step TEXT,
        payload_json TEXT,
        last_error TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        completed_at TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS support_tickets (
        id SERIAL PRIMARY KEY,
        ticket_id TEXT UNIQUE,
        tenant_id TEXT DEFAULT 'CITY_DEFAULT',
        customer_id INTEGER,
        category TEXT,
        subject TEXT,
        description TEXT,
        priority TEXT DEFAULT 'MEDIUM',
        status TEXT DEFAULT 'OPEN',
        metadata_json TEXT,
        resolution_note TEXT,
        created_by TEXT,
        assigned_to TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        closed_at TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
    )`,
    `CREATE TABLE IF NOT EXISTS customer_payment_intents (
        id SERIAL PRIMARY KEY,
        intent_id TEXT UNIQUE,
        tenant_id TEXT DEFAULT 'CITY_DEFAULT',
        customer_id INTEGER NOT NULL,
        month TEXT,
        amount DOUBLE PRECISION NOT NULL,
        currency TEXT DEFAULT 'INR',
        provider TEXT DEFAULT 'UPI',
        status TEXT DEFAULT 'CREATED',
        metadata_json TEXT,
        created_by TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS autopay_mandates (
        id SERIAL PRIMARY KEY,
        mandate_id TEXT UNIQUE,
        tenant_id TEXT DEFAULT 'CITY_DEFAULT',
        customer_id INTEGER NOT NULL,
        provider TEXT NOT NULL,
        vpa TEXT,
        max_amount DOUBLE PRECISION DEFAULT 0,
        frequency TEXT DEFAULT 'MONTHLY',
        status TEXT DEFAULT 'PENDING',
        start_date DATE,
        end_date DATE,
        last_charge_at TIMESTAMP,
        last_charge_status TEXT,
        metadata_json TEXT,
        created_by TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        activated_at TIMESTAMP,
        revoked_at TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS payment_webhook_events (
        id SERIAL PRIMARY KEY,
        external_event_id TEXT UNIQUE,
        tenant_id TEXT DEFAULT 'CITY_DEFAULT',
        provider TEXT,
        event_type TEXT,
        signature TEXT,
        payload_json TEXT,
        status TEXT DEFAULT 'RECEIVED',
        processing_error TEXT,
        processed_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS route_progress_events (
        id SERIAL PRIMARY KEY,
        progress_id TEXT UNIQUE,
        tenant_id TEXT DEFAULT 'CITY_DEFAULT',
        customer_id INTEGER,
        delivery_id INTEGER,
        driver_email TEXT,
        progress_status TEXT,
        eta_minutes INTEGER,
        note TEXT,
        lat DOUBLE PRECISION,
        lng DOUBLE PRECISION,
        event_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
        FOREIGN KEY (delivery_id) REFERENCES deliveries(id) ON DELETE SET NULL
    )`,
    `CREATE TABLE IF NOT EXISTS customer_notifications (
        id SERIAL PRIMARY KEY,
        notification_id TEXT UNIQUE,
        tenant_id TEXT DEFAULT 'CITY_DEFAULT',
        customer_id INTEGER NOT NULL,
        type TEXT,
        title TEXT,
        message TEXT,
        payload_json TEXT,
        status TEXT DEFAULT 'UNREAD',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        read_at TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS voice_search_events (
        id SERIAL PRIMARY KEY,
        event_id TEXT UNIQUE,
        tenant_id TEXT DEFAULT 'CITY_DEFAULT',
        customer_id INTEGER,
        query TEXT,
        match_count INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
    )`,
    `CREATE TABLE IF NOT EXISTS ocr_order_ingestions (
        id SERIAL PRIMARY KEY,
        ingestion_id TEXT UNIQUE,
        tenant_id TEXT DEFAULT 'CITY_DEFAULT',
        customer_id INTEGER,
        raw_text TEXT,
        parsed_json TEXT,
        status TEXT DEFAULT 'PARSED',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
    )`
];

async function migrate() {
    try {
        await pg.connect();

        // 1. Create Tables
        console.log('[SCHEMA] Creating tables...');
        for (const query of SCHEMA) {
            await pg.query(query);
        }
        console.log('[SCHEMA] Tables created.');

        // 2. Transfer Data
        // Order matters due to FKs
        const tables = [
            'areas',
            'products',
            'users',
            'suppliers',
            'customers',
            'user_areas',
            'customer_preferences',
            'subscriptions',
            'subscription_templates',
            'subscription_template_items',
            'deliveries',
            'calendar_overrides',
            'payments',
            'bills',
            'config',
            'requests',
            'change_requests',
            'alerts',
            'duty_logs',
            'tracking_logs',
            'supply_logs',
            'supplier_payments',
            'saved_routes',
            'area_assignments',
            'sub_areas',
            'whatsapp_templates',
            'whatsapp_messages',
            'import_history',
            'reconciliation_runs',
            'reconciliation_matches',
            'smart_import_pending',
            'smart_import_resolutions',
            'whatsapp_events',
            'billing_snapshots',
            'backups',
            'error_log',
            'portal_orders',
            'audit_log',
            'scheduler_runs',
            'journal_entries',
            'journal_lines',
            'outbox_events',
            'dead_letter_events',
            'saga_instances',
            'support_tickets',
            'customer_payment_intents',
            'autopay_mandates',
            'payment_webhook_events',
            'route_progress_events',
            'customer_notifications',
            'voice_search_events',
            'ocr_order_ingestions'
        ];

        /*
           We need to temporarily disable triggers or foreign key checks to bulk insert efficiently?
           Postgres doesn't have an easy "disable all foreign keys" that is safe. 
           We will just rely on insertion order.
        */

        for (const table of tables) {
            const rows = sqlite.prepare(`SELECT * FROM ${table}`).all();
            if (rows.length === 0) continue;

            console.log(`[DATA] Migrating ${table} (${rows.length} rows)...`);

            // Build INSERT statement dynamically
            const keys = Object.keys(rows[0]);
            const cols = keys.map(k => `"${k}"`).join(', ');
            const valuePlaceholders = keys.map((_, i) => `$${i + 1}`).join(', ');

            const insertSql = `INSERT INTO ${table} (${cols}) VALUES (${valuePlaceholders}) ON CONFLICT DO NOTHING`;

            for (const row of rows) {
                const values = keys.map(k => {
                    // Fix boolean for Postgres
                    if (typeof row[k] === 'boolean') return row[k];
                    // Fix 1/0 for boolean columns (heuristics based on column name?)
                    // Actually clearer to just let Postgres type coercion handle 1/0 for bool if compatible, 
                    // or explicitly convert known bool columns. 
                    // Let's rely on driver for now.
                    return row[k];
                });
                try {
                    await pg.query(insertSql, values);
                } catch (e) {
                    console.warn(`Failed row in ${table}:`, e.message);
                }
            }
        }

        console.log('[SUCCESS] Migration complete.');
    } catch (e) {
        console.error('Migration failed:', e);
    } finally {
        await pg.end();
        sqlite.close();
    }
}

migrate();
