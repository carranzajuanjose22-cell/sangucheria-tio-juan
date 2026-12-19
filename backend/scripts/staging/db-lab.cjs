'use strict';
// Sólo archivos temporales nuevos. No carga dotenv ni acepta URLs externas.
const {createClient}=require('@libsql/client'),{migrateMenu}=require('../../src/menu/schema');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function verifyMigration(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'jpcfix-stage-lab-')),file=path.join(dir,'source.db'),backup=path.join(dir,'backup.db');
  let client=createClient({url:'file:'+file.replaceAll('\\','/')});
  try{
    await client.executeMultiple(`PRAGMA foreign_keys=ON;CREATE TABLE Catalog(id TEXT PRIMARY KEY,type TEXT UNIQUE,data TEXT,actualizado TEXT);CREATE TABLE User(id TEXT PRIMARY KEY,name TEXT);INSERT INTO User VALUES('staging-user','Usuario ficticio');INSERT INTO Catalog VALUES('staging-catalog','OTROS','{"products":[{"id":"staging-water","name":"Producto ficticio","price":1000}]}','2026-12-14');`);
    const baseline=hash((await client.execute('SELECT * FROM Catalog ORDER BY id')).rows),users=hash((await client.execute('SELECT * FROM User ORDER BY id')).rows);
    const schema=hash((await client.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name")).rows);
    client.close();fs.copyFileSync(file,backup);client=createClient({url:'file:'+file.replaceAll('\\','/')});await client.execute('PRAGMA foreign_keys=ON');
    await migrateMenu(client);await migrateMenu(client);
    const expected=['menu_config','menu_products','menu_publication_locks','menu_catalog_insert_v1','menu_catalog_update_v1','menu_catalog_delete_v1'];
    const actual=(await client.execute("SELECT name FROM sqlite_master WHERE name LIKE 'menu_%'")).rows.map(r=>r.name);
    if(expected.some(name=>!actual.includes(name))||(await client.execute('PRAGMA foreign_key_check')).rows.length)throw Error('Esquema incompleto');
    const index=await client.execute("PRAGMA index_list('menu_products')");if(!index.rows.some(row=>row.unique))throw Error('PK compuesta ausente');
    if(baseline!==hash((await client.execute('SELECT * FROM Catalog ORDER BY id')).rows)||users!==hash((await client.execute('SELECT * FROM User ORDER BY id')).rows))throw Error('Datos comerciales alterados');
    const tx=await client.transaction('write');await tx.execute("UPDATE Catalog SET data='{}' WHERE id='staging-catalog'");await tx.rollback();tx.close();
    if(baseline!==hash((await client.execute('SELECT * FROM Catalog ORDER BY id')).rows))throw Error('Rollback fallido');
    await client.executeMultiple(`DROP TRIGGER menu_catalog_insert_v1;DROP TRIGGER menu_catalog_update_v1;DROP TRIGGER menu_catalog_delete_v1;DROP TABLE menu_publication_locks;DROP TABLE menu_products;DROP TABLE menu_config;`);
    if(schema!==hash((await client.execute("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name")).rows))throw Error('Reversión no equivalente');
    client.close();fs.copyFileSync(backup,path.join(dir,'restored.db'));client=createClient({url:'file:'+path.join(dir,'restored.db').replaceAll('\\','/')});
    if(baseline!==hash((await client.execute('SELECT * FROM Catalog ORDER BY id')).rows))throw Error('Restore fallido');
    return {environment:'temporary-local-files',migration:'passed',idempotency:'passed',constraints:'passed',commercialData:'unchanged',rollback:'passed',restoration:'passed'};
  }finally{client.close();for(const name of fs.readdirSync(dir)){try{fs.unlinkSync(path.join(dir,name));}catch(error){if(!['EBUSY','EPERM'].includes(error.code))throw error;}}if(!fs.readdirSync(dir).length)fs.rmdirSync(dir);}
}
if(require.main===module)verifyMigration().then(result=>console.log(JSON.stringify(result))).catch(()=>{console.error('Laboratorio local falló; no hubo conexiones externas.');process.exitCode=1;});
module.exports={verifyMigration};
