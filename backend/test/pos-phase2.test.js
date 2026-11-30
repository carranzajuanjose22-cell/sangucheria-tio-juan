'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtempSync } = require('node:fs');
const { rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const jwt = require('jsonwebtoken');

const folder = mkdtempSync(join(tmpdir(), 'tio-pos-test-'));
process.env.VERCEL = '1';
process.env.TURSO_DATABASE_URL = `file:${join(folder, 'local.db').replaceAll('\\', '/')}`;
process.env.TURSO_AUTH_TOKEN = 'local-only';
process.env.JWT_SECRET = 'local-phase2-tests';
const app = require('../src/index');
const { client } = require('../src/db');
const { ensureTables } = require('../src/models/migrate');

test('POS live and configuration remain private, validate each request and preserve existing rows', async t => {
  await ensureTables();
  const startedAt = Date.parse('2026-11-29T10:00:00Z');
  const old = { id: 'historic-cash', date: '2025-01-01T00:00:00Z', sales: [], shiftHours: 8 };
  await client.batch([
    "UPDATE Subscription SET paidThrough='2099-01-01' WHERE id='main'",
    "INSERT INTO User(id,name,email,role,status) VALUES ('a','Ana','ana@test','Usuario','Activo'), ('b','Bea','bea@test','Usuario','Activo'), ('x','X','x@test','Usuario','Inactivo')",
    { sql: 'INSERT INTO AttendanceShift(id,employee_id,employee_name,started_at,created_at) VALUES (?,?,?,?,?),(?,?,?,?,?)',
      args: ['shift-a', 'a', 'Ana', startedAt, startedAt, 'shift-b', 'b', 'Bea', startedAt, startedAt] },
    { sql: 'INSERT INTO cloud_store VALUES (?,?)', args: ['pos_registers', JSON.stringify([old])] },
    "INSERT INTO Catalog(id,type,data) VALUES ('c1','MIGA','{\"name\":\"Catálogo sintético\"}')",
    "INSERT INTO InputItem(id,name,price) VALUES ('i1','Insumo',12)",
    "INSERT INTO PaymentMethod(id,name,surcharge) VALUES ('p1','Efectivo',0)",
  ], 'write');
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    client.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  });
  const base = `http://127.0.0.1:${server.address().port}/api/store/pos`;
  const send = (path, { user = 'a', role = 'Usuario', body, headers } = {}) => fetch(base + path, {
    method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
    headers: { ...(user && { Authorization: `Bearer ${jwt.sign({ userId: user, role }, process.env.JWT_SECRET)}` }),
      ...(body && { 'Content-Type': 'application/json' }), ...headers },
  });
  const allRows = () => client.execute('SELECT * FROM cloud_store ORDER BY key').then(result => result.rows);
  const snapshot = await allRows();
  const live = await send('/live');
  const initial = await live.json();
  assert.equal(initial.attendance.active.id, 'shift-a');
  assert.equal(initial.subscription.isExpired, false);
  assert.equal(initial.turn.register_state, null);
  assert.equal((await send('/live', { headers: { 'If-None-Match': live.headers.get('etag') } })).status, 304);
  assert.equal((await (await send('/live', { user: 'b' })).json()).attendance.active.id, 'shift-b');
  const denied = await send('/live', { user: 'x' });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, 'POS_ATTENDANCE_DENIED');
  assert.equal((await send('/live', { user: null })).status, 401);
  const config = await (await send('/config')).json();
  assert.equal(config.catalogs.MIGA.name, 'Catálogo sintético');
  assert.equal(config.catalogs.OTROS, null);
  assert.equal(config.inputs[0].price, 12);
  assert.equal(config.payments[0].name, 'Efectivo');
  assert.deepEqual(await allRows(), snapshot);

  const openedAt = '2026-11-29T10:00:00.000Z';
  const op = (kind, fields = {}, user) => send('/operation', { user, body: { kind, openedAt, ...fields } });
  const open = await op('open', { item: { openedAt, openedBy: 'Ana', initialCash: 100 } });
  assert.equal(open.status, 200);
  assert.equal((await (await send('/live', { user: 'b' })).json()).turn.register_state.isOpen, true);
  assert.equal((await op('open', { item: { openedAt, openedBy: 'Bea', initialCash: 0 } }, 'b')).status, 409);
  const orders = await Promise.all([op('order', { item: { id: 'o1', total: 50 } }), op('order', { item: { id: 'o2' } }, 'b')]);
  assert.deepEqual(orders.map(response => response.status), [200, 200]);
  assert.equal((await op('close')).status, 400);
  const sale = { id: 'o1', total: 50, paymentMethod: 'Efectivo' };
  const charge = await op('sale', { item: sale, fromPending: true });
  const charged = await charge.json();
  assert.deepEqual(charged.changes.pos_pending_orders.map(order => order.id), ['o2']);
  assert.deepEqual(charged.sale, sale);
  const repeated = await (await op('sale', { item: { ...sale, total: 100 }, fromPending: true })).json();
  assert.deepEqual(repeated.changes.pos_sales, [sale]);
  assert.equal((await op('sale', { item: { id: 'gone', total: 25 }, fromPending: true })).status, 409);
  assert.equal((await op('remove-order', { id: 'o2' }, 'b')).status, 200);
  assert.equal((await op('expense', { item: { id: 'expense', amount: 10, description: 'Sintético' } })).status, 200);
  assert.equal((await op('expense', { openedAt: 'changed', item: { id: 'stale', amount: 4, description: 'Stale' } })).status, 409);
  const closing = await (await op('close', { employee: 'Ana' })).json();
  assert.equal(closing.changes.register_state.lastClosure.expectedCash, 140);
  assert.equal(closing.record.totalIncome, 50);
  assert.equal(closing.changes.pos_sales.length, 0);
  const saved = JSON.parse((await allRows()).find(row => row.key === 'pos_registers').value);
  assert.deepEqual(saved[1], old);
  await client.execute("UPDATE Subscription SET blocked = 1 WHERE id='main'");
  assert.equal((await send('/live', { headers: { 'If-None-Match': live.headers.get('etag') } })).status, 402);
  assert.equal((await op('order', { item: { id: 'blocked' } })).status, 402);
});
