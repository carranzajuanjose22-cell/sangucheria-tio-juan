'use strict';
const express=require('express');
const {buildCatalog,internalProducts,object,media,fail}=require('./catalog');
const {processImage}=require('./images');
function publicUrl(value,project) {
  try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||/^(localhost|127\.|\[?::1)/i.test(u.hostname)||(project&&![`/carta/${project}`,'/carta'].includes(u.pathname)))return null;return u.href;}catch{return null;}
}
function createMenuRouter({repo,publisher,storage,authenticate,enabled=true,url='',project='re-bueno',clock=()=>Date.now(),rateLimit=120}) {
  const router=express.Router(),limits=new Map();
  router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
  router.use(authenticate);
  router.use((req,res,next)=>{
    if(!enabled)return res.status(503).json({error:'Carta pública deshabilitada'});
    const id=req.user.userId,now=clock(),limit=limits.get(id);
    if(limits.size>2000)for(const [key,value]of limits)if(value.until<now)limits.delete(key);
    if(!limit||limit.until<now)limits.set(id,{count:1,until:now+60000});
    else if(++limit.count>rateLimit)return res.status(429).json({error:'Demasiadas solicitudes. Reintentá en un minuto.'});
    next();
  });
  async function state(){const snapshot=await repo.snapshot(),lock=await repo.lock();if(!snapshot.config)fail('Migración pendiente',503);const c=snapshot.config;return {config:{...JSON.parse(c.config),published:!!c.published},revision:Number(c.revision),publishedRevision:Number(c.published_revision),lastSuccess:c.last_success,lastError:c.last_error,pending:Number(c.revision)!==Number(c.published_revision)||c.target!==storage.target||!!c.last_error,locked:!!lock,uncertain:!!lock?.uncertain,publicUrl:publicUrl(url,project),mediaBase:storage.publicBase,products:internalProducts(snapshot),preview:buildCatalog(snapshot,true)};}
  const route=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){res.status(e.status||500).json({error:e.status&&e.status<500?e.message:'No se pudo completar la operación de carta'});}};
  async function verifyReferences(patch){for(const key of ['image','logo','cover'])if(patch?.[key]){media(patch[key]);await storage.assertMedia(patch[key]);}}
  router.get('/',route(async(_req,res)=>res.json(await state())));
  router.get('/status',route(async(_req,res)=>{const {products,preview,...status}=await state();res.json(status);}));
  router.get('/internal',route(async(_req,res)=>res.json(await repo.internal())));
  router.get('/preview',route(async(_req,res)=>res.json(buildCatalog(await repo.snapshot(),true))));
  router.put('/config',route(async(req,res)=>{object(req.body,['config','revision']);await verifyReferences(req.body.config);await repo.saveConfig(req.body.config,req.body.revision);await publisher.synchronize();res.json(await state());}));
  router.put('/products',route(async(req,res)=>{object(req.body,['ids','metadata','revision']);await verifyReferences(req.body.metadata);await repo.saveProducts(req.body.ids,req.body.metadata,req.body.revision);await publisher.synchronize();res.json(await state());}));
  router.put('/products/:id',route(async(req,res)=>{object(req.body,['metadata','commercial','revision']);await verifyReferences(req.body.metadata);await repo.saveProducts([req.params.id],req.body.metadata||{},req.body.revision,req.body.commercial||{});await publisher.synchronize();res.json(await state());}));
  let processing=0;
  router.post('/images',route(async(req,res)=>{
    object(req.body,['kind','base64']);if(!['products','branding','covers'].includes(req.body.kind))fail();if(processing>=2)fail('Procesamiento ocupado. Reintentá.',429);
    processing++;try{const image=await processImage(req.body.base64);res.json({image:await storage.uploadImage(req.body.kind,image.bytes,image.hash)});}finally{processing--;}
  }));
  router.post('/publish',route(async(req,res)=>{object(req.body,['published','revision']);await repo.setPublished(req.body.published,req.body.revision);await publisher.synchronize();res.json(await state());}));
  router.post('/retry',route(async(req,res)=>{object(req.body||{},[]);await publisher.synchronize();res.json(await state());}));
  router.use((err,_req,res,_next)=>res.status(err.type==='entity.too.large'?413:400).json({error:'Solicitud de carta inválida'}));
  return router;
}
module.exports={createMenuRouter,publicUrl};
