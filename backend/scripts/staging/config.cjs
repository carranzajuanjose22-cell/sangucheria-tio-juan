'use strict';
const fs=require('node:fs'),{parseEnv}=require('node:util');
function checkConfig(c,{remote=false}={}){
  const reject=()=>{throw Error('Perfil staging inválido o no autorizado. Revisá la guía; no se abrió ninguna conexión.');};
  if(c.DEPLOYMENT_ENV!=='staging'||c.MENU_ENABLED!=='false'||!/^[-a-z0-9]+-staging$/.test(c.MENU_PROJECT||'')||!/^[-a-z0-9]+-staging$/.test(c.SUPABASE_STORAGE_BUCKET||'')||!/^[-a-z0-9]+-staging$/.test(c.STAGING_TURSO_DATABASE_NAME||''))reject();
  if(c.MENU_PROJECT.length>57||c.SUPABASE_STORAGE_BUCKET.length>63||c.STAGING_TURSO_DATABASE_NAME.length>63)reject();
  let supabase,db,publicUrl;
  try{supabase=new URL(c.SUPABASE_URL);db=new URL(c.TURSO_DATABASE_URL);publicUrl=new URL(c.MENU_PUBLIC_URL);}catch{reject();}
  if(!/^[a-z0-9]{20}$/.test(c.STAGING_SUPABASE_PROJECT_REF||'')||supabase.href!==`https://${c.STAGING_SUPABASE_PROJECT_REF}.supabase.co/`||!c.SUPABASE_SECRET_KEY?.startsWith('sb_secret_'))reject();
  if(db.protocol!=='libsql:'||db.hostname!==c.STAGING_TURSO_HOST||!db.hostname.endsWith('.turso.io')||!db.hostname.includes(c.STAGING_TURSO_DATABASE_NAME)||!['','/'].includes(db.pathname)||db.username||db.password||db.search||db.hash||!c.TURSO_AUTH_TOKEN)reject();
  if(publicUrl.protocol!=='https:'||publicUrl.hostname!==c.STAGING_PUBLIC_HOST||publicUrl.username||publicUrl.password||publicUrl.search||publicUrl.hash||publicUrl.pathname!==`/carta/${c.MENU_PROJECT}`||!publicUrl.hostname.includes('staging'))reject();
  if(remote&&c.STAGING_APPROVED!=='true')reject();
  return Object.freeze({...c});
}
function readProfile(file,options){if(!file||!file.endsWith('.env.staging.local'))throw Error('Indicá un archivo explícito terminado en .env.staging.local; no se usa .env.');return checkConfig(parseEnv(fs.readFileSync(file,'utf8')),options);}
module.exports={checkConfig,readProfile};
