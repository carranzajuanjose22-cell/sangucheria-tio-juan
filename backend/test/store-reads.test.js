'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

// These routes run with only a local in-memory database, even if a .env exists.
process.env.VERCEL = '1';
process.env.TURSO_DATABASE_URL = 'file::memory:';
process.env.TURSO_AUTH_TOKEN = 'local-tests';
process.env.JWT_SECRET = 'local-store-read-tests';
const app = require('../src/index');
const { client } = require('../src/db');

test('read-only POS snapshot, paging, dates, details and cached reads preserve stored records', async t => {
  t.after(() => client.close());
  const register = (id, date, employee) => ({ id, date, employee, registerNumber: 'Caja 01',
    totalIncome: 12.5, totalExpenses: 2.25, totalSalesCount: 1,
    sales: [{ id: `sale-${id}`, date, total: 12.5, items: [{ name: 'Producto', price: 12.5, quantity: 1 }] }],
    expenses: [{ amount: 2.25 }], shiftHours: 7 });
  const closed = [register('recent', '2026-11-29T15:00:00-03:00', 'Bea'), register('old', '2026-02-01T12:00:00.000Z', 'Ana')];
  await client.batch([
    'CREATE TABLE cloud_store (key TEXT PRIMARY KEY, value TEXT)',
    'CREATE TABLE Subscription (id TEXT PRIMARY KEY, cutoffDay INTEGER, paidThrough TEXT, blocked INTEGER, paymentWarning INTEGER, updatedAt TEXT)',
    "INSERT INTO Subscription VALUES ('main', 1, '2099-01-01', 0, 0, NULL)",
    { sql: 'INSERT INTO cloud_store VALUES (?,?)', args: ['pos_registers', JSON.stringify(closed)] },
    { sql: 'INSERT INTO cloud_store VALUES (?,?)', args: ['register_state', '{"isOpen":true}'] },
    { sql: 'INSERT INTO cloud_store VALUES (?,?)', args: ['pos_sales', '[{"id":"active"}]'] },
  ], 'write');
  const before = (await client.execute('SELECT key,value FROM cloud_store ORDER BY key')).rows;
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/store`;
  const get = (endpoint, role = 'Admin', extras) => fetch(base + endpoint, { headers: {
    ...(role ? { Authorization: `Bearer ${jwt.sign({ role, userId: 'local' }, process.env.JWT_SECRET)}` } : {}),
    ...extras,
  } });
  const snapshot = '/snapshot?keys=register_state,pos_sales,pos_expenses';
  const first = await get(snapshot);
  assert.deepEqual(await first.json(), { register_state: { isOpen: true }, pos_sales: [{ id: 'active' }], pos_expenses: null });
  const tag = first.headers.get('etag');
  assert.ok(tag);
  const conditional = { 'If-None-Match': tag, 'Cache-Control': 'no-cache' };
  assert.equal((await get(snapshot, 'Admin', conditional)).status, 304);
  assert.match(first.headers.get('cache-control'), /private, no-store/);
  assert.equal((await get(snapshot, null, conditional)).status, 401);
  assert.equal((await get('/snapshot?keys=invalid')).status, 400);
  assert.equal((await get('/registers?limit=101')).status, 400);
  assert.equal((await get('/registers', 'Cajero')).status, 403);
  const { items, hasMore } = await (await get('/registers?limit=1')).json();
  assert.equal(hasMore, true);
  assert.equal(items[0].id, 'recent');
  assert.equal(items[0].sales, undefined);
  assert.equal((await (await get('/registers?limit=1&offset=1&employee=Ana')).json()).items.length, 0);
  assert.equal((await (await get('/registers?limit=1&offset=1')).json()).items[0].id, 'old');
  assert.deepEqual(await (await get('/registers/old')).json(), closed[1]);
  assert.deepEqual(await (await get('/register-employees')).json(), ['Bea', 'Ana']);
  const range = '?start=2026-11-29T03%3A00%3A00.000Z&end=2026-11-30T02%3A59%3A59.999Z';
  assert.equal((await (await get('/registers' + range)).json()).items.length, 1);
  assert.deepEqual(await (await get('/register-totals' + range)).json(), { income: 12.5, expenses: 2.25 });
  const stats = await (await get('/register-statistics?from=2026-08-31T03%3A00%3A00.000Z')).json();
  assert.equal(stats.items.length, 1);
  assert.deepEqual(stats.items[0].sales, closed[0].sales);
  assert.equal((await (await get('/register-statistics')).json()).items.length, 2);
  assert.deepEqual((await client.execute('SELECT key,value FROM cloud_store ORDER BY key')).rows, before);
  await client.execute("UPDATE Subscription SET blocked=1 WHERE id='main'");
  assert.equal((await get(snapshot, 'Admin', conditional)).status, 402);
});
