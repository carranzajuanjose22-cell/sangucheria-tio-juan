'use strict';

const { db, client } = require('../db');
const { cloud_store } = require('../models/schema');
const { eq, inArray, sql } = require('drizzle-orm');

const ALLOWED_KEYS = new Set([
  'register_state',
  'pos_sales',
  'pos_expenses',
  'pos_pending_orders',
  'pos_registers',
  'pos_purchases',
]);

function assertAllowedKey(key) {
  if (!ALLOWED_KEYS.has(key)) {
    const error = new Error(`Clave de almacenamiento no permitida: ${key}`);
    error.status = 400;
    throw error;
  }
}

async function getValue(key, connection = db) {
  assertAllowedKey(key);
  const result = await connection.select({ value: cloud_store.value }).from(cloud_store).where(eq(cloud_store.key, key));
  return parseValue(key, result[0]?.value ?? 'null');
}

function parseValue(key, raw) {
  try {
    return JSON.parse(raw);
  } catch {
    const error = new Error(`Datos corruptos para la clave "${key}"`);
    error.status = 500;
    throw error;
  }
}

async function getRawValues(keys, connection = db) {
  keys.forEach(assertAllowedKey);
  const rows = await connection.select().from(cloud_store).where(inArray(cloud_store.key, keys));
  const values = new Map(rows.map(({ key, value }) => [key, value]));
  return keys.map(key => [key, values.get(key) ?? 'null']);
}

const registersSource = `FROM cloud_store AS store, json_each(store.value) AS r
  WHERE store.key = 'pos_registers' AND typeof(r.key) = 'integer' AND r.type = 'object'`;

async function listRegisters({ start, end, employee, limit, offset }) {
  const dates = start == null ? '' : "AND julianday(r.value ->> 'date') BETWEEN julianday(?) AND julianday(?)";
  const byEmployee = employee ? "AND r.value ->> 'employee' = ?" : '';
  const result = await client.execute({
    sql: `SELECT r.value ->> 'id' AS id, r.value ->> 'date' AS date,
      r.value ->> 'registerNumber' AS registerNumber, r.value ->> 'employee' AS employee,
      r.value ->> 'totalSalesCount' AS totalSalesCount, r.value ->> 'totalIncome' AS totalIncome,
      r.value ->> 'totalExpenses' AS totalExpenses
      ${registersSource} ${dates} ${byEmployee} ORDER BY r.key LIMIT ? OFFSET ?`,
    args: [...(dates ? [start, end] : []), ...(employee ? [employee] : []), limit + 1, offset],
  });
  return { items: result.rows.slice(0, limit), hasMore: result.rows.length > limit };
}

async function getRegisterEmployees() {
  const result = await client.execute(`SELECT r.value ->> 'employee' AS employee ${registersSource}
    AND json_type(r.value, '$.employee') = 'text' GROUP BY employee ORDER BY MIN(r.key)`);
  return result.rows.map(row => row.employee);
}

async function getRegister(id) {
  const result = await client.execute({ sql: `SELECT r.value AS record ${registersSource}
    AND CAST(r.value ->> 'id' AS TEXT) = ? ORDER BY r.key LIMIT 1`, args: [id] });
  return result.rows.length ? JSON.parse(result.rows[0].record) : null;
}

async function getRegisterTotals(start, end) {
  const { rows } = await client.execute({ sql: `SELECT r.value ->> 'totalIncome' AS income,
    r.value ->> 'totalExpenses' AS expenses ${registersSource}
    AND julianday(r.value ->> 'date') BETWEEN julianday(?) AND julianday(?) ORDER BY r.key`, args: [start, end] });
  return rows.reduce((totals, row) => ({
    income: totals.income + (row.income || 0),
    expenses: totals.expenses + (row.expenses || 0),
  }), { income: 0, expenses: 0 });
}

async function getRegisterStatistics({ from, offset, limit }) {
  const { rows } = await client.execute({
    sql: `SELECT r.key AS position, r.value ->> 'date' AS date,
      r.value ->> 'totalExpenses' AS totalExpenses, r.value -> 'sales' AS sales
      ${registersSource} AND r.key >= ? ${from ? "AND (julianday(r.value ->> 'date') >= julianday(?) OR julianday(r.value ->> 'date') IS NULL)" : ''}
      ORDER BY r.key LIMIT ?`,
    args: [offset, ...(from ? [from] : []), limit + 1],
  });
  const items = [];
  let bytes = 0;
  for (const { position, sales, ...row } of rows) {
    const itemBytes = Buffer.byteLength(sales || '[]') + Buffer.byteLength(JSON.stringify(row)) + 16;
    if (items.length >= limit || (items.length > 0 && bytes + itemBytes > 3_500_000)) {
      return { items, next: position };
    }
    items.push({ ...row, sales: sales ? JSON.parse(sales) : [] });
    bytes += itemBytes;
  }
  return { items, next: null };
}

async function setValue(key, data, connection = db) {
  await setValues({ [key]: data }, connection);
}

async function setValues(data, connection) {
  const rows = Object.entries(data).map(([key, value]) => {
    assertAllowedKey(key);
    return { key, value: JSON.stringify(value) };
  });
  await connection.insert(cloud_store).values(rows)
    .onConflictDoUpdate({ target: cloud_store.key, set: { value: sql`excluded.value` } });
}

async function getValues(keys, connection) {
  const pairs = await getRawValues(keys, connection);
  return pairs.map(([key, raw]) => parseValue(key, raw));
}

async function appendToArray(key, item, idField = 'id') {
  return db.transaction(tx => appendInTransaction(tx, key, item, idField));
}

async function appendInTransaction(tx, key, item, idField) {
  assertAllowedKey(key);
  const current = (await getValue(key, tx)) || [];
  if (!Array.isArray(current)) {
    const error = new Error(`La clave "${key}" no contiene un array`);
    error.status = 400;
    throw error;
  }
  if (item?.[idField] && current.some((entry) => entry[idField] === item[idField])) {
    return { items: current, duplicate: true };
  }
  const items = [...current, item];
  await setValue(key, items, tx);
  return { items, duplicate: false };
}

function operationError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function validId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128;
}

async function writePos(action) {
  for (const delay of [0, 25, 75]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    try { return await db.transaction(action); }
    catch (error) {
      if (!/SQLITE_BUSY|SQLITE_LOCKED/.test(String(error.code || error.cause?.code || ''))) throw error;
      if (delay === 75) throw operationError('Otra terminal está actualizando la caja. Volvé a intentar.', 409);
    }
  }
}

async function readPosArrays(tx, keys) {
  const values = (await getValues(keys, tx)).map(value => value ?? []);
  if (values.some(value => !Array.isArray(value))) throw operationError('Los datos actuales de la caja no son válidos', 409);
  return values;
}

async function commitPosOperation(body) {
  const { kind, item, prepared, fromPending, openedAt, employee, id } = body || {};
  if (kind === 'open') {
    if (typeof item?.openedAt !== 'string' || !Number.isFinite(Date.parse(item.openedAt)) ||
      !Number.isFinite(item.initialCash) || item.initialCash < 0 || typeof item.openedBy !== 'string') {
      throw operationError('Apertura inválida');
    }
    return writePos(async tx => {
      if ((await getValue('register_state', tx))?.isOpen) throw operationError('Ya hay una caja abierta', 409);
      const changes = { register_state: { ...item, isOpen: true } };
      await setValues(changes, tx);
      return { changes };
    });
  }
  if (!['order', 'remove-order', 'sale', 'expense', 'close'].includes(kind) ||
    (openedAt !== null && typeof openedAt !== 'string')) throw operationError('Operación inválida');
  if ((kind === 'remove-order' && !validId(id)) ||
    (['order', 'sale', 'expense'].includes(kind) && !validId(item?.id)) ||
    (prepared != null && (kind !== 'sale' || prepared.id !== item?.id)) ||
    (kind === 'expense' && (!Number.isFinite(item.amount) || item.amount <= 0 ||
      typeof item.description !== 'string' || !item.description.trim()))) throw operationError('Datos de operación inválidos');

  return writePos(async tx => {
    const state = await getValue('register_state', tx);
    if (!state?.isOpen || (state.openedAt ?? null) !== openedAt) {
      throw operationError('La caja cambió en otra terminal. Actualizá el turno antes de continuar.', 409);
    }
    if (kind === 'close') {
      const record = await closeInTransaction(tx, { employee, closedBy: employee });
      return { changes: closedTurn(record), record };
    }
    if (kind === 'expense') {
      const [expenses] = await readPosArrays(tx, ['pos_expenses']);
      const changes = { pos_expenses: expenses.some(expense => expense?.id === item.id) ? expenses : [...expenses, item] };
      if (changes.pos_expenses !== expenses) await setValues(changes, tx);
      return { changes };
    }
    const [orders, sales] = await readPosArrays(tx, kind === 'sale' ? ['pos_pending_orders', 'pos_sales'] : ['pos_pending_orders']);
    if (kind === 'sale') {
      const existing = sales.find(sale => sale?.id === item.id);
      if (existing) return { changes: { pos_pending_orders: orders, pos_sales: sales }, sale: existing };
      const remaining = orders.filter(order => order?.id !== item.id);
      if (fromPending && remaining.length === orders.length) throw operationError('El pedido ya no está pendiente', 409);
      const changes = {
        pos_pending_orders: prepared ? [...remaining, prepared] : remaining,
        pos_sales: [...sales, item],
      };
      await setValues(changes, tx);
      return { changes, sale: item };
    }
    const updated = kind === 'remove-order' ? orders.filter(order => order?.id !== id)
      : orders.some(order => order?.id === item.id) ? orders : [...orders, item];
    const changes = { pos_pending_orders: updated };
    if (updated !== orders) await setValues(changes, tx);
    return { changes };
  });
}

function isCashPaymentMethod(method) {
  const normalized = String(method || '').toLowerCase().trim();
  return normalized === 'efectivo' || normalized === 'seña' || normalized === 'sena';
}

function getCashFromSales(sales) {
  return (sales || []).reduce((sum, sale) => {
    if (sale.payments?.length > 0) {
      return sum + sale.payments.reduce(
        (paymentSum, payment) => (
          isCashPaymentMethod(payment.method)
            ? paymentSum + (Number(payment.amount) || 0)
            : paymentSum
        ),
        0
      );
    }

    const legacyMethod = String(sale.paymentMethod || '').toLowerCase();
    if (legacyMethod.includes('efectivo') && !legacyMethod.includes('débito') && !legacyMethod.includes('debito')) {
      return sum + (Number(sale.total) || 0);
    }
    if (isCashPaymentMethod(sale.paymentMethod)) {
      return sum + (Number(sale.total) || 0);
    }

    return sum;
  }, 0);
}

function calculateRegisterCashSummary(initialCash, sales, expenses) {
  const initial = Number(initialCash) || 0;
  const cashSales = getCashFromSales(sales);
  const totalExpenses = (expenses || []).reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0);
  const totalIncome = (sales || []).reduce((sum, sale) => sum + (Number(sale.total) || 0), 0);

  return {
    initialCash: initial,
    cashSales,
    totalExpenses,
    totalIncome,
    totalSalesCount: (sales || []).length,
    expectedCash: initial + cashSales - totalExpenses,
  };
}

async function closeRegister(options) {
  return db.transaction(tx => closeInTransaction(tx, options));
}

function closedTurn(record) {
  return {
    register_state: {
      isOpen: false,
      lastClosure: {
        registerId: record.id, closedAt: record.date, openedAt: record.openedAt, openedBy: record.openedBy,
        closedBy: record.closedBy, employee: record.employee, initialCash: Number(record.initialCash) || 0,
        cashSales: record.cashSales, totalExpenses: record.totalExpenses, totalIncome: record.totalIncome,
        totalSalesCount: record.totalSalesCount, expectedCash: record.expectedCash,
      },
    },
    pos_sales: [],
    pos_expenses: [],
    pos_pending_orders: [],
  };
}

async function closeInTransaction(tx, { employee, closedBy }) {
  const [registerState, pendingOrders] = await getValues(['register_state', 'pos_pending_orders'], tx);
  if (!registerState?.isOpen) {
    const error = new Error('No hay caja abierta');
    error.status = 400;
    throw error;
  }

  if (pendingOrders?.length > 0) {
    const error = new Error(
      `Hay ${pendingOrders.length} pedido(s) en preparación sin resolver.`
    );
    error.status = 400;
    throw error;
  }

  const [sales, expenses, registers] = (await getValues(['pos_sales', 'pos_expenses', 'pos_registers'], tx)).map(value => value || []);
  const cashSummary = calculateRegisterCashSummary(registerState.initialCash, sales, expenses);
  const closedAt = new Date().toISOString();
  const closer = closedBy || employee || 'Desconocido';

  const closeRecord = {
    id: crypto.randomUUID(),
    date: closedAt,
    totalSalesCount: cashSummary.totalSalesCount,
    totalIncome: cashSummary.totalIncome,
    totalExpenses: cashSummary.totalExpenses,
    cashSales: cashSummary.cashSales,
    expectedCash: cashSummary.expectedCash,
    employee: employee || 'Desconocido',
    closedBy: closer,
    openedBy: registerState.openedBy,
    registerNumber: 'Caja 01',
    sales,
    expenses,
    initialCash: registerState.initialCash,
    openedAt: registerState.openedAt,
  };

  await setValues({
    pos_registers: [closeRecord, ...registers],
    ...closedTurn(closeRecord),
  }, tx);

  return closeRecord;
}

module.exports = {
  ALLOWED_KEYS,
  getValue,
  getRawValues,
  listRegisters,
  getRegisterEmployees,
  getRegister,
  getRegisterTotals,
  getRegisterStatistics,
  setValue,
  appendToArray,
  closeRegister,
  commitPosOperation,
};
