import {EmployeeOptionSelect} from '../components/EmployeeOptionSelect';
import {Clock3} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {Panel,Pill} from '../components/ui';
import {hm,ymd} from '../lib/time';

type Employee={id:string;display_name:string;employee_number:string};
type Preview={workedMinutes:number;punchCount:number;lateMinutes:number|null;earlyMinutes:number|null;arrivalOutcome:string;exceptions:string[];note:string};

export function ShiftPreview(){
  const [result,setResult]=useState<Preview|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const today=ymd(new Date());

  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setResult(null);setError('');setBusy(true);
    const form=new FormData(e.currentTarget);
    try{
      const fields=['shiftStartUtc','shiftEndUtc','captureStartUtc','captureEndUtc'];
      const body:Record<string,string>={employeeId:String(form.get('employeeId'))};
      for(const name of fields){
        const value=String(form.get(name));
        if(!value)throw new Error('Complete all shift and capture times.');
        body[name]=new Date(value).toISOString();
      }
      setResult(await api<Preview>('/attendance/shift-preview',{method:'POST',body:JSON.stringify(body)}));
    }catch(err){setError((err as Error).message)}finally{setBusy(false)}
  }

  return <Panel title="Shift window simulator" sub="Test how punches pair against a custom day or overnight shift window.">
    <form className="panel-body" onSubmit={submit}>
      <div>Employee<EmployeeOptionSelect name="employeeId"/></div>
      <div className="sub-grid-2">
        <label>Shift start<input name="shiftStartUtc" type="datetime-local" defaultValue={`${today}T09:00`} required/></label>
        <label>Shift end<input name="shiftEndUtc" type="datetime-local" defaultValue={`${today}T18:00`} required/></label>
      </div>
      <div className="sub-grid-2">
        <label>Capture from<input name="captureStartUtc" type="datetime-local" defaultValue={`${today}T08:00`} required/></label>
        <label>Capture until<input name="captureEndUtc" type="datetime-local" defaultValue={`${today}T19:30`} required/></label>
      </div>
      <button className="button primary sm" disabled={busy}><Clock3 size={13}/>{busy?'Testing…':'Run preview'}</button>
      {error&&<div className="alert error" role="alert" style={{marginTop:12}}>{error}</div>}
      {result&&<div className="summary-result" role="status" style={{marginTop:14}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,marginBottom:8}}>
          <strong className="mono" style={{fontSize:16}}>{hm(result.workedMinutes)} worked</strong>
          <Pill tone={result.exceptions.length?'warn':'ok'}>{result.arrivalOutcome}</Pill>
        </div>
        <dl className="kv">
          <dt>Punches</dt><dd className="mono">{result.punchCount}</dd>
          <dt>Late / Early</dt><dd className="mono">{result.lateMinutes??0}m / {result.earlyMinutes??0}m</dd>
          <dt>Exceptions</dt><dd>{result.exceptions.length?result.exceptions.join(', '):'None'}</dd>
        </dl>
      </div>}
    </form>
  </Panel>;
}
