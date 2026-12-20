import {useCallback,useEffect,useRef,useState} from 'react';
import {api} from '../api';
import {setNumberFormat} from './format';
import {paletteId,palettes} from './palettes';
export type GlobalPrefs={theme?:'light'|'dark'|'system';palette?:string;density?:'compact'|'comfortable';workspace?:string;companyId?:string;sidebarCollapsed?:boolean;pageSize?:10|25|50|100;numberFormat?:'indian'|'international';highlightExceptions?:boolean};
export type WorkspacePrefs={tab?:'attendance'|'leave';hiddenWidgets?:string[];widgetOrder?:string[]};
type All={global?:GlobalPrefs}&Record<string,WorkspacePrefs|GlobalPrefs|undefined>;
export const APPEARANCE_KEYS=['theme','palette','density','pageSize','numberFormat','highlightExceptions','sidebarCollapsed'] as const;
export const builtInDefaults:GlobalPrefs={theme:'system',palette:'midnight',density:'compact',pageSize:25,numberFormat:'indian',highlightExceptions:true,sidebarCollapsed:false};
const LOCAL='inattend.appearance';
export function applyAppearance(p:GlobalPrefs){
 const root=document.documentElement,dark=p.theme==='dark'||(p.theme!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);
 const pal=palettes.find(x=>x.id===paletteId(p.palette))!;
 root.dataset.theme=dark?'dark':'light';root.dataset.palette=pal.id;root.dataset.density=p.density||'compact';root.dataset.highlight=p.highlightExceptions===false?'off':'on';
 root.style.setProperty('--chrome-base',pal.chrome);root.style.setProperty('--primary',pal.primary);root.style.setProperty('--secondary',pal.secondary);root.style.setProperty('--nav-grad-start',pal.navStart);root.style.setProperty('--nav-grad-end',pal.navEnd);
 setNumberFormat(p.numberFormat);
 try{localStorage.setItem(LOCAL,JSON.stringify(Object.fromEntries(APPEARANCE_KEYS.map(k=>[k,p[k]]))))}catch{}
}
export function localAppearance():GlobalPrefs{try{return JSON.parse(localStorage.getItem(LOCAL)||'{}')}catch{return {}}}
// Effective preferences = built-in defaults < organization defaults < the user's own saved choices.
export function usePreferences(signedIn:boolean,companyKey:string){
 const [prefs,setPrefs]=useState<All>({global:localAppearance()}),[orgDefaults,setOrg]=useState<GlobalPrefs>({}),[ready,setReady]=useState(false);const timers=useRef<Record<string,number>>({});
 const effective:GlobalPrefs={...builtInDefaults,...orgDefaults,...Object.fromEntries(Object.entries(prefs.global||{}).filter(([,v])=>v!==undefined))};
 const key=JSON.stringify(effective);
 useEffect(()=>{applyAppearance(effective);const mq=matchMedia('(prefers-color-scheme: dark)');const on=()=>applyAppearance(effective);mq.addEventListener('change',on);return()=>mq.removeEventListener('change',on)},[key]); // eslint-disable-line react-hooks/exhaustive-deps
 useEffect(()=>{if(!signedIn){setReady(true);return}setReady(false);Promise.all([api<All>('/preferences').catch(()=>({} as All)),api<{appearance:GlobalPrefs}>('/org/settings').catch(()=>({appearance:{}}))]).then(([p,o])=>{const g={...(p.global||{})};if(g.palette)g.palette=paletteId(g.palette);if(g.workspace&&!['my','manager','hr','ops','system','site'].includes(g.workspace))delete g.workspace;setPrefs({...p,global:g});setOrg(o.appearance||{})}).finally(()=>setReady(true))},[signedIn,companyKey]);
 const save=useCallback((scope:string,data:unknown)=>{clearTimeout(timers.current[scope]);timers.current[scope]=window.setTimeout(()=>{api(`/preferences/${scope}`,{method:'PUT',body:JSON.stringify(data)}).catch(()=>{})},300)},[]);
 const update=useCallback((scope:string,patch:Record<string,unknown>)=>{setPrefs(prev=>{const next={...prev,[scope]:{...(prev[scope]||{}),...patch}};if(signedIn)save(scope,next[scope]);return next})},[signedIn,save]);
 // Replace the whole global scope (used by the preferences dialog, including "reset to organization default").
 const replaceGlobal=useCallback((g:GlobalPrefs)=>{setPrefs(prev=>{const clean=Object.fromEntries(Object.entries(g).filter(([,v])=>v!==undefined));if(signedIn)save('global',clean);return {...prev,global:clean}})},[signedIn,save]);
 return {prefs,effective,orgDefaults,setOrgDefaults:setOrg,ready,update,replaceGlobal};
}
