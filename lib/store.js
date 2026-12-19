// Armazenamento do StockTalk — mesma interface nos dois modos:
//
// - Com DATABASE_URL: Postgres (Neon/Supabase gratuitos). Tabelas com
//   prefixo st_ criadas automaticamente, então o mesmo banco pode servir
//   ao GeneratorJob sem misturar dados. É o modo certo no Render free,
//   cujo disco é temporário.
// - Sem DATABASE_URL: arquivo JSON local (.data/db.json ou $DATA_DIR),
//   com escrita atômica (arquivo temporário + rename). Bom para testar.
//
// Entidades: companies, users (dono + equipe), products, movements.
// Toda consulta de produto/movimentação filtra por company_id: nenhuma
// empresa enxerga dado de outra.

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const PLANS = {
  teste: { products: 30, users: 1 },
  essencial: { products: 300, users: 2 },
  profissional: { products: 2000, users: 5 },
};

export const newId = () => crypto.randomUUID();
export const now = () => Date.now();

const usePg = Boolean((process.env.DATABASE_URL || '').trim());
export const storageMode = usePg ? 'postgres' : 'arquivo-local';

// ---------------------------------------------------------------- Postgres
let pool = null;
let pgReady = null;

async function getPool() {
  if (!pool) {
    const { default: pg } = await import('pg');
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      max: 3,
    });
  }
  if (!pgReady) {
    pgReady = (async () => {
      await pool.query(`CREATE TABLE IF NOT EXISTS st_companies (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT,
        phone TEXT,
        plan TEXT NOT NULL DEFAULT 'teste',
        profile JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at BIGINT NOT NULL)`);
      await pool.query(`CREATE TABLE IF NOT EXISTS st_users (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES st_companies(id),
        name TEXT NOT NULL,
        email TEXT UNIQUE,
        phone TEXT,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        created_at BIGINT NOT NULL)`);
      await pool.query(`CREATE TABLE IF NOT EXISTS st_products (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES st_companies(id),
        name TEXT NOT NULL,
        sku TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT '',
        unit TEXT NOT NULL DEFAULT 'un',
        cost_price DOUBLE PRECISION NOT NULL DEFAULT 0,
        sale_price DOUBLE PRECISION NOT NULL DEFAULT 0,
        quantity DOUBLE PRECISION NOT NULL DEFAULT 0,
        min_stock DOUBLE PRECISION NOT NULL DEFAULT 0,
        expires_at TEXT,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        last_movement_at BIGINT)`);
      await pool.query(`CREATE TABLE IF NOT EXISTS st_movements (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES st_companies(id),
        product_id TEXT NOT NULL,
        product_name TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL,
        quantity DOUBLE PRECISION NOT NULL,
        delta DOUBLE PRECISION NOT NULL,
        balance_after DOUBLE PRECISION NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        user_id TEXT,
        user_name TEXT NOT NULL DEFAULT '',
        created_at BIGINT NOT NULL)`);
      // Migração: contas antigas só tinham e-mail (NOT NULL). Agora o
      // login pode ser e-mail OU celular; cada um fica na sua coluna,
      // o outro fica NULL, e os dois são únicos quando presentes.
      await pool.query('ALTER TABLE st_companies ADD COLUMN IF NOT EXISTS phone TEXT');
      await pool.query('ALTER TABLE st_companies ALTER COLUMN email DROP NOT NULL');
      await pool.query('ALTER TABLE st_users ADD COLUMN IF NOT EXISTS phone TEXT');
      await pool.query('ALTER TABLE st_users ALTER COLUMN email DROP NOT NULL');
      await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS st_users_phone_idx
        ON st_users (phone) WHERE phone IS NOT NULL`);
      await pool.query(`CREATE INDEX IF NOT EXISTS st_products_company_idx
        ON st_products (company_id)`);
      await pool.query(`CREATE INDEX IF NOT EXISTS st_movements_company_idx
        ON st_movements (company_id, created_at DESC)`);
      await pool.query(`CREATE INDEX IF NOT EXISTS st_users_company_idx
        ON st_users (company_id)`);
    })();
  }
  await pgReady;
  return pool;
}

const rowToCompany = (r) => ({
  id: r.id, name: r.name, email: r.email || '', phone: r.phone || '', plan: r.plan,
  profile: (r.profile && typeof r.profile === 'object') ? r.profile : {},
  createdAt: Number(r.created_at),
});
const rowToUser = (r) => ({
  id: r.id, companyId: r.company_id, name: r.name, email: r.email || '', phone: r.phone || '',
  passwordHash: r.password_hash, role: r.role, createdAt: Number(r.created_at),
});
const rowToProduct = (r) => ({
  id: r.id, companyId: r.company_id, name: r.name, sku: r.sku,
  category: r.category, unit: r.unit,
  costPrice: Number(r.cost_price), salePrice: Number(r.sale_price),
  quantity: Number(r.quantity), minStock: Number(r.min_stock),
  expiresAt: r.expires_at || null,
  createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
  lastMovementAt: r.last_movement_at == null ? null : Number(r.last_movement_at),
});
const rowToMovement = (r) => ({
  id: r.id, companyId: r.company_id, productId: r.product_id,
  productName: r.product_name, type: r.type,
  quantity: Number(r.quantity), delta: Number(r.delta),
  balanceAfter: Number(r.balance_after), reason: r.reason, note: r.note,
  userId: r.user_id, userName: r.user_name, createdAt: Number(r.created_at),
});

// ---------------------------------------------------------------- JSON local
const siteDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dataDir = (process.env.DATA_DIR || '').trim() || path.join(siteDir, '.data');
const dataFile = path.join(dataDir, 'db.json');
let fileStore = null;

function loadFile() {
  if (!fileStore) {
    try {
      const parsed = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      fileStore = {
        companies: parsed.companies || [],
        users: parsed.users || [],
        products: parsed.products || [],
        movements: parsed.movements || [],
      };
    } catch {
      fileStore = { companies: [], users: [], products: [], movements: [] };
    }
  }
  return fileStore;
}

function saveFile() {
  fs.mkdirSync(dataDir, { recursive: true });
  const tmp = `${dataFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(fileStore));
  fs.renameSync(tmp, dataFile); // escrita atômica simples
}

const clone = (obj) => (obj ? JSON.parse(JSON.stringify(obj)) : null);

// ---------------------------------------------------------------- interface
export async function initStore() {
  if (usePg) await getPool();
  else loadFile();
}

// ---- empresas ----
export async function createCompany(company) {
  if (usePg) {
    const db = await getPool();
    await db.query(
      'INSERT INTO st_companies (id, name, email, phone, plan, profile, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [company.id, company.name, company.email || null, company.phone || null, company.plan,
       JSON.stringify(company.profile || {}), company.createdAt]
    );
  } else {
    loadFile().companies.push(clone(company));
    saveFile();
  }
  return clone(company);
}

export async function getCompanyById(id) {
  if (usePg) {
    const db = await getPool();
    const { rows } = await db.query('SELECT * FROM st_companies WHERE id = $1', [id]);
    return rows.length ? rowToCompany(rows[0]) : null;
  }
  return clone(loadFile().companies.find((c) => c.id === id) || null);
}

export async function updateCompany(id, patch) {
  const current = await getCompanyById(id);
  if (!current) return null;
  const next = { ...current, ...patch, id: current.id, createdAt: current.createdAt };
  if (usePg) {
    const db = await getPool();
    const { rows } = await db.query(
      `UPDATE st_companies SET name = $2, email = $3, phone = $4, plan = $5, profile = $6
       WHERE id = $1 RETURNING *`,
      [id, next.name, next.email || null, next.phone || null, next.plan,
       JSON.stringify(next.profile || {})]
    );
    return rows.length ? rowToCompany(rows[0]) : null;
  }
  const store = loadFile();
  const idx = store.companies.findIndex((c) => c.id === id);
  if (idx < 0) return null;
  store.companies[idx] = clone(next);
  saveFile();
  return clone(next);
}

// ---- usuários (dono + equipe) ----
export async function createUser(user) {
  if (usePg) {
    const db = await getPool();
    await db.query(
      `INSERT INTO st_users (id, company_id, name, email, phone, password_hash, role, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [user.id, user.companyId, user.name, user.email || null, user.phone || null,
       user.passwordHash, user.role, user.createdAt]
    );
  } else {
    loadFile().users.push(clone(user));
    saveFile();
  }
  return clone(user);
}

export async function getUserById(id) {
  if (usePg) {
    const db = await getPool();
    const { rows } = await db.query('SELECT * FROM st_users WHERE id = $1', [id]);
    return rows.length ? rowToUser(rows[0]) : null;
  }
  return clone(loadFile().users.find((u) => u.id === id) || null);
}

export async function getUserByEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (usePg) {
    const db = await getPool();
    const { rows } = await db.query('SELECT * FROM st_users WHERE email = $1', [normalized]);
    return rows.length ? rowToUser(rows[0]) : null;
  }
  return clone(loadFile().users.find((u) => u.email === normalized) || null);
}

// Login por celular: o número já chega normalizado (+55DDDnumero) do
// servidor, então formatações diferentes encontram a mesma conta.
export async function getUserByPhone(phone) {
  const normalized = String(phone || '').trim();
  if (!normalized) return null;
  if (usePg) {
    const db = await getPool();
    const { rows } = await db.query('SELECT * FROM st_users WHERE phone = $1', [normalized]);
    return rows.length ? rowToUser(rows[0]) : null;
  }
  return clone(loadFile().users.find((u) => u.phone === normalized) || null);
}

export async function listUsers(companyId) {
  if (usePg) {
    const db = await getPool();
    const { rows } = await db.query(
      'SELECT * FROM st_users WHERE company_id = $1 ORDER BY created_at ASC', [companyId]
    );
    return rows.map(rowToUser);
  }
  return loadFile().users
    .filter((u) => u.companyId === companyId)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(clone);
}

export async function deleteUser(id) {
  if (usePg) {
    const db = await getPool();
    await db.query('DELETE FROM st_users WHERE id = $1', [id]);
  } else {
    const store = loadFile();
    store.users = store.users.filter((u) => u.id !== id);
    saveFile();
  }
}

// ---- produtos ----
export async function createProduct(product) {
  if (usePg) {
    const db = await getPool();
    await db.query(
      `INSERT INTO st_products (id, company_id, name, sku, category, unit, cost_price,
        sale_price, quantity, min_stock, expires_at, created_at, updated_at, last_movement_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [product.id, product.companyId, product.name, product.sku, product.category,
       product.unit, product.costPrice, product.salePrice, product.quantity,
       product.minStock, product.expiresAt, product.createdAt, product.updatedAt,
       product.lastMovementAt]
    );
  } else {
    loadFile().products.push(clone(product));
    saveFile();
  }
  return clone(product);
}

export async function getProduct(companyId, id) {
  if (usePg) {
    const db = await getPool();
    const { rows } = await db.query(
      'SELECT * FROM st_products WHERE company_id = $1 AND id = $2', [companyId, id]
    );
    return rows.length ? rowToProduct(rows[0]) : null;
  }
  return clone(
    loadFile().products.find((p) => p.companyId === companyId && p.id === id) || null
  );
}

export async function listProducts(companyId) {
  if (usePg) {
    const db = await getPool();
    const { rows } = await db.query(
      'SELECT * FROM st_products WHERE company_id = $1 ORDER BY name ASC', [companyId]
    );
    return rows.map(rowToProduct);
  }
  return loadFile().products
    .filter((p) => p.companyId === companyId)
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    .map(clone);
}

export async function countProducts(companyId) {
  if (usePg) {
    const db = await getPool();
    const { rows } = await db.query(
      'SELECT COUNT(*)::int AS total FROM st_products WHERE company_id = $1', [companyId]
    );
    return rows[0].total;
  }
  return loadFile().products.filter((p) => p.companyId === companyId).length;
}

export async function updateProduct(companyId, id, patch) {
  const current = await getProduct(companyId, id);
  if (!current) return null;
  const next = {
    ...current, ...patch,
    id: current.id, companyId: current.companyId, createdAt: current.createdAt,
  };
  if (usePg) {
    const db = await getPool();
    const { rows } = await db.query(
      `UPDATE st_products SET name = $3, sku = $4, category = $5, unit = $6,
        cost_price = $7, sale_price = $8, quantity = $9, min_stock = $10,
        expires_at = $11, updated_at = $12, last_movement_at = $13
       WHERE company_id = $1 AND id = $2 RETURNING *`,
      [companyId, id, next.name, next.sku, next.category, next.unit, next.costPrice,
       next.salePrice, next.quantity, next.minStock, next.expiresAt, next.updatedAt,
       next.lastMovementAt]
    );
    return rows.length ? rowToProduct(rows[0]) : null;
  }
  const store = loadFile();
  const idx = store.products.findIndex((p) => p.companyId === companyId && p.id === id);
  if (idx < 0) return null;
  store.products[idx] = clone(next);
  saveFile();
  return clone(next);
}

export async function deleteProduct(companyId, id) {
  if (usePg) {
    const db = await getPool();
    await db.query('DELETE FROM st_movements WHERE company_id = $1 AND product_id = $2', [companyId, id]);
    await db.query('DELETE FROM st_products WHERE company_id = $1 AND id = $2', [companyId, id]);
  } else {
    const store = loadFile();
    store.products = store.products.filter((p) => !(p.companyId === companyId && p.id === id));
    store.movements = store.movements.filter((m) => !(m.companyId === companyId && m.productId === id));
    saveFile();
  }
}

// ---- movimentações ----
export async function createMovement(movement) {
  if (usePg) {
    const db = await getPool();
    await db.query(
      `INSERT INTO st_movements (id, company_id, product_id, product_name, type, quantity,
        delta, balance_after, reason, note, user_id, user_name, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [movement.id, movement.companyId, movement.productId, movement.productName,
       movement.type, movement.quantity, movement.delta, movement.balanceAfter,
       movement.reason, movement.note, movement.userId, movement.userName,
       movement.createdAt]
    );
  } else {
    loadFile().movements.push(clone(movement));
    saveFile();
  }
  return clone(movement);
}

// Movimentação atômica: saldo novo + registro no histórico, ou nada.
// Antes eram duas operações separadas (updateProduct + createMovement)
// a partir de uma leitura anterior: dois usuários ao mesmo tempo podiam
// sobrescrever o saldo um do outro, e uma falha no meio deixava saldo
// sem histórico (ou o contrário).
//
// - Postgres: transação com trava na linha do produto (FOR UPDATE);
//   a segunda movimentação simultânea espera a primeira terminar e
//   recalcula sobre o saldo já atualizado. Saída maior que o saldo é
//   conferida DENTRO da transação, com o saldo travado.
// - Arquivo local: leitura, cálculo e gravação síncronos, sem await no
//   meio — dentro de um processo, ninguém intercala. O modo local
//   continua igual para testar sem banco.
//
// Retorna { ok: true, product, movement } ou
// { ok: false, code: 'not_found' | 'insufficient', quantity }.
const round3 = (v) => Math.round(v * 1000) / 1000;

export async function applyMovement({
  companyId, productId, type, quantity, reason, note, userId, userName,
}) {
  const ts = now();
  const buildMovement = (product, previousQuantity, newQuantity) => ({
    id: newId(), companyId, productId: product.id, productName: product.name,
    type, quantity, delta: round3(newQuantity - previousQuantity),
    balanceAfter: newQuantity, reason, note, userId, userName, createdAt: ts,
  });
  const compute = (previousQuantity) => round3(
    type === 'entrada' ? previousQuantity + quantity
      : type === 'saida' ? previousQuantity - quantity
        : quantity
  );

  if (usePg) {
    const db = await getPool();
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        'SELECT * FROM st_products WHERE company_id = $1 AND id = $2 FOR UPDATE',
        [companyId, productId]
      );
      if (!rows.length) {
        await client.query('ROLLBACK');
        return { ok: false, code: 'not_found' };
      }
      const product = rowToProduct(rows[0]);
      if (type === 'saida' && quantity > product.quantity) {
        await client.query('ROLLBACK');
        return { ok: false, code: 'insufficient', quantity: product.quantity };
      }
      const newQuantity = compute(product.quantity);
      const updated = await client.query(
        `UPDATE st_products SET quantity = $3, updated_at = $4, last_movement_at = $4
         WHERE company_id = $1 AND id = $2 RETURNING *`,
        [companyId, productId, newQuantity, ts]
      );
      const movement = buildMovement(product, product.quantity, newQuantity);
      await client.query(
        `INSERT INTO st_movements (id, company_id, product_id, product_name, type, quantity,
          delta, balance_after, reason, note, user_id, user_name, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [movement.id, movement.companyId, movement.productId, movement.productName,
         movement.type, movement.quantity, movement.delta, movement.balanceAfter,
         movement.reason, movement.note, movement.userId, movement.userName,
         movement.createdAt]
      );
      await client.query('COMMIT');
      return { ok: true, product: rowToProduct(updated.rows[0]), movement };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  const store = loadFile();
  const idx = store.products.findIndex(
    (p) => p.companyId === companyId && p.id === productId
  );
  if (idx < 0) return { ok: false, code: 'not_found' };
  const product = store.products[idx];
  if (type === 'saida' && quantity > product.quantity) {
    return { ok: false, code: 'insufficient', quantity: product.quantity };
  }
  const newQuantity = compute(product.quantity);
  const movement = buildMovement(product, product.quantity, newQuantity);
  store.products[idx] = {
    ...product, quantity: newQuantity, updatedAt: ts, lastMovementAt: ts,
  };
  store.movements.push(clone(movement));
  saveFile();
  return { ok: true, product: clone(store.products[idx]), movement: clone(movement) };
}

export async function listMovements(companyId, { productId = null, limit = 100 } = {}) {
  const cap = Math.min(Math.max(Number(limit) || 100, 1), 1000);
  if (usePg) {
    const db = await getPool();
    const { rows } = productId
      ? await db.query(
          `SELECT * FROM st_movements WHERE company_id = $1 AND product_id = $2
           ORDER BY created_at DESC LIMIT $3`, [companyId, productId, cap])
      : await db.query(
          `SELECT * FROM st_movements WHERE company_id = $1
           ORDER BY created_at DESC LIMIT $2`, [companyId, cap]);
    return rows.map(rowToMovement);
  }
  return loadFile().movements
    .filter((m) => m.companyId === companyId && (!productId || m.productId === productId))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, cap)
    .map(clone);
}

// Todas as movimentações da empresa (para os cálculos do painel).
// No MVP o volume é pequeno; se um dia pesar, vira agregação no SQL.
export async function listAllMovements(companyId) {
  if (usePg) {
    const db = await getPool();
    const { rows } = await db.query(
      'SELECT * FROM st_movements WHERE company_id = $1 ORDER BY created_at DESC LIMIT 50000',
      [companyId]
    );
    return rows.map(rowToMovement);
  }
  return loadFile().movements
    .filter((m) => m.companyId === companyId)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(clone);
}
