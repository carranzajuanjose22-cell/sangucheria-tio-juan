import { useState, useEffect, useRef, useCallback } from "react";
import { api } from "../pages/api.js";
import { createVisiblePoller } from "../utils/polling.js";
import { POS_ACTIVITY_MS, posInterval } from "../utils/posPolling.js";
import { onResourceUpdate } from "../utils/resourceUpdates.js";

const DEFAULT_KEYS = ["register_state", "pos_sales", "pos_expenses", "pos_pending_orders"];
const empty = key => key === "register_state" ? null : [];

export function getPosSnapshot(keys, options) {
  return api.get(`/store/snapshot?keys=${[...keys].sort().join(",")}`, options);
}

export function usePosStore(options = {}) {
  const {
    enabled = true,
    readOnly = false,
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
  const turn = useRef(null);
  const lastActivity = useRef(Date.now());
  const poller = useRef(null);

  const applyChanges = useCallback(changes => {
    sequence.current++;
    lastSnapshot.current = null;
    turn.current = { ...turn.current, ...changes };
    setData(prev => ({ ...prev, ...changes }));
    lastActivity.current = Date.now();
    poller.current?.reschedule();
    setError(null);
  }, []);

  const refresh = useCallback(async (signal) => {
    if (!enabled) return;

    const request = ++sequence.current;
    const isCurrent = () => mountedRef.current && sequence.current === request && !signal?.aborted;
    try {
      const token = localStorage.getItem("pos_token");
      const startedAt = Date.now();
      const result = await api.get(readOnly ? "/store/pos/live?view=sales" : "/store/pos/live", { signal });
      if (!isCurrent()) return;
      if (result.subscription || result.attendance) {
        window.dispatchEvent(new CustomEvent("pos:context", { detail: {
          token, startedAt, subscription: result.subscription, attendance: result.attendance,
        } }));
      }
      if (result !== lastSnapshot.current) {
        if (lastSnapshot.current && result.turnTag !== lastSnapshot.current.turnTag) lastActivity.current = Date.now();
        lastSnapshot.current = result;
        const next = Object.fromEntries(Object.entries(result.turn).map(([key, value]) => [key, value ?? empty(key)]));
        turn.current = next;
        setData(prev => ({ ...prev, ...next }));
      }
      setError(null);
    } catch (err) {
      if (isCurrent()) setError(err.message || "Error al cargar datos del POS");
      throw err;
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [enabled, readOnly]);

  useEffect(() => {
    mountedRef.current = true;
    if (!enabled) return;
    const controller = createVisiblePoller(refresh, () => readOnly ? 30000 : posInterval(turn.current, lastActivity.current));
    poller.current = controller;
    const stopResourceUpdates = onResourceUpdate("turn", () => controller.wake(0), { local: false });
    const stopAttendanceUpdates = onResourceUpdate("attendance", () => controller.wake(0), { local: false });
    const onActivity = () => {
      const wasIdle = Date.now() - lastActivity.current >= POS_ACTIVITY_MS;
      lastActivity.current = Date.now();
      if (wasIdle && !readOnly) controller.wake();
    };
    window.addEventListener("pointerdown", onActivity);
    window.addEventListener("keydown", onActivity);

    return () => {
      mountedRef.current = false;
      sequence.current++;
      poller.current = null;
      controller.stop();
      stopResourceUpdates();
      stopAttendanceUpdates();
      window.removeEventListener("pointerdown", onActivity);
      window.removeEventListener("keydown", onActivity);
    };
  }, [enabled, refresh, readOnly]);

  return {
    ...data,
    loading,
    error,
    applyChanges,
    refresh: () => poller.current?.wake(0),
  };
}
