import {Check,Plus,X} from 'lucide-react';
import {useCallback,useEffect,useState,type FormEvent} from 'react';
import {api} from '../api';
import {Dialog,Panel,Pill,statusTone,useData} from '../components/ui';

type Holiday={id:string;name:string;holiday_date:string;category:string;site_id?:string|null;site_name?:string|null;request_id?:string|null;status?:string|null;decision_reason?:string|null;display_name?:string};
type Site={id:string;name:string;status:string};

export function OptionalHolidays({mode}:{mode:'admin'|'self'|'manager'}){
  const [data,setData]=useState<Holiday[]>([]);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [decide,setDecide]=useState<{h:Holiday;decision:'Approved'|'Rejected'}|null>(null);
  const [reason,setReason]=useState('');
  const [addOpen,setAddOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [page,setPage]=useState(1);
  const [paging,setPaging]=useState({total:0,totalPages:0,hasMore:false});

  const sites=useData(()=>mode==='admin'?api<Site[]>('/org/sites').catch(()=>[] as Site[]):Promise.resolve([] as Site[]),[mode]);
  const path=mode==='admin'?'/optional-holidays':mode==='manager'?'/team/holidays':'/self/holidays';
  const refresh=useCallback(async()=>{if(mode==='manager'){const result=await api<{items:Holiday[];total:number;totalPages:number;hasMore:boolean}>(`${path}/paged?page=${page}&pageSize=25`);setData(result.items);setPaging(result)}else setData(await api<Holiday[]>(path))},[path,page,mode]);
  useEffect(()=>{refresh().catch(e=>setError((e as Error).message))},[refresh]);

  async function run(fn:()=>Promise<unknown>,success:string){
    setBusy(true);setError('');setMessage('');
    try{await fn();await refresh();setMessage(success);setDecide(null);setReason('');setAddOpen(false)}
    catch(e){setError((e as Error).message)}
    finally{setBusy(false)}
  }

  function add(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const fd=new FormData(e.currentTarget);
    const payload:Record<string,unknown>={
      date:String(fd.get('date')),
      name:String(fd.get('name')),
      category:String(fd.get('category'))
    };
    const siteId=String(fd.get('siteId')||'');
    if(siteId)payload.siteId=siteId;
    void run(()=>api(path,{method:'POST',body:JSON.stringify(payload)}),'Optional/restricted holiday added.');
  }

  return <>
    {error&&!decide&&!addOpen&&<div className="alert error" role="alert">{error}</div>}
    {message&&<div className="alert" role="status">{message}</div>}
    <Panel
      title={mode==='manager'?'Optional & restricted holiday requests':'Optional and restricted holidays'}
      sub={mode==='admin'?'Configure company-wide or site-specific optional/restricted holidays that employees can request individually.':mode==='self'?'Showing holidays eligible for your site. Request approval before taking an optional holiday.':'Review optional and restricted holiday requests from your direct reports.'}
      actions={mode==='admin'&&<button className="button primary sm" onClick={()=>{setError('');setAddOpen(true)}}><Plus size={14}/>Add holiday</button>}
    >
      <div className="table-scroll" role="region" aria-label="Optional holidays" tabIndex={0}>
        <table>
          <thead>
            <tr>
              {mode==='manager'&&<th>Employee</th>}
              <th>Holiday</th>
              <th>Date</th>
              <th>Type</th>
              {mode==='admin'&&<th>Site scope</th>}
              {mode!=='admin'&&<th>Status</th>}
              {mode!=='admin'&&<th/>}
            </tr>
          </thead>
          <tbody>
            {data.map(h=><tr key={h.id}>
              {mode==='manager'&&<td><strong>{h.display_name}</strong></td>}
              <td><strong>{h.name}</strong></td>
              <td className="mono">{h.holiday_date}</td>
              <td><Pill tone={h.category==='restricted'?'violet':'info'}>{h.category}</Pill></td>
              {mode==='admin'&&<td>{h.site_name||'All sites'}</td>}
              {mode!=='admin'&&<td>{h.status?<Pill tone={statusTone(h.status)}>{h.status}</Pill>:<span className="muted">Not requested</span>}{h.decision_reason&&<small>{h.decision_reason}</small>}</td>}
              {mode!=='admin'&&<td>
                {mode==='self'&&!h.request_id&&<button className="button sm primary" disabled={busy} onClick={()=>void run(()=>api(`/self/holidays/${h.id}/request`,{method:'POST'}),'Holiday request submitted.')}>Request</button>}
                {mode==='manager'&&h.status==='Pending'&&<span className="inline-actions">
                  <button className="button sm primary" onClick={()=>{setError('');setReason('');setDecide({h,decision:'Approved'})}}><Check size={13}/>Approve</button>
                  <button className="button sm danger" onClick={()=>{setError('');setReason('');setDecide({h,decision:'Rejected'})}}><X size={13}/>Reject</button>
                </span>}
              </td>}
            </tr>)}
            {!data.length&&<tr><td className="empty" colSpan={6}>No optional or restricted holidays configured.</td></tr>}
          </tbody>
        </table>
      </div>
      {mode==='manager'&&<div className="inline-actions"><button className="button sm" disabled={page<=1} onClick={()=>setPage(page-1)}>Previous</button><span>Page {page} of {Math.max(1,paging.totalPages)} · {paging.total} requests</span><button className="button sm" disabled={!paging.hasMore} onClick={()=>setPage(page+1)}>Next</button></div>}
    </Panel>

    <Dialog wide open={addOpen} onClose={()=>setAddOpen(false)} title="Add optional or restricted holiday" sub="Employees can request eligible optional or restricted holidays for manager approval." footer={<>
      <button type="button" className="button" onClick={()=>setAddOpen(false)}>Cancel</button>
      <button className="button primary" form="opt-hol-form" disabled={busy}>{busy?'Saving…':'Add holiday'}</button>
    </>}>
      <form id="opt-hol-form" onSubmit={add}>
        <div className="form-section">
          <h4>Holiday details</h4>
          <div className="sub-grid-2">
            <label>Holiday date<input name="date" type="date" required/></label>
            <label>Category<select name="category"><option value="optional">Optional holiday</option><option value="restricted">Restricted holiday</option></select></label>
          </div>
          <label>Holiday name<input name="name" required maxLength={150} placeholder="e.g. Karnataka Rajyotsava"/></label>
        </div>
        <div className="form-section">
          <h4>Location eligibility</h4>
          <label>Site scope (optional)
            <select name="siteId" defaultValue="">
              <option value="">All sites (company-wide)</option>
              {(sites.data||[]).filter(s=>s.status==='Active').map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </div>
        {error&&<div className="alert error" role="alert">{error}</div>}
      </form>
    </Dialog>

    <Dialog open={!!decide} onClose={()=>setDecide(null)} title={`${decide?.decision==='Approved'?'Approve':'Reject'} holiday request`} sub={decide?`${decide.h.display_name} · ${decide.h.name} (${decide.h.holiday_date})`:''} footer={<>
      <button className="button" onClick={()=>setDecide(null)}>Cancel</button>
      <button className={`button ${decide?.decision==='Approved'?'primary':'danger'}`} disabled={busy||!reason.trim()} onClick={()=>decide&&void run(()=>api(`/team/holidays/${decide.h.id}/decision`,{method:'POST',body:JSON.stringify({decision:decide.decision,reason:reason.trim()})}),`Holiday request ${decide.decision.toLowerCase()}.`)}>{busy?'Saving…':decide?.decision==='Approved'?'Approve':'Reject'}</button>
    </>}>
      <label>Decision reason<textarea value={reason} onChange={e=>setReason(e.target.value)} required maxLength={500}/></label>
      {error&&<div className="alert error" role="alert">{error}</div>}
    </Dialog>
  </>;
}
