'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createClient}=require('@libsql/client'),{validate,applyMigration}=require('../scripts/production/menu-release.cjs');
const config={DEPLOYMENT_ENV:'production',MENU_ENABLED:'false',MENU_PROJECT:'re-bueno',SUPABASE_STORAGE_BUCKET:'carta-publica',SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_TEST_ONLY',MENU_PUBLIC_HOST:'carta.example.com',MENU_PUBLIC_URL:'https://carta.example.com/carta/re-bueno'};
test('producción: configuración desactivada, separación Storage y autorización de migración',()=>{
  assert.equal(validate(config).MENU_ENABLED,'false');assert.throws(()=>validate(config,{apply:true}));
  assert.throws(()=>validate({...config,PRODUCTION_MIGRATION_APPROVED:'true',PRODUCTION_WRITERS_STOPPED:'true'},{apply:true,stagingOrigin:config.SUPABASE_URL}));
  assert.equal(validate({...config,PRODUCTION_MIGRATION_APPROVED:'true',PRODUCTION_WRITERS_STOPPED:'true',STAGING_STORAGE_KEYS_RETIRED:'true'},{apply:true,stagingOrigin:config.SUPABASE_URL}).MENU_ENABLED,'false');
  for(const patch of [{MENU_ENABLED:'true'},{MENU_PROJECT:'re-bueno-staging'},{MENU_PUBLIC_URL:'https://carta.example.com/carta/re-bueno?token=x'},{SUPABASE_STORAGE_BUCKET:'carta-publica-staging'}])assert.throws(()=>validate({...config,...patch}));
  assert.equal(validate({...config,PRODUCTION_MIGRATION_APPROVED:'true',PRODUCTION_WRITERS_STOPPED:'true'},{apply:true}).MENU_ENABLED,'false');
});
test('migración productiva preparada: fixture local, restauración antes de DDL y catálogo/usuarios intactos',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'menu-release-')),file=path.join(dir,'fixture.sqlite');
  await require('../scripts/staging/prepare-fixture.cjs').prepareFixture(file,'local-release-test-only');
  const client=createClient({url:'file:'+file.replaceAll('\\','/'),intMode:'bigint'});
  try{const before=await require('../scripts/staging/additive-migration.cjs').snapshot(client);const result=await applyMigration(client,path.join(dir,'backup'));assert.equal(result.migration,'committed');assert.equal(result.commercialData,'unchanged');for(const table of before.tables)assert.deepEqual((await require('../scripts/staging/additive-migration.cjs').snapshot(client)).tables.find(t=>t.name===table.name),table);assert(fs.existsSync(path.join(dir,'backup','restore-verified.sqlite')));}finally{client.close();for(const sub of ['backup','']){const target=path.join(dir,sub);if(fs.existsSync(target)){for(const name of fs.readdirSync(target)){const p=path.join(target,name);if(fs.statSync(p).isFile())try{fs.unlinkSync(p);}catch(e){if(!['EBUSY','EPERM'].includes(e.code))throw e;}}if(sub&&!fs.readdirSync(target).length)fs.rmdirSync(target);}}if(!fs.readdirSync(dir).length)fs.rmdirSync(dir);}
});
test('backup rechaza cambios comerciales posteriores al respaldo y conserva enteros de 64 bits',async()=>{
  const {snapshot,backupAndMigrate,restoreLocal}=require('../scripts/staging/additive-migration.cjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'menu-backup-race-')),client=createClient({url:'file:'+path.join(dir,'source.sqlite').replaceAll('\\','/'),intMode:'bigint'});
  try{
    await client.executeMultiple("CREATE TABLE Catalog(id TEXT PRIMARY KEY,type TEXT,data TEXT);CREATE TABLE commercial_numbers(id INTEGER PRIMARY KEY,value INTEGER);CREATE TABLE commercial_history(id INTEGER PRIMARY KEY AUTOINCREMENT,payload BLOB);INSERT INTO commercial_history(id,payload) VALUES(100,x'0102');DELETE FROM commercial_history;CREATE TABLE z_parent(id INTEGER PRIMARY KEY);CREATE TABLE a_child(id INTEGER PRIMARY KEY,parent_id INTEGER REFERENCES z_parent(id));INSERT INTO z_parent VALUES(1);INSERT INTO a_child VALUES(1,1);");
    await client.execute({sql:'INSERT INTO commercial_numbers VALUES(1,?)',args:[9007199254740993n]});const before=await snapshot(client);
    await client.execute('INSERT INTO commercial_numbers VALUES(2,42)');
    await assert.rejects(backupAndMigrate(client,path.join(dir,'rejected.json'),{expectedSnapshot:before}),/La base cambió/);
    assert.equal((await client.execute("SELECT name FROM sqlite_master WHERE name LIKE 'menu_%'")).rows.length,0);
    await backupAndMigrate(client,path.join(dir,'backup.json'));await restoreLocal(path.join(dir,'backup.json'),path.join(dir,'restored.sqlite'));
    const restored=createClient({url:'file:'+path.join(dir,'restored.sqlite').replaceAll('\\','/'),intMode:'bigint'});try{assert.equal((await restored.execute('SELECT value FROM commercial_numbers WHERE id=1')).rows[0].value,9007199254740993n);await restored.execute("INSERT INTO commercial_history(payload) VALUES(x'0304')");assert.equal((await restored.execute('SELECT id FROM commercial_history')).rows[0].id,101n);}finally{restored.close();}
  }finally{client.close();for(const name of fs.readdirSync(dir))try{fs.unlinkSync(path.join(dir,name));}catch(e){if(!['EBUSY','EPERM'].includes(e.code))throw e;}if(!fs.readdirSync(dir).length)fs.rmdirSync(dir);}
});
test('release productivo rechaza objetos reservados preexistentes sin modificar su contenido',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'menu-release-conflict-')),client=createClient({url:'file:'+path.join(dir,'fixture.sqlite').replaceAll('\\','/'),intMode:'bigint'});
  try{await client.executeMultiple("CREATE TABLE Catalog(id TEXT PRIMARY KEY,type TEXT,data TEXT);CREATE TABLE MENU_PRODUCTS(private_value TEXT);INSERT INTO MENU_PRODUCTS VALUES('preservar');");await assert.rejects(applyMigration(client,path.join(dir,'backup')),/preexistentes/);assert.equal((await client.execute('SELECT private_value FROM MENU_PRODUCTS')).rows[0].private_value,'preservar');assert.equal((await client.execute("SELECT name FROM sqlite_master WHERE name='menu_config'")).rows.length,0);}finally{client.close();for(const sub of ['backup','']){const target=path.join(dir,sub);if(fs.existsSync(target)){for(const name of fs.readdirSync(target)){const p=path.join(target,name);if(fs.statSync(p).isFile())try{fs.unlinkSync(p);}catch(e){if(!['EBUSY','EPERM'].includes(e.code))throw e;}}if(sub&&!fs.readdirSync(target).length)fs.rmdirSync(target);}}if(!fs.readdirSync(dir).length)fs.rmdirSync(dir);}
});
