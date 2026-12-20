import {neutralizeCsvCell} from '../../shared/imports/csvUtils.js';
import {isValidElement,type ReactNode} from 'react';
import {notifyToast} from '../components/Toast';
import {drawPdfBrandMark,drawPdfCompanyLogo,drawPdfHeaderText} from './pdfBrand';

export type ExportValue=string|number|boolean|null|undefined;

export interface ExportDataset{
  title:string;
  subtitle?:string;
  filename?:string;
  companyName?:string;
  headers:string[];
  rows:ExportValue[][];
}

const IGNORED_TAGS=new Set(['button','input','select','textarea','svg','path','circle','rect','line','polyline','polygon']);

/**
 * Recursively extracts clean plain text from ReactNode cells for CSV/PDF export,
 * skipping interactive controls and decorative icons.
 */
export function extractNodeText(node:ReactNode):string{
  if(node===null||node===undefined||typeof node==='boolean')return '';
  if(typeof node==='string'||typeof node==='number')return String(node).trim();
  if(Array.isArray(node)){
    return node.map(extractNodeText).filter(Boolean).join(' ').replace(/\s+/g,' ').trim();
  }
  if(isValidElement(node)){
    const props=node.props as {children?:ReactNode;'aria-hidden'?:boolean|string;title?:string;className?:string}|undefined;
    if(props?.['aria-hidden']===true||props?.['aria-hidden']==='true')return '';
    if(typeof node.type==='string'&&IGNORED_TAGS.has(node.type.toLowerCase()))return '';
    if(props?.children!==undefined){
      return extractNodeText(props.children);
    }
    if(typeof props?.title==='string')return props.title.trim();
  }
  return '';
}

function normalizeValue(v:ExportValue):string{
  if(v===null||v===undefined)return '';
  if(typeof v==='boolean')return v?'Yes':'No';
  return String(v).replace(/\r?\n/g,' ').replace(/\s+/g,' ').trim();
}

/**
 * Neutralizes spreadsheet formula injection (OWASP CSV injection defense)
 * and applies RFC 4180 quoting.
 */
export function csvSafeCell(value:ExportValue):string{return neutralizeCsvCell(typeof value==='number'?value:normalizeValue(value));}

/**
 * Replaces characters unsupported by standard PDF Helvetica font so exported
 * PDF reports never show garbled currency or punctuation symbols.
 */
function pdfSafeText(v:ExportValue):string{
  return normalizeValue(v)
    .replace(/₹/g,'INR ')
    .replace(/€/g,'EUR ')
    .replace(/£/g,'GBP ')
    .replace(/[–—]/g,'-')
    .replace(/…/g,'...')
    .replace(/[‘’]/g,"'")
    .replace(/[“”]/g,'"')
    .replace(/•|·/g,'|')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g,' ')
    .replace(/\s+/g,' ')
    .trim();
}

export function buildExportFilename(base:string,ext:'csv'|'pdf'):string{
  const slug=String(base||'report')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g,'-')
    .replace(/^-+|-+$/g,'')
    .slice(0,64)||'report';
  const date=new Date().toISOString().slice(0,10);
  return `inattend-${slug}-${date}.${ext}`;
}

export function downloadTableCsv(dataset:ExportDataset):void{
  const headerLine=dataset.headers.map(csvSafeCell).join(',');
  const bodyLines=dataset.rows.map(row=>
    dataset.headers.map((_,idx)=>csvSafeCell(row[idx])).join(',')
  );
  const csv='\uFEFF'+[headerLine,...bodyLines].join('\r\n')+'\r\n';
  const blob=new Blob([csv],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url;
  a.download=buildExportFilename(dataset.filename||dataset.title,'csv');
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
  notifyToast(`Exported ${dataset.rows.length} ${dataset.rows.length===1?'record':'records'} to CSV.`,'ok');
}

function isNumericColumn(rows:ExportValue[][],colIdx:number):boolean{
  let nonEmpty=0,numeric=0;
  for(const row of rows.slice(0,30)){
    const text=pdfSafeText(row[colIdx]);
    if(!text||text==='-')continue;
    nonEmpty++;
    if(/^(INR|Rs\.?|USD|\$|EUR|GBP)?\s*[-+]?[\d,]+(?:\.\d+)?\s*(%|h|hrs|d|days|min)?$/i.test(text)){
      numeric++;
    }
  }
  return nonEmpty>0&&numeric/nonEmpty>=0.75;
}

/**
 * Dynamically imports jsPDF + jspdf-autotable on demand (0 KB in initial bundle)
 * and triggers a direct file download (iframe-safe, zero window.open calls).
 */
export async function downloadTablePdf(dataset:ExportDataset,logoDataUrl?:string|null):Promise<void>{
  const [{jsPDF},{default:autoTable}]=await Promise.all([
    import('jspdf'),
    import('jspdf-autotable')
  ]);

  const colCount=dataset.headers.length;
  const orientation=colCount>=6?'landscape':'portrait';
  const doc=new jsPDF({orientation,unit:'pt',format:'a4'});
  const pageWidth=doc.internal.pageSize.getWidth();
  const pageHeight=doc.internal.pageSize.getHeight();
  const marginX=32;

  // Brand top accent rule (Enterprise Teal #0D9488)
  doc.setFillColor(13,148,136);
  doc.rect(0,0,pageWidth,5,'F');

  // Subtle Verified Time-Arc vector mark + left header block
  const logoWidth=await drawPdfCompanyLogo(doc,marginX,12,logoDataUrl);
  if(!logoWidth)drawPdfBrandMark(doc,marginX,16,22);
  const headerX=marginX+(logoWidth||22)+8;
  const brandLine=dataset.companyName
    ?`INATTEND  |  ${pdfSafeText(dataset.companyName).toUpperCase()}`
    :'INATTEND WORKFORCE PLATFORM';
  doc.setFont('helvetica','bold');
  doc.setFontSize(8);
  doc.setTextColor(13,148,136);
  drawPdfHeaderText(doc,brandLine,headerX,24,pageWidth-marginX-headerX-160);

  doc.setFont('helvetica','bold');
  doc.setFontSize(14);
  doc.setTextColor(15,23,42);
  drawPdfHeaderText(doc,pdfSafeText(dataset.title),headerX,40,pageWidth-marginX-headerX-160);

  let tableStartY=58;
  if(dataset.subtitle){
    doc.setFont('helvetica','normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100,116,139);
    drawPdfHeaderText(doc,pdfSafeText(dataset.subtitle),headerX,54,pageWidth-marginX-headerX-160);
    tableStartY=68;
  }

  // Right metadata block
  const generatedAt=new Date().toLocaleString('en-IN',{
    day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'
  });
  doc.setFont('helvetica','normal');
  doc.setFontSize(8);
  doc.setTextColor(100,116,139);
  doc.text(`Generated ${generatedAt}`,pageWidth-marginX,24,{align:'right'});
  doc.setFont('helvetica','bold');
  doc.setTextColor(51,65,85);
  doc.text(`${dataset.rows.length} ${dataset.rows.length===1?'record':'records'}`,pageWidth-marginX,37,{align:'right'});

  // Divider line
  doc.setDrawColor(226,232,240);
  doc.setLineWidth(0.75);
  doc.line(marginX,tableStartY-8,pageWidth-marginX,tableStartY-8);

  const headers=dataset.headers.map(h=>pdfSafeText(h));
  const body=dataset.rows.length
    ?dataset.rows.map(row=>dataset.headers.map((_,idx)=>pdfSafeText(row[idx])||'-'))
    :[[`No records available`,...Array(Math.max(0,colCount-1)).fill('')]];

  const columnStyles:Record<number,{halign:'right'|'left'}>={};
  for(let i=0;i<colCount;i++){
    if(isNumericColumn(dataset.rows,i)){
      columnStyles[i]={halign:'right'};
    }
  }

  const fontSize=colCount>=10?7:colCount>=7?7.8:8.5;

  autoTable(doc,{
    startY:tableStartY,
    margin:{left:marginX,right:marginX,bottom:34},
    head:[headers],
    body,
    theme:'grid',
    styles:{
      font:'helvetica',
      fontSize,
      cellPadding:{top:4,right:5,bottom:4,left:5},
      textColor:[30,41,59],
      lineColor:[226,232,240],
      lineWidth:0.5,
      overflow:'linebreak'
    },
    headStyles:{
      fillColor:[15,23,42],
      textColor:[248,250,252],
      fontStyle:'bold',
      fontSize:Math.max(7,fontSize-0.2)
    },
    alternateRowStyles:{
      fillColor:[248,250,252]
    },
    columnStyles,
    didDrawPage:()=>{
      doc.setFont('helvetica','normal');
      doc.setFontSize(7.5);
      doc.setTextColor(148,163,184);
      doc.text('InAttend  |  Confidential Administrative Report',marginX,pageHeight-16);
    }
  });

  // Add "Page X of Y" footer across all rendered pages
  const totalPages=doc.getNumberOfPages();
  for(let p=1;p<=totalPages;p++){
    doc.setPage(p);
    doc.setFont('helvetica','normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100,116,139);
    doc.text(`Page ${p} of ${totalPages}`,pageWidth-marginX,pageHeight-16,{align:'right'});
  }

  doc.save(buildExportFilename(dataset.filename||dataset.title,'pdf'));
  notifyToast(`Exported ${dataset.rows.length} ${dataset.rows.length===1?'record':'records'} to PDF.`,'ok');
}
