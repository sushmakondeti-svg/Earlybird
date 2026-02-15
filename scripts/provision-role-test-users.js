'use strict';

const path = require('path');
const Database = require('better-sqlite3');
const { Client } = require('pg');
const admin = require('firebase-admin');

const serviceAccountPath = path.join(__dirname, '..', 'service-account.json');

const supabaseConnectionString = process.env.DATABASE_URL
    || process.env.SUPABASE_DATABASE_URL
    || `postgresql://postgres:${encodeURIComponent('9063261909@Rr')}@db.vzcqcyqcalzuejkqnpcb.supabase.co:5432/postgres`;

const localDbPath = path.join(__dirname, '..', 'data', 'earlybird.db');
const defaultPassword = process.env.SEED_PASSWORD || process.argv[2] || '';

const USERS = [
    {
        email: 'earlybirddeliveryservices@gmail.com',
        role: 'ADMIN',
        name: 'EarlyBird Admin'
    },
    {
        email: 'filebhanu@gmail.com',
        role: 'DELIVERY',
        name: 'EarlyBird Delivery'
    },
    {
        email: 'earlybirdamma@gmail.com',
        role: 'MARKETING',
        name: 'EarlyBird Marketing'
    }
];

function getFirebaseAuth() {
    if (!admin.apps.length) {
        const fs = require('fs');
        if (fs.existsSync(serviceAccountPath)) {
            const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));
            admin.initializeApp({
                credential: admin.credential.cert(serviceAccount)
            });
        } else {
            admin.initializeApp({
                credential: admin.credential.applicationDefault()
            });
        }
    }
    return admin.auth();
}

async function ensureFirebaseUser(auth, user, password) {
    try {
        const created = await auth.createUser({
            email: user.email,
            password,
            displayName: user.name,
            disabled: false
        });
        return { email: user.email, status: 'CREATED', uid: created.uid };
    } catch (e) {
        if (String(e.code || '').includes('auth/email-already-exists')) {
            try {
                const existing = await auth.getUserByEmail(user.email);
                await auth.updateUser(existing.uid, {
                    password,
                    displayName: user.name,
                    disabled: false
                });
                return { email: user.email, status: 'UPDATED_PASSWORD', uid: existing.uid };
            } catch (updateErr) {
                return {
                    email: user.email,
                    status: 'FAILED',
                    error: updateErr.message
                };
            }
        }
        return { email: user.email, status: 'FAILED', error: e.message };
    }
}

function upsertLocalUsers(users) {
    const db = new Database(localDbPath);
    const stmt = db.prepare(`
        INSERT INTO users (uid, email, name, role, active)
        VALUES (?, ?, ?, ?, 1)
        ON CONFLICT(email) DO UPDATE SET
            name = excluded.name,
            role = excluded.role,
            active = 1
    `);
    try {
        const tx = db.transaction((rows) => {
            rows.forEach((u) => {
                const uid = `local_${u.role.toLowerCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                stmt.run(uid, u.email, u.name, u.role);
            });
        });
        tx(users);
    } finally {
        db.close();
    }
}

async function upsertSupabaseUsers(users) {
    const client = new Client({
        connectionString: supabaseConnectionString,
        ssl: { rejectUnauthorized: false }
    });
    await client.connect();
    try {
        const seqRow = await client.query(`SELECT pg_get_serial_sequence('users', 'id') as seq`);
        const seqName = seqRow?.rows?.[0]?.seq || null;
        if (seqName) {
            await client.query(`SELECT setval($1, COALESCE((SELECT MAX(id) FROM users), 1), true)`, [seqName]);
        }

        for (const u of users) {
            const uid = `cloud_${u.role.toLowerCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            await client.query(`
                INSERT INTO users (uid, email, name, role, active)
                VALUES ($1, $2, $3, $4, true)
                ON CONFLICT(email) DO UPDATE SET
                    name = EXCLUDED.name,
                    role = EXCLUDED.role,
                    active = true
            `, [uid, u.email, u.name, u.role]);
        }
    } finally {
        await client.end();
    }
}

async function main() {
    if (!defaultPassword) {
        throw new Error('Password required. Use: node scripts/provision-role-test-users.js <password> or SEED_PASSWORD env.');
    }

    console.log('[PROVISION] Creating/verifying Firebase auth users...');
    const auth = getFirebaseAuth();
    const firebaseResults = [];
    for (const u of USERS) {
        const result = await ensureFirebaseUser(auth, u, defaultPassword);
        firebaseResults.push(result);
    }

    console.log('[PROVISION] Upserting role mappings in local SQLite users table...');
    upsertLocalUsers(USERS);

    console.log('[PROVISION] Upserting role mappings in Supabase users table...');
    await upsertSupabaseUsers(USERS);

    console.table(firebaseResults);
    const failed = firebaseResults.filter((r) => ['FAILED'].includes(r.status));
    if (failed.length) {
        throw new Error(`Provision completed with Firebase failures: ${failed.map((f) => f.email).join(', ')}`);
    }

    console.log('[PROVISION] Done.');
}

main().catch((e) => {
    console.error('[PROVISION] Error:', e.message);
    process.exit(1);
});
