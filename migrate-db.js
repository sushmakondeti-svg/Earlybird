const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, 'data', 'local-db.json');
const BACKUP_PATH = path.join(__dirname, 'data', 'local-db.json.bak_' + Date.now());

console.log('Starting migration...');

// 1. Read DB
if (!fs.existsSync(DB_PATH)) {
    console.error('Database file not found!');
    process.exit(1);
}
const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));

// 2. Backup
console.log(`Backing up to ${BACKUP_PATH}...`);
fs.writeFileSync(BACKUP_PATH, JSON.stringify(db, null, 2));

// 3. Migrate changeRequests to requests
if (db.changeRequests && db.changeRequests.length > 0) {
    console.log(`Found ${db.changeRequests.length} changeRequests to migrate.`);
    db.requests = db.requests || [];

    db.changeRequests.forEach(r => {
        // Normalize fields
        const newReq = {
            ...r,
            requestId: r.requestId || r.reqId, // Use existing or map from reqId
            source: 'PORTAL', // Mark source
            migratedAt: new Date().toISOString()
        };
        delete newReq.reqId; // Remove old key if present

        // Avoid duplicates if possible (by ID)
        if (!db.requests.find(existing => existing.requestId === newReq.requestId)) {
            db.requests.push(newReq);
        }
    });
    console.log(`Merged into requests. Total requests: ${db.requests.length}`);
} else {
    console.log('No changeRequests found or empty.');
}

// 4. Remove old/invalid collections
if (db.changeRequests) {
    delete db.changeRequests;
    console.log('Removed changeRequests collection.');
}
if (db.undefined) {
    delete db.undefined;
    console.log('Removed undefined collection.');
}

// 5. Save
fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
console.log('Migration complete.');
