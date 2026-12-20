import {Check,Copy,KeyRound,Laptop,LogOut,RefreshCw,Search,ShieldAlert,ShieldCheck,Sparkles,Users} from 'lucide-react';
import {useMemo,useState,type FormEvent} from 'react';
import {api} from '../api';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,Panel,Pill,useData} from '../components/ui';
import {dateTime} from '../lib/time';

export type ActiveSessionRow={
  sessionId:string;
  userId:string;
  username:string;
  displayName:string;
  baseRole:string;
  roles:string[];
  isAdmin:boolean;
  createdAt:string|null;
  lastSeenAt:string|null;
  expiresAt:string;
  ipAddress:string|null;
  userAgent:string|null;
  isCurrent:boolean;
};

export function summarizeUserAgent(ua:string|null|undefined):string{
  if(!ua||!ua.trim())return 'Unknown client';
  const s=ua;
  let browser='Web client';
  if(/Edg\//i.test(s))browser='Edge';
  else if(/Chrome\//i.test(s)&&!/Chromium/i.test(s))browser='Chrome';
  else if(/Firefox\//i.test(s))browser='Firefox';
  else if(/Safari\//i.test(s)&&!/Chrome/i.test(s))browser='Safari';
  else if(/curl|node|undici|postman|insomnia/i.test(s))browser='API / CLI';

  let os='';
  if(/Windows/i.test(s))os='Windows';
  else if(/Macintosh|Mac OS X/i.test(s))os='macOS';
  else if(/Android/i.test(s))os='Android';
  else if(/iPhone|iPad|iOS/i.test(s))os='iOS';
  else if(/Linux/i.test(s))os='Linux';

  return os?`${browser} · ${os}`:browser;
}

export function generateStrongPassword(len=16):string{
  const upper='ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower='abcdefghijkmnopqrstuvwxyz';
  const digits='23456789';
  const symbols='!@#$%^&*-_+=';
  const all=upper+lower+digits+symbols;
  const pick=(charset:string)=>{
    const buf=new Uint32Array(1);
    crypto.getRandomValues(buf);
    return charset[buf[0]%charset.length];
  };
  const chars=[pick(upper),pick(lower),pick(digits),pick(symbols)];
  while(chars.length<len)chars.push(pick(all));
  for(let i=chars.length-1;i>0;i--){
    const buf=new Uint32Array(1);
    crypto.getRandomValues(buf);
    const j=buf[0]%(i+1);
    [chars[i],chars[j]]=[chars[j],chars[i]];
  }
  return chars.join('');
}

export function AdminResetPasswordDialog({
  target,
  onClose,
  onDone
}:{
  target:{userId:string;displayName:string;username:string}|null;
  onClose:()=>void;
  onDone:(msg:string)=>void;
}){
  const [password,setPassword]=useState('');
  const [reason,setReason]=useState('');
  const [copied,setCopied]=useState(false);
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');

  function handleGenerate(){
    const pw=generateStrongPassword(16);
    setPassword(pw);
    setCopied(false);
  }

  async function copyPassword(){
    if(!password)return;
    try{
      await navigator.clipboard.writeText(password);
      setCopied(true);
      setTimeout(()=>setCopied(false),1800);
    }catch{
      // Clipboard may be restricted in non-HTTPS contexts
    }
  }

  async function submit(e:FormEvent){
    e.preventDefault();
    if(!target)return;
    setBusy(true);setErr('');
    try{
      const out=await api<{reset:boolean;revokedSessions:number}>(`/access/users/${target.userId}/reset-password`,{
        method:'POST',
        body:JSON.stringify({newPassword:password,reason:reason.trim()||undefined})
      });
      setPassword('');setReason('');setCopied(false);
      onDone(`Password reset for ${target.displayName} (${target.username}). ${out.revokedSessions} active session(s) signed out.`);
      onClose();
    }catch(x){
      setErr((x as Error).message);
    }finally{
      setBusy(false);
    }
  }

  return <Dialog
    open={!!target}
    onClose={()=>{setPassword('');setReason('');setErr('');setCopied(false);onClose()}}
    wide
    title={`Reset password · ${target?.displayName||''}`}
    sub={target?`Set a new temporary password for ${target.username}. All active sessions for this user are revoked immediately.`:''}
  >
    <form id="admin-reset-password-form" onSubmit={submit}>
      <div className="form-section">
        <h4>New temporary password</h4>
        <div style={{display:'flex',gap:8,alignItems:'flex-end',flexWrap:'wrap'}}>
          <label style={{flex:1,minWidth:220,marginBottom:0}}>
            New password (min 12 chars: upper, lower, number, symbol)
            <input
              type="text"
              value={password}
              onChange={e=>{setPassword(e.target.value);setCopied(false)}}
              required
              minLength={12}
              autoComplete="new-password"
              className="mono"
              placeholder="Click Generate or type a strong password"
            />
          </label>
          <button type="button" className="button" onClick={handleGenerate}><Sparkles size={13}/>Generate</button>
          <button type="button" className="button" disabled={!password} onClick={()=>void copyPassword()}>
            {copied?<><Check size={13}/>Copied</>:<><Copy size={13}/>Copy</>}
          </button>
        </div>
      </div>

      <div className="form-section">
        <h4>Security audit note</h4>
        <label>
          Reason for reset (recorded in immutable audit trail)
          <input
            value={reason}
            onChange={e=>setReason(e.target.value)}
            maxLength={500}
            placeholder="e.g. Verified employee locked out after device replacement"
          />
        </label>
        <p className="muted" style={{fontSize:12,margin:0}}>Share the temporary password over a verified channel and ask the user to change it immediately in My Account.</p>
      </div>
      {err&&<div className="alert error" role="alert">{err}</div>}
    </form>
    <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
      <button type="button" className="button" onClick={onClose}>Cancel</button>
      <button className="button primary" form="admin-reset-password-form" disabled={busy||password.length<12}>
        <KeyRound size={14}/>{busy?'Resetting…':'Reset password & revoke sessions'}
      </button>
    </div>
  </Dialog>;
}

export function ActiveSessionsPanel({
  title='Active sign-in sessions',
  sub='Monitor active sessions across the organization and terminate compromised or stale logins immediately.'
}:{
  title?:string;
  sub?:string;
}){
  const sessions=useData(()=>api<{items:ActiveSessionRow[]}>('/access/sessions'),[]);
  const [search,setSearch]=useState('');
  const [scope,setScope]=useState<'all'|'admins'|'employees'>('all');
  const [busyId,setBusyId]=useState('');
  const [msg,setMsg]=useState('');
  const [err,setErr]=useState('');

  const list=sessions.data?.items||[];
  const distinctUsers=useMemo(()=>new Set(list.map(s=>s.userId)).size,[list]);
  const adminSessions=useMemo(()=>list.filter(s=>s.isAdmin).length,[list]);
  const multiSessionUsers=useMemo(()=>{
    const counts=new Map<string,number>();
    for(const s of list)counts.set(s.userId,(counts.get(s.userId)||0)+1);
    return [...counts.values()].filter(c=>c>1).length;
  },[list]);

  const filtered=useMemo(()=>list.filter(s=>{
    if(scope==='admins'&&!s.isAdmin)return false;
    if(scope==='employees'&&s.isAdmin)return false;
    if(search.trim()){
      const q=search.trim().toLowerCase();
      if(!`${s.displayName} ${s.username} ${s.roles.join(' ')} ${s.ipAddress||''} ${s.userAgent||''}`.toLowerCase().includes(q))return false;
    }
    return true;
  }),[list,scope,search]);

  async function revokeOne(row:ActiveSessionRow){
    setBusyId(row.sessionId);setErr('');setMsg('');
    try{
      await api(`/access/sessions/${row.sessionId}`,{method:'DELETE'});
      setMsg(`Revoked session for ${row.displayName} (${row.username}).`);
      await sessions.reload();
    }catch(x){setErr((x as Error).message)}
    finally{setBusyId('')}
  }

  async function revokeAllForUser(row:ActiveSessionRow){
    setBusyId(`user:${row.userId}`);setErr('');setMsg('');
    try{
      const out=await api<{revoked:number}>(`/access/users/${row.userId}/revoke-sessions`,{method:'POST',body:JSON.stringify({reason:'Revoked by administrator'})});
      setMsg(`Signed out ${out.revoked} active session(s) for ${row.displayName}.`);
      await sessions.reload();
    }catch(x){setErr((x as Error).message)}
    finally{setBusyId('')}
  }

  return <div className="stack">
    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}

    <Kpis items={[
      {label:'Active sessions',value:list.length,sub:'Unexpired sign-in tokens',tone:'info',icon:Laptop,onClick:()=>setScope('all')},
      {label:'Signed-in users',value:distinctUsers,sub:'Unique accounts active',tone:'ok',icon:Users},
      {label:'Admin sessions',value:adminSessions,sub:'Privileged workspace tokens',tone:adminSessions?'violet':'neutral',icon:ShieldCheck,onClick:()=>setScope('admins')},
      {label:'Multi-device users',value:multiSessionUsers,sub:'Signed in on 2+ devices',tone:multiSessionUsers?'warn':'neutral',icon:ShieldAlert}
    ]}/>

    <Panel
      title={title}
      sub={sub}
      actions={<span className="inline-actions">
        <div className="seg-filter" role="group" aria-label="Filter sessions">
          <button type="button" className={scope==='all'?'active':''} onClick={()=>setScope('all')}>All ({list.length})</button>
          <button type="button" className={scope==='admins'?'active':''} onClick={()=>setScope('admins')}>Admins</button>
          <button type="button" className={scope==='employees'?'active':''} onClick={()=>setScope('employees')}>Standard</button>
        </div>
        <button type="button" className="button sm" onClick={()=>void sessions.reload()}><RefreshCw size={13}/>Refresh</button>
      </span>}
    >
      <div className="toolbar">
        <div className="search"><Search size={14}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search account, username, IP, browser…" aria-label="Search active sessions"/></div>
        <span className="count">{filtered.length} session(s)</span>
      </div>
      {sessions.loading?<Loading/>:sessions.error?<ErrorState error={sessions.error} retry={sessions.reload}/>:
        <DataGrid label="Active sessions" rows={filtered} rowKey={s=>s.sessionId} empty="No active sessions match this filter." columns={[
          {id:'user',label:'Account',render:s=><>
            <strong>{s.displayName}</strong>
            <small className="mono">{s.username}{s.isCurrent?' · This device':''}</small>
          </>},
          {id:'roles',label:'Access',render:s=><span className="inline-actions">
            {s.isCurrent&&<Pill tone="ok">Current</Pill>}
            {s.isAdmin?<Pill tone="violet">Admin</Pill>:<Pill tone="info">{s.roles.includes('manager')?'Manager':'Employee'}</Pill>}
          </span>},
          {id:'client',label:'Client / Browser',render:s=><span title={s.userAgent||''}>{summarizeUserAgent(s.userAgent)}</span>},
          {id:'ip',label:'IP Address',render:s=><span className="mono">{s.ipAddress||'—'}</span>},
          {id:'last',label:'Last active',render:s=><span className="mono">{s.lastSeenAt?dateTime(s.lastSeenAt):s.createdAt?dateTime(s.createdAt):'—'}</span>},
          {id:'exp',label:'Expires',render:s=><span className="mono">{dateTime(s.expiresAt)}</span>},
          {id:'act',label:'Actions',render:s=>s.isCurrent?<span className="muted" style={{fontSize:12}}>Active now</span>:<span className="inline-actions">
            <button type="button" className="button sm danger" disabled={busyId===s.sessionId} onClick={()=>void revokeOne(s)}><LogOut size={12}/>Revoke</button>
            <button type="button" className="button sm" disabled={busyId===`user:${s.userId}`} onClick={()=>void revokeAllForUser(s)}>Revoke all</button>
          </span>}
        ]}/>}
    </Panel>
  </div>;
}
