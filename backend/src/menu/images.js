'use strict';
const sharp=require('sharp');
const {createHash}=require('node:crypto');
const {fail}=require('./catalog');
async function processImage(base64) {
  if(typeof base64!=='string'||base64.length>2800000||!base64.length||base64.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))fail('Imagen inválida o demasiado grande');
  const input=Buffer.from(base64,'base64');if(input.length>2*1024*1024)fail('Máximo 2 MiB por imagen');
  try {
    const image=sharp(input,{limitInputPixels:16000000,animated:true}),info=await image.metadata();
    if(!['jpeg','png','webp'].includes(info.format)||(info.pages||1)>1||info.width<16||info.height<16||info.width>8000||info.height>8000)fail();
    const bytes=await sharp(input,{limitInputPixels:16000000}).rotate().resize(800,800,{fit:'inside',withoutEnlargement:true}).webp({quality:82}).toBuffer();
    if(bytes.length>2*1024*1024)fail();return {bytes,hash:createHash('sha256').update(bytes).digest('hex')};
  }catch{fail('Formato de imagen inválido: usá JPEG, PNG o WebP estático');}
}
module.exports={processImage};
