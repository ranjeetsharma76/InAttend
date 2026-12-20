// Synthetic workflow data for the explicitly guarded local test company only.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import mssql from 'mssql';
import { call, companyId, site, worker } from './local-mssql-configure.mjs';

if(!process.argv.includes('--apply'))throw new Error('Use --apply to create local synthetic test data.');
const env=JSON.parse(readFileSync('.data/local-mssql/env.json','utf8'));
const pool=await new mssql.ConnectionPool(env.DATABASE_URL).connect();
const sql=async(text,params={})=>{
 const tx=new mssql.Transaction(pool);await tx.begin();
 try{
  await new mssql.Request(tx).input('companyId',companyId).query("DECLARE @cur NVARCHAR(64)=CONVERT(NVARCHAR(64),SESSION_CONTEXT(N'inattend.company_id')); IF @cur IS NULL EXEC sys.sp_set_session_context @key=N'inattend.company_id',@value=@companyId,@read_only=1; ELSE IF LOWER(@cur)<>LOWER(@companyId) THROW 51000,'Company scope mismatch',1;");
  const r=new mssql.Request(tx);for(const [k,v] of Object.entries(params))r.input(k,v);
  const rows=(await r.query(text)).recordset;await tx.commit();return rows;
 }catch(error){try{await tx.rollback()}catch{}throw error;}
};
const report={};
try{
 const channels=await sql('SELECT COUNT(*) AS n FROM dbo.alert_channels WHERE company_id=@company',{company:companyId});
 if(Number(channels[0].n)!==0)throw new Error('Outbound alert channels exist; refusing synthetic notification tests.');
 const dir='.data/local-mssql/private-test-accounts',path=`${dir}/accounts.json`;
 if(!existsSync(dir)){
  mkdirSync(dir);
  const sid=execFileSync('whoami',['/user','/fo','csv','/nh'],{encoding:'utf8'}).match(/S-1-\d+(?:-\d+)+/)?.[0];
  if(!sid)throw new Error('Cannot verify the local user SID for credential ACL.');
  execFileSync('icacls',[dir,'/inheritance:r','/grant:r',`*${sid}:(OI)(CI)F`,'*S-1-5-18:(OI)(CI)F','*S-1-5-32-544:(OI)(CI)F'],{stdio:'ignore'});
 }
 if(!existsSync(path)){
  const secret=()=>`TestA1!${randomBytes(20).toString('hex')}`;
  writeFileSync(path,JSON.stringify({manager:{username:'vt.manager',password:secret()},employee:{username:'vt.employee',password:secret()}},null,2),{flag:'wx'});
 }
 const creds=JSON.parse(readFileSync(path,'utf8'));
 if(creds.manager?.username!=='vt.manager'||creds.employee?.username!=='vt.employee'||!creds.manager.password||!creds.employee.password)throw new Error('Unexpected synthetic account file.');
 const sites=await call('/api/org/sites');
 assert.ok(sites.some(x=>x.id===site.id&&x.code==='MAIN'));
 const employees=await call('/api/employees');
 let manager=employees.find(x=>x.employee_number==='VT-MGR');
 if(manager&&manager.email!=='manager-e2e@example.invalid')throw new Error('Synthetic manager identity collision.');
 if(!manager){const created=await call('/api/employees',{method:'POST',body:{employeeNumber:'VT-MGR',firstName:'Virtual',lastName:'Manager',email:'manager-e2e@example.invalid',hireDate:'2026-01-01',siteId:site.id}});manager={id:created.id};report.managerCreated=true;}
 let accounts=await call('/api/access/accounts');
 for(const [employee,account,role] of [[manager,creds.manager,'manager'],[worker,creds.employee,'employee']]){
  const byUser=accounts.find(x=>String(x.username).toLowerCase()===account.username);
  const byEmployee=accounts.find(x=>x.employee_id===employee.id);
  if((byUser&&byUser.employee_id!==employee.id)||(byEmployee&&byEmployee.username!==account.username))throw new Error('Synthetic account identity collision.');
  if(!byUser){await call('/api/employee-accounts',{method:'POST',body:{employeeId:employee.id,username:account.username,password:account.password,role,notifyEmployee:false,notifyHr:false,notifyManager:false}});accounts=await call('/api/access/accounts');}
 }
 const line=await sql('SELECT manager_employee_id FROM dbo.reporting_lines WHERE company_id=@company AND employee_id=@employee',{company:companyId,employee:worker.id});
 if(line.length&&line[0].manager_employee_id!==manager.id)throw new Error('Existing reporting manager belongs to another setup; refusing to replace.');
 if(!line.length)await call('/api/reporting-lines',{method:'PUT',body:{employeeId:worker.id,managerEmployeeId:manager.id}});
 const base='http://127.0.0.1:3000';
 async function signIn(account){const r=await fetch(`${base}/api/login`,{method:'POST',headers:{origin:base,'content-type':'application/json'},body:JSON.stringify(account)});if(!r.ok)throw new Error(`Synthetic login failed: ${r.status}`);return r.headers.getSetCookie().find(x=>x.startsWith('inattend_session='))?.split(';')[0];}
 const managerCookie=await signIn(creds.manager),workerCookie=await signIn(creds.employee);
 if(!managerCookie||!workerCookie)throw new Error('Synthetic sessions unavailable.');
 report.accountsAndReporting=true;
 const types=await call('/api/leave/types'),shifts=await call('/api/shifts/masters');
 const type=types.find(x=>x.code==='E2E_CL'&&x.status==='Active'),shift=shifts.find(x=>x.code==='E2E_DAY'&&x.status==='Active');
 if(!type||!shift)throw new Error('Synthetic leave type or shift master is missing.');
 const creditReason='Synthetic E2E opening balance';
 const credits=await sql('SELECT COUNT(*) AS n FROM dbo.leave_ledger WHERE company_id=@company AND employee_id=@employee AND leave_type_id=@type AND reason=@reason',{company:companyId,employee:worker.id,type:type.id,reason:creditReason});
 if(Number(credits[0].n)===0)await call('/api/leave/balances/credit',{method:'POST',body:{employeeId:worker.id,leaveTypeId:type.id,days:5,reason:creditReason}});
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const calendar=await call('/api/leave/calendar');
 function nextWorkday(after){let d=new Date(`${after}T12:00:00Z`);do{d=new Date(d.getTime()+86400000);}while(calendar.weeklyOffDays.includes(d.getUTCDay())||calendar.holidays.some(h=>h.holiday_date===d.toISOString().slice(0,10)));return d.toISOString().slice(0,10);}
 const leaveDate=nextWorkday(today),rosterDate=nextWorkday(leaveDate);
 const existing=await sql('SELECT id,status FROM dbo.leave_requests WHERE company_id=@company AND employee_id=@employee AND reason=@reason',{company:companyId,employee:worker.id,reason:'Synthetic E2E leave request'});
 let leave=existing[0];
 if(!leave){const r=await fetch(`${base}/api/self/leave`,{method:'POST',headers:{cookie:workerCookie,origin:base,'content-type':'application/json'},body:JSON.stringify({from:leaveDate,to:leaveDate,leaveTypeId:type.id,reason:'Synthetic E2E leave request'})});if(!r.ok)throw new Error(`Synthetic employee leave request failed: ${r.status}`);leave={...(await r.json()),status:'Pending'};}
 if(leave.status==='Pending')await call(`/api/leave/requests/${leave.id}/decision`,{method:'POST',body:{decision:'Approved',reason:'Synthetic E2E review'}});
 const verified=await sql('SELECT status FROM dbo.leave_requests WHERE company_id=@company AND id=@id',{company:companyId,id:leave.id});
 assert.equal(verified[0]?.status,'Approved');report.leaveRequestAndApproval=true;
 const rosters=await sql("SELECT id FROM dbo.shift_rosters WHERE status<>'Cancelled' AND company_id=@company AND employee_id=@employee AND shift_date=@day",{company:companyId,employee:worker.id,day:rosterDate});
 if(!rosters.length)await call('/api/rosters/from-master',{method:'POST',body:{employeeId:worker.id,dates:[rosterDate],shiftMasterId:shift.id,status:'Published'}});
 const published=await sql("SELECT status FROM dbo.shift_rosters WHERE status<>'Cancelled' AND company_id=@company AND employee_id=@employee AND shift_date=@day AND shift_master_id=@shift",{company:companyId,employee:worker.id,day:rosterDate,shift:shift.id});
 assert.ok(published.some(row=>row.status==='Published'));report.rosterPublished=true;
 const before=new Date(Date.now()-10*60*1000).toISOString();
 const recent=await sql("SELECT COUNT(*) AS n FROM dbo.punches WHERE company_id=@company AND employee_id=@employee AND occurred_at>=@before",{company:companyId,employee:worker.id,before});
 if(Number(recent[0].n)===0){
  const inAt=new Date(Date.now()-5*60*1000).toISOString(),outAt=new Date(Date.now()-3*60*1000).toISOString();
  const localDay=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
  if(localDay(inAt)!==today||localDay(outAt)!==today)throw new Error('Punch fixture would cross a local date boundary.');
  await call('/api/punches',{method:'POST',body:{employeeId:worker.id,occurredAt:inAt,direction:'IN'}});
  await call('/api/punches',{method:'POST',body:{employeeId:worker.id,occurredAt:outAt,direction:'OUT'}});
 }
 const summary=await call(`/api/attendance-summary?employeeId=${worker.id}&date=${today}`);
 assert.ok(summary&&typeof summary==='object');report.attendanceSummary=true;
 const balances=await call('/api/leave/balances/paged?page=1&pageSize=25');
 assert.ok(balances&&typeof balances==='object');report.balanceRead=true;
 const period=today.slice(0,7),drafts=await call('/api/payroll/drafts');
 let draft=drafts.find(row=>row.period===period),createdDraft=false;
 if(!draft){draft=await call('/api/payroll/drafts',{method:'POST',body:{period}});createdDraft=true;}
 const readiness=await call(`/api/payroll/drafts/${draft.id}/readiness`);
 assert.ok(readiness&&typeof readiness==='object');report.payrollReadiness=true;
 if(createdDraft){const snapshot=await call(`/api/payroll/drafts/${draft.id}/snapshots`,{method:'POST'});const exported=await call(`/api/payroll/snapshots/${snapshot.id}/export`);assert.equal(exported.sha256,snapshot.sha256);report.payrollEvidenceSnapshot=true;}
 else report.payrollEvidenceSnapshot='existing period preserved';
 for(const path of ['/api/self/comp-off','/api/self/encashment']){
  const r=await fetch(`${base}${path}`,{method:'POST',headers:{cookie:workerCookie,origin:base,'content-type':'application/json'},body:'{}'});
  assert.equal(r.status,409,`${path} must remain gated`);
 }
 report.closedWriteGates=true;report.rosterDate=rosterDate;report.leaveDate=leaveDate;
 console.log(JSON.stringify(report));
}finally{await pool.close();}
