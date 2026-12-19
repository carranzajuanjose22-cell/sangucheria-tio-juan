'use strict';
// Entorno visual desechable. Sin dotenv, conexión externa ni datos del comercio.
const express=require('express'),cors=require('cors'),jwt=require('jsonwebtoken');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createClient}=require('@libsql/client');
const {migrateMenu}=require('../src/menu/schema'),{createRepository}=require('../src/menu/repository'),{createStorage}=require('../src/menu/storage'),{createPublisher}=require('../src/menu/publisher'),{createMenuRouter}=require('../src/menu/routes'),{createMenuAuthentication}=require('../src/menu/authorization');
async function main(){
  if(process.env.NODE_ENV==='production')throw Error('Fixture no permitida en producción');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rebueno-menu-preview-')),client=createClient({url:'file:'+path.join(dir,'fixture.db').replaceAll('\\','/')}),secret=randomUUID();
  await client.executeMultiple(`CREATE TABLE Catalog(id TEXT PRIMARY KEY,type TEXT UNIQUE,data TEXT,actualizado TEXT);CREATE TABLE User(id TEXT PRIMARY KEY,role TEXT,status TEXT);INSERT INTO User VALUES('demo','Admin','Activo');`);
  const source=[['MIGA',{name:'Sándwiches de Miga',varieties:[{id:'variety-test',name:'Jamón y queso',presentations:[{id:'dozen-test',name:'Docena',price:12000},{id:'half-test',name:'Media docena',price:6500}]}]}],['OTROS',{products:[{id:'water-test',name:'Agua mineral',price:1800},{id:'juice-test',name:'Jugo de naranja',price:2200}]}],['PROMOCIONES',{promotions:[{id:'promo-test',name:'Para compartir',price:13500,components:[{sellableId:'miga:variety-test:dozen-test',quantity:1},{sellableId:'other:water-test',quantity:1}]}]}]];
  for(const [type,data]of source)await client.execute({sql:'INSERT INTO Catalog VALUES(?,?,?,?)',args:[type,type,JSON.stringify(data),new Date().toISOString()]});
  await migrateMenu(client);const objects=new Map();
  const storage=createStorage({url:'http://127.0.0.1:3000',key:'fixture-only',bucket:'fixture',project:'re-bueno',allowLoopback:true,fetchImpl:async(url,options)=>{const name=new URL(url).pathname.split('/fixture/re-bueno/')[1];if(options.method==='POST'){if(objects.has(name)&&options.headers['x-upsert']==='false')return new Response('{}',{status:409});objects.set(name,Buffer.from(options.body));return new Response('{}');}return objects.has(name)?new Response(options.method==='HEAD'?null:objects.get(name)):new Response('{}',{status:404});}});
  const repo=createRepository(client),publisher=createPublisher(repo,storage);
  await repo.saveProducts(['other:juice-test'],{availability:'soldout',description:'Exprimido en el día.'},1);
  await repo.saveProducts(['miga:variety-test:dozen-test'],{featured:true,description:'El clásico de todos los días.'},Number((await repo.snapshot()).config.revision));
  await repo.setPublished(true,Number((await repo.snapshot()).config.revision));await publisher.synchronize();
  const app=express();app.use(cors());app.use(express.json({limit:'3mb'}));
  const tokenMiddleware=(req,res,next)=>{try{req.user=jwt.verify((req.headers.authorization||'').split(' ')[1],secret);next();}catch{res.status(401).json({error:'Sesión de prueba requerida'});}};
  const authenticate=createMenuAuthentication({tokenMiddleware,client,subscription:{getStatus:async()=>({isExpired:false})}});
  app.post('/api/auth/login',(_req,res)=>res.json({success:true,token:jwt.sign({userId:'demo',role:'Admin'},secret),user:{id:'demo',name:'Administración de prueba',role:'Admin'}}));
  app.get('/api/subscription/status',(_req,res)=>res.json({isExpired:false,paymentWarning:false,daysRemaining:30}));
  app.use('/api/menu',createMenuRouter({repo,publisher,storage,authenticate,url:'https://menu.example.test/carta/re-bueno'}));
  let publicRequests=0;
  function serve(req,res){publicRequests++;const name=req.params.path?.join('/')||'';const data=objects.get(name);if(!data)return res.sendStatus(404);res.set('Cache-Control',name.endsWith('manifest.json')?'public,max-age=0,must-revalidate':'public,max-age=31536000,immutable');res.type(name.endsWith('.webp')?'image/webp':'application/json').send(data);}
  app.get('/menu-data/re-bueno/*path',serve);app.get('/storage/v1/object/public/fixture/re-bueno/*path',serve);
  let databaseCalls=0;const execute=client.execute.bind(client),transaction=client.transaction.bind(client);
  client.execute=(...args)=>{databaseCalls++;return execute(...args);};
  client.transaction=(...args)=>{databaseCalls++;return transaction(...args);};
  app.get('/fixture-metrics',(_req,res)=>res.json({publicRequests,databaseCalls}));
  app.get('/api/store/:key',(_req,res)=>res.json([]));app.get('/api/services',(_req,res)=>res.json([]));
  const server=app.listen(3000,'127.0.0.1',()=>console.log('Fixture efímera disponible en 127.0.0.1:3000. Cualquier credencial ficticia inicia sesión; nunca usar datos reales.'));
  process.on('SIGINT',()=>{server.close();client.close();process.exit(0);});
}
main().catch(()=>{console.error('No se pudo iniciar la fixture visual local.');process.exitCode=1;});
