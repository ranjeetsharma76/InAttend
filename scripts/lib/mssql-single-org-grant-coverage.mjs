// Catalog comparison only; omission may be intentional or an unreviewed dependency.
import {SINGLE_ORG_WORKFLOW_GRANTS,SINGLE_ORG_BOOTSTRAP_EXECUTE} from './mssql-single-org-grant-candidate.mjs';
import {readdir,readFile} from 'node:fs/promises';
import {join,relative} from 'node:path';

// Source references are triage clues only: dynamic SQL and dependencies need review.
export async function classifyGrantCoverageReferences(rows,root='server'){
 async function files(dir){const entries=await readdir(dir,{withFileTypes:true});return (await Promise.all(entries.map(e=>e.isDirectory()?files(join(dir,e.name)):(e.isFile()&&/\.[cm]?js$/.test(e.name)?[join(dir,e.name)]:[])))).flat()}
 const sources=await Promise.all((await files(root)).map(async path=>({path:relative('.',path).replaceAll('\\','/'),text:await readFile(path,'utf8')})));
 return rows.map(row=>{
  if(!/^[A-Za-z0-9_]{1,128}$/.test(row.object_name))throw new Error('Unsafe object name in grant inventory');
  const token=new RegExp(`\\b${row.object_name}\\b`,'i');
  return {object:`${row.schema_name}.${row.object_name}`,type:row.object_type,sourceFiles:sources.filter(x=>token.test(x.text)).map(x=>x.path)};
 });
}

export async function summarizeSingleOrgGrantCoverage(q){
 const rows=await q("SELECT s.name schema_name,o.name object_name,RTRIM(o.type) object_type FROM sys.objects o JOIN sys.schemas s ON s.schema_id=o.schema_id WHERE o.is_ms_shipped=0 AND o.type IN (N'U',N'V',N'P',N'FN',N'IF',N'TF') ORDER BY s.name,o.name");
 if(!Array.isArray(rows)||!rows.length||rows.some(x=>typeof x.schema_name!=='string'||typeof x.object_name!=='string'||!['U','V','P','FN','IF','TF'].includes(x.object_type)))throw new Error('Grant coverage catalog unavailable');
 const runtime=new Set(Object.values(SINGLE_ORG_WORKFLOW_GRANTS).flat().map(x=>x.toLowerCase()));
 const bootstrap=new Set(SINGLE_ORG_BOOTSTRAP_EXECUTE.map(x=>x.toLowerCase()));
 const inside=x=>x.schema_name.toLowerCase()==='dbo'&&(runtime.has(x.object_name.toLowerCase())||bootstrap.has(x.object_name.toLowerCase()));
 const types={};
 for(const row of rows){const t=types[row.object_type]||={total:0,outsideCandidate:0};t.total++;if(!inside(row))t.outsideCandidate++}
 const review=await classifyGrantCoverageReferences(rows.filter(x=>!inside(x)));
 return {catalogObjects:rows.length,types,unreviewedWithSourceReferences:review.filter(x=>x.sourceFiles.length).length,unreviewedWithoutSourceReferences:review.filter(x=>!x.sourceFiles.length).length,outsideCandidateReview:review};
}
