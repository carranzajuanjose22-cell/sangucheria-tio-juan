'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {checkConfig,readProfile}=require('../scripts/staging/config.cjs'),{verifyMigration}=require('../scripts/staging/db-lab.cjs');
function fixture(){return {DEPLOYMENT_ENV:'staging',MENU_ENABLED:'false',MENU_PROJECT:'fixture-staging',SUPABASE_STORAGE_BUCKET:'fixture-staging',STAGING_TURSO_DATABASE_NAME:'fixture-staging',STAGING_SUPABASE_PROJECT_REF:'abcdefghijklmnopqrst',SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_TEST_ONLY',TURSO_DATABASE_URL:'libsql://fixture-staging-example.turso.io',STAGING_TURSO_HOST:'fixture-staging-example.turso.io',TURSO_AUTH_TOKEN:'TEST_ONLY',MENU_PUBLIC_URL:'https://menu-staging.example.invalid/carta/fixture-staging',STAGING_PUBLIC_HOST:'menu-staging.example.invalid',STAGING_APPROVED:'false'};}
test('perfil staging se valida sin red, menú deshabilitado; no hereda .env',()=>{assert.equal(checkConfig(fixture()).MENU_ENABLED,'false');assert.throws(()=>readProfile('.env'));assert.throws(()=>readProfile(undefined));});
test('operaciones remotas requieren autorización separada y destinos exactos',()=>{
  assert.throws(()=>checkConfig(fixture(),{remote:true}));assert.equal(checkConfig({...fixture(),STAGING_APPROVED:'true'},{remote:true}).DEPLOYMENT_ENV,'staging');
  for(const patch of [{MENU_ENABLED:'true'},{DEPLOYMENT_ENV:'production'},{MENU_PROJECT:'production'},{SUPABASE_STORAGE_BUCKET:'production'},{SUPABASE_URL:'https://other-project.supabase.co'},{TURSO_DATABASE_URL:'libsql://production.turso.io'},{TURSO_DATABASE_URL:'libsql://fixture-staging-example.turso.io?token=x'},{MENU_PUBLIC_URL:'https://menu.example.invalid/carta/fixture-staging'}])assert.throws(()=>checkConfig({...fixture(),...patch}));
});
test('backup/restore, migración y reversión se prueban sólo en DB temporal',async()=>{const result=await verifyMigration();assert.equal(result.commercialData,'unchanged');assert.equal(result.restoration,'passed');assert.equal(result.environment,'temporary-local-files');});
test('fixture usa esquema comercial existente y deshabilita usuarios del seeder; no sobrescribe archivos',async()=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{createClient}=require('@libsql/client'),{prepareFixture}=require('../scripts/staging/prepare-fixture.cjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stage-fixture-test-')),file=path.join(dir,'fixture.db');let client;
  try{
    const result=await prepareFixture(file,'local-test-only-password');assert.equal(result.menuMigrated,false);assert.equal(result.realBusinessData,false);assert.equal(result.catalogGroups,3);assert.equal(result.promotions,1);
    client=createClient({url:'file:'+file.replaceAll('\\','/')});const users=(await client.execute('SELECT email,status FROM User ORDER BY email')).rows;assert.equal(users.filter(u=>u.status==='Activo').length,1);assert.ok(users.filter(u=>u.email==='admin@sangucheria.com'||u.email==='creador@sangucheria.com').every(u=>u.status==='Inactivo'));
    assert.equal((await client.execute("SELECT name FROM sqlite_master WHERE name='menu_config'")).rows.length,0);
    const products=require('../src/menu/catalog').flatten((await client.execute('SELECT type,data FROM Catalog ORDER BY type')).rows);assert.equal(products.filter(p=>!p.promotion).length,4);assert.equal(products.filter(p=>p.promotion).length,1);assert.equal(new Set(products.map(p=>p.category)).size,3);
    const {migrate}=require('../scripts/staging/migrate.cjs');const migrated=await migrate(client);assert.equal(migrated.catalog,'unchanged');assert.equal(migrated.users,'unchanged');assert.equal((await migrate(client)).migration,'passed');
    await assert.rejects(prepareFixture(file,'local-test-only-password'));
  }finally{client?.close();for(const name of fs.readdirSync(dir)){try{fs.unlinkSync(path.join(dir,name));}catch(e){if(!['EBUSY','EPERM'].includes(e.code))throw e;}}if(!fs.readdirSync(dir).length)fs.rmdirSync(dir);}
});
function fakeStorage({unsafe=false}={}){
  const objects=new Map(),calls=[];
  return {calls,objects,fetch:async(url,options={})=>{
    calls.push({url,method:options.method||'GET',headers:options.headers,credentials:options.credentials});
    const isSecret=options.headers?.apikey==='sb_secret_TEST_ONLY',isAnon=options.headers?.apikey==='sb_publishable_TEST_ONLY',method=options.method||'GET';
    const pathname=new URL(url).pathname.replace('/storage/v1/object/public/','/storage/v1/object/');
    if(pathname==='/auth/v1/settings')return new Response('{}',{status:isAnon?200:401});
    if(pathname.includes('/object/list/'))return new Response('[]');
    if(['POST','PUT'].includes(method)){
      if(!isSecret&&!(unsafe&&isAnon))return new Response('{}',{status:403});
      objects.set(pathname,Buffer.from(options.body));return new Response('{}');
    }
    if(method==='DELETE'){if(!isSecret)return new Response('{}',{status:403});for(const prefix of JSON.parse(options.body).prefixes)objects.delete(pathname+'/'+prefix);return new Response('{}');}
    return objects.has(pathname)?new Response(method==='HEAD'?null:objects.get(pathname)):new Response('{}',{status:404});
  }};
}
test('probe Storage sólo escribe fixtures en prefijo separado y prueba anónimos con publishable key',async()=>{
  const {probe}=require('../scripts/staging/storage-probe.cjs'),mock=fakeStorage();const result=await probe({...fixture(),STAGING_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_TEST_ONLY'},mock.fetch);
  assert.equal(result.database,'not-used');assert.equal(result.anonymous,'insert-update-denied-and-original-unchanged');assert.equal(result.listing,'known-existing-scratch-object-not-listed');
  assert.ok(mock.calls.filter(c=>['POST','PUT'].includes(c.method)&&!c.url.includes('/list/')).every(c=>c.url.includes('/fixture-staging-probe/')));
  assert.ok(mock.calls.filter(c=>c.credentials==='omit').every(c=>!c.headers));
  assert.equal([...mock.objects.keys()].some(k=>k.includes('/probes/')),false);
});
test('probe no declara éxito con políticas de escritura anónima inseguras',async()=>{
  const {probe}=require('../scripts/staging/storage-probe.cjs'),mock=fakeStorage({unsafe:true});await assert.rejects(probe({...fixture(),STAGING_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_TEST_ONLY'},mock.fetch),/STAGING_POLICY_UNSAFE_INSERT/);
});
test('una clave publicable inválida no produce un falso éxito en pruebas negativas',async()=>{
  const {probe}=require('../scripts/staging/storage-probe.cjs'),mock=fakeStorage();await assert.rejects(probe({...fixture(),STAGING_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_INVALID'},mock.fetch),/no pudo validarse/);assert.equal(mock.objects.size,0);
});
