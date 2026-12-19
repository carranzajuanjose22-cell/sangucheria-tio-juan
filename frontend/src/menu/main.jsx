import {useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {loadCatalog} from './contract.js';
import {MenuHeader,MenuView} from './MenuView.jsx';
import './menu.css';
function MenuStatus({children,role='status'}){
  return <div className="public-menu menu-status"><MenuHeader/><main className="menu-message" role={role}>{children}</main></div>;
}
function PublicMenu(){
  const [state,setState]=useState({loading:true}),[attempt,setAttempt]=useState(0);
  useEffect(()=>{let current=true;setState({loading:true});
    const projects=(import.meta.env.VITE_MENU_PROJECTS||'re-bueno').split(',').filter(Boolean);
    const project=location.pathname.split('/').filter(Boolean)[1]||import.meta.env.VITE_MENU_DEFAULT_PROJECT||'re-bueno';
    loadCatalog({project,projects,base:import.meta.env.VITE_MENU_STORAGE_PUBLIC_URL||'/menu-data'}).then(result=>{if(current)setState(result);}).catch(()=>{if(current)setState({error:true});});return()=>{current=false;};
  },[attempt]);
  if(state.loading)return <MenuStatus>Cargando la carta…</MenuStatus>;
  if(state.unpublished)return <MenuStatus><h2>Carta próximamente disponible</h2></MenuStatus>;
  if(state.error)return <MenuStatus role="alert"><h2>No pudimos cargar la carta</h2><p>Revisá tu conexión e intentá de nuevo.</p><button onClick={()=>setAttempt(x=>x+1)}>Reintentar</button></MenuStatus>;
  return <MenuView key={attempt} {...state}/>;
}
createRoot(document.getElementById('menu-root')).render(<PublicMenu/>);
