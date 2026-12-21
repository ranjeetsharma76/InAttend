// Synthetic full offboarding path; all grants apply only to a disposable fixture.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {hashPassword,tokenHash} from '../../server/security.js';
import {password} from './mssql-single-org-access-fixture.mjs';
import {invalidateFlagsCache} from '../../server/modules/flags/flagsCache.js';
import mssql from 'mssql';

export async function exerciseOffboarding({q,execute,runtimePool,base,admin,otherCompanyAdmin,data,runtimeLogin,otherRuntimeLogin,fixture}){
 const employee=randomUUID(),user=randomUUID(),employment=randomUUID(),device=randomUUID(),asset=randomUUID(),reset=`offboard-${randomUUID()}`,company=data.companies[0],now=data.now;
 const grants={SELECT:['offboarding_cases','offboarding_tasks','user_role_grants','device_employee_mappings','employee_loans','employee_documents','offboarding_exit_interviews','offboarding_separation_letters','fnf_settlements','company_assets','asset_events','password_reset_tokens','alert_rules','alert_channels','employee_salary_structures','leave_ledger','leave_types','module_flag_audit'],INSERT:['offboarding_cases','offboarding_tasks','employee_documents','offboarding_exit_interviews','offboarding_separation_letters','fnf_settlements','asset_events','module_flag_audit','company_settings'],UPDATE:['offboarding_cases','offboarding_tasks','users','employees','user_mfa','employments','employee_assignments','employee_loans','fnf_settlements','offboarding_separation_letters','employee_documents','company_assets','company_settings'],EXECUTE:['inattend_scoped_revoke_role_assignment','inattend_scoped_revoke_user_role_grant','inattend_scoped_delete_device_employee_mappings']};
 const request=async(path,method,cookie,body)=>fetch(base+path,{method,headers:{cookie,origin:'http://localhost:3000',...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const expect=async(promise,status,label)=>{const r=await promise;assert.equal(r.status,status,`${label}: ${await r.clone().text()}`);return r};
 try{
  for(const [permission,objects] of Object.entries(grants))for(const object of objects)await q(`GRANT ${permission} ON dbo.[${object}] TO [${runtimeLogin}]`);
  const signer=await q("SELECT type,(SELECT COUNT(*) FROM sys.database_role_members WHERE member_principal_id=p.principal_id) roles,(SELECT COUNT(*) FROM sys.database_permissions d WHERE d.grantee_principal_id=p.principal_id AND d.state IN ('G','W') AND NOT (d.class=1 AND d.major_id IN (OBJECT_ID(N'dbo.role_assignments'),OBJECT_ID(N'dbo.user_role_grants'),OBJECT_ID(N'dbo.device_employee_mappings')) AND d.minor_id=0 AND d.permission_name IN ('SELECT','DELETE'))) extra_grants,(SELECT COUNT(*) FROM sys.database_permissions d WHERE d.grantee_principal_id=p.principal_id AND d.state='G' AND d.class=1 AND d.major_id IN (OBJECT_ID(N'dbo.role_assignments'),OBJECT_ID(N'dbo.user_role_grants'),OBJECT_ID(N'dbo.device_employee_mappings')) AND d.minor_id=0 AND d.permission_name IN ('SELECT','DELETE')) permitted FROM sys.database_principals p WHERE name=N'inattend_scoped_offboarding_signer'");
  assert.equal(signer.length,1);assert.equal(signer[0].type,'C');assert.equal(signer[0].roles,0);assert.equal(signer[0].extra_grants,0);assert.equal(signer[0].permitted,6);
  const sig=await q("SELECT COUNT(*) n FROM sys.procedures p JOIN sys.sql_modules m ON m.object_id=p.object_id JOIN sys.crypt_properties cp ON cp.class=1 AND cp.major_id=p.object_id JOIN sys.certificates c ON c.thumbprint=cp.thumbprint WHERE p.name IN ('inattend_scoped_revoke_role_assignment','inattend_scoped_revoke_user_role_grant','inattend_scoped_delete_device_employee_mappings') AND m.execute_as_principal_id IS NULL AND c.name='inattend_scoped_offboarding_cert' AND c.pvt_key_encryption_type='NA'");assert.equal(sig[0].n,3);
  const unscoped=await new mssql.ConnectionPool({server:'127.0.0.1',database:fixture.intent.names.database,user:runtimeLogin,password:fixture.passwords.runtime,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();
  try{for(const [proc,args] of [['inattend_scoped_revoke_role_assignment',[data.users[0],company,'manager']],['inattend_scoped_revoke_user_role_grant',[data.users[0],company,'manager']],['inattend_scoped_delete_device_employee_mappings',[data.employees[0],company]]])await assert.rejects(execute(unscoped,`EXEC dbo.${proc} ${args.map(()=>'?').join(',')}`,args),/Verified company scope required/i)}finally{await unscoped.close()}
  await q(`GRANT SELECT ON dbo.offboarding_cases TO [${otherRuntimeLogin}]`);
  await assert.rejects(q("EXECUTE AS USER=N'dbo'; BEGIN TRY INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,row_version,updated_by,updated_at) VALUES(?,?,NULL,'MOD_PAYROLL',1,1,'FULL_STATUTORY',1,?,?); END TRY BEGIN CATCH REVERT; THROW; END CATCH; REVERT",[randomUUID(),data.tenant,'fixture',now]),/FOREIGN KEY/i);
  for(const [key,mode] of [['MOD_PAYROLL','FULL_STATUTORY'],['MOD_ASSETS',null]])await q('INSERT INTO inattend_single_org_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,row_version,updated_by,updated_at) VALUES(?,?,NULL,?,1,1,?,1,?,?)',[randomUUID(),data.tenant,key,mode,'fixture',now]);
  await assert.rejects(q('INSERT INTO inattend_single_org_module_flags(id,tenant_id,company_id,module_key,updated_at) VALUES(?,?,?,?,?)',[randomUUID(),data.tenant,randomUUID(),'MOD_HELPDESK',now]),/FOREIGN KEY/i);
  invalidateFlagsCache(data.tenant,company);
  const modules=await expect(request('/api/admin/modules?scope=company','GET',admin),200,'organization module read');assert.equal((await modules.json()).flags.find(f=>f.moduleKey==='MOD_PAYROLL').modeCode,'FULL_STATUTORY');
  await expect(request('/api/admin/modules','PUT',admin,{scope:'company',changes:{MOD_HELPDESK:{enabled:false}},reason:'Fixture company setting'}),200,'company module update');
  const overrides=await q("SELECT company_id,is_enabled FROM inattend_single_org_module_flags WHERE tenant_id=? AND module_key='MOD_HELPDESK'",[data.tenant]);assert.equal(overrides.length,1);assert.equal(overrides[0].company_id,company);assert.equal(overrides[0].is_enabled,0);
  const otherFlags=await expect(request('/api/org/features','GET',otherCompanyAdmin),200,'other company module read');const otherBefore=await otherFlags.json();assert.equal(otherBefore.flags.find(f=>f.moduleKey==='MOD_HELPDESK').isEnabled,true);assert.equal(otherBefore.flags.find(f=>f.moduleKey==='MOD_NOTICEBOARD').isEnabled,true);
  await expect(request('/api/admin/modules','PUT',admin,{scope:'tenant',changes:{MOD_NOTICEBOARD:{enabled:false}},reason:'Fixture organization setting'}),200,'organization module update');
  const otherAfter=await expect(request('/api/org/features','GET',otherCompanyAdmin),200,'other company refreshed module read');assert.equal((await otherAfter.json()).flags.find(f=>f.moduleKey==='MOD_NOTICEBOARD').isEnabled,false);
  const otherRole=randomUUID();
  await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[otherRole,data.users[2],data.companies[1],'manager',now,'fixture']);
  for(const [proc,args] of [['inattend_scoped_revoke_role_assignment',[data.users[2],data.companies[1],'manager']],['inattend_scoped_revoke_user_role_grant',[data.users[2],data.companies[1],'manager']],['inattend_scoped_delete_device_employee_mappings',[data.employees[2],data.companies[1]]]])await assert.rejects(execute(runtimePool,`EXEC dbo.${proc} ${args.map(()=>'?').join(',')}`,args),/Verified company scope required/i);
  assert.equal(Number((await q('SELECT COUNT(*) n FROM role_assignments WHERE id=?',[otherRole]))[0].n),1);
  await q(`GRANT EXECUTE ON dbo.inattend_revoke_role_assignment TO [${runtimeLogin}]`);
  try{await execute(runtimePool,'EXEC dbo.inattend_revoke_role_assignment ?,?,?',[data.users[2],data.companies[1],'manager'])}finally{await q(`REVOKE EXECUTE ON dbo.inattend_revoke_role_assignment FROM [${runtimeLogin}]`)}
  assert.equal(Number((await q('SELECT COUNT(*) n FROM role_assignments WHERE id=?',[otherRole]))[0].n),0,'Legacy procedure accepts an unrelated company from a restricted runtime');
  await q('INSERT INTO employees(id,company_id,employee_number,display_name,email,status,kiosk_pin_hash,created_at) VALUES(?,?,?,?,?,?,?,?)',[employee,company,'OFF-FIXTURE','Fixture Exiting','exit@example.invalid','Active','fixture-pin',now]);
  await q('INSERT INTO employments(id,company_id,employee_id,start_date,created_at,created_by) VALUES(?,?,?,?,?,?)',[employment,company,employee,'2020-01-01',now,'fixture']);
  await q('INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,effective_from,site_id,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),company,employee,employment,'2020-01-01',data.sites[0],now,'fixture']);
  await q('INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)',[user,company,'fixture_offboard','Fixture Exiting',hashPassword(password),'employee']);
  await q('INSERT INTO employee_accounts(user_id,company_id,employee_id) VALUES(?,?,?)',[user,company,employee]);
  await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),user,company,'employee',now,'fixture']);
  await q('INSERT INTO password_reset_tokens(id,company_id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)',[randomUUID(),company,user,tokenHash(reset),'2099-01-01T00:00:00.000Z',now]);
  await q('INSERT INTO devices(id,company_id,code,name,vendor,created_at) VALUES(?,?,?,?,?,?)',[device,company,'OFF-DEV','Offboarding fixture','fixture',now]);
  await q('INSERT INTO device_employee_mappings(device_id,company_id,device_employee_code,employee_id) VALUES(?,?,?,?)',[device,company,'OFF-1',employee]);
  await q('INSERT INTO company_assets(id,company_id,asset_tag,category,name,status,assigned_employee_id,assigned_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[asset,company,'OFF-ASSET','Laptop','Fixture laptop','Assigned',employee,now,now,now]);
  await q('INSERT INTO employee_salary_structures(id,company_id,employee_id,effective_from,annual_ctc,monthly_gross,components_json,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?)',[randomUUID(),company,employee,'2020-01-01',0.36,0.03,'[]',now,'fixture']);
  await q('INSERT INTO employee_loans(id,company_id,employee_id,principal_amount,emi_amount,total_installments,remaining_balance,start_period,status,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[randomUUID(),company,employee,2000,500,4,2000,'2026-01','Active','Fixture loan',now]);
  const login=await expect(request('/api/login','POST','',{username:'fixture_offboard',password}),200,'employee login');const cookie=login.headers.get('set-cookie')?.split(';')[0];assert.ok(cookie);
  await q('INSERT INTO user_mfa(user_id,company_id,secret_base32,enabled,recovery_hashes_json,enrolled_at,updated_at) VALUES(?,?,?,1,?,?,?)',[user,company,'JBSWY3DPEHPK3PXP','["fixture"]',now,now]);
  const create=await expect(request('/api/offboarding','POST',admin,{employeeId:employee,exitType:'Resignation',resignationDate:'2026-05-01',lastWorkingDay:'2026-05-31',reason:'Fixture'}),201,'initiate');const caseId=(await create.json()).id;
  await expect(request(`/api/offboarding/${caseId}/revoke-access`,'POST',otherCompanyAdmin,{}),404,'cross-company revoke');
  await expect(request(`/api/offboarding/${caseId}/complete`,'POST',admin,{}),409,'premature completion');
  const task=(await q("SELECT id FROM offboarding_tasks WHERE company_id=? AND case_id=? AND department='Manager / KT'",[company,caseId]))[0];assert.ok(task);
  await expect(request(`/api/offboarding/${caseId}/tasks/${task.id}`,'POST',admin,{status:'Cleared'}),204,'clear task');
  await expect(request(`/api/offboarding/${caseId}/exit-interview`,'POST',admin,{primaryExitReason:'Fixture departure',ratings:{role:4,manager:4,compensation:4,culture:4},attritionType:'Non-Regrettable',eligibleForRehire:'Yes'}),200,'exit interview');
  await expect(request(`/api/offboarding/${caseId}/revoke-access`,'POST',admin,{}),500,'missing scoped procedure grant');
  assert.equal((await q('SELECT status FROM users WHERE id=?',[user]))[0].status,'Active','Failed revoke must roll back user changes');
  assert.equal(Number((await q('SELECT COUNT(*) n FROM role_assignments WHERE user_id=?',[user]))[0].n),1,'Failed revoke must restore roles');
  assert.equal((await request('/api/me','GET',cookie)).status,200,'Failed revoke must restore session');
  await q(`GRANT EXECUTE ON dbo.inattend_scoped_invalidate_password_resets TO [${runtimeLogin}]`);
  const revoked=await expect(request(`/api/offboarding/${caseId}/revoke-access`,'POST',admin,{}),200,'revoke');const result=await revoked.json();
  assert.ok(result.userDisabled&&result.rolesRevoked>=1&&result.sessionsRevoked>=1&&result.resetTokensInvalidated===1&&result.mfaRecoveryCleared&&result.kioskPinCleared&&result.mappingsRemoved===1);
  assert.equal((await request('/api/me','GET',cookie)).status,401);await expect(request('/api/login','POST','',{username:'fixture_offboard',password}),403,'disabled login');
  assert.equal(Number((await q('SELECT COUNT(*) n FROM password_reset_tokens WHERE user_id=?',[user]))[0].n),0);
  assert.equal(Number((await q('SELECT COUNT(*) n FROM device_employee_mappings WHERE employee_id=?',[employee]))[0].n),0);
  assert.equal((await q('SELECT recovery_hashes_json FROM user_mfa WHERE user_id=?',[user]))[0].recovery_hashes_json,'[]');
  await expect(request(`/api/offboarding/${caseId}/complete`,'POST',admin,{}),409,'open loan blocks completion');
  const loans=await expect(request(`/api/offboarding/${caseId}/foreclose-loans`,'POST',admin,{}),200,'foreclose loan');assert.equal((await loans.json()).foreclosedCount,1);
  const fnf=await expect(request(`/api/offboarding/${caseId}/generate-fnf`,'POST',admin,{workedDays:15.5,leaveEncashmentDays:0}),201,'generate settlement');const settlement=await fnf.json();assert.equal(settlement.otherDeductions,2000);assert.equal(settlement.proratedSalary,0.02,'Half-cent prorated salary rounds exactly');
  await expect(request(`/api/offboarding/${caseId}/complete`,'POST',admin,{}),409,'draft settlement blocks completion');
  await expect(request(`/api/payroll/fnf/${settlement.fnfId}/approve`,'POST',admin,{}),409,'assigned asset blocks approval');
  await expect(request(`/api/assets/${asset}/return`,'POST',admin,{returnCondition:'Good'}),204,'return assigned asset');
  await expect(request(`/api/payroll/fnf/${settlement.fnfId}/approve`,'POST',admin,{}),200,'approve settlement');
  const letter=await expect(request(`/api/offboarding/${caseId}/letter`,'GET',admin),200,'read letter');const draft=await letter.json();
  const payload={letterFormat:'combined',referenceNo:'FIXTURE-001',issuedOn:'2026-05-31',fields:draft.fields,bodyText:'Fixture separation certificate for the departing employee.'};
  await expect(request(`/api/offboarding/${caseId}/letter`,'PUT',admin,payload),200,'save letter');
  const published=await expect(request(`/api/offboarding/${caseId}/letter/publish`,'POST',admin,{...payload,pdfData:'data:application/pdf;base64,JVBERi0xLjQK'}),200,'publish letter');const docId=(await published.json()).docId;assert.ok(docId);
  const complete=await expect(request(`/api/offboarding/${caseId}/complete`,'POST',admin,{}),200,'complete');const completion=await complete.json();assert.equal(completion.status,'Completed');assert.equal(completion.relievingDocId,docId);
  assert.equal((await q('SELECT status FROM employees WHERE id=?',[employee]))[0].status,'Separated');
  assert.equal((await q('SELECT end_date FROM employments WHERE id=?',[employment]))[0].end_date,'2026-05-31');
  await expect(request(`/api/offboarding/${caseId}/complete`,'POST',admin,{}),409,'duplicate completion');
  assert.equal(Number((await q("SELECT COUNT(*) n FROM audit_events WHERE company_id=? AND action='OFFBOARDING_ACCESS_REVOKED' AND target_id LIKE ?",[company,`${caseId}%`]))[0].n),1);
  return {realAuthentication:true,initiated:true,crossCompanyRejected:true,scopedCleanupRejectsOtherCompany:true,legacyRoleProcedureCrossCompanyPossible:true,legacyFlagForeignKeyBlocked:true,payrollEnabledWithOrganizationFlags:true,prematureCompletionRejected:true,missingGrantRollback:true,taskAndInterview:true,accessRevoked:true,resetInvalidated:true,mfaAndDeviceCleared:true,sessionRevoked:true,loansForeclosed:true,assetClearance:true,settlementGeneratedAndApproved:true,letterPublished:true,separationCompleted:true,repeatRejected:true};
 }finally{
  await q(`REVOKE EXECUTE ON dbo.inattend_scoped_invalidate_password_resets FROM [${runtimeLogin}]`);
  await q(`REVOKE SELECT ON dbo.offboarding_cases FROM [${otherRuntimeLogin}]`);
  for(const [permission,objects] of Object.entries(grants))for(const object of objects)await q(`REVOKE ${permission} ON dbo.[${object}] FROM [${runtimeLogin}]`);
 }
}
