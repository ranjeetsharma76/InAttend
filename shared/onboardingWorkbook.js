import {onboardingColumns} from './onboardingColumns.js';

const text = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const cell = (reference,value,style=0) => `<c r="${reference}" t="inlineStr" s="${style}"><is><t>${text(value)}</t></is></c>`;
const xml = body => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${body}`;

// Return ordinary XLSX ZIP entries. The caller chooses how to save the file.
export function onboardingWorkbookEntries() {
  const headers=[...onboardingColumns,'weekly_off_days'];
  const row=headers.map((name,index)=>cell(`${String.fromCharCode(65+index)}1`,name,2)).join('');
  const help=[
    'InAttend employee onboarding',
    'Fill the Employees sheet; do not rename the headers. Enter one employee per row (maximum 500).',
    'Enter employee and manager numbers as text, including any leading zeros.',
    'Use active site and shift codes and active department and designation names from InAttend.',
    'Enter hire_date as YYYY-MM-DD and work_mode as Site, Office, WFH or Duty.',
    'Leave manager_number blank for employees without a manager. Managers must already be active or be included in this workbook.',
    'weekly_off_days is optional: enter Sat, Sun, another list of day names, or Site for the site calendar.',
    'last_name and phone may be blank. A unique work email is required for each employee.',
    'Save as .xlsx, upload the workbook, review the preview, then confirm onboarding.',
  ];
  const instructions=help.map((line,index)=>`<row r="${index+1}">${cell(`A${index+1}`,line,index===0?2:0)}</row>`).join('');
  const sheets='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const relations='http://schemas.openxmlformats.org/package/2006/relationships';
  const officeRel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const files={
    '[Content_Types].xml':xml('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'),
    '_rels/.rels':xml(`<Relationships xmlns="${relations}"><Relationship Id="rId1" Type="${officeRel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml':xml(`<workbook xmlns="${sheets}" xmlns:r="${officeRel}"><sheets><sheet name="Employees" sheetId="1" r:id="rId1"/><sheet name="Instructions" sheetId="2" r:id="rId2"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels':xml(`<Relationships xmlns="${relations}"><Relationship Id="rId1" Type="${officeRel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${officeRel}/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${officeRel}/styles" Target="styles.xml"/></Relationships>`),
    'xl/worksheets/sheet1.xml':xml(`<worksheet xmlns="${sheets}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="13" width="24" customWidth="1" style="1"/></cols><sheetData><row r="1">${row}</row></sheetData><autoFilter ref="A1:M1"/></worksheet>`),
    'xl/worksheets/sheet2.xml':xml(`<worksheet xmlns="${sheets}"><cols><col min="1" max="1" width="110" customWidth="1"/></cols><sheetData>${instructions}</sheetData></worksheet>`),
    'xl/styles.xml':xml(`<styleSheet xmlns="${sheets}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`),
  };
  const encoder=new TextEncoder();
  return Object.entries(files).map(([name,content])=>({name,data:encoder.encode(content)}));
}
