import {CheckCircle2,RefreshCw,ShieldCheck} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Loading,Panel,Pill,useData} from '../components/ui';
import {dateTime} from '../lib/time';

type Policy={enabled:boolean;state:string};
type SiteStatus={siteId:string;siteName:string;eligibleCount:number;excludedCount:number;signoffId:string|null;signedAt:string|null;signedBy:string|null;reviewNote:string|null;current:boolean};
type Status={enabled:boolean;state:string;isLatest:boolean;isFresh:boolean;sites:SiteStatus[]};

export function PayrollSiteSignoffs({draftId,versionId,company,canClose,permittedSites=null}:{draftId:string;versionId:string;company:boolean;canClose:boolean;permittedSites?:string[]|null}){
  const [error,setError]=useState(''),[message,setMessage]=useState(''),[signSite,setSignSite]=useState<SiteStatus|null>(null),[note,setNote]=useState(''),[certify,setCertify]=useState(false),[excluded,setExcluded]=useState(false),[withdraw,setWithdraw]=useState<SiteStatus|null>(null),[withdrawReason,setWithdrawReason]=useState(''),[enableOpen,setEnableOpen]=useState(false),[busy,setBusy]=useState(false);
  const policy=useData(()=>api<Policy>(`/payroll/drafts/${draftId}/site-signoff-policy`),[draftId]);
  const details=useData(()=>versionId?api<Status>(`/payroll/drafts/${draftId}/site-signoffs?versionId=${encodeURIComponent(versionId)}`):Promise.resolve(null),[draftId,versionId]);

  async function refresh(){await Promise.all([policy.reload(),details.reload()])}
  async function enable(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget,reason=new FormData(form).get('reason');
    setBusy(true);setError('');setMessage('');
    try{await api(`/payroll/drafts/${draftId}/site-signoffs/require`,{method:'POST',body:JSON.stringify({reason})});form.reset();setEnableOpen(false);await refresh();setMessage('Site sign-offs are now required before final company seal.')}
    catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  async function sign(e:FormEvent){
    e.preventDefault();if(!signSite)return;
    setBusy(true);setError('');setMessage('');
    try{await api(`/payroll/drafts/${draftId}/site-signoffs`,{method:'POST',body:JSON.stringify({siteId:signSite.siteId,versionId,reason:note,certify,acknowledgeExcluded:excluded})});setSignSite(null);setNote('');setCertify(false);setExcluded(false);await details.reload();setMessage(`Site sign-off recorded for ${signSite.siteName}.`)}
    catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  async function withdrawSignoff(){
    if(!withdraw?.signoffId)return;setBusy(true);setError('');
    try{await api(`/payroll/site-signoffs/${withdraw.signoffId}/withdraw`,{method:'POST',body:JSON.stringify({reason:withdrawReason})});setWithdraw(null);setWithdrawReason('');await details.reload();setMessage('Site sign-off withdrawn.')}
    catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }

  const ready=policy.data?.enabled&&details.data?.state==='Closing'&&details.data.isLatest&&details.data.isFresh;
  const canSign=(id:string)=>canClose&&(!permittedSites||permittedSites.includes(id));

  return <Panel
    title="Site reconciliation sign-offs"
    sub="Each site reviewer confirms their site’s eligible employee counts on the latest saved calculation."
    actions={<span className="inline-actions">
      {versionId&&<button className="button sm" onClick={()=>void details.reload()}><RefreshCw size={13}/>Refresh</button>}
      {company&&canClose&&!policy.data?.enabled&&policy.data?.state==='Closing'&&<button className="button sm primary" onClick={()=>{setError('');setEnableOpen(true)}}><ShieldCheck size={13}/>Require site sign-offs</button>}
    </span>}
  >
    {error&&!signSite&&!withdraw&&!enableOpen&&<div className="panel-body"><div className="alert error" role="alert">{error}</div></div>}
    {message&&<div className="panel-body"><div className="alert" role="status">{message}</div></div>}

    {policy.loading?<Loading/>:policy.error?<ErrorState error={policy.error} retry={policy.reload}/>:<>
      <div className="panel-body" style={{paddingBottom:versionId?8:16}}>
        <div style={{display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}}>
          <Pill tone={policy.data?.enabled?'info':'neutral'}>{policy.data?.enabled?'Required for seal':'Optional'}</Pill>
          <span className="muted" style={{fontSize:12.5}}>{policy.data?.enabled?'Every active site must sign the latest calculation version before locking the period.':'Site sign-offs are optional for this month. You can enable them during Closing.'}</span>
        </div>
        {!versionId&&<p className="muted" style={{margin:'10px 0 0',fontSize:12.5}}>Save a calculation version in Step 3 to view site-level sign-off status.</p>}
        {details.data&&details.data.state==='Closing'&&(!details.data.isLatest||!details.data.isFresh)&&<div className="alert warn" style={{marginTop:10}}>Calculation is stale — save a fresh calculation version in Step 3 before signing.</div>}
      </div>

      {versionId&&(details.loading?<Loading/>:details.error?<ErrorState error={details.error} retry={details.reload}/>:details.data&&
        <DataGrid label="Site sign-offs" rows={details.data.sites} rowKey={s=>s.siteId} empty="No active sites in this period." columns={[
          {id:'site',label:'Site',render:s=><strong>{s.siteName}</strong>},
          {id:'eligible',label:'Eligible',render:s=><span className="mono">{s.eligibleCount}</span>},
          {id:'excluded',label:'Excluded',render:s=><span className="mono">{s.excludedCount}</span>},
          {id:'status',label:'Status',render:s=><Pill tone={s.current?'ok':'warn'}>{s.current?'Signed':s.signoffId?'Stale':'Pending'}</Pill>},
          {id:'signer',label:'Reviewed by',render:s=>s.signedBy?<>{s.signedBy}<small className="mono">{s.signedAt?dateTime(s.signedAt):''}</small></>:'—'},
          {id:'note',label:'Note',render:s=>s.reviewNote||'—'},
          {id:'action',label:'',render:s=>{
            if(canSign(s.siteId)&&ready&&!s.signoffId)return <button className="button sm primary" onClick={()=>{setError('');setNote('');setCertify(false);setExcluded(false);setSignSite(s)}}><CheckCircle2 size={13}/>Sign off</button>;
            if(canSign(s.siteId)&&details.data?.state==='Closing'&&details.data.isLatest&&s.signoffId)return <button className="button sm" onClick={()=>{setError('');setWithdrawReason('');setWithdraw(s)}}>Withdraw</button>;
            return '—';
          }}
        ]}/>)}
    </>}

    <Dialog
      open={enableOpen}
      onClose={()=>setEnableOpen(false)}
      title="Require site sign-offs"
      sub="Once enabled for this payroll month, every active site must sign off before final seal."
      footer={<>
        <button type="button" className="button" onClick={()=>setEnableOpen(false)}>Cancel</button>
        <button className="button primary" form="req-site-signoff" disabled={busy}>{busy?'Enabling…':'Enable requirement'}</button>
      </>}
    >
      <form id="req-site-signoff" onSubmit={e=>void enable(e)}>
        <div className="form-section" style={{marginBottom:0}}>
          <h4>Governance reason</h4>
          <label>Reason<input name="reason" required maxLength={500} placeholder="e.g. Multi-site audit requirement"/></label>
        </div>
        {error&&<div className="alert error" role="alert">{error}</div>}
      </form>
    </Dialog>

    <Dialog
      open={!!signSite}
      wide
      onClose={()=>setSignSite(null)}
      title={`Sign off · ${signSite?.siteName||''}`}
      sub={signSite?`${signSite.eligibleCount} eligible · ${signSite.excludedCount} excluded for company review`:''}
      footer={<>
        <button type="button" className="button" onClick={()=>setSignSite(null)}>Cancel</button>
        <button className="button primary" form="sign-site-form" disabled={busy}>{busy?'Recording…':'Record site sign-off'}</button>
      </>}
    >
      <form id="sign-site-form" onSubmit={e=>void sign(e)}>
        <div className="form-section">
          <h4>Review summary</h4>
          <label>Review note<input required maxLength={500} value={note} onChange={e=>setNote(e.target.value)} placeholder="Verified attendance and overtime for site"/></label>
        </div>
        <div className="form-section" style={{marginBottom:0}}>
          <h4>Mandatory attestation</h4>
          <label className="chk-inline"><input type="checkbox" checked={certify} onChange={e=>setCertify(e.target.checked)} required/>I reviewed this site’s eligible employee records in the saved calculation.</label>
          <label className="chk-inline" style={{marginBottom:0}}><input type="checkbox" checked={excluded} onChange={e=>setExcluded(e.target.checked)} required/>I understand excluded employees require company-level review.</label>
        </div>
        {error&&<div className="alert error" role="alert">{error}</div>}
      </form>
    </Dialog>

    <Dialog open={!!withdraw} onClose={()=>{setWithdraw(null);setWithdrawReason('');setError('')}} title="Withdraw site sign-off" sub={`A fresh review will be required for ${withdraw?.siteName||'this site'} before sealing.`} footer={<><button type="button" className="button" onClick={()=>setWithdraw(null)}>Cancel</button><button type="button" className="button danger" disabled={busy||!withdrawReason.trim()} onClick={()=>void withdrawSignoff()}>Withdraw sign-off</button></>}>
      <div className="form-section" style={{marginBottom:0}}>
        <h4>Withdrawal justification</h4>
        <label>Reason<textarea required maxLength={500} value={withdrawReason} onChange={e=>setWithdrawReason(e.target.value)}/></label>
      </div>
      {error&&<div className="alert error" role="alert">{error}</div>}
    </Dialog>
  </Panel>;
}
