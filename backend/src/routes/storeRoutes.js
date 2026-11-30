'use strict';

const express = require('express');
const { createHash } = require('node:crypto');
const router = express.Router();
const { authMiddleware, adminOnly } = require('../middleware/auth');
const storeService = require('../services/storeService');

router.use(authMiddleware);
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

const iso = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString() === value;
const validRange = (start, end) => iso(start) && iso(end) && start <= end;
const digits = value => typeof value === 'string' && /^\d+$/.test(value);
const strongTag = body => `"${createHash('sha256').update(body).digest('base64url')}"`;

function sendIfChanged(req, res, body) {
  const tag = strongTag(body);
  res.set('ETag', tag);
  if (req.get('If-None-Match') === tag) return res.status(304).end();
  return res.type('json').send(body);
}

router.get('/snapshot', async (req, res, next) => {
  const keys = typeof req.query.keys === 'string' ? [...new Set(req.query.keys.split(','))].sort() : [];
  if (!keys.length || keys.some(key => !storeService.ALLOWED_KEYS.has(key))) {
    return res.status(400).json({ error: 'Claves de almacenamiento inválidas' });
  }
  try {
    const values = await storeService.getRawValues(keys);
    const hash = createHash('sha256');
    for (const [key, raw] of values) hash.update(key).update('\0').update(raw).update('\0');
    const tag = `"${hash.digest('base64url')}"`;
    res.set('ETag', tag);
    // Fetch may send Cache-Control: no-cache with an explicit validator.
    if (req.get('If-None-Match') === tag) return res.status(304).end();
    const result = Object.fromEntries(values.map(([key, raw]) => [key, JSON.parse(raw)]));
    res.json(result);
  } catch (error) { res.removeHeader('ETag'); next(error); }
});

router.get('/registers', adminOnly, async (req, res, next) => {
  const { start, end, employee, limit = '50', offset = '0' } = req.query;
  if (!digits(limit) || Number(limit) < 1 || Number(limit) > 100 || !digits(offset) || !Number.isSafeInteger(Number(offset))
      || ((start !== undefined || end !== undefined) && !validRange(start, end))
      || (employee !== undefined && typeof employee !== 'string')) {
    return res.status(400).json({ error: 'Filtros o paginación inválidos' });
  }
  try {
    const result = await storeService.listRegisters({ start, end, employee, limit: Number(limit), offset: Number(offset) });
    sendIfChanged(req, res, JSON.stringify(result));
  }
  catch (error) { next(error); }
});

router.get('/register-totals', adminOnly, async (req, res, next) => {
  const { start, end } = req.query;
  if (!validRange(start, end)) return res.status(400).json({ error: 'Rango de fechas inválido' });
  try { sendIfChanged(req, res, JSON.stringify(await storeService.getRegisterTotals(start, end))); }
  catch (error) { next(error); }
});

router.get('/register-statistics', adminOnly, async (req, res, next) => {
  const { from, offset = '0' } = req.query;
  if (!digits(offset) || !Number.isSafeInteger(Number(offset)) || (from !== undefined && !iso(from))) {
    return res.status(400).json({ error: 'Rango o cursor inválido' });
  }
  try {
    const result = await storeService.getRegisterStatistics({ from, offset: Number(offset), limit: 50 });
    sendIfChanged(req, res, JSON.stringify(result));
  } catch (error) { next(error); }
});

router.get('/register-employees', adminOnly, async (req, res, next) => {
  try { sendIfChanged(req, res, JSON.stringify(await storeService.getRegisterEmployees())); }
  catch (error) { next(error); }
});

router.get('/registers/:id', adminOnly, async (req, res, next) => {
  try {
    const record = await storeService.getRegister(req.params.id);
    if (!record) return res.status(404).json({ error: 'Cierre de caja no encontrado' });
    res.json(record);
  } catch (error) { next(error); }
});

router.post('/operations/close-register', async (req, res) => {
  try {
    const { employee, closedBy } = req.body || {};
    const closeRecord = await storeService.closeRegister({ employee, closedBy });
    res.json({ success: true, closeRecord });
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message });
  }
});

router.post('/operations/append-sale', async (req, res) => {
  try {
    const { sale } = req.body || {};
    if (!sale?.id) {
      return res.status(400).json({ error: 'Venta inválida' });
    }
    const result = await storeService.appendToArray('pos_sales', sale);
    res.json({ success: true, sales: result.items, duplicate: result.duplicate });
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message });
  }
});

router.post('/operations/append-purchase', adminOnly, async (req, res) => {
  try {
    const { purchase } = req.body || {};
    if (typeof purchase?.id !== 'string' || !purchase.id || typeof purchase.description !== 'string'
      || !purchase.description.trim() || !Number.isFinite(purchase.amount) || purchase.amount <= 0
      || typeof purchase.date !== 'string' || !Number.isFinite(Date.parse(purchase.date))) {
      return res.status(400).json({ error: 'Compra inválida' });
    }
    const result = await storeService.appendToArray('pos_purchases', purchase);
    res.json({ success: true, purchases: result.items, duplicate: result.duplicate });
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message });
  }
});

router.get('/:key', async (req, res) => {
  try {
    const value = await storeService.getValue(req.params.key);
    res.json(value);
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message });
  }
});

router.post('/:key', async (req, res) => {
  try {
    await storeService.setValue(req.params.key, req.body);
    res.json({ success: true });
  } catch (error) {
    res.status(error.status || 500).json({ error: error.message });
  }
});

module.exports = router;
