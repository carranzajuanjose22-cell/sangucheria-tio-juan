'use strict';
const { randomUUID } = require('node:crypto');
const { flatten,internalProducts,configPatch,metadataPatch,defaults,canonical,object,price,text,fail }=require('./catalog');
function createRepository(client) {
  async function snapshot(connection=client) {
    const run=async tx=>({config:(await tx.execute("SELECT * FROM menu_config WHERE id='main'")).rows[0], catalogs:(await tx.execute("SELECT type,data FROM Catalog WHERE type IN ('MIGA','OTROS','PROMOCIONES') ORDER BY type")).rows,metadata:(await tx.execute("SELECT product_id,metadata FROM menu_products WHERE scope='main'")).rows});
    if(connection!==client)return run(connection);
    const tx=await client.transaction('read');try{return await run(tx);}catch(error){if(String(error.message).includes('no such table: menu_'))fail('Migración de carta pendiente',503);throw error;}finally{await tx.rollback();tx.close();}
  }
  async function mutate(expectedRevision,fn) {
    if(!Number.isSafeInteger(expectedRevision)||expectedRevision<1)fail('Se requiere revisión vigente');
    const tx=await client.transaction('write');try {
      const snap=await snapshot(tx);if(!snap.config)fail('Migración de carta pendiente',503);
      if(Number(snap.config.revision)!==expectedRevision)fail('La carta cambió. Recargá antes de guardar.',409);
      await fn(tx,snap); await tx.commit();
    }catch(e){await tx.rollback();throw e;}finally{tx.close();}
  }
  async function touch(tx){await tx.execute("UPDATE menu_config SET revision=revision+1,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id='main'");}
  async function saveConfig(input,revision) {
    const patch=configPatch(input);
    await mutate(revision,async(tx,s)=>{const previous=JSON.parse(s.config.config), next={...previous,...patch};if(canonical(previous)===canonical(next))return;await tx.execute({sql:"UPDATE menu_config SET config=? WHERE id='main'",args:[JSON.stringify(next)]});await touch(tx);});
  }
  async function saveProducts(ids,input,revision,commercial={}) {
    if(!Array.isArray(ids)||!ids.length||ids.length>500||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||id.length>500))fail('Lote inválido');
    const patch=metadataPatch(input);object(commercial,['name','price']);
    if(ids.length!==1&&Object.keys(commercial).length)fail();
    await mutate(revision,async(tx,s)=>{
      const products=flatten(s.catalogs),byId=new Map(products.map(p=>[p.id,p]));
      if(ids.some(id=>!byId.has(id)))fail('Producto inexistente',404);
      let changed=false;
      for(const id of ids) {
        const prev=s.metadata.find(m=>m.product_id===id), old={...defaults,...(prev?JSON.parse(prev.metadata):{})},next={...old,...patch};
        if(canonical(old)!==canonical(next)){await tx.execute({sql:"INSERT INTO menu_products(scope,product_id,metadata) VALUES('main',?,?) ON CONFLICT(scope,product_id) DO UPDATE SET metadata=excluded.metadata",args:[id,JSON.stringify(next)]});changed=true;}
      }
      if(Object.keys(commercial).length) {
        const product=byId.get(ids[0]);
        if(commercial.name!==undefined){if(product.type==='MIGA')fail('Editá el nombre compuesto desde el constructor de miga');const name=text(commercial.name);if(!name)fail('Nombre obligatorio');product.node.name=name;}
        if(commercial.price!==undefined)product.node[product.field]=price(commercial.price);
        // flatten mantiene los nodos del objeto decodificado. Reconstruir ese mismo árbol.
        const row=s.catalogs.find(r=>r.type===product.type), data=JSON.parse(row.data);
        const target=flatten([{type:row.type,data}]).find(p=>p.id===product.id);
        if(commercial.name!==undefined)target.node.name=product.node.name;
        if(commercial.price!==undefined)target.node[target.field]=commercial.price;
        if(canonical(JSON.parse(row.data))!==canonical(data))await tx.execute({sql:'UPDATE Catalog SET data=?,actualizado=? WHERE type=?',args:[JSON.stringify(data),new Date().toISOString(),row.type]});
      }
      if(changed)await touch(tx);
    });
  }
  async function setPublished(published,revision){if(typeof published!=='boolean')fail();await mutate(revision,async(tx,s)=>{if(!!s.config.published===published)return;await tx.execute({sql:"UPDATE menu_config SET published=? WHERE id='main'",args:[Number(published)]});await touch(tx);});}
  return {client,snapshot,saveConfig,saveProducts,setPublished, internal:async()=>internalProducts(await snapshot()),
    async acquire(target){const owner=randomUUID();const r=await client.execute({sql:"INSERT OR IGNORE INTO menu_publication_locks(scope,owner,target,started_at) VALUES('main',?,?,?)",args:[owner,target,new Date().toISOString()]});return r.rowsAffected?owner:null;},
    async lock(){return (await client.execute("SELECT * FROM menu_publication_locks WHERE scope='main'")).rows[0];},
    async intent(owner,revision,hash){await client.execute({sql:"UPDATE menu_publication_locks SET revision=?,content_hash=?,uncertain=0 WHERE scope='main' AND owner=?",args:[revision,hash,owner]});},
    async markUncertain(owner){await client.execute({sql:"UPDATE menu_publication_locks SET uncertain=1 WHERE scope='main' AND owner=?",args:[owner]});},
    async release(owner){await client.execute({sql:"DELETE FROM menu_publication_locks WHERE scope='main' AND owner=?",args:[owner]});},
    async success(revision,hash,target){await client.execute({sql:"UPDATE menu_config SET published_revision=?,published_hash=?,target=?,last_success=?,last_error=NULL WHERE id='main' AND published_revision<=?",args:[revision,hash,target,new Date().toISOString(),revision]});},
    async error(code){await client.execute({sql:"UPDATE menu_config SET last_error=? WHERE id='main'",args:[code]});}
  };
}
module.exports={createRepository};
