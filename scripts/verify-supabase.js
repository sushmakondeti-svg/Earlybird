const { Client } = require('pg');

const password = encodeURIComponent('9063261909@Rr');
const connectionString = `postgresql://postgres:${password}@db.vzcqcyqcalzuejkqnpcb.supabase.co:5432/postgres`;

console.log('Connecting to:', connectionString.replace(password, '*****'));

const client = new Client({
    connectionString,
    ssl: { rejectUnauthorized: false }
});

async function testConnection() {
    try {
        await client.connect();
        console.log('Connected successfully!');
        const res = await client.query('SELECT version()');
        console.log('Server version:', res.rows[0].version);
        await client.end();
    } catch (err) {
        console.error('Connection error:', err);
    }
}

testConnection();
