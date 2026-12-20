import {Check,Hash,LayoutPanelLeft,Monitor,Moon,Palette,RefreshCw,Save,ShieldCheck,Sun,Table2} from 'lucide-react';
import {useEffect,useState} from 'react';
import {api} from '../api';
import {type CompanyBranding} from '../components/brand/CompanyBrandMark';
import {CompanyLogoControl} from '../pages/CompanyLogoControl';
import {PageHeader,Panel,Pill,Tabs} from '../components/ui';
import {ActiveSessionsPanel} from './ActiveSessionsPanel';
import {SecurityPolicyPanel} from './SecurityGovernance';
import {notifyToast} from '../components/Toast';
import {useApp} from '../lib/context';
import {paletteId,palettes} from '../lib/palettes';
import {applyAppearance,builtInDefaults,type GlobalPrefs} from '../lib/prefs';
import {go} from '../lib/router';

export function SecurityAccessPage({params}:{params?:URLSearchParams}){
  const paramSection=params?.get('section')==='sessions'?'sessions':'policy';
  const [tab,setTab]=useState<'policy'|'sessions'>(paramSection);
  useEffect(()=>{if(params?.get('section'))setTab(paramSection)},[params,paramSection]);
  return <>
    <PageHeader
      title="Security & access controls"
      tag="System Administration"
      sub="Enforce organization-wide 2FA (TOTP) policies, configure trusted IP / CIDR allowlists, and inspect or revoke active user sessions."
    />
    <Tabs label="Security & access sections" value={tab} onChange={v=>{const next=v as 'policy'|'sessions';setTab(next);go('system','security',next==='policy'?undefined:{section:next},true);}} items={[
      {id:'policy',label:'2FA Policy & IP Allowlist',icon:ShieldCheck},
      {id:'sessions',label:'Active Sessions',icon:Monitor},
    ]}/>
    {tab==='policy'?<SecurityPolicyPanel/>:<ActiveSessionsPanel/>}
  </>;
}

export function OrgDefaultsPage({orgDefaults,onOrgSaved}:{orgDefaults:GlobalPrefs;onOrgSaved:(p:GlobalPrefs)=>void}){
  const {can,companyBranding,reloadIdentity}=useApp();
  const canEdit=can('company.configure')||can('access.admins');
  const [draft,setDraft]=useState<GlobalPrefs>({...builtInDefaults,...orgDefaults,palette:paletteId(orgDefaults.palette)});
  const [branding,setBranding]=useState<CompanyBranding>(companyBranding||{logoDataUrl:null,whiteLabel:false});
  const [brandBusy,setBrandBusy]=useState(false);
  const [saving,setSaving]=useState(false);
  const [msg,setMsg]=useState('');
  const [err,setErr]=useState('');

  useEffect(()=>{
    setDraft({...builtInDefaults,...orgDefaults,palette:paletteId(orgDefaults.palette)});
  },[orgDefaults]);

  useEffect(()=>{
    if(companyBranding)setBranding(companyBranding);
  },[companyBranding]);

  useEffect(()=>{
    api<{branding?:CompanyBranding}>('/org/settings').then(r=>{
      if(r?.branding)setBranding(r.branding);
    }).catch(()=>{});
  },[]);

  async function saveBranding(patch:{logoDataUrl?:string|null;whiteLabel?:boolean}){
    setBrandBusy(true);setErr('');setMsg('');
    try{
      const res=await api<{branding:CompanyBranding}>('/org/settings/branding',{method:'PUT',body:JSON.stringify(patch)});
      setBranding(res.branding);
      reloadIdentity();
      setMsg('Organization branding updated.');
      notifyToast('Organization branding updated.','ok');
    }catch(e){
      const m=(e as Error).message||'Failed to update organization branding.';
      setErr(m);
      notifyToast(m,'bad');
    }finally{setBrandBusy(false)}
  }

  const set=(patch:Partial<GlobalPrefs>)=>{
    setMsg('');setErr('');
    const next={...draft,...patch};
    setDraft(next);
    applyAppearance(next);
  };

  async function saveOrgDefaults(){
    setSaving(true);setErr('');setMsg('');
    try{
      const body={
        theme:draft.theme,
        palette:draft.palette,
        density:draft.density,
        pageSize:draft.pageSize,
        numberFormat:draft.numberFormat,
        highlightExceptions:draft.highlightExceptions,
        sidebarCollapsed:draft.sidebarCollapsed,
      };
      await api('/org/settings/appearance',{method:'PUT',body:JSON.stringify(body)});
      onOrgSaved(body);
      setMsg('Organization appearance & grid defaults saved. All users without personal overrides will inherit these defaults.');
    }catch(e){setErr((e as Error).message)}finally{setSaving(false)}
  }

  function resetToBuiltIn(){
    set({...builtInDefaults});
  }

  return <>
    <PageHeader
      title="Branding & workspace defaults"
      tag="System Administration"
      sub="Configure default colour palette, light/dark mode, grid density, page size, and regional number formatting for everyone in the organization."
      actions={canEdit&&<>
        <button type="button" className="button" onClick={resetToBuiltIn}><RefreshCw size={14}/>Built-in Defaults</button>
        <button type="button" className="button primary" disabled={saving} onClick={()=>void saveOrgDefaults()}><Save size={14}/>{saving?'Saving…':'Save Org Defaults'}</button>
      </>}
    />

    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}

    <div className="stack">
      <Panel
        title="Client company logo & white-label mode"
        sub="Displayed in the top navigation entity pill, sign-in portal, and printed payslips."
        actions={<Pill tone={branding.whiteLabel?'accent':'neutral'}>{branding.whiteLabel?'White-label enabled':'Standard co-branded'}</Pill>}
      >
        <div className="panel-body prefs" style={{padding:'16px 20px'}}>
          <CompanyLogoControl/>
          <div className="setting" style={{marginTop:14}}>
            <div><b>White-label attribution mode</b><small>Hides “Powered by inAttend” credit on your sign-in portal and automated emails</small></div>
            <button type="button" className="switch" role="switch" disabled={!canEdit||brandBusy} aria-checked={Boolean(branding.whiteLabel)} onClick={()=>void saveBranding({whiteLabel:!branding.whiteLabel})}/>
          </div>
        </div>
      </Panel>
      <Panel
        title="Default theme & colour palette"
        sub="Users can still override their own theme from the top-bar preferences dialog."
        actions={<Pill tone="info"><Palette size={12}/>Live preview active</Pill>}
      >
        <div className="panel-body prefs" style={{padding:'16px 20px'}}>
          <div className="sub-h">Appearance mode</div>
          <div className="mode" role="group" aria-label="Default appearance mode">
            {([['light',Sun,'Light Mode'],['dark',Moon,'Dark Mode'],['system',Monitor,'System Auto']] as const).map(([id,Icon,l])=>
              <button key={id} type="button" disabled={!canEdit} aria-pressed={(draft.theme||'system')===id} onClick={()=>set({theme:id})}><Icon size={15}/>{l}</button>
            )}
          </div>
          <div className="sub-h" style={{marginTop:14}}>Enterprise colour palette</div>
          <div className="palettes" role="radiogroup" aria-label="Default colour palette">
            {palettes.map(p=>{
              const on=paletteId(draft.palette)===p.id;
              return <button key={p.id} type="button" disabled={!canEdit} role="radio" aria-checked={on} aria-pressed={on} className="pal" onClick={()=>set({palette:p.id})}>
                <span className="sq" style={{background:p.chrome}}/>
                <span className="bars"><i style={{width:44,background:`linear-gradient(110deg,${p.navStart},${p.navEnd})`}}/><i style={{width:16,background:p.primary}}/><i style={{width:12,background:p.secondary}}/></span>
                {on?<Check size={15} className="ok"/>:<span/>}
                <b>{p.label}</b>
                <small>{p.navStart} → {p.navEnd}</small>
              </button>;
            })}
          </div>
        </div>
      </Panel>

      <div className="grid g-2">
        <Panel title="Navigation & datagrid defaults" sub="Controls initial sidebar layout and table readability across workspaces.">
          <div className="panel-body prefs">
            <h3 style={{marginTop:0}}><span><LayoutPanelLeft size={15}/>Navigation</span></h3>
            <div className="setting">
              <div><b>Start with sidebar collapsed</b><small>Maximizes horizontal space for wide attendance &amp; payroll tables</small></div>
              <button type="button" className="switch" role="switch" disabled={!canEdit} aria-checked={!!draft.sidebarCollapsed} onClick={()=>set({sidebarCollapsed:!draft.sidebarCollapsed})}/>
            </div>
            <h3><span><Table2 size={15}/>Datagrid density</span></h3>
            <div className="setting">
              <div><b>Row padding</b></div>
              <div className="mode" role="group" style={{minWidth:240}}>
                {(['compact','comfortable'] as const).map(d=><button key={d} type="button" disabled={!canEdit} aria-pressed={(draft.density||'compact')===d} onClick={()=>set({density:d})}>{d==='compact'?'Compact':'Comfortable'}</button>)}
              </div>
            </div>
            <div className="setting">
              <div><b>Default records per page</b></div>
              <select disabled={!canEdit} value={draft.pageSize||25} onChange={e=>set({pageSize:Number(e.target.value) as GlobalPrefs['pageSize']})}>
                {[10,25,50,100].map(n=><option key={n} value={n}>{n} rows per page</option>)}
              </select>
            </div>
            <div className="setting">
              <div><b>Highlight attendance exceptions</b><small>Subtle rose tint on incomplete punch rows</small></div>
              <button type="button" className="switch" role="switch" disabled={!canEdit} aria-checked={draft.highlightExceptions!==false} onClick={()=>set({highlightExceptions:draft.highlightExceptions===false})}/>
            </div>
          </div>
        </Panel>

        <Panel title="Regional formatting" sub="Standardizes currency and numeric grouping across payroll & reports.">
          <div className="panel-body prefs">
            <h3 style={{marginTop:0}}><span><Hash size={15}/>Number grouping</span></h3>
            <div className="setting">
              <div><b>Number format</b><small>Applies to KPI cards, salary sheets, and reports</small></div>
              <select disabled={!canEdit} value={draft.numberFormat||'indian'} onChange={e=>set({numberFormat:e.target.value as GlobalPrefs['numberFormat']})}>
                <option value="indian">Indian scale (Lakhs &amp; Crores: 1,23,456)</option>
                <option value="international">International (123,456)</option>
              </select>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  </>;
}
