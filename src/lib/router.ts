import {useEffect,useState} from 'react';
// Hash routes keep deep links and browser back/forward working: #/<workspace>/<page>?tab=leave
export type Route={workspace:string;page:string;params:URLSearchParams};
export function parse(hash=location.hash):Route{const [path,query='']=hash.replace(/^#\/?/,'').split('?');const [workspace='',page='home']=path.split('/');return {workspace,page:page||'home',params:new URLSearchParams(query)}}
export const href=(workspace:string,page='home',params?:Record<string,string>)=>`#/${workspace}/${page}${params&&Object.keys(params).length?'?'+new URLSearchParams(params):''}`;
export function go(workspace:string,page='home',params?:Record<string,string>,replace=false){const h=href(workspace,page,params);if(replace)history.replaceState(null,'',h);else location.hash=h;window.dispatchEvent(new HashChangeEvent('hashchange'))}
export function useRoute(){const [route,setRoute]=useState(parse());useEffect(()=>{const on=()=>setRoute(parse());window.addEventListener('hashchange',on);return()=>window.removeEventListener('hashchange',on)},[]);return route}
