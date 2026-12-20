import {ArrowLeft,Banknote,CalendarDays,Clock3,FileText,History,Maximize2,Minimize2,Users,X} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';
import {api} from '../../../api';
import {ErrorState,Loading,Tabs,useData} from '../../../components/ui';
import {useApp} from '../../../lib/context';
import {go} from '../../../lib/router';
import {ymd} from '../../../lib/time';
import type {CompRevisionRow} from '../../CompensationRevisions';
import {EmployeeDocumentsPanel} from '../../DocumentsLetters';
import {resolveEmployee360Access} from '../../employee360/rbac';
import type {Employee360Tab,ExitCheck,Master,ModalAction,Profile,Profile360,Site} from '../../employee360/types';
import type {PfPolicy,SalaryTemplate} from '../../SalaryStructures';
import {ActionFormsPanel} from './ActionFormsPanel';
import {AttendanceShiftsTab} from './AttendanceShiftsTab';
import {CompensationTimelineTab} from './CompensationTimelineTab';
import {Employee360SubDialogs} from './Employee360SubDialogs';
import {EmploymentAccessTab} from './EmploymentAccessTab';
import {IdentityLeftRail} from './IdentityLeftRail';
import {LeaveQuotaCards} from './LeaveQuotaCards';
import {OverviewSnapshotTab} from './OverviewSnapshotTab';

const body=(f:HTMLFormElement)=>JSON.stringify(Object.fromEntries([...new FormData(f)].filter(([,v])=>v!=='')));

export function Employee360Shell({
  id,
  initialAction,
  initialTab='overview',
  onClose,
  onChanged,
  sites,
  masters,
}:{
  id:string|null;
  initialAction:ModalAction;
  initialTab?:Employee360Tab;
  onClose:()=>void;
  onChanged:()=>void;
  sites:Site[];
  masters:Master[];
}){
  const {can,moduleOn,features,workspace,roles}=useApp();
  const salaryOn=moduleOn('payroll')&&['basic','full'].includes(features.payrollMode);
  const access=resolveEmployee360Access({workspace,can,roles,salaryOn,documentsOn:moduleOn('documents'),leaveOn:moduleOn('leave')});

  const dialogRef=useRef<HTMLDialogElement>(null);
  const [navStack,setNavStack]=useState<{id:string;label:string}[]>([]);
  const [activeId,setActiveId]=useState<string|null>(id);
  const [isFullscreen,setIsFullscreen]=useState(false);
  const [tab,setTab]=useState<Employee360Tab>(initialTab);
  const [action,setAction]=useState<ModalAction>('');
  const [editDob,setEditDob]=useState('');
  const [revealComp,setRevealComp]=useState(false);
  const [assignSalaryOpen,setAssignSalaryOpen]=useState(false);
  const [reviseSalaryOpen,setReviseSalaryOpen]=useState(false);
  const [provisionOpen,setProvisionOpen]=useState(false);
  const [salaryMeta,setSalaryMeta]=useState<{templates:SalaryTemplate[];pfPolicy:PfPolicy}|null>(null);
  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');
  const [busy,setBusy]=useState(false);

  useEffect(()=>{
    const dlg=dialogRef.current;
    if(!dlg)return;
    if(id&&!dlg.open)dlg.showModal();
    if(!id&&dlg.open)dlg.close();
  },[id]);

  useEffect(()=>{setNavStack([]);setActiveId(id);setIsFullscreen(false)},[id]);

  useEffect(()=>{
    const safeInitial=
      initialTab==='leave'&&!access.showLeaveTab?'overview':
      initialTab==='compensation'&&!access.showCompensationTab?'overview':
      initialTab==='documents'&&!access.showDocumentsTab?'overview':
      initialTab==='history'&&!access.showEmploymentAccessTab?'overview':
      initialTab||'overview';
    const allowedAction=
      (initialAction==='transfer'&&!access.canTransfer)||(initialAction==='separate'&&!access.canSeparate)||
      (initialAction==='rehire'&&!access.canRehire)||(initialAction==='edit'&&!access.canEditDetails)?'':initialAction;
    setAction(allowedAction);setErr('');setMsg('');setTab(safeInitial);
    setRevealComp(false);setAssignSalaryOpen(false);setReviseSalaryOpen(false);setProvisionOpen(false);
  },[activeId,initialAction,initialTab,access.showLeaveTab,access.showCompensationTab,access.showDocumentsTab,access.showEmploymentAccessTab,access.canTransfer,access.canSeparate,access.canRehire,access.canEditDetails]);

  const scopeQuery=access.isManagerWorkspace?'?workspace=manager&scope=manager':'';
  const p=useData(()=>activeId?api<Profile>(`/employees/${activeId}${scopeQuery}`):Promise.resolve(null),[activeId,scopeQuery]);
  const rich=useData(()=>activeId?api<Profile360>(`/employees/${activeId}/profile-360${scopeQuery}`):Promise.resolve(null),[activeId,scopeQuery]);

  useEffect(()=>{if(p.data?.employee)setEditDob(p.data.employee.date_of_birth||'')},[p.data?.employee?.id,p.data?.employee?.date_of_birth,action]);

  useEffect(()=>{
    if(!assignSalaryOpen||!access.canEditSalary)return;
    let alive=true;
    Promise.all([
      api<SalaryTemplate[]>('/salary/templates').catch(()=>[] as SalaryTemplate[]),
      api<PfPolicy>('/salary/pf-policy').catch(()=>({calculationBasis:'statutory_ceiling' as const,wageCeiling:15000})),
    ]).then(([templates,pfPolicy])=>{if(alive)setSalaryMeta({templates:templates.filter(t=>t.status==='Active'),pfPolicy})});
    return()=>{alive=false};
  },[assignSalaryOpen,access.canEditSalary]);

  const exitCheck=useData(()=>activeId&&action==='separate'&&access.canSeparate?api<ExitCheck>(`/employees/${activeId}/exit-check`):Promise.resolve(null),[activeId,action,access.canSeparate]);
  const d=p.data,ext=rich.data,today=ymd(new Date());
  const current=d?.assignments.find(a=>a.effective_from<=today&&(!a.effective_to||a.effective_to>=today))||d?.assignments[0];

  const tabItems=[
    {id:'overview' as const,label:'Overview',icon:Users},
    {id:'attendance' as const,label:'Attendance & Shifts',icon:Clock3},
    ...(access.showLeaveTab?[{id:'leave' as const,label:'Leave & Balances',icon:CalendarDays}]:[]),
    ...(access.showCompensationTab?[{id:'compensation' as const,label:'Compensation',icon:Banknote}]:[]),
    ...(access.showDocumentsTab?[{id:'documents' as const,label:'Documents',icon:FileText}]:[]),
    ...(access.showEmploymentAccessTab?[{id:'history' as const,label:'Employment & Access',icon:History}]:[]),
  ];
  const activeTab=tabItems.some(t=>t.id===tab)?tab:'overview';

  const empRevs=useData(
    ()=>activeId&&activeTab==='compensation'&&access.showCompensationTab
      ?api<{revisions:CompRevisionRow[]}>('/compensation/revisions').then(r=>(r.revisions||[]).filter(x=>x.employee_id===activeId)).catch(()=>[] as CompRevisionRow[])
      :Promise.resolve([] as CompRevisionRow[]),
    [activeId,activeTab,access.showCompensationTab]
  );

  function drillToEmployee(targetId:string){
    if(!targetId||targetId===activeId)return;
    setNavStack(prev=>[...prev,{id:activeId!,label:d?.employee.display_name||'Previous'}]);
    setAction('');setErr('');setMsg('');setTab('overview');setActiveId(targetId);
  }

  function popBack(){
    if(!navStack.length)return;
    const prev=navStack[navStack.length-1];
    setNavStack(s=>s.slice(0,-1));
    setAction('');setErr('');setMsg('');setTab('overview');setActiveId(prev.id);
  }

  function handleClose(){setAction('');setTab('overview');setNavStack([]);setIsFullscreen(false);onClose()}

  async function act(path:string,f:HTMLFormElement){
    if(!activeId)return;
    setErr('');setMsg('');setBusy(true);
    try{
      if(path==='edit'){
        const payload=Object.fromEntries([...new FormData(f)].filter(([,v])=>v!=='')) as Record<string,unknown>;
        if(!ext?.externalSource?.isExternallyMastered){
          payload.dateOfBirth=editDob||'';
        }
        if(d?.employee.row_version)payload.rowVersion=d.employee.row_version;
        await api(`/employees/${activeId}`,{method:'PATCH',body:JSON.stringify(payload)});
        setMsg('Employee details updated.');
      }else{
        await api(`/employees/${activeId}/${path}`,{method:'POST',body:body(f)});
        setMsg(path==='transfer'?'Effective-dated transfer saved.':path==='separate'?'Separation recorded and active login sessions revoked.':'Employee rehired with a new employment span.');
      }
      setAction('');
      await Promise.all([p.reload(),rich.reload()]);
      onChanged();
    }catch(x){
      const m=(x as Error).message;
      setErr(m);
      if(m.toLowerCase().includes('updated by another user'))await Promise.all([p.reload(),rich.reload()]);
    }finally{setBusy(false)}
  }

  const prevCrumb=navStack[navStack.length-1];

  return <>
    <dialog ref={dialogRef} className={`dlg dlg-fixed-360 e360-dialog${isFullscreen?' is-full':''}`} onClose={handleClose} onCancel={e=>{e.preventDefault();handleClose()}} aria-label="Employee 360° profile">
      {Boolean(id)&&<div className="e360-shell">
        {!p.loading&&!p.error&&d&&<IdentityLeftRail
          profile={d} liveStatus={ext?.liveStatus} externalSource={ext?.externalSource||null} hasStructure={Boolean(ext?.compensation?.structure)}
          hasAccount={Boolean(d.account||ext?.accountInfo)} access={access} activeAction={action}
          onAction={next=>{setErr('');setMsg('');setAction(cur=>cur===next?'':next)}}
          onReviseCtc={()=>setReviseSalaryOpen(true)} onAssignCtc={()=>setAssignSalaryOpen(true)}
          onProvisionLogin={()=>setProvisionOpen(true)} onManageLogin={()=>{handleClose();go('hr','access')}}
          onOpenEmployee={drillToEmployee}
        />}

        <div className="e360-canvas">
          <header className="e360-topbar">
            <div className="e360-topbar-left">
              {prevCrumb&&<button type="button" className="e360-back-btn" onClick={popBack} title={`Back to ${prevCrumb.label}`}><ArrowLeft size={13}/><span>Back to {prevCrumb.label}</span></button>}
              <div className="e360-title-group">
                <h2>{d?d.employee.display_name:'Employee 360° profile'}</h2>
                <span className="muted" style={{fontSize:11.5}}>{d?`${d.employee.employee_number} · Employee 360°`:'Loading profile…'}</span>
              </div>
            </div>
            <div className="e360-topbar-controls">
              <button type="button" className="button sm" onClick={()=>setIsFullscreen(v=>!v)} aria-label={isFullscreen?'Exit Full Page':'Open Full Page'}>
                {isFullscreen?<><Minimize2 size={13}/>Exit Full Page</>:<><Maximize2 size={13}/>Open Full Page</>}
              </button>
              <button type="button" className="button ghost sm" onClick={handleClose} aria-label="Close"><X size={16}/></button>
            </div>
          </header>

          {!p.loading&&!p.error&&d&&<div className="e360-tabs-bar">
            <Tabs compact label="Employee 360 sections" value={activeTab} onChange={v=>{setAction('');setErr('');setTab(v)}} items={tabItems}/>
          </div>}

          <div className="e360-body">
            {p.loading?<Loading/>:p.error?<ErrorState error={p.error} retry={p.reload}/>:d&&<>
              {msg&&!action&&<div className="alert" role="status">{msg}</div>}
              {!action&&<>
                {activeTab==='overview'&&<OverviewSnapshotTab
                  profile={d} rich={ext} sites={sites} masters={masters} access={access} revealComp={revealComp}
                  onToggleReveal={()=>setRevealComp(v=>!v)} onSelectTab={t=>{setAction('');setErr('');setTab(t)}}
                  onAction={actVal=>{setErr('');setMsg('');setAction(actVal)}} onProvisionLogin={()=>setProvisionOpen(true)}
                  onReviseCtc={()=>setReviseSalaryOpen(true)} onAssignCtc={()=>setAssignSalaryOpen(true)} onOpenEmployee={drillToEmployee}
                  onReloadAll={async()=>{await Promise.all([p.reload(),rich.reload()]);onChanged()}}
                />}
                {activeTab==='attendance'&&(rich.loading?<Loading rows={3}/>:rich.error?<ErrorState error={rich.error} retry={rich.reload}/>:ext&&<AttendanceShiftsTab attendance={ext.attendance}/>)}
                {activeTab==='leave'&&access.showLeaveTab&&(rich.loading?<Loading rows={3}/>:rich.error?<ErrorState error={rich.error} retry={rich.reload}/>:ext&&<LeaveQuotaCards leave={ext.leave}/>)}
                {activeTab==='compensation'&&access.showCompensationTab&&(rich.loading?<Loading rows={3}/>:rich.error?<ErrorState error={rich.error} retry={rich.reload}/>:ext?.compensation&&(
                  <CompensationTimelineTab
                    profile={d} compensation={ext.compensation} revisions={empRevs.data||[]} revisionsLoading={empRevs.loading}
                    access={access} workspace={workspace} revealComp={revealComp} onToggleReveal={()=>setRevealComp(v=>!v)}
                    onReviseCtc={()=>setReviseSalaryOpen(true)} onAssignCtc={()=>setAssignSalaryOpen(true)} onCloseModal={handleClose}
                  />
                ))}
                {activeTab==='documents'&&access.showDocumentsTab&&activeId&&<EmployeeDocumentsPanel employeeId={activeId} employeeName={d.employee.display_name} nonConfidentialOnly={!access.canViewConfidentialDocs}/>}
                {activeTab==='history'&&access.showEmploymentAccessTab&&<EmploymentAccessTab profile={d} ext={ext} access={access} onProvisionLogin={()=>setProvisionOpen(true)} onReload={async()=>{await Promise.all([p.reload(),rich.reload()]);onChanged()}}/>}
              </>}
              {action&&d&&<ActionFormsPanel
                action={action} profile={d} externalSource={ext?.externalSource||null} sites={sites} masters={masters} access={access} editDob={editDob} onChangeEditDob={setEditDob}
                exitCheckData={exitCheck.data} exitCheckLoading={exitCheck.loading} err={err} onSubmit={form=>void act(action,form)} onCloseModal={handleClose}
              />}
            </>}
          </div>

          {action&&d&&<footer className="e360-footer">
            <button type="button" className="button" onClick={()=>{setAction('');setErr('')}}>Cancel</button>
            <button type="submit" form="emp360-action-form" className={`button ${action==='separate'?'danger':'primary'}`} disabled={busy||(action==='separate'&&(exitCheck.data?.directReports.length||0)>0)}>
              {busy?'Saving…':action==='edit'?'Save details':action==='transfer'?'Save transfer':action==='separate'?'Confirm separation':'Confirm rehire'}
            </button>
          </footer>}
        </div>
      </div>}
    </dialog>

    <Employee360SubDialogs
      profile={d} rich={ext} currentAssignment={current} access={access} payrollMode={features.payrollMode} salaryMeta={salaryMeta}
      assignSalaryOpen={assignSalaryOpen} reviseSalaryOpen={reviseSalaryOpen} provisionOpen={provisionOpen}
      onCloseAssign={()=>setAssignSalaryOpen(false)} onCloseRevise={()=>setReviseSalaryOpen(false)} onCloseProvision={()=>setProvisionOpen(false)}
      onAfterSalarySaved={async text=>{setAssignSalaryOpen(false);setReviseSalaryOpen(false);setMsg(text);setTab('compensation');await Promise.all([p.reload(),rich.reload(),empRevs.reload()]);onChanged()}}
      onAfterProvisioned={async username=>{setProvisionOpen(false);setMsg(`Sign-in account "${username}" provisioned for ${d?.employee.display_name}.`);await Promise.all([p.reload(),rich.reload()]);onChanged()}}
    />
  </>;
}
