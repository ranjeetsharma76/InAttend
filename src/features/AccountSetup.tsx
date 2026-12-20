import {AccountOptionSelect} from './employees/AccountOptionSelect';
import {ArrowRightLeft,KeyRound,Laptop,Link2,LogOut,RotateCcw,Search,ShieldCheck,Smartphone,UserCheck,UserPlus,Users} from 'lucide-react';
import {useEffect,useMemo,useState,type FormEvent} from 'react';
import {api,apiText} from '../api';
import {ExportMenu} from '../components/ExportMenu';
import {Dialog,ErrorState,Kpis,Loading,Panel,Pill,Tabs,useData} from '../components/ui';
import {ActiveSessionsPanel,AdminResetPasswordDialog} from './ActiveSessionsPanel';

type Employee={id:string;display_name:string;employee_number:string};
type DirEmployee={
  id:string;employee_number:string;display_name:string;email:string;status:string;
  user_id:string|null;username:string|null;base_role:string|null;is_manager:boolean;
  mfa_policy?:'inherit'|'required'|'exempt'|null;mfa_enabled?:boolean|number;
  manager_employee_id:string|null;manager_name:string|null;manager_number:string|null;report_count?:number;
};
type UnlinkedAccount={id:string;username:string;display_name:string;role:string};
type DirectoryPayload={employees:DirEmployee[];unlinkedAccounts:UnlinkedAccount[]};

const initials=(n:string)=>n.split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]?.toUpperCase()).join('')||'U';

export function AccountSetup(){
  const [tab,setTab]=useState<'directory'|'sessions'>('directory');
  const [search,setSearch]=useState('');
  const [filter,setFilter]=useState<'all'|'no_login'|'managers'|'no_manager'>('all');
  const [page,setPage]=useState(1);
  useEffect(()=>{setPage(1);setSelectedIds([])},[search,filter]);
  const query=new URLSearchParams({page:String(page),pageSize:'25',filter,...(search.trim()?{search:search.trim()}:{})}).toString();
  const dir=useData(()=>api<{items:DirEmployee[];total:number;page:number;totalPages:number;hasMore:boolean}>(`/access/directory/paged?${query}`),[query]);
  const meta=useData(()=>api<{summary:{total:number;logins:number;managers:number;noManager:number;unlinked:number;outgoing:number}}>('/access/directory/meta'),[]);
  async function reloadDirectory(){await Promise.all([dir.reload(),meta.reload()])}
  async function exportCsv(){const csv=await apiText(`/access/directory/paged?${query}&export=true`);const url=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));const a=document.createElement('a');a.href=url;a.download='employee-accounts.csv';a.click();URL.revokeObjectURL(url)}

  const [selectedIds,setSelectedIds]=useState<string[]>([]);
  const [createFor,setCreateFor]=useState<DirEmployee|null>(null);
  const [managerFor,setManagerFor]=useState<DirEmployee|null>(null);
  const [linkFor,setLinkFor]=useState<DirEmployee|null>(null);
  const [resetFor,setResetFor]=useState<{userId:string;displayName:string;username:string}|null>(null);
  const [mfaResetFor,setMfaResetFor]=useState<{userId:string;displayName:string;username:string}|null>(null);
  const [mfaResetReason,setMfaResetReason]=useState('');
  const [bulkMode,setBulkMode]=useState<'selected'|'by_manager'|null>(null);
  const [fromManagerId,setFromManagerId]=useState('');
  const [toManagerId,setToManagerId]=useState('');
  const [bulkReason,setBulkReason]=useState('');
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);

  const list=dir.data?.items||[];
  const managerCount=meta.data?.summary.managers||0,unlinkedCount=meta.data?.summary.unlinked||0,outgoingCount=meta.data?.summary.outgoing||0;
  const reportCountByManager=new Map(list.map(m=>[m.id,Number(m.report_count||0)]));
  const withLoginCount=meta.data?.summary.logins||0,noManagerCount=meta.data?.summary.noManager||0;
  const filtered=list;
  const visibleIds=useMemo(()=>filtered.map(e=>e.id),[filtered]);
  const validSelected=useMemo(()=>selectedIds.filter(id=>list.some(e=>e.id===id)),[selectedIds,list]);
  const allVisibleSelected=visibleIds.length>0&&visibleIds.every(id=>validSelected.includes(id));

  function toggleOne(id:string){setSelectedIds(cur=>cur.includes(id)?cur.filter(x=>x!==id):[...cur,id])}
  function toggleAllVisible(){
    if(allVisibleSelected)setSelectedIds(cur=>cur.filter(id=>!visibleIds.includes(id)));
    else setSelectedIds(cur=>[...new Set([...cur,...visibleIds])]);
  }

  async function run(fn:()=>Promise<unknown>,done:string){
    setBusy(true);setError('');setMessage('');
    try{await fn();setCreateFor(null);setManagerFor(null);setLinkFor(null);setBulkMode(null);setMessage(done);await reloadDirectory()}
    catch(err){setError((err as Error).message)}finally{setBusy(false)}
  }

  async function submitCreate(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!createFor)return;
    const fd=new FormData(e.currentTarget);
    setBusy(true);setError('');setMessage('');
    try{
      const out=await api<{id:string;notifiedGroups?:string[]}>('/employee-accounts',{method:'POST',body:JSON.stringify({
        employeeId:createFor.id,
        username:String(fd.get('username')||'').trim(),
        password:String(fd.get('password')||''),
        role:String(fd.get('role')||'employee'),
        notifyHr:fd.has('notifyHr'),
        notifyManager:fd.has('notifyManager'),
        notifyEmployee:fd.has('notifyEmployee')
      })});
      const notifiedNote=out?.notifiedGroups?.length?` Notification dispatched to ${out.notifiedGroups.join(', ')}.`:'';
      setCreateFor(null);
      setMessage(`Sign-in account created for ${createFor.display_name}.${notifiedNote}`);
      await reloadDirectory();
    }catch(err){setError((err as Error).message)}finally{setBusy(false)}
  }

  function submitManager(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!managerFor)return;
    const fd=new FormData(e.currentTarget);
    void run(()=>api('/reporting-lines',{method:'PUT',body:JSON.stringify({
      employeeId:managerFor.id,
      managerEmployeeId:String(fd.get('managerEmployeeId'))
    })}),`Reporting manager updated for ${managerFor.display_name}.`);
  }

  function submitLink(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!linkFor)return;
    const fd=new FormData(e.currentTarget);
    void run(()=>api('/access/link',{method:'POST',body:JSON.stringify({
      userId:String(fd.get('userId')),
      employeeId:linkFor.id
    })}),`Linked existing sign-in account to ${linkFor.display_name}.`);
  }

  function toggleManager(emp:DirEmployee){
    if(!emp.user_id)return;
    const path=emp.is_manager?'/access/manager-revoke':'/access/manager-role';
    void run(()=>api(path,{method:'POST',body:JSON.stringify({userId:emp.user_id})}),emp.is_manager?`Manager access revoked for ${emp.display_name}.`:`Manager access granted to ${emp.display_name}.`);
  }

  async function revokeUserSessions(emp:DirEmployee){
    if(!emp.user_id)return;
    setBusy(true);setError('');setMessage('');
    try{
      const out=await api<{revoked:number}>(`/access/users/${emp.user_id}/revoke-sessions`,{method:'POST',body:JSON.stringify({reason:'Revoked from Employee Access Directory'})});
      setMessage(`Signed out ${out.revoked} active session(s) for ${emp.display_name}.`);
    }catch(err){setError((err as Error).message)}
    finally{setBusy(false)}
  }

  async function updateUserMfaPolicy(emp:DirEmployee,policy:'inherit'|'required'|'exempt'){
    if(!emp.user_id)return;
    setBusy(true);setError('');setMessage('');
    try{
      await api(`/security/users/${emp.user_id}/mfa-policy`,{method:'PUT',body:JSON.stringify({policy})});
      const label=policy==='required'?'Required':policy==='exempt'?'Exempt':'Company default';
      setMessage(`Updated 2FA policy for ${emp.display_name} to ${label}.`);
      await reloadDirectory();
    }catch(err){setError((err as Error).message)}
    finally{setBusy(false)}
  }

  async function submitMfaReset(e:FormEvent){
    e.preventDefault();
    if(!mfaResetFor)return;
    setBusy(true);setError('');setMessage('');
    try{
      await api(`/security/users/${mfaResetFor.userId}/mfa-reset`,{method:'POST',body:JSON.stringify({reason:mfaResetReason.trim()})});
      setMessage(`2FA cleared for ${mfaResetFor.displayName}. They can re-enroll on next sign-in.`);
      setMfaResetFor(null);setMfaResetReason('');
      await reloadDirectory();
    }catch(err){setError((err as Error).message)}
    finally{setBusy(false)}
  }

  async function submitBulkReassign(e:FormEvent){
    e.preventDefault();
    if(!bulkMode||!toManagerId)return;
    setBusy(true);setError('');setMessage('');
    try{
      const payload=bulkMode==='selected'
        ?{employeeIds:validSelected,managerEmployeeId:toManagerId,reason:bulkReason.trim()||undefined}
        :{fromManagerEmployeeId:fromManagerId,managerEmployeeId:toManagerId,reason:bulkReason.trim()||undefined};
      const out=await api<{updated:number;skipped:{id:string;name?:string;error:string}[]}>('/reporting-lines/bulk',{
        method:'PUT',
        body:JSON.stringify(payload)
      });
      const skipNote=out.skipped?.length?` · ${out.skipped.length} skipped (${out.skipped.map(s=>`${s.name||s.id.slice(0,6)}: ${s.error}`).join('; ')})`:'';
      setBulkMode(null);setSelectedIds([]);setFromManagerId('');setToManagerId('');setBulkReason('');
      setMessage(`Reassigned ${out.updated} employee(s) to the new reporting manager${skipNote}.`);
      await reloadDirectory();
    }catch(err){setError((err as Error).message)}
    finally{setBusy(false)}
  }

  const openBulkByManager=()=>{
    setError('');setBulkReason('');setToManagerId('');
    setFromManagerId('');
    setBulkMode('by_manager');
  };

  const openBulkSelected=()=>{
    setError('');setBulkReason('');setToManagerId('');
    setBulkMode('selected');
  };

  return <div className="stack">
    <Tabs label="Account management sections" value={tab} onChange={setTab} items={[
      {id:'directory',label:'Accounts & Reporting Lines',icon:Users},
      {id:'sessions',label:'Active Sign-in Sessions',icon:Laptop}
    ]}/>

    {tab==='sessions'&&<ActiveSessionsPanel
      title="Employee & manager active sessions"
      sub="Review active employee and manager sign-in sessions and revoke compromised or unattended devices."
    />}

    {tab==='directory'&&<>
      {error&&!createFor&&!managerFor&&!linkFor&&!bulkMode&&<div role="alert" className="alert error">{error}</div>}
      {message&&<div role="status" className="alert">{message}</div>}

      <Kpis items={[
        {label:'Active employees',value:meta.data?.summary.total??'—',sub:'Eligible for self-service',tone:'info',icon:Users,onClick:()=>setFilter('all')},
        {label:'Logins provisioned',value:`${withLoginCount} / ${meta.data?.summary.total??0}`,sub:(meta.data?.summary.total||0)-withLoginCount?`${(meta.data?.summary.total||0)-withLoginCount} without login`:'All employees have login',tone:withLoginCount===(meta.data?.summary.total||0)?'ok':'warn',icon:KeyRound,onClick:()=>setFilter('no_login')},
        {label:'Managers',value:meta.data?.summary.managers??'—',sub:'Can approve leave & rosters',tone:'violet',icon:ShieldCheck,onClick:()=>setFilter('managers')},
        {label:'No reporting line',value:noManagerCount,sub:'Needs a manager assigned',tone:noManagerCount?'warn':'neutral',icon:UserCheck,onClick:()=>setFilter('no_manager')}
      ]}/>

      <Panel
        title="Employee sign-in & reporting directory"
        sub="Select rows to bulk-reassign managers, transfer all direct reports from one manager to another, reset passwords, or revoke active sessions."
        actions={<span className="inline-actions">
          <ExportMenu
            title="Employee Accounts & Reporting Lines"
            subtitle={`Filter: ${filter}`}
            filename={`employee-accounts-${filter}`}
            rowCount={dir.data?.total??0}
            disabled={!dir.data?.total}
            onCustomCsv={exportCsv}
            csvSubtitle="All matching accounts (.csv)"
            pdfSubtitle="Current page (.pdf)"
            getDataset={()=>({
              title:'Employee Accounts & Reporting Lines',
              subtitle:`Filter: ${filter}`,
              filename:`employee-accounts-${filter}`,
              headers:['Employee Code','Employee Name','Email','Username','Access Level','2FA Status','2FA Policy','Reporting Manager'],
              rows:filtered.map(e=>[
                e.employee_number,
                e.display_name,
                e.email||'',
                e.username||'No login',
                e.user_id?(e.is_manager?'Manager':'Employee'):'—',
                e.user_id?(e.mfa_enabled?'Enabled':'Off'):'—',
                e.user_id?(e.mfa_policy||'inherit'):'—',
                e.manager_name?`${e.manager_name} (${e.manager_number||''})`:'Unassigned'
              ])
            })}
          />
          <button type="button" className="button sm" disabled={managerCount===0||outgoingCount===0} onClick={openBulkByManager}>
            <ArrowRightLeft size={13}/>Transfer direct reports
          </button>
          <div className="seg-filter" role="group" aria-label="Filter access directory">
            <button type="button" className={filter==='all'?'active':''} onClick={()=>setFilter('all')}>All</button>
            <button type="button" className={filter==='no_login'?'active':''} onClick={()=>setFilter('no_login')}>No login</button>
            <button type="button" className={filter==='managers'?'active':''} onClick={()=>setFilter('managers')}>Managers</button>
            <button type="button" className={filter==='no_manager'?'active':''} onClick={()=>setFilter('no_manager')}>No manager</button>
          </div>
        </span>}
      >
        {validSelected.length>0&&<div className="bulk-bar" role="region" aria-label="Bulk manager reassignment">
          <span><strong>{validSelected.length}</strong> employee(s) selected</span>
          <span className="inline-actions">
            <button type="button" className="button sm primary" disabled={managerCount===0} onClick={openBulkSelected}>
              <ArrowRightLeft size={13}/>Bulk reassign manager
            </button>
            <button type="button" className="button sm" onClick={()=>setSelectedIds([])}>Clear</button>
          </span>
        </div>}

        <div className="toolbar">
          <div className="search"><Search size={14}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search employee, code, username, or manager…" aria-label="Search access directory"/></div>
          <span className="count">{dir.data?.total??0} employee(s)</span>
        </div>

        {meta.error?<ErrorState error={meta.error} retry={meta.reload}/>:dir.loading?<Loading/>:dir.error?<ErrorState error={dir.error} retry={dir.reload}/>:filtered.length===0?
          <div className="empty-state">
            <div className="empty-state-icon"><Users size={18}/></div>
            <h3>No employees match this filter</h3>
            <p>Clear your search or switch the filter above to see the full directory.</p>
          </div>:
          <div className="table-scroll" role="region" aria-label="Employee accounts and reporting lines" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th style={{width:36}}><input type="checkbox" checked={allVisibleSelected} onChange={toggleAllVisible} aria-label="Select all visible employees"/></th>
                  <th>Employee</th>
                  <th>Sign-in account</th>
                  <th>Access level</th>
                  <th>2FA policy &amp; status</th>
                  <th>Reporting manager</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(e=><tr key={e.id}>
                  <td><input type="checkbox" checked={validSelected.includes(e.id)} onChange={()=>toggleOne(e.id)} aria-label={`Select ${e.display_name}`}/></td>
                  <td><div className="emp-cell"><span className="avatar-sm">{initials(e.display_name)}</span><div><strong>{e.display_name}</strong><small className="mono">{e.employee_number}</small></div></div></td>
                  <td>{e.username?<><span className="code">{e.username}</span><small>{e.email}</small></>:<Pill tone="neutral">No login</Pill>}</td>
                  <td>{e.user_id?<span className="inline-actions">{e.is_manager?<Pill tone="violet">Manager{reportCountByManager.get(e.id)?` · ${reportCountByManager.get(e.id)}`:''}</Pill>:<Pill tone="info">Employee</Pill>}</span>:'—'}</td>
                  <td>{e.user_id?<div className="inline-actions" style={{flexWrap:'nowrap',gap:6}}>
                    <Pill tone={e.mfa_enabled?'ok':'neutral'}><Smartphone size={11}/>{e.mfa_enabled?'On':'Off'}</Pill>
                    <select
                      aria-label={`2FA policy for ${e.display_name}`}
                      value={e.mfa_policy||'inherit'}
                      disabled={busy}
                      style={{width:'auto',padding:'4px 8px',fontSize:12,minHeight:28}}
                      onChange={ev=>void updateUserMfaPolicy(e,ev.target.value as 'inherit'|'required'|'exempt')}
                    >
                      <option value="inherit">Company default</option>
                      <option value="required">Require 2FA</option>
                      <option value="exempt">Exempt</option>
                    </select>
                  </div>:'—'}</td>
                  <td>{e.manager_name?<><strong>{e.manager_name}</strong><small className="mono">{e.manager_number}</small></>:<Pill tone="warn">Not assigned</Pill>}</td>
                  <td>
                    <span className="inline-actions">
                      {!e.user_id&&<button type="button" className="button sm primary" onClick={()=>{setError('');setCreateFor(e)}}><UserPlus size={12}/>Create login</button>}
                      {!e.user_id&&unlinkedCount>0&&<button type="button" className="button sm" onClick={()=>{setError('');setLinkFor(e)}}><Link2 size={12}/>Link account</button>}
                      {e.user_id&&<button type="button" className="button sm" disabled={busy} onClick={()=>toggleManager(e)}>{e.is_manager?'Revoke manager':'Make manager'}</button>}
                      <button type="button" className="button sm" onClick={()=>{setError('');setManagerFor(e)}}>{e.manager_name?'Change manager':'Set manager'}</button>
                      {e.user_id&&e.username&&<>
                        <button type="button" className="button sm" title="Reset password & revoke sessions" onClick={()=>{setError('');setResetFor({userId:e.user_id!,displayName:e.display_name,username:e.username!})}}><KeyRound size={12}/>Reset password</button>
                        {Boolean(e.mfa_enabled)&&<button type="button" className="button sm danger" title="Clear lost authenticator (2FA recovery reset)" onClick={()=>{setError('');setMfaResetReason('');setMfaResetFor({userId:e.user_id!,displayName:e.display_name,username:e.username!})}}><RotateCcw size={12}/>Reset 2FA</button>}
                        <button type="button" className="button sm ghost" title="Sign out all active sessions" disabled={busy} onClick={()=>void revokeUserSessions(e)}><LogOut size={12}/></button>
                      </>}
                    </span>
                  </td>
                </tr>)}
              </tbody>
            </table>
          </div>}
        {dir.data&&<div className="pager"><span>Page {dir.data.page} of {Math.max(1,dir.data.totalPages)} · {dir.data.total} employees</span><span className="nav"><button type="button" className="button sm" disabled={page<=1} onClick={()=>{setSelectedIds([]);setPage(p=>p-1)}}>Previous</button><button type="button" className="button sm" disabled={!dir.data.hasMore} onClick={()=>{setSelectedIds([]);setPage(p=>p+1)}}>Next</button></span></div>}
      </Panel>
    </>}

    <Dialog open={!!createFor} onClose={()=>setCreateFor(null)} wide title={`Create login · ${createFor?.display_name||''}`} sub="Provision a personal sign-in account linked to this employee. They can change their password after signing in.">
      <form id="create-emp-acct" onSubmit={submitCreate}>
        <div className="form-section">
          <h4>Sign-in credentials &amp; workspace access</h4>
          <div className="sub-grid-2">
            <label>Username<input name="username" required minLength={3} maxLength={100} defaultValue={createFor?.email?.split('@')[0]?.toLowerCase()||''} placeholder="e.g. ananya.rao"/></label>
            <label>Access level<select name="role" defaultValue="employee"><option value="employee">Employee (My Workspace)</option><option value="manager">Manager (Team + My Workspace)</option></select></label>
          </div>
          <label>Initial password<input name="password" type="password" minLength={12} required autoComplete="new-password" placeholder="Min 12 chars with upper, lower, number, symbol"/></label>
          <p className="muted" style={{fontSize:12,margin:0}}>Employee code <strong className="mono">{createFor?.employee_number}</strong> will be permanently bound to this account for self-service punches and leave.</p>
        </div>
        <div className="form-section">
          <h4>Onboarding &amp; credential notifications</h4>
          <div style={{display:'grid',gap:8}}>
            <label className="chk-inline" style={{margin:0}}><input type="checkbox" name="notifyHr" defaultChecked/><span>Notify <strong>HR</strong> with login &amp; onboarding details</span></label>
            <label className="chk-inline" style={{margin:0}}><input type="checkbox" name="notifyManager" defaultChecked/><span>Notify <strong>Reporting Manager</strong>{createFor?.manager_name?` (${createFor.manager_name})`:' (if assigned)'}</span></label>
            <label className="chk-inline" style={{margin:0}}><input type="checkbox" name="notifyEmployee" defaultChecked/><span>Notify <strong>Employee</strong> ({createFor?.email})</span></label>
          </div>
        </div>
        {error&&<div className="alert error" role="alert">{error}</div>}
      </form>
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
        <button type="button" className="button" onClick={()=>setCreateFor(null)}>Cancel</button>
        <button className="button primary" form="create-emp-acct" disabled={busy}>{busy?'Creating…':'Create account'}</button>
      </div>
    </Dialog>

    <Dialog open={!!managerFor} onClose={()=>setManagerFor(null)} title={`Reporting manager · ${managerFor?.display_name||''}`} sub="Choose who reviews this employee’s leave, missed punches, WFH, overtime, and roster swaps.">
      <form id="set-manager-form" onSubmit={submitManager}>
        <div className="form-section">
          <h4>Approval routing</h4>
          <div>Reporting manager (must hold Manager access){managerFor&&<AccountOptionSelect key={managerFor.id} kind="managers" name="managerEmployeeId" exclude={[managerFor.id]}/>}</div>
          <p className="muted" style={{fontSize:12,margin:0}}>Updating the reporting line immediately updates the Organization Chart and routes all future approvals to the new manager.</p>
        </div>
        {managerCount===0&&<div className="alert warn">No other employee currently has Manager access. Click “Make manager” on a team lead first.</div>}
        {error&&<div className="alert error" role="alert">{error}</div>}
      </form>
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
        <button type="button" className="button" onClick={()=>setManagerFor(null)}>Cancel</button>
        <button className="button primary" form="set-manager-form" disabled={busy||managerCount===0}>{busy?'Saving…':'Save reporting line'}</button>
      </div>
    </Dialog>

    <Dialog
      open={!!bulkMode}
      onClose={()=>{setBulkMode(null);setError('')}}
      wide
      title={bulkMode==='by_manager'?'Transfer all direct reports between managers':`Bulk reassign manager · ${validSelected.length} employee(s)`}
      sub="Updates reporting lines atomically in one transaction with circular-hierarchy protection and full audit logging."
    >
      <form id="bulk-manager-form" onSubmit={submitBulkReassign}>
        {bulkMode==='by_manager'&&<div className="form-section">
          <h4>Outgoing manager</h4>
          <div>Move all direct reports currently assigned to<AccountOptionSelect kind="outgoing" value={fromManagerId} onChange={id=>{setFromManagerId(id);setToManagerId('')}}/></div>
        </div>}

        {bulkMode==='selected'&&<div className="form-section">
          <h4>Selected employees ({validSelected.length})</h4>
          <p className="muted" style={{fontSize:12,margin:0}}>
            {list.filter(e=>validSelected.includes(e.id)).slice(0,8).map(e=>e.display_name).join(', ')}
            {validSelected.length>8?` + ${validSelected.length-8} more`:''}
          </p>
        </div>}

        <div className="form-section">
          <h4>New reporting manager</h4>
          <div>Target manager (must hold active Manager access){bulkMode&&<AccountOptionSelect key={bulkMode} kind="managers" value={toManagerId} onChange={setToManagerId} exclude={bulkMode==='by_manager'?[fromManagerId]:[]}/>}</div>
          <label>Audit reason (optional)
            <input value={bulkReason} onChange={e=>setBulkReason(e.target.value)} maxLength={500} placeholder="e.g. Q2 org restructuring / manager transition"/>
          </label>
          <p className="muted" style={{fontSize:12,margin:0}}>Self-assignments and circular reporting chains are automatically skipped and reported back.</p>
        </div>
        {error&&<div className="alert error" role="alert">{error}</div>}
      </form>
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
        <button type="button" className="button" onClick={()=>setBulkMode(null)}>Cancel</button>
        <button className="button primary" form="bulk-manager-form" disabled={busy||!toManagerId||(bulkMode==='by_manager'&&!fromManagerId)}>
          <ArrowRightLeft size={14}/>{busy?'Reassigning…':'Apply reassignment'}
        </button>
      </div>
    </Dialog>

    <Dialog open={!!linkFor} onClose={()=>setLinkFor(null)} title={`Link existing account · ${linkFor?.display_name||''}`} sub="Connect an unlinked administrator or user account to this employee record.">
      <form id="link-acct-form" onSubmit={submitLink}>
        <div className="form-section">
          <h4>Available unlinked accounts</h4>
          <div>Unlinked sign-in account{linkFor&&<AccountOptionSelect key={linkFor.id} kind="unlinked" name="userId"/>}</div>
        </div>
        {error&&<div className="alert error" role="alert">{error}</div>}
      </form>
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
        <button type="button" className="button" onClick={()=>setLinkFor(null)}>Cancel</button>
        <button className="button primary" form="link-acct-form" disabled={busy}>{busy?'Linking…':'Link account'}</button>
      </div>
    </Dialog>

    <AdminResetPasswordDialog
      target={resetFor}
      onClose={()=>setResetFor(null)}
      onDone={m=>setMessage(m)}
    />

    <Dialog open={!!mfaResetFor} onClose={()=>{setMfaResetFor(null);setError('')}} title={`Reset 2FA · ${mfaResetFor?.displayName||''}`} sub="Clears this user’s enrolled TOTP secret and recovery codes so they can sign in and re-enroll on a new device. Logged in the security audit trail.">
      <form id="emp-mfa-reset-form" onSubmit={submitMfaReset}>
        <label>Audit reason (required)
          <input value={mfaResetReason} onChange={e=>setMfaResetReason(e.target.value)} required minLength={3} maxLength={400} placeholder="e.g. Employee replaced phone and lost authenticator app"/>
        </label>
        {error&&<div className="alert error" role="alert">{error}</div>}
      </form>
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
        <button type="button" className="button" onClick={()=>setMfaResetFor(null)}>Cancel</button>
        <button className="button danger" form="emp-mfa-reset-form" disabled={busy||mfaResetReason.trim().length<3}>{busy?'Resetting…':'Confirm 2FA Reset'}</button>
      </div>
    </Dialog>
  </div>;
}
