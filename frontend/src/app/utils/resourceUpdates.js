const key = "pos_resource_update";

export function notifyResource(resource) {
  window.dispatchEvent(new CustomEvent(key, { detail: resource }));
  // Only an invalidation hint crosses tabs. Each tab authorizes its own read.
  try { localStorage.setItem(key, JSON.stringify([resource, crypto.randomUUID()])); } catch {}
}

export function onResourceUpdate(resource, callback, { local = true } = {}) {
  const onLocal = event => { if (event.detail === resource) callback(); };
  const onStorage = event => {
    if (event.key !== key || !event.newValue) return;
    try { if (JSON.parse(event.newValue)[0] === resource) callback(); } catch {}
  };
  if (local) window.addEventListener(key, onLocal);
  window.addEventListener("storage", onStorage);
  return () => {
    if (local) window.removeEventListener(key, onLocal);
    window.removeEventListener("storage", onStorage);
  };
}
