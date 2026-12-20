import assert from 'node:assert/strict';
import { inspectMssqlEffectivePermissions, inspectMssqlConfiguredPrincipals } from './mssql-effective-permissions.mjs';
import { inspectMssqlCompanyInventory } from './mssql-company-inventory.mjs';

export async function verifyP0Permissions({q,intent,companyA,companyB}) {
 const admin=(sql,args)=>q(0,sql,args),runtime=(sql,args)=>q(1,sql,args);
 const inventory=await inspectMssqlCompanyInventory(admin,JSON.stringify({[companyA]:'fixture',[companyB]:'fixture'}));
 assert.equal(inventory.ok,true,'company configuration matches visible fixture companies');
 const incomplete=await inspectMssqlCompanyInventory(admin,JSON.stringify({[companyA]:'fixture'}));
 assert.equal(incomplete.ok,false,'missing company must block');
 const effective=await inspectMssqlEffectivePermissions(admin,runtime,intent.names.runtime);
 const unscoped=await q(0,"SELECT t.name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id WHERE s.name=N'dbo' AND t.is_ms_shipped=0 AND NOT EXISTS (SELECT 1 FROM sys.columns c WHERE c.object_id=t.object_id AND c.name IN (N'company_id',N'tenant_id')) ORDER BY t.name");
 assert.equal(effective.ok,false,'broad reads of unscoped tables must block readiness');
 assert.ok(effective.problems.some(problem=>problem.includes('[dbo].[companies]: unscoped SELECT')));
 await q(0,`GRANT DELETE ON OBJECT::dbo.sites TO [${intent.names.runtime}]`);
 try {
  const elevated=await inspectMssqlEffectivePermissions(admin,runtime,intent.names.runtime);
  assert.ok(elevated.problems.some(problem=>problem.includes('[dbo].[sites]: can_delete')),'effective DELETE must block');
 } finally { await q(0,`REVOKE DELETE ON OBJECT::dbo.sites FROM [${intent.names.runtime}]`); }
 await q(0,`GRANT ALTER ANY SECURITY POLICY TO [${intent.names.runtime}]`);
 try {
  const elevated=await inspectMssqlEffectivePermissions(admin,runtime,intent.names.runtime);
  assert.ok(elevated.problems.some(problem=>problem.startsWith('db_4:')),'effective DDL must block');
 } finally { await q(0,`REVOKE ALTER ANY SECURITY POLICY FROM [${intent.names.runtime}]`); }
 const raw=JSON.stringify({[companyA]:'runtime',[companyB]:'bootstrap'});
 const report=await inspectMssqlConfiguredPrincipals(admin,raw,async key=>({query:(sql,args)=>q(key==='runtime'?1:2,sql,args),close:async()=>{}}),key=>({user:intent.names[key]}));
 assert.deepEqual(report,{ok:false,checked:2,failed:2},'each broad company principal must block readiness');
 return {effectiveTablesChecked:effective.tablesChecked,unscopedReadsBlockedByGate:true,effectiveDeleteAndDdlBlocked:true,
  companyInventoryMatched:true,companyPrincipalsChecked:report.checked,unscopedTables:unscoped.map(row=>row.name)};
}
