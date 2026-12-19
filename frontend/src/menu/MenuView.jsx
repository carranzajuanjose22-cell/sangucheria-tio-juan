import {useMemo,useState} from 'react';
import {mediaUrl} from './contract.js';
function surfaceColors(hex){const channels=hex.slice(1).match(/../g).map(c=>parseInt(c,16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4);const luminance=channels[0]*.2126+channels[1]*.7152+channels[2]*.0722;return luminance>.179?{text:'#101010',muted:'#59554e'}:{text:'#ffffff',muted:'#ded8ce'};}
function Picture({reference,base,alt,className='',fallback=null,eager=false}){
  const [failed,setFailed]=useState(false);
  if(!reference||failed)return fallback;
  return <img className={className} src={mediaUrl(reference,base)} alt={alt} loading={eager?'eager':'lazy'} decoding="async" onError={()=>setFailed(true)}/>;
}
export function MenuHeader({restaurant={name:'Re Bueno'},mediaBase=''}){
  const {name,logo,cover,description,welcome}=restaurant;
  return <header className={`menu-hero${cover?' menu-hero-with-cover':''}`}>
    {cover&&<Picture key={cover} reference={cover} base={mediaBase} alt="" className="menu-cover" eager/>}
    <div className="menu-hero-inner">
      <div className="menu-brand">
        <h1><span className="menu-sr-only">{name}</span><Picture key={logo} reference={logo} base={mediaBase} alt="" className="menu-logo" eager fallback={<span className="menu-brand-mark" aria-hidden="true"/>}/></h1>
        {(name!=='Re Bueno'||description||welcome)&&<div className="menu-hero-copy">
          {name!=='Re Bueno'&&<p className="menu-restaurant-name" aria-hidden="true">{name}</p>}
          {description&&<p>{description}</p>}{welcome&&<p>{welcome}</p>}
        </div>}
      </div>
    </div>
  </header>;
}
export function MenuView({catalog,mediaBase=''}){
  const [search,setSearch]=useState(''),[category,setCategory]=useState('all');
  const money=useMemo(()=>new Intl.NumberFormat('es-AR',{style:'currency',currency:'ARS',maximumFractionDigits:2}),[]);
  const r=catalog.restaurant,needle=search.trim().toLocaleLowerCase('es-AR');
  const matches=p=>`${p.name} ${p.description}`.toLocaleLowerCase('es-AR').includes(needle);
  const all=[...catalog.promotions,...catalog.categories.flatMap(c=>c.products)];
  const promotionIds=new Set(catalog.promotions.map(p=>p.id));
  const showFeatured=!needle&&category==='all'&&all.some(p=>p.featured);
  const showPromotions=['all','promos'].includes(category)&&catalog.promotions.some(matches);
  function card(p){return <article className={`menu-product${promotionIds.has(p.id)?' menu-promotion':''}${p.available?'':' menu-soldout'}`} key={p.id}>
    <div className="menu-product-media"><Picture key={p.image} reference={p.image} base={mediaBase} alt={p.name} fallback={<div className="menu-placeholder" aria-hidden="true"><span className="menu-brand-mark"/></div>}/></div>
    <div className="menu-product-body">
      {(p.featured||!p.available)&&<div className="menu-product-labels">{p.featured&&<span>Destacado</span>}{!p.available&&<span className="menu-stock">Agotado</span>}</div>}
      <h3>{p.name}</h3>{p.description&&<p>{p.description}</p>}<strong>{money.format(p.price)}</strong>
    </div>
  </article>;}
  const surface=surfaceColors(r.backgroundColor);
  const selected=r.primaryColor.toLowerCase()==='#876021'?'#D4A34F':r.primaryColor;
  return <div className="public-menu" style={{'--menu-primary':r.primaryColor,'--menu-selected':selected,'--menu-selected-text':surfaceColors(selected).text,'--menu-background':r.backgroundColor,'--menu-text':surface.text,'--menu-muted':surface.muted}}>
    <MenuHeader restaurant={r} mediaBase={mediaBase}/>
    {!catalog.published?<main className="menu-message"><h2>Carta no disponible por el momento</h2><p>Volvé a visitarnos más tarde.</p></main>:<main className="menu-content">
      <div className="menu-controls">
        <label className="menu-search"><span className="menu-sr-only">Buscar en la carta</span><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4" strokeLinecap="round"/></svg><input value={search} onChange={e=>setSearch(e.target.value)} type="search" placeholder="Buscar en la carta"/></label>
        <nav className="menu-categories" aria-label="Categorías"><button onClick={()=>setCategory('all')} aria-pressed={category==='all'}>Todo</button>{catalog.promotions.length>0&&<button onClick={()=>setCategory('promos')} aria-pressed={category==='promos'}>Promociones</button>}{catalog.categories.map(c=><button key={c.id} onClick={()=>setCategory(c.id)} aria-pressed={category===c.id}>{c.name}</button>)}</nav>
      </div>
      {(showFeatured||showPromotions)&&<div className={`menu-collections${showFeatured&&showPromotions?' menu-collections-paired':''}`}>
        {showFeatured&&<section><h2>Destacados</h2><div className="menu-grid">{all.filter(p=>p.featured).map(card)}</div></section>}
        {showPromotions&&<section className="menu-promotion-section"><h2>Promociones</h2><div className="menu-grid">{catalog.promotions.filter(matches).map(card)}</div></section>}
      </div>}
      {catalog.categories.filter(c=>category==='all'||category===c.id).map(c=>c.products.some(matches)&&<section key={c.id}><h2>{c.name}</h2><div className="menu-grid">{c.products.filter(matches).map(card)}</div></section>)}
      {!(category==='promos'?catalog.promotions:category==='all'?all:catalog.categories.find(c=>c.id===category)?.products||[]).some(matches)&&<p className="menu-message" role="status">No hay productos para mostrar con esta búsqueda.</p>}
    </main>}
    <footer className="menu-footer">Precios en pesos argentinos · Carta informativa<br/>Para ver cambios recientes, recargá esta página.</footer>
  </div>;
}
