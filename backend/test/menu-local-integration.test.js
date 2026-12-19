'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createClient}=require('@libsql/client'),{backupAndMigrate,restoreLocal}=require('../scripts/staging/additive-migration.cjs');
async function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'menu-additive-')),file=path.join(dir,'fixture.sqlite');
  await require('../scripts/staging/prepare-fixture.cjs').prepareFixture(file,'isolated-local-test-only');
  const client=createClient({url:'file:'+file.replaceAll('\\','/')});t.after(()=>{client.close();for(const name of fs.readdirSync(dir)){try{fs.unlinkSync(path.join(dir,name));}catch(e){if(!['EBUSY','EPERM'].includes(e.code))throw e;}}if(!fs.readdirSync(dir).length)fs.rmdirSync(dir);});return {dir,client};
}
test('libSQL: backup privado, migración atómica repetible y restore exacto a SQLite nueva',async t=>{
  const {dir,client}=await fixture(t),backup=path.join(dir,'backup.private.json');
  const before=(await client.execute('SELECT * FROM Catalog ORDER BY id')).rows;
  assert.equal((await backupAndMigrate(client,backup)).commercialData,'unchanged');
  assert.equal((await backupAndMigrate(client,path.join(dir,'repeat.private.json'))).migration,'committed');
  assert.deepEqual((await client.execute('SELECT * FROM Catalog ORDER BY id')).rows,before);
  assert.equal((await restoreLocal(backup,path.join(dir,'restored.sqlite'))).restore,'verified-local-only');
  await assert.rejects(restoreLocal(backup,'libsql://remote.turso.io'));
  await assert.rejects(backupAndMigrate(client,backup),{code:'EEXIST'});
});
test('fallo de DDL revierte toda la migración y conserva backup y catálogo',async t=>{
  const {dir,client}=await fixture(t),before=(await client.execute('SELECT * FROM Catalog ORDER BY id')).rows;
  const wrapped={transaction:async mode=>{const tx=await client.transaction(mode);return new Proxy(tx,{get(target,key){if(key==='execute')return statement=>{if(typeof statement==='string'&&statement.startsWith('CREATE TRIGGER'))throw Error('TEST_DDL_FAILURE');return target.execute(statement);};const value=target[key];return typeof value==='function'?value.bind(target):value;}});}};
  await assert.rejects(backupAndMigrate(wrapped,path.join(dir,'backup.private.json')),/TEST_DDL_FAILURE/);
  assert.equal((await client.execute("SELECT name FROM sqlite_master WHERE name LIKE 'menu_%'")).rows.length,0);
  assert.deepEqual((await client.execute('SELECT * FROM Catalog ORDER BY id')).rows,before);
  assert.equal((await restoreLocal(path.join(dir,'backup.private.json'),path.join(dir,'restored.sqlite'))).restore,'verified-local-only');
});
test('runner local rechaza otros proyectos, flags y referencias antes de cualquier red',()=>{
  const {readLocalProfile}=require('../scripts/staging/local-profile.cjs');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'menu-profile-')),file=path.join(dir,'.env.staging.local');
  try{for(const content of ['DEPLOYMENT_ENV=production','DEPLOYMENT_ENV=staging\nMENU_ENABLED=true','DEPLOYMENT_ENV=staging\nMENU_ENABLED=false\nSTAGING_APPROVED=true']){fs.writeFileSync(file,content);assert.throws(()=>readLocalProfile(file));}assert.throws(()=>readLocalProfile('.env'));}finally{fs.unlinkSync(file);fs.rmdirSync(dir);}
});
