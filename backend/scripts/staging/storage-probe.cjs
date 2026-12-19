'use strict';
const {readProfile}=require('./config.cjs'),{createStorage}=require('../../src/menu/storage'),{processImage}=require('../../src/menu/images'),{randomUUID}=require('node:crypto');
const sharp=require('sharp');
// Sólo objetos ficticios en <MENU_PROJECT>-probe. No modifica la carta ni usa DB.
async function probe(c,fetchImpl=fetch){
  const project=c.MENU_PROJECT+'-probe',origin=c.SUPABASE_URL.replace(/\/$/,''),root=`${origin}/storage/v1/object`,scratch=`${project}/probes/${randomUUID()}.json`;
  if(!c.STAGING_SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_'))throw Error('Clave publicable de pruebas ausente');
  // Una clave inválida daría 401 y falsearía las pruebas de denegación de Storage.
  const keyCheck=await fetchImpl(`${origin}/auth/v1/settings`,{headers:{apikey:c.STAGING_SUPABASE_PUBLISHABLE_KEY},redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!keyCheck.ok)throw Error('La clave publicable no pudo validarse contra el proyecto');
  const storage=createStorage({url:c.SUPABASE_URL,key:c.SUPABASE_SECRET_KEY,bucket:c.SUPABASE_STORAGE_BUCKET,project,fetchImpl});
  const result={scope:'staging-probe-only',database:'not-used',images:'not-run',anonymous:'not-run',listing:'not-run'};
  for(const color of ['#dcaa55','#292929']){
    const image=await processImage((await sharp({create:{width:32,height:32,channels:3,background:color}}).png().toBuffer()).toString('base64'));
    const reference=await storage.uploadImage('products',image.bytes,image.hash);await storage.assertMedia(reference);
    const publicResponse=await fetchImpl(`${storage.publicBase}/${reference.slice(7)}`,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000)});
    if(!publicResponse.ok||!Buffer.from(await publicResponse.arrayBuffer()).equals(image.bytes))throw Error('Lectura pública no coincide');
  }
  result.images='upload-and-public-read-passed';
  const secretHeaders={apikey:c.SUPABASE_SECRET_KEY,'Content-Type':'application/json'},anonHeaders={apikey:c.STAGING_SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'};
  const request=(url,options)=>fetchImpl(url,{...options,redirect:'error',signal:AbortSignal.timeout(8000)});
  const target=`${root}/${c.SUPABASE_STORAGE_BUCKET}/${scratch}`;
  let created=false;
  try{
    const createdResponse=await request(target,{method:'POST',headers:{...secretHeaders,'x-upsert':'false'},body:'{"fixture":true}'});if(!createdResponse.ok)throw Error('No se pudo crear objeto de prueba');created=true;
    const before=await request(target,{headers:secretHeaders});const original=await before.text();if(!before.ok)throw Error('Objeto de prueba ilegible');
    const anonCreate=await request(`${root}/${c.SUPABASE_STORAGE_BUCKET}/${project}/probes/denied-${randomUUID()}.json`,{method:'POST',headers:{...anonHeaders,'x-upsert':'false'},body:'{}'});
    if(anonCreate.ok)throw Error('STAGING_POLICY_UNSAFE_INSERT');
    if(![400,401,403].includes(anonCreate.status))throw Error('Negativa de escritura no concluyente');
    const anonReplace=await request(target,{method:'PUT',headers:anonHeaders,body:'{"tampered":true}'});if(anonReplace.ok)throw Error('STAGING_POLICY_UNSAFE_UPDATE');
    if(![400,401,403].includes(anonReplace.status))throw Error('Negativa de reemplazo no concluyente');
    const after=await request(target,{headers:secretHeaders});if(!after.ok||await after.text()!==original)throw Error('Objeto alterado por anónimo');result.anonymous='insert-update-denied-and-original-unchanged';
    const listing=await request(`${origin}/storage/v1/object/list/${c.SUPABASE_STORAGE_BUCKET}`,{method:'POST',headers:anonHeaders,body:JSON.stringify({prefix:`${project}/probes`,limit:100,offset:0})});
    if(listing.ok){const objects=await listing.json();if(!Array.isArray(objects)||objects.length)throw Error('STAGING_POLICY_UNSAFE_LIST');}else if(![400,401,403].includes(listing.status))throw Error('Listado no concluyente');
    result.listing='known-existing-scratch-object-not-listed';
  }finally{
    if(created){const deleted=await request(`${root}/${c.SUPABASE_STORAGE_BUCKET}`,{method:'DELETE',headers:secretHeaders,body:JSON.stringify({prefixes:[scratch]})});if(!deleted.ok)throw Error('Limpieza de scratch pendiente');}
  }
  return result;
}
if(require.main===module){(async()=>{if(!process.argv.includes('--allow-remote')||!process.argv.includes('--write-probe'))throw Error('Autorización requerida');const c=readProfile(process.argv[2],{remote:true});console.log(JSON.stringify(await probe(c)));})().catch(()=>{console.error('Probe no aprobado o falló. No se confirma integración; revisá políticas/logs de staging sin compartir secretos.');process.exitCode=1;});}
module.exports={probe};
