'use strict';
const express=require('express');
const {createRepository}=require('./repository');
const {createStorage}=require('./storage');
const {createPublisher}=require('./publisher');
const {createMenuRouter}=require('./routes');
let runtime;
function getRuntime(){
  if(!runtime){
    const {client}=require('../db');
    const storage=createStorage({url:process.env.SUPABASE_URL,key:process.env.SUPABASE_SECRET_KEY,bucket:process.env.SUPABASE_STORAGE_BUCKET||'carta-publica',project:process.env.MENU_PROJECT||'re-bueno'});
    // Incluye URL permanente: cambiar de destino/URL exige confirmación de publicación.
    storage.target=require('node:crypto').createHash('sha256').update(storage.target+'|'+(process.env.MENU_PUBLIC_URL||'')).digest('hex');
    const repo=createRepository(client);runtime={repo,storage,publisher:createPublisher(repo,storage)};
  }return runtime;
}
function createProductionRouter(){
  const router=express.Router();let mounted;
  router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
  router.use(express.json({limit:'3mb'}));
  router.use((req,res,next)=>{
    res.set('Cache-Control','private, no-store');
    if(process.env.MENU_ENABLED!=='true')return res.status(503).json({error:'Carta pública deshabilitada'});
    try {
      if(!mounted){
        const {tokenOnlyMiddleware}=require('../middleware/auth'),{client}=require('../db');
        const authenticate=require('./authorization').createMenuAuthentication({tokenMiddleware:tokenOnlyMiddleware,client,subscription:require('../services/subscriptionService')});
        mounted=createMenuRouter({...getRuntime(),authenticate,url:process.env.MENU_PUBLIC_URL,project:process.env.MENU_PROJECT||'re-bueno'});
      }
      mounted(req,res,next);
    }catch{res.status(503).json({error:'Configuración de carta pendiente'});}
  });
  router.use((error,_req,res,_next)=>res.status(error.type==='entity.too.large'?413:400).json({error:'Solicitud de carta inválida'}));
  return router;
}
async function syncAfterCatalog(){
  if(process.env.MENU_ENABLED!=='true')return;
  try{return await getRuntime().publisher.synchronize();}catch{return {ok:false,code:'MENU_NOT_READY'};}
}
module.exports={getRuntime,createProductionRouter,syncAfterCatalog};
