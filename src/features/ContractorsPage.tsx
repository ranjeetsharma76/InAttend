import {Building2,ClipboardCheck,Download,HardHat,Plus,Users} from 'lucide-react';
import {useMemo,useState,type FormEvent} from 'react';
import {api,apiText} from '../api';
import {notifyToast} from '../components/Toast';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,PageHeader,Panel,Pill,Tabs,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {triggerFileDownload} from '../lib/money';

type Site={id:string;code:string;name:string};
type Vendor={id:string;code:string;name:string;license_number:string|null;contact_name:string|null;contact_phone:string|null;contact_email:string|null;site_id:string|null;site_name:string|null;status:string;active_workers:number};
type Worker={id:string;vendor_id:string;vendor_name:string;vendor_code:string;gate_pass_number:string;display_name:string;skill_category:string;daily_rate:number;site_id:string|null;site_name:string|null;valid_until:string|null;status:string};
type MusterRow={id:string;work_date:string;worker_id:string;gate_pass_number:string;worker_name:string;skill_category:string;vendor_name:string;vendor_code:string;site_name:string|null;in_time:string|null;out_time:string|null;hours_worked:number;status:string;daily_rate:number;estimated_cost:number;notes:string|null};

export function ContractorsPage(){
  const {can}=useApp();
  const canWrite=can('attendance.write')||can('people.write');
  const today=new Date().toISOString().slice(0,10);
  const [tab,setTab]=useState('muster');
  const [from,setFrom]=useState(today);
  const [to,setTo]=useState(today);
  const [vendorFilter,setVendorFilter]=useState('');

  const sites=useData(()=>api<Site[]>('/org/sites').catch(()=>[]),[]);
  const vendors=useData(()=>api<Vendor[]>('/contractors/vendors'),[]);
  const workers=useData(()=>api<Worker[]>(`/contractors/workers${vendorFilter?`?vendorId=${vendorFilter}`:''}`),[vendorFilter]);
  const muster=useData(()=>api<MusterRow[]>(`/contractors/muster?from=${from}&to=${to}${vendorFilter?`&vendorId=${vendorFilter}`:''}`),[from,to,vendorFilter]);

  const [vendorDlg,setVendorDlg]=useState(false);
  const [workerDlg,setWorkerDlg]=useState(false);
  const [musterDlg,setMusterDlg]=useState(false);
  const [busy,setBusy]=useState(false);
  const [exporting,setExporting]=useState(false);
  const [err,setErr]=useState('');

  const totalCost=useMemo(()=>(muster.data||[]).reduce((s,r)=>s+Number(r.estimated_cost||0),0),[muster.data]);
  const presentCount=useMemo(()=>(muster.data||[]).filter(r=>r.status==='Present'||r.status==='Half Day').length,[muster.data]);
  const activeWorkers=useMemo(()=>(workers.data||[]).filter(w=>w.status==='Active').length,[workers.data]);

  async function saveVendor(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setBusy(true);setErr('');
    const f=Object.fromEntries(new FormData(e.currentTarget));
    try{
      await api('/contractors/vendors',{method:'POST',body:JSON.stringify({
        code:String(f.code||''),name:String(f.name||''),licenseNumber:String(f.licenseNumber||''),
        contactName:String(f.contactName||''),contactPhone:String(f.contactPhone||''),contactEmail:String(f.contactEmail||''),
        siteId:f.siteId?String(f.siteId):null
      })});
      setVendorDlg(false);
      notifyToast('Contractor vendor added.','ok');
      await vendors.reload();
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  async function saveWorker(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setBusy(true);setErr('');
    const f=Object.fromEntries(new FormData(e.currentTarget));
    try{
      await api('/contractors/workers',{method:'POST',body:JSON.stringify({
        vendorId:String(f.vendorId||''),gatePassNumber:String(f.gatePassNumber||''),displayName:String(f.displayName||''),
        skillCategory:String(f.skillCategory||'Skilled'),dailyRate:Number(f.dailyRate||0),
        siteId:f.siteId?String(f.siteId):null,validUntil:String(f.validUntil||'')
      })});
      setWorkerDlg(false);
      notifyToast('Contractor worker & gate pass registered.','ok');
      await Promise.all([workers.reload(),vendors.reload()]);
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  async function saveMuster(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setBusy(true);setErr('');
    const f=Object.fromEntries(new FormData(e.currentTarget));
    try{
      await api('/contractors/muster',{method:'POST',body:JSON.stringify({
        workerId:String(f.workerId||''),workDate:String(f.workDate||today),
        inTime:String(f.inTime||'09:00'),outTime:String(f.outTime||'17:30'),
        hoursWorked:Number(f.hoursWorked||8),status:String(f.status||'Present'),notes:String(f.notes||'')
      })});
      setMusterDlg(false);
      notifyToast('Contractor muster entry saved.','ok');
      await muster.reload();
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  async function toggleWorker(w:Worker){
    try{
      await api(`/contractors/workers/${w.id}`,{method:'PATCH',body:JSON.stringify({status:w.status==='Active'?'Inactive':'Active'})});
      notifyToast(`Gate pass ${w.gate_pass_number} marked ${w.status==='Active'?'Inactive':'Active'}.`,'info');
      await Promise.all([workers.reload(),vendors.reload()]);
    }catch(ex){notifyToast((ex as Error).message,'bad')}
  }

  async function exportMusterCsv(){
    setExporting(true);
    try{
      const q=new URLSearchParams({from,to});
      if(vendorFilter)q.set('vendorId',vendorFilter);
      const csv=await apiText(`/contractors/muster.csv?${q.toString()}`);
      triggerFileDownload(csv,`contractor-muster-${from}-to-${to}.csv`,'text/csv;charset=utf-8');
      notifyToast('Exported contractor muster roll to CSV.','ok');
    }catch(ex){
      notifyToast((ex as Error).message,'bad');
    }finally{
      setExporting(false);
    }
  }

  return <>
    <PageHeader
      title="Contract Workforce & Muster Roll"
      tag="Third-party labour"
      sub="Track labour agencies, contractor gate passes, daily muster rolls, and estimated contractor payouts completely separate from permanent payroll."
      actions={<div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        <button type="button" className="button" disabled={exporting} onClick={()=>void exportMusterCsv()}><Download size={14}/>{exporting?'Exporting…':'Export Muster CSV'}</button>
        {canWrite&&<button type="button" className="button primary" onClick={()=>{setErr('');setMusterDlg(true)}}><Plus size={14}/>Log Muster</button>}
      </div>}
    />

    <Kpis label="Contract workforce metrics" items={[
      {label:'Active vendors',value:(vendors.data||[]).length,tone:'neutral',sub:'Registered labour agencies',icon:Building2},
      {label:'Active gate passes',value:activeWorkers,tone:'accent',sub:`${(workers.data||[]).length} total workers`,icon:HardHat},
      {label:'Muster entries',value:presentCount,tone:'ok',sub:`${from} to ${to}`,icon:ClipboardCheck},
      {label:'Est. vendor payout',value:`₹${Math.round(totalCost).toLocaleString('en-IN')}`,tone:'info',sub:'Separate from payroll',icon:Users},
    ]}/>

    <Tabs label="Contract workforce sections" value={tab} onChange={setTab} items={[
      {id:'muster',label:'Daily Muster Roll'},
      {id:'workers',label:'Workers & Gate Passes'},
      {id:'vendors',label:'Labour Vendors'},
    ]}/>

    {tab==='muster'&&<Panel
      title="Daily contractor muster roll"
      sub="Filter by date range or contractor agency to review gate attendance and export billing muster."
      actions={<div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
        <input type="date" value={from} onChange={e=>setFrom(e.target.value)} aria-label="From date" style={{width:142}}/>
        <input type="date" value={to} onChange={e=>setTo(e.target.value)} aria-label="To date" style={{width:142}}/>
        <select value={vendorFilter} onChange={e=>setVendorFilter(e.target.value)} aria-label="Filter vendor" style={{width:180}}>
          <option value="">All vendors</option>
          {(vendors.data||[]).map(v=><option key={v.id} value={v.id}>{v.code} · {v.name}</option>)}
        </select>
      </div>}
    >
      {muster.error?<ErrorState error={muster.error} retry={muster.reload}/>:
        <DataGrid
          label="Contractor muster roll"
          loading={muster.loading}
          rows={muster.data||[]}
          rowKey={r=>r.id}
          empty="No contractor muster entries for this date range. Click Log Muster to record daily contractor attendance."
          columns={[
            {id:'date',label:'Date',render:r=><span className="mono">{r.work_date}</span>},
            {id:'worker',label:'Worker & Gate Pass',render:r=><div><strong>{r.worker_name}</strong><small className="mono" style={{display:'block'}}>{r.gate_pass_number} · {r.skill_category}</small></div>},
            {id:'vendor',label:'Vendor',render:r=><span>{r.vendor_name}</span>},
            {id:'times',label:'In / Out',render:r=><span className="mono">{r.in_time||'—'} – {r.out_time||'—'} ({r.hours_worked}h)</span>},
            {id:'status',label:'Status',render:r=><Pill tone={r.status==='Present'?'ok':r.status==='Half Day'?'warn':'bad'}>{r.status}</Pill>},
            {id:'cost',label:'Est. Payout',render:r=><span className="mono">₹{r.estimated_cost.toLocaleString('en-IN')}</span>},
          ]}
        />}
    </Panel>}

    {tab==='workers'&&<Panel
      title="Contractor workers & gate passes"
      sub="Manage active gate pass validity, skill categories, and daily vendor rates."
      actions={canWrite?<button type="button" className="button primary sm" onClick={()=>{setErr('');setWorkerDlg(true)}}><Plus size={13}/>Add Worker</button>:undefined}
    >
      {workers.error?<ErrorState error={workers.error} retry={workers.reload}/>:
        <DataGrid
          label="Contractor workers"
          loading={workers.loading}
          rows={workers.data||[]}
          rowKey={r=>r.id}
          empty="No contractor workers registered yet. Add a vendor first, then issue worker gate passes."
          columns={[
            {id:'gp',label:'Gate Pass',render:r=><span className="mono">{r.gate_pass_number}</span>},
            {id:'name',label:'Worker',render:r=><div><strong>{r.display_name}</strong><small className="muted" style={{display:'block'}}>{r.skill_category}</small></div>},
            {id:'vendor',label:'Vendor',render:r=><span>{r.vendor_name}</span>},
            {id:'site',label:'Site',render:r=><span>{r.site_name||'All sites'}</span>},
            {id:'rate',label:'Daily Rate',render:r=><span className="mono">₹{r.daily_rate.toLocaleString('en-IN')}</span>},
            {id:'valid',label:'Pass Valid Until',render:r=><span className="mono">{r.valid_until||'Open'}</span>},
            {id:'status',label:'Status',render:r=><div style={{display:'flex',alignItems:'center',gap:8}}><Pill tone={r.status==='Active'?'ok':'neutral'}>{r.status}</Pill>{canWrite&&<button type="button" className="button sm ghost" onClick={()=>void toggleWorker(r)}>{r.status==='Active'?'Revoke':'Activate'}</button>}</div>},
          ]}
        />}
    </Panel>}

    {tab==='vendors'&&<Panel
      title="Registered labour vendors"
      sub="Third-party agencies supplying shop-floor, housekeeping, security, or plant contract staff."
      actions={canWrite?<button type="button" className="button primary sm" onClick={()=>{setErr('');setVendorDlg(true)}}><Plus size={13}/>Add Vendor</button>:undefined}
    >
      {vendors.error?<ErrorState error={vendors.error} retry={vendors.reload}/>:
        <DataGrid
          label="Contractor vendors"
          loading={vendors.loading}
          rows={vendors.data||[]}
          rowKey={r=>r.id}
          empty="No labour contractors registered yet."
          columns={[
            {id:'code',label:'Code',render:r=><span className="mono">{r.code}</span>},
            {id:'name',label:'Vendor Name',render:r=><strong>{r.name}</strong>},
            {id:'lic',label:'CLRA / License No.',render:r=><span className="mono">{r.license_number||'—'}</span>},
            {id:'contact',label:'Contact',render:r=><span>{[r.contact_name,r.contact_phone].filter(Boolean).join(' · ')||'—'}</span>},
            {id:'site',label:'Primary Site',render:r=><span>{r.site_name||'All sites'}</span>},
            {id:'workers',label:'Active Workers',render:r=><span className="mono">{r.active_workers}</span>},
          ]}
        />}
    </Panel>}

    <Dialog open={vendorDlg} onClose={()=>setVendorDlg(false)} title="Register labour vendor" footer={<><button type="button" className="button" onClick={()=>setVendorDlg(false)}>Cancel</button><button type="submit" form="add-vendor-form" className="button primary" disabled={busy}>{busy?'Saving…':'Save vendor'}</button></>}>
      <form id="add-vendor-form" onSubmit={saveVendor} className="stack">
        <div className="sub-grid-2">
          <label>Vendor code<input name="code" required maxLength={40} placeholder="e.g. VND-APEX"/></label>
          <label>Vendor name<input name="name" required maxLength={160} placeholder="e.g. Apex Industrial Staffing"/></label>
        </div>
        <div className="sub-grid-2">
          <label>CLRA / License number<input name="licenseNumber" maxLength={80} placeholder="CLRA/KA/2026/041"/></label>
          <label>Primary site
            <select name="siteId">
              <option value="">All sites</option>
              {(sites.data||[]).map(s=><option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
            </select>
          </label>
        </div>
        <div className="sub-grid-2">
          <label>Contact person<input name="contactName" maxLength={120}/></label>
          <label>Phone<input name="contactPhone" maxLength={40}/></label>
        </div>
        <label>Contact email<input name="contactEmail" type="email" maxLength={160}/></label>
        {err&&<div className="alert error">{err}</div>}
      </form>
    </Dialog>

    <Dialog open={workerDlg} onClose={()=>setWorkerDlg(false)} title="Add contractor worker & gate pass" footer={<><button type="button" className="button" onClick={()=>setWorkerDlg(false)}>Cancel</button><button type="submit" form="add-worker-form" className="button primary" disabled={busy||!(vendors.data||[]).length}>{busy?'Saving…':'Register worker'}</button></>}>
      <form id="add-worker-form" onSubmit={saveWorker} className="stack">
        {!(vendors.data||[]).length&&<div className="alert warn" role="note">No labour vendors registered yet. Add a vendor in the Labour Vendors tab before issuing worker gate passes.</div>}
        <div className="sub-grid-2">
          <label>Vendor
            <select name="vendorId" required>
              <option value="">Select vendor…</option>
              {(vendors.data||[]).map(v=><option key={v.id} value={v.id}>{v.code} · {v.name}</option>)}
            </select>
          </label>
          <label>Gate pass number<input name="gatePassNumber" required maxLength={40} placeholder="GP-2026-001"/></label>
        </div>
        <div className="sub-grid-2">
          <label>Worker full name<input name="displayName" required maxLength={160}/></label>
          <label>Skill category
            <select name="skillCategory" defaultValue="Skilled">
              <option value="Unskilled">Unskilled</option>
              <option value="Semi-Skilled">Semi-Skilled</option>
              <option value="Skilled">Skilled</option>
              <option value="Highly Skilled">Highly Skilled</option>
              <option value="Supervisor">Supervisor</option>
            </select>
          </label>
        </div>
        <div className="sub-grid-2">
          <label>Daily rate (INR)<input name="dailyRate" type="number" min="0" step="10" defaultValue="750"/></label>
          <label>Pass valid until<input name="validUntil" type="date"/></label>
        </div>
        <label>Assigned site
          <select name="siteId">
            <option value="">Default site</option>
            {(sites.data||[]).map(s=><option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
          </select>
        </label>
        {err&&<div className="alert error">{err}</div>}
      </form>
    </Dialog>

    <Dialog open={musterDlg} onClose={()=>setMusterDlg(false)} title="Log contractor muster attendance" footer={<><button type="button" className="button" onClick={()=>setMusterDlg(false)}>Cancel</button><button type="submit" form="add-muster-form" className="button primary" disabled={busy||activeWorkers===0}>{busy?'Saving…':'Save entry'}</button></>}>
      <form id="add-muster-form" onSubmit={saveMuster} className="stack">
        {activeWorkers===0&&<div className="alert warn" role="note">No active contractor workers with gate passes found. Register a worker in the Workers &amp; Gate Passes tab first.</div>}
        <div className="sub-grid-2">
          <label>Contractor worker
            <select name="workerId" required>
              <option value="">Select worker…</option>
              {(workers.data||[]).filter(w=>w.status==='Active').map(w=><option key={w.id} value={w.id}>{w.gate_pass_number} · {w.display_name} ({w.vendor_code})</option>)}
            </select>
          </label>
          <label>Work date<input name="workDate" type="date" required defaultValue={today}/></label>
        </div>
        <div className="sub-grid-2">
          <label>Gate In<input name="inTime" type="time" defaultValue="09:00"/></label>
          <label>Gate Out<input name="outTime" type="time" defaultValue="17:30"/></label>
        </div>
        <div className="sub-grid-2">
          <label>Hours worked<input name="hoursWorked" type="number" min="0" max="24" step="0.5" defaultValue="8"/></label>
          <label>Status
            <select name="status" defaultValue="Present">
              <option value="Present">Present</option>
              <option value="Half Day">Half Day</option>
              <option value="Absent">Absent</option>
            </select>
          </label>
        </div>
        <label>Supervisor notes<input name="notes" maxLength={300} placeholder="Optional shift or gate remark"/></label>
        {err&&<div className="alert error">{err}</div>}
      </form>
    </Dialog>
  </>;
}
