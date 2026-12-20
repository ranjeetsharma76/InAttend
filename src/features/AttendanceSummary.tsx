import {EmployeeOptionSelect} from '../components/EmployeeOptionSelect';
import {Search} from 'lucide-react';
import {useState,type FormEvent} from 'react';
import {api} from '../api';
import {Panel,Pill} from '../components/ui';
import {hm,ymd} from '../lib/time';

type Employee={id:string;display_name:string;employee_number:string};
type Summary={date:string;timeZone:string;site:string;workedMinutes:number;punchCount:number;exceptions:string[];note:string};

export function AttendanceSummary(){
  const [result,setResult]=useState<Summary|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);

  async function run(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setError('');setResult(null);setBusy(true);
    const d=new FormData(e.currentTarget);
    try{
      setResult(await api<Summary>(`/attendance-summary?${new URLSearchParams({employeeId:String(d.get('employeeId')),date:String(d.get('date'))})}`));
    }catch(err){setError((err as Error).message)}finally{setBusy(false)}
  }

  return <Panel title="Daily punch inspector" sub="Inspect paired work time for a specific employee and site-local date.">
    <form className="panel-body" onSubmit={run}>
      <div className="sub-grid-2">
        <div>Employee<EmployeeOptionSelect name="employeeId"/></div>
        <label>Date<input name="date" type="date" defaultValue={ymd(new Date())} required/></label>
      </div>
      <button className="button primary sm" disabled={busy}><Search size={13}/>{busy?'Checking…':'Check day'}</button>
      {error&&<div className="alert error" role="alert" style={{marginTop:12}}>{error}</div>}
      {result&&<div className="summary-result" role="status" style={{marginTop:14}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,marginBottom:8}}>
          <strong className="mono" style={{fontSize:16}}>{hm(result.workedMinutes)} worked</strong>
          <Pill tone={result.exceptions.length?'warn':'ok'}>{result.exceptions.length?'Has exceptions':'Clean pair'}</Pill>
        </div>
        <dl className="kv">
          <dt>Site &amp; Zone</dt><dd>{result.site} · <span className="mono">{result.timeZone}</span></dd>
          <dt>Punches found</dt><dd className="mono">{result.punchCount}</dd>
          <dt>Exceptions</dt><dd>{result.exceptions.length?result.exceptions.join(', '):'None'}</dd>
        </dl>
      </div>}
    </form>
  </Panel>;
}
