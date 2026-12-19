'use strict';
const fs=require('node:fs'),path=require('node:path'),{parseEnv}=require('node:util');
// Perfil explícito: jamás hereda .env, Turso remoto ni hosts productivos.
function readLocalProfile(file){
  if(!file?.endsWith('.env.staging.local'))throw Error('Perfil privado explícito requerido');
  const c=parseEnv(fs.readFileSync(file,'utf8'));
  if(c.DEPLOYMENT_ENV!=='staging'||c.MENU_ENABLED!=='false'||c.STAGING_APPROVED!=='false'||c.MENU_PROJECT!=='re-bueno-staging'||c.SUPABASE_STORAGE_BUCKET!=='carta-publica-staging'||!c.SUPABASE_SECRET_KEY?.startsWith('sb_secret_')||!/^\w{20}$/.test(c.STAGING_SUPABASE_PROJECT_REF||''))throw Error('Perfil de pruebas incorrecto');
  if(new URL(c.SUPABASE_URL).href!==`https://${c.STAGING_SUPABASE_PROJECT_REF}.supabase.co/`)throw Error('Project Ref no coincide');
  return Object.freeze({...c,SUPABASE_URL:new URL(c.SUPABASE_URL).origin,fixture:path.resolve(__dirname,'../../../.staging/re-bueno-staging.sqlite')});
}
module.exports={readLocalProfile};
