'use strict';
// Única red autorizada: Supabase del perfil validado. DB siempre una copia local.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto'),{pathToFileURL}=require('node:url');
const {createClient}=require('@libsql/client'),express=require('express'),jwt=require('jsonwebtoken'),sharp=require('sharp');
const {readLocalProfile}=require('./local-profile.cjs'),{backupAndMigrate,restoreLocal}=require('./additive-migration.cjs');
const {createRepository}=require('../../src/menu/repository'),{createStorage}=require('../../src/menu/storage'),{createPublisher}=require('../../src/menu/publisher');
const {createMenuRouter}=require('../../src/menu/routes'),{createMenuAuthentication}=require('../../src/menu/authorization');
const fingerprint=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
async function integration(profile,{allowStorage=false}={}){
  if(!allowStorage)throw Error('Falta --allow-storage: autorización de pruebas reales requerida');
  const c=readLocalProfile(profile),id=randomUUID().slice(0,8),project=c.MENU_PROJECT+'-it-'+id;
  const sourceHash=fingerprint(fs.readFileSync(c.fixture)),dir=path.join(path.dirname(c.fixture),'integration-'+id);fs.mkdirSync(dir);
  const file=path.join(dir,'fixture.sqlite');fs.copyFileSync(c.fixture,file);
  const client=createClient({url:'file:'+file.replaceAll('\\','/')});let server,stage='fixture';
  const results={date:new Date().toISOString(),scope:'local-sqlite-and-staging-storage',project,database:'local-copy',checks:{},pending:[]};
  const record=(key,value='passed')=>{results.checks[key]=value;fs.writeFileSync(path.join(dir,'results.json'),JSON.stringify(results,null,2));};
  try{
    assert.equal((await client.execute("SELECT version FROM jpcfix_staging_fixture WHERE id='staging-only'")).rows[0]?.version,1);
    assert.equal((await client.execute('PRAGMA integrity_check')).rows[0].integrity_check,'ok');
    stage='migration';await backupAndMigrate(client,path.join(dir,'before-menu.private.json'));await restoreLocal(path.join(dir,'before-menu.private.json'),path.join(dir,'restored.sqlite'));await backupAndMigrate(client,path.join(dir,'repeat.private.json'));record('additiveMigrationBackupRestoreAndIdempotency');
    const repo=createRepository(client);const headers={apikey:c.SUPABASE_SECRET_KEY};
    stage='bucket';const bucketResponse=await fetch(c.SUPABASE_URL+'/storage/v1/bucket/'+c.SUPABASE_STORAGE_BUCKET,{headers,redirect:'error',signal:AbortSignal.timeout(8000)});assert(bucketResponse.ok);
    const bucket=await bucketResponse.json();assert.equal(bucket.public,true);assert.equal(bucket.file_size_limit,2097152);assert.deepEqual([...bucket.allowed_mime_types].sort(),['application/json','image/webp']);record('realBucketSettings');
    let failure=null;const transport=async(url,options)=>{
      assert.equal(new URL(url).origin,new URL(c.SUPABASE_URL).origin);
      const manifest=new URL(url).pathname.endsWith('/catalog/manifest.json'),write=options.method==='POST';
      if(failure==='offline')throw Error('TEST_OFFLINE');
      if(failure==='incomplete'&&write&&!manifest)throw Error('TEST_INCOMPLETE');
      const response=await fetch(url,options);
      if(failure==='lost-ack'&&write&&manifest){failure=null;throw Error('TEST_LOST_ACK');}
      return response;
    };
    const storage=createStorage({url:c.SUPABASE_URL,key:c.SUPABASE_SECRET_KEY,bucket:c.SUPABASE_STORAGE_BUCKET,project,fetchImpl:transport}),publisher=createPublisher(repo,storage);
    const secret=randomUUID();const app=express();app.use(express.json({limit:'3mb'}));
    const tokenMiddleware=(req,res,next)=>{try{req.user=jwt.verify((req.headers.authorization||'').split(' ')[1],secret);next();}catch{res.sendStatus(401);}};
    // Usa la contraseña privada contra el hash de la fixture; tokens efímeros sólo en memoria.
    app.post('/api/auth/login',async(req,res)=>{const user=(await client.execute("SELECT * FROM User WHERE id='staging-admin'")).rows[0];if(req.body.email!==user.email||!await require('bcryptjs').compare(req.body.password||'',user.password))return res.sendStatus(401);res.json({success:true,token:jwt.sign({userId:user.id,role:user.role},secret),user:{id:user.id,name:user.name,role:user.role}});});
    const authenticate=createMenuAuthentication({tokenMiddleware,client,subscription:{getStatus:async()=>({isExpired:false})}});
    app.use('/api/menu',createMenuRouter({repo,publisher,storage,authenticate,project}));
    server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
    const origin='http://127.0.0.1:'+server.address().port;
    stage='authentication';const login=await fetch(origin+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'staging-admin@rebuenooo.invalid',password:c.STAGING_ADMIN_PASSWORD})});assert.equal(login.status,200);const token=(await login.json()).token;
    const api=async(route='',method='GET',body)=>{const r=await fetch(origin+'/api/menu'+route,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});assert.equal(r.status,200,'API '+route);return r.json();};
    assert.equal((await fetch(origin+'/api/menu')).status,401);record('adminAuthentication');
    let state=await api();assert.equal(state.products.length,5);
    const publicBase=c.SUPABASE_URL+'/storage/v1/object/public/'+c.SUPABASE_STORAGE_BUCKET;
    const {loadCatalog}=await import(pathToFileURL(path.resolve(__dirname,'../../../frontend/src/menu/contract.js')).href);
    let publicRequests=0;
    const load=()=>loadCatalog({project,projects:[project],base:publicBase,fetchImpl:async(url,options)=>{assert(!options.headers);assert.equal(options.credentials,'omit');publicRequests++;return fetch(url,options);}});
    stage='images';const references=[];
    for(const color of ['#d4a34f','#292929']){const base64=(await sharp({create:{width:40,height:30,channels:3,background:color}}).png().toBuffer()).toString('base64');const image=await api('/images','POST',{kind:'products',base64});references.push(image.image);state=await api('/products/'+encodeURIComponent('other:staging-product'),'PUT',{metadata:{image:image.image},revision:state.revision});const r=await fetch(storage.publicBase+'/'+image.image.slice(7));assert(r.ok);assert.equal((await sharp(Buffer.from(await r.arrayBuffer())).metadata()).format,'webp');}
    assert.notEqual(references[0],references[1]);record('realImageUploadReadAndReplacement');
    stage='publish';state=await api('/publish','POST',{published:true,revision:state.revision});assert.equal(state.pending,false);let catalog=(await load()).catalog;assert.equal(catalog.published,true);assert.equal(catalog.promotions.length,1);record('realPublicationAndAnonymousRead');
    stage='products';state=await api('/products/'+encodeURIComponent('other:staging-product'),'PUT',{metadata:{category:'Categoría de integración',availability:'soldout'},commercial:{price:1234},revision:state.revision});
    catalog=(await load()).catalog;let p=catalog.categories.find(x=>x.name==='Categoría de integración').products.find(x=>x.id==='other:staging-product');assert.equal(p.price,1234);assert.equal(p.available,false);assert.equal(p.image,references[1]);
    state=await api('/products','PUT',{ids:['other:staging-product'],metadata:{visible:false},revision:state.revision});assert(!(await load()).catalog.categories.flatMap(c=>c.products).some(p=>p.id==='other:staging-product'));
    state=await api('/products','PUT',{ids:['other:staging-product'],metadata:{visible:true,availability:'available'},revision:state.revision});record('pricesCategoriesAvailabilityVisibility');
    stage='unpublish';state=await api('/publish','POST',{published:false,revision:state.revision});catalog=(await load()).catalog;assert.equal(catalog.published,false);assert.equal(catalog.categories.length,0);assert.equal(catalog.promotions.length,0);state=await api('/publish','POST',{published:true,revision:state.revision});assert.equal((await load()).catalog.published,true);record('unpublishAndRepublish');
    stage='concurrency';const revision=state.revision,secondClient=createClient({url:'file:'+file.replaceAll('\\','/')});let concurrent;
    try{concurrent=await Promise.allSettled([repo.saveConfig({welcome:'Concurrente A'},revision),createRepository(secondClient).saveConfig({welcome:'Concurrente B'},revision)]);}finally{secondClient.close();}
    assert.equal(concurrent.filter(r=>r.status==='fulfilled').length,1);const conflict=concurrent.find(r=>r.status==='rejected').reason;record('concurrentRejection',{status:conflict.status||null,code:conflict.code||null});assert(conflict.status===409||['SQLITE_BUSY','SQLITE_BUSY_SNAPSHOT'].includes(conflict.code));stage='concurrency-stale-retry';await assert.rejects(repo.saveConfig({welcome:'Obsoleto'},revision),{status:409});stage='concurrency-publish';const concurrentPublication=await publisher.synchronize();record('concurrentPublication',concurrentPublication);assert.equal(concurrentPublication.ok,true);record('optimisticConcurrentWrites');
    stage='failure-recovery';failure='incomplete';await repo.saveConfig({welcome:'Publicación incompleta'},Number((await repo.snapshot()).config.revision));assert.equal((await publisher.synchronize()).code,'PUBLICATION_FAILED');failure=null;assert.equal((await publisher.synchronize()).ok,true);
    failure='offline';await repo.saveConfig({welcome:'Conexión interrumpida'},Number((await repo.snapshot()).config.revision));assert.equal((await publisher.synchronize()).ok,false);failure=null;assert.equal((await publisher.synchronize()).ok,true);
    failure='lost-ack';await repo.saveConfig({welcome:'Recuperación confirmada'},Number((await repo.snapshot()).config.revision));assert.equal((await publisher.synchronize()).code,'PUBLICATION_UNCERTAIN');assert((await repo.lock()).uncertain);assert.equal((await publisher.synchronize()).ok,true);assert.equal(await repo.lock(),undefined);record('realStorageWithInjectedOfflineIncompleteAndLostAcknowledgment');
    stage='cache';const before=Number((await repo.snapshot()).config.revision);catalog=(await load()).catalog;assert.equal(catalog.revision,before);assert.equal(catalog.restaurant.welcome,'Recuperación confirmada');record('publicChangePropagation');
    const originalExecute=client.execute.bind(client),originalTx=client.transaction.bind(client);let databaseCalls=0;client.execute=(...args)=>{databaseCalls++;return originalExecute(...args);};client.transaction=(...args)=>{databaseCalls++;return originalTx(...args);};await load();await load();assert.equal(databaseCalls,0);client.execute=originalExecute;client.transaction=originalTx;record('zeroDatabaseCallsPerPublicVisit');
    stage='anonymous-policies';if(c.STAGING_SUPABASE_PUBLISHABLE_KEY){record('anonymousPolicies',await require('./storage-probe.cjs').probe(c));}else results.pending.push('STAGING_SUPABASE_PUBLISHABLE_KEY: probar denegación de escritura/listado con una clave válida');
    assert.equal(fingerprint(fs.readFileSync(c.fixture)),sourceHash);assert.equal((await client.execute('PRAGMA integrity_check')).rows[0].integrity_check,'ok');assert.equal((await client.execute('PRAGMA foreign_key_check')).rows.length,0);record('originalFixtureUnchangedAndFinalIntegrity');
    results.publicRequests=publicRequests;results.pending.push('QR físico: requiere URL HTTPS alojada y teléfono');record('completed');
    return {report:path.relative(process.cwd(),path.join(dir,'results.json')),checks:Object.keys(results.checks).length,pending:results.pending};
  }catch(error){results.failedStage=stage;results.failure={type:error.name,code:error.code||null,status:error.status||null,operator:error.operator||null,location:error.stack?.split('\n').find(line=>line.includes('local-integration.cjs:'))?.trim()};record('completed','failed');throw Error('Prueba falló en etapa '+stage+'; detalles privados omitidos');}
  finally{if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}client.close();}
}
if(require.main===module)integration(process.argv[2],{allowStorage:process.argv.includes('--allow-storage')}).then(async r=>{console.log(JSON.stringify(r));if(process.argv.includes('--serve'))await require('./local-preview.cjs').preview(process.argv[2],r.report);}).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={integration};
