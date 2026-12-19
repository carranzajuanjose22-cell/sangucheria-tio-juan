import {readFileSync,readdirSync,statSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseEnv} from 'node:util';
export function checkStagingBuild(config,content,{admin=true}={}){
  const allowed=['VITE_API_URL','VITE_MENU_STORAGE_PUBLIC_URL','VITE_MENU_PROJECTS','VITE_MENU_DEFAULT_PROJECT'];
  if(Object.keys(config).some(k=>!allowed.includes(k)))throw Error('El perfil frontend sólo admite configuración pública conocida');
  const api=new URL(config.VITE_API_URL),storage=new URL(config.VITE_MENU_STORAGE_PUBLIC_URL),project=config.VITE_MENU_DEFAULT_PROJECT;
  if(api.protocol!=='https:'||!api.hostname.includes('staging')||api.pathname!=='/api'||api.username||api.password||api.search||api.hash)throw Error('API staging inválida');
  if(storage.protocol!=='https:'||!storage.hostname.endsWith('.supabase.co')||storage.pathname!=='/storage/v1/object/public/carta-publica-staging'||storage.username||storage.password||storage.search||storage.hash)throw Error('Storage staging inválido');
  if(!/^[-a-z0-9]+-staging$/.test(project)||config.VITE_MENU_PROJECTS!==project)throw Error('Proyecto staging inválido');
  if(/sangucheria-tio-juan\.vercel\.app|sb_secret_|TURSO_AUTH_TOKEN|JWT_SECRET/.test(content))throw Error('El build conserva destino productivo o referencias privadas');
  if((admin&&!content.includes(config.VITE_API_URL))||!content.includes(config.VITE_MENU_STORAGE_PUBLIC_URL)||!content.includes(project))throw Error('El build no coincide con el perfil staging');
  return {stagingBuild:'passed',adminEntry:admin,secrets:'no-forbidden-references-detected'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    const profile=process.argv[2],root=resolve(process.argv[3]||'dist');if(!profile?.endsWith('.env.staging.local'))throw Error('Perfil explícito requerido');
    const config=parseEnv(readFileSync(profile,'utf8')),chunks=[];
    function walk(dir){for(const name of readdirSync(dir)){const p=join(dir,name);if(statSync(p).isDirectory())walk(p);else if(p.endsWith('.js'))chunks.push(readFileSync(p,'utf8'));}}walk(root);
    console.log(JSON.stringify(checkStagingBuild(config,chunks.join('\n'),{admin:existsSync(join(root,'index.html'))})));
  }catch{console.error('Build de staging no aprobado: revisar perfil, fallback productivo y secretos.');process.exitCode=1;}
}
