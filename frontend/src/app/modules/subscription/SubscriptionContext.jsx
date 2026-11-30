import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { api } from "../../pages/api.js";
import { createVisiblePoller } from "../../utils/polling.js";
import { POS_CONTEXT_MAX_AGE_MS } from "../../utils/posPolling.js";
import { onResourceUpdate } from "../../utils/resourceUpdates.js";

const SubscriptionContext = createContext(undefined);
const EMPTY_STATUS = { cutoffDay: null, paidThrough: null, paymentWarning: false, isWarningPhase: false, isExpired: false, daysRemaining: 0 };

function readSession() {
  const token = localStorage.getItem("pos_token");
  try {
    const user = JSON.parse(localStorage.getItem("pos_user"));
    const role = user?.role === "Creador" ? "creator" : user?.role === "Admin" ? "admin" : user ? "employee" : null;
    return { token, role };
  } catch {
    return { token, role: null };
  }
}

export function SubscriptionProvider({ children }) {
  const [session, setSession] = useState(readSession);
  const [snapshot, setSnapshot] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const requestVersion = useRef(0);
  const saving = useRef(false);
  const lastLive = useRef(null);
  const lastConfirmation = useRef(0);
  const { token, role: userRole } = session;

  // Estos valores antiguos eran exclusivos de cada navegador y no representan la suscripción real.
  useEffect(() => {
    localStorage.removeItem("subscription_deadline");
    localStorage.removeItem("payment_warning");
  }, []);

  const setUserRole = useCallback((role) => {
    if (role) localStorage.setItem("userRole", role);
    else localStorage.removeItem("userRole");
    requestVersion.current += 1;
    setSession({ token: localStorage.getItem("pos_token"), role });
  }, []);

  const refreshSubscription = useCallback(async ({ signal } = {}) => {
    if (!token || saving.current) return;
    const version = ++requestVersion.current;
    try {
      const data = await api.get("/subscription/status", { signal });
      if (!signal?.aborted && version === requestVersion.current && localStorage.getItem("pos_token") === token) {
        lastConfirmation.current = Date.now();
        setSnapshot({ token, data, error: null });
      }
    } catch (error) {
      if (!signal?.aborted && version === requestVersion.current && localStorage.getItem("pos_token") === token) {
        setSnapshot((previous) => ({ token, data: previous?.token === token ? previous.data : null, error: error.message }));
      }
      if (signal) throw error;
    }
  }, [token]);

  useEffect(() => {
    const fallback = token ? createVisiblePoller(signal => {
      const live = lastLive.current;
      if (live?.token === token && Date.now() - live.at < POS_CONTEXT_MAX_AGE_MS) return;
      return refreshSubscription({ signal });
    }, 30000) : null;
    const offSubscription = onResourceUpdate("subscription", () => {
      lastLive.current = null;
      fallback?.wake(0);
    }, { local: false });
    const syncSession = () => {
      const next = readSession();
      setSession((previous) => previous.token === next.token && previous.role === next.role ? previous : next);
    };
    const handleStorage = (event) => {
      if (!event.key || ["pos_token", "pos_user", "userRole"].includes(event.key)) syncSession();
    };
    const handleExpired = (event) => {
      if (event.detail.token === token && localStorage.getItem("pos_token") === token && !saving.current) {
        requestVersion.current += 1;
        lastConfirmation.current = Date.now();
        lastLive.current = null;
        setSnapshot({ token, data: event.detail.subscription, error: null });
      }
    };
    const handleLive = ({ detail }) => {
      if (!detail.subscription || detail.token !== token || localStorage.getItem("pos_token") !== token ||
        saving.current || detail.startedAt < lastConfirmation.current) return;
      requestVersion.current++;
      lastLive.current = { token, at: Date.now() };
      setSnapshot(previous => previous?.data === detail.subscription && !previous.error ? previous
        : { token, data: detail.subscription, error: null });
    };
    window.addEventListener("storage", handleStorage);
    window.addEventListener("focus", syncSession);
    window.addEventListener("subscription:expired", handleExpired);
    window.addEventListener("pos:context", handleLive);
    return () => {
      requestVersion.current += 1;
      fallback?.stop();
      offSubscription();
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("focus", syncSession);
      window.removeEventListener("subscription:expired", handleExpired);
      window.removeEventListener("pos:context", handleLive);
    };
  }, [session, token, refreshSubscription]);

  const updateSubscription = useCallback(async (method, endpoint, patch) => {
    if (saving.current) throw new Error("Esperá a que termine el cambio anterior.");
    saving.current = true;
    setIsSaving(true);
    const version = ++requestVersion.current;
    try {
      const data = await api[method](`/subscription/${endpoint}`, patch);
      if (version === requestVersion.current && localStorage.getItem("pos_token") === token) {
        lastConfirmation.current = Date.now();
        setSnapshot({ token, data, error: null });
      }
      return data;
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  }, [token]);

  const current = token && snapshot?.token === token ? snapshot : null;
  return (
    <SubscriptionContext.Provider value={{
      ...(current?.data || EMPTY_STATUS),
      deadline: current?.data?.paidThrough || null,
      isLoading: Boolean(token && !current),
      hasStatus: Boolean(current?.data),
      error: current?.error || null,
      isSaving,
      userRole,
      setUserRole,
      refreshSubscription,
      setDeadline: (cutoffDay) => updateSubscription("put", "configure", { cutoffDay: Number(cutoffDay) }),
      renewSubscription: (payment = {}) => updateSubscription("post", "renew", payment),
      blockSubscription: () => updateSubscription("post", "block", {}),
      clearDeadline: () => updateSubscription("post", "unblock", {}),
      setPaymentWarning: (active) => updateSubscription("put", "payment-warning", { active }),
    }}>
      {children}
    </SubscriptionContext.Provider>
  );
}

export function useSubscription() {
  const context = useContext(SubscriptionContext);
  if (context === undefined) throw new Error("useSubscription debe usarse dentro de SubscriptionProvider");
  return context;
}
