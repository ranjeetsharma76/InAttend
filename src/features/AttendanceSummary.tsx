import { useState, type FormEvent } from 'react';
import { api } from '../api';
type Employee={id:string;display_name:string;employee_number:string};
type Summary={date:string;timeZone:string;site:string;workedMinutes:number;punchCount:number;exceptions:string[];note:string};
export function AttendanceSummary({employees}:{employees:Employee[]}) {
 const [result,setResult]=useState<Summary|null>(null),[error,setError]=useState('');
 async function run(e:FormEvent<HTMLFormElement>){e.preventDefault();setError('');setResult(null);const d=new FormData(e.currentTarget);try{setResult(await api<Summary>(`/attendance-summary?${new URLSearchParams({employeeId:String(d.get('employeeId')),date:String(d.get('date'))})}`))}catch(e){setError((e as Error).message)}}
 return <section className="panel form-panel block"><div className="panel-head"><div><h2>Daily evidence summary</h2><p>Uses the employee's site assignment on the selected date; this is not a shift or policy calculation.</p></div></div><form onSubmit={run}><label>Employee<select name="employeeId" required defaultValue=""><option value="" disabled>Select employee</option>{employees.map(x=><option key={x.id} value={x.id}>{x.display_name} · {x.employee_number}</option>)}</select></label><label>Site-local date<input name="date" type="date" required/></label><button className="button primary" disabled={!employees.length}>Summarize</button></form>{error&&<p role="alert">{error}</p>}{result&&<div className="summary-result" role="status"><strong>{Math.floor(result.workedMinutes/60)}h {result.workedMinutes%60}m paired time</strong><p>{result.site} · {result.timeZone}</p><p>{result.punchCount} punches · {result.exceptions.length?result.exceptions.join(', '):'No pairing exceptions'}</p><p>{result.note}</p></div>}</section>
}
