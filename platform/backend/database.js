const { spawnSync } = require('child_process');
const { Worker, MessageChannel, receiveMessageOnPort } = require('worker_threads');
const { Pool } = require('pg');
const path = require('path');
const fs = require('fs');

const USE_POSTGRES = process.env.USE_POSTGRES === 'true';
const POSTGRES_CONNECTION_STRING = process.env.DATABASE_URL;
const PG_FORCE_IPV4 = process.env.PG_FORCE_IPV4 !== '0';
const PG_SOCKET_FAMILY = PG_FORCE_IPV4 ? 4 : undefined;
const PG_QUERY_MAX_ATTEMPTS = Math.max(1, Number(process.env.PG_QUERY_MAX_ATTEMPTS || 3));
const PG_RETRY_BASE_DELAY_MS = Math.max(0, Number(process.env.PG_RETRY_BASE_DELAY_MS || 120));
const PG_RETRY_MAX_DELAY_MS = Math.max(PG_RETRY_BASE_DELAY_MS, Number(process.env.PG_RETRY_MAX_DELAY_MS || 1500));

let db; // SQLite instance
let Database; // Lazy-loaded better-sqlite3
let pgAsyncPool = null;
let currentPgTxId = null;
let pgPort = null;
let pgWorker = null;
let pgRequestSeq = 0;
let pgSavepointSeq = 0;
const pgInbox = new Map();
const pgSleep = new Int32Array(new SharedArrayBuffer(4));
const ENABLE_PG_WORKER = process.env.ENABLE_PG_WORKER === '1';

if (USE_POSTGRES) {
    console.log('[DB] Using PostgreSQL (Supabase)');
    if (!POSTGRES_CONNECTION_STRING) {
        throw new Error('[DB] USE_POSTGRES=true but DATABASE_URL is missing');
    }
    pgAsyncPool = new Pool({
        connectionString: POSTGRES_CONNECTION_STRING,
        ssl: { rejectUnauthorized: false },
        max: Math.max(1, Number(process.env.PG_POOL_MAX || 15)),
        idleTimeoutMillis: Math.max(1000, Number(process.env.PG_IDLE_TIMEOUT_MS || 30000)),
        connectionTimeoutMillis: Math.max(1000, Number(process.env.PG_CONNECT_TIMEOUT_MS || 10000)),
        query_timeout: Math.max(1000, Number(process.env.PG_QUERY_TIMEOUT_MS || 20000)),
        statement_timeout: Math.max(1000, Number(process.env.PG_STATEMENT_TIMEOUT_MS || 20000)),
        idle_in_transaction_session_timeout: Math.max(1000, Number(process.env.PG_IDLE_TX_TIMEOUT_MS || 60000)),
        keepAlive: true,
        ...(PG_SOCKET_FAMILY ? { family: PG_SOCKET_FAMILY } : {})
    });
    pgAsyncPool.on('error', (error) => {
        const code = String(error && error.code ? error.code : 'UNKNOWN');
        const message = String(error && error.message ? error.message : error);
        console.error(`[DB] PostgreSQL pool error (${code}): ${message}`);
    });
    if (ENABLE_PG_WORKER) {
        const channel = new MessageChannel();
        pgWorker = new Worker(path.join(__dirname, 'pg-sync-worker.js'), {
            workerData: {
                connectionString: POSTGRES_CONNECTION_STRING,
                sslRejectUnauthorized: false,
                family: PG_SOCKET_FAMILY,
                port: channel.port1
            },
            transferList: [channel.port1]
        });
        pgPort = channel.port2;
        pgPort.start();
        pgWorker.on('error', (e) => console.error('[DB] PG worker error:', e.message));
        pgWorker.on('exit', (code) => {
            if (code !== 0) console.error('[DB] PG worker exited unexpectedly:', code);
        });
    }
} else {
    Database = require('better-sqlite3');
    const resolvedDbPath = process.env.EARLYBIRD_DB_PATH
        ? path.resolve(process.env.EARLYBIRD_DB_PATH)
        : path.join(__dirname, '..', 'data', 'earlybird.db');

    // Ensure target DB directory exists
    const dbDir = path.dirname(resolvedDbPath);
    if (!fs.existsSync(dbDir)) {
        fs.mkdirSync(dbDir, { recursive: true });
    }

    const verboseLogger = process.env.EARLYBIRD_DB_VERBOSE === '1' ? console.log : undefined;
    db = verboseLogger
        ? new Database(resolvedDbPath, { verbose: verboseLogger })
        : new Database(resolvedDbPath);
    db.pragma('journal_mode = WAL');
}

function sleepMs(ms) {
    Atomics.wait(pgSleep, 0, 0, ms);
}

function sleepAsync(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetriablePgError(error) {
    const code = String(error && error.code ? error.code : '').toUpperCase();
    const message = String(error && error.message ? error.message : '');
    if ([
        'ECONNRESET',
        'EPIPE',
        'ETIMEDOUT',
        'ENETUNREACH',
        'EHOSTUNREACH',
        'ECONNREFUSED',
        'ECONNABORTED'
    ].includes(code)) {
        return true;
    }
    if ([
        '08000',
        '08001',
        '08003',
        '08004',
        '08006',
        '57P01',
        '57P02',
        '57P03'
    ].includes(code)) {
        return true;
    }
    return /Connection terminated unexpectedly|terminating connection|connection.*reset/i.test(message);
}

async function pgQueryWithRetry(client, sql, params = [], options = {}) {
    const allowRetry = options.allowRetry !== false;
    const maxAttempts = allowRetry ? PG_QUERY_MAX_ATTEMPTS : 1;
    let attempt = 0;
    while (true) {
        attempt += 1;
        try {
            return await client.query(sql, params);
        } catch (error) {
            if (!allowRetry || attempt >= maxAttempts || !isRetriablePgError(error)) {
                throw error;
            }
            const retryDelay = Math.min(PG_RETRY_BASE_DELAY_MS * (2 ** (attempt - 1)), PG_RETRY_MAX_DELAY_MS);
            const code = String(error && error.code ? error.code : 'UNKNOWN');
            const message = String(error && error.message ? error.message : error);
            console.warn(`[DB] Retrying PostgreSQL query after transient error (${code}): ${message}`);
            await sleepAsync(retryDelay);
        }
    }
}

function convertSqliteParamsToPg(sql) {
    let out = '';
    let idx = 1;
    let inSingle = false;
    let inDouble = false;

    for (let i = 0; i < sql.length; i += 1) {
        const ch = sql[i];

        if (ch === "'" && !inDouble) {
            const prev = sql[i - 1];
            if (prev !== '\\') inSingle = !inSingle;
            out += ch;
            continue;
        }
        if (ch === '"' && !inSingle) {
            const prev = sql[i - 1];
            if (prev !== '\\') inDouble = !inDouble;
            out += ch;
            continue;
        }

        if (ch === '?' && !inSingle && !inDouble) {
            out += `$${idx}`;
            idx += 1;
            continue;
        }

        out += ch;
    }

    return out;
}

function translateSqliteDateFns(sql) {
    let out = String(sql || '');

    out = out.replace(/datetime\(\s*'now'\s*,\s*'-'\s*\|\|\s*(\$\d+)\s*\|\|\s*'\s*minutes'\s*\)/ig, "(NOW() - (($1 || ' minutes')::interval))");
    out = out.replace(/datetime\(\s*'now'\s*,\s*'-'\s*\|\|\s*(\$\d+)\s*\|\|\s*'\s*day[s]?'\s*\)/ig, "(NOW() - (($1 || ' day')::interval))");
    out = out.replace(/datetime\(\s*'now'\s*,\s*'\+'\s*\|\|\s*(\$\d+)\s*\|\|\s*'\s*day[s]?'\s*\)/ig, "(NOW() + (($1 || ' day')::interval))");
    out = out.replace(/datetime\(\s*'now'\s*,\s*(\$\d+)\s*\)/ig, "(NOW() + (($1)::interval))");
    out = out.replace(/datetime\(\s*'now'\s*,\s*'([+-]?\d+)\s*day'\s*\)/ig, (m, d) => `(NOW() + INTERVAL '${String(d).replace(/^\+/, '')} day')`);
    out = out.replace(/datetime\(\s*'now'\s*,\s*'([+-]?\d+)\s*minutes?'\s*\)/ig, (m, d) => `(NOW() + INTERVAL '${String(d).replace(/^\+/, '')} minute')`);
    out = out.replace(/datetime\(\s*'now'\s*\)/ig, 'NOW()');

    out = out.replace(/date\(\s*'now'\s*,\s*'-'\s*\|\|\s*(\$\d+)\s*\|\|\s*'\s*day[s]?'\s*\)/ig, "(CURRENT_DATE - (($1 || ' day')::interval))::date");
    out = out.replace(/date\(\s*'now'\s*,\s*'\+'\s*\|\|\s*(\$\d+)\s*\|\|\s*'\s*day[s]?'\s*\)/ig, "(CURRENT_DATE + (($1 || ' day')::interval))::date");
    out = out.replace(/date\(\s*'now'\s*,\s*(\$\d+)\s*\)/ig, "(CURRENT_DATE + (($1)::interval))::date");
    out = out.replace(/date\(\s*'now'\s*,\s*'([+-]?\d+)\s*day'\s*\)/ig, (m, d) => `(CURRENT_DATE + INTERVAL '${String(d).replace(/^\+/, '')} day')::date`);
    out = out.replace(/date\(\s*'now'\s*\)/ig, 'CURRENT_DATE');

    out = out.replace(/julianday\(\s*'now'\s*\)\s*-\s*julianday\(\s*([^)]+?)\s*\)/ig, '(CURRENT_DATE - (($1)::date))');

    out = out.replace(/\bGROUP_CONCAT\s*\(/ig, 'STRING_AGG(');

    // Handle SQLite modifiers like date(col, '+2 day')
    out = out.replace(/date\(\s*([^,()]+?)\s*,\s*'([+-]?\d+)\s*day[s]?'\s*\)/ig, (m, expr, d) => {
        const days = String(d).replace(/^\+/, '');
        return `(((${expr})::timestamp + INTERVAL '${days} day')::date)`;
    });
    out = out.replace(/datetime\(\s*([^,()]+?)\s*,\s*'([+-]?\d+)\s*day[s]?'\s*\)/ig, (m, expr, d) => {
        const days = String(d).replace(/^\+/, '');
        return `((${expr})::timestamp + INTERVAL '${days} day')`;
    });

    // Only translate single-argument forms; multi-arg forms are handled above.
    out = out.replace(/\bdatetime\(\s*([^),]+?)\s*\)/ig, '(($1)::timestamp)');
    out = out.replace(/\bdate\(\s*([^),]+?)\s*\)/ig, '(($1)::date)');

    // Handle SQLite datetime checks
    out = out.replace(/strftime\('%Y-%m-%d', 'now'\)/ig, 'CURRENT_DATE');
    out = out.replace(/strftime\('%Y-%m', 'now'\)/ig, "to_char(CURRENT_DATE, 'YYYY-MM')");

    // SQLite tolerates "", PostgreSQL treats it as an identifier. Convert empty-string literal safely.
    out = out.replace(/""/g, "''");

    return out;
}

function preserveCamelCaseAliases(sql) {
    // PostgreSQL lowercases unquoted aliases. Wrap camelCase aliases in double quotes
    // so API payload keys stay consistent with existing frontend expectations.
    return String(sql || '').replace(/\bas\s+([A-Za-z_][A-Za-z0-9_]*)\b/ig, (full, alias) => {
        // Only quote true camelCase/PascalCase aliases; avoid SQL type names like TEXT/INTEGER.
        if (!/[A-Z]/.test(alias) || !/[a-z]/.test(alias)) return full;
        return full.replace(alias, `"${alias}"`);
    });
}

function normalizePgSql(sql) {
    const raw = String(sql || '').trim();
    const upper = raw.toUpperCase();

    if (
        upper.startsWith('PRAGMA ')
        || upper.startsWith('ATTACH DATABASE ')
        || upper.startsWith('DETACH DATABASE ')
    ) {
        return raw;
    }

    const withParams = convertSqliteParamsToPg(raw);
    let normalized = translateSqliteDateFns(withParams);
    normalized = preserveCamelCaseAliases(normalized);

    // Systemic fix for boolean columns (PostgreSQL requires true/false, SQLite uses 1/0)
    // This handle the common 'active = 1' and 'active = 0' patterns
    normalized = normalized.replace(/\bactive\s*=\s*1\b/ig, 'active = true');
    normalized = normalized.replace(/\bactive\s*=\s*0\b/ig, 'active = false');

    return normalized;
}

function parseInsertTableToken(sql) {
    const match = String(sql || '').match(/^\s*INSERT\s+INTO\s+([A-Za-z0-9_."`]+)/i);
    if (!match) return null;
    const raw = String(match[1] || '').trim();
    if (!raw) return null;
    const token = raw.split('(')[0].trim().replace(/`/g, '"');
    return token || null;
}

function normalizeTableToken(token) {
    const parts = String(token || '')
        .split('.')
        .map((p) => String(p || '').trim())
        .filter(Boolean)
        .map((p) => p.replace(/^"+|"+$/g, ''));
    if (!parts.length || parts.length > 2) return null;
    const quote = (v) => `"${String(v).replace(/"/g, '""')}"`;
    if (parts.length === 1) {
        return {
            regclass: parts[0],
            quoted: quote(parts[0])
        };
    }
    return {
        regclass: `${parts[0]}.${parts[1]}`,
        quoted: `${quote(parts[0])}.${quote(parts[1])}`
    };
}

async function repairPostgresIdSequence(client, tableToken) {
    const normalized = normalizeTableToken(tableToken);
    if (!normalized) return false;

    const seqRes = await client.query(
        "SELECT pg_get_serial_sequence($1, 'id') as seq",
        [normalized.regclass]
    );
    const seqName = seqRes?.rows?.[0]?.seq || null;
    if (!seqName) return false;

    await client.query(
        `SELECT setval($1::regclass, COALESCE((SELECT MAX(id) FROM ${normalized.quoted}), 1), true)`,
        [seqName]
    );
    return true;
}

function parsePragmaTableInfo(sql) {
    const match = String(sql || '').trim().match(/^PRAGMA\s+((\w+)\.)?table_info\(([^)]+)\)$/i);
    if (!match) return null;

    const pragmaSchema = String(match[2] || '').toLowerCase();
    const rawTable = String(match[3] || '').trim().replace(/^['"`]|['"`]$/g, '');
    if (!rawTable) return null;

    if (pragmaSchema && pragmaSchema !== 'main' && pragmaSchema !== 'public') {
        return { unsupportedSchema: true };
    }

    return { table: rawTable };
}

function callPgSync(message) {
    if (pgPort) {
        try {
            return callPgWorkerSync(message);
        } catch (e) {
            console.warn('[DB] PG worker path failed, falling back to subprocess:', e.message);
        }
    }
    return callPgSubprocessSync(message);
}

function callPgWorkerSync(message) {
    const id = ++pgRequestSeq;
    pgPort.postMessage({ id, ...message });

    const timeoutMs = Number(process.env.PG_SYNC_TIMEOUT_MS || 120000);
    const started = Date.now();

    if (pgInbox.has(id)) {
        const msg = pgInbox.get(id);
        pgInbox.delete(id);
        return parsePgResponse(msg);
    }

    while (Date.now() - started <= timeoutMs) {
        const packet = receiveMessageOnPort(pgPort);
        if (packet && packet.message) {
            const msg = packet.message;
            if (msg.id === id) return parsePgResponse(msg);
            pgInbox.set(msg.id, msg);
            continue;
        }
        sleepMs(5);
    }
    throw new Error(`timeout waiting for worker response id=${id}`);
}

function callPgSubprocessSync(message) {
    const payload = {
        ...message,
        connectionString: POSTGRES_CONNECTION_STRING,
        sslRejectUnauthorized: false,
        family: PG_SOCKET_FAMILY
    };
    const scriptPath = path.join(__dirname, 'pg-sync-query.js');
    const result = spawnSync(process.execPath, [scriptPath], {
        input: JSON.stringify(payload),
        encoding: 'utf8',
        maxBuffer: 10 * 1024 * 1024,
        timeout: Number(process.env.PG_SYNC_TIMEOUT_MS || 120000)
    });

    if (result.error) {
        throw result.error;
    }
    if (result.status !== 0) {
        const stderr = String(result.stderr || '').trim();
        const stdout = String(result.stdout || '').trim();
        console.error('[DB-SYNC] Subprocess failed. status:', result.status, 'stderr:', stderr, 'stdout:', stdout.slice(0, 200));
        throw new Error(stderr || stdout || '[DB] PostgreSQL sync query process failed');
    }

    let response = null;
    try {
        response = JSON.parse(String(result.stdout || '{}'));
    } catch (_error) {
        throw new Error('[DB] PostgreSQL sync query returned invalid JSON');
    }
    return parsePgResponse(response);
}

function parsePgResponse(response) {
    if (!response.ok) {
        const err = new Error(response.error?.message || '[DB] PostgreSQL query failed');
        if (response.error?.stack) {
            err.stack = response.error.stack;
        }
        throw err;
    }

    return response;
}

function ensureRunSqlReturningId(sql) {
    const trimmed = String(sql || '').trim();
    if (!/^INSERT\s+INTO\s+/i.test(trimmed)) return trimmed;
    if (/\bRETURNING\b/i.test(trimmed)) return trimmed;
    const tableToken = parseInsertTableToken(trimmed);
    const tableName = String(tableToken || '')
        .toLowerCase()
        .replace(/"/g, '')
        .split('.')
        .pop();
    // Some tables (e.g. config) are keyed by non-id primary keys.
    // Appending RETURNING id breaks those inserts in PostgreSQL.
    if (tableName === 'config') return trimmed;
    return `${trimmed} RETURNING id`;
}

function nextPgSavepointName() {
    pgSavepointSeq += 1;
    return `sp_run_${pgSavepointSeq}`;
}

async function executePgAsync({ sql, params = [], txClient = null }) {
    const normalizedSql = normalizePgSql(sql);
    const client = txClient || pgAsyncPool;
    const result = await pgQueryWithRetry(client, normalizedSql, params, {
        allowRetry: !txClient
    });
    return result;
}

function sqlitePrepareSafe(sql) {
    return db['prepare'](String(sql || ''));
}

function runWithPgTransaction(fn, args) {
    if (currentPgTxId) {
        return fn(...args);
    }
    const txId = `tx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    currentPgTxId = txId;
    callPgSync({ type: 'begin', txId });
    try {
        const out = fn(...args);
        callPgSync({ type: 'commit', txId });
        return out;
    } catch (error) {
        try {
            callPgSync({ type: 'rollback', txId });
        } catch (rollbackError) {
            console.error('[DB] rollback failed:', rollbackError.message);
        }
        throw error;
    } finally {
        currentPgTxId = null;
    }
}

// Wrapper to standardise queries between SQLite and Postgres
const DB = {
    prepare(sql) {
        if (USE_POSTGRES) {
            const sqlText = String(sql || '');
            const pragmaTableInfo = parsePragmaTableInfo(sqlText);
            const normalizedSql = normalizePgSql(sqlText);

            return {
                get: (...params) => {
                    if (pragmaTableInfo) {
                        if (pragmaTableInfo.unsupportedSchema) return undefined;
                        const result = callPgSync({
                            type: 'table_info',
                            table: pragmaTableInfo.table
                        });
                        return result.rows[0];
                    }
                    if (/^PRAGMA\s+/i.test(normalizedSql)) return undefined;
                    const result = callPgSync({
                        type: 'query',
                        mode: 'get',
                        sql: normalizedSql,
                        params,
                        txId: currentPgTxId
                    });
                    return result.rows[0];
                },
                all: (...params) => {
                    if (pragmaTableInfo) {
                        if (pragmaTableInfo.unsupportedSchema) return [];
                        const result = callPgSync({
                            type: 'table_info',
                            table: pragmaTableInfo.table
                        });
                        return result.rows || [];
                    }
                    if (/^PRAGMA\s+/i.test(normalizedSql)) return [];
                    const result = callPgSync({
                        type: 'query',
                        mode: 'all',
                        sql: normalizedSql,
                        params,
                        txId: currentPgTxId
                    });
                    return result.rows || [];
                },
                run: (...params) => {
                    if (/^PRAGMA\s+/i.test(normalizedSql)) return { changes: 0, lastInsertRowid: null };
                    const runSql = ensureRunSqlReturningId(normalizedSql);
                    const result = callPgSync({
                        type: 'query',
                        mode: 'run',
                        sql: runSql,
                        params,
                        txId: currentPgTxId
                    });
                    const lastInsertRowid =
                        result.rows && result.rows[0] && typeof result.rows[0].id !== 'undefined'
                            ? result.rows[0].id
                            : null;
                    return { changes: Number(result.rowCount || 0), lastInsertRowid };
                }
            };
        } else {
            return sqlitePrepareSafe(sql);
        }
    },
    exec(sql) {
        if (USE_POSTGRES) {
            const rawSql = String(sql || '').trim();
            const upper = rawSql.toUpperCase();
            if (
                upper.startsWith('PRAGMA ')
                || upper.startsWith('ATTACH DATABASE ')
                || upper.startsWith('DETACH DATABASE ')
            ) {
                return;
            }
            const normalizedSql = normalizePgSql(rawSql);
            callPgSync({
                type: 'query',
                mode: 'run',
                sql: normalizedSql,
                params: [],
                txId: currentPgTxId
            });
            return;
        } else {
            return db.exec(sql);
        }
    },
    pragma(sql) {
        if (!USE_POSTGRES) return db.pragma(sql);
    },
    transaction(fn) {
        if (USE_POSTGRES) {
            return (...args) => runWithPgTransaction(fn, args);
        }
        return db.transaction(fn);
    },
    async getAsync(sql, params = [], tx = null) {
        const text = String(sql || '');
        const pragmaTableInfo = parsePragmaTableInfo(text);
        if (USE_POSTGRES) {
            if (pragmaTableInfo) {
                if (pragmaTableInfo.unsupportedSchema) return undefined;
                const res = await executePgAsync({
                    sql: `
                        SELECT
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
                        WHERE c.table_schema = 'public'
                          AND c.table_name = $1
                        ORDER BY c.ordinal_position
                    `,
                    params: [pragmaTableInfo.table],
                    txClient: tx
                });
                return res.rows[0];
            }
            if (/^PRAGMA\s+/i.test(text)) return undefined;
            const res = await executePgAsync({ sql: text, params, txClient: tx });
            return res.rows[0];
        }
        return sqlitePrepareSafe(text).get(...params);
    },
    async allAsync(sql, params = [], tx = null) {
        const text = String(sql || '');
        const pragmaTableInfo = parsePragmaTableInfo(text);
        if (USE_POSTGRES) {
            if (pragmaTableInfo) {
                if (pragmaTableInfo.unsupportedSchema) return [];
                const res = await executePgAsync({
                    sql: `
                        SELECT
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
                        WHERE c.table_schema = 'public'
                          AND c.table_name = $1
                        ORDER BY c.ordinal_position
                    `,
                    params: [pragmaTableInfo.table],
                    txClient: tx
                });
                return res.rows || [];
            }
            if (/^PRAGMA\s+/i.test(text)) return [];
            const res = await executePgAsync({ sql: text, params, txClient: tx });
            return res.rows || [];
        }
        return sqlitePrepareSafe(text).all(...params);
    },
    async runAsync(sql, params = [], tx = null) {
        const text = String(sql || '');
        if (USE_POSTGRES) {
            if (/^PRAGMA\s+/i.test(text)) {
                return { changes: 0, lastInsertRowid: null };
            }
            const runSql = ensureRunSqlReturningId(normalizePgSql(text));
            const client = tx || pgAsyncPool;
            const savepointName = tx ? nextPgSavepointName() : null;
            const releaseSavepoint = async () => {
                if (savepointName) {
                    await client.query(`RELEASE SAVEPOINT ${savepointName}`);
                }
            };
            const rollbackToSavepoint = async () => {
                if (!savepointName) return;
                await client.query(`ROLLBACK TO SAVEPOINT ${savepointName}`);
            };

            let res;
            if (savepointName) {
                await client.query(`SAVEPOINT ${savepointName}`);
            }
            try {
                res = await pgQueryWithRetry(client, runSql, params, {
                    allowRetry: !tx
                });
                await releaseSavepoint();
            } catch (e) {
                // In transaction mode, any SQL error aborts the transaction state.
                // Roll back to savepoint first so sequence repair/retry can run.
                try {
                    await rollbackToSavepoint();
                } catch (_spErr) {
                    console.error('[DB] Failed to rollback to savepoint:', _spErr.message);
                }

                const isPkConflict = String(e?.code || '') === '23505'
                    && /_pkey$/i.test(String(e?.constraint || ''));
                const tableToken = parseInsertTableToken(runSql);
                if (!isPkConflict || !tableToken) throw e;

                try {
                    const repaired = await repairPostgresIdSequence(client, tableToken);
                    if (!repaired) throw e;
                    res = await pgQueryWithRetry(client, runSql, params, {
                        allowRetry: !tx
                    });
                    await releaseSavepoint();
                } catch (_repairErr) {
                    throw e;
                }
            }
            const lastInsertRowid = res.rows && res.rows[0] && typeof res.rows[0].id !== 'undefined'
                ? res.rows[0].id
                : null;
            return { changes: Number(res.rowCount || 0), lastInsertRowid };
        }
        const info = sqlitePrepareSafe(text).run(...params);
        return { changes: Number(info.changes || 0), lastInsertRowid: info.lastInsertRowid ?? null };
    },
    async transactionAsync(fn) {
        if (!USE_POSTGRES) {
            return fn(null);
        }
        const client = await pgAsyncPool.connect();
        try {
            await client.query('BEGIN');
            const out = await fn(client);
            await client.query('COMMIT');
            return out;
        } catch (e) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackErr) {
                console.error('[DB] Failed to rollback transaction:', rollbackErr.message);
            }
            throw e;
        } finally {
            client.release();
        }
    }
};

function columnExists(table, column) {
    const cols = sqlitePrepareSafe(`PRAGMA table_info(${table})`).all();
    return cols.some(c => c.name === column);
}

function ensureColumn(table, column, typeDef) {
    if (!columnExists(table, column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${typeDef}`);
    }
}

/**
 * Initialize Schema
 */
function initDb() {
    if (USE_POSTGRES) {
        // PostgreSQL mode uses an external managed schema.
        // Skip SQLite bootstrap SQL to avoid startup crashes.
        console.log('[DB] PostgreSQL mode: skipping SQLite initDb bootstrap');
        return;
    }

    db.pragma('foreign_keys = ON');

    db.exec(`
        CREATE TABLE IF NOT EXISTS areas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            area_id TEXT UNIQUE NOT NULL,
            name TEXT,
            shifts TEXT
        );

        CREATE TABLE IF NOT EXISTS products (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            product_id TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            unit TEXT,
            price REAL DEFAULT 0,
            status TEXT DEFAULT 'ACTIVE',
            category TEXT
        );

        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            uid TEXT UNIQUE,
            email TEXT UNIQUE NOT NULL,
            role TEXT DEFAULT 'CUSTOMER',
            active BOOLEAN DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS user_areas (
            user_id INTEGER,
            area_id INTEGER,
            PRIMARY KEY (user_id, area_id),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (area_id) REFERENCES areas(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS customers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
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
            prev_balance REAL DEFAULT 0,
            lat REAL,
            lng REAL,
            house_photo_url TEXT,
            email TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (area_id) REFERENCES areas(id),
            FOREIGN KEY (delivery_user_id) REFERENCES users(id)
        );

        CREATE TABLE IF NOT EXISTS customer_preferences (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            customer_id INTEGER UNIQUE NOT NULL,
            family_size INTEGER,
            diet_type TEXT,
            allergies_json TEXT,
            taste_notes TEXT,
            preferred_shift TEXT,
            preferred_products_json TEXT,
            contact_numbers_json TEXT,
            updated_by TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS subscriptions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sub_id TEXT UNIQUE NOT NULL,
            customer_id INTEGER NOT NULL,
            product_id INTEGER NOT NULL,
            default_qty REAL DEFAULT 1,
            schedule_type TEXT DEFAULT 'DAILY',
            schedule_json TEXT,
            shift TEXT DEFAULT 'MORNING',
            status TEXT DEFAULT 'ACTIVE',
            start_date DATE,
            price REAL,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
            FOREIGN KEY (product_id) REFERENCES products(id)
        );

        CREATE TABLE IF NOT EXISTS deliveries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sub_id INTEGER NOT NULL,
            date DATE NOT NULL,
            qty REAL DEFAULT 0,
            status TEXT DEFAULT 'PENDING',
            notes TEXT,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (sub_id) REFERENCES subscriptions(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS calendar_overrides (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sub_id INTEGER NOT NULL,
            date DATE NOT NULL,
            action TEXT NOT NULL, -- SKIP, PAUSE, QTY_CHANGE
            new_qty REAL,
            reason TEXT,
            FOREIGN KEY (sub_id) REFERENCES subscriptions(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS payments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            customer_id INTEGER NOT NULL,
            amount REAL NOT NULL,
            date DATETIME DEFAULT CURRENT_TIMESTAMP,
            method TEXT,
            notes TEXT,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS bills (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            customer_id INTEGER NOT NULL,
            month TEXT NOT NULL, -- YYYY-MM
            total_qty REAL DEFAULT 0,
            amount REAL DEFAULT 0,
            paid_amount REAL DEFAULT 0,
            balance REAL DEFAULT 0,
            status TEXT DEFAULT 'UNPAID',
            generated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS config (
            key TEXT PRIMARY KEY,
            value TEXT,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            request_id TEXT UNIQUE,
            customer_id INTEGER,
            type TEXT,
            details TEXT,
            status TEXT DEFAULT 'PENDING',
            created_by TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS change_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            request_id TEXT UNIQUE,
            customer_id INTEGER,
            type TEXT,
            effective_date DATE,
            details TEXT,
            status TEXT DEFAULT 'PENDING',
            created_by TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS alerts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            alert_id TEXT UNIQUE,
            type TEXT,
            category TEXT,
            customer_id INTEGER,
            data_json TEXT,
            status TEXT DEFAULT 'UNREAD',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            read_at DATETIME,
            dismissed_at DATETIME,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS duty_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            log_id TEXT UNIQUE,
            user_email TEXT,
            type TEXT, -- START/END
            date DATE,
            timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS tracking_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            track_id TEXT UNIQUE,
            driver_id TEXT,
            lat REAL,
            lng REAL,
            timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS suppliers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            supplier_id TEXT UNIQUE,
            name TEXT NOT NULL,
            mobile TEXT,
            address TEXT,
            status TEXT DEFAULT 'ACTIVE',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS supply_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            log_id TEXT UNIQUE,
            supplier_id INTEGER NOT NULL,
            date DATE NOT NULL,
            product_id INTEGER,
            qty REAL DEFAULT 0,
            cost REAL DEFAULT 0,
            rate REAL DEFAULT 0,
            amount REAL DEFAULT 0,
            batch_no TEXT,
            quality TEXT DEFAULT 'GOOD',
            notes TEXT,
            received_by TEXT,
            timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE CASCADE,
            FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS supplier_payments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            payment_id TEXT UNIQUE,
            supplier_id INTEGER NOT NULL,
            amount REAL DEFAULT 0,
            date DATE NOT NULL,
            mode TEXT DEFAULT 'CASH',
            notes TEXT,
            created_by TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS saved_routes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            route_id TEXT UNIQUE,
            date DATE,
            shift TEXT,
            area_id INTEGER,
            route_json TEXT,
            saved_by TEXT,
            saved_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (area_id) REFERENCES areas(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS area_assignments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            area_id INTEGER NOT NULL,
            user_id INTEGER NOT NULL,
            assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(area_id),
            FOREIGN KEY (area_id) REFERENCES areas(id) ON DELETE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS subscription_delivery_assignments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            subscription_id INTEGER NOT NULL UNIQUE,
            delivery_user_id INTEGER NOT NULL,
            assigned_by TEXT,
            assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE,
            FOREIGN KEY (delivery_user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS delivery_assignment_overrides (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            subscription_id INTEGER NOT NULL,
            date DATE NOT NULL,
            delivery_user_id INTEGER NOT NULL,
            assigned_by TEXT,
            assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(subscription_id, date),
            FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE,
            FOREIGN KEY (delivery_user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS area_product_delivery_assignments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            area_id INTEGER NOT NULL,
            product_id INTEGER NOT NULL,
            delivery_user_id INTEGER NOT NULL,
            assigned_by TEXT,
            assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(area_id, product_id),
            FOREIGN KEY (area_id) REFERENCES areas(id) ON DELETE CASCADE,
            FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
            FOREIGN KEY (delivery_user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS sub_areas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sub_area_id TEXT UNIQUE NOT NULL,
            area_id INTEGER NOT NULL,
            name TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (area_id) REFERENCES areas(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS subscription_templates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            template_id TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            description TEXT,
            product_id INTEGER,
            product_ref TEXT,
            qty REAL DEFAULT 1,
            pattern TEXT DEFAULT 'DAILY',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS subscription_template_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            template_pk INTEGER NOT NULL,
            product_id INTEGER,
            product_ref TEXT,
            default_qty REAL DEFAULT 1,
            shift TEXT DEFAULT 'MORNING',
            pattern TEXT DEFAULT 'DAILY',
            sort_order INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (template_pk) REFERENCES subscription_templates(id) ON DELETE CASCADE,
            FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS whatsapp_templates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            template_id TEXT UNIQUE,
            name TEXT,
            category TEXT,
            language TEXT,
            body TEXT,
            status TEXT DEFAULT 'PENDING',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS whatsapp_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            message_id TEXT UNIQUE,
            phone TEXT,
            type TEXT, -- TEXT/MEDIA/TEMPLATE
            payload_json TEXT,
            status TEXT DEFAULT 'SENT',
            sent_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS import_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            import_id TEXT UNIQUE,
            entity_type TEXT,
            source TEXT,
            fingerprint TEXT,
            row_count INTEGER DEFAULT 0,
            status TEXT DEFAULT 'COMPLETED',
            details_json TEXT,
            committed_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS reconciliation_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            import_id TEXT UNIQUE,
            month TEXT,
            status TEXT DEFAULT 'PENDING',
            summary_json TEXT,
            created_by TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS reconciliation_matches (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            recon_id TEXT UNIQUE,
            import_id TEXT,
            row_index INTEGER,
            txn_date DATE,
            ref TEXT,
            note TEXT,
            amount REAL DEFAULT 0,
            customer_id INTEGER,
            match_type TEXT,
            confidence REAL DEFAULT 0,
            status TEXT DEFAULT 'UNMATCHED',
            payment_id INTEGER,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
            FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS smart_import_pending (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            pending_id TEXT UNIQUE,
            entity_type TEXT NOT NULL,
            entity_name TEXT,
            payload_json TEXT,
            status TEXT DEFAULT 'PENDING_REVIEW',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS smart_import_resolutions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            resolution_id TEXT UNIQUE,
            row_index INTEGER,
            resolution_json TEXT,
            created_by TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS whatsapp_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_id TEXT UNIQUE,
            payload_json TEXT,
            status TEXT DEFAULT 'PENDING',
            retries INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS billing_snapshots (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            month TEXT NOT NULL,
            customer_id INTEGER NOT NULL,
            snapshot_json TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS backups (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            backup_id TEXT UNIQUE,
            label TEXT,
            filename TEXT,
            size INTEGER DEFAULT 0,
            type TEXT DEFAULT 'MANUAL',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS error_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            error_id TEXT UNIQUE,
            severity TEXT DEFAULT 'MEDIUM',
            message TEXT,
            details_json TEXT,
            timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS portal_orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id TEXT UNIQUE NOT NULL,
            customer_id INTEGER NOT NULL,
            status TEXT DEFAULT 'PENDING',
            payload_json TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS audit_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            audit_id TEXT UNIQUE,
            user_email TEXT,
            user_role TEXT,
            method TEXT,
            path TEXT,
            correlation_id TEXT,
            entity TEXT,
            entity_id TEXT,
            payload_json TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS scheduler_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            run_id TEXT UNIQUE,
            job_name TEXT NOT NULL,
            source TEXT,
            status TEXT NOT NULL,
            started_at DATETIME NOT NULL,
            finished_at DATETIME,
            duration_ms INTEGER,
            error_message TEXT,
            result_json TEXT
        );

        CREATE TABLE IF NOT EXISTS journal_entries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entry_id TEXT UNIQUE,
            tenant_id TEXT DEFAULT 'CITY_DEFAULT',
            reference TEXT UNIQUE,
            tx_date DATE NOT NULL,
            description TEXT,
            source TEXT,
            metadata_json TEXT,
            created_by TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS journal_lines (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entry_pk INTEGER NOT NULL,
            account_code TEXT NOT NULL,
            account_name TEXT,
            debit REAL DEFAULT 0,
            credit REAL DEFAULT 0,
            customer_id INTEGER,
            entity_type TEXT,
            entity_id TEXT,
            FOREIGN KEY (entry_pk) REFERENCES journal_entries(id) ON DELETE CASCADE,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS outbox_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_id TEXT UNIQUE,
            tenant_id TEXT DEFAULT 'CITY_DEFAULT',
            event_type TEXT NOT NULL,
            aggregate_type TEXT,
            aggregate_id TEXT,
            payload_json TEXT NOT NULL,
            status TEXT DEFAULT 'PENDING',
            attempts INTEGER DEFAULT 0,
            next_attempt_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            last_error TEXT,
            worker_id TEXT,
            claimed_at DATETIME,
            processed_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS dead_letter_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source_event_id INTEGER,
            event_id TEXT,
            tenant_id TEXT DEFAULT 'CITY_DEFAULT',
            event_type TEXT NOT NULL,
            aggregate_type TEXT,
            aggregate_id TEXT,
            payload_json TEXT NOT NULL,
            attempts INTEGER DEFAULT 0,
            last_error TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS saga_instances (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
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
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            completed_at DATETIME
        );

        CREATE TABLE IF NOT EXISTS support_tickets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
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
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            closed_at DATETIME,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS bot_commands (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            command_id TEXT UNIQUE,
            target_bot_id TEXT,
            type TEXT NOT NULL,
            payload_json TEXT,
            status TEXT DEFAULT 'PENDING',
            created_by TEXT,
            ack_by TEXT,
            ack_at DATETIME,
            ack_note TEXT,
            result_json TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS bot_approval_patterns (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            pattern_id TEXT UNIQUE,
            scope TEXT DEFAULT 'GLOBAL',
            request_type TEXT DEFAULT 'GENERAL',
            matcher_json TEXT,
            action_json TEXT,
            active BOOLEAN DEFAULT TRUE,
            created_by TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS bot_leads (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            lead_id TEXT UNIQUE,
            name TEXT,
            mobile TEXT,
            area_id TEXT,
            source TEXT DEFAULT 'BOT',
            payload_json TEXT,
            status TEXT DEFAULT 'NEW',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS bot_idempotency_keys (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            idempotency_key TEXT UNIQUE,
            route_key TEXT NOT NULL,
            response_json TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS customer_payment_intents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            intent_id TEXT UNIQUE,
            tenant_id TEXT DEFAULT 'CITY_DEFAULT',
            customer_id INTEGER NOT NULL,
            month TEXT,
            amount REAL NOT NULL,
            currency TEXT DEFAULT 'INR',
            provider TEXT DEFAULT 'UPI',
            status TEXT DEFAULT 'CREATED',
            metadata_json TEXT,
            created_by TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS autopay_mandates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            mandate_id TEXT UNIQUE,
            tenant_id TEXT DEFAULT 'CITY_DEFAULT',
            customer_id INTEGER NOT NULL,
            provider TEXT NOT NULL,
            vpa TEXT,
            max_amount REAL DEFAULT 0,
            frequency TEXT DEFAULT 'MONTHLY',
            status TEXT DEFAULT 'PENDING',
            start_date DATE,
            end_date DATE,
            last_charge_at DATETIME,
            last_charge_status TEXT,
            metadata_json TEXT,
            created_by TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            activated_at DATETIME,
            revoked_at DATETIME,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS payment_webhook_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            external_event_id TEXT UNIQUE,
            tenant_id TEXT DEFAULT 'CITY_DEFAULT',
            provider TEXT,
            event_type TEXT,
            signature TEXT,
            payload_json TEXT,
            status TEXT DEFAULT 'RECEIVED',
            processing_error TEXT,
            processed_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS route_progress_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            progress_id TEXT UNIQUE,
            tenant_id TEXT DEFAULT 'CITY_DEFAULT',
            customer_id INTEGER,
            delivery_id INTEGER,
            driver_email TEXT,
            progress_status TEXT,
            eta_minutes INTEGER,
            note TEXT,
            lat REAL,
            lng REAL,
            event_time DATETIME DEFAULT CURRENT_TIMESTAMP,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
            FOREIGN KEY (delivery_id) REFERENCES deliveries(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS customer_notifications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            notification_id TEXT UNIQUE,
            tenant_id TEXT DEFAULT 'CITY_DEFAULT',
            customer_id INTEGER NOT NULL,
            type TEXT,
            title TEXT,
            message TEXT,
            payload_json TEXT,
            status TEXT DEFAULT 'UNREAD',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            read_at DATETIME,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS voice_search_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_id TEXT UNIQUE,
            tenant_id TEXT DEFAULT 'CITY_DEFAULT',
            customer_id INTEGER,
            query TEXT,
            match_count INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS ocr_order_ingestions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ingestion_id TEXT UNIQUE,
            tenant_id TEXT DEFAULT 'CITY_DEFAULT',
            customer_id INTEGER,
            raw_text TEXT,
            parsed_json TEXT,
            status TEXT DEFAULT 'PARSED',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
        );

        -- Bot integration: singleton row tracking WhatsApp bot runtime status
        CREATE TABLE IF NOT EXISTS bot_state (
            id TEXT PRIMARY KEY DEFAULT 'singleton',
            whatsapp_status TEXT NOT NULL DEFAULT 'DISCONNECTED'
                CHECK(whatsapp_status IN ('CONNECTED','DISCONNECTED','AUTHENTICATING','QR_REQUIRED','ERROR')),
            connected_at TEXT,
            current_qr TEXT,
            last_message_at TEXT,
            updated_at TEXT NOT NULL DEFAULT (datetime('now','utc'))
        );
        INSERT OR IGNORE INTO bot_state (id) VALUES ('singleton');

        -- Bot integration: WhatsApp group metadata synced from bot
        CREATE TABLE IF NOT EXISTS whatsapp_groups (
            group_id TEXT PRIMARY KEY,
            group_name TEXT,
            purpose TEXT CHECK(purpose IN ('NEW_LEADS','ANNOUNCEMENTS','INTERNAL','IGNORE')),
            auto_capture_leads INTEGER DEFAULT 0,
            is_active INTEGER DEFAULT 1,
            rule_tag TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now','utc')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now','utc'))
        );

        -- Performance Indexes
        CREATE INDEX IF NOT EXISTS idx_customers_mobile ON customers(mobile);
        CREATE INDEX IF NOT EXISTS idx_customers_area ON customers(area_id);
        CREATE INDEX IF NOT EXISTS idx_customers_status ON customers(status);
        CREATE INDEX IF NOT EXISTS idx_customers_area_status ON customers(area_id, status);
        CREATE INDEX IF NOT EXISTS idx_customer_preferences_customer ON customer_preferences(customer_id);
        CREATE INDEX IF NOT EXISTS idx_subscriptions_customer_status ON subscriptions(customer_id, status);
        CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status);
        CREATE INDEX IF NOT EXISTS idx_subscriptions_shift ON subscriptions(shift);
        CREATE INDEX IF NOT EXISTS idx_deliveries_date ON deliveries(date);
        CREATE INDEX IF NOT EXISTS idx_deliveries_status_date ON deliveries(status, date);
        CREATE INDEX IF NOT EXISTS idx_deliveries_sub ON deliveries(sub_id);
        CREATE INDEX IF NOT EXISTS idx_overrides_date ON calendar_overrides(date);
        CREATE INDEX IF NOT EXISTS idx_payments_customer_date ON payments(customer_id, date);
        CREATE INDEX IF NOT EXISTS idx_bills_customer_month ON bills(customer_id, month);
        CREATE INDEX IF NOT EXISTS idx_bills_month_status ON bills(month, status);
        CREATE INDEX IF NOT EXISTS idx_alerts_status_created ON alerts(status, created_at);
        CREATE INDEX IF NOT EXISTS idx_alerts_customer ON alerts(customer_id);
        CREATE INDEX IF NOT EXISTS idx_tracking_driver_time ON tracking_logs(driver_id, timestamp);
        CREATE INDEX IF NOT EXISTS idx_supply_logs_date ON supply_logs(date);
        CREATE INDEX IF NOT EXISTS idx_supply_logs_supplier_date ON supply_logs(supplier_id, date);
        CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier_date ON supplier_payments(supplier_id, date);
        CREATE INDEX IF NOT EXISTS idx_requests_status_created ON requests(status, created_at);
        CREATE INDEX IF NOT EXISTS idx_requests_status_type ON requests(status, type);
        CREATE INDEX IF NOT EXISTS idx_change_requests_status_created ON change_requests(status, created_at);
        CREATE INDEX IF NOT EXISTS idx_change_requests_status_type ON change_requests(status, type);
        CREATE INDEX IF NOT EXISTS idx_recon_matches_import ON reconciliation_matches(import_id, status);
        CREATE INDEX IF NOT EXISTS idx_smart_pending_status ON smart_import_pending(status, entity_type);
        CREATE INDEX IF NOT EXISTS idx_billing_snapshots_month ON billing_snapshots(month);
        CREATE INDEX IF NOT EXISTS idx_whatsapp_events_status ON whatsapp_events(status, created_at);
        CREATE INDEX IF NOT EXISTS idx_sub_areas_area ON sub_areas(area_id);
        CREATE INDEX IF NOT EXISTS idx_sub_templates_name ON subscription_templates(name);
        CREATE INDEX IF NOT EXISTS idx_sub_template_items_template ON subscription_template_items(template_pk, sort_order);
        CREATE INDEX IF NOT EXISTS idx_sub_template_items_product ON subscription_template_items(product_id);
        CREATE INDEX IF NOT EXISTS idx_portal_orders_customer ON portal_orders(customer_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_sent ON whatsapp_messages(sent_at);
        CREATE INDEX IF NOT EXISTS idx_audit_log_time ON audit_log(created_at);
        CREATE INDEX IF NOT EXISTS idx_audit_log_user ON audit_log(user_email, created_at);
        CREATE INDEX IF NOT EXISTS idx_import_history_entity_time ON import_history(entity_type, committed_at);
        CREATE INDEX IF NOT EXISTS idx_scheduler_runs_started ON scheduler_runs(started_at);
        CREATE INDEX IF NOT EXISTS idx_scheduler_runs_job_started ON scheduler_runs(job_name, started_at);
        CREATE INDEX IF NOT EXISTS idx_journal_entries_tenant_date ON journal_entries(tenant_id, tx_date);
        CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(entry_pk);
        CREATE INDEX IF NOT EXISTS idx_outbox_status_next_attempt ON outbox_events(status, next_attempt_at);
        CREATE INDEX IF NOT EXISTS idx_dead_letter_created ON dead_letter_events(created_at);
        CREATE INDEX IF NOT EXISTS idx_saga_state_updated ON saga_instances(state, updated_at);
        CREATE INDEX IF NOT EXISTS idx_saga_tenant_created ON saga_instances(tenant_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_support_tickets_customer_status ON support_tickets(customer_id, status);
        CREATE INDEX IF NOT EXISTS idx_support_tickets_tenant_created ON support_tickets(tenant_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_bot_commands_status_target ON bot_commands(status, target_bot_id);
        CREATE INDEX IF NOT EXISTS idx_bot_patterns_scope_type ON bot_approval_patterns(scope, request_type);
        CREATE INDEX IF NOT EXISTS idx_bot_leads_status_created ON bot_leads(status, created_at);
        CREATE INDEX IF NOT EXISTS idx_bot_idempotency_route ON bot_idempotency_keys(route_key);
        CREATE INDEX IF NOT EXISTS idx_payment_intents_customer_time ON customer_payment_intents(customer_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_mandates_customer_status ON autopay_mandates(customer_id, status);
        CREATE INDEX IF NOT EXISTS idx_mandates_tenant_status ON autopay_mandates(tenant_id, status);
        CREATE INDEX IF NOT EXISTS idx_webhooks_tenant_created ON payment_webhook_events(tenant_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_route_progress_customer_time ON route_progress_events(customer_id, event_time);
        CREATE INDEX IF NOT EXISTS idx_route_progress_driver_time ON route_progress_events(driver_email, event_time);
        CREATE INDEX IF NOT EXISTS idx_notifications_customer_status ON customer_notifications(customer_id, status, created_at);
        CREATE INDEX IF NOT EXISTS idx_voice_search_customer_time ON voice_search_events(customer_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_ocr_ingestions_customer_time ON ocr_order_ingestions(customer_id, created_at);
    `);

    // Delivery table denormalized dimensions for high-volume query patterns.
    ensureColumn('users', 'name', 'TEXT');
    ensureColumn('products', 'stock_qty', 'REAL DEFAULT 0');
    ensureColumn('customers', 'balance', 'REAL DEFAULT 0');
    ensureColumn('customers', 'updated_at', 'DATETIME');
    ensureColumn('customers', 'house_photo_id', 'TEXT');
    ensureColumn('customer_preferences', 'contact_numbers_json', 'TEXT');
    ensureColumn('payments', 'approved', 'BOOLEAN DEFAULT 0');
    ensureColumn('payments', 'approved_by', 'TEXT');
    ensureColumn('payments', 'approved_at', 'DATETIME');
    ensureColumn('payments', 'source', 'TEXT');
    ensureColumn('payments', 'reference', 'TEXT');
    ensureColumn('payments', 'idempotency_key', 'TEXT');
    ensureColumn('payments', 'tenant_id', "TEXT DEFAULT 'CITY_DEFAULT'");
    ensureColumn('subscriptions', 'updated_at', 'DATETIME');
    ensureColumn('deliveries', 'customer_id', 'INTEGER');
    ensureColumn('deliveries', 'product_id', 'INTEGER');
    ensureColumn('deliveries', 'shift', "TEXT DEFAULT 'MORNING'");
    ensureColumn('deliveries', 'done_at', 'DATETIME');
    ensureColumn('suppliers', 'products', "TEXT DEFAULT ''");
    ensureColumn('suppliers', 'payment_terms', "TEXT DEFAULT 'COD'");
    ensureColumn('supply_logs', 'rate', 'REAL DEFAULT 0');
    ensureColumn('supply_logs', 'amount', 'REAL DEFAULT 0');
    ensureColumn('supply_logs', 'batch_no', 'TEXT');
    ensureColumn('supply_logs', 'quality', "TEXT DEFAULT 'GOOD'");
    ensureColumn('supply_logs', 'notes', 'TEXT');
    ensureColumn('supply_logs', 'received_by', 'TEXT');
    ensureColumn('requests', 'reviewed_by', 'TEXT');
    ensureColumn('requests', 'reviewed_at', 'DATETIME');
    ensureColumn('requests', 'note', 'TEXT');
    ensureColumn('requests', 'meta_json', 'TEXT');
    // Bot integration columns — added for Plan C integration
    ensureColumn('requests', 'source', "TEXT DEFAULT 'ADMIN'");
    ensureColumn('requests', 'raw_message', 'TEXT');
    ensureColumn('requests', 'parsed_intent', 'TEXT');
    ensureColumn('requests', 'parse_confidence', 'REAL');
    ensureColumn('requests', 'synopsis', 'TEXT');
    ensureColumn('change_requests', 'reviewed_by', 'TEXT');
    ensureColumn('change_requests', 'reviewed_at', 'DATETIME');
    ensureColumn('change_requests', 'note', 'TEXT');
    ensureColumn('change_requests', 'meta_json', 'TEXT');
    ensureColumn('reconciliation_matches', 'apply_fingerprint', 'TEXT');
    ensureColumn('import_history', 'source', 'TEXT');
    ensureColumn('import_history', 'fingerprint', 'TEXT');
    ensureColumn('audit_log', 'correlation_id', 'TEXT');
    ensureColumn('audit_log', 'tenant_id', "TEXT DEFAULT 'CITY_DEFAULT'");
    ensureColumn('subscription_templates', 'description', 'TEXT');
    ensureColumn('outbox_events', 'worker_id', 'TEXT');
    ensureColumn('outbox_events', 'claimed_at', 'DATETIME');
    ensureColumn('outbox_events', 'processed_at', 'DATETIME');

    db.exec(`
        CREATE INDEX IF NOT EXISTS idx_deliveries_customer_date ON deliveries(customer_id, date);
        CREATE INDEX IF NOT EXISTS idx_deliveries_shift_date ON deliveries(shift, date);
        CREATE INDEX IF NOT EXISTS idx_sub_delivery_assign_user ON subscription_delivery_assignments(delivery_user_id);
        CREATE INDEX IF NOT EXISTS idx_delivery_assign_override_sub_date ON delivery_assignment_overrides(subscription_id, date);
        CREATE INDEX IF NOT EXISTS idx_delivery_assign_override_date_user ON delivery_assignment_overrides(date, delivery_user_id);
        CREATE INDEX IF NOT EXISTS idx_area_product_delivery_assign_area_product ON area_product_delivery_assignments(area_id, product_id);
        CREATE INDEX IF NOT EXISTS idx_area_product_delivery_assign_user ON area_product_delivery_assignments(delivery_user_id);
        CREATE INDEX IF NOT EXISTS idx_audit_log_correlation ON audit_log(correlation_id);
        CREATE INDEX IF NOT EXISTS idx_audit_log_tenant_time ON audit_log(tenant_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_payments_tenant_date ON payments(tenant_id, date);
        CREATE INDEX IF NOT EXISTS idx_outbox_worker_claimed ON outbox_events(worker_id, claimed_at);
        CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_idempotency_key ON payments(idempotency_key);
        CREATE UNIQUE INDEX IF NOT EXISTS uq_reconciliation_apply_fingerprint ON reconciliation_matches(apply_fingerprint);
        CREATE UNIQUE INDEX IF NOT EXISTS uq_import_history_entity_fingerprint ON import_history(entity_type, fingerprint);
        CREATE UNIQUE INDEX IF NOT EXISTS uq_journal_reference ON journal_entries(reference);
    `);

    // Keep latest delivery row per subscription+date, then enforce uniqueness.
    db.exec(`
        DELETE FROM deliveries
        WHERE id NOT IN (
            SELECT MAX(id) FROM deliveries GROUP BY sub_id, date
        );
    `);
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS uq_deliveries_sub_date ON deliveries(sub_id, date)');

    // Keep latest bill row per customer+month, then enforce uniqueness.
    db.exec(`
        DELETE FROM bills
        WHERE id NOT IN (
            SELECT MAX(id) FROM bills GROUP BY customer_id, month
        );
    `);
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS uq_bills_customer_month ON bills(customer_id, month)');

    // Backfill bundle items for legacy single-row templates.
    db.exec(`
        INSERT INTO subscription_template_items (
            template_pk,
            product_id,
            product_ref,
            default_qty,
            shift,
            pattern,
            sort_order,
            created_at,
            updated_at
        )
        SELECT
            st.id,
            st.product_id,
            st.product_ref,
            COALESCE(st.qty, 1),
            'MORNING',
            COALESCE(NULLIF(st.pattern, ''), 'DAILY'),
            0,
            COALESCE(st.created_at, CURRENT_TIMESTAMP),
            COALESCE(st.updated_at, CURRENT_TIMESTAMP)
        FROM subscription_templates st
        WHERE NOT EXISTS (
            SELECT 1
            FROM subscription_template_items i
            WHERE i.template_pk = st.id
        );
    `);

    // Backfill denormalized delivery columns from subscriptions if they are missing.
    db.exec(`
        UPDATE deliveries
        SET customer_id = (
            SELECT s.customer_id FROM subscriptions s WHERE s.id = deliveries.sub_id
        )
        WHERE customer_id IS NULL;

        UPDATE deliveries
        SET product_id = (
            SELECT s.product_id FROM subscriptions s WHERE s.id = deliveries.sub_id
        )
        WHERE product_id IS NULL;

        UPDATE deliveries
        SET shift = COALESCE(shift, (
            SELECT s.shift FROM subscriptions s WHERE s.id = deliveries.sub_id
        ), 'MORNING')
        WHERE shift IS NULL OR shift = '';

        UPDATE payments
        SET tenant_id = 'CITY_DEFAULT'
        WHERE tenant_id IS NULL OR tenant_id = '';

        UPDATE audit_log
        SET tenant_id = 'CITY_DEFAULT'
        WHERE tenant_id IS NULL OR tenant_id = '';
    `);

    console.log("Database initialized successfully.");
}

module.exports = {
    db: DB,
    initDb
};
