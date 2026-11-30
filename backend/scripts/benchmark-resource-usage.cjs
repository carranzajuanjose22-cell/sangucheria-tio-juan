'use strict';

// Runs the real Express routes exclusively against a disposable local SQLite database.
const { mkdtempSync } = require('node:fs');
const { rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { performance } = require('node:perf_hooks');
const jwt = require('jsonwebtoken');

const mode = process.argv[2];
if (!['before', 'after'].includes(mode)) throw new Error('Uso: node scripts/benchmark-resource-usage.cjs before|after');
const directory = mkdtempSync(join(tmpdir(), 'pos-resources-'));
process.env.TURSO_DATABASE_URL = `file:${join(directory, 'benchmark.db').replaceAll('\\', '/')}`;
process.env.TURSO_AUTH_TOKEN = 'local-only';
process.env.JWT_SECRET = 'resource-benchmark-local-only';
process.env.VERCEL = '1';

const { client } = require('../src/db');
const { ensureTables } = require('../src/models/migrate');
const posKeys = ['register_state', 'pos_sales', 'pos_expenses', 'pos_pending_orders'];
const statsKeys = ['pos_registers', 'pos_purchases', 'pos_sales', 'pos_expenses'];
const query = (keys) => `/api/store/snapshot?keys=${[...keys].sort().join(',')}`;
const separate = (keys) => keys.map(key => `/api/store/${key}`);
const paths = {
  pos: mode === 'before' ? separate(posKeys) : [query(posKeys)],
  statistics: mode === 'before' ? [...separate(statsKeys), '/api/catalog/MIGA'] : [query(['register_state', ...statsKeys.slice(2)])],
  statisticsHistory: mode === 'before' ? [] : [
    query(['register_state', 'pos_sales', 'pos_expenses', 'pos_purchases']),
    '/api/store/register-statistics?from=2026-08-31T03%3A00%3A00.000Z&offset=0',
    '/api/catalog/MIGA', '/api/services',
  ],
  registers: mode === 'before' ? ['/api/store/pos_registers'] : ['/api/store/registers?limit=50&offset=0'],
};
let statements = 0;
let peakRss = 0;
let server;

async function fixture() {
  await ensureTables();
  const date = '2026-11-29T15:00:00.000Z';
  await client.execute("UPDATE Subscription SET paidThrough='2099-01-01' WHERE id='main'");
  await client.execute(`INSERT INTO Catalog (id,type,data) VALUES ('test','MIGA','{"varieties":[]}')`);
  const sales = Array.from({ length: 40 }, (_, id) => ({ id: String(id), date, total: 150.25,
    payments: [{ amount: 150.25, method: 'Efectivo' }], items: [{ id: 'sample', name: 'Producto de prueba', quantity: 1, price: 150.25 }] }));
  const registers = Array.from({ length: 1000 }, (_, id) => ({ id: String(id), date, employee: 'Ejemplo', registerNumber: 'Caja 01',
    totalSalesCount: sales.length, totalIncome: 6010, totalExpenses: 100, sales, expenses: [{ amount: 100 }] }));
  const values = { register_state: { isOpen: true, initialCash: 100 }, pos_sales: sales, pos_expenses: [{ amount: 100, date }],
    pos_pending_orders: [], pos_registers: registers, pos_purchases: [{ date, amount: 123.45 }] };
  await client.batch(Object.entries(values).map(([key, value]) => ({ sql: 'INSERT INTO cloud_store VALUES (?, ?)', args: [key, JSON.stringify(value)] })), 'write');
}

async function run() {
  await fixture();
  if (mode === 'after') {
    for (const sql of [
      "SELECT key,value FROM cloud_store WHERE key IN ('register_state','pos_sales','pos_expenses')",
      "SELECT r.value FROM cloud_store AS c, json_each(c.value) AS r WHERE c.key='pos_registers' ORDER BY r.key LIMIT 51",
      "SELECT id FROM AttendanceShift WHERE employee_id='sample' AND ended_at IS NULL",
      "SELECT * FROM AttendanceShift WHERE employee_id='sample' ORDER BY started_at DESC LIMIT 20",
    ]) {
      console.log(JSON.stringify({ plan: sql, detail: (await client.execute(`EXPLAIN QUERY PLAN ${sql}`)).rows.map(row => row.detail) }));
    }
  }
  const execute = client.execute.bind(client);
  const batch = client.batch.bind(client);
  client.execute = (...args) => { statements++; return execute(...args); };
  client.batch = (queries, ...args) => { statements += queries.length; return batch(queries, ...args); };
  const app = require('../src/index');
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = id => ({ Authorization: `Bearer ${jwt.sign({ userId: String(id), role: 'Admin' }, process.env.JWT_SECRET)}` });
  // Let any legacy startup DDL reach the instrumented client before sampling.
  await new Promise(resolve => setTimeout(resolve, 200));
  console.log(JSON.stringify({ mode, startupSql: statements, runtime: process.version, registers: 1000, salesPerRegister: 40 }));
  const rssTimer = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage.rss()); }, 5);
  try {
    for (const [operation, endpoints] of Object.entries(paths)) {
      if (!endpoints.length) continue;
      for (const users of [1, 4, 10, 20]) {
        const tags = new Map();
        let requests = 0, bytes = 0, unchanged = 0;
        const latencies = [];
        const wave = (record) => Promise.all(Array.from({ length: users }, async (_, id) => {
          const start = performance.now();
          await Promise.all(endpoints.map(async endpoint => {
            const tag = tags.get(`${id}:${endpoint}`);
            const response = await fetch(`${base}${endpoint}`, { headers: { ...auth(id), ...(tag ? { 'If-None-Match': tag } : {}) } });
            if (!response.ok && response.status !== 304) throw new Error(`${endpoint}: ${response.status}`);
            const body = await response.arrayBuffer();
            const nextTag = response.headers.get('etag');
            if (mode === 'after' && nextTag && !nextTag.startsWith('W/')) tags.set(`${id}:${endpoint}`, nextTag);
            if (record) { bytes += body.byteLength; requests++; unchanged += Number(response.status === 304); }
          }));
          if (record) latencies.push(performance.now() - start);
        }));
        await wave(false);
        tags.clear();
        statements = 0;
        peakRss = process.memoryUsage.rss();
        const cpuStart = process.cpuUsage();
        for (let i = 0; i < 4; i++) await wave(true);
        const { user, system } = process.cpuUsage(cpuStart);
        latencies.sort((a, b) => a - b);
        console.log(JSON.stringify({ operation, users, requests, sql: statements, bytes, unchanged,
          processCpuMs: Math.round((user + system) / 1000), p95Ms: Math.round(latencies[Math.ceil(latencies.length * .95) - 1]),
          peakRssMiB: Math.round(Math.max(peakRss, process.memoryUsage.rss()) / 1048576) }));
      }
    }
  } finally { clearInterval(rssTimer); }
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (server?.listening) await new Promise(resolve => server.close(resolve));
  client.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 5 }).catch(error => {
    console.error(`No se pudo limpiar la base de prueba ${directory}: ${error.code}`);
  });
});
