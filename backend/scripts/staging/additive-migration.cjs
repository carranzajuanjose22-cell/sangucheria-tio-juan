'use strict';
// Sin CLI ni dotenv. El futuro operador debe proporcionar explícitamente el cliente autorizado.
const fs=require('node:fs'),{createHash}=require('node:crypto');
const {migrateMenu}=require('../../src/menu/schema');
const quote=name=>'"'+name.replaceAll('"','""')+'"';
const encode=value=>value instanceof ArrayBuffer||ArrayBuffer.isView(value)?{$blob:Buffer.from(value instanceof ArrayBuffer?value:value.buffer,value.byteOffset||0,value.byteLength).toString('base64')}:typeof value==='bigint'?(value>=BigInt(Number.MIN_SAFE_INTEGER)&&value<=BigInt(Number.MAX_SAFE_INTEGER)?Number(value):{$bigint:String(value)}):value;
const decode=value=>value?.$blob!==undefined?Buffer.from(value.$blob,'base64'):value?.$bigint!==undefined?BigInt(value.$bigint):value;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function snapshot(tx){
  const schema=(await tx.execute("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL AND (name NOT LIKE 'sqlite_%' OR name='sqlite_sequence') ORDER BY type,name")).rows.map(row=>({...row}));
  const definitions=schema.filter(r=>r.type==='table'),statements=definitions.map(table=>'SELECT * FROM '+quote(table.name));
  const results=typeof tx.batch==='function'?await tx.batch(statements):await Promise.all(statements.map(sql=>tx.execute(sql)));
  const tables=[];for(const [index,table]of definitions.entries()){
    const result=results[index];
    tables.push({name:table.name,columns:result.columns,rows:result.rows.map(row=>result.columns.map(name=>encode(row[name]))).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))});
  }
  return {format:'jpcfix-libsql-backup-v1',schema,tables};
}
async function backupAndMigrate(client,backupFile,{expectedSnapshot}={}){
  if(!backupFile)throw Error('Backup privado obligatorio');
  const tx=await client.transaction('write');
  try{
    const before=await snapshot(tx);
    if(expectedSnapshot&&hash(before)!==hash(expectedSnapshot))throw Error('La base cambió desde el respaldo verificado');
    const fd=fs.openSync(backupFile,'wx',0o600);
    try{fs.writeFileSync(fd,JSON.stringify(before));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    if(hash(JSON.parse(fs.readFileSync(backupFile,'utf8')))!==hash(before))throw Error('Backup no verificable');
    await migrateMenu(tx);
    const after=await snapshot(tx);
    for(const table of before.tables)if(!table.name.startsWith('menu_')&&hash(table)!==hash(after.tables.find(r=>r.name===table.name)))throw Error('Datos comerciales cambiaron');
    for(const row of before.schema)if(!row.name.startsWith('menu_')&&hash(row)!==hash(after.schema.find(r=>r.type===row.type&&r.name===row.name)))throw Error('Esquema comercial cambió');
    for(const name of ['menu_config','menu_products','menu_publication_locks','menu_catalog_insert_v1','menu_catalog_update_v1','menu_catalog_delete_v1'])if(!after.schema.some(r=>r.name===name))throw Error('Migración incompleta');
    if((await tx.execute('PRAGMA foreign_key_check')).rows.length||(await tx.execute('PRAGMA integrity_check')).rows[0].integrity_check!=='ok')throw Error('Integridad incorrecta');
    await tx.commit();return {backup:'verified-on-disk',migration:'committed',commercialData:'unchanged',commercialSchema:'unchanged'};
  }catch(e){await tx.rollback();throw e;}finally{tx.close();}
}
// Restauración de ensayo exclusivamente a un archivo NUEVO; nunca admite URL remota.
async function restoreLocal(backupFile,destination){
  const path=require('node:path');if(!path.isAbsolute(destination)||!destination.endsWith('.sqlite'))throw Error('Destino local absoluto requerido');
  const dump=JSON.parse(fs.readFileSync(backupFile,'utf8'));if(dump.format!=='jpcfix-libsql-backup-v1')throw Error('Formato incorrecto');
  const fd=fs.openSync(destination,'wx');fs.closeSync(fd);
  const client=require('@libsql/client').createClient({url:'file:'+destination.replaceAll('\\','/'),intMode:'bigint'});
  try{
    const tx=await client.transaction('write');try{
      // Las filas pueden referenciar tablas que se restauran después (o ciclos).
      // Se verifican todas las FKs al completar la transacción, sin alterar datos.
      await tx.execute('PRAGMA defer_foreign_keys=ON');
      for(const row of dump.schema.filter(r=>r.type==='table'&&r.name!=='sqlite_sequence'))await tx.execute(row.sql);
      for(const table of [...dump.tables.filter(t=>t.name!=='sqlite_sequence'),...dump.tables.filter(t=>t.name==='sqlite_sequence')]){
        if(table.name==='sqlite_sequence')await tx.execute('DELETE FROM sqlite_sequence');
        for(const row of table.rows)await tx.execute({sql:'INSERT INTO '+quote(table.name)+'('+table.columns.map(quote).join(',')+') VALUES('+row.map(()=>'?').join(',')+')',args:row.map(decode)});
      }
      for(const row of dump.schema.filter(r=>r.type!=='table'))await tx.execute(row.sql);
      if(hash(await snapshot(tx))!==hash(dump))throw Error('Restore no equivalente');await tx.commit();
    }catch(e){await tx.rollback();throw e;}finally{tx.close();}
    if((await client.execute('PRAGMA integrity_check')).rows[0].integrity_check!=='ok'||(await client.execute('PRAGMA foreign_key_check')).rows.length)throw Error('Restore inválido');
    return {restore:'verified-local-only'};
  }finally{client.close();}
}
module.exports={backupAndMigrate,restoreLocal,snapshot};
