import {AlertTriangle,CheckCircle2,Download,FileSpreadsheet,Upload} from 'lucide-react';
import {useRef,useState,type ChangeEvent} from 'react';
import {api} from '../api';
import {Dialog,Pill} from '../components/ui';

type ImportRow={
  employeeNumber:string;displayName:string;email:string;phone:string;whatsappNumber:string;hireDate:string;
  site:string;department:string;designation:string;costCentre:string;employmentType:string;
  workMode:string;accessMode:string;biometricCode:string;
};
type RowResult={
  row:number;ok:boolean;employeeNumber:string;displayName:string;
  siteName?:string|null;departmentName?:string|null;designationName?:string|null;accessMode?:string;error?:string;
};
type DryRunResponse={dryRun:boolean;total:number;valid:number;invalid:number;results:RowResult[]};

function parseCsvLine(line:string):string[]{
  const out:string[]=[];
  let cur='',inQuotes=false;
  for(let i=0;i<line.length;i++){
    const ch=line[i];
    if(inQuotes){
      if(ch==='"'&&line[i+1]==='"'){cur+='"';i++;}
      else if(ch==='"')inQuotes=false;
      else cur+=ch;
    }else{
      if(ch==='"')inQuotes=true;
      else if(ch===','){out.push(cur.trim());cur='';}
      else cur+=ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseCsvText(raw:string):ImportRow[]{
  const clean=raw.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/\r/g,'\n');
  const lines=clean.split('\n').map(l=>l.trim()).filter(Boolean);
  if(lines.length<2)return [];
  const headers=parseCsvLine(lines[0]).map(h=>h.toLowerCase().replace(/[^a-z0-9]+/g,'_'));
  const col=(names:string[])=>{for(const n of names){const idx=headers.indexOf(n);if(idx!==-1)return idx;}return -1;};
  const iNum=col(['employee_number','employee_code','emp_code','code','emp_id','id']);
  const iName=col(['display_name','full_name','name','employee_name']);
  const iEmail=col(['email','work_email','email_address']);
  const iPhone=col(['phone','mobile','mobile_number','phone_number']);
  const iWa=col(['whatsapp','whatsapp_number','mobile_whatsapp']);
  const iHire=col(['hire_date','join_date','joining_date','start_date','doj']);
  const iSite=col(['site','site_code','site_name','location','branch']);
  const iDept=col(['department','dept','department_code','department_name']);
  const iDesig=col(['designation','job_title','title','role']);
  const iCc=col(['cost_centre','cost_center','cc']);
  const iType=col(['employment_type','emp_type','type']);
  const iMode=col(['work_mode','attendance_mode','work_mode_default']);
  const iAccess=col(['access_mode','onboarding_mode']);
  const iBio=col(['biometric_code','biometric_id','kiosk_id','badge_id']);
  if(iNum===-1||iName===-1||iEmail===-1){
    throw new Error('CSV header must include employee_number, display_name, and email columns.');
  }
  const rows:ImportRow[]=[];
  for(let r=1;r<lines.length;r++){
    const cells=parseCsvLine(lines[r]);
    if(cells.every(c=>!c))continue;
    rows.push({
      employeeNumber:cells[iNum]||'',
      displayName:cells[iName]||'',
      email:cells[iEmail]||'',
      phone:iPhone!==-1?cells[iPhone]||'':'',
      whatsappNumber:iWa!==-1?cells[iWa]||'':'',
      hireDate:iHire!==-1?cells[iHire]||'':'',
      site:iSite!==-1?cells[iSite]||'':'',
      department:iDept!==-1?cells[iDept]||'':'',
      designation:iDesig!==-1?cells[iDesig]||'':'',
      costCentre:iCc!==-1?cells[iCc]||'':'',
      employmentType:iType!==-1?cells[iType]||'':'',
      workMode:iMode!==-1?cells[iMode]||'':'',
      accessMode:iAccess!==-1?cells[iAccess]||'':'',
      biometricCode:iBio!==-1?cells[iBio]||'':'',
    });
  }
  return rows;
}

const ACCESS_LABEL:Record<string,string>={
  ess_now:'ESS Now',
  preboarding_doj:'Preboarding (DOJ)',
  biometric_whatsapp_only:'Biometric/WhatsApp',
};

export function EmployeeCsvImport({open,onClose,onImported,sampleSite,sampleDept}:{open:boolean;onClose:()=>void;onImported:()=>void;sampleSite?:string;sampleDept?:string}){
  const fileRef=useRef<HTMLInputElement>(null);
  const [csvText,setCsvText]=useState('');
  const [parsedRows,setParsedRows]=useState<ImportRow[]>([]);
  const [preview,setPreview]=useState<DryRunResponse|null>(null);
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  const [doneMsg,setDoneMsg]=useState('');

  function resetAll(){
    setCsvText('');setParsedRows([]);setPreview(null);setErr('');setDoneMsg('');
    if(fileRef.current)fileRef.current.value='';
  }

  function downloadTemplate(){
    const today=new Date().toISOString().slice(0,10);
    const future=new Date(Date.now()+4*86400000).toISOString().slice(0,10);
    const site=sampleSite||'MAIN';
    const dept=sampleDept||'';
    const template=[
      'employee_number,display_name,email,phone,hire_date,site,department,designation,employment_type,attendance_mode,access_mode,biometric_id',
      `EMP-201,Ananya Verma,ananya.verma@company.com,+919876543210,${today},${site},${dept},,,Site,ess_now,BIO-201`,
      `EMP-202,Rohan Kulkarni,rohan.kulkarni@company.com,+919876543211,${future},${site},${dept},,,Field,preboarding_doj,BIO-202`
    ].join('\r\n')+'\r\n';
    const url=URL.createObjectURL(new Blob([template],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='inattend-employee-import-template.csv';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  async function validateText(text:string){
    setErr('');setDoneMsg('');setPreview(null);
    let rows:ImportRow[];
    try{rows=parseCsvText(text);}catch(x){setErr((x as Error).message);return;}
    if(!rows.length){setErr('No data rows found below the CSV header.');return;}
    if(rows.length>250){setErr('Maximum 250 employees per import batch.');return;}
    setParsedRows(rows);
    setBusy(true);
    try{
      const res=await api<DryRunResponse>('/employees/import',{method:'POST',body:JSON.stringify({rows,dryRun:true})});
      setPreview(res);
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  function handleFile(e:ChangeEvent<HTMLInputElement>){
    const file=e.target.files?.[0];
    if(!file)return;
    const reader=new FileReader();
    reader.onload=()=>{
      const txt=String(reader.result||'');
      setCsvText(txt);
      void validateText(txt);
    };
    reader.readAsText(file);
  }

  async function commitImport(onlyValid:boolean){
    if(!preview)return;
    const targetRows=onlyValid?parsedRows.filter((_,i)=>preview.results[i]?.ok):parsedRows;
    if(!targetRows.length)return;
    setBusy(true);setErr('');
    try{
      const r=await api<{imported:number}>('/employees/import',{method:'POST',body:JSON.stringify({rows:targetRows,dryRun:false})});
      setDoneMsg(`Successfully imported ${r.imported} employee(s) with site, onboarding checklist, and access defaults.`);
      setPreview(null);setParsedRows([]);setCsvText('');
      onImported();
    }catch(x){setErr((x as Error).message)}finally{setBusy(false)}
  }

  return <Dialog wide open={open} onClose={()=>{resetAll();onClose()}} title="Bulk import employees (CSV)" sub="Upload a CSV spreadsheet or paste rows below. Every row is validated against active sites, departments, designations, attendance modes, and duplicate codes before saving." footer={<>
    <button type="button" className="button" onClick={()=>{resetAll();onClose()}}>Close</button>
    {preview&&preview.valid>0&&preview.invalid>0&&<button type="button" className="button" disabled={busy} onClick={()=>void commitImport(true)}><Upload size={14}/>Import valid rows only ({preview.valid})</button>}
    {preview&&preview.valid>0&&preview.invalid===0&&<button type="button" className="button primary" disabled={busy} onClick={()=>void commitImport(false)}><Upload size={14}/>{busy?'Importing…':`Import ${preview.valid} employee(s)`}</button>}
  </>}>
    <div className="info-strip" style={{marginBottom:12}}>
      <FileSpreadsheet size={15}/>
      <span>Required: <strong>employee_number, display_name, email</strong>. Optional: <strong>phone, hire_date (DOJ), site, department, designation, attendance_mode (Site/WFH/Field), access_mode (ess_now/preboarding_doj/biometric_whatsapp_only), biometric_id</strong>.</span>
      <button type="button" className="button sm" style={{marginLeft:'auto'}} onClick={downloadTemplate}><Download size={13}/>Download template</button>
    </div>

    <div className="csv-drop">
      <input ref={fileRef} type="file" accept=".csv,text/csv" onChange={handleFile} aria-label="Choose CSV file"/>
    </div>

    <label style={{marginTop:10}}>Or paste CSV content directly
      <textarea
        rows={5}
        className="mono"
        value={csvText}
        onChange={e=>setCsvText(e.target.value)}
        placeholder={'employee_number,display_name,email,phone,hire_date,site,department,attendance_mode,access_mode\nEMP-201,Ananya Verma,ananya@company.com,+919876543210,2026-12-20,MAIN,Operations,Site,preboarding_doj'}
      />
    </label>

    <div style={{display:'flex',gap:8,alignItems:'center',marginBottom:12}}>
      <button type="button" className="button" disabled={busy||!csvText.trim()} onClick={()=>void validateText(csvText)}>
        {busy?'Validating…':'Validate & preview rows'}
      </button>
      {csvText&&<button type="button" className="button ghost sm" onClick={resetAll}>Clear</button>}
    </div>

    {err&&<div className="alert error" role="alert">{err}</div>}
    {doneMsg&&<div className="alert" role="status"><CheckCircle2 size={14} style={{verticalAlign:-2,marginRight:6}}/>{doneMsg}</div>}

    {preview&&<div>
      <div className="info-strip" style={{marginBottom:10}}>
        {preview.invalid===0?<CheckCircle2 size={15} className="tone-ok"/>:<AlertTriangle size={15} className="tone-warn"/>}
        <span><strong>{preview.total}</strong> row(s) checked · <strong className="tone-ok">{preview.valid} valid</strong> · <strong className={preview.invalid?'tone-bad':'muted'}>{preview.invalid} with errors</strong></span>
      </div>
      <div className="table-scroll" style={{maxHeight:260,border:'1px solid var(--line)',borderRadius:8}}>
        <table>
          <thead><tr><th>#</th><th>Code</th><th>Name</th><th>Resolved Assignment</th><th>Access Mode</th><th>Validation</th></tr></thead>
          <tbody>
            {preview.results.map(r=><tr key={r.row} className={r.ok?'':'row-exception'}>
              <td className="mono">{r.row}</td>
              <td><span className="code">{r.employeeNumber||'—'}</span></td>
              <td><strong>{r.displayName||'—'}</strong></td>
              <td>{r.ok?[r.siteName,r.departmentName,r.designationName].filter(Boolean).join(' · '):'—'}</td>
              <td>{r.ok&&r.accessMode?<Pill tone={r.accessMode==='preboarding_doj'?'info':'neutral'}>{ACCESS_LABEL[r.accessMode]||r.accessMode}</Pill>:'—'}</td>
              <td>{r.ok?<Pill tone="ok">Ready</Pill>:<><Pill tone="bad">Error</Pill><small className="tone-bad">{r.error}</small></>}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </div>}
  </Dialog>;
}
