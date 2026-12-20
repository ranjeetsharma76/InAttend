import {SiteWeeklyOffs} from './SiteWeeklyOffs';
import {StarterImport} from './StarterImport';
import {useEffect,useState} from 'react';
import {api} from '../../api';
import {go} from '../../lib/router';
import {Panel} from '../../components/ui';
import {InAttendLogo} from '../../components/brand/InAttendLogo';

type Draft={companyName:string;timeZone:string;currency:string;siteName:string;latitude:string;longitude:string;radius:string;accuracy:string;weeklyOffDays:number[];enableQr:boolean;shiftPreset:'office'|'factory'|'field';ownerEmail:string;ownerPhone:string};
type State={currentStep:number;rowVersion:number;isCompleted?:boolean;draft:Draft};
const titles=['Company & defaults','Site & capture','Shift & digest','Employee import'];

export function SetupDraft(){
 const [open,setOpen]=useState(false),[state,setState]=useState<State|null>(null),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{if(open&&!state)void api<State>('/onboarding/state').then(setState).catch(e=>setError((e as Error).message))},[open,state]);
 function change(patch:Partial<Draft>){setState(s=>s&&({...s,draft:{...s.draft,...patch}}));setMessage('')}
 async function enableQr(){if(!state)return;setBusy(true);setError('');try{await api('/onboarding/enable-qr',{method:'POST',body:JSON.stringify({rowVersion:state.rowVersion})});setMessage('QR kiosk enabled for this company.')}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 async function complete(){if(!state)return;setBusy(true);setError('');try{const r=await api<{rowVersion:number;isCompleted:boolean}>('/onboarding/complete',{method:'POST',body:JSON.stringify({rowVersion:state.rowVersion})});setState({...state,...r});setMessage('Setup completed.');}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 async function applySite(){if(!state)return;setBusy(true);setError('');try{const r=await api<{rowVersion:number;shiftCode:string}>('/onboarding/apply-site-shift',{method:'POST',body:JSON.stringify({rowVersion:state.rowVersion})});setState({...state,rowVersion:r.rowVersion});setMessage('Site and shift '+r.shiftCode+' created. Assign employees to the shift in Rosters.')}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 async function applyCompany(){if(!state)return;setBusy(true);setError('');try{const r=await api<{notice:string}>('/onboarding/apply-company',{method:'POST',body:JSON.stringify({rowVersion:state.rowVersion})});setMessage('Company name and currency applied. '+r.notice)}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 async function save(step:number){if(!state||busy)return;setBusy(true);setError('');setMessage('');try{const r=await api<{rowVersion:number}>('/onboarding/state',{method:'PUT',body:JSON.stringify({currentStep:step,rowVersion:state.rowVersion,draft:state.draft})});setState({...state,currentStep:step,rowVersion:r.rowVersion});setMessage('Draft saved. Settings have not been applied.')}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 return <Panel title="Hardware-free setup draft" sub="Plan a first-day attendance setup and return to it later." actions={<button type="button" className="button" onClick={()=>setOpen(!open)}>{open?'Close':'Open setup draft'}</button>}>
 {open&&<div className="panel-body"><InAttendLogo variant="full-light"/><SiteWeeklyOffs/>
  <div className="note">Save your choices as a draft. You can apply the saved company name and currency; site, capture, shifts and employee import are configured separately.</div>
  {error&&<div role="alert" className="alert error">{error} <button type="button" onClick={()=>{setState(null);setError('')}}>Reload</button></div>}
  {message&&<div role="status" className="alert">{message}</div>}
  {state&&<>
   <h3>Step {state.currentStep} of 4 · {titles[state.currentStep-1]}</h3>
   {state.currentStep===1&&<div className="grid g-3">
    <label>Company name<input value={state.draft.companyName} onChange={e=>change({companyName:e.target.value})}/></label>
    <label>Time zone<input value={state.draft.timeZone} onChange={e=>change({timeZone:e.target.value})}/></label>
    <label>Currency<input value={state.draft.currency} onChange={e=>change({currency:e.target.value})}/></label>
    <p>Save the draft before applying company details. Existing site, shift and module settings are unchanged.</p><button type="button" className="button" disabled={busy||state.rowVersion===0} onClick={()=>void applyCompany()}>Apply saved company details</button>
   </div>}
   {state.currentStep===2&&<div className="grid g-3">
    <label>Primary site<input value={state.draft.siteName} onChange={e=>change({siteName:e.target.value})}/></label>
    <label>Latitude<input inputMode="decimal" value={state.draft.latitude} onChange={e=>change({latitude:e.target.value})}/></label>
    <label>Longitude<input inputMode="decimal" value={state.draft.longitude} onChange={e=>change({longitude:e.target.value})}/></label>
    <label>Geofence radius (m)<input inputMode="numeric" value={state.draft.radius} onChange={e=>change({radius:e.target.value})}/></label>
    <label>Maximum GPS accuracy (m)<input inputMode="numeric" value={state.draft.accuracy} onChange={e=>change({accuracy:e.target.value})}/></label>
    <label><input type="checkbox" checked={state.draft.enableQr} onChange={e=>change({enableQr:e.target.checked})}/> Plan optional QR kiosk</label>{state.draft.enableQr&&<button type="button" className="button" disabled={busy||!state.rowVersion} onClick={()=>void enableQr()}>Enable saved QR choice</button>}
   </div>}
   {state.currentStep===3&&<div className="grid g-3">
    <label>Shift preset<select value={state.draft.shiftPreset} onChange={e=>change({shiftPreset:e.target.value as Draft['shiftPreset']})}><option value="office">General Office · 09:30–18:30</option><option value="factory">Factory · 08:00–16:30</option><option value="field">Field / Retail · single punch</option></select></label>
    <fieldset><legend>Weekly offs for imported shifts</legend>{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((day,i)=><label key={day}><input type="checkbox" checked={state.draft.weeklyOffDays.includes(i)} onChange={e=>change({weeklyOffDays:e.target.checked?[...state.draft.weeklyOffDays,i]:state.draft.weeklyOffDays.filter(x=>x!==i)})}/>{day} </label>)}</fieldset>
    <label>Owner email<input type="email" value={state.draft.ownerEmail} onChange={e=>change({ownerEmail:e.target.value})}/></label>
    <label>Owner phone (E.164)<input type="tel" value={state.draft.ownerPhone} onChange={e=>change({ownerPhone:e.target.value})}/></label>
   </div>}
   {state.currentStep===4&&<><StarterImport/><button type="button" className="button primary" disabled={busy||!!state.isCompleted} onClick={()=>void complete()}>{state.isCompleted?'Setup completed':'Complete setup'}</button><p>For additional fields and historical imports, use the full import wizard.</p><button type="button" className="button" onClick={()=>go('system','imports')}>Open employee import</button></>}
   <div className="toolbar">{state.currentStep===3&&<button type="button" className="button" disabled={busy||state.rowVersion===0} onClick={()=>void applySite()}>Create saved site and shift</button>}<button type="button" className="button" disabled={busy||state.currentStep===1} onClick={()=>void save(state.currentStep-1)}>Previous</button><button type="button" className="button" disabled={busy} onClick={()=>void save(state.currentStep)}>Save draft</button><button type="button" className="button primary" disabled={busy||state.currentStep===4} onClick={()=>void save(state.currentStep+1)}>Save &amp; next</button></div>
  </>}
 </div>}
 </Panel>;
}

