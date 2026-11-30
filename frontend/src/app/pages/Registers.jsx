import { useState, useEffect } from "react";
import { Archive, DollarSign, Calendar, Eye, X, Receipt, Tag, TrendingUp, Filter, TrendingDown } from "lucide-react";
import { api } from "./api.js";
import { formatMoney, formatMoneyDebit } from "../utils/numbers.js";
import { createVisiblePoller } from "../utils/polling.js";
import { onResourceUpdate } from "../utils/resourceUpdates.js";

const PAGE_SIZE = 50;
const LEGACY_NAMES = ["Colaborador #1", "Colaborador"];

export function Registers() {
  const [registers, setRegisters] = useState([]);
  const [selectedRegister, setSelectedRegister] = useState(null);
  const [filterDate, setFilterDate] = useState("");
  const [filterEmployee, setFilterEmployee] = useState("");
  const [systemUsers, setSystemUsers] = useState([]);
  const [registerEmployees, setRegisterEmployees] = useState([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [detailBusy, setDetailBusy] = useState(false);

  useEffect(() => {
    let mounted = true;
    const query = new URLSearchParams({ limit: PAGE_SIZE, offset: page * PAGE_SIZE });
    if (filterEmployee) query.set("employee", filterEmployee);
    if (filterDate) {
      // Preserve the local-calendar comparison used by the existing filter.
      const start = new Date(filterDate);
      if (!Number.isFinite(start.getTime())) return;
      start.setHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setHours(23, 59, 59, 999);
      query.set("start", start.toISOString());
      query.set("end", end.toISOString());
    }
    setLoading(true);
    setRegisters([]);
    setHasMore(false);
    const poller = createVisiblePoller(async signal => {
      try {
        const result = await api.get(`/store/registers?${query}`, { signal });
        if (mounted && !signal.aborted) { setRegisters(result.items); setHasMore(result.hasMore); setError(""); }
      } catch (err) {
        if (mounted && !signal.aborted) setError(err.message);
        throw err;
      } finally { if (mounted && !signal.aborted) setLoading(false); }
    }, 90000, { secondary: true });
    const stopHints = onResourceUpdate("closure", () => poller.wake(0));
    return () => { mounted = false; poller.stop(); stopHints(); };
  }, [filterDate, filterEmployee, page]);

  useEffect(() => {
    api.get("/users")
      .then((data) => {
        const filtered = data.filter((u) => u.role !== "Creador" && u.status !== "Inactivo");
        setSystemUsers(filtered.map((u) => u.name || u.email));
      })
      .catch(() => {});
    let mounted = true;
    const poller = createVisiblePoller(async signal => {
      const data = await api.get("/store/register-employees", { signal });
      if (mounted && !signal.aborted) setRegisterEmployees(data);
    }, 180000, { secondary: true });
    const stopHints = onResourceUpdate("closure", () => poller.wake(0));
    return () => { mounted = false; poller.stop(); stopHints(); };
  }, []);

  const openRegister = async (record) => {
    setDetailBusy(true);
    try { setSelectedRegister(await api.get(`/store/registers/${encodeURIComponent(record.id)}`)); }
    catch (err) { setError(err.message); }
    finally { setDetailBusy(false); }
  };

  // Unión de usuarios del sistema + usuarios reales de registros históricos (sin duplicados ni nombres legacy)
  const allFilterUsers = Array.from(
    new Set([
      ...systemUsers,
      ...registerEmployees.filter((e) => e && !LEGACY_NAMES.includes(e)),
    ])
  );

  const getProductSummary = (sales) => {
    const summary = {};
    sales.forEach((sale, saleIdx) => {
      sale.items.forEach((item) => {
        if (!summary[item.id]) {
          summary[item.id] = { name: item.name, quantity: 0, revenue: 0, lastSaleIdx: saleIdx };
        }
        summary[item.id].quantity += item.quantity;
        summary[item.id].revenue += item.price * item.quantity;
        summary[item.id].lastSaleIdx = saleIdx;
      });
    });
    return Object.values(summary).sort((a, b) => b.lastSaleIdx - a.lastSaleIdx);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Consulta de Cajas</h1>
        <p className="text-gray-500">Historial de cierres de caja por día</p>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="p-4 border-b border-gray-200">
          <div className="flex items-center gap-3 mb-3">
            <Filter className="text-gray-400 w-5 h-5" />
            <h3 className="font-medium text-gray-900">Filtros</h3>
          </div>
          <div className="flex flex-wrap gap-4">
            <div className="flex-1 min-w-[200px]">
              <label className="block text-sm font-medium text-gray-700 mb-1">Fecha</label>
              <div className="relative">
                <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
                <input type="date" value={filterDate} onChange={(e) => { setFilterDate(e.target.value); setPage(0); }} className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-2" />
              </div>
            </div>
            <div className="flex-1 min-w-[200px]">
              <label className="block text-sm font-medium text-gray-700 mb-1">Usuario</label>
              <select value={filterEmployee} onChange={(e) => { setFilterEmployee(e.target.value); setPage(0); }} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-2 bg-white">
                <option value="">Todos los usuarios</option>
                {allFilterUsers.map((emp) => <option key={emp} value={emp}>{emp}</option>)}
              </select>
            </div>
            {(filterDate || filterEmployee) && (
              <div className="flex items-end">
                <button onClick={() => { setFilterDate(""); setFilterEmployee(""); setPage(0); }} className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg">Limpiar Filtros</button>
              </div>
            )}
          </div>
        </div>

        {error && <p role="alert" className="px-6 py-3 text-red-700">{error}</p>}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200">
                <th className="px-6 py-4 text-sm font-semibold text-gray-600">Fecha y Hora</th>
                <th className="px-6 py-4 text-sm font-semibold text-gray-600">Caja</th>
                <th className="px-6 py-4 text-sm font-semibold text-gray-600">Usuario</th>
                <th className="px-6 py-4 text-sm font-semibold text-gray-600 text-right">Cant. Ventas</th>
                <th className="px-6 py-4 text-sm font-semibold text-gray-600 text-right">Ingreso Total</th>
                <th className="px-6 py-4 text-sm font-semibold text-gray-600 text-center">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {loading || registers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-gray-500">
                    <Archive className="w-12 h-12 mx-auto text-gray-300 mb-3" />
                    {loading ? "Cargando cierres..." : !filterDate && !filterEmployee ? "No hay registros de cajas cerradas aún." : "No se encontraron registros con los filtros aplicados."}
                  </td>
                </tr>
              ) : (
                registers.map((record) => (
                  <tr key={record.id} className="hover:bg-gray-50">
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2">
                        <Calendar size={16} className="text-gray-400" />
                        <div>
                          <p className="text-sm font-medium text-gray-900">{new Date(record.date).toLocaleDateString("es-AR")}</p>
                          <p className="text-xs text-gray-500">{new Date(record.date).toLocaleTimeString("es-AR", { hour12: false })}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-sm font-medium text-gray-900">{record.registerNumber}</td>
                    <td className="px-6 py-4 text-sm text-gray-600">{record.employee}</td>
                    <td className="px-6 py-4 text-sm font-medium text-gray-900 text-right">{record.totalSalesCount}</td>
                    <td className="px-6 py-4 text-sm text-right">
                      <span className="text-green-600 font-bold">{formatMoney(record.totalIncome)}</span>
                      {record.totalExpenses ? <span className="text-brand-1 text-xs block">{formatMoneyDebit(record.totalExpenses)} (Gastos)</span> : null}
                    </td>
                    <td className="px-6 py-4 text-center">
                      <button onClick={() => openRegister(record)} disabled={detailBusy} aria-label="Ver detalle de caja" className="p-2 text-gray-400 hover:text-brand-1 rounded-lg hover:bg-brand-4">
                        <Eye size={18} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {(page > 0 || hasMore) && <nav aria-label="Páginas de cierres" className="flex items-center justify-end gap-4 border-t px-6 py-3 text-sm">
          <button disabled={loading || page === 0} onClick={() => setPage(page - 1)} className="disabled:text-gray-400">Anterior</button>
          <span>Página {page + 1}</span>
          <button disabled={loading || !hasMore} onClick={() => setPage(page + 1)} className="disabled:text-gray-400">Siguiente</button>
        </nav>}
      </div>

      {selectedRegister && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-2xl w-full max-w-3xl max-h-[90vh] shadow-2xl overflow-hidden flex flex-col">
            <div className="bg-gray-50 border-b border-gray-200 p-6 flex justify-between items-center">
              <div>
                <h3 className="font-bold text-xl text-gray-900">Detalle de Caja: {selectedRegister.registerNumber}</h3>
                <div className="text-gray-500 text-sm mt-1 space-y-1">
                  <p className="flex items-center gap-2"><Calendar size={14} /> Cerrada: {new Date(selectedRegister.date).toLocaleDateString("es-AR")} - {new Date(selectedRegister.date).toLocaleTimeString("es-AR", { hour12: false })}</p>
                  {selectedRegister.openedAt && <p className="flex items-center gap-2"><Calendar size={14} /> Abierta: {new Date(selectedRegister.openedAt).toLocaleDateString("es-AR")} - {new Date(selectedRegister.openedAt).toLocaleTimeString("es-AR", { hour12: false })}</p>}
                  <p>Cerró: {selectedRegister.employee}</p>
                  {selectedRegister.openedBy && selectedRegister.openedBy !== selectedRegister.employee && (
                    <p>Abrió: {selectedRegister.openedBy}</p>
                  )}
                </div>
              </div>
              <button onClick={() => setSelectedRegister(null)} className="text-gray-400 hover:text-gray-600 p-2 rounded-full hover:bg-gray-200">
                <X size={24} />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1 space-y-8">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                {[
                  { label: "Monto Inicial", value: formatMoney(selectedRegister.initialCash || 0), icon: DollarSign, color: "purple" },
                  { label: "Total Tickets", value: selectedRegister.totalSalesCount, icon: Receipt, color: "blue" },
                  { label: "Ingresos", value: formatMoney(selectedRegister.totalIncome), icon: TrendingUp, color: "green" },
                  { label: "Gastos", value: formatMoneyDebit(selectedRegister.totalExpenses || 0), icon: TrendingDown, color: "red" },
                  { label: "Efectivo en Caja", value: formatMoney(selectedRegister.expectedCash ?? ((selectedRegister.initialCash || 0) + selectedRegister.totalIncome - (selectedRegister.totalExpenses || 0))), icon: DollarSign, color: "yellow" },
                ].map(({ label, value, icon: Icon, color }) => (
                  <div key={label} className={`bg-${color}-50/50 p-4 rounded-xl border border-${color}-100`}>
                    <div className="flex items-center gap-3">
                      <div className={`w-10 h-10 bg-${color}-100 text-${color}-600 rounded-lg flex items-center justify-center`}><Icon size={20} /></div>
                      <div>
                        <p className={`text-sm font-medium text-${color}-900`}>{label}</p>
                        <p className={`text-xl font-bold text-${color}-700`}>{value}</p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {selectedRegister.sales?.length > 0 ? (
                <div>
                  <h4 className="text-lg font-bold text-gray-900 mb-4 flex items-center gap-2"><Tag size={18} className="text-gray-400" /> Resumen de Productos Vendidos</h4>
                  <div className="border border-gray-200 rounded-xl overflow-hidden mb-8">
                    <table className="w-full text-left">
                      <thead className="bg-gray-50 border-b border-gray-200">
                        <tr>
                          <th className="px-4 py-3 text-sm font-medium text-gray-600">Producto</th>
                          <th className="px-4 py-3 text-sm font-medium text-gray-600 text-center">Cant.</th>
                          <th className="px-4 py-3 text-sm font-medium text-gray-600 text-right">Recaudación</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200">
                        {getProductSummary(selectedRegister.sales).map((prod, idx) => (
                          <tr key={idx} className="hover:bg-gray-50">
                            <td className="px-4 py-3 text-sm font-medium text-gray-900">{prod.name}</td>
                            <td className="px-4 py-3 text-sm text-gray-600 text-center">{prod.quantity}</td>
                            <td className="px-4 py-3 text-sm font-bold text-gray-900 text-right">{formatMoney(prod.revenue)}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-gray-50 border-t border-gray-200 font-bold">
                        <tr>
                          <td colSpan={2} className="px-4 py-3 text-sm text-gray-900 text-right">TOTAL</td>
                          <td className="px-4 py-3 text-sm text-green-600 text-right">{formatMoney(selectedRegister.totalIncome)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>

                  {selectedRegister.expenses?.length > 0 && (
                    <div className="mb-8">
                      <h4 className="text-lg font-bold text-gray-900 mb-4 flex items-center gap-2"><TrendingDown size={18} className="text-brand-1" /> Detalle de Gastos y Compras</h4>
                      <div className="space-y-3">
                        {selectedRegister.expenses.map((expense) => (
                          <div key={expense.id} className="flex justify-between items-center p-4 bg-brand-1/10/30 border border-brand-1/20 rounded-xl">
                            <div>
                              <p className="font-medium text-gray-900">{expense.description}</p>
                              <p className="text-xs text-gray-500">{new Date(expense.date).toLocaleTimeString("es-AR", { hour12: false })}</p>
                            </div>
                            <span className="font-bold text-brand-1">{formatMoneyDebit(expense.amount)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <h4 className="text-lg font-bold text-gray-900 mb-4 flex items-center gap-2"><Receipt size={18} className="text-gray-400" /> Detalle por Ticket</h4>
                  <div className="space-y-4">
                    {selectedRegister.sales.map((sale) => (
                      <div key={sale.id} className="border border-gray-200 rounded-xl p-4">
                        <div className="flex justify-between items-start mb-3 pb-3 border-b border-gray-200">
                          <div>
                            <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-brand-4 text-brand-1 text-xs font-bold uppercase mr-2">#{sale.id}</span>
                            <span className="text-sm text-gray-500">{new Date(sale.date).toLocaleTimeString("es-AR", { hour12: false })}</span>
                          </div>
                          <div className="text-right">
                            <span className="font-bold text-gray-900">{formatMoney(sale.total)}</span>
                            {sale.payments?.length > 0 ? (
                              <div className="mt-1 space-y-0.5">{sale.payments.map((p, idx) => <p key={idx} className="text-xs text-gray-500">{p.method} {formatMoney(p.amount)}</p>)}</div>
                            ) : (
                              <p className="text-xs text-gray-500 uppercase">{sale.paymentMethod}</p>
                            )}
                          </div>
                        </div>
                        <ul className="space-y-1">
                          {sale.items.map((item, idx) => (
                            <li key={idx} className="text-sm flex justify-between text-gray-700">
                              <span>{item.quantity}x {item.name}</span>
                              <span className="text-gray-500">{formatMoney(item.price * item.quantity)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="bg-gray-50 rounded-xl p-8 text-center border border-gray-200">
                  <Archive className="mx-auto w-12 h-12 text-gray-300 mb-3" />
                  <p className="text-gray-900 font-medium">Sin detalle disponible</p>
                </div>
              )}
            </div>

            <div className="bg-gray-50 border-t border-gray-200 p-4 flex justify-end">
              <button onClick={() => setSelectedRegister(null)} className="px-6 py-2 bg-white border border-gray-300 rounded-lg text-gray-700 font-medium hover:bg-gray-50">Cerrar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
