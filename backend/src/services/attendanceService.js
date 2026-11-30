'use strict';

const { randomUUID } = require('node:crypto');
const { bounds, durationMinutes, REVIEW_AFTER_MS, shiftView, validDate } = require('../utils/attendanceTime');

function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }

function minutesQuery(ranges, employeeId) {
  const args = [];
  const columns = Object.entries(ranges).map(([name, range]) => {
    if (!range) return `COALESCE(SUM(duration_minutes), 0) AS ${name}`;
    args.push(range.end, range.start);
    return `COALESCE(SUM(MAX(0, MIN(ended_at, ?) - started_at) / 60000
      - MAX(0, MIN(ended_at, ?) - started_at) / 60000), 0) AS ${name}`;
  });
  if (employeeId) args.push(employeeId);
  const window = Object.values(ranges);
  const limited = window.every(Boolean);
  if (limited) args.push(Math.max(...window.map(range => range.end)), Math.min(...window.map(range => range.start)));
  return { sql: `SELECT employee_id, ${columns.join(', ')} FROM AttendanceShift WHERE ended_at IS NOT NULL
    ${employeeId ? 'AND employee_id = ?' : ''} ${limited ? 'AND started_at < ? AND ended_at > ?' : ''}
    GROUP BY employee_id`, args };
}

function createAttendanceService(client, clock = Date.now) {
  async function user(db, actor) {
    if (typeof actor?.userId !== 'string' || !actor.userId) fail('Identidad de usuario inválida', 403);
    const result = await db.execute({ sql: 'SELECT id, name, email, role, status FROM "User" WHERE id=?', args: [actor.userId] });
    const row = result.rows[0];
    if (!row || row.status !== 'Activo') fail('Usuario inexistente o inactivo', 403);
    return row;
  }

  async function write(actor, requestId, fingerprint, action) {
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(requestId)) fail('Identificador de solicitud inválido');
    let tx;
    try {
      tx = await client.transaction('write');
      const person = await user(tx, actor);
      const previous = (await tx.execute({ sql: 'SELECT * FROM AttendanceRequest WHERE actor_id=? AND request_id=?', args: [person.id, requestId] })).rows[0];
      if (previous) {
        if (previous.fingerprint !== fingerprint) fail('El identificador ya pertenece a otra operación', 409);
        await tx.commit();
        return JSON.parse(previous.response_json);
      }
      const result = await action(tx, person, clock());
      await tx.execute({ sql: 'INSERT INTO AttendanceRequest VALUES (?,?,?,?)', args: [person.id, requestId, fingerprint, JSON.stringify(result)] });
      await tx.commit();
      return result;
    } catch (error) {
      if (tx) await tx.rollback().catch(() => {});
      if (/attendance_overlap|attendance_one_active|UNIQUE constraint failed: AttendanceShift.employee_id/.test(error.message)) fail('La jornada se superpone con otra jornada de esta empleada', 409);
      if (/SQLITE_BUSY|SQLITE_LOCKED/.test(error.code || error.message)) fail('Otra operación está en curso. Reintentá la misma solicitud.', 409);
      throw error;
    } finally { if (tx) tx.close(); }
  }

  async function start(actor, requestId) {
    return write(actor, requestId, 'start', async (tx, person, now) => {
      const active = (await tx.execute({ sql: 'SELECT id FROM AttendanceShift WHERE employee_id=? AND ended_at IS NULL', args: [person.id] })).rows[0];
      if (active) fail('Ya tenés una jornada activa', 409);
      const id = randomUUID();
      await tx.execute({ sql: 'INSERT INTO AttendanceShift(id,employee_id,employee_name,started_at,created_at) VALUES (?,?,?,?,?)', args: [id, person.id, person.name || person.email, now, now] });
      const row = (await tx.execute({ sql: 'SELECT * FROM AttendanceShift WHERE id=?', args: [id] })).rows[0];
      return shiftView(row, now);
    });
  }

  async function finish(actor, id, requestId) {
    return write(actor, requestId, `finish:${id}`, async (tx, person, now) => {
      const row = (await tx.execute({ sql: 'SELECT * FROM AttendanceShift WHERE id=? AND employee_id=?', args: [id, person.id] })).rows[0];
      if (!row) fail('Jornada no encontrada', 404);
      if (row.ended_at == null) {
        if (now < Number(row.started_at)) fail('El reloj del servidor es anterior a la entrada', 409);
        await tx.execute({ sql: 'UPDATE AttendanceShift SET ended_at=?,duration_minutes=?,version=version+1 WHERE id=?', args: [now, durationMinutes(Number(row.started_at), now), id] });
      }
      return shiftView((await tx.execute({ sql: 'SELECT * FROM AttendanceShift WHERE id=?', args: [id] })).rows[0], now);
    });
  }

  async function correct(actor, id, data) {
    const { requestId, reason, startedAt, endedAt, version } = data;
    return write(actor, requestId, JSON.stringify(['correct', id, reason, startedAt, endedAt, version]), async (tx, person, now) => {
      if (person.role !== 'Admin') fail('Acceso restringido a administradores', 403);
      if (typeof reason !== 'string' || reason.trim().length < 3 || reason.length > 1000) fail('Indicá un motivo de entre 3 y 1000 caracteres');
      const parse = value => {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !validDate(value.slice(0, 10))) fail('Horario inválido: debe incluir fecha válida y zona horaria');
        const time = Date.parse(value);
        if (!Number.isFinite(time) || time < Date.parse('2000-01-01T00:00:00Z') || time > now) fail('El horario es inválido o está en el futuro');
        return time;
      };
      const start = parse(startedAt), end = endedAt === null ? null : parse(endedAt);
      if (end !== null && end < start) fail('La salida no puede ser anterior a la entrada');
      const before = (await tx.execute({ sql: 'SELECT * FROM AttendanceShift WHERE id=?', args: [id] })).rows[0];
      if (!before) fail('Jornada no encontrada', 404);
      if (!Number.isInteger(version) || Number(before.version) !== version) fail('La jornada cambió. Actualizá los datos antes de corregir.', 409);
      await tx.execute({ sql: 'UPDATE AttendanceShift SET started_at=?,ended_at=?,duration_minutes=?,reviewed=?,version=version+1 WHERE id=?', args: [start, end, end === null ? null : durationMinutes(start, end), end === null ? 0 : 1, id] });
      const after = (await tx.execute({ sql: 'SELECT * FROM AttendanceShift WHERE id=?', args: [id] })).rows[0];
      await tx.execute({ sql: 'INSERT INTO AttendanceAudit VALUES (?,?,?,?,?,?,?,?)', args: [randomUUID(), id, person.id, person.name || person.email, now, reason.trim(), JSON.stringify(before), JSON.stringify(after)] });
      return shiftView(after, now);
    });
  }

  async function me(actor, activeOnly = false) {
    const person = await user(client, actor), now = clock();
    const activeQuery = { sql: 'SELECT * FROM AttendanceShift WHERE employee_id=? AND ended_at IS NULL', args: [person.id] };
    const serverNow = new Date(now).toISOString();
    const activeView = result => result.rows.length ? shiftView(result.rows[0], now) : null;
    if (activeOnly) return { serverNow, active: activeView(await client.execute(activeQuery)) };
    const [active, recent, sums] = await client.batch([activeQuery,
      { sql: 'SELECT * FROM AttendanceShift WHERE employee_id=? ORDER BY started_at DESC LIMIT 20', args: [person.id] },
      minutesQuery({ todayMinutes: bounds('today', now), weekMinutes: bounds('week', now), monthMinutes: bounds('month', now) }, person.id),
    ], 'read');
    const minutes = sums.rows[0] || {};
    return { serverNow, active: activeView(active), todayMinutes: minutes.todayMinutes ?? 0,
      weekMinutes: minutes.weekMinutes ?? 0, monthMinutes: minutes.monthMinutes ?? 0, recent: recent.rows.map(r => shiftView(r, now)) };
  }

  async function admin(actor, filters = {}) {
    const person = await user(client, actor);
    if (person.role !== 'Admin') fail('Acceso restringido a administradores', 403);
    const now = clock(), range = bounds(filters.period || 'week', now, filters.from, filters.to);
    if (filters.status && !['all', 'active', 'finished', 'review'].includes(filters.status)) fail('Estado inválido');
    const summary = filters.summary === '1';
    const predicates = [], args = [];
    if (filters.employeeId) { predicates.push('employee_id = ?'); args.push(filters.employeeId); }
    if (range) { predicates.push('started_at < ? AND (ended_at IS NULL OR ended_at > ?)'); args.push(range.end, range.start); }
    if (filters.status && filters.status !== 'all') {
      predicates.push("CASE WHEN NOT reviewed AND COALESCE(ended_at, ?) - started_at > ? THEN 'review' WHEN ended_at IS NULL THEN 'active' ELSE 'finished' END = ?");
      args.push(now, REVIEW_AFTER_MS, filters.status);
    }
    const shiftsQuery = { sql: `SELECT * FROM AttendanceShift ${predicates.length ? `WHERE ${predicates.join(' AND ')}` : ''} ORDER BY started_at DESC`, args };
    const [people, former, sums, shifts] = await client.batch([
      'SELECT id,name,email FROM "User" ORDER BY name',
      `SELECT employee_id, employee_name, MAX(started_at) AS last_start FROM AttendanceShift
        WHERE NOT EXISTS (SELECT 1 FROM "User" WHERE id = employee_id) GROUP BY employee_id ORDER BY last_start DESC`,
      minutesQuery({ todayMinutes: bounds('today', now), weekMinutes: bounds('week', now), monthMinutes: bounds('month', now), periodMinutes: range }, filters.employeeId),
      ...(summary ? [] : [shiftsQuery]),
    ], 'read');
    const names = new Map(people.rows.map(p => [p.id, p.name || p.email]));
    for (const row of former.rows) names.set(row.employee_id, row.employee_name);
    const employees = [...names].map(([id, name]) => ({ id, name }));
    const byEmployee = new Map(sums.rows.map(row => [row.employee_id, row]));
    const totals = employees.filter(p => !filters.employeeId || p.id === filters.employeeId).map(p => {
      const row = byEmployee.get(p.id) || {};
      return { ...p, todayMinutes: row.todayMinutes ?? 0, weekMinutes: row.weekMinutes ?? 0,
        monthMinutes: row.monthMinutes ?? 0, periodMinutes: row.periodMinutes ?? 0 };
    });
    return { serverNow: new Date(now).toISOString(), shifts: shifts?.rows.map(row => shiftView(row, now)) ?? [], employees, totals, reviewAfterHours: 16 };
  }

  async function audit(actor, id) {
    const person = await user(client, actor);
    if (person.role !== 'Admin') fail('Acceso restringido a administradores', 403);
    return (await client.execute({ sql: 'SELECT * FROM AttendanceAudit WHERE shift_id=? ORDER BY changed_at DESC', args: [id] })).rows.map(r => ({ id: r.id, actorName: r.actor_name, changedAt: new Date(Number(r.changed_at)).toISOString(), reason: r.reason, before: JSON.parse(r.before_json), after: JSON.parse(r.after_json) }));
  }

  async function legacy(actor) {
    const person = await user(client, actor);
    if (person.role !== 'Admin') fail('Acceso restringido a administradores', 403);
    const row = (await client.execute("SELECT * FROM AttendanceLegacy WHERE id='cash_v1'")).rows[0];
    if (!row) return { registers: [], openState: null, capturedAt: null };
    return { registers: JSON.parse(row.registers_json), openState: row.open_state_json ? JSON.parse(row.open_state_json) : null, capturedAt: row.captured_at };
  }

  return { start, finish, correct, me, admin, audit, legacy };
}

module.exports = { createAttendanceService };
