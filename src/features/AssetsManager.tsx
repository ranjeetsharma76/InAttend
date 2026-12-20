import {AlertTriangle,ArrowRightLeft,CheckCircle2,Edit3,History,Package,Plus,RefreshCw,RotateCcw,Search,ShieldAlert,Trash2,UserCheck} from 'lucide-react';
import {useEffect,useMemo,useState,type FormEvent} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,PageHeader,Panel,Pill,useData} from '../components/ui';
import {useApp} from '../lib/context';
import {fmtMoney} from '../lib/money';
import {dateTime,shortDate} from '../lib/time';
import {EmployeeOptionSelect} from '../components/EmployeeOptionSelect';

type Asset={
  id:string;
  asset_tag:string;
  category:string;
  name:string;
  serial_number:string|null;
  purchase_date:string|null;
  purchase_value:number;
  condition_status?:string;
  status:'Available'|'Assigned'|'Maintenance'|'Retired';
  assigned_employee_id:string|null;
  assigned_employee_name?:string|null;
  employee_number?:string|null;
  employee_status?:string|null;
  assigned_at:string|null;
  notes:string|null;
  created_at?:string;
};

type AssetsResponse={
  categories:string[];
  summary:{total:number;assigned:number;available:number;maintenanceOrRetired:number;exitClearancePending:number;totalValue:number};
  items:Asset[];
};

type AssetEvent={
  id:string;
  event_type:string;
  condition_status:string|null;
  employee_name:string|null;
  employee_number:string|null;
  actor_name:string|null;
  note:string|null;
  occurred_at:string;
};


const DEFAULT_CATEGORIES=['Laptop','Desktop / Monitor','ID Card','Mobile / SIM','Site Badge / Key','Headset / Accessory','Vehicle / Equipment','Other'] as const;

const statusTone=(s:string)=>s==='Available'?'ok':s==='Assigned'?'info':s==='Maintenance'?'warn':s==='Retired'?'neutral':'bad';

function normalizeAssetStatus(raw:string|null):'all'|'Available'|'Assigned'|'exit_pending'{
  if(raw==='Available'||raw==='Assigned'||raw==='exit_pending')return raw;
  return 'all';
}

export function AssetsManagerPage({params}:{params?:URLSearchParams}){
  const {can}=useApp();
  const canEdit=can('people.write')||can('org.write');

  const assetsRes=useData(()=>api<AssetsResponse>('/assets'),[]);

  const [search,setSearch]=useState(()=>params?.get('q')||'');
  const [statusFilter,setStatusFilter]=useState<'all'|'Available'|'Assigned'|'exit_pending'>(()=>normalizeAssetStatus(params?.get('status')||null));
  const paramQ=params?.get('q')??'';
  const paramStatus=params?.get('status')??null;
  useEffect(()=>{
    if(paramQ)setSearch(paramQ);
    if(paramStatus!==null)setStatusFilter(normalizeAssetStatus(paramStatus));
  },[paramQ,paramStatus]);
  const [createOpen,setCreateOpen]=useState(false);
  const [editTarget,setEditTarget]=useState<Asset|null>(null);
  const [delTarget,setDelTarget]=useState<Asset|null>(null);
  const [assignTarget,setAssignTarget]=useState<Asset|null>(null);
  const [returnTarget,setReturnTarget]=useState<Asset|null>(null);
  const [historyTarget,setHistoryTarget]=useState<Asset|null>(null);
  const [historyRows,setHistoryRows]=useState<AssetEvent[]>([]);
  const [historyLoading,setHistoryLoading]=useState(false);
  const [busy,setBusy]=useState(false);
  const [msg,setMsg]=useState('');
  const [err,setErr]=useState('');

  const list=assetsRes.data?.items||[];
  const categories=assetsRes.data?.categories?.length?assetsRes.data.categories:[...DEFAULT_CATEGORIES];

  const exitPending=useMemo(()=>list.filter(a=>a.status==='Assigned'&&a.employee_status&&a.employee_status!=='Active'),[list]);

  const filtered=useMemo(()=>{
    const q=search.trim().toLowerCase();
    return list.filter(a=>{
      if(statusFilter==='exit_pending'&&!(a.status==='Assigned'&&a.employee_status&&a.employee_status!=='Active'))return false;
      if(statusFilter!=='all'&&statusFilter!=='exit_pending'&&a.status!==statusFilter)return false;
      if(!q)return true;
      return `${a.asset_tag} ${a.name} ${a.category} ${a.serial_number||''} ${a.assigned_employee_name||''} ${a.employee_number||''}`.toLowerCase().includes(q);
    });
  },[list,search,statusFilter]);

  async function createAsset(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setBusy(true);setErr('');setMsg('');
    const fd=new FormData(e.currentTarget);
    try{
      await api('/assets',{
        method:'POST',
        body:JSON.stringify({
          assetTag:String(fd.get('assetTag')||'').trim().toUpperCase(),
          category:String(fd.get('category')||'Laptop'),
          name:String(fd.get('name')||'').trim(),
          serialNumber:String(fd.get('serialNumber')||'').trim()||undefined,
          purchaseDate:String(fd.get('purchaseDate')||'')||null,
          purchaseValue:Number(fd.get('purchaseValue')||0),
          conditionStatus:'Good',
          notes:String(fd.get('notes')||'').trim()||undefined,
        }),
      });
      setCreateOpen(false);
      await assetsRes.reload();
      setMsg('Asset registered in inventory.');
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  async function updateAsset(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!editTarget)return;
    setBusy(true);setErr('');setMsg('');
    const fd=new FormData(e.currentTarget);
    const payload:Record<string,unknown>={
      assetTag:String(fd.get('assetTag')||'').trim().toUpperCase(),
      category:String(fd.get('category')||editTarget.category),
      name:String(fd.get('name')||'').trim(),
      serialNumber:String(fd.get('serialNumber')||'').trim()||null,
      purchaseDate:String(fd.get('purchaseDate')||'')||null,
      purchaseValue:Number(fd.get('purchaseValue')||0),
      conditionStatus:String(fd.get('conditionStatus')||editTarget.condition_status||'Good'),
      notes:String(fd.get('notes')||'').trim()||null,
    };
    if(editTarget.status!=='Assigned'){
      payload.status=String(fd.get('status')||editTarget.status);
    }
    try{
      await api(`/assets/${editTarget.id}`,{method:'PATCH',body:JSON.stringify(payload)});
      setEditTarget(null);
      await assetsRes.reload();
      setMsg('Asset details updated.');
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  async function confirmDeleteAsset(){
    if(!delTarget)return;
    setBusy(true);setErr('');setMsg('');
    try{
      await api(`/assets/${delTarget.id}`,{method:'DELETE'});
      setMsg(`Deleted asset ${delTarget.asset_tag} (${delTarget.name}).`);
      setDelTarget(null);
      await assetsRes.reload();
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  async function assignAsset(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!assignTarget)return;
    setBusy(true);setErr('');setMsg('');
    const fd=new FormData(e.currentTarget);
    try{
      await api(`/assets/${assignTarget.id}/assign`,{
        method:'POST',
        body:JSON.stringify({
          employeeId:String(fd.get('employeeId')||''),
          note:String(fd.get('note')||'').trim()||undefined,
        }),
      });
      setAssignTarget(null);
      await assetsRes.reload();
      setMsg(`Assigned ${assignTarget.asset_tag} to employee.`);
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  async function returnAsset(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!returnTarget)return;
    setBusy(true);setErr('');setMsg('');
    const fd=new FormData(e.currentTarget);
    try{
      await api(`/assets/${returnTarget.id}/return`,{
        method:'POST',
        body:JSON.stringify({
          returnCondition:String(fd.get('returnCondition')||'Good'),
          nextStatus:String(fd.get('nextStatus')||'Available'),
          note:String(fd.get('note')||'').trim()||undefined,
        }),
      });
      setReturnTarget(null);
      await assetsRes.reload();
      setMsg(`Recorded return & clearance for ${returnTarget.asset_tag}.`);
    }catch(ex){setErr((ex as Error).message)}finally{setBusy(false)}
  }

  async function openHistory(asset:Asset){
    setHistoryTarget(asset);setHistoryLoading(true);setHistoryRows([]);
    try{
      setHistoryRows(await api<AssetEvent[]>(`/assets/${asset.id}/events`));
    }catch(ex){setErr((ex as Error).message)}finally{setHistoryLoading(false)}
  }

  const availableCount=list.filter(a=>a.status==='Available').length;
  const assignedCount=list.filter(a=>a.status==='Assigned').length;
  const totalValue=list.reduce((s,a)=>s+Number(a.purchase_value||0),0);

  return <>
    <PageHeader
      title="IT & physical assets"
      tag="Onboarding & Exit Clearance"
      sub="Track laptops, SIMs, ID cards, and site badges across employee onboarding and exit. Unreturned assets automatically block Full & Final (F&F) Settlement approval."
      actions={<>
        <button type="button" className="button" onClick={()=>void assetsRes.reload()}><RefreshCw size={14}/>Refresh</button>
        {canEdit&&<button type="button" className="button primary" onClick={()=>{setErr('');setCreateOpen(true)}}><Plus size={14}/>Register Asset</button>}
      </>}
    />

    {err&&!createOpen&&!editTarget&&!delTarget&&!assignTarget&&!returnTarget&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}
    {exitPending.length>0&&<div className="alert warn" role="status" style={{display:'flex',alignItems:'center',gap:8}}>
      <ShieldAlert size={15}/>
      <span><strong>{exitPending.length} asset(s)</strong> are still assigned to separated employees and will block F&amp;F Settlement approval until returned.</span>
    </div>}

    <Kpis label="Asset inventory overview" items={[
      {label:'Total assets',value:list.length,sub:`Book value ${fmtMoney(totalValue,'INR')}`,tone:'neutral',icon:Package},
      {label:'Assigned to staff',value:assignedCount,sub:'Active custody',tone:'info',icon:UserCheck,onClick:()=>setStatusFilter('Assigned')},
      {label:'Available stock',value:availableCount,sub:'Ready for onboarding',tone:'ok',icon:CheckCircle2,onClick:()=>setStatusFilter('Available')},
      {label:'Exit clearance pending',value:exitPending.length,sub:exitPending.length?'Blocks F&F approval':'All exits cleared',tone:exitPending.length?'bad':'ok',icon:AlertTriangle,onClick:exitPending.length?()=>setStatusFilter('exit_pending'):undefined},
    ]}/>

    <Panel title="Asset register" sub="Every assignment and return is recorded in an immutable custody timeline.">
      <div className="toolbar">
        <div className="search">
          <Search size={14}/>
          <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search tag, device name, serial, or employee…"/>
        </div>
        <div className="seg-filter" role="group" aria-label="Filter assets">
          <button type="button" className={statusFilter==='all'?'active':''} onClick={()=>setStatusFilter('all')}>All ({list.length})</button>
          <button type="button" className={statusFilter==='Assigned'?'active':''} onClick={()=>setStatusFilter('Assigned')}>Assigned ({assignedCount})</button>
          <button type="button" className={statusFilter==='Available'?'active':''} onClick={()=>setStatusFilter('Available')}>Available ({availableCount})</button>
          {exitPending.length>0&&<button type="button" className={statusFilter==='exit_pending'?'active':''} onClick={()=>setStatusFilter('exit_pending')}>Exit Pending ({exitPending.length})</button>}
        </div>
        <span className="count">{filtered.length} shown</span>
      </div>

      {assetsRes.loading?<Loading/>:assetsRes.error?<ErrorState error={assetsRes.error} retry={assetsRes.reload}/>:
        <DataGrid
          label="Company IT and physical assets"
          rows={filtered}
          rowKey={a=>a.id}
          empty="No assets found. Click Register Asset to add laptops, ID cards, or site badges."
          columns={[
            {id:'tag',label:'Asset Tag',render:a=><><strong><span className="code">{a.asset_tag}</span></strong><small>{a.category}</small></>},
            {id:'name',label:'Asset & Serial',render:a=><><strong>{a.name}</strong><small className="mono">{a.serial_number||'No serial recorded'}</small></>},
            {id:'val',label:'Value',render:a=><span className="mono">{a.purchase_value?fmtMoney(a.purchase_value,'INR'):'—'}</span>},
            {id:'cust',label:'Custodian',render:a=>a.assigned_employee_name
              ?<><strong style={{display:'block'}}>{a.assigned_employee_name}</strong><small className="mono">{a.employee_number}{a.employee_status&&a.employee_status!=='Active'?` · ${a.employee_status}`:''}</small></>
              :<span className="muted">Unassigned (In stock)</span>},
            {id:'st',label:'Status',render:a=><span className="inline-actions" style={{gap:5}}>
              <Pill tone={statusTone(a.status)}>{a.status}</Pill>
              {a.status==='Assigned'&&a.employee_status&&a.employee_status!=='Active'&&<Pill tone="bad">F&amp;F Hold</Pill>}
            </span>},
            {id:'act',label:'Actions',render:a=><span className="inline-actions">
              {canEdit&&a.status==='Available'&&<button type="button" className="button sm primary" onClick={()=>{setErr('');setAssignTarget(a)}}><ArrowRightLeft size={12}/>Assign</button>}
              {canEdit&&a.status==='Assigned'&&<button type="button" className="button sm" onClick={()=>{setErr('');setReturnTarget(a)}}><RotateCcw size={12}/>Return</button>}
              {canEdit&&<button type="button" className="button sm" onClick={()=>{setErr('');setEditTarget(a)}} title="Edit asset details"><Edit3 size={12}/>Edit</button>}
              {canEdit&&a.status!=='Assigned'&&<button type="button" className="button sm danger" onClick={()=>{setErr('');setDelTarget(a)}} title="Delete asset"><Trash2 size={12}/></button>}
              <button type="button" className="button sm" onClick={()=>void openHistory(a)} title="View custody history"><History size={12}/></button>
            </span>},
          ]}
        />}
    </Panel>

    <Dialog open={createOpen} onClose={()=>setCreateOpen(false)} title="Register IT / physical asset" sub="Add equipment to inventory for employee onboarding and exit tracking." footer={<>
      <button type="button" className="button" onClick={()=>setCreateOpen(false)}>Cancel</button>
      <button className="button primary" form="create-asset-form" disabled={busy}>{busy?'Saving…':'Register asset'}</button>
    </>}>
      <form id="create-asset-form" onSubmit={createAsset}>
        <div className="sub-grid-2">
          <label>Asset Tag<input name="assetTag" required maxLength={48} placeholder="e.g. LAP-2026-014"/></label>
          <label>Category
            <select name="category" defaultValue="Laptop">
              {categories.map(c=><option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>
        <label>Asset Name / Model<input name="name" required maxLength={160} placeholder="e.g. Dell Latitude 5440 (16GB/512GB)"/></label>
        <div className="sub-grid-3">
          <label>Serial / IMEI<input name="serialNumber" maxLength={100} placeholder="Optional"/></label>
          <label>Purchase Date<input type="date" name="purchaseDate"/></label>
          <label>Purchase Value (₹)<input type="number" name="purchaseValue" min={0} step="0.01" defaultValue="0"/></label>
        </div>
        <label>Condition / handover notes<input name="notes" maxLength={400} placeholder="e.g. Brand new with 65W USB-C charger"/></label>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>
    </Dialog>

    <Dialog open={!!editTarget} onClose={()=>{setEditTarget(null);setErr('')}} title={`Edit asset · ${editTarget?.asset_tag||''}`} sub="Update equipment tag, model, serial number, valuation, or inventory status." footer={<>
      <button type="button" className="button" onClick={()=>{setEditTarget(null);setErr('')}}>Cancel</button>
      <button className="button primary" form="edit-asset-form" disabled={busy}>{busy?'Saving…':'Save changes'}</button>
    </>}>
      {editTarget&&<form id="edit-asset-form" key={editTarget.id} onSubmit={updateAsset}>
        <div className="sub-grid-2">
          <label>Asset Tag<input name="assetTag" required maxLength={48} defaultValue={editTarget.asset_tag}/></label>
          <label>Category
            <select name="category" defaultValue={editTarget.category}>
              {categories.map(c=><option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>
        <label>Asset Name / Model<input name="name" required maxLength={160} defaultValue={editTarget.name}/></label>
        <div className="sub-grid-3">
          <label>Serial / IMEI<input name="serialNumber" maxLength={100} defaultValue={editTarget.serial_number||''}/></label>
          <label>Purchase Date<input type="date" name="purchaseDate" defaultValue={editTarget.purchase_date||''}/></label>
          <label>Purchase Value (₹)<input type="number" name="purchaseValue" min={0} step="0.01" defaultValue={String(editTarget.purchase_value??0)}/></label>
        </div>
        <div className="sub-grid-2">
          <label>Condition
            <select name="conditionStatus" defaultValue={editTarget.condition_status||'Good'}>
              <option value="New">New</option>
              <option value="Good">Good</option>
              <option value="Fair">Fair</option>
              <option value="Damaged">Damaged</option>
              <option value="Lost">Lost</option>
            </select>
          </label>
          {editTarget.status!=='Assigned'&&<label>Inventory status
            <select name="status" defaultValue={editTarget.status}>
              <option value="Available">Available</option>
              <option value="Maintenance">Maintenance</option>
              <option value="Retired">Retired</option>
            </select>
          </label>}
        </div>
        <label>Notes<input name="notes" maxLength={400} defaultValue={editTarget.notes||''}/></label>
        {err&&<div className="alert error" role="alert">{err}</div>}
      </form>}
    </Dialog>

    <Dialog open={!!delTarget} onClose={()=>{setDelTarget(null);setErr('')}} title="Delete asset" sub={delTarget?`Permanently remove "${delTarget.name}" (${delTarget.asset_tag}) from inventory?`:''} footer={<>
      <button type="button" className="button" onClick={()=>{setDelTarget(null);setErr('')}}>Cancel</button>
      <button type="button" className="button danger" disabled={busy} onClick={()=>void confirmDeleteAsset()}><Trash2 size={13}/>{busy?'Deleting…':'Delete permanently'}</button>
    </>}>
      {err&&<div className="alert error" role="alert">{err}</div>}
      {!err&&<p className="muted" style={{margin:0,fontSize:13}}>This deletes the unassigned asset record and its history log.</p>}
    </Dialog>

    <Dialog open={!!assignTarget} onClose={()=>setAssignTarget(null)} title={`Assign ${assignTarget?.asset_tag||''}`} sub={assignTarget?`${assignTarget.name} (${assignTarget.category})`:''} footer={<>
      <button type="button" className="button" onClick={()=>setAssignTarget(null)}>Cancel</button>
      <button className="button primary" form="assign-asset-form" disabled={busy}>{busy?'Assigning…':'Confirm assignment'}</button>
    </>}>
      <form id="assign-asset-form" onSubmit={assignAsset}>
        <div><span>Assign to active employee</span><EmployeeOptionSelect name="employeeId"/></div>
        <label>Handover condition / accessories note<input name="note" maxLength={400} placeholder="e.g. Issued with charger and carrying sleeve"/></label>
      </form>
    </Dialog>

    <Dialog open={!!returnTarget} onClose={()=>setReturnTarget(null)} title={`Record return · ${returnTarget?.asset_tag||''}`} sub={returnTarget?`Returning from ${returnTarget.assigned_employee_name||'employee'}`:''} footer={<>
      <button type="button" className="button" onClick={()=>setReturnTarget(null)}>Cancel</button>
      <button className="button primary" form="return-asset-form" disabled={busy}>{busy?'Recording…':'Confirm return & clear'}</button>
    </>}>
      <form id="return-asset-form" onSubmit={returnAsset}>
        <div className="sub-grid-2">
          <label>Returned condition
            <select name="returnCondition" defaultValue="Good">
              <option value="Good">Good</option>
              <option value="Fair">Fair</option>
              <option value="Damaged">Damaged</option>
              <option value="Lost">Lost</option>
            </select>
          </label>
          <label>Post-return inventory status
            <select name="nextStatus" defaultValue="Available">
              <option value="Available">Available (Ready for re-issue)</option>
              <option value="Maintenance">Maintenance (Needs repair)</option>
              <option value="Retired">Retired / Decommissioned</option>
            </select>
          </label>
        </div>
        <label>Inspection &amp; clearance note<input name="note" required maxLength={400} placeholder="e.g. Laptop and charger returned intact, exit clearance approved"/></label>
      </form>
    </Dialog>

    <Dialog wide open={!!historyTarget} onClose={()=>setHistoryTarget(null)} title={`Custody history · ${historyTarget?.asset_tag||''}`} sub={historyTarget?.name||''} footer={<button type="button" className="button primary" onClick={()=>setHistoryTarget(null)}>Close</button>}>
      {historyLoading?<Loading/>:
        <DataGrid
          label="Asset custody events"
          rows={historyRows}
          rowKey={ev=>ev.id}
          empty="No custody events recorded."
          columns={[
            {id:'at',label:'When',render:ev=><span className="mono">{dateTime(ev.occurred_at)}</span>},
            {id:'act',label:'Action',render:ev=><Pill tone={ev.event_type==='Assigned'?'info':ev.event_type==='Returned'?'ok':'neutral'}>{ev.event_type}</Pill>},
            {id:'emp',label:'Employee',render:ev=>ev.employee_name?`${ev.employee_name} (${ev.employee_number})`:'—'},
            {id:'by',label:'Recorded by',render:ev=>ev.actor_name||'—'},
            {id:'note',label:'Note',render:ev=>ev.note||'—'},
          ]}
        />}
    </Dialog>
  </>;
}

export function MyAssignedAssetsPanel(){
  const res=useData(()=>api<Asset[]>('/self/assets').catch(()=>[] as Asset[]),[]);
  const items=res.data||[];
  return <Panel title="My assigned IT & physical assets" sub="Company equipment currently in your custody. Return all items during exit clearance.">
    {res.loading?<Loading rows={2}/>:items.length===0
      ?<div className="panel-body muted" style={{fontSize:13}}>No company assets are currently assigned to you.</div>
      :<div className="table-scroll">
        <table>
          <thead><tr><th>Asset Tag</th><th>Category</th><th>Equipment</th><th>Serial</th><th>Issued on</th></tr></thead>
          <tbody>
            {items.map(a=><tr key={a.id}>
              <td><span className="code">{a.asset_tag}</span></td>
              <td><Pill tone="info">{a.category}</Pill></td>
              <td><strong>{a.name}</strong>{a.notes&&<small style={{display:'block'}} className="muted">{a.notes}</small>}</td>
              <td className="mono">{a.serial_number||'—'}</td>
              <td className="mono">{a.assigned_at?shortDate(a.assigned_at.slice(0,10)):'—'}</td>
            </tr>)}
          </tbody>
        </table>
      </div>}
  </Panel>;
}
