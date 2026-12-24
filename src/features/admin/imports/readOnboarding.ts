import {strFromU8,unzipSync} from 'fflate';

const columns=['employee_number','first_name','last_name','email','phone','site_code','department','designation','hire_date','work_mode','shift_code','manager_number'];
const dayNames=['sun','mon','tue','wed','thu','fri','sat'];
function days(value:string,row:number){
  if(!value||value.toLowerCase()==='site')return null;
  const parts=value.toLowerCase().split(/\s*(?:,|;|\band\b|\+)\s*|\s+/).filter(Boolean);
  const full=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
  const list=parts.map(part=>part.length===3?dayNames.indexOf(part):full.indexOf(part));
  if(!list.length||list.length>6||list.includes(-1)||new Set(list).size!==list.length)
    throw Error('Row '+row+': use weekday names such as Sat, Sun or enter Site.');
  return list.sort();
}
function elements(root:Document|Element,tag:string){return Array.from(root.getElementsByTagNameNS('*',tag))}
function date(value:string,base1904:boolean){
  if(!/^\d{4,5}$/.test(value))return value;
  return new Date(Date.UTC(base1904?1904:1899,base1904?0:11,base1904?1:30)+Number(value)*86400000).toISOString().slice(0,10);
}

// Read only the input cells. Never rely on cached formula results from Excel.
export async function readOnboarding(file:File){
  if(!/\.xlsx$/i.test(file.name)||file.size>8*1024*1024)throw Error('Choose an .xlsx workbook up to 8 MB.');
  let total=0;
  const parts=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter(entry){
    if(!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(entry.name))return false;
    total+=entry.originalSize;
    if(total>24*1024*1024)throw Error('Workbook is too large. Use a fresh onboarding template.');
    return true;
  }});
  function xml(name:string){
    if(!parts[name])throw Error('Missing worksheet data. Use the InAttend onboarding workbook.');
    const doc=new DOMParser().parseFromString(strFromU8(parts[name]),'application/xml');
    if(doc.doctype||elements(doc,'parsererror').length)throw Error('Excel could not be read. Save a fresh .xlsx copy.');
    return doc;
  }
  const book=xml('xl/workbook.xml'),rels=elements(xml('xl/_rels/workbook.xml.rels'),'Relationship');
  const base1904=['1','true'].includes(elements(book,'workbookPr')[0]?.getAttribute('date1904')||'');
  const content=(node:Element)=>elements(node,'t').map(t=>t.textContent).join('');
  const strings=parts['xl/sharedStrings.xml']?elements(xml('xl/sharedStrings.xml'),'si').map(content):[];
  function sheet(name:string){
    const ref=elements(book,'sheet').find(s=>s.getAttribute('name')===name);
    if(!ref)return [];
    const id=Array.from(ref.attributes).find(a=>a.localName==='id')?.value;
    const target=rels.find(r=>r.getAttribute('Id')===id)?.getAttribute('Target')||'';
    const doc=xml(target.startsWith('/')?target.slice(1):'xl/'+target);
    return elements(doc,'row').map(r=>{
      const values:Record<string,string>={}, formulas=new Set<string>();
      for(const cell of elements(r,'c')){
        const col=cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
        if(!col)continue;
        const type=cell.getAttribute('t'),v=elements(cell,'v')[0]?.textContent||'';
        if(elements(cell,'f').length||type==='e')formulas.add(col);
        values[col]=(type==='s'?strings[Number(v)]||'':type==='inlineStr'?content(cell):v).trim();
      }
      return {row:Number(r.getAttribute('r')),values,formulas};
    });
  }
  const patterns=new Map<string,string>();
  for(const {row,values,formulas} of sheet('Lists')){
    if(row>1&&values.D&&values.I){
      if(formulas.has('D')||formulas.has('I'))throw Error('Use plain shift codes and weekly offs on Lists.');
      if(patterns.has(values.D.toUpperCase()))throw Error('Duplicate shift on Lists row '+row+'.');
      patterns.set(values.D.toUpperCase(),values.I);
    }
  }
  const [head,...data]=sheet('Employees');
  if(!head)throw Error('Select the onboarding workbook with an Employees sheet.');
  const names=[...columns,'weekly_off_days'];
  const letters=names.map(name=>Object.keys(head.values).find(col=>head.values[col]===name)||'');
  for(const name of names)if(Object.values(head.values).filter(v=>v===name).length>1)throw Error('Duplicate header: '+name);
  const missing=columns.filter((_,i)=>!letters[i]);
  if(missing.length)throw Error('Missing columns on Employees: '+missing.join(', '));
  const rows=[];
  for(const {row,values,formulas} of data){
    if(letters.some(c=>formulas.has(c)))throw Error('Row '+row+': paste values in input columns instead of formulas.');
    const input=letters.map(c=>values[c]||'');
    if(!input.some(Boolean))continue;
    const [number,first,last,email,phone,site,department,designation,hire,workMode,shift,manager,override]=input;
    rows.push({row,number,first,last,email,phone,site,department,designation,hireDate:date(hire,base1904),
      workMode,shift,manager,days:days(override||patterns.get(shift.toUpperCase())||'',row)});
  }
  if(!rows.length||rows.length>500)throw Error('Enter 1–500 employees on the Employees sheet.');
  return rows;
}
