'use strict';

// HTTP requests hit a real Express process with a disposable local database. The
// schedule clock advances without waiting the duration of a commercial shift.
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { mkdtempSync } = require('node:fs');
const { rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { setMaxListeners } = require('node:events');
const jwt = require('jsonwebtoken');

const phase = process.argv[2] || '2';
assert.ok(['0', '1', '2'].includes(phase));
const fullDay = process.argv.includes('--day');
const transactions = process.argv.includes('--transactions');
const appRoot = resolve(process.argv.slice(3).find(arg => !arg.startsWith('--')) || join(__dirname, '..'));
assert.ok(!fullDay || phase === '2');
assert.ok(!transactions || fullDay);
const directory = mkdtempSync(join(tmpdir(), 'tio-invocations-'));
const origin = 'http://frontend.invalid';
const startedAt = '2026-11-29T10:00:00.000Z';
const { createServer } = require('node:http');
process.env.VERCEL = '1';
process.env.TURSO_DATABASE_URL = `file:${join(directory, 'synthetic.db').replaceAll('\\', '/')}`;
process.env.TURSO_AUTH_TOKEN = 'local-only';
process.env.JWT_SECRET = 'local-invocation-benchmark';

const { client } = require(join(appRoot, 'src/db'));
const { ensureTables } = require(join(appRoot, 'src/models/migrate'));
let server, url;
let outage = false;

const LEGACY_TURN = ['register_state', 'pos_sales', 'pos_expenses', 'pos_pending_orders'];
const PREVIOUS_SCHEDULE = [
  ['/inputs', 10000], ['/payments', 30000], ['/catalog/MIGA', 30000],
  ['/catalog/OTROS', 30000], ['/catalog/PROMOCIONES', 30000],
  ['/subscription/status', 30000], ['/attendance/me?view=active', 15000],
];

function createClock() {
  let now = 1000000, id = 0;
  const timers = new Map();
  const document = new EventTarget(), window = new EventTarget();
  setMaxListeners(0, document, window);
  document.hidden = false;
  return {
    document, window, now: () => now, online: () => true,
    setTimer(run, delay) { timers.set(++id, { run, at: now + delay }); return id; },
    clearTimer(timer) { timers.delete(timer); },
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const at = Math.min(...[...timers.values()].map(timer => timer.at));
        if (at >= end) break;
        now = at;
        const runs = [];
        for (const [key, timer] of timers) if (timer.at === at) {
          timers.delete(key);
          runs.push(timer.run());
        }
        await Promise.all(runs);
      }
      now = end;
    },
  };
}

async function setup() {
  await ensureTables();
  const sampleSales = Array.from({ length: 40 }, (_, id) => ({ id: `seed-${id}`, date: startedAt,
    total: 10, paymentMethod: 'Efectivo', items: [{ id: 'food', name: 'Producto sintético', quantity: 1, price: 10 }] }));
  await client.batch([
    "UPDATE Subscription SET paidThrough='2099-01-01' WHERE id='main'",
    "INSERT INTO Catalog (id,type,data) VALUES ('m','MIGA','{}'),('o','OTROS','{}'),('p','PROMOCIONES','{}')",
    ...Array.from({ length: 8 }, (_, id) => [
      { sql: 'INSERT INTO User(id,name,email,role) VALUES (?,?,?,?)', args: [`employee-${id}`, `Sintético ${id}`, `${id}@local.test`, 'Usuario'] },
      { sql: 'INSERT INTO AttendanceShift(id,employee_id,employee_name,started_at,created_at) VALUES (?,?,?,?,?)',
        args: [`shift-${id}`, `employee-${id}`, `Sintético ${id}`, Date.parse(startedAt), Date.parse(startedAt)] },
    ]).flat(),
    { sql: 'INSERT INTO cloud_store VALUES (?,?)', args: ['pos_sales', JSON.stringify(sampleSales)] },
  ], 'write');
  const app = require(join(appRoot, 'src/index'));
  server = createServer((req, res) => {
    if (outage && req.method !== 'OPTIONS') {
      res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '45', 'Access-Control-Allow-Origin': '*' });
      return res.end('{"error":"Interrupción sintética"}');
    }
    return app(req, res);
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  url = `http://127.0.0.1:${server.address().port}/api`;
}

async function setRegister(isOpen) {
  await client.execute({ sql: 'INSERT INTO cloud_store VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
    args: ['register_state', JSON.stringify({ isOpen, openedAt: startedAt, initialCash: 100 })] });
}

function makeClient(id, env, counts) {
  const token = jwt.sign({ userId: `employee-${id}`, role: 'Usuario' }, process.env.JWT_SECRET);
  const validators = new Map(), cors = new Map();
  return async (path, { signal, body } = {}) => {
    const method = body ? 'POST' : 'GET';
    const validator = validators.get(path);
    const requestHeaders = ['authorization', ...(body ? ['content-type'] : []), ...(validator && !body ? ['if-none-match'] : [])];
    const preflightKey = JSON.stringify([path, method, requestHeaders]);
    if (!(cors.get(preflightKey) > env.now())) {
      const options = await fetch(url + path, { signal, method: 'OPTIONS', headers: {
        Origin: origin, 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': requestHeaders.join(','),
      } });
      assert.equal(options.status, 204);
      counts.options++;
      cors.set(preflightKey, env.now() + 1000 * Number(options.headers.get('Access-Control-Max-Age') || 5));
    }
    const response = await fetch(url + path, { signal, method, body: body && JSON.stringify(body), headers: {
      Origin: origin, Authorization: `Bearer ${token}`,
      ...(validator && !body && { 'If-None-Match': validator.etag }), ...(body && { 'Content-Type': 'application/json' }),
    } });
    counts[method.toLowerCase()]++;
    counts.paths[path] = (counts.paths[path] || 0) + 1;
    if (response.status === 304) { counts.notModified++; return validator.value; }
    const data = await response.json();
    if (!response.ok) {
      const error = Object.assign(new Error(data.error), { status: response.status, retryAfterMs: 1000 * Number(response.headers.get('Retry-After')) });
      counts.errors++;
      throw error;
    }
    const etag = response.headers.get('etag');
    if (etag && !etag.startsWith('W/')) validators.set(path, { etag, value: data });
    return data;
  };
}

async function main() {
  const frontend = join(__dirname, '../../frontend/src/app/utils');
  const { createVisiblePoller } = await import(pathToFileURL(join(frontend, 'polling.js')));
  const { POS_CONFIG_MS, POS_CONTEXT_MAX_AGE_MS, posInterval } = await import(pathToFileURL(join(frontend, 'posPolling.js')));
  await setup();
  for (const terminals of fullDay ? [4] : [1, 2, 4, 8]) {
    for (const sample of fullDay ? ['active'] : ['active', 'idle-open', 'idle-closed', 'hidden', ...(phase === '2' ? ['outage'] : [])]) {
      const counts = { get: 0, post: 0, options: 0, notModified: 0, errors: 0, paths: {} };
      const env = createClock();
      const polls = [];
      await setRegister(sample !== 'idle-closed');
      env.document.hidden = sample === 'hidden' && phase !== '0';
      outage = sample === 'outage';
      const bootstrap = [];
      const cpuStart = process.cpuUsage(), wallStart = performance.now();
      const durationMinutes = fullDay ? 1440 : sample === 'active' || sample === 'outage' ? 6 : 30;
      for (let id = 0; id < terminals; id++) {
        const request = makeClient(id, env, counts);
        let turn, lastLive = 0;
        let lastActivity = env.now();
        const poll = (fn, ms) => {
          let resolveFirst;
          bootstrap.push(new Promise(resolve => { resolveFirst = resolve; }));
          if (env.document.hidden) resolveFirst();
          polls.push(createVisiblePoller(async signal => {
            try { await fn(signal); } finally { resolveFirst(); }
          }, ms, { environment: env }));
        };
        if (phase === '2') {
          poll(async signal => {
            const live = await request('/store/pos/live', { signal });
            turn = live.turn;
            lastLive = env.now();
          }, () => posInterval(turn, sample === 'active' ? env.now() : lastActivity, env.now()));
          poll(signal => request('/store/pos/config', { signal }), POS_CONFIG_MS);
          for (const path of ['/attendance/me?view=active', '/subscription/status']) {
            poll(signal => {
              if (env.now() - lastLive >= POS_CONTEXT_MAX_AGE_MS) return request(path, { signal });
            }, 30000);
          }
          if (transactions) {
            let operation = 0;
            const write = async () => {
              const item = { id: `synthetic-${id}-${++operation}`, date: startedAt, total: 10,
                paymentMethod: 'Efectivo', items: [{ id: 'food', name: 'Producto sintético', price: 10, quantity: 1 }] };
              await request('/store/pos/operation', { body: { kind: 'sale', openedAt: startedAt, item } });
              env.setTimer(write, 600000);
            };
            env.setTimer(write, 60000);
          }
        } else {
          const paths = phase === '0' ? LEGACY_TURN.map(key => `/store/${key}`) : [
            `/store/snapshot?keys=${[...LEGACY_TURN].sort().join(',')}`,
          ];
          poll(signal => Promise.all(paths.map(path => request(path, { signal }))), 5000);
          for (const [path, ms] of PREVIOUS_SCHEDULE) {
            const endpoint = phase === '0' && path.startsWith('/attendance/me') ? '/attendance/me' : path;
            poll(signal => request(endpoint, { signal }), ms);
          }
        }
      }
      await Promise.all(bootstrap);
      if (fullDay) {
        let previous = 0;
        for (const hours of [8, 12, 16, 24]) {
          await env.advance((hours - previous) * 3600000);
          previous = hours;
          console.log(JSON.stringify({ phase, terminals, hours, transactions, ...counts,
            cpuMs: Math.round(Object.values(process.cpuUsage(cpuStart)).reduce((sum, value) => sum + value, 0) / 1000) }));
        }
      } else if (sample === 'outage') {
        await env.advance(180000);
        outage = false;
        await env.advance(180000);
      } else {
        await env.advance(durationMinutes * 60000);
      }
      for (const poll of polls) poll.stop();
      console.log(JSON.stringify({ phase, terminals, sample, durationMinutes, ...counts,
        cpuMs: Math.round(Object.values(process.cpuUsage(cpuStart)).reduce((sum, value) => sum + value, 0) / 1000),
        wallMs: Math.round(performance.now() - wallStart) }));
    }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  client.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
});
