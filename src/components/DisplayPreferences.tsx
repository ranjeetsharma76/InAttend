import {Check,LayoutPanelLeft,Monitor,Moon,Palette,RotateCcw,Save,Sun,Table2,Hash} from 'lucide-react';
import {useEffect,useState} from 'react';
import {api} from '../api';
import {applyAppearance,builtInDefaults,type GlobalPrefs} from '../lib/prefs';
import {paletteId,palettes} from '../lib/palettes';
import type {Workspace} from '../lib/workspaces';
import {Dialog} from './ui';

// "My Display & Grid Preferences" (design reference). Changes preview live and are kept only on Save.
export function DisplayPreferences({open,onClose,user,effective,orgDefaults,workspaces,canSetOrg,onSave,onOrgSaved}:{open:boolean;onClose:()=>void;user:string;effective:GlobalPrefs;orgDefaults:GlobalPrefs;workspaces:Workspace[];canSetOrg:boolean;onSave:(p:GlobalPrefs)=>void;onOrgSaved:(p:GlobalPrefs)=>void}){
 const [draft,setDraft]=useState<GlobalPrefs>(effective),[msg,setMsg]=useState(''),[err,setErr]=useState('');
 useEffect(()=>{if(open){setDraft({...effective,palette:paletteId(effective.palette)});setMsg('');setErr('')}},[open]); // eslint-disable-line react-hooks/exhaustive-deps
 useEffect(()=>{if(open)applyAppearance(draft)},[draft,open]);
 const set=(patch:Partial<GlobalPrefs>)=>setDraft(d=>({...d,...patch}));
 const cancel=()=>{applyAppearance(effective);onClose()};
 const resetOrg=()=>{setDraft(d=>({...d,...builtInDefaults,...orgDefaults}));setMsg('Organization defaults loaded. Save to keep them.')};
 const resetGrid=()=>{setDraft(d=>({...d,density:orgDefaults.density||builtInDefaults.density,pageSize:orgDefaults.pageSize||builtInDefaults.pageSize,highlightExceptions:orgDefaults.highlightExceptions??builtInDefaults.highlightExceptions}));try{Object.keys(sessionStorage).filter(k=>k.startsWith('inattend.grid.')).forEach(k=>sessionStorage.removeItem(k))}catch{}setMsg('Grid density, page size and highlighting reset; saved grid searches cleared.')};
 async function saveOrg(){setErr('');try{const {theme,palette,density,pageSize,numberFormat,highlightExceptions,sidebarCollapsed}=draft;const body={theme,palette,density,pageSize,numberFormat,highlightExceptions,sidebarCollapsed};await api('/org/settings/appearance',{method:'PUT',body:JSON.stringify(body)});onOrgSaved(body);setMsg('Saved as the organization default for users who have not chosen their own.')}catch(e){setErr((e as Error).message)}}
 return <Dialog open={open} onClose={cancel} title="My Display & Grid Preferences" sub={`User: ${user}`} footer={<><button className="button ghost" onClick={cancel}>Cancel</button>{canSetOrg&&<button className="button" onClick={()=>void saveOrg()} title="Use these settings as the default for everyone in this company">Save as org default</button>}<button className="button primary" onClick={()=>{onSave(draft);onClose()}}><Save size={14}/>Save Preferences</button></>}>
  <div className="prefs">
   {msg&&<div className="alert" role="status">{msg}</div>}{err&&<div className="alert error" role="alert">{err}</div>}
   <h3><span><Palette size={15}/>Appearance & colour theme</span><button className="link" onClick={resetOrg}><RotateCcw size={13}/>Reset to Org Default</button></h3>
   <p className="help">Choose Light, Dark or System mode and any of the {palettes.length} enterprise palettes—including Midnight Navy &amp; Teal and Executive Teal &amp; Slate. Click Save Preferences to keep them across sessions and devices.</p>
   <div className="sub-h">Appearance mode</div>
   <div className="mode" role="group" aria-label="Appearance mode">{([['light',Sun,'Light Mode'],['dark',Moon,'Dark Mode'],['system',Monitor,'System Auto']] as const).map(([id,Icon,l])=><button key={id} aria-pressed={(draft.theme||'system')===id} onClick={()=>set({theme:id})}><Icon size={15}/>{l}</button>)}</div>
   <div className="sub-h">Enterprise colour palette &amp; sidebar highlight</div>
   <div className="palettes" role="radiogroup" aria-label="Colour palette">{palettes.map(p=>{const on=paletteId(draft.palette)===p.id;return <button key={p.id} role="radio" aria-checked={on} aria-pressed={on} className="pal" onClick={()=>set({palette:p.id})}><span className="sq" style={{background:p.chrome}}/><span className="bars"><i style={{width:44,background:`linear-gradient(110deg,${p.navStart},${p.navEnd})`}}/><i style={{width:16,background:p.primary}}/><i style={{width:12,background:p.secondary}}/></span>{on?<Check size={15} className="ok"/>:<span/>}<b>{p.label}</b><small>{p.navStart} → {p.navEnd}</small></button>})}</div>

   <h3><span><LayoutPanelLeft size={15}/>Navigation & layout</span></h3>
   <div className="setting"><div><b>Sidebar initial state</b><small>Keep the navigation rail collapsed for wider data grids</small></div><button className="switch" role="switch" aria-checked={!!draft.sidebarCollapsed} aria-label="Start with sidebar collapsed" onClick={()=>set({sidebarCollapsed:!draft.sidebarCollapsed})}/></div>
   <div className="setting"><div><b>Default landing workspace on sign-in</b><small>Workspace opened after you sign in</small></div><select value={draft.workspace||''} onChange={e=>set({workspace:e.target.value||undefined})} aria-label="Default landing workspace"><option value="">Automatic (My Workspace when available)</option>{workspaces.map(w=><option key={w.id} value={w.id}>{w.label}</option>)}</select></div>

   <h3><span><Table2 size={15}/>Enterprise datagrid display</span></h3>
   <div className="setting"><div><b>Row padding & density</b></div><div className="mode" role="group" aria-label="Row density" style={{minWidth:280}}>{(['compact','comfortable'] as const).map(d=><button key={d} aria-pressed={(draft.density||'compact')===d} onClick={()=>set({density:d})}>{d==='compact'?'Compact (6px)':'Comfortable (12px)'}</button>)}</div></div>
   <div className="setting"><div><b>Default records per page</b></div><select value={draft.pageSize||25} onChange={e=>set({pageSize:Number(e.target.value) as GlobalPrefs['pageSize']})} aria-label="Records per page">{[10,25,50,100].map(n=><option key={n} value={n}>{n} rows per page{n===25?' (Recommended)':''}</option>)}</select></div>
   <div className="setting"><div><b>Highlight attendance exceptions</b><small>Subtle rose highlight on rows with missing or unpaired punches</small></div><button className="switch" role="switch" aria-checked={draft.highlightExceptions!==false} aria-label="Highlight attendance exceptions" onClick={()=>set({highlightExceptions:draft.highlightExceptions===false})}/></div>

   <h3><span><Hash size={15}/>Regional number formatting</span></h3>
   <div className="setting"><div><b>Number grouping</b></div><select value={draft.numberFormat||'indian'} onChange={e=>set({numberFormat:e.target.value as GlobalPrefs['numberFormat']})} aria-label="Number grouping"><option value="indian">Indian scale (Lakhs & Crores: 1,23,456)</option><option value="international">International (123,456)</option></select></div>
   <div style={{textAlign:'center',marginTop:12}}><button className="link" onClick={resetGrid}><RotateCcw size={13}/>Reset grid density, paging and saved grid searches</button></div>
  </div>
 </Dialog>;
}
