import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStockServer } from '../server.mjs';

const app = createStockServer({ dbPath: ':memory:', secureCookies: false });
let origin;
let serverClosed;

const createClient = async (businessName, email) => {
  const cookies = new Map();
  let csrfToken = '';
  const request = async (path, { method = 'GET', body, requestOrigin = origin } = {}) => {
    const headers = { Origin: requestOrigin };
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

before(async () => {
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  origin = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  serverClosed = once(app.server, 'close');
  app.server.close();
  await serverClosed;
  app.database.close();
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

test('adds stock snapshots to existing sale tables', () => {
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

  const migratedApp = createStockServer({ dbPath });
  try {
    const columns = migratedApp.database.prepare('PRAGMA table_info(sale_items)').all();
    assert.ok(columns.some((column) => column.name === 'stock_after'));
  } finally {
    migratedApp.database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
