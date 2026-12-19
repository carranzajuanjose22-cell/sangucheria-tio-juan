'use strict';

// Adaptación aditiva de templates/02-carta.sqlite.sql a un comercio y catálogo JSON.
async function migrateMenu(client) {
  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS menu_config (
      id TEXT PRIMARY KEY CHECK(id='main'), config TEXT NOT NULL,
      published INTEGER NOT NULL DEFAULT 0 CHECK(published IN(0,1)),
      revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
      published_revision INTEGER NOT NULL DEFAULT 0 CHECK(published_revision>=0 AND published_revision<=revision),
      published_hash TEXT, target TEXT, last_success TEXT, last_error TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS menu_products (
      scope TEXT NOT NULL DEFAULT 'main' CHECK(scope='main') REFERENCES menu_config(id),
      product_id TEXT NOT NULL, metadata TEXT NOT NULL,
      PRIMARY KEY(scope,product_id)
    );
    CREATE TABLE IF NOT EXISTS menu_publication_locks (
      scope TEXT PRIMARY KEY CHECK(scope='main'), owner TEXT NOT NULL,
      target TEXT NOT NULL, revision INTEGER, content_hash TEXT,
      uncertain INTEGER NOT NULL DEFAULT 0 CHECK(uncertain IN(0,1)), started_at TEXT NOT NULL
    );
  `);
  await client.execute({sql:`INSERT OR IGNORE INTO menu_config(id,config,updated_at) VALUES('main',?,?)`, args:[JSON.stringify({name:'Re Bueno',description:'',welcome:'',logo:null,cover:null,primaryColor:'#876021',backgroundColor:'#F5EFE3'}),new Date().toISOString()]});
  // Los triggers son parte de la misma transacción comercial, incluso con escritores antiguos.
  for (const op of ['INSERT','UPDATE','DELETE']) {
    const row = op === 'DELETE' ? 'OLD' : 'NEW';
    await client.execute(`CREATE TRIGGER IF NOT EXISTS menu_catalog_${op.toLowerCase()}_v1 AFTER ${op} ON Catalog
      WHEN ${op==='UPDATE' ? "(OLD.type IN ('MIGA','OTROS','PROMOCIONES') OR NEW.type IN ('MIGA','OTROS','PROMOCIONES')) AND (OLD.data IS NOT NEW.data OR OLD.type IS NOT NEW.type)" : `${row}.type IN ('MIGA','OTROS','PROMOCIONES')`}
      BEGIN UPDATE menu_config SET revision=revision+1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id='main'; END`);
  }
}

module.exports = { migrateMenu };
