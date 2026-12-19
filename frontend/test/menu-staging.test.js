import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkStagingBuild} from '../scripts/check-staging-build.js';
const profile={VITE_API_URL:'https://api-staging.example.invalid/api',VITE_MENU_STORAGE_PUBLIC_URL:'https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/carta-publica-staging',VITE_MENU_PROJECTS:'fixture-staging',VITE_MENU_DEFAULT_PROJECT:'fixture-staging'};
test('build staging debe coincidir con API/Storage/proyecto explícitos',()=>{assert.equal(checkStagingBuild(profile,Object.values(profile).join(' ')).stagingBuild,'passed');assert.equal(checkStagingBuild(profile,profile.VITE_MENU_STORAGE_PUBLIC_URL+' '+profile.VITE_MENU_DEFAULT_PROJECT,{admin:false}).adminEntry,false);});
test('build staging rechaza fallback productivo, secretos y perfiles incompletos',()=>{
  const content=Object.values(profile).join(' ');assert.throws(()=>checkStagingBuild(profile,content+' sangucheria-tio-juan.vercel.app'));assert.throws(()=>checkStagingBuild({...profile,VITE_SUPABASE_SECRET_KEY:'TEST'},content));assert.throws(()=>checkStagingBuild({...profile,VITE_API_URL:'https://api.example.invalid/api'},content));assert.throws(()=>checkStagingBuild(profile,'wrong build'));
});
