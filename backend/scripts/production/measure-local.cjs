'use strict';
// Medición comparativa de rutas existentes. Sin dotenv, Supabase ni Turso remotos.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{performance}=require('node:perf_hooks');
async function measure(){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'menu-performance-')),file=path.join(directory,'fixture.sqlite');
  await require('../staging/prepare-fixture.cjs').prepareFixture(file,'local-performance-test-only');
  Object.assign(process.env,{DOTENV_CONFIG_PATH:path.join(directory,'no-env'),TURSO_DATABASE_URL:'file:'+file.replaceAll('\\','/'),TURSO_AUTH_TOKEN:'unused-local-fixture',JWT_SECRET:randomUUID(),MENU_ENABLED:'false'});
  const client=require('../../src/db').client,express=require('express'),app=express();
  await client.execute("UPDATE Subscription SET paidThrough='2099-12-31',blocked=0 WHERE id='main'");
  app.use('/api/menu',require('../../src/menu/runtime').createProductionRouter());app.use(express.json());
  app.use('/api/catalog',require('../../src/routes/catalogRoutes'));app.use('/api/store',require('../../src/routes/storeRoutes'));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const token=require('jsonwebtoken').sign({userId:'staging-admin',role:'Admin'},process.env.JWT_SECRET),base='http://127.0.0.1:'+server.address().port;
  const request=async(route,body)=>{const start=performance.now(),r=await fetch(base+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});assert.equal(r.status,200);await r.arrayBuffer();return performance.now()-start;};
  const metrics=samples=>{samples.sort((a,b)=>a-b);return {p50Ms:+samples[Math.floor(samples.length*.5)].toFixed(3),p95Ms:+samples[Math.floor(samples.length*.95)].toFixed(3)};};
  async function round(prefix){const output={};for(const route of ['/api/catalog/OTROS','/api/store/pos_sales']){for(let i=0;i<5;i++)await request(route);const samples=[];for(let i=0;i<40;i++)samples.push(await request(route));output[route]=metrics(samples);}const sales=[];for(let i=0;i<40;i++)sales.push(await request('/api/store/operations/append-sale',{sale:{id:prefix+i,total:1000,payments:[{method:'Efectivo',amount:1000}],date:new Date().toISOString()}}));output.salesAppend=metrics(sales);return output;}
  try{
    await request('/api/store/register_state',{isOpen:true,initialCash:0,openedBy:'Fixture',openedAt:new Date().toISOString()});
    const before=await round('before-');await require('../../src/menu/schema').migrateMenu(client);const after=await round('after-');
    let calls=0;const execute=client.execute.bind(client),transaction=client.transaction.bind(client);client.execute=(...args)=>{calls++;return execute(...args);};client.transaction=(...args)=>{calls++;return transaction(...args);};
    for(let i=0;i<100;i++)await require('../../src/menu/runtime').syncAfterCatalog();assert.equal(calls,0);client.execute=execute;client.transaction=transaction;
    return {environment:'local-loopback-sqlite',requestsPerRead:40,salesPerPhase:40,beforeMigration:before,afterMigrationMenuDisabled:after,disabledMenuExtraDatabaseCalls:calls,productionLatency:'not-measured'};
  }finally{server.closeAllConnections();await new Promise(r=>server.close(r));client.close();for(const name of fs.readdirSync(directory))try{fs.unlinkSync(path.join(directory,name));}catch(e){if(!['EBUSY','EPERM'].includes(e.code))throw e;}if(!fs.readdirSync(directory).length)fs.rmdirSync(directory);}
}
if(require.main===module)measure().then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('Medición local falló; no se usaron bases externas');process.exitCode=1;});
module.exports={measure};
