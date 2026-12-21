import test from 'node:test';
import assert from 'node:assert/strict';
import {createSingleOrgAudit} from '../server/mssql-single-org-audit.js';
import {openSingleOrgRuntime} from '../server/mssql-single-org-runtime.js';
import {singleOrgAuditProcedureCandidates,verifyAuditProcedures} from '../server/mssql-single-org-audit-procedures.js';

const procedureRows=()=>Object.entries(singleOrgAuditProcedureCandidates).map(([key,definition])=>({name:`inattend_single_org_audit_${key}`,definition,execute_as_principal_id:-2,object_owner:null,schema_owner:1,dbo_id:1,metadata_visible:1,security_visible:1,public_grants:0}));

function fixture(owner=0){
 const calls=[];
 class ConnectionPool{async connect(){calls.push('connect');return this}async close(){calls.push('close')}}
 class Transaction{async begin(){calls.push('begin')}async commit(){calls.push('commit')}async rollback(){calls.push('rollback')}}
 class Request{async query(sql){calls.push(sql);const rights=Object.fromEntries([...Array(7).keys()].map(i=>[`role_${i}`,0]).concat([...Array(6).keys()].map(i=>[`server_${i}`,0]),[...Array(4).keys()].map(i=>[`database_${i}`,0])));return {recordset:sql.includes('ORIGINAL_LOGIN()')?[{server_name:'SERVER',database_name:'fixture',database_id:7,login_name:'audit',user_name:'audit',db_owner:owner,sysadmin:0,db_control:0,schema_alter:0,create_table:0,...rights}]:sql.includes('FROM sys.objects o JOIN sys.schemas s')?procedureRows():[]}}}
 const driver={ConnectionPool,Transaction,Request,ISOLATION_LEVEL:{SERIALIZABLE:4}};
 const config={server:'host',database:'fixture',user:'audit',password:'fixture',options:{encrypt:true,trustServerCertificate:false}};
 const expected={server:'SERVER',database:'fixture',databaseId:7};
 return {calls,driver,config,expected};
}
test('audit reader executes only fixed inventory statements and closes its pool',async()=>{
 const f=fixture(),audit=createSingleOrgAudit(f);
 await audit.auditTransaction(async q=>{await q('SELECT id,status FROM dbo.inattend_tenants');await q('SELECT company_id,tenant_id FROM dbo.inattend_company_tenants')});
 assert.ok(f.calls.includes('EXEC dbo.inattend_single_org_audit_tenants'));assert.ok(f.calls.includes('EXEC dbo.inattend_single_org_audit_memberships'));assert.ok(f.calls.includes('commit'));
 await assert.rejects(audit.auditTransaction(q=>q('DELETE FROM dbo.companies')),/restricted/);assert.ok(f.calls.includes('rollback'));
 await audit.close();await assert.rejects(audit.auditTransaction(()=>{}),/restricted/);assert.ok(f.calls.includes('close'));
});
test('audit procedure verifier rejects modified definitions, public grants, owner changes and missing metadata',()=>{
 assert.doesNotThrow(()=>verifyAuditProcedures(procedureRows()));
 for(const change of [{definition:'ALTER PROCEDURE anything'}, {public_grants:1},{public_grants:null},{schema_owner:2},{object_owner:2},{execute_as_principal_id:1},{metadata_visible:0},{security_visible:0}]){
  const rows=procedureRows();Object.assign(rows[0],change);assert.throws(()=>verifyAuditProcedures(rows),/verification failed/);
 }
 assert.throws(()=>verifyAuditProcedures(procedureRows().slice(1)),/verification failed/);
});
test('audit rejects privileged identity and unencrypted configuration',async()=>{
 const f=fixture(1),audit=createSingleOrgAudit(f);await assert.rejects(audit.auditTransaction(()=>{}),/restricted/);await audit.close();
 assert.throws(()=>createSingleOrgAudit({...f,config:{...f.config,options:{encrypt:true,trustServerCertificate:true}}}),/restricted/);
});
test('startup configuration rejects malformed input and reused audit login',async()=>{
 await assert.rejects(openSingleOrgRuntime({env:{INATTEND_SINGLE_ORG_CONFIG:'{secret'}}),/Invalid single-organization/);
 const f=fixture(),env={INATTEND_SINGLE_ORG_CONFIG:JSON.stringify({configuration:{entries:[{runtime:f.config,bootstrap:{...f.config,user:'bootstrap'}}]},audit:f.config,expected:f.expected})};
 await assert.rejects(openSingleOrgRuntime({env,driver:f.driver}),/Invalid single-organization/);assert.deepEqual(f.calls,[]);
});
