// Synthetic rows only, on the marker-guarded RLS fixture and restricted principals.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function verifyP0SelfHolidayRequests({q,base,cookie,companyA,companyB,employeeB,siteB}) {
 const now=new Date().toISOString(),manager=randomUUID(),employment=randomUUID(),otherSite=randomUUID();
 const local=randomUUID(),wrongSite=randomUUID(),foreign=randomUUID(),sealed=randomUUID(),draft=randomUUID();
 await q(2,'INSERT INTO employees(id,company_id,employee_number,display_name,email,status,created_at) VALUES(?,?,?,?,?,?,?)',[manager,companyB,'P0-MGR','Manager','manager@example.invalid','Active',now]);
 await q(2,'INSERT INTO employments(id,company_id,employee_id,start_date,created_at,created_by) VALUES(?,?,?,?,?,?)',[employment,companyB,employeeB,'2020-01-01',now,'fixture']);
 await q(2,'INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,effective_from,site_id,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),companyB,employeeB,employment,'2020-01-01',siteB,now,'fixture']);
 await q(2,'INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)',[otherSite,companyB,'P0-OTHER','Other','UTC','Active',now]);
 for(const [id,site,date,name] of [[local,siteB,'2098-10-20','Local'],[wrongSite,otherSite,'2098-10-21','Wrong site'],[sealed,null,'2097-05-01','Sealed']])
  await q(2,'INSERT INTO optional_holidays(id,company_id,holiday_date,name,category,site_id) VALUES(?,?,?,?,?,?)',[id,companyB,date,name,'optional',site]);
 await q(1,'INSERT INTO optional_holidays(id,company_id,holiday_date,name,category) VALUES(?,?,?,?,?)',[foreign,companyA,'2098-10-22','Foreign','optional']);
 const post=id=>fetch(`${base}/api/self/holidays/${id}/request`,{method:'POST',headers:{origin:'http://localhost:3000',cookie}});
 assert.equal((await post(local)).status,400,'missing reporting manager');
 await q(2,'INSERT INTO reporting_lines(employee_id,company_id,manager_employee_id) VALUES(?,?,?)',[employeeB,companyB,manager]);
 assert.equal((await post(wrongSite)).status,404,'other site cannot be requested');
 assert.equal((await post(foreign)).status,404,'other company cannot be requested');
 await q(2,'INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by) VALUES(?,?,?,?,?)',[draft,companyB,'2097-05',now,'fixture']);
 await q(2,'INSERT INTO payroll_reconciliation(draft_id,company_id,state,changed_at,changed_by) VALUES(?,?,?,?,?)',[draft,companyB,'Sealed',now,'fixture']);
 assert.equal((await post(sealed)).status,409,'sealed period blocks holiday request');
 const race=await Promise.all([post(local),post(local)]);
 assert.deepEqual(race.map(r=>r.status).sort(),[201,409],'one concurrent request is accepted');
 const rows=await q(2,'SELECT id FROM holiday_requests WHERE company_id=? AND employee_id=? AND holiday_id=?',[companyB,employeeB,local]);
 assert.equal(rows.length,1);
 const audit=await q(2,"SELECT id FROM audit_events WHERE company_id=? AND action='holiday.requested' AND target_id=?",[companyB,rows[0].id]);
 assert.equal(audit.length,1);
 assert.equal((await q(1,'SELECT id FROM holiday_requests WHERE company_id=?',[companyB])).length,0,'other company cannot see request');
 return {valid:true,duplicateRace:true,missingManager:true,siteIsolation:true,companyIsolation:true,sealedPeriod:true,audit:true};
}
