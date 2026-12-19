'use strict';
// Operación manual futura. No carga dotenv, no se invoca desde el arranque comercial.
const fs=require('node:fs'),path=require('node:path'),{parseEnv}=require('node:util');
const {backupAndMigrate,restoreLocal,snapshot}=require('../staging/additive-migration.cjs');
function validate(c,{apply=false,stagingOrigin}={}){
  if(c.DEPLOYMENT_ENV!=='production'||c.MENU_ENABLED!=='false'||c.MENU_PROJECT!=='re-bueno'||c.SUPABASE_STORAGE_BUCKET!=='carta-publica')throw Error('Configuración productiva inválida');
  const storage=new URL(c.SUPABASE_URL),publicUrl=new URL(c.MENU_PUBLIC_URL);
  if(!/^https:\/\/[a-z0-9]{20}\.supabase\.co\/$/.test(storage.href)||!c.SUPABASE_SECRET_KEY?.startsWith('sb_secret_'))throw Error('Storage productivo inválido');
  // Se puede reutilizar el proyecto cerrado de pruebas, retirando antes sus claves secretas.
  if(apply&&storage.origin===stagingOrigin&&c.STAGING_STORAGE_KEYS_RETIRED!=='true')throw Error('Retirar las claves secretas de pruebas antes de promover este proyecto');
  if(publicUrl.protocol!=='https:'||publicUrl.hostname!==c.MENU_PUBLIC_HOST||publicUrl.port||publicUrl.username||publicUrl.password||publicUrl.search||publicUrl.hash||publicUrl.pathname!=='/carta/re-bueno'||/localhost|staging|\.invalid$|\.test$/.test(publicUrl.hostname))throw Error('URL HTTPS definitiva requerida');
  if(apply&&(c.PRODUCTION_MIGRATION_APPROVED!=='true'||c.PRODUCTION_WRITERS_STOPPED!=='true'))throw Error('Se requieren autorización expresa y ventana sin escritores');
  return c;
}
function readProfile(file){
  if(!file?.endsWith('.env.menu-production.local'))throw Error('Perfil privado productivo explícito requerido');
  return parseEnv(fs.readFileSync(file,'utf8'));
}
async function applyMigration(client,directory){
  fs.mkdirSync(directory,{recursive:false});const beforeFile=path.join(directory,'before.private.json');
  const tx=await client.transaction('read');let before;
  try{before=await snapshot(tx);}finally{await tx.rollback();tx.close();}
  const fd=fs.openSync(beforeFile,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(before));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  await restoreLocal(beforeFile,path.join(directory,'restore-verified.sqlite'));
  const reserved=['menu_config','menu_products','menu_publication_locks','menu_catalog_insert_v1','menu_catalog_update_v1','menu_catalog_delete_v1'];
  if(before.schema.some(object=>reserved.includes(object.name.toLowerCase())))throw Error('Objetos de carta preexistentes: inspeccionar antes de migrar; no sobrescribir');
  // Compara dentro del lock de escritura; si hubo cambios desde el backup no migra.
  return backupAndMigrate(client,path.join(directory,'migration.private.json'),{expectedSnapshot:before});
}
async function run(){
  const file=process.argv[2],apply=process.argv.includes('--apply'),c=readProfile(file);
  const stagingFile=path.resolve(__dirname,'../../.env.staging.local');
  const staging=fs.existsSync(stagingFile)?parseEnv(fs.readFileSync(stagingFile,'utf8')):{};
  if(!staging.SUPABASE_URL)throw Error('Referencia de staging requerida para impedir mezclar Storage');
  validate(c,{apply,stagingOrigin:new URL(staging.SUPABASE_URL).origin});
  if(!apply){console.log(JSON.stringify({configuration:'valid',menuEnabled:false,database:'not-connected',migration:'not-run'}));return;}
  // Reutiliza variables Turso del sistema suministradas por el operador, nunca crea una DB.
  const dbArgument=process.argv.indexOf('--db-env');
  const dbProfile=dbArgument>=0?parseEnv(fs.readFileSync(process.argv[dbArgument+1],'utf8')):{};
  const url=c.TURSO_DATABASE_URL||process.env.TURSO_DATABASE_URL||dbProfile.TURSO_DATABASE_URL,token=c.TURSO_AUTH_TOKEN||process.env.TURSO_AUTH_TOKEN||dbProfile.TURSO_AUTH_TOKEN;
  const target=new URL(url);
  if(target.protocol!=='libsql:'||target.hostname!==c.PRODUCTION_EXPECTED_TURSO_HOST||!target.hostname.endsWith('.turso.io')||!['','/'].includes(target.pathname)||target.username||target.password||target.port||target.search||target.hash||!token)throw Error('Destino Turso existente no confirmado');
  const root=path.resolve(__dirname,'../../../.staging');fs.mkdirSync(root,{recursive:true});
  const directory=path.join(root,'production-menu-'+Date.now());
  const client=require('@libsql/client').createClient({url,authToken:token,intMode:'bigint'});
  try{console.log(JSON.stringify(await applyMigration(client,directory)));}finally{client.close();}
}
if(require.main===module)run().catch(()=>{console.error('Preparación/migración no completada; revisar autorización, destino o backup. Datos privados omitidos.');process.exitCode=1;});
module.exports={validate,applyMigration};
