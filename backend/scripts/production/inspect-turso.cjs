'use strict';
// Turso: BEGIN READONLY, SELECT/PRAGMA de inspección y ROLLBACK exclusivamente.
// DDL y reversión se ejecutan únicamente sobre el restore local, nunca sobre Turso.
const fs=require('node:fs'),path=require('node:path'),{parseEnv}=require('node:util'),{createHash}=require('node:crypto');
const {createClient}=require('@libsql/client'),{snapshot,restoreLocal,backupAndMigrate}=require('../staging/additive-migration.cjs');
const fingerprint=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const objects=['menu_config','menu_products','menu_publication_locks','menu_catalog_insert_v1','menu_catalog_update_v1','menu_catalog_delete_v1'];
const rollbackSQL=`BEGIN TRANSACTION;
DROP TRIGGER IF EXISTS menu_catalog_insert_v1;
DROP TRIGGER IF EXISTS menu_catalog_update_v1;
DROP TRIGGER IF EXISTS menu_catalog_delete_v1;
DROP TABLE IF EXISTS menu_publication_locks;
DROP TABLE IF EXISTS menu_products;
DROP TABLE IF EXISTS menu_config;
COMMIT;\n`;
async function inspect(profile,directory){
  if(!process.argv.includes('--allow-read'))throw Error('Autorización de lectura requerida');
  if(!profile.endsWith('.env.menu-production.local'))throw Error('Perfil productivo explícito requerido');
  const p=parseEnv(fs.readFileSync(profile,'utf8')),c=parseEnv(fs.readFileSync(path.resolve(__dirname,'../../.env'),'utf8'));
  const url=new URL(c.TURSO_DATABASE_URL),expected=p.PRODUCTION_EXPECTED_TURSO_HOST;
  if(p.MENU_ENABLED!=='false'||p.PRODUCTION_MIGRATION_APPROVED!=='false'||url.protocol!=='libsql:'||url.hostname!==expected||!url.hostname.endsWith('.turso.io')||url.username||url.password||url.search||url.hash||!['','/'].includes(url.pathname)||!c.TURSO_AUTH_TOKEN)throw Error('Destino productivo no confirmado');
  directory=path.resolve(directory);const allowed=path.resolve(__dirname,'../../../.staging')+path.sep;
  if(!directory.startsWith(allowed)||!fs.existsSync(directory)||fs.readdirSync(directory).length)throw Error('Directorio privado nuevo requerido');
  const report={checkedAt:new Date().toISOString(),destinationMatchesConfiguredHost:true,hostFingerprint:fingerprint(expected),remoteTransaction:'read-only',remoteWrites:0,MENU_ENABLED:false};
  const reportFile=path.join(directory,'report.json'),save=()=>fs.writeFileSync(reportFile,JSON.stringify(report,null,2));let phase='remote-read',client,local;
  try{
    client=createClient({url:c.TURSO_DATABASE_URL,authToken:c.TURSO_READONLY_AUTH_TOKEN||c.TURSO_AUTH_TOKEN,intMode:'bigint'});
    const transaction=await client.transaction('read');let data;
    const guard=sql=>{const text=typeof sql==='string'?sql:sql.sql;if(!/^\s*(SELECT\b|PRAGMA\s+(integrity_check|foreign_key_check|table_info|index_list|index_info)\b)/i.test(text))throw Error('SQL no permitido sobre remoto');};
    const read={execute:statement=>{guard(statement);return transaction.execute(statement);},batch:statements=>{statements.forEach(guard);return transaction.batch(statements);}};
    try{
      data=await snapshot(read);
      report.sourceIntegrity=(await read.execute('PRAGMA integrity_check')).rows[0].integrity_check;
      report.sourceForeignKeyViolations=(await read.execute('PRAGMA foreign_key_check')).rows.length;
    }finally{await transaction.rollback();transaction.close();client.close();client=null;}
    if(data.schema.some(x=>x.name==='jpcfix_staging_fixture'))throw Error('Marcador de staging en destino');
    for(const name of ['User','Catalog','cloud_store'])if(!data.tables.some(t=>t.name===name))throw Error('Esquema comercial esperado ausente');
    const catalog=data.tables.find(t=>t.name==='Catalog');for(const column of ['id','type','data','actualizado'])if(!catalog.columns.includes(column))throw Error('Catálogo incompatible');
    const dataColumn=catalog.columns.indexOf('data');for(const row of catalog.rows)JSON.parse(row[dataColumn]);
    report.tableCount=data.tables.length;report.rowCount=data.tables.reduce((sum,t)=>sum+t.rows.length,0);
    report.objectConflicts=data.schema.filter(x=>objects.includes(x.name.toLowerCase())).map(x=>({name:x.name,type:x.type}));
    phase='private-backup';const backup=path.join(directory,'before.private.json');const fd=fs.openSync(backup,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(data));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    report.snapshotSha256=fingerprint(data);if(fingerprint(JSON.parse(fs.readFileSync(backup,'utf8')))!==report.snapshotSha256)throw Error('Backup no verificable');
    report.backupBytes=fs.statSync(backup).size;save();
    phase='local-restore';const localFile=path.join(directory,'restored.sqlite');await restoreLocal(backup,localFile);report.restore='verified-local';
    if(report.sourceIntegrity!=='ok'||report.sourceForeignKeyViolations||report.objectConflicts.length)throw Error('Conflicto o integridad preexistente: no migrar');
    phase='local-migration-rehearsal';local=createClient({url:'file:'+localFile.replaceAll('\\','/'),intMode:'bigint'});
    if(fingerprint(await snapshot(local))!==report.snapshotSha256)throw Error('Restore distinto');
    await backupAndMigrate(local,path.join(directory,'rehearsal.private.json'),{expectedSnapshot:data});
    report.migrationCompatibility='passed-on-real-backup-local-only';
    report.initialPublished=Number((await local.execute("SELECT published FROM menu_config WHERE id='main'")).rows[0].published);
    if(report.initialPublished!==0)throw Error('Carta no quedó despublicada');
    const indices=(await local.execute("PRAGMA index_list('menu_products')")).rows;report.productPrimaryKeyVerified=indices.some(x=>Number(x.unique)===1);
    if(!report.productPrimaryKeyVerified)throw Error('PK ausente');
    phase='local-specific-rollback';fs.writeFileSync(path.join(directory,'rollback-menu.sql'),rollbackSQL,{flag:'wx'});await local.executeMultiple(rollbackSQL);
    if(fingerprint(await snapshot(local))!==report.snapshotSha256)throw Error('Reversión local no equivalente');
    report.specificRollback='verified-exact-schema-and-data';report.commercialData='unchanged-in-rehearsal';report.status='passed';save();return {report:path.relative(process.cwd(),reportFile),...report};
  }catch(error){report.status='blocked';report.phase=phase;report.errorCode=error.code||'INSPECTION_NOT_COMPLETED';save();throw Error('Inspección bloqueada en '+phase+'; revisar informe privado sin compartir datos');}
  finally{client?.close();local?.close();}
}
if(require.main===module)inspect(process.argv[2],process.argv[3]).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={inspect,rollbackSQL};
