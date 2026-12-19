const imagePattern=/^\/media\/(products|branding|covers)\/[a-f0-9]{64}\.webp$/;
const invalid=()=>{throw Error('El archivo de carta no es válido');};
function object(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))invalid();}
function text(v,max){if(typeof v!=='string'||v.length>max)invalid();}
function image(v){if(v!==null&&(typeof v!=='string'||!imagePattern.test(v)))invalid();}
export function validateCatalog(c){
  object(c,['schemaVersion','revision','updatedAt','published','restaurant','categories','promotions']);
  if(c.schemaVersion!==1||!Number.isSafeInteger(c.revision)||c.revision<1||typeof c.published!=='boolean'||!Number.isFinite(Date.parse(c.updatedAt)))invalid();
  const r=c.restaurant;object(r,['name','description','welcome','logo','cover','primaryColor','backgroundColor']);
  text(r.name,200);text(r.description,2000);text(r.welcome,1000);image(r.logo);image(r.cover);
  if(!r.name||!/^#[a-f0-9]{6}$/i.test(r.primaryColor)||!/^#[a-f0-9]{6}$/i.test(r.backgroundColor))invalid();
  if(!Array.isArray(c.categories)||c.categories.length>1000||!Array.isArray(c.promotions)||c.promotions.length>10000)invalid();
  const ids=new Set(),categoryIds=new Set();
  const product=p=>{object(p,['id','name','price','description','image','available','featured']);text(p.id,500);text(p.name,500);text(p.description,2000);image(p.image);if(!p.id||!p.name||ids.has(p.id)||typeof p.available!=='boolean'||typeof p.featured!=='boolean'||typeof p.price!=='number'||!Number.isFinite(p.price)||p.price<0||p.price>1e10)invalid();ids.add(p.id);};
  for(const category of c.categories){object(category,['id','name','products']);text(category.id,500);text(category.name,500);if(!category.id||!category.name||categoryIds.has(category.id)||!Array.isArray(category.products)||category.products.length>10000)invalid();categoryIds.add(category.id);category.products.forEach(product);}
  c.promotions.forEach(product);if(!c.published&&(c.categories.length||c.promotions.length))invalid();return c;
}
export function canonical(value){return JSON.stringify(value,(_key,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0)):v);}
export function mediaUrl(reference,base){if(!reference)return null;image(reference);return `${base.replace(/\/$/,'')}/${reference.slice(7)}`;}
export async function loadCatalog({project,projects,base,fetchImpl=fetch,cryptoImpl=globalThis.crypto}){
  if(!/^[-a-z0-9]{1,63}$/.test(project)||!projects.includes(project))throw Error('Carta no disponible para este local');
  const origin=new URL(base,globalThis.location?.origin||'https://example.invalid');
  if(origin.protocol!=='https:'&&!(origin.protocol==='http:'&&['localhost','127.0.0.1'].includes(origin.hostname)))throw Error('Origen de carta inválido');
  if(origin.username||origin.password||origin.search||origin.hash)invalid();
  const root=`${origin.href.replace(/\/$/,'')}/${project}`;
  async function read(url,limit,{allowMissingObject=false}={}){
    const response=await fetchImpl(url,{credentials:'omit',redirect:'error',cache:'no-cache',signal:AbortSignal.timeout(10000)});
    if(!response.ok){
      if(allowMissingObject&&[400,404].includes(response.status)){
        const problem=await response.json().catch(()=>null);
        // Supabase's public endpoint can wrap a missing object in HTTP 400.
        const legacyMissing=!problem?.code&&String(problem?.statusCode)==='404'&&problem?.message==='Object not found';
        if(problem?.code==='NoSuchKey'||legacyMissing)return {missing:true};
      }
      throw Error('No se pudo cargar la carta');
    }
    const raw=await response.text();
    if(new TextEncoder().encode(raw).length>limit)invalid();
    return {data:JSON.parse(raw)};
  }
  // Supabase CDN puede conservar el manifiesto aun con revalidación HTTP.
  // Ventana compartida de 15 s: conserva caché entre visitantes, sin nonce individual.
  const result=await read(root+'/catalog/manifest.json?cacheNonce='+Math.floor(Date.now()/15000),2048,{allowMissingObject:true});
  if(result.missing)return {unpublished:true};
  const manifest=result.data;
  object(manifest,['schemaVersion','kind','revision','contentHash','catalog']);
  if(manifest.schemaVersion!==1||manifest.kind!=='menu-manifest'||!Number.isSafeInteger(manifest.revision)||manifest.revision<1||!/^[a-f0-9]{64}$/.test(manifest.contentHash)||manifest.catalog!==`revisions/${manifest.revision}-${manifest.contentHash}.json`)invalid();
  const catalog=validateCatalog((await read(root+'/catalog/'+manifest.catalog,1024*1024)).data);
  if(catalog.revision!==manifest.revision)invalid();
  const {revision,updatedAt,...content}=catalog;
  const hash=[...new Uint8Array(await cryptoImpl.subtle.digest('SHA-256',new TextEncoder().encode(canonical(content))))].map(n=>n.toString(16).padStart(2,'0')).join('');
  if(hash!==manifest.contentHash)invalid();return {catalog,mediaBase:root};
}
