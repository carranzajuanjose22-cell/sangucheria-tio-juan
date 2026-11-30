'use strict';

const { db } = require('../db');
const { catalog } = require('../models/schema');
const { eq, inArray } = require('drizzle-orm');
const { validateCatalogData } = require('../utils/numbers');

function newId() {
  return crypto.randomUUID();
}

async function getCatalogByType(type) {
  const result = await db.select().from(catalog).where(eq(catalog.type, type));
  return result[0] || null;
}

async function getPosCatalogs() {
  const types = ['MIGA', 'OTROS', 'PROMOCIONES'];
  const rows = await db.select({ type: catalog.type, data: catalog.data }).from(catalog).where(inArray(catalog.type, types));
  const values = new Map();
  for (const { type, data } of rows) {
    try { values.set(type, JSON.parse(data)); }
    catch { values.set(type, null); }
  }
  return Object.fromEntries(types.map(type => [type, values.get(type) ?? null]));
}

async function upsertCatalog(type, data) {
  validateCatalogData(data);
  const existing = await getCatalogByType(type);
  const dataString = JSON.stringify(data);

  if (existing) {
    const [updated] = await db
      .update(catalog)
      .set({ data: dataString, actualizado: new Date().toISOString() })
      .where(eq(catalog.type, type))
      .returning();
    return updated;
  } else {
    const [created] = await db
      .insert(catalog)
      .values({ id: newId(), type, data: dataString })
      .returning();
    return created;
  }
}

module.exports = { getCatalogByType, getPosCatalogs, upsertCatalog };
