import { useState, useEffect, useRef, useCallback } from "react";
import { api } from "../pages/api.js";
import { pollVisible } from "../utils/polling.js";

const DEFAULT_POLL_MS = 5000;
const DEFAULT_KEYS = ["register_state", "pos_sales", "pos_expenses", "pos_pending_orders"];
const empty = key => key === "register_state" ? null : [];

export function getPosSnapshot(keys) {
  return api.get(`/store/snapshot?keys=${[...keys].sort().join(",")}`);
}

export function usePosStore(options = {}) {
  const {
    enabled = true,
    pollMs = DEFAULT_POLL_MS,
    keys = DEFAULT_KEYS,
  } = options;

  const [data, setData] = useState(() =>
    Object.fromEntries(
      keys.map((key) => [key, empty(key)])
    )
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const mountedRef = useRef(true);
  const sequence = useRef(0);
  const lastSnapshot = useRef(null);
  const keyList = keys.join(",");

  const refresh = useCallback(async () => {
    if (!enabled) return;

    const request = ++sequence.current;
    const isCurrent = () => mountedRef.current && sequence.current === request;
    try {
      const result = await getPosSnapshot(keyList.split(","));
      if (!isCurrent()) return;
      if (result !== lastSnapshot.current) {
        lastSnapshot.current = result;
        const next = Object.fromEntries(Object.entries(result).map(([key, value]) => [key, value ?? empty(key)]));
        setData(prev => ({ ...prev, ...next }));
      }
      setError(null);
    } catch (err) {
      if (isCurrent()) setError(err.message || "Error al cargar datos del POS");
      return false;
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [enabled, keyList]);

  useEffect(() => {
    mountedRef.current = true;
    const stop = enabled ? pollVisible(refresh, pollMs) : () => {};

    return () => {
      mountedRef.current = false;
      sequence.current++;
      stop();
    };
  }, [enabled, refresh, pollMs]);

  return {
    ...data,
    loading,
    error,
    refresh,
  };
}
