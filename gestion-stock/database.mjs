import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const appDirectory = dirname(fileURLToPath(import.meta.url));

const sqliteSchema = `
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS businesses (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner', 'staff')),
    created_at TEXT NOT NULL,
    UNIQUE (business_id, id)
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    sku TEXT NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    unit TEXT NOT NULL,
    price_xaf INTEGER NOT NULL CHECK (price_xaf >= 0),
    cost_xaf INTEGER NOT NULL CHECK (cost_xaf >= 0),
    quantity INTEGER NOT NULL CHECK (quantity >= 0),
    minimum_stock INTEGER NOT NULL CHECK (minimum_stock >= 0),
    lead_time_days INTEGER NOT NULL CHECK (lead_time_days BETWEEN 1 AND 365),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL,
    UNIQUE (business_id, sku),
    UNIQUE (business_id, id)
  );
  CREATE INDEX IF NOT EXISTS products_business_active ON products(business_id, active);
  CREATE TABLE IF NOT EXISTS sales (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    total_xaf INTEGER NOT NULL CHECK (total_xaf >= 0),
    created_at TEXT NOT NULL,
    UNIQUE (business_id, id),
    FOREIGN KEY (business_id, user_id) REFERENCES users(business_id, id)
  );
  CREATE INDEX IF NOT EXISTS sales_business_date ON sales(business_id, created_at);
  CREATE TABLE IF NOT EXISTS sale_items (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    sale_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price_xaf INTEGER NOT NULL CHECK (unit_price_xaf >= 0),
    stock_after INTEGER CHECK (stock_after IS NULL OR stock_after >= 0),
    FOREIGN KEY (business_id, sale_id) REFERENCES sales(business_id, id),
    FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id)
  );
  CREATE INDEX IF NOT EXISTS sale_items_product ON sale_items(business_id, product_id);
  CREATE TABLE IF NOT EXISTS stock_movements (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('sale', 'restock')),
    quantity_change INTEGER NOT NULL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id),
    FOREIGN KEY (business_id, user_id) REFERENCES users(business_id, id)
  );
  CREATE INDEX IF NOT EXISTS stock_movements_product ON stock_movements(business_id, product_id);
`;

const postgresSchema = `
  CREATE TABLE IF NOT EXISTS businesses (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner', 'staff')),
    created_at TEXT NOT NULL,
    UNIQUE (business_id, id)
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    expires_at BIGINT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    sku TEXT NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    unit TEXT NOT NULL,
    price_xaf BIGINT NOT NULL CHECK (price_xaf >= 0),
    cost_xaf BIGINT NOT NULL CHECK (cost_xaf >= 0),
    quantity INTEGER NOT NULL CHECK (quantity >= 0),
    minimum_stock INTEGER NOT NULL CHECK (minimum_stock >= 0),
    lead_time_days INTEGER NOT NULL CHECK (lead_time_days BETWEEN 1 AND 365),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL,
    UNIQUE (business_id, sku),
    UNIQUE (business_id, id)
  );
  CREATE INDEX IF NOT EXISTS products_business_active ON products(business_id, active);
  CREATE TABLE IF NOT EXISTS sales (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    total_xaf BIGINT NOT NULL CHECK (total_xaf >= 0),
    created_at TEXT NOT NULL,
    UNIQUE (business_id, id),
    FOREIGN KEY (business_id, user_id) REFERENCES users(business_id, id)
  );
  CREATE INDEX IF NOT EXISTS sales_business_date ON sales(business_id, created_at);
  CREATE TABLE IF NOT EXISTS sale_items (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    sale_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price_xaf BIGINT NOT NULL CHECK (unit_price_xaf >= 0),
    stock_after INTEGER CHECK (stock_after IS NULL OR stock_after >= 0),
    FOREIGN KEY (business_id, sale_id) REFERENCES sales(business_id, id),
    FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id)
  );
  CREATE INDEX IF NOT EXISTS sale_items_product ON sale_items(business_id, product_id);
  CREATE TABLE IF NOT EXISTS stock_movements (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('sale', 'restock')),
    quantity_change INTEGER NOT NULL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id),
    FOREIGN KEY (business_id, user_id) REFERENCES users(business_id, id)
  );
  CREATE INDEX IF NOT EXISTS stock_movements_product ON stock_movements(business_id, product_id);
`;

function createSqliteAdapter(database) {
  const transactionContext = new AsyncLocalStorage();
  let transactionTail = Promise.resolve();
  let activeTransaction;

  async function waitForTransaction() {
    while (activeTransaction && transactionContext.getStore() !== activeTransaction.owner) {
      await activeTransaction.finished;
    }
  }

  const adapter = {
    dialect: 'sqlite',
    prepare(sql) {
      return {
        async get(...parameters) {
          await waitForTransaction();
          return database.prepare(sql).get(...parameters) ?? null;
        },
        async all(...parameters) {
          await waitForTransaction();
          return database.prepare(sql).all(...parameters);
        },
        async run(...parameters) {
          await waitForTransaction();
          const result = database.prepare(sql).run(...parameters);
          return { changes: Number(result.changes) };
        }
      };
    },
    async transaction(operation) {
      const previous = transactionTail;
      let release;
      transactionTail = new Promise((resolve) => {
        release = resolve;
      });
      await previous;

      const owner = {};
      let finish;
      const finished = new Promise((resolve) => {
        finish = resolve;
      });
      activeTransaction = { owner, finished };

      try {
        database.exec('BEGIN IMMEDIATE');
        const result = await transactionContext.run(owner, () => operation(adapter));
        database.exec('COMMIT');
        return result;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      } finally {
        activeTransaction = undefined;
        finish();
        release();
      }
    },
    async close() {
      database.close();
    }
  };
  return adapter;
}

function toPostgresSql(sql) {
  let parameter = 0;
  return sql.replace(/\?/g, () => `$${++parameter}`).replace(/ COLLATE NOCASE/g, '');
}

function normalizePostgresRows(result) {
  for (const field of result.fields) {
    if (field.dataTypeID !== 20) continue;
    for (const row of result.rows) {
      const value = Number(row[field.name]);
      if (!Number.isSafeInteger(value)) {
        throw new RangeError(`La valeur ${field.name} dépasse la précision numérique prise en charge.`);
      }
      row[field.name] = value;
    }
  }
  return result.rows;
}

function createPostgresAdapter(client, pool, ownsPool) {
  const adapter = {
    dialect: 'postgres',
    prepare(sql) {
      const postgresSql = toPostgresSql(sql);
      return {
        async get(...parameters) {
          const result = await client.query(postgresSql, parameters);
          return normalizePostgresRows(result)[0] ?? null;
        },
        async all(...parameters) {
          const result = await client.query(postgresSql, parameters);
          return normalizePostgresRows(result);
        },
        async run(...parameters) {
          const result = await client.query(postgresSql, parameters);
          return { changes: result.rowCount ?? 0 };
        }
      };
    },
    async transaction(operation) {
      if (client !== pool) throw new Error('Les transactions imbriquées ne sont pas prises en charge.');
      const connection = await pool.connect();
      try {
        await connection.query('BEGIN');
        const result = await operation(createPostgresAdapter(connection, pool, false));
        await connection.query('COMMIT');
        return result;
      } catch (error) {
        await connection.query('ROLLBACK');
        throw error;
      } finally {
        connection.release();
      }
    },
    async close() {
      if (ownsPool) await pool.end();
    }
  };
  return adapter;
}

async function initializePostgres(pool) {
  for (const statement of postgresSchema.split(';').map((part) => part.trim()).filter(Boolean)) {
    await pool.query(statement);
  }
}

export async function openDatabase({ dbPath, connectionString, pool: suppliedPool } = {}) {
  if (connectionString || suppliedPool) {
    const pool = suppliedPool || new Pool({ connectionString, max: 5, idleTimeoutMillis: 30_000 });
    await initializePostgres(pool);
    return createPostgresAdapter(pool, pool, !suppliedPool);
  }

  const path = dbPath || join(appDirectory, 'data', 'stocks.sqlite');
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const database = new DatabaseSync(path);
  database.exec(sqliteSchema);
  const columns = database.prepare('PRAGMA table_info(sale_items)').all();
  if (!columns.some((column) => column.name === 'stock_after')) {
    database.exec('ALTER TABLE sale_items ADD COLUMN stock_after INTEGER CHECK (stock_after IS NULL OR stock_after >= 0)');
  }
  return createSqliteAdapter(database);
}
