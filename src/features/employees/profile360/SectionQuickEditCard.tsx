import {Building2,Check,Pencil,Phone,X} from 'lucide-react';
import {useEffect,useState} from 'react';
import {api} from '../../../api';
import {DobInput} from '../../../components/DobInput';
import {notifyToast} from '../../../components/Toast';
import {ymd} from '../../../lib/time';
import {Pill} from '../../../components/ui';
import type {ExternalSourceMeta} from '../../admin/customFields/types';
import {formatEmployeeDob} from '../../employee360/rbac';
import type {Employee360Access,ManagerOption,Master,Profile,Site} from '../../employee360/types';

export function SectionQuickEditCard({
  profile,
  externalSource,
  access,
  sites,
  masters,
  onUpdated,
}:{
  profile:Profile;
  externalSource?:ExternalSourceMeta|null;
  access:Employee360Access;
  sites:Site[];
  masters:Master[];
  onUpdated:()=>Promise<void>|void;
}){
  const isExtMastered=Boolean(externalSource?.isExternallyMastered);
  const emp=profile.employee;
  const today=ymd(new Date());
  const current=profile.assignments.find(a=>a.effective_from<=today&&(!a.effective_to||a.effective_to>=today))||profile.assignments[0];

  const [editContact,setEditContact]=useState(false);
  const [phone,setPhone]=useState(emp.phone||'');
  const [email,setEmail]=useState(emp.email);
  const [dob,setDob]=useState(emp.date_of_birth||'');
  const [workMode,setWorkMode]=useState(emp.work_mode_default||'Site');
  const [savingContact,setSavingContact]=useState(false);
  const [contactErr,setContactErr]=useState('');

  const [editOrg,setEditOrg]=useState(false);
  const [siteId,setSiteId]=useState(current?.site_id||'');
  const [departmentId,setDepartmentId]=useState(current?.department_id||'');
  const [designationId,setDesignationId]=useState(current?.designation_id||'');
  const [managerId,setManagerId]=useState(profile.manager?.id||'');
  const [managers,setManagers]=useState<ManagerOption[]>([]);
  const [loadingMgrs,setLoadingMgrs]=useState(false);
  const [savingOrg,setSavingOrg]=useState(false);
  const [orgErr,setOrgErr]=useState('');

  useEffect(()=>{
    setEditContact(false);setEditOrg(false);setContactErr('');setOrgErr('');
  },[emp.id]);

  function openContactEdit(){
    setPhone(emp.phone||'');
    setEmail(emp.email);
    setDob(emp.date_of_birth||'');
    setWorkMode(emp.work_mode_default||'Site');
    setContactErr('');
    setEditContact(true);
  }

  async function openOrgEdit(){
    setSiteId(current?.site_id||sites.find(s=>s.status==='Active')?.id||'');
    setDepartmentId(current?.department_id||'');
    setDesignationId(current?.designation_id||'');
    setManagerId(profile.manager?.id||'');
    setOrgErr('');
    setEditOrg(true);
    if(!managers.length){
      setLoadingMgrs(true);
      try{
        const rows=await api<ManagerOption[]>('/org/managers-options');
        setManagers(rows.filter(m=>m.id!==emp.id));
      }catch(e){
        setOrgErr((e as Error).message||'Unable to load manager options.');
      }finally{
        setLoadingMgrs(false);
      }
    }
  }

  async function saveContact(e:React.FormEvent){
    e.preventDefault();
    if(savingContact)return;
    setContactErr('');setSavingContact(true);
    try{
      const body:Record<string,unknown>={
        rowVersion:emp.row_version,
        phone:phone.trim(),
        workModeDefault:workMode,
      };
      if(!isExtMastered){
        body.email=email.trim();
        body.dateOfBirth=dob;
      }
      await api(`/employees/${emp.id}`,{
        method:'PATCH',
        body:JSON.stringify(body),
      });
      setEditContact(false);
      notifyToast('Contact & work mode updated.','ok');
      await onUpdated();
    }catch(ex){
      const msg=(ex as Error).message||'Failed to update contact details.';
      setContactErr(msg);
      if(msg.toLowerCase().includes('updated by another user'))await onUpdated();
    }finally{
      setSavingContact(false);
    }
  }

  async function saveOrg(e:React.FormEvent){
    e.preventDefault();
    if(savingOrg)return;
    setOrgErr('');setSavingOrg(true);
    try{
      await api(`/employees/${emp.id}/placement`,{
        method:'PATCH',
        body:JSON.stringify({
          rowVersion:emp.row_version,
          siteId,
          departmentId:departmentId||null,
          designationId:designationId||null,
          managerEmployeeId:managerId||null,
        }),
      });
      setEditOrg(false);
      notifyToast('Org placement updated.','ok');
      await onUpdated();
    }catch(ex){
      const msg=(ex as Error).message||'Failed to update org placement.';
      setOrgErr(msg);
      if(msg.toLowerCase().includes('updated by another user'))await onUpdated();
    }finally{
      setSavingOrg(false);
    }
  }

  const depts=masters.filter(m=>m.kind==='department'&&m.status==='Active');
  const desigs=masters.filter(m=>m.kind==='designation'&&m.status==='Active');
  const activeSites=sites.filter(s=>s.status==='Active');
  const canEditOrg=access.canEditDetails&&!isExtMastered&&Boolean(current)&&!current?.effective_to&&emp.status!=='Separated';

  return <div className="e360-quick-grid-2">
    <section className="e360-card e360-quick-card" aria-label="Contact and work mode">
      <div className="e360-card-head">
        <div>
          <h4><Phone size={13}/>Contact &amp; work mode</h4>
          <p className="muted">Direct coordinates, birthdate &amp; default punch mode</p>
        </div>
        {access.canEditDetails&&!editContact&&(
          <button type="button" className="e360-pencil-btn" onClick={openContactEdit} aria-label="Edit contact and work mode">
            <Pencil size={12}/><span>Edit</span>
          </button>
        )}
      </div>

      {editContact?(
        <form className="e360-inline-form" onSubmit={saveContact}>
          <div className="e360-inline-fields">
            <label>Work email<input type="email" required disabled={isExtMastered} maxLength={190} value={email} onChange={e=>setEmail(e.target.value)}/></label>
            <label>Phone<input maxLength={40} placeholder="+91 98765 43210" value={phone} onChange={e=>setPhone(e.target.value)}/></label>
            <label>Default work mode
              <select value={workMode} onChange={e=>setWorkMode(e.target.value)}>
                <option value="Site">On-site (Site)</option>
                <option value="Office">Office</option>
                <option value="Hybrid">Hybrid</option>
                <option value="WFH">Work from home (WFH)</option>
                <option value="Field">Field</option>
              </select>
            </label>
            <DobInput value={dob} onChange={setDob} disabled={isExtMastered} label="Date of birth"/>
          </div>
          {contactErr&&<div className="alert error" role="alert" style={{margin:0}}>{contactErr}</div>}
          <div className="e360-inline-actions">
            <button type="button" className="button sm" disabled={savingContact} onClick={()=>{setEditContact(false);setContactErr('')}}>
              <X size={12}/>Cancel
            </button>
            <button type="submit" className="button sm primary" disabled={savingContact}>
              <Check size={12}/>{savingContact?'Saving…':'Save'}
            </button>
          </div>
        </form>
      ):(
        <dl className="kv" style={{margin:0}}>
          <dt>Phone</dt>
          <dd className="mono tabular-nums">{emp.phone||'—'}</dd>
          <dt>Work email</dt>
          <dd className="mono e360-trunc" title={emp.email}>{emp.email}</dd>
          <dt>Date of birth</dt>
          <dd className="tabular-nums">{formatEmployeeDob(emp.date_of_birth,emp.birthday_mmdd,{canViewDob:access.canViewDob,maskYear:access.maskDobYear})}</dd>
          <dt>Work mode</dt>
          <dd>{emp.work_mode_default||'Site'}</dd>
        </dl>
      )}
    </section>

    <section className="e360-card e360-quick-card" aria-label="Organization placement">
      <div className="e360-card-head">
        <div>
          <h4><Building2 size={13}/>Org placement</h4>
          <p className="muted">{isExtMastered?`Locked · Mastered by ${externalSource?.source}`:'Site, department, designation & reporting manager'}</p>
        </div>
        {isExtMastered&&<Pill tone="info">Read-only HRIS</Pill>}
        {canEditOrg&&!editOrg&&(
          <button type="button" className="e360-pencil-btn" onClick={()=>void openOrgEdit()} aria-label="Edit org placement">
            <Pencil size={12}/><span>Edit</span>
          </button>
        )}
      </div>

      {editOrg?(
        <form className="e360-inline-form" onSubmit={saveOrg}>
          <div className="e360-inline-fields">
            <label>Site
              <select required value={siteId} onChange={e=>setSiteId(e.target.value)}>
                {activeSites.map(s=><option key={s.id} value={s.id}>{s.name} · {s.code}</option>)}
              </select>
            </label>
            <label>Department
              <select value={departmentId} onChange={e=>setDepartmentId(e.target.value)}>
                <option value="">Not set</option>
                {depts.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
            <label>Designation
              <select value={designationId} onChange={e=>setDesignationId(e.target.value)}>
                <option value="">Not set</option>
                {desigs.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
            <label>Reporting manager
              <select value={managerId} disabled={loadingMgrs} onChange={e=>setManagerId(e.target.value)}>
                <option value="">No reporting manager</option>
                {profile.manager&&!managers.some(m=>m.id===profile.manager!.id)&&(
                  <option value={profile.manager.id}>{profile.manager.display_name}</option>
                )}
                {managers.map(m=><option key={m.id} value={m.id}>{m.display_name} · {m.employee_number}</option>)}
              </select>
            </label>
          </div>
          {orgErr&&<div className="alert error" role="alert" style={{margin:0}}>{orgErr}</div>}
          <div className="e360-inline-actions">
            <button type="button" className="button sm" disabled={savingOrg} onClick={()=>{setEditOrg(false);setOrgErr('')}}>
              <X size={12}/>Cancel
            </button>
            <button type="submit" className="button sm primary" disabled={savingOrg}>
              <Check size={12}/>{savingOrg?'Saving…':'Save'}
            </button>
          </div>
        </form>
      ):(
        <dl className="kv" style={{margin:0}}>
          <dt>Site</dt>
          <dd>{current?.site_name||'—'}</dd>
          <dt>Department</dt>
          <dd>{current?.department_name||'—'}</dd>
          <dt>Designation</dt>
          <dd>{current?.designation_name||'—'}</dd>
          <dt>Manager</dt>
          <dd>{profile.manager?.display_name||'No reporting manager'}</dd>
        </dl>
      )}
    </section>
  </div>;
}
