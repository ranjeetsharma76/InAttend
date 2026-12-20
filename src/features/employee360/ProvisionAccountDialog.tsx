import {KeyRound,RefreshCw} from 'lucide-react';
import {useEffect,useState,type FormEvent} from 'react';
import {api} from '../../api';
import {Dialog} from '../../components/ui';

function generateInitialPassword():string{
  const upper='ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower='abcdefghijkmnopqrstuvwxyz';
  const digits='23456789';
  const symbols='!@#$%&*?';
  const all=upper+lower+digits+symbols;
  const pick=(chars:string)=>{
    const arr=new Uint32Array(1);
    crypto.getRandomValues(arr);
    return chars[arr[0]%chars.length];
  };
  const chars=[pick(upper),pick(lower),pick(digits),pick(symbols)];
  for(let i=0;i<10;i++)chars.push(pick(all));
  for(let i=chars.length-1;i>0;i--){
    const arr=new Uint32Array(1);
    crypto.getRandomValues(arr);
    const j=arr[0]%(i+1);
    [chars[i],chars[j]]=[chars[j],chars[i]];
  }
  return chars.join('');
}

export function ProvisionAccountDialog({
  open,
  employee,
  managerName,
  panelClassName,
  onClose,
  onProvisioned,
}:{
  open:boolean;
  employee:{id:string;employeeNumber:string;displayName:string;email:string};
  managerName?:string|null;
  panelClassName?:string;
  onClose:()=>void;
  onProvisioned:(username:string)=>Promise<void>|void;
}){
  const defaultUsername=employee.email.split('@')[0]?.toLowerCase().replace(/[^a-z0-9._-]/g,'')||'';
  const [username,setUsername]=useState(defaultUsername);
  const [role,setRole]=useState<'employee'|'manager'>('employee');
  const [password,setPassword]=useState('');
  const [notifyHr,setNotifyHr]=useState(true);
  const [notifyManager,setNotifyManager]=useState(true);
  const [notifyEmployee,setNotifyEmployee]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');

  useEffect(()=>{
    if(!open)return;
    setUsername(employee.email.split('@')[0]?.toLowerCase().replace(/[^a-z0-9._-]/g,'')||'');
    setRole('employee');
    setPassword('');
    setNotifyHr(true);
    setNotifyManager(true);
    setNotifyEmployee(true);
    setError('');
  },[open,employee.id,employee.email]);

  async function handleSubmit(e:FormEvent){
    e.preventDefault();
    setError('');
    setBusy(true);
    try{
      const cleanUser=username.trim().toLowerCase();
      await api('/employee-accounts',{
        method:'POST',
        body:JSON.stringify({
          employeeId:employee.id,
          username:cleanUser,
          role,
          password,
          notifyHr,
          notifyManager,
          notifyEmployee,
        }),
      });
      await onProvisioned(cleanUser);
    }catch(err){
      setError((err as Error).message);
    }finally{
      setBusy(false);
    }
  }

  return <Dialog
    open={open}
    onClose={onClose}
    panelClassName={panelClassName}
    title={`Provision sign-in · ${employee.displayName}`}
    sub={`Bind a self-service login to ${employee.employeeNumber} (${employee.email})`}
    footer={<>
      <button type="button" className="button" onClick={onClose}>Cancel</button>
      <button className="button primary" form="emp360-provision-form" disabled={busy}>
        <KeyRound size={13}/>{busy?'Provisioning…':'Provision account'}
      </button>
    </>}
  >
    <form id="emp360-provision-form" onSubmit={handleSubmit}>
      <div className="form-section">
        <h4>Account credentials</h4>
        <div className="sub-grid-2">
          <label>Username
            <input
              value={username}
              onChange={e=>setUsername(e.target.value)}
              required
              minLength={3}
              maxLength={100}
              placeholder="e.g. ananya.rao"
            />
          </label>
          <label>Access level
            <select value={role} onChange={e=>setRole(e.target.value as 'employee'|'manager')}>
              <option value="employee">Employee (My Workspace)</option>
              <option value="manager">Manager (Team + My Workspace)</option>
            </select>
          </label>
        </div>
        <label>Initial password
          <div style={{display:'flex',gap:6,alignItems:'center'}}>
            <input
              type="text"
              value={password}
              onChange={e=>setPassword(e.target.value)}
              minLength={12}
              required
              autoComplete="new-password"
              placeholder="Min 12 chars with upper, lower, number, symbol"
              style={{flex:1}}
            />
            <button
              type="button"
              className="button sm"
              onClick={()=>setPassword(generateInitialPassword())}
              title="Generate strong initial password"
            >
              <RefreshCw size={12}/>Generate
            </button>
          </div>
        </label>
        <p className="muted" style={{fontSize:12,margin:0}}>
          Employee code <strong className="mono">{employee.employeeNumber}</strong> will be linked immediately for attendance, leave, and payslips.
        </p>
      </div>

      <div className="form-section" style={{marginBottom:0}}>
        <h4>Onboarding notifications</h4>
        <div style={{display:'grid',gap:8}}>
          <label className="chk-inline" style={{margin:0}}>
            <input type="checkbox" checked={notifyHr} onChange={e=>setNotifyHr(e.target.checked)}/>
            <span>Notify <strong>HR</strong> with provisioning confirmation</span>
          </label>
          <label className="chk-inline" style={{margin:0}}>
            <input type="checkbox" checked={notifyManager} onChange={e=>setNotifyManager(e.target.checked)}/>
            <span>Notify <strong>Reporting Manager</strong>{managerName?` (${managerName})`:''}</span>
          </label>
          <label className="chk-inline" style={{margin:0}}>
            <input type="checkbox" checked={notifyEmployee} onChange={e=>setNotifyEmployee(e.target.checked)}/>
            <span>Notify <strong>Employee</strong> ({employee.email})</span>
          </label>
        </div>
      </div>

      {error&&<div className="alert error" role="alert" style={{marginTop:12}}>{error}</div>}
    </form>
  </Dialog>;
}
