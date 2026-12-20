import {ChevronDown,Download,FileSpreadsheet,FileText,Loader2} from 'lucide-react';
import {useEffect,useId,useRef,useState} from 'react';
import {useApp} from '../lib/context';
import {downloadTableCsv,downloadTablePdf,type ExportDataset,type ExportValue} from '../lib/tableExport';
import {notifyToast} from './Toast';

export interface ExportMenuProps{
  title:string;
  subtitle?:string;
  filename?:string;
  headers?:string[];
  rows?:ExportValue[][];
  getDataset?:()=>ExportDataset|Promise<ExportDataset>;
  onCustomCsv?:()=>void|Promise<void>;
  csvSubtitle?:string;
  pdfSubtitle?:string;
  rowCount?:number;
  disabled?:boolean;
  compact?:boolean;
  align?:'right'|'left';
  label?:string;
}

/**
 * Unified CSV & PDF export dropdown menu for administrative and manager tables.
 * Dynamically loads jsPDF only on PDF click so initial page weight stays unaffected.
 */
export function ExportMenu({
  title,
  subtitle,
  filename,
  headers,
  rows,
  getDataset,
  onCustomCsv,
  csvSubtitle,
  pdfSubtitle,
  rowCount,
  disabled,
  compact,
  align='right',
  label='Export'
}:ExportMenuProps){
  const {companyName,companyBranding}=useApp();
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState<'csv'|'pdf'|null>(null);
  const wrapRef=useRef<HTMLDivElement>(null);
  const menuId=useId();

  useEffect(()=>{
    if(!open)return;
    const onPointer=(e:MouseEvent)=>{
      if(wrapRef.current&&!wrapRef.current.contains(e.target as Node))setOpen(false);
    };
    const onKey=(e:KeyboardEvent)=>{
      if(e.key==='Escape')setOpen(false);
    };
    document.addEventListener('mousedown',onPointer);
    document.addEventListener('keydown',onKey);
    return()=>{
      document.removeEventListener('mousedown',onPointer);
      document.removeEventListener('keydown',onKey);
    };
  },[open]);

  const count=rowCount??rows?.length;
  const isDisabled=Boolean(disabled||busy!==null||(rows&&!getDataset&&!onCustomCsv&&rows.length===0));

  async function resolveDataset():Promise<ExportDataset>{
    const base=getDataset
      ?await getDataset()
      :{title,subtitle,filename,headers:headers||[],rows:rows||[]};
    return {
      ...base,
      title:base.title||title,
      subtitle:base.subtitle??subtitle,
      filename:base.filename||filename||title,
      companyName:base.companyName||companyName
    };
  }

  async function handleCsv(){
    setOpen(false);
    setBusy('csv');
    try{
      if(onCustomCsv){
        await onCustomCsv();
      }else{
        const ds=await resolveDataset();
        downloadTableCsv(ds);
      }
    }catch(err){
      notifyToast((err as Error)?.message||'Failed to export.','bad');
    }finally{
      setBusy(null);
    }
  }

  async function handlePdf(){
    setOpen(false);
    setBusy('pdf');
    try{
      const ds=await resolveDataset();
      await downloadTablePdf(ds,ds.companyName===companyName?companyBranding?.logoDataUrl:null);
    }catch(err){
      notifyToast((err as Error)?.message||'Failed to export PDF.','bad');
    }finally{
      setBusy(null);
    }
  }

  return (
    <div ref={wrapRef} className="export-menu-wrap">
      <button
        type="button"
        className={`button sm export-menu-btn${compact?' ghost':''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        disabled={isDisabled}
        onClick={()=>setOpen(v=>!v)}
        title={`Export ${title} as CSV or PDF`}
      >
        {busy?<Loader2 size={14} className="spin" aria-hidden="true"/>:<Download size={14} aria-hidden="true"/>}
        <span>{busy==='pdf'?'Generating PDF…':busy==='csv'?'Exporting…':label}</span>
        <ChevronDown size={13} className={`export-caret${open?' open':''}`} aria-hidden="true"/>
      </button>
      {open&&(
        <div
          id={menuId}
          role="menu"
          className={`export-menu-pop${align==='left'?' left':''}`}
          aria-label={`Export ${title}`}
        >
          <button type="button" role="menuitem" className="export-menu-item" onClick={()=>void handleCsv()}>
            <span className="export-menu-ico csv" aria-hidden="true"><FileSpreadsheet size={15}/></span>
            <span className="export-menu-txt">
              <strong>Export as CSV</strong>
              <small>{csvSubtitle||(count!==undefined?`Spreadsheet (.csv) · ${count} rows`:'Spreadsheet (.csv)')}</small>
            </span>
          </button>
          <button type="button" role="menuitem" className="export-menu-item" onClick={()=>void handlePdf()}>
            <span className="export-menu-ico pdf" aria-hidden="true"><FileText size={15}/></span>
            <span className="export-menu-txt">
              <strong>Export as PDF</strong>
              <small>{pdfSubtitle||(count!==undefined?`Formatted report (.pdf) · ${count} rows`:'Formatted report (.pdf)')}</small>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
