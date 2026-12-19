'use strict';
// Genera artefactos locales mediante qrcode existente. Ninguna petición al dominio.
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const publicUrl='https://sangucheria-tio-juan-781m.vercel.app/carta/re-bueno';
async function generate(){
  const root=path.resolve(__dirname,'../../..'),{qrFile}=await import(pathToFileURL(path.join(root,'frontend/src/menu/adminMedia.js')).href),dir=path.join(root,'deploy/production/qr');
  fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'re-bueno.svg'),await qrFile(publicUrl,'svg'));
  const png=await qrFile(publicUrl,'png');fs.writeFileSync(path.join(dir,'re-bueno.png'),Buffer.from(png.split(',')[1],'base64'));fs.writeFileSync(path.join(dir,'url.txt'),publicUrl+'\n');
  return {publicUrl,qr:'SVG/PNG, 800px, margen 4 módulos, corrección M',network:'not-used'};
}
if(require.main===module)generate().then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('No se generó QR');process.exitCode=1;});
module.exports={generate,publicUrl};
