import {test} from 'node:test';
import assert from 'node:assert/strict';
import {draftPreview,filterMenuProducts,publicationDisplay} from '../src/menu/menuAdminState.js';

test('el filtro combina nombre, categoría pública, disponibilidad y visibilidad',()=>{
  const products=[
    {name:'Agua mineral',category:'Bebidas',sourceCategory:'Otros',available:true,availability:'available',visible:true},
    {name:'Agua saborizada',sourceCategory:'Otros',availability:'soldout',visible:true},
    {name:'Jugo',category:'Bebidas',availability:'available',visible:false},
  ];
  assert.deepEqual(filterMenuProducts(products,{search:' AGUA ',category:'Bebidas',availability:'available',visibility:'visible'}),[products[0]]);
  assert.deepEqual(filterMenuProducts(products,{search:'',category:'Otros',availability:'soldout',visibility:''}),[products[1]]);
  assert.deepEqual(filterMenuProducts(products,{search:'',category:'',availability:'',visibility:'hidden'}),[products[2]]);
});

test('la vista previa aplica el borrador sin tocar el original ni la publicación',()=>{
  const current={restaurant:{name:'Re Bueno',logo:null,primaryColor:'#876021'},published:true,categories:[{id:'miga'}]};
  const preview=draftPreview(current,{name:'Nombre de prueba',logo:'/media/branding/demo',primaryColor:'#101010'});
  assert.equal(preview.restaurant.name,'Nombre de prueba');
  assert.equal(current.restaurant.logo,null);
  assert.equal(preview.categories,current.categories);
  assert.equal(preview.published,current.published);
});

test('la interfaz distingue publicación confirmada, primera publicación, reanudación y reintento',()=>{
  const draft={config:{published:false},pending:true,publishedRevision:0};
  assert.equal(publicationDisplay(draft).publish,'Publicar carta');
  assert.equal(publicationDisplay({...draft,publishedRevision:2,pending:false}).publish,'Reanudar publicación');
  const live={config:{published:true},pending:false,publishedRevision:3};
  assert.equal(publicationDisplay(live).label,'Carta publicada');
  assert.equal(publicationDisplay({...live,pending:true,lastError:'PUBLICATION_FAILED'}).sync,'Reintentar sincronización');
});
