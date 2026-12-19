'use strict';
// Vista efímera en loopback: consume una ejecución ficticia existente. No carga .env.
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url'),{randomUUID}=require('node:crypto');
async function preview(profile,reportFile){
  const c=require('./local-profile.cjs').readLocalProfile(profile),root=path.dirname(c.fixture),reportPath=path.resolve(reportFile);
  if(!reportPath.startsWith(root+path.sep)||path.basename(reportPath)!=='results.json')throw Error('Informe local requerido');
  const report=JSON.parse(fs.readFileSync(reportPath,'utf8'));
  if(report.checks.completed!=='passed'||!/^re-bueno-staging-it-[a-f0-9]{8}$/.test(report.project))throw Error('Ejecución verificada requerida');
  const client=require('@libsql/client').createClient({url:'file:'+path.join(path.dirname(reportPath),'fixture.sqlite').replaceAll('\\','/')});
  const express=require('express'),jwt=require('jsonwebtoken'),secret=randomUUID(),app=express();app.use(express.json({limit:'3mb'}));
  const repo=require('../../src/menu/repository').createRepository(client),storage=require('../../src/menu/storage').createStorage({url:c.SUPABASE_URL,key:c.SUPABASE_SECRET_KEY,bucket:c.SUPABASE_STORAGE_BUCKET,project:report.project}),publisher=require('../../src/menu/publisher').createPublisher(repo,storage);
  const token=jwt.sign({userId:'staging-admin',role:'Admin'},secret,{expiresIn:'1h'});
  const tokenMiddleware=(req,res,next)=>{try{req.user=jwt.verify((req.headers.authorization||'').split(' ')[1],secret);next();}catch{res.sendStatus(401);}};
  const subscription={getStatus:async()=>({isExpired:false,paymentWarning:false,daysRemaining:30})};
  app.get('/api/subscription/status',async(_req,res)=>res.json(await subscription.getStatus()));
  app.use('/api/menu',require('../../src/menu/routes').createMenuRouter({repo,storage,publisher,project:report.project,authenticate:require('../../src/menu/authorization').createMenuAuthentication({tokenMiddleware,client,subscription})}));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  // Todo acceso admin queda bajo el proxy local, sin CORS abierto ni password en HTML/logs.
  Object.assign(process.env,{VITE_API_URL:'/api',VITE_MENU_STORAGE_PUBLIC_URL:c.SUPABASE_URL+'/storage/v1/object/public/'+c.SUPABASE_STORAGE_BUCKET,VITE_MENU_PROJECTS:report.project,VITE_MENU_DEFAULT_PROJECT:report.project});
  const frontend=path.resolve(__dirname,'../../../frontend'),{createServer}=await import(pathToFileURL(path.join(frontend,'node_modules/vite/dist/node/index.js')).href);
  const vite=await createServer({root:frontend,server:{host:'127.0.0.1',port:5178,strictPort:true,proxy:{'/api':{target:'http://127.0.0.1:'+server.address().port}}},plugins:[{name:'local-fixture-entry',configureServer(v){v.middlewares.use((req,res,next)=>{
    if(req.url==='/fixture-entry'){res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','text/html');res.end('<script>localStorage.setItem("pos_token",'+JSON.stringify(token)+');localStorage.setItem("pos_user",JSON.stringify({id:"staging-admin",name:"Fixture aislada",role:"Admin"}));localStorage.setItem("userRole","admin");location.replace("/admin/menu");</script>');}
    else if(req.url==='/fixture-mobile'){res.setHeader('Content-Type','text/html');res.end('<style>body{margin:0}iframe{border:0;display:block;width:390px;height:844px}</style><iframe title="Carta a 390 píxeles" src="/carta/'+report.project+'"></iframe>');}
    else next();
  });}}]});await vite.listen();console.log('Vista ficticia local: http://127.0.0.1:5178/fixture-entry y /fixture-mobile');
  await new Promise(resolve=>{process.once('SIGINT',resolve);process.once('SIGTERM',resolve);});await vite.close();server.closeAllConnections();await new Promise(r=>server.close(r));client.close();
}
if(require.main===module)preview(process.argv[2],process.argv[3]).catch(()=>{console.error('No se inició la vista local; datos privados omitidos');process.exitCode=1;});
module.exports={preview};
