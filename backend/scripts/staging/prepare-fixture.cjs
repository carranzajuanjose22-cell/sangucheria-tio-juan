'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process'),{parseEnv}=require('node:util');
async function prepareFixture(file,password){
  if(typeof password!=='string'||password.length<16)throw Error('Contraseña de staging requerida (mínimo 16 caracteres)');
  const absolute=path.resolve(file);const handle=fs.openSync(absolute,'wx');fs.closeSync(handle);
  const dbUrl='file:'+absolute.replaceAll('\\','/');
  const initialize=spawnSync(process.execPath,['-e',"const {client}=require('./src/db');require('./src/models/migrate').ensureTables().finally(()=>client.close());"],{cwd:path.resolve(__dirname,'../..'),encoding:'utf8',env:{...process.env,DOTENV_CONFIG_PATH:path.join(path.dirname(absolute),'no-dotenv-file'),TURSO_DATABASE_URL:dbUrl,TURSO_AUTH_TOKEN:'unused-local-fixture',NODE_ENV:'test'}});
  if(initialize.status!==0)throw Error('Falló la inicialización local');
  const {createClient}=require('@libsql/client'),bcrypt=require('bcryptjs'),client=createClient({url:dbUrl});
  try{
    const hash=await bcrypt.hash(password,10);
    // Reserva los emails del seeder existente, INACTIVOS: al arrancar no se crean passwords por defecto.
    for(const [id,email,role,status]of [['staging-admin','staging-admin@rebuenooo.invalid','Admin','Activo'],['staging-reserved-admin','admin@sangucheria.com','Admin','Inactivo'],['staging-reserved-creator','creador@sangucheria.com','Creador','Inactivo']])await client.execute({sql:'INSERT INTO User(id,email,name,password,role,status) VALUES(?,?,?,?,?,?)',args:[id,email,'Fixture aislada',hash,role,status]});
    const catalogs=[
      ['staging-catalog','OTROS',{name:'Productos de prueba',products:[{id:'staging-product',name:'Producto ficticio',price:1000},{id:'staging-drink',name:'Bebida ficticia',price:600}]}],
      ['staging-miga-catalog','MIGA',{name:'Sándwiches de prueba',varieties:[{id:'staging-variety',name:'Variedad ficticia',presentations:[{id:'staging-dozen',name:'Docena de prueba',price:2000,recipe:[],recipe2:[]},{id:'staging-half',name:'Media docena de prueba',price:1100,recipe:[],recipe2:[]}]}]}],
      ['staging-promotions-catalog','PROMOCIONES',{name:'Promociones de prueba',promotions:[{id:'staging-promotion',name:'Promoción ficticia',price:2400,components:[{sellableId:'miga:staging-variety:staging-dozen',label:'Docena de prueba',quantity:1},{sellableId:'other:staging-drink',label:'Bebida ficticia',quantity:1}]}]}]
    ];
    for(const [id,type,data]of catalogs)await client.execute({sql:'INSERT INTO Catalog(id,type,data) VALUES(?,?,?)',args:[id,type,JSON.stringify(data)]});
    await client.executeMultiple("CREATE TABLE jpcfix_staging_fixture(id TEXT PRIMARY KEY CHECK(id='staging-only'),version INTEGER NOT NULL);INSERT INTO jpcfix_staging_fixture VALUES('staging-only',1);");
    const tables=(await client.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")).rows.map(r=>r.name);
    return {database:'new-local-fixture',commercialSchema:'existing-migration-reused',tables:tables.length,catalogGroups:3,regularProducts:4,promotions:1,menuMigrated:false,defaultSeedAccounts:'inactive',realBusinessData:false};
  }finally{client.close();}
}
if(require.main===module){(async()=>{
  const profile=process.argv[2];if(!profile?.endsWith('.env.staging.local'))throw Error('Perfil explícito requerido');
  const c=parseEnv(fs.readFileSync(profile,'utf8'));if(c.DEPLOYMENT_ENV!=='staging'||c.MENU_ENABLED!=='false'||c.STAGING_APPROVED!=='false')throw Error('Perfil incorrecto');
  const dir=path.resolve(__dirname,'../../../.staging');fs.mkdirSync(dir,{recursive:true});console.log(JSON.stringify(await prepareFixture(path.join(dir,'re-bueno-staging.sqlite'),c.STAGING_ADMIN_PASSWORD)));
})().catch(()=>{console.error('No se creó una fixture utilizable. Verificá perfil/contraseña o archivo ya existente. No se sobreescriben bases.');process.exitCode=1;});}
module.exports={prepareFixture};
