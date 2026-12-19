'use strict';
const {readProfile}=require('./config.cjs');
async function run(){
  const remote=process.argv.includes('--allow-remote'),config=readProfile(process.argv[2],{remote});
  const result={profile:'staging',menuEnabled:false,configuration:'valid',remoteChecks:'not-run'};
  if(remote){
    const {createClient}=require('@libsql/client'),client=createClient({url:config.TURSO_DATABASE_URL,authToken:config.TURSO_AUTH_TOKEN});
    try{await client.execute('SELECT 1');const marker=await client.execute("SELECT version FROM jpcfix_staging_fixture WHERE id='staging-only'");if(marker.rows[0]?.version!==1)throw Error('No es una fixture aislada');const tables=await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('Catalog','menu_config','menu_products','menu_publication_locks') ORDER BY name");result.database={connection:'passed',fixtureMarker:'passed',tables:tables.rows.map(row=>row.name)};}finally{client.close();}
    const response=await fetch(`${config.SUPABASE_URL.replace(/\/$/,'')}/storage/v1/bucket/${config.SUPABASE_STORAGE_BUCKET}`,{headers:{apikey:config.SUPABASE_SECRET_KEY},redirect:'error',signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw Error('Storage no disponible');
    const bucket=await response.json();
    if(bucket.public!==true||bucket.file_size_limit<2097152||!['application/json','image/webp'].every(type=>bucket.allowed_mime_types?.includes(type))||bucket.allowed_mime_types.some(type=>!['application/json','image/webp'].includes(type)))throw Error('Restricciones del bucket incorrectas');
    result.storage={connection:'passed',bucketSettings:'passed'};result.remoteChecks='read-only';
  }
  console.log(JSON.stringify(result));
}
run().catch(()=>{console.error('Preflight no aprobado. Sin credenciales en la salida; verificá perfil, autorización y disponibilidad.');process.exitCode=1;});
