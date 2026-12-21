// Disposable review only. Matching repository definitions does not authorize release.
import {readFile} from 'node:fs/promises';
import {companyDiscoveryCandidates} from '../../server/mssql-company-discovery-candidates.js';
import {singleOrgExtraDiscoveryCandidates} from '../../server/mssql-single-org-discovery.js';

const runtime={inattend_revoke_session:['0096_scoped_session_revocation.sql','inattend_session_zdel_cert'],inattend_revoke_user_sessions:['0096_scoped_session_revocation.sql','inattend_session_zdel_cert'],inattend_scoped_invalidate_password_resets:['0113_scoped_password_reset_invalidation.sql','inattend_scoped_reset_cert']};
const dependencies={
 inattend_company_discover_login:['inattend_company_scope_authorized','users'],inattend_company_discover_session:['inattend_company_scope_authorized','sessions','users'],inattend_company_discover_logout:['inattend_company_scope_authorized','sessions','users'],inattend_company_discover_roleCompanies:['inattend_company_scope_authorized','role_assignments'],
 inattend_company_discover_reset:['inattend_company_scope_authorized','password_reset_tokens'],inattend_company_discover_device:['inattend_company_scope_authorized','device_credentials'],inattend_company_discover_recoveryUsername:['inattend_company_scope_authorized','users'],inattend_company_discover_recoveryEmail:['inattend_company_scope_authorized','users','employee_accounts','employees'],inattend_company_discover_alertCompanies:['inattend_company_scope_authorized','alert_scheduler_config'],inattend_company_discover_digestEmail:['inattend_company_scope_authorized','digest_configs'],inattend_company_discover_digestWhatsapp:['inattend_company_scope_authorized','digest_configs'],
 inattend_revoke_session:['inattend_company_scope_authorized','sessions'],inattend_revoke_user_sessions:['inattend_company_scope_authorized','sessions'],inattend_scoped_invalidate_password_resets:['inattend_company_scope_authorized','password_reset_tokens']
};
// SQL Server stores CREATE OR ALTER as CREATE with extra header whitespace.
const normalize=s=>typeof s==='string'?s.replaceAll('\r\n','\n').replace(/^CREATE\s+(?:OR ALTER\s+)?PROCEDURE\b/i,'CREATE PROCEDURE'):'';
async function definitions(){
 const all={...Object.fromEntries(Object.entries(companyDiscoveryCandidates()).map(([name,value])=>[name,value.sql])),...singleOrgExtraDiscoveryCandidates()};
 for(const [name,[file]] of Object.entries(runtime)){
  const source=await readFile(new URL(`../../migrations/mssql/${file}`,import.meta.url),'utf8');
  const statements=[...source.matchAll(/EXEC\(N'((?:''|[^'])*)'\)/g)].map(x=>x[1].replaceAll("''","'"));
  const found=statements.filter(s=>new RegExp(`^CREATE (?:OR ALTER )?PROCEDURE dbo\\.${name}\\b`,'i').test(s));
  if(found.length!==1)throw new Error(`Fixture procedure baseline missing: ${name}`);all[name]=found[0];
 }
 return all;
}
export async function reviewSingleOrgProcedures({q,bootstrapQuery,runtimeQuery}){
 const expected=await definitions(),names=Object.keys(expected),list=names.map(x=>`N'${x}'`).join(',');
 const rows=await q(`SELECT p.name,m.definition,m.execute_as_principal_id,COALESCE(p.principal_id,s.principal_id) owner_id,
 (SELECT COUNT(*) FROM sys.crypt_properties cp WHERE cp.class=1 AND cp.major_id=p.object_id) signatures,
 (SELECT COUNT(*) FROM sys.crypt_properties cp JOIN sys.certificates c ON c.thumbprint=cp.thumbprint WHERE cp.class=1 AND cp.major_id=p.object_id AND c.name=CASE WHEN p.name IN (N'inattend_revoke_session',N'inattend_revoke_user_sessions') THEN N'inattend_session_zdel_cert' ELSE N'inattend_scoped_reset_cert' END AND c.pvt_key_encryption_type=N'NA') expected_signatures,
 (SELECT COUNT(*) FROM sys.database_permissions x WHERE x.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'public') AND x.state IN (N'G',N'W') AND x.permission_name IN (N'EXECUTE',N'CONTROL') AND (x.class=0 OR (x.class=3 AND x.major_id=s.schema_id) OR (x.class=1 AND x.major_id=p.object_id))) public_grants
 FROM sys.procedures p JOIN sys.schemas s ON s.schema_id=p.schema_id JOIN sys.sql_modules m ON m.object_id=p.object_id WHERE s.name=N'dbo' AND p.name IN (${list})`);
 if(rows.length!==names.length)throw new Error('Procedure inventory incomplete');
 const problems=[];
 for(const r of rows){
  const signed=Object.hasOwn(runtime,r.name);
  for(const [label,ok] of Object.entries({definition:Object.hasOwn(expected,r.name)&&normalize(r.definition)===normalize(expected[r.name]),owner:r.owner_id===1,executionContext:r.execute_as_principal_id===null,publicGrant:r.public_grants===0,signatureCount:r.signatures===(signed?1:0),expectedSignature:r.expected_signatures===(signed?1:0)}))if(!ok)problems.push(`${r.name}: ${label} mismatch`);
 }
 if(new Set(rows.map(r=>r.name)).size!==names.length)problems.push('Duplicate procedure inventory');
 const refs=await q(`SELECT p.name proc_name,d.referenced_server_name,d.referenced_database_name,d.referenced_schema_name,d.referenced_entity_name,d.referenced_id,d.is_ambiguous,d.is_caller_dependent FROM sys.sql_expression_dependencies d JOIN sys.procedures p ON p.object_id=d.referencing_id JOIN sys.schemas s ON s.schema_id=p.schema_id WHERE s.name=N'dbo' AND p.name IN (${list})`);
 for(const name of names){
  const matches=refs.filter(r=>r.proc_name===name),seen=matches.map(r=>r.referenced_entity_name);
  if(matches.some(r=>r.referenced_server_name!==null||r.referenced_database_name!==null||r.referenced_schema_name!=='dbo'||!Number.isSafeInteger(r.referenced_id)||r.referenced_id<=0||![0,false].includes(r.is_ambiguous)||![0,false].includes(r.is_caller_dependent))||seen.length!==dependencies[name].length||new Set(seen).size!==seen.length||dependencies[name].some(d=>!seen.includes(d)))problems.push(`${name}: dependency mismatch`);
 }
 for(const name of names){
  const text="SELECT HAS_PERMS_BY_NAME(?,N'OBJECT',N'EXECUTE') can_execute,HAS_PERMS_BY_NAME(?,N'OBJECT',N'ALTER') can_alter,HAS_PERMS_BY_NAME(?,N'OBJECT',N'CONTROL') can_control",args=Array(3).fill(`dbo.[${name}]`);
  const [b]=await bootstrapQuery(text,args),[r]=await runtimeQuery(text,args),isRuntime=Object.hasOwn(runtime,name);
  if(!b||!r||b.can_execute!==(isRuntime?0:1)||r.can_execute!==(isRuntime?1:0)||![b.can_alter,b.can_control,r.can_alter,r.can_control].every(x=>x===0))problems.push(`${name}: effective permissions mismatch`);
 }
 return {ok:problems.length===0,proceduresChecked:rows.length,dependenciesChecked:refs.length,problems,releaseApproved:false};
}
