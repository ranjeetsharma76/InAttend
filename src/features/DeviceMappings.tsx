import {Link2,Search,Wand2} from 'lucide-react';
import {useEffect,useMemo,useState,type FormEvent} from 'react';
import {api} from '../api';
import {DataGrid,Panel} from '../components/ui';

type Device={id:string;code:string;name:string;site_id?:string|null};
type Employee={id:string;display_name:string;employee_number:string;site_id?:string|null;site_name?:string|null};
type Mapping={device_employee_code:string;display_name:string;employee_id:string};

export function DeviceMappings({devices,employees,initialDeviceId}:{devices:Device[];employees:Employee[];initialDeviceId?:string}){
  const [device,setDevice]=useState(()=>initialDeviceId||devices[0]?.id||'');
  const [rows,setRows]=useState<Mapping[]>([]);
  const [q,setQ]=useState('');
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [autoBusy,setAutoBusy]=useState(false);

  async function loadMappings(id:string){
    if(!id){setRows([]);return;}
    try{setRows(await api<Mapping[]>(`/devices/${id}/mappings`))}
    catch(e){setError((e as Error).message)}
  }

  useEffect(()=>{
    if(initialDeviceId&&devices.some(d=>d.id===initialDeviceId)){
      setDevice(initialDeviceId);
      void loadMappings(initialDeviceId);
    }else if(!device&&devices.length){
      setDevice(devices[0].id);
      void loadMappings(devices[0].id);
    }
  },[initialDeviceId,devices]);

  useEffect(()=>{
    if(device)void loadMappings(device);
  },[device]);

  const selectedDevice=devices.find(d=>d.id===device)||null;
  const scopedEmployees=useMemo(()=>{
    if(!selectedDevice?.site_id)return employees;
    const atSite=employees.filter(e=>e.site_id===selectedDevice.site_id);
    return atSite.length?atSite:employees;
  },[employees,selectedDevice]);

  const mappedEmpIds=useMemo(()=>new Set(rows.map(r=>r.employee_id)),[rows]);
  const unmappedEmployees=useMemo(()=>scopedEmployees.filter(e=>!mappedEmpIds.has(e.id)),[scopedEmployees,mappedEmpIds]);

  const filteredRows=useMemo(()=>rows.filter(r=>
    `${r.device_employee_code} ${r.display_name}`.toLowerCase().includes(q.trim().toLowerCase())
  ),[rows,q]);

  async function select(id:string){
    setDevice(id);setRows([]);setError('');setMessage('');setQ('');
    if(id)await loadMappings(id);
  }

  async function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget;
    setError('');setMessage('');setBusy(true);
    try{
      await api(`/devices/${device}/mappings`,{method:'PUT',body:JSON.stringify(Object.fromEntries(new FormData(form)))});
      form.reset();
      await loadMappings(device);
      setMessage('Biometric user ID mapped to employee.');
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }

  async function autoMapByCode(){
    if(!device||unmappedEmployees.length===0)return;
    setError('');setMessage('');setAutoBusy(true);
    let mapped=0;
    try{
      for(const emp of unmappedEmployees){
        if(!emp.employee_number)continue;
        await api(`/devices/${device}/mappings`,{
          method:'PUT',
          body:JSON.stringify({deviceEmployeeCode:emp.employee_number,employeeId:emp.id})
        });
        mapped++;
      }
      await loadMappings(device);
      setMessage(`Auto-mapped ${mapped} employee(s) using their Employee Code.`);
    }catch(e){
      setError(`Mapped ${mapped} before stopping: ${(e as Error).message}`);
      await loadMappings(device);
    }finally{setAutoBusy(false)}
  }

  return <Panel title="Biometric user ID mapping" sub="Connect each terminal’s enrolled user ID to an active employee. Past punches remain untouched.">
    <div className="panel-body">
      <div className="form-section">
        <h4>Target device</h4>
        <label>Select device
          <select value={device} onChange={e=>void select(e.target.value)}>
            <option value="">Choose a device to manage mappings…</option>
            {devices.map(d=><option key={d.id} value={d.id}>{d.name} · {d.code}</option>)}
          </select>
        </label>
        {device&&<div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,flexWrap:'wrap',paddingTop:4}}>
          <span className="muted" style={{fontSize:12}}>
            <strong>{rows.length}</strong> mapped · <strong>{unmappedEmployees.length}</strong> unmapped {selectedDevice?.site_id?'at this site':'in company'}
          </span>
          {unmappedEmployees.length>0&&<button type="button" className="button sm" disabled={autoBusy} onClick={()=>void autoMapByCode()}>
            <Wand2 size={13}/>{autoBusy?'Auto-mapping…':`Auto-map ${unmappedEmployees.length} by Emp Code`}
          </button>}
        </div>}
      </div>

      {error&&<div className="alert error" role="alert" style={{marginBottom:10}}>{error}</div>}
      {message&&<div className="alert" role="status" style={{marginBottom:10}}>{message}</div>}

      {device&&<form onSubmit={save} className="form-section" style={{marginBottom:0}}>
        <h4>Add or update single mapping</h4>
        <div className="sub-grid-2">
          <label>Biometric user ID<input name="deviceEmployeeCode" maxLength={128} required placeholder="e.g. EMP-001 or 1042"/></label>
          <label>Employee
            <select name="employeeId" required defaultValue="">
              <option value="" disabled>Select employee</option>
              {employees.map(e=><option key={e.id} value={e.id}>{e.display_name} · {e.employee_number}{e.site_name?` (${e.site_name})`:''}</option>)}
            </select>
          </label>
        </div>
        <div>
          <button className="button primary sm" disabled={busy}><Link2 size={13}/>{busy?'Saving…':'Save mapping'}</button>
        </div>
      </form>}
    </div>

    {device&&<>
      {rows.length>0&&<div className="toolbar">
        <div className="search"><Search size={14}/><input value={q} onChange={e=>setQ(e.target.value)} placeholder="Filter by biometric code or employee…" aria-label="Filter device mappings"/></div>
        <span className="count">{filteredRows.length} of {rows.length}</span>
      </div>}
      <DataGrid label="Device employee mappings" rows={filteredRows} rowKey={r=>r.device_employee_code} empty={rows.length?'No mappings match your search.':'No user mappings on this reader yet.'} columns={[
        {id:'code',label:'Reader user ID',render:r=><span className="code">{r.device_employee_code}</span>},
        {id:'employee',label:'Mapped employee',render:r=><strong>{r.display_name}</strong>}
      ]}/>
    </>}
  </Panel>;
}
