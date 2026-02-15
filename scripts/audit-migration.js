
const Database = require('better-sqlite3');
const { Client } = require('pg');
const path = require('path');
const fs = require('fs');

// Configuration
const SQLITE_DB_PATH = path.join(__dirname, '../data/earlybird.db');
const SUPABASE_CONNECTION_STRING = "postgresql://postgres:9063261909%40Rr@db.vzcqcyqcalzuejkqnpcb.supabase.co:5432/postgres";

// Tables to audit
const TABLES = [
    'users',
    'customers',
    'products',
    'areas',
    'subscriptions',
    'deliveries',
    'bills',
    'payments',
    'config',
    'requests',
    'alerts'
];

async function runAudit() {
    console.log('🔍 Starting Migration Audit...');
    console.log('--------------------------------------------------');
    console.log(`Local DB: ${SQLITE_DB_PATH}`);
    console.log(`Remote DB: Supabase (PostgreSQL)`);
    console.log('--------------------------------------------------');

    // 1. Check Local SQLite
    let localCounts = {};
    try {
        if (!fs.existsSync(SQLITE_DB_PATH)) {
            console.error(`❌ Local database not found at ${SQLITE_DB_PATH}`);
            return;
        }
        const db = new Database(SQLITE_DB_PATH, { verbose: null });

        console.log('📊 Reading Local SQLite Counts...');
        for (const table of TABLES) {
            try {
                const stmt = db.prepare(`SELECT count(*) as count FROM ${table}`);
                const result = stmt.get();
                localCounts[table] = result.count;
            } catch (e) {
                console.warn(`⚠️  Could not read table ${table} from SQLite: ${e.message}`);
                localCounts[table] = 'N/A';
            }
        }
        db.close();
    } catch (e) {
        console.error('❌ Failed to read local SQLite:', e);
        return;
    }

    // 2. Check Remote Postgres
    let remoteCounts = {};
    const pgClient = new Client({
        connectionString: SUPABASE_CONNECTION_STRING,
        ssl: { rejectUnauthorized: false }
    });

    try {
        console.log('☁️  Reading Remote Supabase Counts...');
        await pgClient.connect();

        for (const table of TABLES) {
            try {
                const res = await pgClient.query(`SELECT count(*) as count FROM ${table}`);
                remoteCounts[table] = parseInt(res.rows[0].count);
            } catch (e) {
                console.warn(`⚠️  Could not read table ${table} from Postgres: ${e.message}`);
                remoteCounts[table] = 'MISSING';
            }
        }
    } catch (e) {
        console.error('❌ Failed to connect to Supabase:', e);
        return;
    } finally {
        await pgClient.end();
    }

    // 3. Compare and Report
    console.log('\n📈 Audit Results:');
    console.log('--------------------------------------------------');
    console.log(`${'Table'.padEnd(20)} | ${'Local'.padStart(10)} | ${'Remote'.padStart(10)} | ${'Status'.padEnd(10)}`);
    console.log('--------------------------------------------------');

    let allMatch = true;
    for (const table of TABLES) {
        const local = localCounts[table];
        const remote = remoteCounts[table];

        // Allow for small differences in logs/dynamic tables if migration just ran, 
        // but core data should match exactly.
        const match = local === remote;
        const status = match ? '✅ MATCH' : '❌ DIFF';

        if (!match) allMatch = false;

        console.log(`${table.padEnd(20)} | ${String(local).padStart(10)} | ${String(remote).padStart(10)} | ${status}`);
    }
    console.log('--------------------------------------------------');

    if (allMatch) {
        console.log('\n🎉 SUCCESS: All audited tables match perfectly!');
    } else {
        console.log('\n⚠️  WARNING: Discrepancies found. Please investigate.');
    }
}

runAudit();
