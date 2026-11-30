import { notifyResource } from "../utils/resourceUpdates.js";

const API_URL =
  import.meta.env.VITE_API_URL ||
  (import.meta.env.DEV ? "/api" : "https://sangucheria-tio-juan.vercel.app/api");

function getToken() {
  return localStorage.getItem("pos_token");
}

const reads = new Map();
const snapshots = new Map();
let cacheToken;
let writeVersion = 0;
let unavailable;
let failures = 0;

function retryAfter(value) {
  if (!value) return 0;
  const time = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(time) ? Math.min(86400000, Math.max(0, time)) : 0;
}

function deferReads(error) {
  failures++;
  const delay = Math.max(error.retryAfterMs || 0, 30000 * 2 ** Math.min(failures - 1, 3));
  unavailable = { until: Date.now() + delay, error };
}

function publishWrite(endpoint, data) {
  const resource = endpoint.split("/")[1];
  if (resource === "store") notifyResource(endpoint.includes("append-purchase") ? "purchases" : "turn");
  if (resource === "store" && (data?.kind === "close" || endpoint.endsWith("/close-register"))) notifyResource("closure");
  if (["catalog", "inputs", "payments"].includes(resource)) notifyResource("config");
  if (resource === "attendance" || resource === "subscription") notifyResource(resource);
}

function handleSessionExpired() {
  localStorage.removeItem("pos_token");
  localStorage.removeItem("pos_user");
  localStorage.removeItem("userRole");
  window.location.href = "/";
}

async function request(method, endpoint, data, requestToken, snapshot, version, signal) {
  const options = {
    method,
    headers: {
      ...(data !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(requestToken ? { Authorization: `Bearer ${requestToken}` } : {}),
      ...(snapshot ? { "If-None-Match": snapshot.tag } : {}),
    },
    ...(endpoint.startsWith("/subscription") ? { cache: "no-store" } : {}),
    signal,
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  let response;
  try {
    response = await fetch(`${API_URL}${endpoint}`, options);
  } catch (cause) {
    if (cause.name === "AbortError") throw cause;
    const error = new Error("No se pudo conectar con el servidor. Revisá tu conexión a internet.");
    if (method === "GET" && cacheToken === requestToken) deferReads(error);
    throw error;
  }

  if (response.status === 401 && endpoint !== "/auth/login") {
    if (getToken() === requestToken) handleSessionExpired();
    throw Object.assign(new Error("Sesión expirada"), { status: 401 });
  }

  if (!response.ok) {
    if (response.status === 304 && snapshot) {
      if (cacheToken === requestToken) { failures = 0; unavailable = undefined; }
      return snapshot.data;
    }
    const errData = await response.json().catch(() => null);
    if (errData?.code === "SUBSCRIPTION_EXPIRED" && errData.subscription) {
      window.dispatchEvent(new CustomEvent("subscription:expired", { detail: { subscription: errData.subscription, token: requestToken } }));
    }
    const error = Object.assign(new Error(errData?.error || `Error en la petición ${method}`), {
      status: response.status, code: errData?.code, retryAfterMs: retryAfter(response.headers.get("Retry-After")),
    });
    if (method === "GET" && cacheToken === requestToken &&
      (response.status === 429 || response.status === 503 || (response.status === 402 && !errData))) {
      deferReads(error);
    }
    if (error.code === "POS_ATTENDANCE_DENIED" && getToken() === requestToken) {
      window.dispatchEvent(new CustomEvent("pos:attendance-denied", { detail: { token: requestToken, message: error.message } }));
    }
    throw error;
  }

  if (cacheToken === requestToken) { failures = 0; unavailable = undefined; }
  if (method !== "GET") {
    writeVersion++;
    reads.clear();
    publishWrite(endpoint, data);
  }
  if (response.status === 204) return null;
  const result = await response.json();
  const tag = response.headers.get("ETag");
  if (tag && endpoint.startsWith("/store/") && !tag.startsWith("W/") && method === "GET"
    && cacheToken === requestToken && writeVersion === version) {
    snapshots.delete(endpoint);
    snapshots.set(endpoint, { tag, data: result });
    if (snapshots.size > 8) snapshots.delete(snapshots.keys().next().value);
  }
  return result;
}

function get(endpoint, { signal } = {}) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  const token = getToken();
  if (cacheToken !== token) {
    cacheToken = token;
    reads.clear();
    snapshots.clear();
    unavailable = undefined;
    failures = 0;
  }
  if (unavailable?.until > Date.now()) {
    return Promise.reject(Object.assign(new Error(unavailable.error.message), {
      status: unavailable.error.status, retryAfterMs: unavailable.until - Date.now(),
    }));
  }
  let pending = reads.get(endpoint);
  if (!pending || pending.controller.signal.aborted) {
    const controller = new AbortController();
    const deadline = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
    const entry = { controller, users: 0 };
    entry.result = request("GET", endpoint, undefined, token, snapshots.get(endpoint), writeVersion, deadline).finally(() => {
      if (reads.get(endpoint) === entry) reads.delete(endpoint);
    });
    reads.set(endpoint, entry);
    pending = entry;
  }
  pending.users++;
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      release();
      reject(signal.reason);
    };
    const release = () => {
      signal?.removeEventListener("abort", onAbort);
      pending.users--;
      if (!pending.users && reads.get(endpoint) === pending) pending.controller.abort();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    pending.result.then(
      value => { if (!signal?.aborted) { release(); resolve(value); } },
      error => { if (!signal?.aborted) { release(); reject(error); } }
    );
  });
}

export const api = {
  get,
  post: (endpoint, data) => request("POST", endpoint, data, getToken()),
  put: (endpoint, data) => request("PUT", endpoint, data, getToken()),
  delete: (endpoint) => request("DELETE", endpoint, undefined, getToken()),
};
