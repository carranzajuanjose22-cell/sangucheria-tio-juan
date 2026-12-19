'use strict';
const {buildCatalog,hashCatalog}=require('./catalog');
function createPublisher(repo,storage) {
  async function synchronize() {
    let owner,uncertain=false;
    try {
      const previous=await repo.lock();
      if(previous){
        if(!previous.uncertain||previous.target!==storage.target)throw Error('PUBLICATION_LOCKED');
        const active=await storage.readActive();
        if(!active||active.revision!==Number(previous.revision)||active.contentHash!==previous.content_hash)throw Error('PUBLICATION_UNCERTAIN');
        // No borrar por antigüedad: coincidencia exacta contra origen antes de reconciliar.
        await repo.success(active.revision,active.contentHash,storage.target);await repo.release(previous.owner);
      }
      owner=await repo.acquire(storage.target);if(!owner)throw Error('PUBLICATION_LOCKED');
      for(let pass=0;pass<2;pass++) {
        const snapshot=await repo.snapshot(),config=snapshot.config;
        if(Number(config.revision)===Number(config.published_revision)&&config.target===storage.target&&!config.last_error)break;
        const catalog=buildCatalog(snapshot),hash=hashCatalog(catalog),active=await storage.readActive();
        if(active&&(active.revision>catalog.revision||(active.revision===catalog.revision&&active.contentHash!==hash)))throw Error('PUBLICATION_CONFLICT');
        if(!active||active.revision!==catalog.revision||active.contentHash!==hash){
          // Despublicar nunca depende de que sigan existiendo las fotos antiguas.
          if(catalog.published){const refs=new Set([catalog.restaurant.logo,catalog.restaurant.cover,...catalog.categories.flatMap(c=>c.products.map(p=>p.image)),...catalog.promotions.map(p=>p.image)].filter(Boolean));for(const ref of refs)await storage.assertMedia(ref);}
          const path=await storage.uploadCatalog(catalog,hash);
          await repo.intent(owner,catalog.revision,hash);uncertain=true;
          await storage.activate({schemaVersion:1,kind:'menu-manifest',revision:catalog.revision,contentHash:hash,catalog:path});
        }
        await repo.success(catalog.revision,hash,storage.target);
        uncertain=false;
      }
      await repo.release(owner);return {ok:true};
    }catch(error){
      const code=['PUBLICATION_LOCKED','PUBLICATION_UNCERTAIN','PUBLICATION_CONFLICT'].includes(error.message)?error.message:uncertain?'PUBLICATION_UNCERTAIN':'PUBLICATION_FAILED';
      if(owner&&!uncertain)await repo.release(owner);
      if(owner&&uncertain)await repo.markUncertain(owner);
      await repo.error(code);return {ok:false,code};
    }
  }
  return {synchronize};
}
module.exports={createPublisher};
