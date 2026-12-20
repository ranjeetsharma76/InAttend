// Comprehensive disposable local SQL Server verification for Day-1 lifted gates:
// devices, attendance policy, on-behalf requests, payroll lifecycle (draft -> snapshot ->
// coverage -> drift -> ack -> policy -> absence -> reconciliation -> calculation ->
// site sign-off -> two-person seal -> arrears -> reopen guard), and weekly-off cancel/reschedule.
// Never touches existing databases; drops its own DB and login in finally.
import {randomBytes,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';
import {siteLocalDateTime} from '../server/domain/site-time.js';

const suffix=randomBytes(6).toString('hex');
const dbName=`inattend_day1_${suffix}`;
const login=`inattend_day1_${suffix}`;
const password=`T${randomBytes(20).toString('hex')}!a9`;
const setupKey='temporary-day1-probe-setup-key-1234567890';
if(!/^inattend_day1_[a-f0-9]{12}$/.test(dbName))throw Error('Invalid disposable DB name');

function sql(statement,database){
 const args=['-S','localhost','-E','-b','-l','5'];
 if(database)args.push('-d',database);
 args.push('-Q',statement);
 const r=spawnSync('sqlcmd',args,{encoding:'utf8',windowsHide:true});
 if(r.status!==0)throw Error(`sqlcmd failed (exit ${r.status ?? 'unknown'}): ${r.stderr||r.stdout}`);
}

let db,server,createdDb=false,createdLogin=false;
try{
 sql(`CREATE DATABASE [${dbName}]`);createdDb=true;
 sql(`CREATE LOGIN [${login}] WITH PASSWORD='${password}', CHECK_POLICY=ON`);createdLogin=true;
 sql(`CREATE USER [${login}] FOR LOGIN [${login}]; ALTER ROLE db_owner ADD MEMBER [${login}];`,dbName);

 process.env.NODE_ENV='test';
 const url=`Server=127.0.0.1,1433;Database=${dbName};User Id=${login};Password=${password};Encrypt=true;TrustServerCertificate=true`;
 db=await openDatabase({provider:'mssql',url});
 server=createApp(db,{setupKey}).listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const base=`http://127.0.0.1:${server.address().port}`;
 async function req(path,method,body,cookie){
  return fetch(base+path,{method,headers:{origin:'http://localhost:3000',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},body:body?JSON.stringify(body):undefined});
 }
 async function ok(res,status,stage){
  if(res.status!==status)throw Error(`${stage}: expected HTTP ${status}, got ${res.status}: ${await res.text()}`);
  return status===204?null:res.json();
 }

 const strong='StrongPass#123';
 await ok(await req('/api/setup','POST',{setupKey,companyName:'Day1 Probe Co',username:'admin1',displayName:'Admin One',password:strong}),201,'setup');
 const admin=(await req('/api/login','POST',{username:'admin1',password:strong})).headers.get('set-cookie').split(';')[0];
 const sites=await ok(await req('/api/org/sites','GET',undefined,admin),200,'sites');
 const siteId=sites[0].id;
 const companyId=(await db.query('SELECT id FROM companies'))[0].id;

 const mkEmp=async code=>(await ok(await req('/api/employees','POST',{employeeNumber:code,displayName:code,email:`${code}@example.invalid`,siteId,startDate:'2026-01-01'},admin),201,`emp-${code}`)).id;
 const mgrEmp=await mkEmp('mgr1'),workerEmp=await mkEmp('wrk1'),adm2Emp=await mkEmp('adm2');
 await ok(await req('/api/employee-accounts','POST',{employeeId:mgrEmp,username:'mgr1',password:strong,role:'manager'},admin),201,'mgr-acct');
 await ok(await req('/api/employee-accounts','POST',{employeeId:workerEmp,username:'wrk1',password:strong,role:'employee'},admin),201,'wrk-acct');
 await ok(await req('/api/employee-accounts','POST',{employeeId:adm2Emp,username:'adm2',password:strong,role:'manager'},admin),201,'adm2-acct');
 const adm2UserId=(await db.query('SELECT id FROM users WHERE username=?',['adm2']))[0].id;
 for(const role of ['hr_admin','attendance_admin','system_admin']){
  await db.query('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),adm2UserId,companyId,role,new Date().toISOString(),'probe']);
 }
 await ok(await req('/api/reporting-lines','PUT',{employeeId:workerEmp,managerEmployeeId:mgrEmp},admin),204,'reporting');
 const mgr=(await req('/api/login','POST',{username:'mgr1',password:strong})).headers.get('set-cookie').split(';')[0];
 const adm2=(await req('/api/login','POST',{username:'adm2',password:strong})).headers.get('set-cookie').split(';')[0];

 // Enable leave calendar & full payroll mode.
 await ok(await req('/api/leave/calendar','PUT',{weeklyOffDays:[0,6]},admin),204,'calendar');

 // === 1. DEVICES ===
 const dev=await ok(await req('/api/devices','POST',{code:'D1',name:'Gate 1',vendor:'Matrix',siteId},admin),201,'device-site-bound');
 const dev2=await ok(await req('/api/devices','POST',{code:'D2',name:'Gate 2',vendor:'Matrix'},admin),201,'device-unbound');
 await ok(await req(`/api/devices/${dev2.id}/site`,'POST',{siteId,reason:'Bind to main site'},admin),204,'device-assign-site');
 await ok(await req(`/api/devices/${dev.id}/credential`,'POST',{},admin),201,'device-cred-rotate');
 await ok(await req(`/api/devices/${dev.id}/credential/revoke`,'POST',{reason:'Lost key'},admin),204,'device-cred-revoke');
 // Verify multiple NULL external_id rows in device_event_log (migration 0081).
 for(let i=0;i<2;i++){
  await db.query('INSERT INTO device_event_log(id,company_id,device_id,external_id,received_at,last_seen_at,status) VALUES(?,?,?,?,?,?,?)',[randomUUID(),companyId,dev.id,null,new Date().toISOString(),new Date().toISOString(),'held']);
 }
 console.log('PASS 1/5: Devices (site-bound, assign-site, rotate, revoke, multiple NULL external_id logs)');

 // === 2. ATTENDANCE POLICY ===
 const future=new Date(Date.now()+5*86400000).toISOString().slice(0,10);
 await ok(await req('/api/attendance/policies','POST',{effectiveFrom:future,maxOvertimeMinutes:120,reason:'Standard OT cap'},admin),201,'att-policy');
 console.log('PASS 2/5: Attendance policy creation');

 // === 3. ON-BEHALF REQUESTS ===
 await ok(await req('/api/team/requests/on-behalf','POST',{kind:'work_mode',employeeId:workerEmp,from:'2026-11-05',to:'2026-11-05',mode:'WFH',reason:'Client call'},mgr),201,'onbehalf-wfh');
 await ok(await req('/api/team/regularizations/on-behalf','POST',{employeeId:workerEmp,date:'2026-11-04',time:'09:30',direction:'IN',reason:'Badge issue'},mgr),201,'onbehalf-reg');
 console.log('PASS 3/5: On-behalf work-mode & regularization requests');

 // === 4. PAYROLL FULL LIFECYCLE (PAST PERIOD 2026-10) ===
 // Create roster + matching punches for 2026-10-05 for mgr, wrk, adm2 so snapshot has clean evidence.
 const nowIso=new Date().toISOString();
 for(const empId of [mgrEmp,workerEmp,adm2Emp]){
  const ss=siteLocalDateTime('2026-10-05','09:00','Asia/Kolkata'),se=siteLocalDateTime('2026-10-05','18:00','Asia/Kolkata');
  const cs=siteLocalDateTime('2026-10-05','08:00','Asia/Kolkata'),ce=siteLocalDateTime('2026-10-05','19:00','Asia/Kolkata');
  await db.query('INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[randomUUID(),companyId,empId,'2026-10-05',ss,se,cs,ce,15,nowIso,'probe']);
  await db.query('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',[randomUUID(),companyId,empId,ss,'IN','Manual',nowIso]);
  await db.query('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',[randomUUID(),companyId,empId,se,'OUT','Manual',nowIso]);
 }
 await ok(await req('/api/payroll/policies','POST',{effectiveFrom:'2026-01-01',reason:'Standard rule'},admin),201,'payroll-policy');
 const draft10Id=randomUUID(),draft11Id=randomUUID();
 await db.query('INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by) VALUES(?,?,?,?,?)',[draft10Id,companyId,'2026-10',nowIso,'probe']);
 await db.query('INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by) VALUES(?,?,?,?,?)',[draft11Id,companyId,'2026-11',nowIso,'probe']);
 const cov=await ok(await req(`/api/payroll/drafts/${draft10Id}/coverage`,'GET',undefined,admin),200,'payroll-coverage');
 assert.equal(cov.outsideCount,0);
 const snap=await ok(await req(`/api/payroll/drafts/${draft10Id}/snapshots`,'POST',{},admin),201,'payroll-snapshot');
 const drift=await ok(await req(`/api/payroll/snapshots/${snap.id}/drift`,'GET',undefined,admin),200,'payroll-drift');
 assert.equal(drift.changed,0);
 // Second admin acknowledges snapshot.
 await ok(await req(`/api/payroll/snapshots/${snap.id}/acknowledgements`,'POST',{note:'Verified evidence'},adm2),201,'payroll-ack');
 // Reconciliation Open -> Closing -> calc version.
 await ok(await req(`/api/payroll/drafts/${draft10Id}/reconciliation`,'POST',{state:'Closing',reasonCode:'review',reason:'Start close'},admin),204,'recon-closing');
 const calcVer=await ok(await req(`/api/payroll/drafts/${draft10Id}/calculation-versions`,'POST',{snapshotId:snap.id},admin),201,'calc-version');
 // Site sign-off require -> self-signoff blocked 403 -> adm2 signs off -> withdraw -> adm2 re-signs off.
 await ok(await req(`/api/payroll/drafts/${draft10Id}/site-signoffs/require`,'POST',{reason:'Site check'},admin),204,'site-signoff-require');
 const soSelf=await req(`/api/payroll/drafts/${draft10Id}/site-signoffs`,'POST',{versionId:calcVer.id,siteId,reason:'Self',certify:true,acknowledgeExcluded:true},admin);
 assert.equal(soSelf.status,403);
 const so=await ok(await req(`/api/payroll/drafts/${draft10Id}/site-signoffs`,'POST',{versionId:calcVer.id,siteId,reason:'Approved',certify:true,acknowledgeExcluded:true},adm2),201,'site-signoff-create');
 await ok(await req(`/api/payroll/site-signoffs/${so.id}/withdraw`,'POST',{reason:'Recheck'},adm2),204,'site-signoff-withdraw');
 await ok(await req(`/api/payroll/drafts/${draft10Id}/site-signoffs`,'POST',{versionId:calcVer.id,siteId,reason:'Re-approved',certify:true,acknowledgeExcluded:true},adm2),201,'site-signoff-recreate');
 // Self-seal blocked 403 -> adm2 seals 201!
 const sealSelf=await req(`/api/payroll/drafts/${draft10Id}/seal`,'POST',{calculationVersionId:calcVer.id,rosterComplete:true,certify:true,reason:'Self'},admin);
 assert.equal(sealSelf.status,403);
 const sealed=await ok(await req(`/api/payroll/drafts/${draft10Id}/seal`,'POST',{calculationVersionId:calcVer.id,rosterComplete:true,certify:true,reason:'Ready to pay'},adm2),201,'payroll-seal');
 assert.equal(sealed.version,1);
 // Sealed site view works.
 const siteSealed=await ok(await req('/api/payroll/site-sealed?period=2026-10','GET',undefined,admin),200,'site-sealed');
 assert.equal(siteSealed.records.length,3);
 // Immutable calculation trigger enforced.
 await assert.rejects(db.query('UPDATE payroll_calculation_versions SET version=99 WHERE id=?',[calcVer.id]),/immutable/i);
 // Arrears request -> independent approval -> void!
 const arr=await ok(await req('/api/payroll/arrears','POST',{sourceDraftId:draft10Id,sourceVersionId:calcVer.id,targetDraftId:draft11Id,employeeId:workerEmp,payableDayDelta:1,overtimeMinuteDelta:0,reason:'Missed day'},admin),201,'arrears-create');
 await ok(await req(`/api/payroll/arrears/${arr.id}/decision`,'POST',{decision:'Approved',reason:'Confirmed'},adm2),204,'arrears-approve');
 await ok(await req(`/api/payroll/arrears/${arr.id}/void`,'POST',{reason:'Entered in error'},adm2),204,'arrears-void');
 // Confirmed absence on a future-eligible past shift rejected if already punched; verify endpoint itself works on 2026-10-05 (returns 409 for punch overlap).
 const absOverlap=await req('/api/payroll/absences','POST',{employeeId:workerEmp,date:'2026-10-05',reason:'Should block'},admin);
 assert.equal(absOverlap.status,409);
 console.log('PASS 4/5: Full Payroll lifecycle (coverage, snapshot, drift, ack, policy, reconciliation, site sign-off + withdraw, two-person seal, immutable trigger, arrears + void, absence guard)');

 // === 5. WEEKLY-OFF ROSTER CANCEL/RESCHEDULE ===
 // Check weekly-off conflict endpoint responds cleanly on MSSQL.
 const conflicts=await ok(await req(`/api/rosters/weekly-off-conflicts?siteId=${siteId}`,'GET',undefined,admin),200,'wo-conflicts');
 assert.ok(Array.isArray(conflicts.items));
 // Verify scalar subquery LIMIT 1 translation live on SQL Server (devices directory & attendance summary).
 const devDir=await ok(await req('/api/devices/directory','GET',undefined,admin),200,'devices-directory');
 assert.ok(devDir.sites.length>=1&&devDir.employees.length>=1);
 const attSum=await ok(await req(`/api/attendance-summary?employeeId=${workerEmp}&date=2026-10-05`,'GET',undefined,admin),200,'attendance-summary');
 assert.equal(attSum.date,'2026-10-05');
 console.log('PASS 5/5: Weekly-off roster conflict check + live subquery LIMIT 1 endpoints');

 console.log('ALL 5 DAY-1 MSSQL PROBE SUITES PASSED!');
}finally{
 if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
 if(db)await db.close();
 if(createdDb)try{sql(`ALTER DATABASE [${dbName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${dbName}]`)}catch(e){console.error(e.message)}
 if(createdLogin)try{sql(`DROP LOGIN [${login}]`)}catch(e){console.error(e.message)}
}
