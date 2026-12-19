'use strict';
const { createHash } = require('node:crypto');
const fail = (message='Datos de carta inválidos',status=400) => { throw Object.assign(new Error(message),{status}); };
function object(value, keys) {
  if (!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(k=>!keys.includes(k))) fail();
  return value;
}
function text(value,max=500) { if(typeof value!=='string'||value.length>max) fail();return value.trim(); }
function price(value) { if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>1e10) fail('Precio inválido'); return value; }
const mediaPattern=/^\/media\/(products|branding|covers)\/[a-f0-9]{64}\.webp$/;
function media(value) { if(value!==null && (typeof value!=='string'||!mediaPattern.test(value))) fail('Imagen inválida'); return value; }
function configPatch(input) {
  object(input,['name','description','welcome','logo','cover','primaryColor','backgroundColor']);
  const out={};
  for(const [key,value] of Object.entries(input)) {
    if(['logo','cover'].includes(key))out[key]=media(value);
    else if(key.endsWith('Color')) {if(!/^#[a-f0-9]{6}$/i.test(value))fail('Color inválido');out[key]=value.toUpperCase();}
    else out[key]=text(value,key==='name'?200:key==='welcome'?1000:2000);
  }
  if(out.name==='')fail('El nombre es obligatorio');
  return out;
}
function metadataPatch(input) {
  object(input,['description','image','visible','featured','display_order','availability','category']);const out={};
  for(const [key,value] of Object.entries(input)) {
    if(key==='image')out[key]=media(value);
    else if(['visible','featured'].includes(key)){if(typeof value!=='boolean')fail();out[key]=value;}
    else if(key==='display_order'){if(!Number.isInteger(value)||Math.abs(value)>100000)fail();out[key]=value;}
    else if(key==='availability'){if(!['available','soldout'].includes(value))fail('Este catálogo usa disponibilidad manual');out[key]=value;}
    else out[key]=text(value,key==='description'?2000:500);
  }return out;
}
const defaults = {description:'',image:null,visible:true,featured:false,display_order:0,availability:'available',category:''};
function canonical(value) {return JSON.stringify(value,(_key,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0)):v);}
function hashCatalog(catalog) { const {revision,updatedAt,...content}=catalog;return createHash('sha256').update(canonical(content)).digest('hex'); }
// source/node permanecen privados y sólo se usan para editar el catálogo comercial original.
function flatten(rows) {
  const products=[];
  function add(type,id,name,node,category,promotion=false,field='price') {
    if(typeof id!=='string'||!id||typeof name!=='string'||!name.trim())return;
    products.push({id,name:name.trim(),price:price(node[field]??0),active:node.active!==false&&node.status!=='Inactivo',category,promotion,type,node,field});
  }
  for(const row of rows) {
    const data=typeof row.data==='string'?JSON.parse(row.data):row.data;
    if(data.active===false)continue;
    if(row.type==='MIGA')for(const v of data.varieties||[]) {
      if(typeof v.id!=='string'||v.active===false)continue;
      for(const p of v.presentations||[])if(typeof p.id==='string')add(row.type,`miga:${v.id}:${p.id}`,`${p.name} de ${v.name}`,p,data.name||'Sándwiches de Miga');
      if(v.unitSaleEnabled||/paleta|pebete/i.test(v.name||''))add(row.type,`miga-unit:${v.id}`,`${v.name} (Unidad)`,v,'Miga (unidad)',false,'unitPrice');
    }
    if(row.type==='OTROS')for(const p of data.products||[])if(typeof p.id==='string')add(row.type,`other:${p.id}`,p.name,p,data.name||'Otros Productos');
    if(row.type==='PROMOCIONES')for(const p of data.promotions||[])if(typeof p.id==='string'&&(p.components||[]).length>=2)add(row.type,`promo:${p.id}`,p.name,p,'Promociones',true);
  }
  if(new Set(products.map(p=>p.id)).size!==products.length)fail('IDs de catálogo duplicados');
  const sellables=new Set(products.filter(p=>!p.promotion).map(p=>p.id));
  return products.filter(p=>!p.promotion||p.node.components.every(c=>sellables.has(c.sellableId)&&Number.isFinite(c.quantity??1)&&(c.quantity??1)>0));
}
function internalProducts(snapshot) {
  const metadata=new Map(snapshot.metadata.map(r=>[r.product_id,JSON.parse(r.metadata)]));
  return flatten(snapshot.catalogs).map(p=>({id:p.id,name:p.name,price:p.price,category:p.category,promotion:p.promotion,active:p.active,...defaults,...metadata.get(p.id),sourceCategory:p.category}));
}
function buildCatalog(snapshot,preview=false) {
  const c=snapshot.config, categories=new Map(), promotions=[];
  const dto={schemaVersion:1,revision:Number(c.revision),updatedAt:c.updated_at,published:preview||!!c.published,restaurant:JSON.parse(c.config),categories:[],promotions};
  if(dto.published)for(const p of internalProducts(snapshot).sort((a,b)=>a.display_order-b.display_order||a.id.localeCompare(b.id))) {
    if(!p.active||!p.visible)continue;
    const item={id:p.id,name:p.name,price:p.price,description:p.description,image:p.image,available:p.availability!=='soldout',featured:p.featured};
    if(p.promotion){promotions.push(item);continue;}
    const name=p.category||p.sourceCategory;
    if(!categories.has(name))categories.set(name,{id:name,name,products:[]});
    categories.get(name).products.push(item);
  }
  dto.categories=[...categories.values()]; validateCatalog(dto);return dto;
}
function validateCatalog(dto) {
  object(dto,['schemaVersion','revision','updatedAt','published','restaurant','categories','promotions']);
  if(dto.schemaVersion!==1||!Number.isSafeInteger(dto.revision)||dto.revision<1||typeof dto.published!=='boolean'||!Number.isFinite(Date.parse(dto.updatedAt)))fail();
  configPatch(dto.restaurant);
  if(Object.keys(dto.restaurant).length!==7||!dto.restaurant.name)fail();
  if(!Array.isArray(dto.categories)||dto.categories.length>1000||!Array.isArray(dto.promotions)||dto.promotions.length>10000)fail();
  const ids=new Set();
  function product(p){object(p,['id','name','price','description','image','available','featured']);text(p.id,500);text(p.name);text(p.description,2000);price(p.price);media(p.image);if(!p.id||!p.name||ids.has(p.id)||typeof p.available!=='boolean'||typeof p.featured!=='boolean')fail();ids.add(p.id);}
  for(const c of dto.categories){object(c,['id','name','products']);text(c.id);text(c.name);if(!Array.isArray(c.products)||c.products.length>10000)fail();c.products.forEach(product);}
  dto.promotions.forEach(product);
  if(!dto.published&&(dto.categories.length||dto.promotions.length))fail();
  if(Buffer.byteLength(JSON.stringify(dto))>1024*1024)fail('Carta demasiado grande');return dto;
}
module.exports={fail,object,text,price,media,mediaPattern,configPatch,metadataPatch,defaults,canonical,hashCatalog,flatten,internalProducts,buildCatalog,validateCatalog};
