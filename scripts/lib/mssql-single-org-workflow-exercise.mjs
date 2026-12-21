// Isolated leave handlers and real session auth; full-app gates remain closed.
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {verifyP0LeaveHandlers} from './mssql-p0-leave-handlers.mjs';
import {password} from './mssql-single-org-access-fixture.mjs';
import {SINGLE_ORG_WORKFLOW_GRANTS} from './mssql-single-org-grant-candidate.mjs';
import {exerciseCatalogAudit} from './mssql-single-org-catalog-audit-exercise.mjs';

export async function exerciseNoRlsLeaveWorkflows({q,execute,pools,names,db,data,base,employeeCookie,fixture}){
 const company=data.companies[1],employee=data.employees[2],manager=randomUUID(),draft=randomUUID(),now=data.now;
 await q('INSERT INTO employees(id,company_id,employee_number,display_name,email,status,created_at) VALUES(?,?,?,?,?,?,?)',[manager,company,'MGR','Manager','manager@example.invalid','Active',now]);
 await q('INSERT INTO reporting_lines(employee_id,company_id,manager_employee_id) VALUES(?,?,?)',[employee,company,manager]);
 await q('INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by) VALUES(?,?,?,?,?)',[draft,company,'2097-05',now,'fixture']);
 await q('INSERT INTO payroll_reconciliation(draft_id,company_id,state,changed_at,changed_by) VALUES(?,?,?,?,?)',[draft,company,'Sealed',now,'fixture']);
 const principal=names.bootstrap;
 const grants={SELECT:['schema_migrations','leave_calendars','leave_holidays','custom_field_definitions','reporting_lines','approval_delegations','overtime_requests','overtime_approvals','leave_ledger','api_idempotency_keys','comp_off_requests','leave_encashment_requests','password_reset_tokens'],INSERT:['api_idempotency_keys','leave_ledger','leave_types','comp_off_requests','leave_encashment_requests','password_reset_tokens','sites','site_time_zones','leave_holidays','leave_calendars'],UPDATE:['companies','comp_off_requests','leave_encashment_requests','password_reset_tokens','sites','leave_calendars','leave_requests'],EXECUTE:['inattend_scoped_invalidate_password_resets']};
 try{
  for(const [permission,tables] of Object.entries(SINGLE_ORG_WORKFLOW_GRANTS))for(const table of tables)await q(`GRANT ${permission} ON OBJECT::dbo.[${table}] TO [${principal}]`);
  for(const table of ['companies','employees','sessions','audit_events','api_idempotency_keys','leave_ledger','leave_types','comp_off_requests','leave_encashment_requests']){
   const [p]=await execute(pools[2],"SELECT HAS_PERMS_BY_NAME(?,N'OBJECT',N'DELETE') AS del,HAS_PERMS_BY_NAME(?,N'OBJECT',N'ALTER') AS alt,HAS_PERMS_BY_NAME(?,N'OBJECT',N'CONTROL') AS ctl",Array(3).fill(`dbo.[${table}]`));
   assert.ok([p.del,p.alt,p.ctl].every(x=>x===0||x===false),`${table}: delete, alter or control is granted or unknown`);
  }
  const catalogAudit=await exerciseCatalogAudit({q,execute,pool:pools[2],fixture,login:principal});
  const fixtureQuery=(index,sql,args)=>index===1?execute(pools[1],sql,args):q(sql,args);
  const result=await verifyP0LeaveHandlers({q:fixtureQuery,scopedDb:db,companyA:data.companies[0],companyB:company,employeeB:employee,loginBase:base,employeeCookie,syntheticPassword:password,expectDatabaseIsolation:false});
  return {...result,criticalTablesNoDeleteAlterControl:9,catalogAudit};
 }finally{for(const [permission,tables] of Object.entries(grants))for(const table of tables)await q(`REVOKE ${permission} ON dbo.[${table}] FROM [${principal}]`)}
}
