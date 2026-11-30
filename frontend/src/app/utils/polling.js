const lowConsumption = import.meta.env?.VITE_LOW_CONSUMPTION === "1";

export function createVisiblePoller(load, interval, { secondary = false, environment } = {}) {
  const env = environment ?? {
    document, window, online: () => navigator.onLine !== false, now: Date.now,
    setTimer: (callback, milliseconds) => window.setTimeout(callback, milliseconds),
    clearTimer: timer => window.clearTimeout(timer),
  };
  const delay = () => (typeof interval === "function" ? interval() : interval) * (lowConsumption && secondary ? 3 : 1);
  let timer;
  let controller;
  let stopped = false;
  let lastAttempt = -Infinity;
  let retryAt = 0;
  let failures = 0;
  let queued = false;
  const available = () => !stopped && !env.document.hidden && env.online();

  function schedule(at = Math.max(lastAttempt + delay(), retryAt)) {
    env.clearTimer(timer);
    if (available()) timer = env.setTimer(tick, Math.max(0, at - env.now()));
  }

  async function tick(force = false) {
    if (!available()) return;
    if (controller) { queued ||= force; return; }
    if (env.now() < retryAt) { schedule(); return; }
    env.clearTimer(timer);
    controller = new AbortController();
    const { signal } = controller;
    lastAttempt = env.now();
    try {
      if ((await load(signal)) === false) throw new Error("Polling failed");
      if (!signal.aborted) { failures = 0; retryAt = 0; }
    } catch (error) {
      if (!signal.aborted) {
        failures++;
        const delayOnFailure = Math.min(300000, Math.max(15000, delay()) * 2 ** Math.min(failures, 4));
        retryAt = env.now() + Math.max(delayOnFailure, error?.retryAfterMs || 0);
      }
    } finally {
      controller = undefined;
      const pending = queued;
      queued = false;
      if (pending && available() && env.now() >= retryAt) tick();
      else schedule();
    }
  }

  const wake = (maxAge = 8000) => {
    if (env.now() - lastAttempt >= maxAge) tick(maxAge === 0);
  };
  const pause = () => {
    env.clearTimer(timer);
    controller?.abort();
  };
  const onVisibility = () => {
    if (!available()) pause();
    else { schedule(); wake(); }
  };
  env.document.addEventListener("visibilitychange", onVisibility);
  env.window.addEventListener("focus", onVisibility);
  env.window.addEventListener("online", onVisibility);
  env.window.addEventListener("offline", pause);
  tick();
  return {
    wake,
    reschedule: () => { if (!controller) schedule(); },
    stop() {
      stopped = true;
      pause();
      env.document.removeEventListener("visibilitychange", onVisibility);
      env.window.removeEventListener("focus", onVisibility);
      env.window.removeEventListener("online", onVisibility);
      env.window.removeEventListener("offline", pause);
    },
  };
}

export function pollVisible(load, interval, options) {
  return createVisiblePoller(load, interval, options).stop;
}
