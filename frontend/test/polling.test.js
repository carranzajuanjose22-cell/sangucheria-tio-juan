import assert from "node:assert/strict";
import { test } from "node:test";
import { createVisiblePoller } from "../src/app/utils/polling.js";
import { POS_ACTIVE_MS, POS_CLOSED_MS, POS_OPEN_IDLE_MS, posInterval } from "../src/app/utils/posPolling.js";

function clock() {
  const document = new EventTarget(), window = new EventTarget();
  document.hidden = false;
  let now = 1000000, id = 0, connected = true;
  const timers = new Map();
  return {
    document, window, now: () => now, online: () => connected,
    setTimer(run, delay) { timers.set(++id, { run, at: now + delay }); return id; },
    clearTimer(timer) { timers.delete(timer); },
    setOnline(value) { connected = value; window.dispatchEvent(new Event(value ? "online" : "offline")); },
    async advance(ms) {
      const end = now + ms;
      while (true) {
        const entry = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!entry) break;
        timers.delete(entry[0]);
        now = entry[1].at;
        await entry[1].run();
      }
      now = end;
    },
  };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test("visible POS adapts to recent activity and continues serving an unattended queue", () => {
  assert.equal(posInterval({ register_state: { isOpen: true }, pos_pending_orders: [{}] }, 0, 1e6), POS_ACTIVE_MS);
  assert.equal(posInterval({ register_state: { isOpen: true } }, 0, 1e6), POS_OPEN_IDLE_MS);
  assert.equal(posInterval({ register_state: { isOpen: false } }, 0, 1e6), POS_CLOSED_MS);
  assert.equal(posInterval({ register_state: { isOpen: false } }, 1e6 - 100, 1e6), POS_ACTIVE_MS);
});

test("pauses when hidden or offline and wakes once on focus and visibility", async () => {
  const env = clock();
  let reads = 0;
  const poller = createVisiblePoller(async () => { reads++; }, 15000, { environment: env });
  await settle();
  env.document.hidden = true;
  env.document.dispatchEvent(new Event("visibilitychange"));
  await env.advance(3600000);
  assert.equal(reads, 1);
  env.setOnline(false);
  env.document.hidden = false;
  env.document.dispatchEvent(new Event("visibilitychange"));
  await env.advance(300000);
  assert.equal(reads, 1);
  env.setOnline(true);
  env.window.dispatchEvent(new Event("focus"));
  await settle();
  assert.equal(reads, 2);
  poller.stop();
  await env.advance(300000);
  assert.equal(reads, 2);
});

test("honors Retry-After without overlap and aborts unnecessary work", async () => {
  const env = clock(), times = [];
  let signal;
  const poller = createVisiblePoller(async current => {
    signal = current;
    times.push(env.now());
    if (times.length === 1) throw Object.assign(new Error("rate limit"), { retryAfterMs: 45000 });
  }, POS_ACTIVE_MS, { environment: env });
  await settle();
  await env.advance(44000);
  env.window.dispatchEvent(new Event("focus"));
  poller.wake(0);
  assert.equal(times.length, 1);
  await env.advance(1000);
  assert.deepEqual(times, [1000000, 1045000]);
  assert.equal(signal.aborted, false);
  poller.stop();

  let active = 0, aborted = 0;
  const busy = createVisiblePoller(async requestSignal => {
    active++;
    await new Promise(resolve => requestSignal.addEventListener("abort", () => { aborted++; resolve(); }, { once: true }));
    active--;
  }, POS_ACTIVE_MS, { environment: env });
  busy.wake(0); busy.wake(0);
  assert.equal(active, 1);
  busy.stop();
  await settle();
  assert.equal(aborted, 1);
  assert.equal(active, 0);
});
