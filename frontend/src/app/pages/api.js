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

function handleSessionExpired() {
  localStorage.removeItem("pos_token");
  localStorage.removeItem("pos_user");
  window.location.href = "/";
}

async function request(method, endpoint, data, requestToken, snapshot, version) {
  const options = {
    method,
    headers: {
      ...(data !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(requestToken ? { Authorization: `Bearer ${requestToken}` } : {}),
      ...(snapshot ? { "If-None-Match": snapshot.tag } : {}),
    },
    ...(endpoint.startsWith("/subscription") ? { cache: "no-store" } : {}),
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  let response;
  try {
    response = await fetch(`${API_URL}${endpoint}`, options);
  } catch {
    throw new Error("No se pudo conectar con el servidor. Revisá tu conexión a internet.");
  }

  if (response.status === 401 && endpoint !== "/auth/login") {
    if (getToken() === requestToken) handleSessionExpired();
    throw new Error("Sesión expirada");
  }

  if (response.status === 304 && snapshot) return snapshot.data;

  if (!response.ok) {
    const errData = await response.json().catch(() => null);
    if (errData?.code === "SUBSCRIPTION_EXPIRED" && errData.subscription) {
      window.dispatchEvent(new CustomEvent("subscription:expired", { detail: { subscription: errData.subscription, token: requestToken } }));
    }
    throw Object.assign(new Error(errData?.error || `Error en la petición ${method}`), { status: response.status });
  }

  if (method !== "GET") {
    writeVersion++;
    reads.clear();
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

function get(endpoint) {
  const token = getToken();
  if (cacheToken !== token) {
    cacheToken = token;
    reads.clear();
    snapshots.clear();
  }
  const pending = reads.get(endpoint);
  if (pending) return pending;
  const result = request("GET", endpoint, undefined, token, snapshots.get(endpoint), writeVersion).finally(() => {
    if (reads.get(endpoint) === result) reads.delete(endpoint);
  });
  reads.set(endpoint, result);
  return result;
}

export const api = {
  get,
  post: (endpoint, data) => request("POST", endpoint, data, getToken()),
  put: (endpoint, data) => request("PUT", endpoint, data, getToken()),
  delete: (endpoint) => request("DELETE", endpoint, undefined, getToken()),
};
