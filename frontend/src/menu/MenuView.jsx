import {useMemo,useState} from 'react';
import {mediaUrl} from './contract.js';
function surfaceColors(hex){const channels=hex.slice(1).match(/../g).map(c=>parseInt(c,16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);const luminance=channels[0]*.2126+channels[1]*.7152+channels[2]*.0722;return luminance>.179?{text:'#101010',muted:'#59554e'}:{text:'#ffffff',muted:'#ded8ce'};}
function Picture({reference,base,alt,className=''}){
  const [failed,setFailed]=useState(false);
  return reference&&!failed?<img className={className} src={mediaUrl(reference,base)} alt={alt} loading="lazy" decoding="async" onError={()=>setFailed(true)}/>:<div className={`menu-placeholder ${className}`} aria-hidden="true">RB</div>;
}
export function MenuView({catalog,mediaBase=''}){
  const [search,setSearch]=useState(''),[category,setCategory]=useState('all');
  const money=useMemo(()=>new Intl.NumberFormat('es-AR',{style:'currency',currency:'ARS',maximumFractionDigits:2}),[]);
  const r=catalog.restaurant,needle=search.trim().toLocaleLowerCase('es-AR');
  const matches=p=>`${p.name} ${p.description}`.toLocaleLowerCase('es-AR').includes(needle);
  const all=[...catalog.promotions,...catalog.categories.flatMap(c=>c.products)];
  function card(p){return <article className={`menu-product ${p.available?'':'menu-soldout'}`} key={p.id}>
    <Picture reference={p.image} base={mediaBase} alt={p.name}/><div><div className="menu-product-labels">{p.featured&&<span>Destacado</span>}{!p.available&&<span>Agotado</span>}</div><h3>{p.name}</h3>{p.description&&<p>{p.description}</p>}<strong>{money.format(p.price)}</strong></div>
  </article>;}
  const surface=surfaceColors(r.backgroundColor);
  return <div className="public-menu" style={{'--menu-primary':r.primaryColor,'--menu-background':r.backgroundColor,'--menu-text':surface.text,'--menu-muted':surface.muted}}>
    {r.cover&&<Picture reference={r.cover} base={mediaBase} alt="" className="menu-cover"/>}
    <header className="menu-hero"><Picture reference={r.logo} base={mediaBase} alt={r.name} className="menu-logo"/><p className="menu-eyebrow">CARTA · RE BUENO</p><h1>{r.name}</h1>{r.description&&<p>{r.description}</p>}{r.welcome&&<p>{r.welcome}</p>}</header>
    {!catalog.published?<main className="menu-message"><h2>Carta no disponible por el momento</h2><p>Volvé a visitarnos más tarde.</p></main>:<main className="menu-content">
      <label className="menu-search">Buscar en la carta<input value={search} onChange={e=>setSearch(e.target.value)} type="search" placeholder="¿Qué te gustaría comer?"/></label>
      <nav className="menu-categories" aria-label="Categorías"><button onClick={()=>setCategory('all')} aria-pressed={category==='all'}>Todo</button>{catalog.promotions.length>0&&<button onClick={()=>setCategory('promos')} aria-pressed={category==='promos'}>Promociones</button>}{catalog.categories.map(c=><button key={c.id} onClick={()=>setCategory(c.id)} aria-pressed={category===c.id}>{c.name}</button>)}</nav>
      {!needle&&category==='all'&&all.some(p=>p.featured)&&<section><h2>Destacados</h2><div className="menu-grid">{all.filter(p=>p.featured).map(card)}</div></section>}
      {['all','promos'].includes(category)&&catalog.promotions.some(matches)&&<section><h2>Promociones</h2><div className="menu-grid">{catalog.promotions.filter(matches).map(card)}</div></section>}
      {catalog.categories.filter(c=>category==='all'||category===c.id).map(c=>c.products.some(matches)&&<section key={c.id}><h2>{c.name}</h2><div className="menu-grid">{c.products.filter(matches).map(card)}</div></section>)}
      {!(category==='promos'?catalog.promotions:category==='all'?all:catalog.categories.find(c=>c.id===category)?.products||[]).some(matches)&&<p className="menu-message" role="status">No hay productos para mostrar con esta búsqueda.</p>}
    </main>}
    <footer className="menu-footer">Precios en pesos argentinos · Carta informativa<br/>Para ver cambios recientes, recargá esta página.</footer>
  </div>;
}
