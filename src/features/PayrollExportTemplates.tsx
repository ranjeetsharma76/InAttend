import {ArrowDown,ArrowUp,Copy,Download,Edit3,FileSpreadsheet,Layers,Plus,Sparkles,Trash2} from 'lucide-react';
import {useMemo,useState,type FormEvent} from 'react';
import {api,apiText} from '../api';
import {DataGrid,Dialog,ErrorState,Kpis,Loading,Panel,Pill,useData} from '../components/ui';
import {useApp} from '../lib/context';

export type ExportField={key:string;label:string;group:string};
export type ExportColumn={field:string;header:string};
export type ExportTemplate={
  id:string;
  name:string;
  vendor_preset:string;
  delimiter:','|';'|'\t';
  include_header:boolean;
  builtin:boolean;
  description?:string;
  columns:ExportColumn[];
  created_at?:string;
  updated_at?:string;
};
type TemplatesPayload={fields:ExportField[];templates:ExportTemplate[]};
type PeriodOption={id:string;period:string;state:string};

const VENDOR_LABELS:Record<string,string>={
  keka:'Keka HR',
  greythr:'greytHR',
  zoho:'Zoho Payroll',
  tally:'Tally Prime',
  adp:'ADP / SAP',
  custom:'Custom'
};

function triggerDownload(content:string,filename:string){
  const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');
  a.href=url;a.download=filename;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function slugify(s:string){
  return s.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,48)||'export';
}

export function TemplateExportBar({draftId,period}:{draftId:string;period:string}){
  const res=useData(()=>api<TemplatesPayload>('/payroll/export-templates'),[]);
  const templates=res.data?.templates||[];
  const [tplId,setTplId]=useState('preset:keka');
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  const [msg,setMsg]=useState('');

  const selected=templates.find(t=>t.id===tplId)||templates[0];

  async function download(){
    if(!selected)return;
    setBusy(true);setErr('');setMsg('');
    try{
      const csv=await apiText(`/payroll/drafts/${draftId}/export-template/${encodeURIComponent(selected.id)}.csv`);
      const ext=selected.delimiter==='\t'?'tsv':'csv';
      triggerDownload(csv,`inattend-${period}-${slugify(selected.name)}.${ext}`);
      setMsg(`Exported ${period} using “${selected.name}”.`);
    }catch(x){setErr((x as Error).message)}
    finally{setBusy(false)}
  }

  if(res.loading||templates.length===0)return null;

  return <Panel
    title="External payroll bureau & ERP export"
    sub="Generate a formatted file mapped to Keka, greytHR, Zoho Payroll, Tally Prime, ADP/SAP, or your own custom template."
  >
    <div className="panel-body">
      <div style={{display:'flex',gap:10,alignItems:'flex-end',flexWrap:'wrap'}}>
        <label style={{flex:1,minWidth:260,marginBottom:0}}>
          Export template
          <select value={selected?.id||''} onChange={e=>setTplId(e.target.value)}>
            <optgroup label="Built-in vendor presets">
              {templates.filter(t=>t.builtin).map(t=><option key={t.id} value={t.id}>{t.name} ({t.columns.length} cols)</option>)}
            </optgroup>
            {templates.some(t=>!t.builtin)&&<optgroup label="Company custom templates">
              {templates.filter(t=>!t.builtin).map(t=><option key={t.id} value={t.id}>{t.name} ({t.columns.length} cols)</option>)}
            </optgroup>}
          </select>
        </label>
        <button type="button" className="button primary" disabled={busy||!selected} onClick={()=>void download()}>
          <Download size={14}/>{busy?'Exporting…':'Download formatted file'}
        </button>
      </div>
      {selected&&<p className="muted" style={{fontSize:12,margin:'8px 0 0'}}>
        Columns: <span className="mono">{selected.columns.map(c=>c.header).join(selected.delimiter==='\t'?' ⇥ ':selected.delimiter+' ')}</span>
      </p>}
      {err&&<div className="alert error" role="alert" style={{marginTop:10}}>{err}</div>}
      {msg&&<div className="alert" role="status" style={{marginTop:10}}>{msg}</div>}
    </div>
  </Panel>;
}

export function PayrollExportTemplates({periods}:{periods:PeriodOption[]}){
  const {can}=useApp();
  const canManage=can('payroll.prepare')||can('payroll.close');
  const res=useData(()=>api<TemplatesPayload>('/payroll/export-templates'),[]);
  const [periodId,setPeriodId]=useState(()=>periods[0]?.id||'');
  const [busyId,setBusyId]=useState('');
  const [msg,setMsg]=useState('');
  const [err,setErr]=useState('');

  // Builder modal state
  const [editorOpen,setEditorOpen]=useState(false);
  const [editingId,setEditingId]=useState<string|null>(null);
  const [tplName,setTplName]=useState('');
  const [vendorPreset,setVendorPreset]=useState<'custom'|'keka'|'greythr'|'zoho'|'tally'|'adp'>('custom');
  const [delimiter,setDelimiter]=useState<','|';'|'\t'>(',');
  const [includeHeader,setIncludeHeader]=useState(true);
  const [columns,setColumns]=useState<ExportColumn[]>([
    {field:'employee_code',header:'Employee Code'},
    {field:'employee_name',header:'Employee Name'},
    {field:'period',header:'Payroll Month'},
    {field:'payable_days',header:'Payable Days'},
    {field:'total_unpaid_days',header:'LOP Days'},
    {field:'approved_ot_hours',header:'Overtime Hours'}
  ]);
  const [addFieldKey,setAddFieldKey]=useState('');
  const [editorErr,setEditorErr]=useState('');
  const [saving,setSaving]=useState(false);
  const [deleteTarget,setDeleteTarget]=useState<ExportTemplate|null>(null);

  const fields=res.data?.fields||[];
  const templates=res.data?.templates||[];
  const builtins=useMemo(()=>templates.filter(t=>t.builtin),[templates]);
  const customs=useMemo(()=>templates.filter(t=>!t.builtin),[templates]);
  const activePeriodId=periodId&&periods.some(p=>p.id===periodId)?periodId:(periods[0]?.id||'');
  const activePeriod=periods.find(p=>p.id===activePeriodId)||null;

  const groupedFields=useMemo(()=>{
    const map=new Map<string,ExportField[]>();
    for(const f of fields){
      const arr=map.get(f.group)||[];
      arr.push(f);
      map.set(f.group,arr);
    }
    return [...map.entries()];
  },[fields]);

  async function downloadTemplate(tpl:ExportTemplate){
    if(!activePeriod){setErr('Create a payroll period in Attendance Closing first so there is a month to export.');return;}
    setBusyId(tpl.id);setErr('');setMsg('');
    try{
      const csv=await apiText(`/payroll/drafts/${activePeriod.id}/export-template/${encodeURIComponent(tpl.id)}.csv`);
      const ext=tpl.delimiter==='\t'?'tsv':'csv';
      triggerDownload(csv,`inattend-${activePeriod.period}-${slugify(tpl.name)}.${ext}`);
      setMsg(`Downloaded ${activePeriod.period} using “${tpl.name}” (${tpl.columns.length} columns).`);
    }catch(x){setErr((x as Error).message)}
    finally{setBusyId('')}
  }

  function openNew(){
    setEditingId(null);
    setTplName('');
    setVendorPreset('custom');
    setDelimiter(',');
    setIncludeHeader(true);
    setColumns([
      {field:'employee_code',header:'Employee Code'},
      {field:'employee_name',header:'Employee Name'},
      {field:'site_name',header:'Site'},
      {field:'period',header:'Month'},
      {field:'payable_days',header:'Payable Days'},
      {field:'total_unpaid_days',header:'LOP Days'},
      {field:'approved_ot_hours',header:'Overtime Hours'}
    ]);
    setAddFieldKey('');
    setEditorErr('');
    setEditorOpen(true);
  }

  function openClone(tpl:ExportTemplate){
    setEditingId(null);
    setTplName(`${tpl.name} (Custom)`);
    setVendorPreset((tpl.vendor_preset as typeof vendorPreset)||'custom');
    setDelimiter(tpl.delimiter||',');
    setIncludeHeader(tpl.include_header);
    setColumns(tpl.columns.map(c=>({...c})));
    setAddFieldKey('');
    setEditorErr('');
    setEditorOpen(true);
  }

  function openEdit(tpl:ExportTemplate){
    setEditingId(tpl.id);
    setTplName(tpl.name);
    setVendorPreset((tpl.vendor_preset as typeof vendorPreset)||'custom');
    setDelimiter(tpl.delimiter||',');
    setIncludeHeader(tpl.include_header);
    setColumns(tpl.columns.map(c=>({...c})));
    setAddFieldKey('');
    setEditorErr('');
    setEditorOpen(true);
  }

  function addColumn(){
    if(!addFieldKey)return;
    const f=fields.find(x=>x.key===addFieldKey);
    if(!f)return;
    setColumns(cur=>[...cur,{field:f.key,header:f.label}]);
    setAddFieldKey('');
  }

  function moveColumn(idx:number,delta:-1|1){
    setColumns(cur=>{
      const target=idx+delta;
      if(target<0||target>=cur.length)return cur;
      const next=[...cur];
      [next[idx],next[target]]=[next[target],next[idx]];
      return next;
    });
  }

  function updateHeader(idx:number,header:string){
    setColumns(cur=>cur.map((c,i)=>i===idx?{...c,header}:c));
  }

  function removeColumn(idx:number){
    setColumns(cur=>cur.filter((_,i)=>i!==idx));
  }

  async function saveTemplate(e:FormEvent){
    e.preventDefault();
    if(columns.length===0){setEditorErr('Add at least one column.');return;}
    if(columns.some(c=>!c.header.trim())){setEditorErr('Every column needs a non-empty header label.');return;}
    setSaving(true);setEditorErr('');setErr('');setMsg('');
    try{
      const payload={
        name:tplName.trim(),
        vendorPreset,
        delimiter,
        includeHeader,
        columns:columns.map(c=>({field:c.field,header:c.header.trim()}))
      };
      if(editingId){
        await api(`/payroll/export-templates/${editingId}`,{method:'PATCH',body:JSON.stringify(payload)});
        setMsg(`Updated export template “${payload.name}”.`);
      }else{
        await api('/payroll/export-templates',{method:'POST',body:JSON.stringify(payload)});
        setMsg(`Created custom export template “${payload.name}”.`);
      }
      setEditorOpen(false);
      await res.reload();
    }catch(x){setEditorErr((x as Error).message)}
    finally{setSaving(false)}
  }

  async function confirmDelete(){
    if(!deleteTarget)return;
    setBusyId(deleteTarget.id);setErr('');setMsg('');
    try{
      await api(`/payroll/export-templates/${deleteTarget.id}`,{method:'DELETE'});
      setMsg(`Deleted export template “${deleteTarget.name}”.`);
      setDeleteTarget(null);
      await res.reload();
    }catch(x){setErr((x as Error).message)}
    finally{setBusyId('')}
  }

  const sepLabel=(d:string)=>d==='\t'?'Tab (TSV)':d===';'?'Semicolon (;)':'Comma (CSV)';

  return <div className="stack">
    {err&&<div className="alert error" role="alert">{err}</div>}
    {msg&&<div className="alert" role="status">{msg}</div>}

    <Kpis items={[
      {label:'Vendor presets',value:builtins.length,sub:'Keka, greytHR, Zoho, Tally, ADP',tone:'info',icon:Sparkles},
      {label:'Custom templates',value:customs.length,sub:'Company-specific column maps',tone:customs.length?'ok':'neutral',icon:FileSpreadsheet},
      {label:'Available fields',value:fields.length,sub:'Attendance, CTC, statutory & bank',tone:'violet',icon:Layers},
      {label:'Active export month',value:activePeriod?.period||'None',sub:activePeriod?`Status: ${activePeriod.state}`:'Create a period first',tone:activePeriod?.state==='Sealed'?'ok':'accent',icon:Download}
    ]}/>

    <Panel
      title="Export target period & actions"
      sub="Choose any monthly payroll period to download formatted payroll files, or build your own column mapping for any external payroll provider."
      actions={<span className="inline-actions">
        <label style={{margin:0,display:'inline-flex',alignItems:'center',gap:8}}>
          <span className="muted" style={{fontSize:12,fontWeight:600}}>Month</span>
          <select value={activePeriodId} onChange={e=>setPeriodId(e.target.value)} style={{width:'auto',minWidth:160}} aria-label="Select payroll period for export">
            {periods.length===0&&<option value="">No payroll periods yet</option>}
            {periods.map(p=><option key={p.id} value={p.id}>{p.period} · {p.state}</option>)}
          </select>
        </label>
        {canManage&&<button type="button" className="button primary" onClick={openNew}><Plus size={14}/>New custom template</button>}
      </span>}
    >
      <div className="panel-body" style={{paddingTop:8,paddingBottom:12}}>
        <p className="muted" style={{fontSize:12,margin:0}}>
          All exported files automatically neutralize spreadsheet formula injection, mask bank account numbers to the last 4 digits, and record every download in the Security Audit Trail.
        </p>
      </div>
    </Panel>

    {res.loading?<Panel><Loading/></Panel>:res.error?<Panel><ErrorState error={res.error} retry={res.reload}/></Panel>:<>
      <Panel
        title="Custom company templates"
        sub="Tailored column layouts saved for your finance team, payroll bureau, or ERP import."
        actions={canManage&&<button type="button" className="button sm" onClick={openNew}><Plus size={13}/>Create template</button>}
      >
        {customs.length===0?
          <div className="empty-state">
            <div className="empty-state-icon"><FileSpreadsheet size={18}/></div>
            <h3>No custom export templates yet</h3>
            <p>Create a template from scratch or click “Clone &amp; edit” on any built-in vendor preset below to customize column headers and field order.</p>
            {canManage&&<button type="button" className="button primary sm" onClick={openNew}><Plus size={14}/>Create custom template</button>}
          </div>:
          <DataGrid label="Custom export templates" rows={customs} rowKey={t=>t.id} empty="No custom templates." columns={[
            {id:'name',label:'Template',render:t=><><strong>{t.name}</strong><small>{VENDOR_LABELS[t.vendor_preset]||t.vendor_preset} · {sepLabel(t.delimiter)}</small></>},
            {id:'cols',label:'Columns',render:t=><>
              <Pill tone="info">{t.columns.length} columns</Pill>
              <small className="mono">{t.columns.slice(0,5).map(c=>c.header).join(', ')}{t.columns.length>5?` +${t.columns.length-5}`:''}</small>
            </>},
            {id:'hdr',label:'Header row',render:t=>t.include_header?<Pill tone="ok">Included</Pill>:<Pill tone="neutral">Data only</Pill>},
            {id:'act',label:'Actions',render:t=><span className="inline-actions">
              <button type="button" className="button sm primary" disabled={!activePeriod||busyId===t.id} onClick={()=>void downloadTemplate(t)}><Download size={12}/>Export {activePeriod?.period||''}</button>
              {canManage&&<>
                <button type="button" className="button sm" onClick={()=>openEdit(t)}><Edit3 size={12}/>Edit</button>
                <button type="button" className="button sm" onClick={()=>openClone(t)}><Copy size={12}/>Clone</button>
                <button type="button" className="button sm danger" onClick={()=>setDeleteTarget(t)}><Trash2 size={12}/></button>
              </>}
            </span>}
          ]}/>}
      </Panel>

      <Panel
        title="Built-in payroll vendor presets"
        sub="Ready-to-upload templates for popular Indian & global payroll systems. Export directly or clone any preset to customize."
      >
        <DataGrid label="Built-in payroll export presets" rows={builtins} rowKey={t=>t.id} empty="No presets." columns={[
          {id:'name',label:'Vendor preset',render:t=><>
            <div style={{display:'flex',alignItems:'center',gap:6}}><strong>{t.name}</strong><Pill tone="violet">{VENDOR_LABELS[t.vendor_preset]||t.vendor_preset}</Pill></div>
            {t.description&&<small>{t.description}</small>}
          </>},
          {id:'cols',label:'Mapped columns',render:t=><>
            <span className="mono" style={{fontSize:12}}>{t.columns.length} columns</span>
            <small className="mono">{t.columns.slice(0,6).map(c=>c.header).join(', ')}{t.columns.length>6?` +${t.columns.length-6}`:''}</small>
          </>},
          {id:'act',label:'Actions',render:t=><span className="inline-actions">
            <button type="button" className="button sm primary" disabled={!activePeriod||busyId===t.id} onClick={()=>void downloadTemplate(t)}><Download size={12}/>Export {activePeriod?.period||''}</button>
            {canManage&&<button type="button" className="button sm" onClick={()=>openClone(t)}><Copy size={12}/>Clone &amp; edit</button>}
          </span>}
        ]}/>
      </Panel>
    </>}

    <Dialog
      open={editorOpen}
      onClose={()=>setEditorOpen(false)}
      wide
      title={editingId?'Edit custom export template':'Create custom payroll export template'}
      sub="Map InAttend attendance, LOP, overtime, compensation, and statutory fields to your external payroll system’s exact column names."
    >
      <form id="export-template-form" onSubmit={saveTemplate}>
        <div className="form-section">
          <h4>Template settings</h4>
          <div className="sub-grid-2">
            <label>Template name
              <input value={tplName} onChange={e=>setTplName(e.target.value)} required minLength={2} maxLength={140} placeholder="e.g. Acme Finance Monthly Payroll CSV"/>
            </label>
            <label>Vendor / format tag
              <select value={vendorPreset} onChange={e=>setVendorPreset(e.target.value as typeof vendorPreset)}>
                <option value="custom">Custom / Internal ERP</option>
                <option value="keka">Keka HR</option>
                <option value="greythr">greytHR</option>
                <option value="zoho">Zoho Payroll</option>
                <option value="tally">Tally Prime</option>
                <option value="adp">ADP / SAP</option>
              </select>
            </label>
          </div>
          <div className="sub-grid-2">
            <label>Delimiter
              <select value={delimiter} onChange={e=>setDelimiter(e.target.value as ','|';'|'\t')}>
                <option value=",">Comma (,)</option>
                <option value=";">Semicolon (;)</option>
                <option value={'\t'}>Tab (TSV)</option>
              </select>
            </label>
            <label className="chk-inline" style={{alignSelf:'end',paddingBottom:6}}>
              <input type="checkbox" checked={includeHeader} onChange={e=>setIncludeHeader(e.target.checked)}/>
              Include header row in exported file
            </label>
          </div>
        </div>

        <div className="form-section">
          <h4>Column mapping ({columns.length} / 30)</h4>
          <div style={{display:'flex',gap:8,alignItems:'flex-end',marginBottom:12,flexWrap:'wrap'}}>
            <label style={{flex:1,minWidth:220,marginBottom:0}}>
              Add InAttend field
              <select value={addFieldKey} onChange={e=>setAddFieldKey(e.target.value)}>
                <option value="">Choose a field to append…</option>
                {groupedFields.map(([group,items])=><optgroup key={group} label={group}>
                  {items.map(f=><option key={f.key} value={f.key}>{f.label} ({f.key})</option>)}
                </optgroup>)}
              </select>
            </label>
            <button type="button" className="button" disabled={!addFieldKey||columns.length>=30} onClick={addColumn}><Plus size={13}/>Add column</button>
          </div>

          <div className="table-scroll" style={{maxHeight:260}}>
            <table>
              <thead><tr><th style={{width:34}}>#</th><th>Source field</th><th>Export header name</th><th style={{width:110}}>Order</th></tr></thead>
              <tbody>
                {columns.map((col,idx)=>{
                  const meta=fields.find(f=>f.key===col.field);
                  return <tr key={`${col.field}-${idx}`}>
                    <td className="mono">{idx+1}</td>
                    <td><strong>{meta?.label||col.field}</strong><small className="mono">{col.field}</small></td>
                    <td><input value={col.header} onChange={e=>updateHeader(idx,e.target.value)} required maxLength={80} aria-label={`Header for column ${idx+1}`}/></td>
                    <td><span className="inline-actions">
                      <button type="button" className="button sm ghost" disabled={idx===0} onClick={()=>moveColumn(idx,-1)} aria-label="Move up"><ArrowUp size={12}/></button>
                      <button type="button" className="button sm ghost" disabled={idx===columns.length-1} onClick={()=>moveColumn(idx,1)} aria-label="Move down"><ArrowDown size={12}/></button>
                      <button type="button" className="button sm danger" disabled={columns.length<=1} onClick={()=>removeColumn(idx)} aria-label="Remove column"><Trash2 size={12}/></button>
                    </span></td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>
          {includeHeader&&columns.length>0&&<p className="muted mono" style={{fontSize:11,margin:'8px 0 0',wordBreak:'break-all'}}>
            Header preview: {columns.map(c=>c.header||'?').join(delimiter==='\t'?'\\t':delimiter)}
          </p>}
        </div>

        {editorErr&&<div className="alert error" role="alert">{editorErr}</div>}
      </form>
      <div className="dlg-foot" style={{padding:'6px 0 12px'}}>
        <button type="button" className="button" onClick={()=>setEditorOpen(false)}>Cancel</button>
        <button className="button primary" form="export-template-form" disabled={saving||columns.length===0}>{saving?'Saving…':editingId?'Save changes':'Create template'}</button>
      </div>
    </Dialog>

    <Dialog
      open={!!deleteTarget}
      onClose={()=>setDeleteTarget(null)}
      title="Delete export template?"
      sub={deleteTarget?`Permanently remove “${deleteTarget.name}” from company templates.`:''}
      footer={<>
        <button type="button" className="button" onClick={()=>setDeleteTarget(null)}>Cancel</button>
        <button type="button" className="button danger" disabled={busyId===deleteTarget?.id} onClick={()=>void confirmDelete()}>Delete template</button>
      </>}
    >
      <p className="muted" style={{marginTop:0}}>This only removes the saved column mapping. Previously exported payroll files and sealed periods are unaffected.</p>
    </Dialog>
  </div>;
}
