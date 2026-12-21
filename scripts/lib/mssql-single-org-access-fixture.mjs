// Synthetic data and narrowly enumerated grants in a marker-verified fixture only.
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {hashPassword} from '../../server/security.js';

export const password='Disposable-Fixture#842';
export async function seedAccessFixture(q,names){
 const now=new Date().toISOString(),tenant=randomUUID(),companies=[randomUUID(),randomUUID()],sites=[randomUUID(),randomUUID(),randomUUID()];
 const employees=sites.map(()=>randomUUID()),users=sites.map(()=>randomUUID());
 for(let i=0;i<2;i++)await q('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[companies[i],`Entity ${i}`,now]);
 await q("EXECUTE AS USER=N'dbo'; INSERT INTO inattend_tenants(id,name,status,created_at) VALUES(?,?,?,?); REVERT",[tenant,'Fixture','Active',now]);
 for(let i=0;i<2;i++)await q("EXECUTE AS USER=N'dbo'; INSERT INTO inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(?,?,?,?); INSERT INTO inattend_company_principal_grants(principal_name,company_id) VALUES(?,?); REVERT",[companies[i],tenant,'fixture',now,i?names.bootstrap:names.runtime,companies[i]]);
 for(let i=0;i<3;i++){
  const company=companies[i===2?1:0],employment=randomUUID();
  await q('INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)',[sites[i],company,`S${i}`,`Site ${i}`,'UTC','Active',now]);
  await q('INSERT INTO employees(id,company_id,employee_number,display_name,email,status,created_at) VALUES(?,?,?,?,?,?,?)',[employees[i],company,`E${i}`,`Person ${i}`,`person${i}@example.invalid`,'Active',now]);
  await q('INSERT INTO employments(id,company_id,employee_id,start_date,created_at,created_by) VALUES(?,?,?,?,?,?)',[employment,company,employees[i],'2020-01-01',now,'fixture']);
  await q('INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,effective_from,site_id,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),company,employees[i],employment,'2020-01-01',sites[i],now,'fixture']);
  await q('INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)',[users[i],company,`fixture_user_${i}`,`User ${i}`,hashPassword(password),'employee']);
  await q('INSERT INTO employee_accounts(user_id,company_id,employee_id) VALUES(?,?,?)',[users[i],company,employees[i]]);
  await q('INSERT INTO role_assignments(id,user_id,company_id,site_id,role,created_at,created_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),users[i],company,i===1?sites[0]:null,'hr_admin',now,'fixture']);
  if(i===1)await q('INSERT INTO role_assignments(id,user_id,company_id,site_id,role,created_at,created_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),users[i],company,sites[0],'attendance_admin',now,'fixture']);
  if(i===0)await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),users[i],company,'attendance_admin',now,'fixture']);
  await q('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',[randomUUID(),company,employees[i],now,'IN','Manual',now]);
 }
 const tables=['companies','users','sessions','employee_accounts','employees','role_assignments','user_mfa','company_ip_allowlist','company_security_policies','tenant_module_flags','company_settings','employments','employee_assignments','sites','org_masters','punches','site_time_zones','leave_requests','leave_types'];
 const view=await q("SELECT LOWER(CONVERT(varchar(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(OBJECT_ID(N'dbo.active_shift_rosters',N'V'))),2)) AS hash");
 assert.equal(view[0]?.hash,'ba078a15267a8546f7a473a9f65826456fd1658acae7051f5f18425941f343ee','reviewed roster view must match');
 for(const principal of [names.runtime,names.bootstrap]){
  for(const table of tables)await q(`IF OBJECT_ID(N'dbo.${table}',N'U') IS NOT NULL GRANT SELECT ON dbo.[${table}] TO [${principal}]`);
  for(const table of ['sessions','audit_events'])await q(`GRANT INSERT ON dbo.[${table}] TO [${principal}]`);
  await q(`GRANT UPDATE ON dbo.sessions TO [${principal}]`);
  await q(`GRANT SELECT ON dbo.active_shift_rosters TO [${principal}]`);
  for(const name of ['inattend_company_scope_authorized','inattend_tenant_scope_authorized','inattend_resolved_tenant'])await q(`GRANT SELECT ON dbo.[${name}] TO [${principal}]`);
  for(const proc of ['inattend_revoke_session','inattend_revoke_user_sessions'])await q(`GRANT EXECUTE ON dbo.[${proc}] TO [${principal}]`);
 }
 return {tenant,companies,sites,employees,users,now};
}
