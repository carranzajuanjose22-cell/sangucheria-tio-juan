'use strict';
require('dotenv/config');
const {createClient}=require('@libsql/client');
const {migrateMenu}=require('../src/menu/schema');
async function main(){
  const env=process.env.MENU_MIGRATION_ENV,url=process.env.TURSO_DATABASE_URL;
  if(!['development','staging'].includes(env)||!url||(env==='development'&&!url.startsWith('file:'))||process.env.NODE_ENV==='production'||process.env.VERCEL)throw Error('Migración manual: se requiere entorno development con DB file: desechable o staging explícito; no producción.');
  const client=createClient({url,authToken:process.env.TURSO_AUTH_TOKEN||undefined});
  try{await migrateMenu(client);console.log('Migración aditiva de carta completada.');}finally{client.close();}
}
main().catch(()=>{console.error('No se pudo migrar la carta. Verificá entorno autorizado y esquema Catalog existente.');process.exitCode=1;});
