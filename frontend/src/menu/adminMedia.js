export async function qrFile(url,format){
  const parsed=new URL(url);if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.search||parsed.hash||/^(localhost|127\.|\[?::1)/i.test(parsed.hostname))throw Error('El QR requiere una URL HTTPS definitiva');
  const QR=await import('qrcode');
  return format==='svg'?QR.toString(url,{type:'svg',margin:4,errorCorrectionLevel:'M'}):QR.toDataURL(url,{type:'image/png',width:800,margin:4,errorCorrectionLevel:'M'});
}
export async function compressImage(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>8*1024*1024)throw Error('Usá JPEG, PNG o WebP de hasta 8 MiB');
  const bitmap=await createImageBitmap(file);
  try{if(bitmap.width*bitmap.height>16000000)throw Error('La imagen supera 16 megapíxeles');
    const scale=Math.min(1,800/bitmap.width,800/bitmap.height),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
    const data=canvas.toDataURL('image/webp',.82).split(',')[1];if(data.length>2800000)throw Error('La imagen comprimida es demasiado grande');return data;
  }finally{bitmap.close();}
}
