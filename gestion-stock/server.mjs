import { createServer } from 'node:http';
import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt as scryptCallback,
  timingSafeEqual
} from 'node:crypto';
import { promisify } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './database.mjs';

const scrypt = promisify(scryptCallback);
const appDirectory = dirname(fileURLToPath(import.meta.url));
const publicFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.css', ['app.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']]
]);
const sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const authRateLimitWindowMs = 15 * 60 * 1000;
const authRateLimitMaximum = 12;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

function applySecurityHeaders(response, isApi) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");
  if (isApi) response.setHeader('Cache-Control', 'no-store');
}

function sendJson(response, status, value, headers = {}) {
  const contents = JSON.stringify(value);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(contents),
    ...headers
  });
  response.end(contents);
}

function readCookies(request) {
  const cookies = new Map();
  for (const piece of (request.headers.cookie || '').split(';')) {
    const separator = piece.indexOf('=');
    if (separator < 0) continue;
    cookies.set(piece.slice(0, separator).trim(), piece.slice(separator + 1).trim());
  }
  return cookies;
}

function cookieOptions(secure) {
  return `Path=/; SameSite=Lax${secure ? '; Secure' : ''}`;
}

function setSessionCookies(response, sessionToken, csrfToken, secure) {
  response.setHeader('Set-Cookie', [
    `stock_session=${sessionToken}; ${cookieOptions(secure)}; HttpOnly; Max-Age=${sessionLifetimeMs / 1000}`,
    `stock_csrf=${csrfToken}; ${cookieOptions(secure)}; Max-Age=${sessionLifetimeMs / 1000}`
  ]);
}

function clearSessionCookies(response, secure) {
  response.setHeader('Set-Cookie', [
    `stock_session=; ${cookieOptions(secure)}; HttpOnly; Max-Age=0`,
    `stock_csrf=; ${cookieOptions(secure)}; Max-Age=0`
  ]);
}

async function passwordHash(password) {
  const salt = randomBytes(16);
  const result = await scrypt(password, salt, 64);
  return `${salt.toString('base64url')}.${result.toString('base64url')}`;
}

async function passwordMatches(password, storedHash) {
  const [saltText, hashText] = storedHash.split('.');
  if (!saltText || !hashText) return false;
  const expected = Buffer.from(hashText, 'base64url');
  const actual = await scrypt(password, Buffer.from(saltText, 'base64url'), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function readJson(request) {
  const maximumBytes = 256 * 1024;
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maximumBytes) throw new HttpError(413, 'La requête est trop volumineuse.');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Le contenu reçu n’est pas un JSON valide.');
  }
}

function requireText(value, label, maximumLength) {
  if (typeof value !== 'string') throw new HttpError(400, `${label} est obligatoire.`);
  const normalized = value.trim();
  if (!normalized || normalized.length > maximumLength) {
    throw new HttpError(400, `${label} est obligatoire et ne doit pas dépasser ${maximumLength} caractères.`);
  }
  return normalized;
}

function requireInteger(value, label, minimum, maximum = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new HttpError(400, `${label} doit être un nombre entier entre ${minimum} et ${maximum}.`);
  }
  return value;
}

async function getSession(request, database) {
  const sessionToken = readCookies(request).get('stock_session');
  if (!sessionToken) return null;
  const session = await database.prepare(`
    SELECT sessions.token_hash, sessions.csrf_token, sessions.expires_at,
           users.id AS user_id, users.email, users.role, users.business_id,
           businesses.name AS business_name
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    JOIN businesses ON businesses.id = users.business_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(hashToken(sessionToken), Date.now());
  return session || null;
}

function checkOrigin(request, publicOrigin) {
  const origin = request.headers.origin;
  if (!origin) throw new HttpError(403, 'Origine de la requête manquante.');
  let expectedOrigin = publicOrigin;
  if (!expectedOrigin) {
    const host = request.headers.host;
    if (!host) throw new HttpError(403, 'Hôte de la requête manquant.');
    const forwardedProtocol = request.headers['x-forwarded-proto']?.split(',')[0]?.trim();
    const protocol = forwardedProtocol === 'https' || forwardedProtocol === 'http'
      ? forwardedProtocol
      : request.socket.encrypted ? 'https' : 'http';
    expectedOrigin = `${protocol}://${host}`;
  }
  if (origin !== expectedOrigin) throw new HttpError(403, 'Origine de la requête non autorisée.');
}

function checkCsrf(request, session, publicOrigin) {
  checkOrigin(request, publicOrigin);
  const csrfCookie = readCookies(request).get('stock_csrf');
  const csrfHeader = request.headers['x-csrf-token'];
  if (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader || (session && session.csrf_token !== csrfHeader)) {
    throw new HttpError(403, 'Jeton de sécurité invalide. Actualise la page puis réessaie.');
  }
}

function safeUser(session) {
  return {
    id: session.user_id,
    email: session.email,
    role: session.role,
    businessId: session.business_id,
    businessName: session.business_name
  };
}

async function createSession(database, userId) {
  const token = newToken();
  const csrfToken = newToken();
  await database.prepare('INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at) VALUES (?, ?, ?, ?)')
    .run(hashToken(token), userId, csrfToken, Date.now() + sessionLifetimeMs);
  return { token, csrfToken };
}

function normalizeProduct(input) {
  const sku = requireText(input.sku, 'La référence', 40).toUpperCase();
  const name = requireText(input.name, 'Le nom du produit', 120);
  const category = typeof input.category === 'string' && input.category.trim()
    ? requireText(input.category, 'La catégorie', 80)
    : 'Général';
  const unit = typeof input.unit === 'string' && input.unit.trim()
    ? requireText(input.unit, 'L’unité', 30)
    : 'pièce';
  const price = requireInteger(input.priceXaf, 'Le prix de vente en XAF', 0, 1_000_000_000);
  const cost = requireInteger(input.costXaf, 'Le coût d’achat en XAF', 0, 1_000_000_000);
  const minimumStock = requireInteger(input.minimumStock, 'Le seuil minimum', 0, 1_000_000_000);
  const leadTimeDays = requireInteger(input.leadTimeDays, 'Le délai fournisseur en jours', 1, 365);
  return { sku, name, category, unit, price, cost, minimumStock, leadTimeDays };
}

function isConstraintError(error) {
  return typeof error.code === 'string'
    && (error.code.includes('SQLITE_CONSTRAINT') || error.code.startsWith('23'));
}

function withTransaction(database, operation) {
  return database.transaction(operation);
}

async function getDashboard(database, businessId) {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const historyStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const productRows = await database.prepare(`
    SELECT id, sku, name, category, unit, price_xaf, cost_xaf, quantity,
           minimum_stock, lead_time_days, active, created_at
    FROM products WHERE business_id = ? AND active = 1 ORDER BY LOWER(name), name
  `).all(businessId);
  const soldRows = await database.prepare(`
    SELECT sale_items.product_id, SUM(sale_items.quantity) AS units
    FROM sale_items
    JOIN sales ON sales.id = sale_items.sale_id AND sales.business_id = sale_items.business_id
    WHERE sales.business_id = ? AND sales.created_at >= ?
    GROUP BY sale_items.product_id
  `).all(businessId, historyStart);
  const soldByProduct = new Map(soldRows.map((row) => [row.product_id, row.units]));
  const products = productRows.map((row) => {
    const soldLast30Days = soldByProduct.get(row.id) || 0;
    const averageDailySales = soldLast30Days / 30;
    const expectedLeadTimeSales = Math.ceil(averageDailySales * row.lead_time_days);
    const reorderQuantity = Math.max(0, row.minimum_stock + expectedLeadTimeSales - row.quantity);
    return {
      id: row.id,
      sku: row.sku,
      name: row.name,
      category: row.category,
      unit: row.unit,
      priceXaf: row.price_xaf,
      costXaf: row.cost_xaf,
      quantity: row.quantity,
      minimumStock: row.minimum_stock,
      leadTimeDays: row.lead_time_days,
      soldLast30Days,
      averageDailySales: Math.round(averageDailySales * 100) / 100,
      reorderQuantity,
      stockStatus: row.quantity === 0 ? 'out' : row.quantity <= row.minimum_stock ? 'low' : 'healthy',
      createdAt: row.created_at
    };
  });
  const salesStats = await database.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN created_at >= ? THEN total_xaf ELSE 0 END), 0) AS revenue_month_xaf,
      SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS sales_today
    FROM sales WHERE business_id = ?
  `).get(monthStart, dayStart, businessId);
  const topProducts = await database.prepare(`
    SELECT products.id, products.name, products.sku, SUM(sale_items.quantity) AS units_sold
    FROM sale_items
    JOIN sales ON sales.id = sale_items.sale_id AND sales.business_id = sale_items.business_id
    JOIN products ON products.id = sale_items.product_id AND products.business_id = sale_items.business_id
    WHERE sales.business_id = ? AND sales.created_at >= ?
    GROUP BY products.id, products.name, products.sku
    ORDER BY units_sold DESC, LOWER(products.name), products.name
    LIMIT 5
  `).all(businessId, historyStart);
  const recentSales = await database.prepare(`
    SELECT sales.id, sales.total_xaf, sales.created_at,
           COALESCE(SUM(sale_items.quantity), 0) AS units
    FROM sales
    LEFT JOIN sale_items ON sale_items.sale_id = sales.id AND sale_items.business_id = sales.business_id
    WHERE sales.business_id = ?
    GROUP BY sales.id
    ORDER BY sales.created_at DESC
    LIMIT 8
  `).all(businessId);
  const lowStock = products
    .filter((product) => product.stockStatus !== 'healthy')
    .sort((first, second) => first.quantity - second.quantity);
  const reorderSuggestions = products
    .filter((product) => product.reorderQuantity > 0)
    .sort((first, second) => second.reorderQuantity - first.reorderQuantity);
  return {
    periodDays: 30,
    stats: {
      revenueMonthXaf: salesStats.revenue_month_xaf || 0,
      salesToday: salesStats.sales_today || 0,
      productCount: products.length,
      lowStockCount: products.filter((product) => product.stockStatus === 'low').length,
      outOfStockCount: products.filter((product) => product.stockStatus === 'out').length
    },
    products,
    lowStock,
    reorderSuggestions,
    topProducts,
    recentSales
  };
}

async function getSale(database, businessId, saleId) {
  const sale = await database.prepare(`
    SELECT sales.id, sales.total_xaf, sales.created_at, businesses.name AS business_name
    FROM sales
    JOIN businesses ON businesses.id = sales.business_id
    WHERE sales.business_id = ? AND sales.id = ?
  `).get(businessId, saleId);
  if (!sale) return null;
  const items = (await database.prepare(`
    SELECT products.id AS product_id, products.name, products.sku, products.unit,
           sale_items.quantity, sale_items.unit_price_xaf, sale_items.stock_after
    FROM sale_items
    JOIN products ON products.id = sale_items.product_id
      AND products.business_id = sale_items.business_id
    WHERE sale_items.business_id = ? AND sale_items.sale_id = ?
    ORDER BY LOWER(products.name), products.name
  `).all(businessId, saleId)).map((item) => ({
    productId: item.product_id,
    name: item.name,
    sku: item.sku,
    unit: item.unit,
    quantity: item.quantity,
    unitPriceXaf: item.unit_price_xaf,
    lineTotalXaf: item.unit_price_xaf * item.quantity,
    stockAfter: item.stock_after
  }));
  return {
    id: sale.id,
    businessName: sale.business_name,
    totalXaf: sale.total_xaf,
    createdAt: sale.created_at,
    items
  };
}

export async function createStockServer(options = {}) {
  const database = await openDatabase({
    dbPath: options.dbPath,
    connectionString: options.connectionString || process.env.DATABASE_URL,
    pool: options.pool
  });
  const secureCookies = options.secureCookies ?? process.env.NODE_ENV === 'production';
  const publicOrigin = options.publicOrigin || process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL || '';
  const authAttempts = new Map();

  function checkAuthRate(request) {
    const address = request.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const entry = authAttempts.get(address);
    if (entry && now - entry.startedAt < authRateLimitWindowMs && entry.count >= authRateLimitMaximum) {
      throw new HttpError(429, 'Trop de tentatives. Réessaie dans quelques minutes.');
    }
    if (!entry || now - entry.startedAt >= authRateLimitWindowMs) {
      authAttempts.set(address, { startedAt: now, count: 1 });
    } else {
      entry.count += 1;
    }
  }

  async function requireSession(request) {
    const session = await getSession(request, database);
    if (!session) throw new HttpError(401, 'Connecte-toi pour accéder à ce commerce.');
    return session;
  }

  async function handleApi(request, response, url) {
    if (request.method === 'GET' && url.pathname === '/api/health') {
      sendJson(response, 200, { status: 'ok' });
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/session') {
      const session = await getSession(request, database);
      if (session) {
        response.setHeader('Set-Cookie', `stock_csrf=${session.csrf_token}; ${cookieOptions(secureCookies)}; Max-Age=${sessionLifetimeMs / 1000}`);
        sendJson(response, 200, { authenticated: true, user: safeUser(session), csrfToken: session.csrf_token });
      } else {
        const csrfToken = newToken();
        response.setHeader('Set-Cookie', `stock_csrf=${csrfToken}; ${cookieOptions(secureCookies)}; Max-Age=${sessionLifetimeMs / 1000}`);
        sendJson(response, 200, { authenticated: false, csrfToken });
      }
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/auth/register') {
      checkCsrf(request, null, publicOrigin);
      checkAuthRate(request);
      const input = await readJson(request);
      const businessName = requireText(input.businessName, 'Le nom du commerce', 100);
      const email = requireText(input.email, 'L’adresse e-mail', 254).toLowerCase();
      const password = input.password;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Saisis une adresse e-mail valide.');
      if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
        throw new HttpError(400, 'Le mot de passe doit contenir entre 12 et 128 caractères.');
      }
      const businessId = randomUUID();
      const userId = randomUUID();
      const hashedPassword = await passwordHash(password);
      try {
        await withTransaction(database, async (transaction) => {
        const createdAt = new Date().toISOString();
        await transaction.prepare('INSERT INTO businesses (id, name, created_at) VALUES (?, ?, ?)').run(businessId, businessName, createdAt);
        await transaction.prepare('INSERT INTO users (id, business_id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(userId, businessId, email, hashedPassword, 'owner', createdAt);
        });
      } catch (error) {
        if (isConstraintError(error)) throw new HttpError(409, 'Cette adresse e-mail possède déjà un compte.');
        throw error;
      }
      const session = await createSession(database, userId);
      setSessionCookies(response, session.token, session.csrfToken, secureCookies);
      sendJson(response, 201, {
        authenticated: true,
        user: { id: userId, email, role: 'owner', businessId, businessName },
        csrfToken: session.csrfToken
      });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/auth/login') {
      checkCsrf(request, null, publicOrigin);
      checkAuthRate(request);
      const input = await readJson(request);
      const email = requireText(input.email, 'L’adresse e-mail', 254).toLowerCase();
      if (typeof input.password !== 'string' || input.password.length > 128) {
        throw new HttpError(400, 'Adresse e-mail ou mot de passe incorrect.');
      }
      const user = await database.prepare(`
        SELECT users.id, users.email, users.password_hash, users.role,
               users.business_id, businesses.name AS business_name
        FROM users JOIN businesses ON businesses.id = users.business_id
        WHERE users.email = ?
      `).get(email);
      if (!user || !(await passwordMatches(input.password, user.password_hash))) {
        throw new HttpError(401, 'Adresse e-mail ou mot de passe incorrect.');
      }
      authAttempts.delete(request.socket.remoteAddress || 'unknown');
      const session = await createSession(database, user.id);
      setSessionCookies(response, session.token, session.csrfToken, secureCookies);
      sendJson(response, 200, {
        authenticated: true,
        user: safeUser({ ...user, user_id: user.id }),
        csrfToken: session.csrfToken
      });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/auth/logout') {
      const session = await requireSession(request);
      checkCsrf(request, session, publicOrigin);
      await database.prepare('DELETE FROM sessions WHERE token_hash = ?').run(session.token_hash);
      clearSessionCookies(response, secureCookies);
      sendJson(response, 200, { authenticated: false });
      return;
    }

    const session = await requireSession(request);
    const businessId = session.business_id;
    const userId = session.user_id;
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
      checkCsrf(request, session, publicOrigin);
    }

    if (request.method === 'GET' && url.pathname === '/api/dashboard') {
      sendJson(response, 200, await getDashboard(database, businessId));
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/products') {
      const products = (await getDashboard(database, businessId)).products;
      sendJson(response, 200, { products });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/products') {
      const input = await readJson(request);
      const product = normalizeProduct(input);
      const quantity = requireInteger(input.quantity, 'La quantité initiale', 0, 1_000_000_000);
      const id = randomUUID();
      const createdAt = new Date().toISOString();
      try {
        await database.prepare(`
          INSERT INTO products
            (id, business_id, sku, name, category, unit, price_xaf, cost_xaf, quantity, minimum_stock, lead_time_days, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(id, businessId, product.sku, product.name, product.category, product.unit, product.price, product.cost,
          quantity, product.minimumStock, product.leadTimeDays, createdAt);
      } catch (error) {
        if (isConstraintError(error)) throw new HttpError(409, 'Cette référence existe déjà dans ce commerce.');
        throw error;
      }
      if (quantity > 0) {
        await database.prepare(`
          INSERT INTO stock_movements (id, business_id, product_id, user_id, kind, quantity_change, reason, created_at)
          VALUES (?, ?, ?, ?, 'restock', ?, 'Stock initial', ?)
        `).run(randomUUID(), businessId, id, userId, quantity, createdAt);
      }
      sendJson(response, 201, { product: await database.prepare('SELECT id, sku, name FROM products WHERE id = ? AND business_id = ?').get(id, businessId) });
      return;
    }

    const productRoute = url.pathname.match(/^\/api\/products\/([0-9a-f-]+)(?:\/(restock))?$/i);
    if (productRoute) {
      const productId = productRoute[1];
      const action = productRoute[2];
      if (request.method === 'PUT' && !action) {
        const input = await readJson(request);
        const product = normalizeProduct(input);
        try {
          const result = await database.prepare(`
            UPDATE products SET sku = ?, name = ?, category = ?, unit = ?, price_xaf = ?,
              cost_xaf = ?, minimum_stock = ?, lead_time_days = ?
            WHERE id = ? AND business_id = ? AND active = 1
          `).run(product.sku, product.name, product.category, product.unit, product.price, product.cost,
            product.minimumStock, product.leadTimeDays, productId, businessId);
          if (!result.changes) throw new HttpError(404, 'Produit introuvable dans ce commerce.');
        } catch (error) {
          if (isConstraintError(error)) throw new HttpError(409, 'Cette référence existe déjà dans ce commerce.');
          throw error;
        }
        sendJson(response, 200, { updated: true });
        return;
      }
      if (request.method === 'POST' && action === 'restock') {
        const input = await readJson(request);
        const quantity = requireInteger(input.quantity, 'La quantité reçue', 1, 1_000_000_000);
        const reason = typeof input.reason === 'string' && input.reason.trim()
          ? requireText(input.reason, 'La note de réception', 120)
          : 'Réapprovisionnement';
        const createdAt = new Date().toISOString();
        const updated = await withTransaction(database, async (transaction) => {
          const result = await transaction.prepare(`
            UPDATE products SET quantity = quantity + CAST(? AS INTEGER)
            WHERE id = ? AND business_id = ? AND active = 1 AND quantity <= CAST(? AS INTEGER)
          `).run(quantity, productId, businessId, 1_000_000_000 - quantity);
          if (!result.changes) throw new HttpError(404, 'Produit introuvable ou quantité totale trop élevée.');
          await transaction.prepare(`
            INSERT INTO stock_movements (id, business_id, product_id, user_id, kind, quantity_change, reason, created_at)
            VALUES (?, ?, ?, ?, 'restock', ?, ?, ?)
          `).run(randomUUID(), businessId, productId, userId, quantity, reason, createdAt);
          return transaction.prepare('SELECT id, quantity FROM products WHERE id = ? AND business_id = ?').get(productId, businessId);
        });
        sendJson(response, 200, { product: updated });
        return;
      }
      if (request.method === 'DELETE' && !action) {
        const product = await database.prepare('SELECT id FROM products WHERE id = ? AND business_id = ? AND active = 1')
          .get(productId, businessId);
        if (!product) throw new HttpError(404, 'Produit introuvable dans ce commerce.');
        const hasHistory = await database.prepare(`
          SELECT 1 FROM sale_items WHERE business_id = ? AND product_id = ?
          UNION ALL
          SELECT 1 FROM stock_movements WHERE business_id = ? AND product_id = ?
          LIMIT 1
        `).get(businessId, productId, businessId, productId);
        if (hasHistory) {
          await database.prepare('UPDATE products SET active = 0 WHERE id = ? AND business_id = ?').run(productId, businessId);
          sendJson(response, 200, { deleted: true, archived: true });
        } else {
          await database.prepare('DELETE FROM products WHERE id = ? AND business_id = ?').run(productId, businessId);
          sendJson(response, 200, { deleted: true, archived: false });
        }
        return;
      }
    }

    const saleMatch = url.pathname.match(/^\/api\/sales\/([a-f0-9-]{36})$/i);
    if (request.method === 'GET' && saleMatch) {
      const sale = await getSale(database, businessId, saleMatch[1]);
      if (!sale) throw new HttpError(404, 'Facture introuvable dans ce commerce.');
      sendJson(response, 200, { sale });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/sales') {
      const input = await readJson(request);
      if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 50) {
        throw new HttpError(400, 'Une vente doit contenir entre 1 et 50 lignes de produits.');
      }
      const items = input.items.map((item) => ({
        productId: requireText(item.productId, 'Le produit', 80),
        quantity: requireInteger(item.quantity, 'La quantité vendue', 1, 1_000_000)
      }));
      if (new Set(items.map((item) => item.productId)).size !== items.length) {
        throw new HttpError(400, 'Un produit ne peut apparaître qu’une fois dans une même vente.');
      }
      const saleId = randomUUID();
      const createdAt = new Date().toISOString();
      const result = await withTransaction(database, async (transaction) => {
        await transaction.prepare('INSERT INTO sales (id, business_id, user_id, total_xaf, created_at) VALUES (?, ?, ?, 0, ?)')
          .run(saleId, businessId, userId, createdAt);
        let total = 0;
        for (const item of items) {
          const product = await transaction.prepare(`
            SELECT id, name, price_xaf, quantity FROM products
            WHERE id = ? AND business_id = ? AND active = 1
          `).get(item.productId, businessId);
          if (!product) throw new HttpError(404, 'Un produit de la vente est introuvable dans ce commerce.');
          if (product.quantity < item.quantity) {
            throw new HttpError(409, `Stock insuffisant pour ${product.name} : ${product.quantity} disponible(s).`);
          }
          const lineTotal = product.price_xaf * item.quantity;
          if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(total + lineTotal)) {
            throw new HttpError(400, 'Le montant de cette vente dépasse la limite autorisée.');
          }
          total += lineTotal;
          const stockAfter = product.quantity - item.quantity;
          await transaction.prepare('UPDATE products SET quantity = quantity - CAST(? AS INTEGER) WHERE id = ? AND business_id = ?')
            .run(item.quantity, product.id, businessId);
          await transaction.prepare(`
            INSERT INTO sale_items (id, business_id, sale_id, product_id, quantity, unit_price_xaf, stock_after)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(randomUUID(), businessId, saleId, product.id, item.quantity, product.price_xaf, stockAfter);
          await transaction.prepare(`
            INSERT INTO stock_movements (id, business_id, product_id, user_id, kind, quantity_change, reason, created_at)
            VALUES (?, ?, ?, ?, 'sale', ?, ?, ?)
          `).run(randomUUID(), businessId, product.id, userId, -item.quantity, `Vente ${saleId.slice(0, 8)}`, createdAt);
        }
        await transaction.prepare('UPDATE sales SET total_xaf = ? WHERE id = ? AND business_id = ?').run(total, saleId, businessId);
        return saleId;
      });
      sendJson(response, 201, { sale: await getSale(database, businessId, result) });
      return;
    }

    sendJson(response, 404, { error: 'Cette route n’existe pas.' });
  }

  const handleRequest = (request, response) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || '127.0.0.1'}`);
    const isApi = url.pathname.startsWith('/api/');
    applySecurityHeaders(response, isApi);
    if (isApi) {
      handleApi(request, response, url).catch((error) => {
        if (error instanceof HttpError) {
          sendJson(response, error.status, { error: error.message });
          return;
        }
        if (isConstraintError(error)) {
          sendJson(response, 409, { error: 'Cette opération entre en conflit avec des données existantes.' });
          return;
        }
        console.error('Erreur API stock:', error);
        if (!response.headersSent) sendJson(response, 500, { error: 'Une erreur interne est survenue. Réessaie ou contacte le support.' });
      });
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' });
      response.end();
      return;
    }
    const file = publicFiles.get(url.pathname);
    if (!file) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Page introuvable.');
      return;
    }
    const filePath = resolve(appDirectory, file[0]);
    if (!filePath.startsWith(`${appDirectory}${sep}`) || !existsSync(filePath)) {
      response.writeHead(404);
      response.end();
      return;
    }
    const contents = readFileSync(filePath);
    response.writeHead(200, {
      'Content-Type': file[1],
      'Content-Length': contents.length,
      'Cache-Control': 'no-cache'
    });
    response.end(request.method === 'HEAD' ? undefined : contents);
  };
  const server = createServer(handleRequest);

  return { server, database, handleRequest };
}

if (resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4173);
  const host = process.env.HOST || '127.0.0.1';
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT doit être compris entre 1 et 65535.');
  const { server, database } = await createStockServer();
  server.listen(port, host, () => {
    console.log(`Gestion Stock prête : http://${host}:${port}`);
    console.log(database.dialect === 'postgres'
      ? 'Base de données : PostgreSQL distant.'
      : 'Base de données locale persistante : gestion-stock/data/stocks.sqlite');
  });
  const close = () => server.close(async () => {
    await database.close();
    process.exit(0);
  });
  process.on('SIGINT', close);
  process.on('SIGTERM', close);
}
