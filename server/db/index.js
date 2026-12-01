import { createClient } from '@libsql/client';
import fs from 'node:fs';
import path from 'node:path';
import { config, validateProductionConfig } from '../config.js';
import { initSchema } from './schema.js';
import { seedCatalog } from './seed.js';
import { seedFishCombatData } from './fishCombatSeed.js';

let clientInstance = null;
let initPromise = null;
let writeQueue = Promise.resolve();

// Vercel: track cold-start init time to skip re-init within same execution context
let _dbReadyAt = 0;

export { getDbClient as getDb };

/**
 * Returns the libSQL / Turso database client.
 * Connects to Turso Cloud in production or local SQLite in development.
 */
export function getDbClient() {
  if (clientInstance) return clientInstance;

  validateProductionConfig();

  if (config.tursoDatabaseUrl) {
    clientInstance = createClient({
      url: config.tursoDatabaseUrl,
      authToken: config.tursoAuthToken || undefined
    });
  } else {
    // Local development SQLite file
    const dbDir = path.dirname(config.dbPath);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
    const normalized = path.resolve(config.dbPath).replace(/\\/g, '/');
    const fileUrl = 'file:' + (normalized.startsWith('/') ? normalized : '/' + normalized);
    clientInstance = createClient({ url: fileUrl });
  }

  return clientInstance;
}

/**
 * Ensures schema and initial catalogue metadata are present.
 * Thread-safe / idempotent: runs once per process.
 */
export async function ensureDbReady() {
  // If already initialized within this process lifetime, skip re-init
  if (initPromise && _dbReadyAt > 0) {
    return initPromise;
  }

  if (!initPromise) {
    initPromise = (async () => {
      const client = getDbClient();
      if (!config.tursoDatabaseUrl) {
        try {
          await client.execute('PRAGMA journal_mode = WAL;');
          await client.execute('PRAGMA busy_timeout = 5000;');
          await client.execute('PRAGMA foreign_keys = ON;');
          await client.execute('PRAGMA cache_size = -8000;'); // 8MB cache
          await client.execute('PRAGMA temp_store = MEMORY;');
        } catch (_) {}
      }

      // Fast-path: Check if database tables and seed data already exist in a single round-trip.
      // Eliminates 300+ remote SQL queries on every serverless cold start.
      try {
        const check = await client.execute(
          'SELECT (SELECT COUNT(*) FROM catalog_items) AS item_count, (SELECT COUNT(*) FROM fish_combat_config) AS combat_count;'
        );
        const itemCount = Number(check?.rows?.[0]?.item_count ?? 0);
        const combatCount = Number(check?.rows?.[0]?.combat_count ?? 0);

        if (itemCount >= 135 && combatCount >= 60) {
          _dbReadyAt = Date.now();
          return client;
        }
      } catch (_) {
        // Tables missing; proceed to full schema & seed
      }

      await initSchema(client);
      await seedCatalog(client);
      await seedFishCombatData(client);
      _dbReadyAt = Date.now();
      return client;
    })();
  }
  return initPromise;
}

/**
 * Helper: Query a single row with parameterized arguments
 */
export async function queryOne(sql, args = []) {
  const client = getDbClient();
  const res = await client.execute({ sql, args });
  return res.rows[0] || null;
}

/**
 * Helper: Query multiple rows with parameterized arguments
 */
export async function queryAll(sql, args = []) {
  const client = getDbClient();
  const res = await client.execute({ sql, args });
  return res.rows;
}

/**
 * Helper: Execute an insert/update/delete with parameterized arguments
 */
export async function execute(sql, args = []) {
  const client = getDbClient();
  return client.execute({ sql, args });
}

/**
 * Helper: Execute within a serialized, atomic database transaction.
 * Prevents concurrent in-process race conditions and retries transient SQLITE_BUSY locks.
 */
export async function withTransaction(callback) {
  const run = async () => {
    const client = getDbClient();
    const maxAttempts = 4;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let txn = null;
      try {
        txn = await client.transaction('write');
        const result = await callback(txn);
        await txn.commit();
        return result;
      } catch (err) {
        if (txn) {
          try { await txn.rollback(); } catch (_) {}
        }
        const msg = String(err?.message || err || '');
        const isBusy = /SQLITE_BUSY|database is locked|locked/i.test(msg);
        if (isBusy && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 25 * attempt));
          continue;
        }
        throw err;
      } finally {
        if (txn) {
          try { txn.close(); } catch (_) {}
        }
      }
    }
  };

  const task = writeQueue.then(run, run);
  writeQueue = task.catch(() => {});
  return task;
}

export { withTransaction as transaction };

/**
 * Executes multiple SQL statements atomically in a single round-trip batch.
 * Serialized on writeQueue for write batches to preserve concurrency safety.
 */
export async function executeBatch(statements, mode = 'write') {
  if (!Array.isArray(statements) || statements.length === 0) return [];
  const run = async () => {
    const client = getDbClient();
    const maxAttempts = 4;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await client.batch(statements, mode);
      } catch (err) {
        const msg = String(err?.message || err || '');
        const isBusy = /SQLITE_BUSY|database is locked|locked/i.test(msg);
        if (isBusy && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 25 * attempt));
          continue;
        }
        throw err;
      }
    }
  };

  if (mode === 'write') {
    const task = writeQueue.then(run, run);
    writeQueue = task.catch(() => {});
    return task;
  }
  return run();
}

export async function txnQueryOne(txn, sql, args = []) {
  const res = await txn.execute({ sql, args });
  return res.rows[0] || null;
}

export async function txnQueryAll(txn, sql, args = []) {
  const res = await txn.execute({ sql, args });
  return res.rows;
}

export async function txnExecute(txn, sql, args = []) {
  return txn.execute({ sql, args });
}

/**
 * Closes the database client connection.
 */
export function closeDb() {
  if (clientInstance) {
    try {
      clientInstance.close();
    } catch (_) {}
    clientInstance = null;
    initPromise = null;
    _dbReadyAt = 0;
  }
}
