'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createClient}=require('@libsql/client'),express=require('express'),jwt=require('jsonwebtoken'),sharp=require('sharp');
const {migrateMenu}=require('../src/menu/schema'),{createRepository}=require('../src/menu/repository');
const {flatten,buildCatalog,hashCatalog,validateCatalog}=require('../src/menu/catalog');
const {createPublisher}=require('../src/menu/publisher'),{createStorage}=require('../src/menu/storage');
const {processImage}=require('../src/menu/images'),{createMenuRouter,publicUrl}=require('../src/menu/routes');
const {createMenuAuthentication}=require('../src/menu/authorization');
const miga={name:'Miga',varieties:[{id:'v-string',name:'Jamón',unitSaleEnabled:true,unitPrice:800,presentations:[{id:'docena-string',name:'Docena',price:10000,wholesalePrice:9000,recipe:[{inputId:'PRIVATE_COST',quantity:5}]}]}]};
async function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'reb-menu-test-'));
  const client=createClient({url:'file:'+path.join(dir,'test.db').replaceAll('\\','/')});t.after(()=>{client.close();for(const file of fs.readdirSync(dir)){try{fs.unlinkSync(path.join(dir,file));}catch(e){if(!['EBUSY','EPERM'].includes(e.code))throw e;}}if(!fs.readdirSync(dir).length)fs.rmdirSync(dir);});
  await client.executeMultiple(`PRAGMA foreign_keys=ON;CREATE TABLE Catalog(id TEXT PRIMARY KEY,type TEXT UNIQUE,data TEXT,actualizado TEXT);CREATE TABLE "User"(id TEXT PRIMARY KEY,role TEXT,status TEXT);
    INSERT INTO "User" VALUES('admin','Admin','Activo'),('cashier','Cajero','Activo'),('disabled','Admin','Inactivo');`);
  for(const [type,data]of [['MIGA',miga],['OTROS',{products:[{id:'water',name:'Agua',price:1000,cost:'PRIVATE_COST'}]}],['PROMOCIONES',{promotions:[{id:'combo',name:'Promo',price:10500,components:[{sellableId:'miga:v-string:docena-string',quantity:1},{sellableId:'other:water',quantity:1}]}]}]])await client.execute({sql:'INSERT INTO Catalog VALUES(?,?,?,?)',args:[type,type,JSON.stringify(data),new Date().toISOString()]});
  await migrateMenu(client);const repo=createRepository(client);
  const files=new Map(),calls=[];let failure=null;
  const fetchImpl=async(url,options)=>{
    calls.push({url,method:options.method,headers:options.headers});
    const path=new URL(url).pathname.split('/bucket/re-bueno/')[1],isManifest=path==='catalog/manifest.json';
    if(options.method==='POST'){
      if(failure==='upload'&&!isManifest)throw Error('SENSITIVE_SECRET');
      if(failure==='before'&&isManifest)throw Error('SENSITIVE_SECRET');
      if(files.has(path)&&options.headers['x-upsert']==='false')return new Response('{}',{status:409});
      files.set(path,Buffer.from(options.body));
      if(failure==='after'&&isManifest)throw Error('SENSITIVE_SECRET');
      return new Response('{}',{status:200});
    }
    return files.has(path)?new Response(options.method==='HEAD'?null:files.get(path),{status:200}):new Response('{}',{status:404});
  };
  const storage=createStorage({url:'https://storage.example.test',key:'sb_secret_FAKE',bucket:'bucket',project:'re-bueno',fetchImpl}),publisher=createPublisher(repo,storage);
  return {client,repo,storage,publisher,files,calls,fail:value=>{failure=value;},revision:async()=>Number((await repo.snapshot()).config.revision)};
}
test('migración aditiva repetible, scope único, FKs y configuración inicialmente despublicada',async t=>{
  const f=await fixture(t);await migrateMenu(f.client);assert.equal(await f.revision(),1);assert.equal((await f.repo.snapshot()).config.published,0);
  assert.equal((await f.client.execute('PRAGMA foreign_key_check')).rows.length,0);
  await assert.rejects(f.client.execute("INSERT INTO menu_products VALUES('foreign','x','{}')"));
  assert.equal((await f.client.execute('SELECT count(*) AS n FROM Catalog')).rows[0].n,3);
});
test('proyección usa IDs string y precio comercial; nunca recetas, costos, mayoristas ni componentes',async t=>{
  const f=await fixture(t),dto=buildCatalog(await f.repo.snapshot(),true),raw=JSON.stringify(dto);
  assert.ok(dto.categories.flatMap(c=>c.products).some(p=>p.id==='miga:v-string:docena-string'));assert.equal(dto.promotions.length,1);
  assert.doesNotMatch(raw,/PRIVATE_COST|wholesale|recipe|components|cost|users|stock/i);
  assert.equal(dto.categories.flatMap(c=>c.products).find(p=>p.id==='miga:v-string:docena-string').price,10000);
  assert.throws(()=>validateCatalog({...dto,password:'private'}));
});
test('catálogo excluye inactivos y promociones con componentes ausentes/anidados',()=>{
  const rows=[{type:'OTROS',data:{products:[{id:'one',name:'Activo',price:1},{id:'two',name:'Inactivo',price:2,active:false}]}},{type:'PROMOCIONES',data:{promotions:[{id:'bad',name:'Inválida',price:3,components:[{sellableId:'other:one'},{sellableId:'promo:bad'}]}]}}];
  const products=flatten(rows);assert.equal(products.some(p=>p.promotion),false);assert.equal(products.find(p=>p.id==='other:two').active,false);
});
test('metadatos separados, ocultos/agotados/destacados y categoría pública sin tocar el catálogo',async t=>{
  const f=await fixture(t);await f.repo.saveProducts(['other:water'],{availability:'soldout',featured:true,category:'Bebidas'},1);
  let dto=buildCatalog(await f.repo.snapshot(),true);const water=dto.categories.find(c=>c.name==='Bebidas').products[0];assert.equal(water.available,false);assert.equal(water.featured,true);
  await f.repo.saveProducts(['other:water'],{visible:false},await f.revision());dto=buildCatalog(await f.repo.snapshot(),true);assert.equal(dto.categories.some(c=>c.name==='Bebidas'),false);
  assert.equal(JSON.parse((await f.repo.snapshot()).catalogs.find(c=>c.type==='OTROS').data).products[0].name,'Agua');
});
test('edición comercial y metadata atómicas, revisión y precio única fuente; no-op y conflicto optimista',async t=>{
  const f=await fixture(t);await f.repo.saveProducts(['other:water'],{},1,{price:1200,name:'Agua fría'});const revision=await f.revision();
  await f.repo.saveProducts(['other:water'],{visible:true},revision,{price:1200,name:'Agua fría'});assert.equal(await f.revision(),revision);
  await assert.rejects(f.repo.saveProducts(['other:water'],{description:'No persistir'},revision,{price:-1}));assert.equal(await f.revision(),revision);assert.equal((await f.repo.internal()).find(p=>p.id==='other:water').description,'');
  await assert.rejects(f.repo.saveConfig({name:'Otra'},1),{status:409});
  const row=(await f.repo.snapshot()).catalogs.find(c=>c.type==='OTROS');assert.equal(JSON.parse(row.data).products[0].price,1200);
});
test('lote rechaza IDs ajenos, scope inyectado, campos privados y disponibilidad stock inexistente',async t=>{
  const f=await fixture(t);
  for(const ids of [['other:water','other:foreign'],['other:water','other:water']])await assert.rejects(f.repo.saveProducts(ids,{visible:false},1));
  await assert.rejects(f.repo.saveProducts(['other:water'],{scope:'foreign'},1));await assert.rejects(f.repo.saveProducts(['other:water'],{availability:'stock'},1));await assert.rejects(f.repo.saveProducts(['other:water'],{},1,{cost:5}));assert.equal(await f.revision(),1);
});
test('guardado comercial directo invalida dentro del commit y no-op SQL no invalida',async t=>{
  const f=await fixture(t),row=(await f.repo.snapshot()).catalogs[0];await f.client.execute({sql:'UPDATE Catalog SET data=? WHERE type=?',args:[row.data,row.type]});assert.equal(await f.revision(),1);
  const tx=await f.client.transaction('write');await tx.execute("DELETE FROM Catalog WHERE type='OTROS'");await tx.rollback();tx.close();assert.equal(await f.revision(),1);
  await f.client.execute("DELETE FROM Catalog WHERE type='OTROS'");assert.equal(await f.revision(),2);
});
test('publicar, deduplicar, despublicar con arrays vacíos; históricos inmutables conservados',async t=>{
  const f=await fixture(t);await f.repo.setPublished(true,1);assert.equal((await f.publisher.synchronize()).ok,true);
  const count=f.calls.filter(c=>c.method==='POST').length;assert.equal((await f.publisher.synchronize()).ok,true);assert.equal(f.calls.filter(c=>c.method==='POST').length,count);
  const before=JSON.parse(f.files.get('catalog/manifest.json'));await f.repo.setPublished(false,await f.revision());await f.publisher.synchronize();const active=JSON.parse(f.files.get('catalog/manifest.json')),catalog=JSON.parse(f.files.get('catalog/'+active.catalog));
  assert.equal(catalog.published,false);assert.deepEqual(catalog.categories,[]);assert.deepEqual(catalog.promotions,[]);assert.ok(f.files.has('catalog/'+before.catalog));
});
test('fallo previo a activación conserva publicación válida y datos guardados, sanea errores y permite retry',async t=>{
  const f=await fixture(t);await f.repo.setPublished(true,1);await f.publisher.synchronize();const before=f.files.get('catalog/manifest.json').toString();
  await f.repo.saveProducts(['other:water'],{description:'Cambio guardado'},await f.revision());f.fail('upload');assert.equal((await f.publisher.synchronize()).ok,false);
  assert.equal(f.files.get('catalog/manifest.json').toString(),before);assert.equal((await f.repo.internal()).find(p=>p.id==='other:water').description,'Cambio guardado');assert.equal((await f.repo.snapshot()).config.last_error,'PUBLICATION_FAILED');assert.equal(await f.repo.lock(),undefined);
  f.fail(null);assert.equal((await f.publisher.synchronize()).ok,true);
});
test('respuesta perdida tras activar conserva lock; reconciliación prueba revisión/hash y libera',async t=>{
  const f=await fixture(t);await f.repo.setPublished(true,1);f.fail('after');assert.equal((await f.publisher.synchronize()).code,'PUBLICATION_UNCERTAIN');assert.equal((await f.repo.lock()).uncertain,1);
  f.fail(null);assert.equal((await f.publisher.synchronize()).ok,true);assert.equal(await f.repo.lock(),undefined);assert.equal((await f.repo.snapshot()).config.published_revision,await f.revision());
});
test('incertidumbre sin prueba no roba locks, ni vence por reloj; escritor vivo impide otro publicador',async t=>{
  const f=await fixture(t);f.fail('before');assert.equal((await f.publisher.synchronize()).code,'PUBLICATION_UNCERTAIN');f.fail(null);assert.equal((await f.publisher.synchronize()).code,'PUBLICATION_UNCERTAIN');assert.ok(await f.repo.lock());
  await f.repo.release((await f.repo.lock()).owner);await f.repo.acquire(f.storage.target);assert.equal((await createPublisher(createRepository(f.client),f.storage).synchronize()).code,'PUBLICATION_LOCKED');
});
test('dos escritores concurrentes mantienen activación monotónica y mismo contenido por revisión',async t=>{
  const f=await fixture(t);await f.repo.setPublished(true,1);const results=await Promise.all([f.publisher.synchronize(),createPublisher(createRepository(f.client),f.storage).synchronize()]);assert.ok(results.some(r=>r.ok));
  const active=await f.storage.readActive();assert.equal(active.revision,await f.revision());assert.equal(active.contentHash,hashCatalog(buildCatalog(await f.repo.snapshot())));
});
test('cambio durante envío se publica en segunda pasada sin perder revisión nueva',async t=>{
  const f=await fixture(t),activate=f.storage.activate;let changed=false;
  f.storage.activate=async manifest=>{await activate(manifest);if(!changed){changed=true;await f.repo.saveConfig({welcome:'Cambio concurrente'},await f.revision());}};
  assert.equal((await f.publisher.synchronize()).ok,true);assert.equal((await f.storage.readActive()).revision,await f.revision());
});
test('misma revisión con contenido distinto no sobrescribe el activo',async t=>{
  const f=await fixture(t);await f.publisher.synchronize();const active=JSON.parse(f.files.get('catalog/manifest.json')),catalog=JSON.parse(f.files.get('catalog/'+active.catalog));catalog.restaurant.name='Alterado';const hash=hashCatalog(catalog),catalogPath=`revisions/${catalog.revision}-${hash}.json`;f.files.set('catalog/'+catalogPath,Buffer.from(JSON.stringify(catalog)));f.files.set('catalog/manifest.json',Buffer.from(JSON.stringify({...active,contentHash:hash,catalog:catalogPath})));await f.repo.error('RETRY_REQUIRED');assert.equal((await f.publisher.synchronize()).code,'PUBLICATION_CONFLICT');
});
test('revisión antigua o mismo número distinto hash se rechaza; cambio de destino republica',async t=>{
  const f=await fixture(t);await f.publisher.synchronize();const manifest=JSON.parse(f.files.get('catalog/manifest.json')),catalog=JSON.parse(f.files.get('catalog/'+manifest.catalog));
  catalog.revision+=5;const hash=hashCatalog(catalog),path=`revisions/${catalog.revision}-${hash}.json`;f.files.set('catalog/'+path,Buffer.from(JSON.stringify(catalog)));f.files.set('catalog/manifest.json',Buffer.from(JSON.stringify({...manifest,revision:catalog.revision,catalog:path,contentHash:hash})));
  await f.repo.saveConfig({welcome:'nuevo'},await f.revision());assert.equal((await f.publisher.synchronize()).code,'PUBLICATION_CONFLICT');
  f.files.set('catalog/manifest.json',Buffer.from(JSON.stringify(manifest)));f.storage.target='another-safe-target';assert.equal((await f.publisher.synchronize()).ok,true);assert.equal((await f.repo.snapshot()).config.target,'another-safe-target');
});
test('referencias ausentes/externas se rechazan, despublicar no requiere fotos existentes',async t=>{
  const f=await fixture(t),image='/media/products/'+ 'a'.repeat(64)+'.webp';await f.repo.setPublished(true,1);await f.repo.saveProducts(['other:water'],{image},await f.revision());assert.equal((await f.publisher.synchronize()).ok,false);
  await assert.rejects(f.storage.assertMedia(image));await assert.rejects(f.repo.saveProducts(['other:water'],{image:'https://evil.test/a.webp'},await f.revision()));
  await f.repo.setPublished(false,await f.revision());assert.equal((await f.publisher.synchronize()).ok,true);
});
test('imágenes: bytes reales, límites, WebP 800 sin ampliar y sin metadatos; hash inmutable',async()=>{
  const png=await sharp({create:{width:1000,height:500,channels:3,background:'#ff0000'}}).png().withMetadata().toBuffer();const result=await processImage(png.toString('base64')),metadata=await sharp(result.bytes).metadata();assert.equal(metadata.format,'webp');assert.equal(metadata.width,800);assert.equal(metadata.height,400);assert.equal(metadata.exif,undefined);assert.equal(result.hash.length,64);
  const small=await sharp({create:{width:32,height:32,channels:3,background:'black'}}).jpeg().toBuffer();assert.equal((await sharp((await processImage(small.toString('base64'))).bytes).metadata()).width,32);
  for(const invalid of [Buffer.from('<svg/>').toString('base64'),'not base64',Buffer.alloc(2100000).toString('base64')])await assert.rejects(processImage(invalid));
});
test('almacenamiento valida destino y namespaces; conflicto de objeto no se sobrescribe',async t=>{
  const f=await fixture(t);assert.throws(()=>createStorage({url:'http://evil.test',key:'x',bucket:'bucket',project:'../other'}));const image=await processImage((await sharp({create:{width:20,height:20,channels:3,background:'white'}}).png().toBuffer()).toString('base64'));const reference=await f.storage.uploadImage('products',image.bytes,image.hash);assert.match(reference,/\/media\/products\/.*webp/);await f.storage.assertMedia(reference);assert.equal(await f.storage.uploadImage('products',image.bytes,image.hash),reference);
  f.files.set('products/'+image.hash+'.webp',Buffer.from('different'));await assert.rejects(f.storage.uploadImage('products',image.bytes,image.hash));
});
test('Storage real: objeto ausente con HTTP 400/404 interno permite primera publicación; otros errores se conservan',async()=>{
  const storage=fetchImpl=>createStorage({url:'https://storage.example.test',key:'sb_secret_TEST',bucket:'bucket',project:'re-bueno',fetchImpl});
  assert.equal(await storage(async()=>new Response(JSON.stringify({statusCode:'404',error:'not_found'}),{status:400})).readActive(),null);
  for(const body of [{statusCode:'403',error:'Unauthorized'},{statusCode:'404',error:'Bucket not found'},{}])await assert.rejects(storage(async()=>new Response(JSON.stringify(body),{status:400})).readActive(),/STORAGE_READ_FAILED/);
});
test('Storage envía Cache-Control HTTP válido: manifiesto breve y revisiones inmutables',async t=>{
  const f=await fixture(t);assert.equal((await f.publisher.synchronize()).ok,true);
  const writes=f.calls.filter(c=>c.method==='POST');assert(writes.length>=2);
  for(const call of writes)assert.equal(call.headers['cache-control'],call.url.endsWith('/manifest.json')?'max-age=5':'max-age=31536000');
});
async function httpFixture(t,options={}){
  const f=await fixture(t),secret='isolated-test-only-not-a-production-secret';
  const tokenMiddleware=(req,res,next)=>{try{req.user=jwt.verify((req.headers.authorization||'').split(' ')[1],secret);next();}catch{res.status(401).json({error:'No autorizado'});}};
  const authenticate=createMenuAuthentication({tokenMiddleware,client:f.client,subscription:{getStatus:async()=>({isExpired:!!options.expired})}});
  const app=express();app.use(express.json({limit:'3mb'}));app.use('/api/menu',createMenuRouter({...f,authenticate,url:'https://menu.example.test/carta/re-bueno',...options}));const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>server.close());
  const request=async(path='',{id='admin',role='Admin',method='GET',body,token=true}={})=>fetch(`http://127.0.0.1:${server.address().port}/api/menu${path}`,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+jwt.sign({userId:id,role},secret)}:{})},...(body?{body:JSON.stringify(body)}:{})});return {...f,request};
}
test('API exige sesión, rol vigente y activo en DB; claims antiguos no dan permisos',async t=>{
  const f=await httpFixture(t);assert.equal((await f.request('',{token:false})).status,401);assert.equal((await f.request('',{id:'cashier'})).status,403);assert.equal((await f.request('',{id:'disabled'})).status,403);const response=await f.request();assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.doesNotMatch(JSON.stringify(await response.json()),/PRIVATE_COST/);
  await f.client.execute("UPDATE User SET role='Cajero' WHERE id='admin'");assert.equal((await f.request()).status,403);
});
test('API feature flag y suscripción vencida rechazan acceso; rate limit y QR HTTPS',async t=>{
  const disabled=await httpFixture(t,{enabled:false});assert.equal((await disabled.request()).status,503);const expired=await httpFixture(t,{expired:true});assert.equal((await expired.request()).status,402);
  const limited=await httpFixture(t,{rateLimit:1});assert.equal((await limited.request()).status,200);assert.equal((await limited.request()).status,429);
  for(const url of ['http://example.test/carta','https://localhost/carta','https://u:p@example.test/carta','https://example.test/carta?token=secret'])assert.equal(publicUrl(url),null);
});
test('API lote/config/preview/publicación y validación estricta no revelan errores Storage',async t=>{
  const f=await httpFixture(t);let response=await f.request('/config',{method:'PUT',body:{config:{welcome:'Hola'},revision:1,scope:'other'}});assert.equal(response.status,400);
  response=await f.request('/products/'+encodeURIComponent('other:water'),{method:'PUT',body:{metadata:{image:'/media/products/'+'f'.repeat(64)+'.webp'},revision:1}});assert.equal(response.status,400);assert.equal(await f.revision(),1);
  response=await f.request('/products',{method:'PUT',body:{ids:['other:water'],metadata:{featured:true},revision:1}});assert.equal(response.status,200);const state=await response.json();assert.equal(state.pending,false);
  f.fail('upload');response=await f.request('/publish',{method:'POST',body:{published:true,revision:state.revision}});const pending=await response.json();assert.equal(pending.pending,true);assert.equal(pending.lastError,'PUBLICATION_FAILED');assert.doesNotMatch(JSON.stringify(pending),/SENSITIVE_SECRET|sb_secret_FAKE/);
  const preview=await f.request('/preview');assert.equal((await preview.json()).published,true);
});
test('API imagen recodifica y asocia sólo objetos verificados del proyecto',async t=>{
  const f=await httpFixture(t),base64=(await sharp({create:{width:32,height:32,channels:3,background:'white'}}).png().toBuffer()).toString('base64');
  const uploaded=await f.request('/images',{method:'POST',body:{kind:'products',base64}});assert.equal(uploaded.status,200);const {image}=await uploaded.json();assert.match(image,/^\/media\/products\/[a-f0-9]{64}\.webp$/);
  const saved=await f.request('/products/'+encodeURIComponent('other:water'),{method:'PUT',body:{metadata:{image},revision:1}});assert.equal(saved.status,200);
  const invalid=await f.request('/images',{method:'POST',body:{kind:'../foreign',base64}});assert.equal(invalid.status,400);
});
