'use strict';
const {readProfile}=require('./config.cjs'),{migrateMenu}=require('../../src/menu/schema'),{createHash}=require('node:crypto');
const fingerprint=rows=>createHash('sha256').update(JSON.stringify(rows)).digest('hex');
async function migrate(client){
  const marker=await client.execute("SELECT version FROM jpcfix_staging_fixture WHERE id='staging-only'");if(marker.rows[0]?.version!==1)throw Error('Falta marcador de fixture');
  const before={catalog:fingerprint((await client.execute('SELECT * FROM Catalog ORDER BY id')).rows),users:fingerprint((await client.execute('SELECT * FROM User ORDER BY id')).rows)};
  await migrateMenu(client);
  const after={catalog:fingerprint((await client.execute('SELECT * FROM Catalog ORDER BY id')).rows),users:fingerprint((await client.execute('SELECT * FROM User ORDER BY id')).rows)};
  if(before.catalog!==after.catalog||before.users!==after.users)throw Error('Los datos comerciales cambiaron; no restaurar automáticamente');
  const objects=(await client.execute("SELECT type,name FROM sqlite_master WHERE name LIKE 'menu_%' ORDER BY type,name")).rows;
  const expected=['menu_config','menu_products','menu_publication_locks','menu_catalog_insert_v1','menu_catalog_update_v1','menu_catalog_delete_v1'];
  if(expected.some(name=>!objects.some(o=>o.name===name))||(await client.execute('PRAGMA foreign_key_check')).rows.length)throw Error('Verificación de esquema fallida');
  return {migration:'passed',catalog:'unchanged',users:'unchanged',objects:objects.map(o=>o.name),foreignKeys:'checked',backupAndWriters:'operator-confirmation-required'};
}
if(require.main===module){(async()=>{
  if(!process.argv.includes('--allow-remote')||!process.argv.includes('--migrate'))throw Error('Autorización requerida');
  const c=readProfile(process.argv[2],{remote:true});if(c.STAGING_WRITERS_STOPPED!=='true'||c.STAGING_BACKUP_VERIFIED!=='true')throw Error('Backup/ventana requeridos');
  const {createClient}=require('@libsql/client'),client=createClient({url:c.TURSO_DATABASE_URL,authToken:c.TURSO_AUTH_TOKEN});
  try{console.log(JSON.stringify(await migrate(client)));}finally{client.close();}
})().catch(()=>{console.error('Migración staging no aprobada o no verificada. No se revierte ni restaura información automáticamente.');process.exitCode=1;});}
module.exports={migrate};
