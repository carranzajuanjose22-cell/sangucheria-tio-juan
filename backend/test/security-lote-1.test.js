'use strict';
const {test,before,after}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto'),{gzipSync}=require('node:zlib');
const express=require('express'),jwt=require('jsonwebtoken');
let directory,client,server,base,token;
const password='local-security-test-only';
async function request(route,{method='GET',body,authorized=true,headers={}}={}){
  return fetch(base+route,{method,signal:AbortSignal.timeout(5000),headers:{'Content-Type':'application/json',...(authorized&&token?{Authorization:'Bearer '+token}:{}),...headers},...(body!==undefined?{body:Buffer.isBuffer(body)?body:JSON.stringify(body)}:{})});
}
before(async()=>{
  directory=fs.mkdtempSync(path.join(os.tmpdir(),'jpcfix-lote1-test-'));const file=path.join(directory,'fixture.db');
  await require('../scripts/staging/prepare-fixture.cjs').prepareFixture(file,password);
  // Se fija toda conexión antes de importar módulos comerciales; nunca lee el .env real.
  Object.assign(process.env,{TURSO_DATABASE_URL:'file:'+file.replaceAll('\\','/'),TURSO_AUTH_TOKEN:'unused-local-fixture',JWT_SECRET:randomUUID(),MENU_ENABLED:'false',DOTENV_CONFIG_PATH:path.join(directory,'no-env-file')});
  client=require('../src/db').client;
  await client.execute("UPDATE Subscription SET paidThrough='2099-12-31',cutoffDay=31,blocked=0 WHERE id='main'");
  const app=express();app.use('/api/menu',require('../src/menu/runtime').createProductionRouter());app.use(express.json({strict:false}));
  app.get('/api/ping',(_req,res)=>res.json({ok:true}));
  app.use('/api/auth',require('../src/routes/authRoutes'));app.use('/api/catalog',require('../src/routes/catalogRoutes'));app.use('/api/store',require('../src/routes/storeRoutes'));
  app.use((error,_req,res,_next)=>res.status(error.status||500).json({error:'Solicitud de prueba rechazada'}));
  server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));base='http://127.0.0.1:'+server.address().port;
});
after(async()=>{
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}client?.close();
  if(directory){for(const name of fs.readdirSync(directory)){try{fs.unlinkSync(path.join(directory,name));}catch(error){if(!['EBUSY','EPERM'].includes(error.code))throw error;}}if(!fs.readdirSync(directory).length)fs.rmdirSync(directory);}
});
test('login real, normalización, JWT y sesiones: credenciales inválidas/tokens alterados o vencidos',async()=>{
  const invalid=await request('/api/auth/login',{method:'POST',authorized:false,body:{email:'staging-admin@rebuenooo.invalid',password:'incorrect'}});assert.equal(invalid.status,401);
  const login=await request('/api/auth/login',{method:'POST',authorized:false,body:{email:' STAGING-ADMIN@REBUENOOO.INVALID ',password}});assert.equal(login.status,200);const result=await login.json();token=result.token;assert.equal(result.user.role,'Admin');assert.equal(result.user.password,undefined);assert.equal(jwt.verify(token,process.env.JWT_SECRET).userId,'staging-admin');
  assert.equal((await request('/api/catalog/OTROS')).status,200);assert.equal((await request('/api/catalog/OTROS',{authorized:false})).status,401);
  for(const bad of ['invalid-token',jwt.sign({userId:'staging-admin',role:'Admin',exp:1},process.env.JWT_SECRET)])assert.equal((await request('/api/catalog/OTROS',{authorized:false,headers:{Authorization:'Bearer '+bad}})).status,401);
});
test('endpoints y catálogo con JSON gzip válido, compresión corrupta, límite de cuerpo y servidor vivo',async()=>{
  const catalog=await (await request('/api/catalog/OTROS')).json();catalog.products[0].price=1400;
  const saved=await request('/api/catalog/OTROS',{method:'POST',body:gzipSync(JSON.stringify(catalog)),headers:{'Content-Encoding':'gzip'}});assert.equal(saved.status,200);assert.equal((await (await request('/api/catalog/OTROS')).json()).products[0].price,1400);
  const malformed=await request('/api/catalog/OTROS',{method:'POST',body:Buffer.concat([gzipSync(JSON.stringify(catalog)),Buffer.from('TRAILING-BYTES')]),headers:{'Content-Encoding':'gzip'}});assert.equal(malformed.status,400);
  assert.equal((await request('/api/catalog/OTROS',{method:'POST',body:{oversized:'x'.repeat(150000)}})).status,413);
  assert.equal((await request('/api/ping')).status,200);assert.equal((await (await request('/api/catalog/OTROS')).json()).products[0].price,1400);
});
test('ventas reales sobre fixture: append idempotente, cierre y efectivo esperado sin tocar jornadas',async()=>{
  const start=await request('/api/store/register_state',{method:'POST',body:{isOpen:true,initialCash:500,openedBy:'Fixture',openedAt:new Date().toISOString()}});assert.equal(start.status,200);
  const sale={id:'security-fixture-sale',total:1000,payments:[{method:'Efectivo',amount:1000}],date:new Date().toISOString()};
  assert.equal((await request('/api/store/operations/append-sale',{method:'POST',body:{sale}})).status,200);
  const repeated=await request('/api/store/operations/append-sale',{method:'POST',body:{sale}});assert.equal((await repeated.json()).duplicate,true);assert.equal((await (await request('/api/store/pos_sales')).json()).length,1);
  const closed=await request('/api/store/operations/close-register',{method:'POST',body:{employee:'Fixture',closedBy:'Fixture'}});assert.equal(closed.status,200);const result=await closed.json();assert.equal(result.closeRecord.expectedCash,1500);assert.equal(result.closeRecord.totalSalesCount,1);
  assert.equal((await (await request('/api/store/register_state')).json()).isOpen,false);assert.deepEqual(await (await request('/api/store/pos_sales')).json(),[]);assert.equal((await client.execute('SELECT count(*) AS n FROM AttendanceShift')).rows[0].n,0);
});
test('MENU_ENABLED sigue false y el endpoint público administrativo no se habilita por actualizar dependencias',async()=>{assert.equal(process.env.MENU_ENABLED,'false');const response=await request('/api/menu');assert.equal(response.status,503);assert.equal(response.headers.get('cache-control'),'private, no-store');});
test('proxy-addr respeta subred IPv4-mapped y qs conserva queries utilizadas por filtros',()=>{
  const trust=require('proxy-addr').compile(['::ffff:192.168.0.0/112']);assert.equal(trust('::ffff:192.168.10.20'),true);assert.equal(trust('::ffff:192.169.10.20'),false);
  const qs=require('qs'),query={from:'2026-12-01',to:'2026-12-14',employeeId:'staging-admin'};assert.deepEqual(qs.parse(qs.stringify(query)),query);
});
test('ws: handshake, mensajes fragmentados, ping/pong y cierre en loopback sin servidor externo',{timeout:5000},async t=>{
  const WebSocket=require('ws'),socketServer=new WebSocket.WebSocketServer({host:'127.0.0.1',port:0,maxPayload:1024});
  await new Promise(resolve=>socketServer.once('listening',resolve));t.after(()=>{for(const socket of socketServer.clients)socket.terminate();socketServer.close();});
  socketServer.on('connection',socket=>socket.on('message',data=>socket.send(data.toString())));
  const socket=new WebSocket('ws://127.0.0.1:'+socketServer.address().port);t.after(()=>socket.terminate());
  await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});
  const echoed=new Promise((resolve,reject)=>{socket.once('message',data=>resolve(data.toString()));socket.once('error',reject);});socket.send('ho',{fin:false});socket.send('la',{fin:true});assert.equal(await echoed,'hola');
  const pong=new Promise((resolve,reject)=>{socket.once('pong',data=>resolve(data.toString()));socket.once('error',reject);});socket.ping('fixture');assert.equal(await pong,'fixture');
  const closed=new Promise(resolve=>socket.once('close',resolve));socket.close(1000);await closed;
});
