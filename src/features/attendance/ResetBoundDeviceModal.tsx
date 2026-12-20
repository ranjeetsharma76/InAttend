import {RotateCcw,Smartphone} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../../api';
import {notifyToast} from '../../components/Toast';
import {Dialog} from '../../components/ui';

export function ResetBoundDeviceModal({
  open,
  employeeId,
  employeeName,
  boundDeviceId,
  rowVersion,
  onClose,
  onReset,
}:{
  open:boolean;
  employeeId:string;
  employeeName:string;
  boundDeviceId:string|null;
  rowVersion?:number;
  onClose:()=>void;
  onReset:()=>Promise<void>|void;
}){
  const [reason,setReason]=useState('');
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');

  async function submit(e:FormEvent){
    e.preventDefault();
    if(!reason.trim()||busy)return;
    setBusy(true);setErr('');
    try{
      await api(`/employees/${employeeId}/reset-device`,{
        method:'POST',
        body:JSON.stringify({
          reason:reason.trim(),
          ...(rowVersion!==undefined?{rowVersion}:{}),
        }),
      });
      notifyToast(`Bound mobile device reset for ${employeeName}.`,'ok');
      setReason('');
      await onReset();
      onClose();
    }catch(x){
      setErr((x as Error).message);
    }finally{
      setBusy(false);
    }
  }

  return <Dialog
    open={open}
    onClose={onClose}
    title="Reset bound mobile device"
    sub={`Unbind primary device for ${employeeName}. Their next mobile or QR punch will bind a new device ID.`}
    footer={<>
      <button type="button" className="button" onClick={onClose}>Cancel</button>
      <button type="submit" form="reset-device-form" className="button danger" disabled={busy||!reason.trim()}>
        <RotateCcw size={13}/>{busy?'Resetting…':'Confirm device reset'}
      </button>
    </>}
  >
    <form id="reset-device-form" onSubmit={submit}>
      <div className="info-strip" style={{marginBottom:12,display:'flex',alignItems:'center',gap:8}}>
        <Smartphone size={14}/>
        <span>Current primary device: <strong className="mono">{boundDeviceId||'None bound'}</strong></span>
      </div>
      <label>Reset reason (mandatory audit log)
        <textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={300} required placeholder="Employee replaced lost handset / upgraded phone"/>
      </label>
      {err&&<div className="alert error" role="alert" style={{marginTop:10}}>{err}</div>}
    </form>
  </Dialog>;
}
