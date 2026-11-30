import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Clock } from 'lucide-react';
import { api } from '../pages/api.js';
import { formatMinutes } from '../utils/attendance.js';
import { pollVisible } from '../utils/polling.js';

export function AttendanceSummary({ period }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined');
  const region = useRef(null);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '150px' });
    observer.observe(region.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let mounted = true;
    setData(null);
    const load = async signal => {
      try { const result = await api.get(`/attendance/admin?period=${period}&summary=1`, { signal }); if (mounted && !signal.aborted) { setData(result); setError(''); } }
      catch (err) { if (mounted && !signal.aborted) setError(err.message); throw err; }
    };
    const stop = pollVisible(load, 90000, { secondary: true });
    return () => { mounted = false; stop(); };
  }, [period, visible]);
  return <section ref={region} className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden"><div className="px-6 py-4 border-b bg-gray-50"><h3 className="text-lg font-bold flex items-center gap-2"><Clock size={20} /> Horas trabajadas por empleada</h3><p className="text-sm text-gray-500 mt-1">Solo jornadas finalizadas. Los históricos de caja se consultan por separado.</p></div><div className="p-6 space-y-4">
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {!data && !error && <p role="status">Cargando jornadas…</p>}
    {data?.totals.filter(p => p.periodMinutes > 0).map(p => <div key={p.id} className="flex justify-between gap-4"><span className="font-medium">{p.name}</span><strong>{formatMinutes(p.periodMinutes)}</strong></div>)}
    {data && !data.totals.some(p => p.periodMinutes > 0) && <p className="text-gray-500">No hay horas finalizadas en este período.</p>}
    <Link to="/admin/attendance" className="inline-block text-brand-1 font-medium underline">Ver jornadas e histórico anterior</Link>
  </div></section>;
}
