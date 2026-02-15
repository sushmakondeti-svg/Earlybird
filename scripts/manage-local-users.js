const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, '..', 'data', 'earlybird.db');
const db = new Database(dbPath);

const command = process.argv[2];
const email = process.argv[3];
const role = process.argv[4] || 'ADMIN';

console.log(`[Local DB] Path: ${dbPath}`);

if (command === 'list') {
    const users = db.prepare('SELECT * FROM users').all();
    console.table(users);
} else if (command === 'add') {
    if (!email) {
        console.error('Usage: node manage-local-users.js add <email> [role]');
        process.exit(1);
    }
    const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (existing) {
        console.log(`User ${email} exists. Updating role to ${role}...`);
        db.prepare('UPDATE users SET role = ?, active = 1 WHERE email = ?').run(role, email);
    } else {
        console.log(`Creating new user ${email} with role ${role}...`);
        db.prepare('INSERT INTO users (email, role, active) VALUES (?, ?, 1)').run(email, role);
    }
    console.log('Done.');
} else {
    console.log('Usage:');
    console.log('  node manage-local-users.js list');
    console.log('  node manage-local-users.js add <email> [role]');
}
