const { Client, types } = require('pg');

// Align pg value types with better-sqlite3 ergonomics used by existing code.
types.setTypeParser(20, (v) => Number(v)); // int8
types.setTypeParser(21, (v) => Number(v)); // int2
types.setTypeParser(23, (v) => Number(v)); // int4
types.setTypeParser(700, (v) => Number(v)); // float4
types.setTypeParser(701, (v) => Number(v)); // float8
types.setTypeParser(1700, (v) => Number(v)); // numeric

function serializeError(error) {
    return {
        message: error && error.message ? String(error.message) : 'Unknown PostgreSQL error',
        stack: error && error.stack ? String(error.stack) : null
    };
}

function parseTableName(raw) {
    const value = String(raw || '').trim();
    if (!value) return { schema: 'public', table: '' };
    if (!value.includes('.')) return { schema: 'public', table: value };
    const [schema, table] = value.split('.', 2);
    return {
        schema: String(schema || 'public').replace(/^['"`]|['"`]$/g, ''),
        table: String(table || '').replace(/^['"`]|['"`]$/g, '')
    };
}

async function run() {
    let input = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) {
        input += chunk;
    }

    const payload = JSON.parse(input || '{}');
    const client = new Client({
        connectionString: payload.connectionString,
        ssl: { rejectUnauthorized: Boolean(payload.sslRejectUnauthorized) },
        family: Math.max(0, Number(process.env.PG_FAMILY || payload.family || 4)),
        keepAlive: true,
        connectionTimeoutMillis: Math.max(1000, Number(process.env.PG_CONNECT_TIMEOUT_MS || payload.connectionTimeoutMillis || 10000))
    });

    try {
        await client.connect();

        if (payload.type === 'table_info') {
            const parsed = parseTableName(payload.table);
            if (!parsed.table) {
                process.stdout.write(JSON.stringify({ ok: true, rows: [], rowCount: 0 }));
                return;
            }
            const res = await client.query(
                `SELECT
                    c.column_name as name,
                    c.data_type as type,
                    CASE WHEN c.is_nullable = 'NO' THEN 1 ELSE 0 END as notnull,
                    c.column_default as dflt_value,
                    CASE WHEN tc.constraint_type = 'PRIMARY KEY' THEN 1 ELSE 0 END as pk
                FROM information_schema.columns c
                LEFT JOIN information_schema.key_column_usage kcu
                  ON c.table_schema = kcu.table_schema
                 AND c.table_name = kcu.table_name
                 AND c.column_name = kcu.column_name
                LEFT JOIN information_schema.table_constraints tc
                  ON kcu.constraint_name = tc.constraint_name
                 AND kcu.table_schema = tc.table_schema
                 AND kcu.table_name = tc.table_name
                WHERE c.table_schema = $1
                  AND c.table_name = $2
                ORDER BY c.ordinal_position`,
                [parsed.schema, parsed.table]
            );
            process.stdout.write(JSON.stringify({
                ok: true,
                rows: res.rows || [],
                rowCount: Number(res.rowCount || 0)
            }));
            return;
        }

        if (payload.type !== 'query') {
            throw new Error(`Unsupported payload type: ${payload.type}`);
        }

        const res = await client.query(String(payload.sql || ''), Array.isArray(payload.params) ? payload.params : []);
        process.stdout.write(JSON.stringify({
            ok: true,
            rows: res.rows || [],
            rowCount: Number(res.rowCount || 0)
        }));
    } catch (error) {
        process.stdout.write(JSON.stringify({
            ok: false,
            error: serializeError(error)
        }));
        process.exitCode = 1;
    } finally {
        try {
            await client.end();
        } catch (_e) {
            // no-op
        }
    }
}

run();
