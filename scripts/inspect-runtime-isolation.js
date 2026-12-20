import {openDatabase} from '../server/database.js';
import {inspectRuntimeIsolation} from '../server/modules/attendance/rlsInventory.js';
import {PREAUTH_DISCOVERY_TABLES,EXCLUDED_RECURSIVE_OR_DENIED} from './generate-mssql-rls-policy.mjs';

export function summarizeRuntimeIsolation(report){
 const policy1UnexpectedProblems=[];
 const policy3ExpectedNoFilter=[];
 const excludedTables=[];
 for(const row of report.tables||[]){
  if(EXCLUDED_RECURSIVE_OR_DENIED.has(row.table)){
   excludedTables.push({table:row.table,missing:row.missing});
   continue;
  }
  if(PREAUTH_DISCOVERY_TABLES.has(row.table)){
   const unexpected=(row.missing||[]).filter(m=>m!=='has_filter');
   if(unexpected.length)policy1UnexpectedProblems.push(`${row.schema}.${row.table}: ${unexpected.join(', ')}`);
   else policy3ExpectedNoFilter.push(row.table);
   continue;
  }
  if(row.missing?.length)policy1UnexpectedProblems.push(`${row.schema}.${row.table}: ${row.missing.join(', ')}`);
 }
 return {policy1UnexpectedProblems,policy3ExpectedNoFilter,excludedTables};
}

if(import.meta.url===`file:///${process.argv[1]?.replace(/\\/g,'/')}`){
 const provider=process.env.DB_PROVIDER,url=process.env.INATTEND_RUNTIME_AUDIT_DATABASE_URL;
 if(!['postgres','mssql'].includes(provider)||!url){
  console.error('Set DB_PROVIDER and INATTEND_RUNTIME_AUDIT_DATABASE_URL to the runtime identity under review.');process.exitCode=1;
 }else{
  try{
   const db=await openDatabase({provider,url,schemaMode:'verify'});
   try{
    const report=await inspectRuntimeIsolation(db.query,provider);
    const out=process.argv.includes('--summary')?{...report,summary:summarizeRuntimeIsolation(report)}:report;
    console.log(JSON.stringify(out,null,2));
    if(process.argv.includes('--strict')&&(report.problems.length||!report.complete))process.exitCode=2;
   }finally{await db.close()}
  }catch(error){console.error(`Runtime isolation inventory failed: ${error.message}`);process.exitCode=1}
 }
}
