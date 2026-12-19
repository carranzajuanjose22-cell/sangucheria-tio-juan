'use strict';
const {createHash}=require('node:crypto');
const {fail,media,validateCatalog,hashCatalog}=require('./catalog');
function createStorage({url,key,bucket,project,fetchImpl=fetch,allowLoopback=false}) {
  const origin=new URL(url);
  if((origin.protocol!=='https:'&&!(allowLoopback&&origin.hostname==='127.0.0.1'))||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash||!key||!/^[-a-z0-9]{1,63}$/.test(project)||!/^[-a-z0-9]{1,63}$/.test(bucket))fail('Configuración de almacenamiento inválida',503);
  const root=`${origin.origin}/storage/v1/object`,prefix=`${bucket}/${project}/`;
  const target=createHash('sha256').update(root+'/'+prefix).digest('hex');
  async function request(path,{method='GET',body,type='application/json',overwrite=false,publicRead=false}={}) {
    const response=await fetchImpl(`${root}/${publicRead?'public/':''}${prefix}${path}`,{method,redirect:'error',signal:AbortSignal.timeout(8000),headers:{apikey:key,...(key.startsWith('ey')?{Authorization:`Bearer ${key}`} : {}),'Content-Type':type,...(method==='POST'?{'x-upsert':String(overwrite),'cache-control':overwrite?'max-age=5':'max-age=31536000'}:{'Cache-Control':'no-cache'})},body});
    return response;
  }
  async function read(path) {
    const r=await request(path);if(r.status===404)return null;
    // Storage puede representar un objeto inexistente con HTTP 400 + statusCode 404.
    if(r.status===400){const error=await r.json().catch(()=>null);if(String(error?.statusCode)==='404'&&error?.error==='not_found')return null;}
    if(!r.ok)throw Error('STORAGE_READ_FAILED');return r.json();
  }
  async function immutable(path,body,type) {
    const r=await request(path,{method:'POST',body,type});
    if(r.ok)return;
    if([400,409].includes(r.status)) {const existing=await request(path);if(existing.ok&&Buffer.from(await existing.arrayBuffer()).equals(Buffer.from(body)))return;}
    throw Error('STORAGE_UPLOAD_FAILED');
  }
  return {target,publicBase:`${root}/public/${prefix.slice(0,-1)}`,
    async readActive(){const manifest=await read('catalog/manifest.json');if(!manifest)return null;
      if(manifest.schemaVersion!==1||manifest.kind!=='menu-manifest'||!Number.isSafeInteger(manifest.revision)||manifest.revision<1||!/^[a-f0-9]{64}$/.test(manifest.contentHash)||manifest.catalog!==`revisions/${manifest.revision}-${manifest.contentHash}.json`)throw Error('STORAGE_ACTIVE_INVALID');
      const catalog=validateCatalog(await read('catalog/'+manifest.catalog));if(catalog.revision!==manifest.revision||hashCatalog(catalog)!==manifest.contentHash)throw Error('STORAGE_ACTIVE_INVALID');return manifest;},
    async uploadCatalog(catalog,hash){const name=`revisions/${catalog.revision}-${hash}.json`;await immutable('catalog/'+name,Buffer.from(JSON.stringify(catalog)),'application/json');return name;},
    async activate(manifest){const r=await request('catalog/manifest.json',{method:'POST',body:JSON.stringify(manifest),overwrite:true});if(!r.ok)throw Error('STORAGE_ACTIVATION_FAILED');},
    async uploadImage(kind,bytes,hash){if(!['products','branding','covers'].includes(kind)||!/^[a-f0-9]{64}$/.test(hash)||createHash('sha256').update(bytes).digest('hex')!==hash)fail('Imagen inválida');await immutable(`${kind}/${hash}.webp`,bytes,'image/webp');return `/media/${kind}/${hash}.webp`;},
    async assertMedia(reference) {if(!reference)return;media(reference);const path=reference.slice('/media/'.length);const r=await request(path,{method:'HEAD'});if(!r.ok)fail('La imagen no existe en este proyecto',400);}
  };
}
module.exports={createStorage};
