import {useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Copy, ExternalLink, Eye, ImagePlus, Package, QrCode, SlidersHorizontal} from 'lucide-react';
import {api} from './api.js';
import {MenuView} from '../../menu/MenuView.jsx';
import {compressImage,qrFile} from '../../menu/adminMedia.js';
import {canonical,mediaUrl} from '../../menu/contract.js';
import {draftPreview,filterMenuProducts,publicationDisplay,publicCategory} from '../../menu/menuAdminState.js';
import '../../menu/menu.css';
import './menuAdmin.css';

const tabs=[['identity','Personalización',SlidersHorizontal],['products','Productos',Package],['share','Enlace y QR',QrCode]];
const labels={
  PUBLICATION_FAILED:'No se pudo enviar la carta. Tus cambios están guardados.',
  PUBLICATION_UNCERTAIN:'El envío no pudo confirmarse. Reintentá para reconciliarlo. Si continúa, requiere revisión técnica.',
  PUBLICATION_LOCKED:'Hay otra publicación en curso o un bloqueo que requiere revisión.',
  PUBLICATION_CONFLICT:'El destino tiene una revisión incompatible. Requiere revisión técnica.',
};
const initialFilters={search:'',category:'',availability:'',visibility:''};
const metadataFields=['description','image','visible','featured','display_order','availability','category'];
const bulkActions=[['Mostrar',{visible:true}],['Ocultar',{visible:false}],['Marcar agotados',{availability:'soldout'}],['Marcar disponibles',{availability:'available'}]];
const deferredChanges='Hay cambios de personalización sin guardar. Si cambiás de pestaña, se conservarán como borrador.';
const money=new Intl.NumberFormat('es-AR',{style:'currency',currency:'ARS'});
const button='ma-button',primary='ma-button ma-primary';

function identityOf({published,...identity}){return identity;}

function ImagePicker({label,reference,base,onPick,onRemove,disabled,cover=false}){
  const id=useId();
  const file=useRef(null);
  return <div className="ma-image-picker" role="group" aria-labelledby={id}>
    <div className={'ma-image-preview'+(cover?' ma-cover':'')}>
      {reference?<img src={mediaUrl(reference,base)} alt={label+' actual'}/>:<span className="ma-brand-mark" aria-hidden="true"/>}
    </div>
    <div className="ma-image-controls">
      <strong id={id}>{label}</strong>
      <span>{reference?'Imagen seleccionada':cover?'Sin portada':'Logo original de Re Bueno'}</span>
      <input hidden ref={file} type="file" aria-label={'Archivo de '+label.toLowerCase()} accept="image/jpeg,image/png,image/webp" disabled={disabled} onChange={e=>{
        const selected=e.target.files?.[0];
        e.target.value='';
        if(selected)onPick(selected);
      }}/>
      <div className="ma-actions">
        <button type="button" className={button} disabled={disabled} onClick={()=>file.current.click()}><ImagePlus aria-hidden="true" size={16}/>{reference?'Reemplazar':'Seleccionar'}<span className="ma-sr-only">{' '+label.toLowerCase()}</span></button>
        {reference&&<button type="button" className={button} disabled={disabled} onClick={onRemove}>Quitar<span className="ma-sr-only">{' '+label.toLowerCase()}</span></button>}
      </div>
    </div>
  </div>;
}

function ProductImage({product,base}){
  const [failed,setFailed]=useState(false);
  return <div className="ma-thumb" aria-hidden="true">
    {product.image&&!failed?<img src={mediaUrl(product.image,base)} alt="" loading="lazy" decoding="async" onError={()=>setFailed(true)}/>:<span className="ma-brand-mark"/>}
  </div>;
}

export function MenuAdmin(){
  const [state,setState]=useState(null),[config,setConfig]=useState(null),[tab,setTab]=useState('identity');
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const [filters,setFilters]=useState(initialFilters),[selected,setSelected]=useState([]),[edit,setEdit]=useState(null);
  const [preview,setPreview]=useState(false),[qr,setQr]=useState(null),[qrVersion,setQrVersion]=useState(0),[qrError,setQrError]=useState('');
  const dialogRef=useRef(null);
  const editInitial=useRef(null);
  const inFlight=useRef(false);
  const dirty=!!state&&canonical(identityOf(state.config))!==canonical(config);
  const editDirty=!!edit&&canonical(edit)!==editInitial.current;
  const url=state?.publicUrl;
  const productCount=state?.products.length??0;

  function closeEdit(){
    if(inFlight.current)return;
    if(!editDirty||window.confirm('¿Descartar los cambios sin guardar de este producto?')){
      setError('');
      setEdit(null);
    }
  }

  useEffect(()=>{
    if(!dirty&&!editDirty)return;
    const warn=e=>{e.preventDefault();e.returnValue='';};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[dirty,editDirty]);

  useEffect(()=>{
    if(!edit&&!preview)return;
    const dialog=dialogRef.current,previous=document.activeElement;
    if(!dialog)return;
    const controls=()=>[...dialog.querySelectorAll('button:not(:disabled),input:not(:disabled):not([hidden]),select:not(:disabled),textarea:not(:disabled),a[href]')];
    dialog.focus();
    function containFocus(e){
      if(e.key!=='Tab')return;
      const nodes=controls(),first=nodes[0],last=nodes.at(-1);
      if(!first){e.preventDefault();return;}
      if(e.shiftKey&&(document.activeElement===first||document.activeElement===dialog)){e.preventDefault();last.focus();}
      else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
    }
    dialog.addEventListener('keydown',containFocus);
    return ()=>{dialog.removeEventListener('keydown',containFocus);previous?.focus();};
  },[!!edit,preview]);

  async function load(){
    setError('');
    try{const data=await api.get('/menu');setState(data);setConfig(identityOf(data.config));}
    catch(e){setError(e.message);}
  }

  useEffect(()=>{load();},[]);

  useEffect(()=>{
    let current=true;
    setQr(null);
    setQrError('');
    if(url)Promise.all([qrFile(url,'png'),qrFile(url,'svg')]).then(([png,svg])=>{
      if(current)setQr({png,svg:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)});
    }).catch(()=>{if(current)setQrError('No se pudo generar el QR. Intentá regenerarlo.');});
    return ()=>{current=false;};
  },[url,qrVersion]);

  async function perform(work){
    if(inFlight.current)return false;
    inFlight.current=true;
    setBusy(true);
    setError('');
    setNotice('');
    try{await work();return true;}
    catch(e){setError(e.message);return false;}
    finally{inFlight.current=false;setBusy(false);}
  }

  function act(method,path,payload,success){
    return perform(async()=>{
      const next=await api[method]('/menu'+path,payload);
      setState(next);
      if(path==='/config'||!dirty)setConfig(identityOf(next.config));
      setSelected([]);
      if(next.lastError)setError(labels[next.lastError]||'La publicación necesita revisión.');
      else setNotice(next.pending?'Cambios guardados. La sincronización está pendiente.':success);
    });
  }

  function upload(file,kind,apply){
    return perform(async()=>{
      const base64=await compressImage(file);
      const result=await api.post('/menu/images',{kind,base64});
      apply(result.image);
      setNotice('Imagen lista. Guardá los cambios para aplicarla.');
    });
  }

  function chooseTab(next,focus=false){
    if(next===tab||inFlight.current)return;
    if(dirty&&!window.confirm(deferredChanges))return;
    setTab(next);
    if(focus)document.getElementById('ma-tab-'+next)?.focus();
  }

  function tabKeys(e,index){
    const target={ArrowLeft:(index+2)%3,ArrowRight:(index+1)%3,Home:0,End:2}[e.key];
    if(target===undefined)return;
    e.preventDefault();
    chooseTab(tabs[target][0],true);
  }

  function changeFilter(key,value){setFilters(previous=>({...previous,[key]:value}));}
  function changeIdentity(key,value){setConfig(previous=>({...previous,[key]:value}));}
  function changeEdit(key,value){setEdit(previous=>({...previous,[key]:value}));}

  function editProduct(product){
    const draft={...product,_revision:state.revision};
    editInitial.current=canonical(draft);
    setEdit(draft);
    setError('');
  }

  async function saveProduct(event){
    event.preventDefault();
    const commercial={price:Number(edit.price)};
    if(!edit.id.startsWith('miga:'))commercial.name=edit.name;
    const metadata=Object.fromEntries(metadataFields.map(key=>[key,edit[key]]));
    if(await act('put','/products/'+encodeURIComponent(edit.id),{commercial,metadata,revision:edit._revision},'Producto guardado.'))setEdit(null);
  }

  function setPublished(published){
    if(!published&&!window.confirm('¿Pausar la carta pública? Los clientes dejarán de ver el catálogo cuando se confirme el cambio.'))return;
    return act('post','/publish',{published,revision:state.revision},published?'Carta publicada.':'Carta pausada.');
  }

  async function copyLink(){
    setError('');
    try{await navigator.clipboard.writeText(url);setNotice('Enlace copiado.');}
    catch{setError('No se pudo copiar automáticamente. Seleccioná y copiá la URL que aparece en pantalla.');}
  }

  if(!state)return <div className="ma-shell"><section className="ma-card">
    <h1>Carta digital</h1>
    {error?<><p className="ma-error" role="alert">{error}</p><button className={button} onClick={load}>Reintentar</button></>:<p role="status">Cargando carta…</p>}
  </section></div>;

  const publication=publicationDisplay(state);
  const categories=[...new Set(state.products.map(publicCategory))].filter(Boolean).sort((a,b)=>a.localeCompare(b,'es'));
  const products=filterMenuProducts(state.products,filters);
  const previewCatalog=dirty?draftPreview(state.preview,config):state.preview;

  return <div className="ma-shell">
    <header className="ma-header">
      <div><h1>Carta digital</h1><div className="ma-header-status"><span className="ma-state">{publication.label}</span>{state.pending&&<span>Cambios por sincronizar</span>}</div></div>
      <button className={button} disabled={busy} onClick={()=>setPreview(true)}><Eye size={17} aria-hidden="true"/>Vista previa</button>
    </header>

    <div className="ma-tabs" role="tablist" aria-label="Secciones de Carta digital">
      {tabs.map(([key,label,Icon],index)=><button key={key} type="button" role="tab" aria-selected={tab===key} id={'ma-tab-'+key} aria-controls={'ma-panel-'+key} tabIndex={tab===key?0:-1} onClick={()=>chooseTab(key)} onKeyDown={e=>tabKeys(e,index)}><Icon size={17} aria-hidden="true"/>{label}</button>)}
    </div>

    {error&&!edit&&<p className="ma-error" role="alert">{error}</p>}
    {notice&&!edit&&<p className="ma-notice" role="status">{notice}</p>}
    {busy&&<p className="ma-sr-only" role="status">Procesando cambios…</p>}

    <section className="ma-card" hidden={tab!=='identity'} id="ma-panel-identity" role="tabpanel" aria-labelledby="ma-tab-identity">
      <h2>Identidad de la carta</h2>
      <form onSubmit={e=>{e.preventDefault();act('put','/config',{config,revision:state.revision},'Personalización guardada.');}}>
        <fieldset disabled={busy} className="ma-fields">
          <div className="ma-form-grid">
            <label>Nombre comercial<input required maxLength={200} value={config.name} onChange={e=>changeIdentity('name',e.target.value)}/></label>
            <label>Mensaje de bienvenida<input maxLength={1000} value={config.welcome} onChange={e=>changeIdentity('welcome',e.target.value)}/></label>
            <label className="ma-span">Descripción<textarea rows={3} maxLength={2000} value={config.description} onChange={e=>changeIdentity('description',e.target.value)}/></label>
          </div>
          <div className="ma-color-row">
            <label>Color institucional<span><input type="color" value={config.primaryColor} onChange={e=>changeIdentity('primaryColor',e.target.value)}/><output>{config.primaryColor.toUpperCase()}</output></span></label>
            <label>Color de fondo<span><input type="color" value={config.backgroundColor} onChange={e=>changeIdentity('backgroundColor',e.target.value)}/><output>{config.backgroundColor.toUpperCase()}</output></span></label>
          </div>
          <div className="ma-image-grid">
            {[['logo','Logo','branding'],['cover','Imagen de portada','covers']].map(([key,label,kind])=><ImagePicker key={key} label={label} reference={config[key]} base={state.mediaBase} disabled={busy} cover={key==='cover'} onPick={file=>upload(file,kind,image=>changeIdentity(key,image))} onRemove={()=>changeIdentity(key,null)}/>)}
          </div>
          <div className="ma-form-footer"><button type="submit" className={primary} disabled={!dirty}>{busy?'Guardando…':'Guardar personalización'}</button>{dirty&&<button type="button" className={button} onClick={()=>setConfig(identityOf(state.config))}>Descartar borrador</button>}</div>
        </fieldset>
      </form>
    </section>

    <section className="ma-card" hidden={tab!=='products'} id="ma-panel-products" role="tabpanel" aria-labelledby="ma-tab-products">
      <div className="ma-section-title"><h2>Productos de la carta</h2><span className="ma-pill">{products.length} de {productCount} productos</span></div>
      <div className="ma-filters">
        <label>Buscar por nombre<input type="search" value={filters.search} onChange={e=>changeFilter('search',e.target.value)} placeholder="Nombre del producto"/></label>
        <label>Categoría<select value={filters.category} onChange={e=>changeFilter('category',e.target.value)}><option value="">Todas</option>{categories.map(category=><option key={category}>{category}</option>)}</select></label>
        <label>Disponibilidad<select value={filters.availability} onChange={e=>changeFilter('availability',e.target.value)}><option value="">Todas</option><option value="available">Disponibles</option><option value="soldout">Agotados</option></select></label>
        <label>Visibilidad<select value={filters.visibility} onChange={e=>changeFilter('visibility',e.target.value)}><option value="">Todas</option><option value="visible">Visibles</option><option value="hidden">Ocultos</option></select></label>
      </div>
      {selected.length>0&&<div className="ma-actions ma-bulk"><span>{selected.length} seleccionados</span>{bulkActions.map(([label,metadata])=><button key={label} className={button} disabled={busy} onClick={()=>act('put','/products',{ids:selected,metadata,revision:state.revision},'Productos actualizados.')}>{label}</button>)}<button className={button} disabled={busy} onClick={()=>setSelected([])}>Limpiar selección</button></div>}
      <div className="ma-products">
        {products.map(product=><article className="ma-product" key={product.id}>
          <input type="checkbox" aria-label={'Seleccionar '+product.name} checked={selected.includes(product.id)} onChange={e=>setSelected(current=>e.target.checked?[...current,product.id]:current.filter(id=>id!==product.id))}/>
          <ProductImage key={product.image} product={product} base={state.mediaBase}/>
          <div className="ma-product-title"><strong>{product.name}</strong><span>{publicCategory(product)}</span>{product.promotion&&<span className="ma-promo">Promoción</span>}{product.featured&&<span className="ma-promo">Destacado</span>}</div>
          <strong className="ma-price">{money.format(product.price)}</strong>
          <div className="ma-product-tags"><span className={'ma-pill'+(product.visible?'':' ma-muted')}>{product.visible?'Visible':'Oculto'}</span><span className={'ma-pill'+(product.availability==='soldout'?' ma-muted':'')}>{product.availability==='soldout'?'Agotado':'Disponible'}</span></div>
          <button className={button} disabled={busy} aria-label={'Editar '+product.name} onClick={()=>editProduct(product)}>Editar</button>
        </article>)}
        {!products.length&&<p>{productCount?'No hay productos que coincidan con los filtros.':'Todavía no hay productos en el catálogo comercial.'}</p>}
      </div>
    </section>

    <section className="ma-share" hidden={tab!=='share'} id="ma-panel-share" role="tabpanel" aria-labelledby="ma-tab-share">
      <div className="ma-card">
        <h2>Publicación</h2>
        <p><strong>{publication.label}</strong>{state.pending?' · Cambios pendientes de sincronización':''}</p>
        <p className="ma-secondary">Última actualización confirmada: {state.lastSuccess?new Date(state.lastSuccess).toLocaleString('es-AR'):'todavía sin confirmar'}</p>
        {state.lastError&&<p className="ma-error" role="alert"><strong>Error de publicación. </strong>{labels[state.lastError]||'La publicación necesita revisión.'}</p>}
        {!state.lastError&&state.locked&&<p className="ma-notice" role="status">{labels.PUBLICATION_LOCKED}</p>}
        {dirty&&<p className="ma-notice">Guardá o descartá el borrador de personalización antes de publicar.</p>}
        <div className="ma-actions">
          <button className={state.config.published?button:primary} disabled={busy||dirty} onClick={()=>setPublished(!state.config.published)}>{state.config.published?'Pausar carta':publication.publish}</button>
          {(state.config.published||state.lastError||state.locked)&&<button className={button} disabled={busy||dirty} onClick={()=>act('post','/retry',{},'Sincronización confirmada.')}>{publication.sync}</button>}
        </div>
      </div>
      <div className="ma-card">
        <h2>Enlace y QR permanente</h2>
        {url?<div className="ma-share-details">
          <div>
            <label>Enlace público<input type="url" readOnly value={url} onFocus={e=>e.target.select()}/></label>
            <div className="ma-actions"><button className={button} onClick={copyLink}><Copy size={16} aria-hidden="true"/>Copiar enlace</button><a className={button} href={url} target="_blank" rel="noreferrer"><ExternalLink size={16} aria-hidden="true"/>Abrir carta pública</a></div>
            <p className="ma-secondary">El enlace y el QR se mantienen al actualizar la carta.</p>
          </div>
          <div>
            {qr?<img className="ma-qr" src={qr.png} alt="QR de la carta pública" width={152} height={152}/>:<p role={qrError?'alert':'status'}>{qrError||'Generando QR…'}</p>}
            <div className="ma-actions">{qr&&<><a className={button} href={qr.png} download="re-bueno-carta.png">Descargar PNG</a><a className={button} href={qr.svg} download="re-bueno-carta.svg">Descargar SVG</a></>}<button className={button} onClick={()=>{setQrVersion(v=>v+1);setNotice('Regenerando el QR con el mismo enlace.');}}>Regenerar QR</button></div>
          </div>
        </div>:<p className="ma-secondary">La URL pública de este proyecto todavía no está configurada.</p>}
      </div>
    </section>

    {edit&&<div className="ma-dialog-backdrop"><section className="ma-dialog ma-card" ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="ma-edit-title" onKeyDown={e=>{if(e.key==='Escape')closeEdit();}}>
      <h2 id="ma-edit-title">Editar producto</h2>
      {error&&<p role="alert" className="ma-error">{error}</p>}
      {notice&&<p role="status" className="ma-notice">{notice}</p>}
      <form onSubmit={saveProduct}><fieldset disabled={busy} className="ma-fields">
        <div className="ma-form-grid">
          <label>Nombre<input required maxLength={500} disabled={edit.id.startsWith('miga:')} value={edit.name} onChange={e=>changeEdit('name',e.target.value)}/>{edit.id.startsWith('miga:')&&<small>El nombre compuesto se edita en el constructor de miga.</small>}</label>
          <label>Precio de venta<input type="number" min="0" max="10000000000" step="0.01" required value={edit.price} onChange={e=>changeEdit('price',e.target.value)}/><small>Actualizar el precio también lo cambia en el catálogo comercial y el punto de venta.</small></label>
          <label>Categoría pública<input maxLength={500} list="ma-public-categories" placeholder={edit.sourceCategory} value={edit.category} onChange={e=>changeEdit('category',e.target.value)}/><datalist id="ma-public-categories">{categories.map(category=><option key={category} value={category}/>)}</datalist></label>
          <label>Disponibilidad<select value={edit.availability} onChange={e=>changeEdit('availability',e.target.value)}><option value="available">Disponible</option><option value="soldout">Agotado</option></select><small>Se administra manualmente.</small></label>
          <label className="ma-span">Descripción<textarea rows={2} maxLength={2000} value={edit.description} onChange={e=>changeEdit('description',e.target.value)}/></label>
          <label>Orden<input type="number" min="-100000" max="100000" value={edit.display_order} onChange={e=>changeEdit('display_order',Number(e.target.value))}/></label>
          <div className="ma-checks"><label><input type="checkbox" checked={edit.visible} onChange={e=>changeEdit('visible',e.target.checked)}/> Visible en la carta</label><label><input type="checkbox" checked={edit.featured} onChange={e=>changeEdit('featured',e.target.checked)}/> Destacado</label><small>Ocultar conserva el producto en el catálogo comercial.</small></div>
        </div>
        <ImagePicker label="Foto del producto" reference={edit.image} base={state.mediaBase} disabled={busy} onPick={file=>upload(file,'products',image=>changeEdit('image',image))} onRemove={()=>changeEdit('image',null)}/>
        <div className="ma-form-footer"><button type="submit" className={primary}>Guardar producto</button><button type="button" className={button} onClick={closeEdit}>Cancelar</button></div>
      </fieldset></form>
    </section></div>}

    {preview&&createPortal(<div className="ma-preview" ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Vista previa de carta" onKeyDown={e=>{if(e.key==='Escape')setPreview(false);}}>
      <div className="ma-preview-bar"><span>{dirty?'Vista previa · Borrador sin guardar':'Vista previa · Cambios guardados'}</span><button className={button} onClick={()=>setPreview(false)}>Cerrar vista previa</button></div>
      <MenuView catalog={previewCatalog} mediaBase={state.mediaBase}/>
    </div>,document.body)}
  </div>;
}
