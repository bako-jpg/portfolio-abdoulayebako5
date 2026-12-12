import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { newDb } from 'pg-mem';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStockServer } from '../server.mjs';
import { createVercelHandler } from '../vercel-handler.mjs';

let app;
let origin;
let serverClosed;

const createClient = async (businessName, email, options = {}) => {
  const cookies = new Map();
  let csrfToken = '';
  const request = async (path, {
    method = 'GET',
    body,
    requestOrigin = options.requestOrigin || origin,
    forwardedProto = options.forwardedProto
  } = {}) => {
    const headers = { Origin: requestOrigin };
    if (forwardedProto) headers['X-Forwarded-Proto'] = forwardedProto;
    if (cookies.size) headers.Cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    if (method !== 'GET') headers['X-CSRF-Token'] = csrfToken;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${origin}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(';', 1);
      const separator = pair.indexOf('=');
      cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
    const result = await response.json();
    if (result.csrfToken) csrfToken = result.csrfToken;
    return { response, result };
  };
  await request('/api/session');
  const registration = await request('/api/auth/register', {
    method: 'POST',
    body: { businessName, email, password: 'secure-password-123' }
  });
  assert.equal(registration.response.status, 201);
  return { request, user: registration.result.user };
};

const invokeVercelHandler = async (handler, {
  url,
  method = 'GET',
  headers = {},
  body
}) => {
  const requestBody = typeof body === 'string' || Buffer.isBuffer(body)
    ? [Buffer.from(body)]
    : [];
  const request = Readable.from(requestBody);
  Object.assign(request, {
    url,
    method,
    headers,
    socket: { encrypted: false, remoteAddress: '127.0.0.1' }
  });
  if (body && typeof body === 'object' && !Buffer.isBuffer(body)) request.body = body;

  const responseHeaders = new Headers();
  let statusCode = 200;
  let headersSent = false;
  let resolveResponse;
  const completed = new Promise((resolve) => {
    resolveResponse = resolve;
  });
  const response = {
    get statusCode() {
      return statusCode;
    },
    set statusCode(status) {
      statusCode = status;
    },
    setHeader(name, value) {
      if (name.toLowerCase() === 'set-cookie') {
        responseHeaders.delete(name);
        for (const cookie of Array.isArray(value) ? value : [value]) {
          responseHeaders.append(name, String(cookie));
        }
        return;
      }
      responseHeaders.set(name, Array.isArray(value) ? value.join(', ') : String(value));
    },
    writeHead(status, headers = {}) {
      statusCode = status;
      for (const [name, value] of Object.entries(headers)) {
        response.setHeader(name, value);
      }
      headersSent = true;
    },
    get headersSent() {
      return headersSent;
    },
    end(contents) {
      resolveResponse(new Response(contents ?? null, {
        status: statusCode,
        headers: responseHeaders
      }));
    }
  };

  await handler(request, response);
  return completed;
};

before(async () => {
  app = await createStockServer({ dbPath: ':memory:', secureCookies: false });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  origin = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  serverClosed = once(app.server, 'close');
  app.server.close();
  await serverClosed;
  await app.database.close();
});

test('isolates commerce data and updates stock atomically from sales', async () => {
  const first = await createClient('Épicerie A', 'owner-a@example.test');
  const second = await createClient('Boutique B', 'owner-b@example.test');

  const created = await first.request('/api/products', {
    method: 'POST',
    body: {
      sku: 'RIZ-001',
      name: 'Riz local',
      category: 'Épicerie',
      unit: 'sac',
      priceXaf: 12000,
      costXaf: 9000,
      quantity: 4,
      minimumStock: 3,
      leadTimeDays: 7
    }
  });
  assert.equal(created.response.status, 201);
  const productId = created.result.product.id;

  const secondProducts = await second.request('/api/products');
  assert.deepEqual(secondProducts.result.products, []);
  const crossTenantEdit = await second.request(`/api/products/${productId}`, {
    method: 'PUT',
    body: {
      sku: 'RIZ-001',
      name: 'Produit d’un autre commerce',
      category: 'Test',
      unit: 'sac',
      priceXaf: 1,
      costXaf: 1,
      minimumStock: 0,
      leadTimeDays: 1
    }
  });
  assert.equal(crossTenantEdit.response.status, 404);

  const rejectedSale = await first.request('/api/sales', {
    method: 'POST',
    body: { items: [{ productId, quantity: 5 }] }
  });
  assert.equal(rejectedSale.response.status, 409);

  const validSale = await first.request('/api/sales', {
    method: 'POST',
    body: { items: [{ productId, quantity: 2 }] }
  });
  assert.equal(validSale.response.status, 201);
  assert.equal(validSale.result.sale.totalXaf, 24000);
  assert.equal(validSale.result.sale.items[0].name, 'Riz local');
  assert.equal(validSale.result.sale.items[0].lineTotalXaf, 24000);
  assert.equal(validSale.result.sale.items[0].stockAfter, 2);

  const invoice = await first.request(`/api/sales/${validSale.result.sale.id}`);
  assert.equal(invoice.response.status, 200);
  assert.equal(invoice.result.sale.businessName, 'Épicerie A');
  assert.equal(invoice.result.sale.items[0].stockAfter, 2);
  const otherCommerceInvoice = await second.request(`/api/sales/${validSale.result.sale.id}`);
  assert.equal(otherCommerceInvoice.response.status, 404);

  const dashboard = await first.request('/api/dashboard');
  assert.equal(dashboard.result.products[0].quantity, 2);
  assert.equal(dashboard.result.products[0].stockStatus, 'low');
  assert.equal(dashboard.result.reorderSuggestions[0].reorderQuantity, 2);
  assert.equal(dashboard.result.topProducts[0].units_sold, 2);
  assert.equal(dashboard.result.stats.salesToday, 1);
  const listedProducts = await first.request('/api/products');
  assert.equal(listedProducts.result.products[0].stockStatus, 'low');

  const secondDashboard = await second.request('/api/dashboard');
  assert.equal(secondDashboard.result.stats.productCount, 0);
  assert.equal(secondDashboard.result.stats.salesToday, 0);
});

test('rejects state-changing requests from a foreign origin', async () => {
  const client = await createClient('Épicerie C', 'owner-c@example.test');
  const response = await client.request('/api/products', {
    method: 'POST',
    requestOrigin: 'https://unexpected.example',
    body: {
      sku: 'TEST-1',
      name: 'Produit test',
      category: 'Test',
      unit: 'pièce',
      priceXaf: 100,
      costXaf: 50,
      quantity: 1,
      minimumStock: 0,
      leadTimeDays: 1
    }
  });
  assert.equal(response.response.status, 403);
});

test('accepts same-origin requests behind an HTTPS-terminating proxy', async () => {
  const proxyOrigin = origin.replace('http://', 'https://');
  const client = await createClient('Commerce derrière proxy', 'proxy@example.test', {
    requestOrigin: proxyOrigin,
    forwardedProto: 'https'
  });
  const session = await client.request('/api/session');

  assert.equal(session.response.status, 200);
  assert.equal(session.result.authenticated, true);
});

test('adapts Vercel Node requests and preserves JSON bodies and session cookies', async () => {
  const handler = createVercelHandler(app.handleRequest);
  const sessionResponse = await invokeVercelHandler(handler, {
    url: '/api/session',
    headers: {
      host: 'stock.example.test',
      'x-forwarded-proto': 'https'
    }
  });
  const session = await sessionResponse.json();
  const cookies = sessionResponse.headers.getSetCookie()
    .map((cookie) => cookie.split(';', 1)[0])
    .join('; ');
  const registrationResponse = await invokeVercelHandler(handler, {
    url: '/api/auth/register',
    method: 'POST',
    headers: {
      host: 'stock.example.test',
      origin: 'https://stock.example.test',
      cookie: cookies,
      'content-type': 'application/json',
      'x-csrf-token': session.csrfToken,
      'x-forwarded-proto': 'https'
    },
    body: {
      businessName: 'Commerce Vercel',
      email: 'vercel@example.test',
      password: 'secure-password-123'
    }
  });
  const registration = await registrationResponse.json();

  assert.equal(registrationResponse.status, 201);
  assert.equal(registration.authenticated, true);
  assert.equal(registrationResponse.headers.getSetCookie().length, 2);
});

test('adapts Vercel requests with relative URLs', async () => {
  const handler = createVercelHandler(app.handleRequest);
  const response = await invokeVercelHandler(handler, {
    url: '/api/health?source=vercel',
    headers: {
      host: 'stock.example.test',
      'x-forwarded-proto': 'https'
    }
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok' });
});

test('adds stock snapshots to existing sale tables', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'gestion-stock-migration-'));
  const dbPath = join(directory, 'legacy.sqlite');
  const legacyDatabase = new DatabaseSync(dbPath);
  legacyDatabase.exec(`
    CREATE TABLE sale_items (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      sale_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price_xaf INTEGER NOT NULL
    )
  `);
  legacyDatabase.close();

  const migratedApp = await createStockServer({ dbPath });
  try {
    const columns = await migratedApp.database.prepare('PRAGMA table_info(sale_items)').all();
    assert.ok(columns.some((column) => column.name === 'stock_after'));
  } finally {
    await migratedApp.database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('supports persistent-store queries with PostgreSQL', async () => {
  const memoryDatabase = newDb();
  const PgPool = memoryDatabase.adapters.createPg().Pool;
  const pool = new PgPool();
  const postgresApp = await createStockServer({ pool, secureCookies: false });
  postgresApp.server.listen(0, '127.0.0.1');
  await once(postgresApp.server, 'listening');
  const previousOrigin = origin;
  origin = `http://127.0.0.1:${postgresApp.server.address().port}`;

  try {
    const client = await createClient('Commerce PostgreSQL', 'postgres@example.test');
    const created = await client.request('/api/products', {
      method: 'POST',
      body: {
        sku: 'PG-001',
        name: 'Produit PostgreSQL',
        category: 'Test',
        unit: 'pièce',
        priceXaf: 12000,
        costXaf: 9000,
        quantity: 3,
        minimumStock: 1,
        leadTimeDays: 2
      }
    });
    assert.equal(created.response.status, 201);

    const rejectedSale = await client.request('/api/sales', {
      method: 'POST',
      body: { items: [{ productId: created.result.product.id, quantity: 4 }] }
    });
    assert.equal(rejectedSale.response.status, 409);

    const unchangedDashboard = await client.request('/api/dashboard');
    assert.equal(unchangedDashboard.result.products[0].quantity, 3);

    const sale = await client.request('/api/sales', {
      method: 'POST',
      body: { items: [{ productId: created.result.product.id, quantity: 1 }] }
    });
    assert.equal(sale.response.status, 201);
    assert.equal(sale.result.sale.totalXaf, 12000);
    assert.equal(sale.result.sale.items[0].stockAfter, 2);

    const dashboard = await client.request('/api/dashboard');
    assert.equal(dashboard.result.products[0].quantity, 2);
    assert.equal(dashboard.result.topProducts[0].units_sold, 1);
  } finally {
    origin = previousOrigin;
    await new Promise((resolve) => postgresApp.server.close(resolve));
    await postgresApp.database.close();
    await pool.end();
  }
});
