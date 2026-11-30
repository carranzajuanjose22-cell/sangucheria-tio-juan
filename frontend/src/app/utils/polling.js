const lowConsumption = import.meta.env.VITE_LOW_CONSUMPTION === "1";

export function pollVisible(load, intervalMs, { secondary = false } = {}) {
  const delay = lowConsumption && secondary ? intervalMs * 3 : intervalMs;
  let timer;
  let running = false;
  let stopped = false;
  let failures = 0;

  const schedule = () => {
    if (!stopped && !document.hidden) {
      timer = setTimeout(tick, delay * 2 ** Math.min(failures, 3));
    }
  };
  const tick = async () => {
    if (stopped || running || document.hidden) return;
    running = true;
    try { failures = (await load()) === false ? failures + 1 : 0; }
    catch { failures++; }
    finally { running = false; schedule(); }
  };
  const onVisibility = () => {
    clearTimeout(timer);
    if (!document.hidden) tick();
  };
  document.addEventListener("visibilitychange", onVisibility);
  tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
