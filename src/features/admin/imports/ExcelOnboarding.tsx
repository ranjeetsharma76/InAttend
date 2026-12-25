import {useState} from 'react';
import {FileSpreadsheet,CheckCircle2} from 'lucide-react';
import {api} from '../../../api';
import {Panel} from '../../../components/ui';
import {readOnboarding} from './readOnboarding';

type Input=Awaited<ReturnType<typeof readOnboarding>>;
type Preview={preview:string;employees:{row:number;number:string;name:string;manager:string;site:string;shift:string;off:string;from:string;to:string;days:number}[]};
type Saved={imported:number;managers:number;rosters:number};
const endpoint='/imports/onboarding';

export function ExcelOnboarding(){
  const [batch,setBatch]=useState<(Preview&{rows:Input})|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState<Saved|null>(null);
  async function load(file:File){
    setBusy(true);setBatch(null);setSaved(null);setError('');
    try{
      const rows=await readOnboarding(file);
      const result=await api<Preview>(endpoint,{method:'POST',body:JSON.stringify({rows})});
      setBatch({...result,rows});
    }catch(e){setError((e as Error).message||'Unable to read workbook.')}
    finally{setBusy(false)}
  }
  async function commit(){
    if(!batch||busy)return;
    setError('');setBusy(true);
    try{
      const {rows,preview}=batch;
      setSaved(await api<Saved>(endpoint,{method:'POST',body:JSON.stringify({rows,preview})}));
      setBatch(null);
    }catch(e){setError((e as Error).message||'Unable to confirm import.')}
    finally{setBusy(false)}
  }
  async function downloadTemplate(){
    try{
      const [{onboardingWorkbookEntries},{buildZipBlob,triggerBlobDownload}]=await Promise.all([
        import('../../../../shared/onboardingWorkbook.js'),import('../../../lib/zipBuilder'),
      ]);
      const zip=buildZipBlob(onboardingWorkbookEntries());
      triggerBlobDownload(new Blob([zip],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),'InAttend-employee-onboarding.xlsx');
    }catch{setError('Unable to create the workbook template. Please try again.')}
  }
  return <Panel title="Onboard from Excel" sub="Create employee records, reporting lines, shift assignments and the first 30 days of published rosters together.">
    <div className="panel-body" style={{display:'grid',gridTemplateColumns:'minmax(0, 1fr)',gap:16}}>
      <div><button className="button" type="button" onClick={()=>void downloadTemplate()} disabled={busy}>Download Excel template</button></div>
      <label><strong><FileSpreadsheet size={16}/> InAttend employee workbook</strong>
        <input type="file" accept=".xlsx" disabled={busy} onChange={e=>{
          const file=e.target.files?.[0];e.target.value='';if(file)void load(file);
        }}/>
      </label>
      <div className="muted">Use the Employees sheet for up to 500 new employees. Enter a manager’s employee number or leave it blank if the employee has no manager. Weekly offs come from Lists or the site calendar. An optional weekly_off_days column overrides them with values such as Sat, Sun or Site.</div>
      {busy&&<div role="status">{batch?'Saving employees and publishing rosters…':'Checking workbook…'}</div>}
      {error&&<div role="alert" className="alert error">{error}</div>}
      {saved&&<div role="status" className="info-strip"><CheckCircle2 size={17}/> Onboarded {saved.imported} employees with {saved.managers} reporting lines and {saved.rosters} published roster entries. Set up logins in Accounts &amp; Reporting.</div>}
      {batch&&<>
        <strong>Review {batch.employees.length} employees · {batch.employees.filter(r=>r.manager).length} reporting lines · {batch.employees.reduce((n,r)=>n+r.days,0)} workdays</strong>
        <div style={{overflow:'auto',maxHeight:'45vh'}}>
          <table style={{width:'100%',whiteSpace:'nowrap'}}>
            <thead><tr>{['Row','Employee','Manager','Site','Shift','Weekly offs','Roster period','Workdays'].map(h=><th key={h}>{h}</th>)}</tr></thead>
            <tbody>{batch.employees.map((r,i)=><tr key={r.number}>
              <td>{r.row}</td><td>{r.name} · {r.number}</td><td>{r.manager?r.manager+' · '+batch.rows[i].manager:'No manager'}</td>
              <td>{r.site}</td><td>{r.shift}</td><td>{r.off}</td><td>{r.from} – {r.to}</td><td>{r.days}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className="muted">Schedules start today or on the joining date, whichever is later. No sign-ins or payroll records will be created.</div>
        <div className="inline-actions">
          <button className="button primary" type="button" disabled={busy} onClick={()=>void commit()}>Confirm onboarding</button>
          <button className="button" type="button" disabled={busy} onClick={()=>{setBatch(null);setError('')}}>Cancel</button>
        </div>
      </>}
    </div>
  </Panel>
}
