// Test the read-only catalog auditor and its negative control inside the fixture.
import assert from 'node:assert/strict';
import {inspectSingleOrgPermissions} from '../../server/mssql-single-org-permission-audit.js';
import {SINGLE_ORG_BOOTSTRAP_EXECUTE} from './mssql-single-org-grant-candidate.mjs';
import {inspectBootstrapColumns} from '../../server/mssql-company-bootstrap-columns.js';

export async function exerciseCatalogAudit({q,execute,pool,fixture,login}){
 const expected={server:fixture.intent.server,database:fixture.intent.names.database,databaseId:fixture.observed.databaseId,login};
 const inspect=()=>inspectSingleOrgPermissions({auditQuery:q,principalQuery:(sql,args)=>execute(pool,sql,args),expected,kind:'runtime'});
 const baseline=await inspect();
 assert.equal(baseline.metadataVerified,true);assert.equal(baseline.identityVerified,true);assert.equal(baseline.restricted,true);
 assert.equal(baseline.legacyProceduresChecked,28,'Legacy procedure inventory must be complete for this fixture');
 assert.ok(baseline.objectsChecked>100);assert.equal(baseline.inventoryStable,true);assert.equal(baseline.objectPermissionsClean,true);assert.equal(baseline.ok,false);
 await q(`GRANT DELETE ON dbo.employees TO [${login}]`);
 try{
  const unsafe=await inspect();
  assert.ok(unsafe.problems.some(x=>x.includes('[dbo].[employees]')&&x.includes('can_delete')),'Explicit unsafe DELETE must be detected');
 }finally{await q(`REVOKE DELETE ON dbo.employees FROM [${login}]`)}
 await q(`GRANT EXECUTE ON dbo.inattend_invalidate_password_resets TO [${login}]`);
 try{assert.ok((await inspect()).problems.some(x=>x.includes('[dbo].[inattend_invalidate_password_resets]')&&x.includes('can_execute')),'Legacy unscoped procedure grant must be detected')}
 finally{await q(`REVOKE EXECUTE ON dbo.inattend_invalidate_password_resets FROM [${login}]`)}
 const role=`${login}_legacy_role`;
 await q(`CREATE ROLE [${role}]; GRANT EXECUTE ON dbo.inattend_invalidate_password_resets TO [${role}]; ALTER ROLE [${role}] ADD MEMBER [${login}]`);
 try{assert.ok((await inspect()).problems.some(x=>x.includes('[dbo].[inattend_invalidate_password_resets]')&&x.includes('can_execute')),'Inherited legacy procedure grant must be detected')}
 finally{await q(`ALTER ROLE [${role}] DROP MEMBER [${login}]; DROP ROLE [${role}]`)}
 await q(`GRANT EXECUTE ON dbo.inattend_revoke_role_assignment TO [${login}]`);
 try{assert.ok((await inspect()).problems.some(x=>x.includes('[dbo].[inattend_revoke_role_assignment]')&&x.includes('can_execute')),'Legacy unscoped role grant must be detected')}
 finally{await q(`REVOKE EXECUTE ON dbo.inattend_revoke_role_assignment FROM [${login}]`)}
 await q(`GRANT EXECUTE ON SCHEMA::dbo TO [${login}]`);
 try{assert.ok((await inspect()).problems.some(x=>x.includes('[dbo].[inattend_delete_leave_type]')&&x.includes('can_execute')),'Schema-wide inherited legacy execute must be detected')}
 finally{await q(`REVOKE EXECUTE ON SCHEMA::dbo FROM [${login}]`)}
 return {objectsChecked:baseline.objectsChecked,legacyProceduresChecked:baseline.legacyProceduresChecked,inventoryStable:baseline.inventoryStable,objectPermissionsClean:baseline.objectPermissionsClean,problems:baseline.problems.length,unsafeDeleteDetected:true,legacyResetGrantDetected:true,inheritedLegacyGrantDetected:true,legacyRoleGrantDetected:true,schemaWideLegacyGrantDetected:true,releaseGateClosed:true};
}

export async function exerciseBootstrapCatalogAudit({q,execute,pool,fixture,login,includeSetupState=false}){
 const expected={server:fixture.intent.server,database:fixture.intent.names.database,databaseId:fixture.observed.databaseId,login};
 const bootstrapObjects=[...SINGLE_ORG_BOOTSTRAP_EXECUTE,'inattend_company_scope_authorized','inattend_tenant_scope_authorized','inattend_resolved_tenant',...(includeSetupState?['inattend_bootstrap_setup_state']:[])];
 const inspect=()=>inspectSingleOrgPermissions({auditQuery:q,principalQuery:(sql,args)=>execute(pool,sql,args),expected,kind:'bootstrap',bootstrapObjects});
 const baseline=await inspect();
 assert.equal(baseline.metadataVerified,true);assert.equal(baseline.identityVerified,true);assert.equal(baseline.restricted,true);
 assert.ok(baseline.objectsChecked>100);assert.equal(baseline.inventoryStable,true);assert.equal(baseline.ok,false);
 await q(`GRANT SELECT ON dbo.users TO [${login}]`);
 try{
  const unsafe=await inspect();
  assert.ok(unsafe.problems.some(x=>x.includes('[dbo].[users]')&&x.includes('can_select')),'Unexpected identity table access must be detected');
 }finally{await q(`REVOKE SELECT ON dbo.users FROM [${login}]`)}
 const tables=await q("SELECT s.name schema_name,t.name table_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id WHERE t.is_ms_shipped=0 ORDER BY s.name,t.name");
 const columns=()=>inspectBootstrapColumns(q,(sql,args)=>execute(pool,sql,args),tables);
 const columnBaseline=await columns();assert.ok(columnBaseline.columnsChecked>100);assert.equal(columnBaseline.ok,true,'Baseline bootstrap column visibility must be clean');
 await q(`GRANT SELECT (username) ON dbo.users TO [${login}]`);
 try{assert.equal((await columns()).ok,false,'Column-only identity exposure must be detected')}
 finally{await q(`REVOKE SELECT (username) ON dbo.users FROM [${login}]`)}
 return {objectsChecked:baseline.objectsChecked,inventoryStable:baseline.inventoryStable,objectPermissionsClean:baseline.objectPermissionsClean,problems:baseline.problems.length,columnsChecked:columnBaseline.columnsChecked,columnPermissionsClean:columnBaseline.ok,unsafeUsersReadDetected:true,unsafeColumnReadDetected:true,releaseGateClosed:true};
}
