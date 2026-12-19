import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,webcrypto} from 'node:crypto';
import {validateCatalog,canonical,mediaUrl,loadCatalog} from '../src/menu/contract.js';
import {qrFile} from '../src/menu/adminMedia.js';
function fixture(){return {schemaVersion:1,revision:2,updatedAt:'2026-12-14T12:00:00.000Z',published:true,restaurant:{name:'Local ficticio',description:'Carta de prueba',welcome:'Bienvenidos',logo:null,cover:null,primaryColor:'#876021',backgroundColor:'#F5EFE3'},categories:[{id:'miga',name:'Miga',products:[{id:'miga:uuid:uuid',name:'Docena de jamón',price:10000,description:'Preparada en el día',image:null,available:true,featured:true}]}],promotions:[]};}
function transport(catalog=fixture()){
  const {revision,updatedAt,...content}=catalog,hash=createHash('sha256').update(canonical(content)).digest('hex');
  const manifest={schemaVersion:1,kind:'menu-manifest',revision,contentHash:hash,catalog:`revisions/${revision}-${hash}.json`},calls=[];
  const fetchImpl=async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify(new URL(url).pathname.endsWith('manifest.json')?manifest:catalog));};
  const options={project:'re-bueno',projects:['re-bueno'],base:'https://static.example.test/bucket',fetchImpl,cryptoImpl:webcrypto};return {catalog,manifest,calls,options};
}
test('contrato string IDs, precios ARS, estados y categorías válidos',()=>{assert.equal(validateCatalog(fixture()).revision,2);const c=fixture();c.published=false;c.categories=[];assert.equal(validateCatalog(c).published,false);});
test('contrato rechaza campos privados/extra, precios inválidos y URLs externas',()=>{
  const cases=[c=>{c.token='secret';},c=>{c.restaurant.password='secret';},c=>{c.categories[0].products[0].price=-1;},c=>{c.categories[0].products[0].image='https://evil.test/track';},c=>{c.categories[0].products.push(c.categories[0].products[0]);},c=>{c.published=false;},c=>{c.categories[0].products[0].available='yes';}];
  for(const mutate of cases){const c=fixture();mutate(c);assert.throws(()=>validateCatalog(c));}
});
test('carga pública hace sólo manifiesto y objeto estático; omite credenciales y verifica hash',async()=>{
  const t=transport(),result=await loadCatalog(t.options);assert.equal(result.catalog.restaurant.name,'Local ficticio');assert.equal(t.calls.length,2);
  for(const call of t.calls){assert.equal(call.options.credentials,'omit');assert.equal(call.options.redirect,'error');assert.equal(call.options.cache,'no-cache');assert.doesNotMatch(call.url,/\/api\/|token=/);}
  assert.match(new URL(t.calls[0].url).searchParams.get('cacheNonce'),/^\d+$/);assert.equal(new URL(t.calls[1].url).search,'');
  assert.match(t.calls[1].url,/catalog\/revisions\/2-[a-f0-9]{64}\.json$/);
});
test('proyecto fuera de allowlist no produce requests ni fallback a API comercial',async()=>{const t=transport();await assert.rejects(loadCatalog({...t.options,project:'foreign'}));assert.equal(t.calls.length,0);await assert.rejects(loadCatalog({...t.options,project:'../re-bueno'}));});
test('rechaza manifiesto manipulado, rutas arbitrarias y contenido adulterado',async()=>{
  const t=transport();t.manifest.catalog='https://evil.test/catalog';await assert.rejects(loadCatalog({...t.options,fetchImpl:async()=>new Response(JSON.stringify(t.manifest))}));
  const other=transport();await assert.rejects(loadCatalog({...other.options,fetchImpl:async(url)=>new Response(JSON.stringify(new URL(url).pathname.endsWith('manifest.json')?other.manifest:{...other.catalog,restaurant:{...other.catalog.restaurant,name:'Manipulado'}}))}));
});
test('cacheNonce se comparte por ventana de 15 s, no por visitante; sólo afecta manifiesto',async()=>{
  const original=Date.now,t=transport();try{Date.now=()=>30001;await loadCatalog(t.options);Date.now=()=>44999;await loadCatalog(t.options);Date.now=()=>45000;await loadCatalog(t.options);assert.equal(t.calls[0].url,t.calls[2].url);assert.notEqual(t.calls[2].url,t.calls[4].url);assert.equal(t.calls[1].url,t.calls[5].url);}finally{Date.now=original;}
});
test('errores HTTP/JSON/tamaño devuelven fallo y permiten reintento explícito',async()=>{
  const t=transport();for(const response of [new Response('{}',{status:503}),new Response('not json'),new Response('x'.repeat(2050))])await assert.rejects(loadCatalog({...t.options,fetchImpl:async()=>response}));assert.equal((await loadCatalog(t.options)).catalog.revision,2);
});
test('sólo un manifiesto ausente muestra la carta sin publicar',async()=>{
  const {options,manifest}=transport();
  const missing={statusCode:'404',error:'not_found',message:'Object not found',code:'NoSuchKey'};
  const reply=(body,status)=>new Response(JSON.stringify(body),{status});
  for(const [body,status] of [[missing,400],[missing,404],[{statusCode:'404',message:'Object not found'},400]]){
    let calls=0;
    assert.deepEqual(await loadCatalog({...options,fetchImpl:async()=>{calls++;return reply(body,status);}}),{unpublished:true});
    assert.equal(calls,1);
  }
  for(const [body,status] of [[{code:'NoSuchBucket',message:'Bucket not found'},400],[{},404],[missing,403],[missing,503]]){
    await assert.rejects(loadCatalog({...options,fetchImpl:async()=>reply(body,status)}));
  }
  await assert.rejects(loadCatalog({...options,fetchImpl:async()=>{throw new TypeError('Failed to fetch');}}));
  await assert.rejects(loadCatalog({...options,fetchImpl:async url=>new URL(url).pathname.endsWith('manifest.json')?reply(manifest,200):reply(missing,400)}));
});
test('URL de medio sólo hash WebP y base del proyecto',()=>{assert.equal(mediaUrl('/media/products/'+'a'.repeat(64)+'.webp','https://static.test/re-bueno'),'https://static.test/re-bueno/products/'+'a'.repeat(64)+'.webp');assert.equal(mediaUrl(null,''),null);assert.throws(()=>mediaUrl('/media/../secrets',''));});
test('QR local SVG y PNG sólo para URL HTTPS permanente',async()=>{
  assert.match(await qrFile('https://menu.example.test/carta/re-bueno','svg'),/^<svg/);assert.match(await qrFile('https://menu.example.test/carta/re-bueno','png'),/^data:image\/png;base64,/);
  for(const url of ['http://menu.test/carta','https://localhost/carta','https://test/carta?token=secret'])await assert.rejects(qrFile(url,'svg'));
});
test('render público SSR escapa XSS y conserva agotados, destacados, precios y despublicación',async()=>{
  const {createServer}=await import('vite'),React=await import('react'),{renderToStaticMarkup}=await import('react-dom/server');
  const server=await createServer({server:{middlewareMode:true},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}});
  try{const {MenuView}=await server.ssrLoadModule('/src/menu/MenuView.jsx');const c=fixture();c.categories[0].products[0].name='<script>alert(1)</script>';c.categories[0].products[0].available=false;
    const html=renderToStaticMarkup(React.createElement(MenuView,{catalog:c}));assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>/);assert.match(html,/Agotado/);assert.match(html,/Destacado/);assert.match(html,/10\.000/);
    c.published=false;c.categories=[];assert.match(renderToStaticMarkup(React.createElement(MenuView,{catalog:c})),/Carta no disponible/);
  }finally{await server.close();}
});
