import { useState, useEffect, useRef } from "react";
import { DollarSign, Package, Users, CreditCard, Wallet, TrendingUp, TrendingDown, ArrowRight, ShoppingCart, X, Calendar, ChevronRight, History } from "lucide-react";
import { nonNegative, isAllowedDecimalInput, formatMoney, formatMoneyDebit, formatInputNumber, parseInputNumber } from "../utils/numbers.js";
import { api } from "./api.js";
import { AttendanceSummary } from "../components/AttendanceSummary.jsx";
import { isDateInRange } from "../utils/dateRanges.js";
import { getPosSnapshot } from "../hooks/usePosStore.js";
import { pollVisible } from "../utils/polling.js";

const LIVE_KEYS = ["register_state", "pos_sales", "pos_expenses"];
const HISTORY_KEYS = [...LIVE_KEYS, "pos_purchases"];
const registerVersion = state => state?.lastClosure?.registerId ?? state?.openedAt ?? null;

async function loadClosedRegisters(includeOlder, signal) {
  const from = new Date();
  from.setDate(from.getDate() - 90);
  from.setHours(0, 0, 0, 0);
  const query = new URLSearchParams(includeOlder ? {} : { from: from.toISOString() });
  const registers = [];
  let offset = 0;
  while (offset !== null && !signal.aborted) {
    query.set("offset", offset);
    const result = await api.get(`/store/register-statistics?${query}`, { signal });
    registers.push(...result.items);
    offset = result.next;
  }
  return registers;
}

export function Statistics() {
  const [registers, setRegisters] = useState([]);
  const [currentSales, setCurrentSales] = useState([]);
  const [services, setServices] = useState([]);
  const [purchases, setPurchases] = useState([]);
  const [dateRange, setDateRange] = useState("week");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [purchaseDesc, setPurchaseDesc] = useState("");
  const [purchaseAmount, setPurchaseAmount] = useState("");
  const [catalog, setCatalog] = useState(null);
  const [currentExpenses, setCurrentExpenses] = useState([]);
  const [histPeriod, setHistPeriod] = useState("week");
  const [expandedPeriodKey, setExpandedPeriodKey] = useState(null);

  const [historyReady, setHistoryReady] = useState(false);
  const [includeOlder, setIncludeOlder] = useState(false);
  const [loadError, setLoadError] = useState("");
  const writingPurchase = useRef(false);
  const purchaseVersion = useRef(0);

  useEffect(() => {
    let mounted = true;
    let lastHistory = 0;
    let lastRegister;
    let previous;
    setHistoryReady(false);
    const load = async signal => {
      const version = purchaseVersion.current;
      try {
        let history = Date.now() - lastHistory >= 120000;
        let result = await getPosSnapshot(history ? HISTORY_KEYS : LIVE_KEYS, { signal });
        let closedRegisters;
        const currentRegister = registerVersion(result.register_state);
        if (currentRegister !== lastRegister) {
          closedRegisters = await loadClosedRegisters(includeOlder, signal);
          if (!mounted || signal.aborted) return;
          result = await getPosSnapshot(HISTORY_KEYS, { signal });
          if (registerVersion(result.register_state) !== currentRegister) return;
          history = true;
        }
        if (!mounted || signal.aborted || version !== purchaseVersion.current || writingPurchase.current) return;
        if (closedRegisters) {
          lastRegister = currentRegister;
          setRegisters(closedRegisters);
          setHistoryReady(true);
        }
        if (history) {
          lastHistory = Date.now();
          setPurchases(result.pos_purchases || []);
        }
        if (result !== previous) {
          previous = result;
          setCurrentSales(result.pos_sales || []);
          setCurrentExpenses(result.pos_expenses || []);
        }
        setLoadError("");
      } catch (error) {
        if (mounted && !signal.aborted) setLoadError(error.message);
        throw error;
      }
    };
    const stop = pollVisible(load, 30000, { secondary: true });
    return () => { mounted = false; stop(); };
  }, [includeOlder]);

  useEffect(() => {
    let mounted = true;
    const stopCatalog = pollVisible(async signal => {
      try { const data = await api.get("/catalog/MIGA", { signal }); if (mounted && !signal.aborted) setCatalog(data); }
      catch (error) { if (error.status === 404 && mounted) setCatalog(null); else throw error; }
    }, 180000, { secondary: true });
    return () => { mounted = false; stopCatalog(); };
  }, []);

  useEffect(() => {
    api.get("/services")
      .then((data) => setServices(data))
      .catch(() => {});
  }, []);


  const isInSelectedRange = (dateInput) => isDateInRange(dateInput, dateRange);

  const getFilteredRegisters = () => {
    if (dateRange === "all") return registers;
    return registers.filter((r) => isInSelectedRange(r.date));
  };

  const filteredRegisters = getFilteredRegisters();

  const getFilteredCurrentSales = () => {
    if (dateRange === "all") return currentSales;
    return currentSales.filter((s) => isInSelectedRange(s.date));
  };

  const filteredSales = [
    ...filteredRegisters.flatMap((r) => r.sales || []),
    ...getFilteredCurrentSales(),
  ];

  const getFilteredPurchases = () => {
    if (dateRange === "all") return purchases;
    return purchases.filter((p) => isInSelectedRange(p.date));
  };

  const filteredPurchases = getFilteredPurchases();
  const totalPurchases = filteredPurchases.reduce((sum, p) => sum + p.amount, 0);
  const totalRevenue = filteredSales.reduce((sum, sale) => sum + sale.total, 0);
  const filteredCurrentExpenses = (() => {
    if (dateRange === "all") return currentExpenses;
    return currentExpenses.filter((e) => isInSelectedRange(e.date));
  })();
  const totalVariableExpenses =
    filteredRegisters.reduce((sum, r) => sum + (r.totalExpenses || 0), 0) +
    filteredCurrentExpenses.reduce((sum, e) => sum + e.amount, 0);
  const monthlyFixedExpenses = services.reduce((sum, s) => sum + (s.cost || 0), 0);
  const netBalance = totalRevenue - totalVariableExpenses - totalPurchases;
  const productsSold = filteredSales.reduce((sum, sale) => sum + sale.items.reduce((s2, item) => s2 + item.quantity, 0), 0);

  let totalEfectivo = 0, totalVirtual = 0;
  filteredSales.forEach((sale) => {
    if (sale.payments?.length > 0) {
      sale.payments.forEach((p) => { if (p.method.toLowerCase() === "efectivo") totalEfectivo += p.amount; else totalVirtual += p.amount; });
    } else {
      if (sale.paymentMethod?.toLowerCase() === "efectivo") totalEfectivo += sale.total;
      else totalVirtual += sale.total;
    }
  });

  let totalDocenas = 0;
  filteredSales.forEach((sale) => {
    sale.items.forEach((item) => {
      let matched = false;
      if (catalog) {
        const baseId = item.id.split("-")[0];
        catalog.varieties?.forEach((v) => {
          const pres = v.presentations.find((p) => p.id === baseId);
          if (pres && pres.name.toLowerCase() === "docena") {
            totalDocenas += item.quantity;
            matched = true;
          }
        });
      }
      if (!matched) {
        const n = item.name.toLowerCase();
        if (n.includes("docena") && !n.includes("media")) totalDocenas += item.quantity;
      }
    });
  });
  const tachosMayonesa = Math.floor(totalDocenas / 3);

  const productStats = {};
  filteredSales.forEach((sale) => {
    sale.items.forEach((item) => {
      if (!productStats[item.name]) productStats[item.name] = 0;
      productStats[item.name] += item.quantity;
    });
  });
  const allProducts = Object.entries(productStats)
    .map(([name, quantity]) => ({ name, quantity }))
    .sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name, "es"));

  const handleRegisterPurchase = async () => {
    const amount = nonNegative(parseInputNumber(purchaseAmount));
    if (!purchaseDesc.trim() || amount <= 0) { alert("Por favor ingresa una etiqueta y un monto válido"); return; }
    if (!historyReady || writingPurchase.current) return;
    writingPurchase.current = true;
    purchaseVersion.current++;
    try {
      const newPurchase = { id: Math.random().toString(36).substr(2, 9), date: new Date().toISOString(), description: purchaseDesc.trim(), amount };
      const { purchases: updated } = await api.post("/store/operations/append-purchase", { purchase: newPurchase });
      setPurchases(updated);
      setPurchaseDesc(""); setPurchaseAmount(""); setIsModalOpen(false);
    } catch (err) {
      alert("Error al registrar la compra. Revisa tu conexión.");
    } finally { writingPurchase.current = false; }
  };

  const rangeButtons = [
    { id: "today", label: "Hoy" },
    { id: "week", label: "Esta Semana" },
    { id: "month", label: "Este Mes" },
    { id: "all", label: "Todo" },
  ];

  // --- Histórico por período ---
  const getHistPeriodKey = (dateStr) => {
    const d = new Date(dateStr);
    if (histPeriod === "day") return d.toISOString().split("T")[0];
    if (histPeriod === "week") {
      const diff = (d.getDay() + 6) % 7;
      const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - diff);
      return monday.toISOString().split("T")[0];
    }
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  };

  const buildHistGroups = () => {
    const groups = {};
    const ensure = (key) => {
      if (!groups[key]) groups[key] = { key, sales: [], purchases: [], variableExpenses: 0, closedRegisters: 0 };
    };
    registers.forEach((r) => {
      const key = getHistPeriodKey(r.date);
      ensure(key);
      groups[key].sales.push(...(r.sales || []));
      groups[key].variableExpenses += r.totalExpenses || 0;
      groups[key].closedRegisters += 1;
    });
    currentSales.forEach((s) => {
      const key = getHistPeriodKey(s.date);
      ensure(key);
      groups[key].sales.push(s);
    });
    currentExpenses.forEach((e) => {
      const key = getHistPeriodKey(e.date);
      ensure(key);
      groups[key].variableExpenses += e.amount;
    });
    purchases.forEach((p) => {
      const key = getHistPeriodKey(p.date);
      ensure(key);
      groups[key].purchases.push(p);
    });
    return groups;
  };

  const formatHistKey = (key) => {
    if (histPeriod === "day") {
      return new Date(key + "T12:00:00").toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    }
    if (histPeriod === "week") {
      const monday = new Date(key + "T12:00:00");
      const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
      return `${monday.toLocaleDateString("es-AR", { day: "numeric", month: "short" })} – ${sunday.toLocaleDateString("es-AR", { day: "numeric", month: "short", year: "numeric" })}`;
    }
    const [year, month] = key.split("-");
    return new Date(+year, +month - 1, 1).toLocaleDateString("es-AR", { month: "long", year: "numeric" });
  };

  const histGroups = buildHistGroups();
  const histGroupsList = Object.values(histGroups).sort((a, b) => b.key.localeCompare(a.key));

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Estadísticas</h1>
          <p className="text-gray-500">Análisis de ventas y rendimiento</p>
        </div>
        <div className="flex gap-2">
          {rangeButtons.map(({ id, label }) => (
            <button key={id} onClick={() => { if (id === "all") setIncludeOlder(true); setDateRange(id); }} className={`px-4 py-2 rounded-lg font-medium transition-colors ${dateRange === id ? "bg-brand-1 text-white" : "bg-white text-gray-700 border border-gray-300 hover:bg-gray-50"}`}>{label}</button>
          ))}
        </div>
      </div>

      {loadError && <p role="alert" className="text-red-700">{loadError}</p>}
      {!historyReady && !loadError && <p role="status" className="text-gray-500">Cargando cierres para las estadísticas…</p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-6">
        {[
          { label: "Ingresos Totales", value: formatMoney(totalRevenue), icon: DollarSign, bg: "bg-green-100", color: "text-green-600" },
          { label: "Efectivo", value: formatMoney(totalEfectivo), icon: DollarSign, bg: "bg-emerald-100", color: "text-emerald-600" },
          { label: "Virtual", value: formatMoney(totalVirtual), icon: CreditCard, bg: "bg-brand-4", color: "text-brand-1" },
          { label: "Productos Vendidos", value: productsSold, icon: Package, bg: "bg-brand-4", color: "text-brand-1" },
          { label: "Mayonesa (Tachos)", value: tachosMayonesa, icon: Package, bg: "bg-yellow-200", color: "text-yellow-700", special: true },
        ].map(({ label, value, icon: Icon, bg, color, special }) => (
          <div key={label} className={`${special ? "bg-yellow-50 border-yellow-200" : "bg-white border-gray-200"} p-6 rounded-xl border shadow-sm`}>
            <div className="flex items-center justify-between mb-3">
              <p className={`text-sm font-medium ${special ? "text-yellow-800" : "text-gray-600"}`}>{label}</p>
              <div className={`w-10 h-10 ${bg} rounded-lg flex items-center justify-center`}><Icon className={`w-5 h-5 ${color}`} /></div>
            </div>
            <p className={`text-3xl font-bold ${special ? "text-yellow-900" : "text-gray-900"}`}>{value}</p>
            {special && <p className="text-xs text-yellow-700 mt-2">1 tacho cada 3 docenas vendidas</p>}
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 bg-gray-50 flex flex-wrap items-center justify-between gap-4">
          <h3 className="text-lg font-bold text-gray-900 flex items-center gap-2"><Wallet className="w-5 h-5 text-gray-500" /> Balance General</h3>
          <div className="flex items-center gap-3">
            <button onClick={() => setIsModalOpen(true)} disabled={!historyReady} className="flex items-center gap-2 px-4 py-1.5 bg-brand-1 text-white rounded-lg text-sm font-medium hover:bg-brand-1-dark disabled:opacity-50">
              <ShoppingCart size={16} /> Ingresar Compra
            </button>
          </div>
        </div>
        <div className="p-6">
          <div className="flex flex-col md:flex-row gap-8 items-center justify-between">
            <div className="flex-1 w-full space-y-4">
              {[
                { icon: TrendingUp, label: "Ingresos (Ventas)", value: formatMoney(totalRevenue), bg: "bg-green-50/50 border-green-100", iconBg: "bg-green-100 text-green-600", textColor: "text-green-700" },
                { icon: TrendingDown, label: "Gastos Operativos (Caja)", value: formatMoneyDebit(totalVariableExpenses), bg: "bg-brand-1/10 border-brand-1/20", iconBg: "bg-brand-1/15 text-brand-1", textColor: "text-brand-1-dark" },
                { icon: ShoppingCart, label: "Compras de Insumos", value: formatMoneyDebit(totalPurchases), bg: "bg-yellow-50/50 border-yellow-100", iconBg: "bg-yellow-100 text-yellow-600", textColor: "text-yellow-700" },
              ].map(({ icon: Icon, label, value, bg, iconBg, textColor }) => (
                <div key={label} className={`flex justify-between items-center p-4 ${bg} rounded-xl border`}>
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 ${iconBg} rounded-full flex items-center justify-center`}><Icon size={20} /></div>
                    <span className="font-medium">{label}</span>
                  </div>
                  <span className={`font-bold ${textColor} text-lg`}>{value}</span>
                </div>
              ))}
            </div>
            <div className="hidden md:flex items-center justify-center px-4"><ArrowRight className="text-gray-300 w-8 h-8" /></div>
            <div className={`flex-1 w-full p-8 rounded-2xl border flex flex-col items-center justify-center text-center ${netBalance >= 0 ? "bg-brand-4/50 border-brand-3/60" : "bg-brand-1/10 border-brand-1/25"}`}>
              <p className="text-sm font-bold text-gray-500 uppercase tracking-wider mb-2">Ganancia Neta Estimada</p>
              <p className={`text-5xl font-black ${netBalance >= 0 ? "text-brand-1" : "text-brand-1"}`}>{formatMoney(netBalance)}</p>
              <p className="text-sm text-gray-500 mt-4 max-w-[250px]">Balance de ingresos menos gastos variables y compras del período.</p>
              <div className="mt-4 text-xs text-gray-400 bg-white/50 border border-gray-200 rounded-lg px-3 py-2">
                <p>Gastos fijos mensuales (servicios):</p>
                <p className="font-bold text-gray-500">{formatMoney(monthlyFixedExpenses)}</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-200 bg-gray-50">
            <h3 className="text-lg font-bold text-gray-900 flex items-center gap-2"><Package className="w-5 h-5 text-gray-500" /> Desglose de Productos</h3>
            <p className="text-sm text-gray-500 mt-0.5">Cantidad vendida de cada ítem en el período</p>
          </div>
          <div className="p-6 overflow-y-auto max-h-[400px]">
            {allProducts.length === 0 ? (
              <p className="text-center text-gray-500 py-8">No hay datos disponibles</p>
            ) : (
              <div className="space-y-3">
                {allProducts.map((product) => (
                  <div key={product.name} className="flex items-center justify-between gap-4 border-b border-gray-100 last:border-0 pb-3 last:pb-0">
                    <p className="font-medium text-gray-900 flex-1 min-w-0">{product.name}</p>
                    <span className="shrink-0 px-3 py-1 bg-brand-4 text-brand-1 rounded-full font-bold text-sm tabular-nums">
                      {product.quantity} {product.quantity === 1 ? "unidad" : "unidades"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <AttendanceSummary period={dateRange} />
      </div>

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 bg-gray-50 flex justify-between items-center">
          <h3 className="text-lg font-bold text-gray-900 flex items-center gap-2"><ShoppingCart className="w-5 h-5 text-gray-500" /> Detalle de Compras de Insumos</h3>
        </div>
        <div className="p-0 overflow-x-auto">
          {filteredPurchases.length === 0 ? (
            <p className="text-center text-gray-500 py-8">No hay compras registradas en este período</p>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-gray-50/50 border-b border-gray-100">
                  <th className="px-6 py-3 text-sm font-semibold text-gray-600">Fecha</th>
                  <th className="px-6 py-3 text-sm font-semibold text-gray-600">Descripción</th>
                  <th className="px-6 py-3 text-sm font-semibold text-gray-600 text-right">Monto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredPurchases.slice().reverse().map((purchase) => (
                  <tr key={purchase.id} className="hover:bg-gray-50/50">
                    <td className="px-6 py-3">
                      <div className="flex items-center gap-2 text-gray-600"><Calendar size={14} /><span className="text-sm">{new Date(purchase.date).toLocaleDateString("es-AR")}</span></div>
                    </td>
                    <td className="px-6 py-3"><span className="font-medium text-gray-900">{purchase.description}</span></td>
                    <td className="px-6 py-3 text-right"><span className="font-bold text-brand-1">{formatMoneyDebit(purchase.amount)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* ===== HISTÓRICO POR PERÍODO ===== */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 bg-gray-50 flex flex-wrap items-center justify-between gap-4">
          <h3 className="text-lg font-bold text-gray-900 flex items-center gap-2">
            <History className="w-5 h-5 text-gray-500" /> Histórico por Período
          </h3>
          <div className="flex gap-1 bg-gray-100 p-1 rounded-lg">
            {[{ id: "day", label: "Día" }, { id: "week", label: "Semana" }, { id: "month", label: "Mes" }].map(({ id, label }) => (
              <button
                key={id}
                onClick={() => { setHistPeriod(id); setExpandedPeriodKey(null); }}
                className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${histPeriod === id ? "bg-white text-blue-600 shadow-sm border border-gray-200" : "text-gray-600 hover:text-gray-900"}`}
              >{label}</button>
            ))}
          </div>
        </div>
        {!includeOlder && <button onClick={() => setIncludeOlder(true)} className="mx-6 my-3 text-sm font-medium text-brand-1 underline">Cargar cierres de más de 90 días</button>}

        <div className="divide-y divide-gray-100">
          {histGroupsList.length === 0 ? (
            <p className="text-center text-gray-400 py-12">No hay datos registrados aún</p>
          ) : histGroupsList.map((group) => {
            const revenue = group.sales.reduce((s, sale) => s + sale.total, 0);
            const purchasesTotal = group.purchases.reduce((s, p) => s + p.amount, 0);
            const netBalance = revenue - group.variableExpenses - purchasesTotal;
            const productsSold = group.sales.reduce((s, sale) => s + sale.items.reduce((s2, i) => s2 + i.quantity, 0), 0);
            const isExpanded = expandedPeriodKey === group.key;

            const prodStats = {};
            group.sales.forEach((sale) => sale.items.forEach((item) => {
              if (!prodStats[item.name]) prodStats[item.name] = { quantity: 0, revenue: 0 };
              prodStats[item.name].quantity += item.quantity;
              prodStats[item.name].revenue += item.price * item.quantity;
            }));
            const topProds = Object.entries(prodStats)
              .map(([name, s]) => ({ name, ...s }))
              .sort((a, b) => b.quantity - a.quantity)
              .slice(0, 5);

            return (
              <div key={group.key}>
                <button
                  onClick={() => setExpandedPeriodKey(isExpanded ? null : group.key)}
                  className="w-full px-6 py-4 flex flex-wrap items-center gap-4 hover:bg-gray-50/70 transition-colors text-left"
                >
                  <div className="flex-1 min-w-[160px]">
                    <p className="font-semibold text-gray-900 capitalize text-sm">{formatHistKey(group.key)}</p>
                    <p className="text-xs text-gray-400 mt-0.5">
                      {group.sales.length} venta{group.sales.length !== 1 ? "s" : ""}
                      {group.closedRegisters > 0 && ` · ${group.closedRegisters} caja${group.closedRegisters !== 1 ? "s" : ""} cerrada${group.closedRegisters !== 1 ? "s" : ""}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-5 items-center">
                    <div className="text-right">
                      <p className="text-xs text-gray-400">Ingresos</p>
                      <p className="font-bold text-green-700 text-sm">{formatMoney(revenue)}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-gray-400">Productos</p>
                      <p className="font-bold text-orange-600 text-sm">{productsSold}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-gray-400">Compras</p>
                      <p className="font-bold text-red-500 text-sm">{formatMoneyDebit(purchasesTotal)}</p>
                    </div>
                    <div className={`text-right px-3 py-1.5 rounded-lg ${netBalance >= 0 ? "bg-blue-50" : "bg-red-50"}`}>
                      <p className="text-xs text-gray-400">Neto</p>
                      <p className={`font-bold text-sm ${netBalance >= 0 ? "text-blue-700" : "text-red-600"}`}>{formatMoney(netBalance)}</p>
                    </div>
                    <ChevronRight size={16} className={`text-gray-400 transition-transform duration-200 ${isExpanded ? "rotate-90" : ""}`} />
                  </div>
                </button>

                {isExpanded && (
                  <div className="px-6 pb-6 pt-4 bg-gray-50/50 border-t border-gray-100">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      {topProds.length > 0 && (
                        <div>
                          <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3 flex items-center gap-1.5"><Package size={12} /> Top productos</h4>
                          <div className="space-y-2.5">
                            {topProds.map((p, i) => (
                              <div key={p.name} className="flex items-center gap-3">
                                <span className="w-5 h-5 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center text-xs font-bold shrink-0">{i + 1}</span>
                                <div className="flex-1 min-w-0">
                                  <div className="flex justify-between text-sm">
                                    <span className="font-medium text-gray-800 truncate">{p.name}</span>
                                    <span className="text-gray-500 ml-2 shrink-0 text-xs">{p.quantity} und · {formatMoney(p.revenue)}</span>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {group.purchases.length > 0 && (
                        <div>
                          <h4 className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3 flex items-center gap-1.5"><ShoppingCart size={12} /> Compras de insumos</h4>
                          <div className="space-y-2">
                            {group.purchases.slice().reverse().map((p) => (
                              <div key={p.id} className="flex justify-between items-center text-sm py-1.5 border-b border-gray-100 last:border-0">
                                <div>
                                  <p className="font-medium text-gray-800">{p.description}</p>
                                  <p className="text-xs text-gray-400">{new Date(p.date).toLocaleDateString("es-AR")}</p>
                                </div>
                                <span className="font-bold text-red-500 shrink-0 ml-4">{formatMoneyDebit(p.amount)}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {topProds.length === 0 && group.purchases.length === 0 && (
                        <p className="text-sm text-gray-400 col-span-2 py-2">Sin detalles adicionales para este período</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="bg-gray-50 border-b border-gray-200 p-4 flex justify-between items-center">
              <h3 className="font-bold text-gray-900">Registrar Compra de Insumos</h3>
              <button onClick={() => setIsModalOpen(false)} className="text-gray-400 hover:text-gray-600"><X size={20} /></button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Etiqueta / Descripción</label>
                <input type="text" value={purchaseDesc} onChange={(e) => setPurchaseDesc(e.target.value)} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-3" placeholder="¿Qué insumos compraste?" autoFocus />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Monto del Gasto</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 font-medium">$</span>
                  <input type="text" inputMode="decimal" value={formatInputNumber(purchaseAmount)} onChange={(e) => { const v = parseInputNumber(e.target.value); if (isAllowedDecimalInput(v)) setPurchaseAmount(v); }} className="w-full pl-8 pr-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-3" placeholder="0.00" />
                </div>
              </div>
            </div>
            <div className="p-4 border-t border-gray-200 bg-gray-50 flex gap-3">
              <button onClick={() => setIsModalOpen(false)} className="flex-1 bg-white border border-gray-300 text-gray-700 py-2.5 rounded-lg font-medium hover:bg-gray-50">Cancelar</button>
              <button onClick={handleRegisterPurchase} className="flex-1 bg-brand-1 text-white py-2.5 rounded-lg font-medium hover:bg-brand-1-dark">Registrar Gasto</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
