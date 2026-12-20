// Disposable local SQL Server end-to-end leave & optional-holiday verification probe.
// Never touches an existing database; drops its DB and login in finally.
import {randomBytes,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';

const suffix=randomBytes(6).toString('hex');
const dbName=`inattend_leave_probe_${suffix}`;
const login=`inattend_leave_probe_${suffix}`;
const password=`T${randomBytes(20).toString('hex')}!a9`;
const setupKey='temporary-leave-probe-setup-key-1234567890';
if(!/^inattend_leave_probe_[a-f0-9]{12}$/.test(dbName))throw Error('Invalid disposable DB name');

function sql(statement,database){
 const args=['-S','localhost','-E','-b','-l','5'];
 if(database)args.push('-d',database);
 args.push('-Q',statement);
 const result=spawnSync('sqlcmd',args,{encoding:'utf8',windowsHide:true});
 if(result.status!==0)throw Error(`sqlcmd failed (exit ${result.status ?? 'unknown'}): ${result.stderr||result.stdout}`);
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
  const res=await fetch(base+path,{method,headers:{origin:'http://localhost:3000',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},body:body?JSON.stringify(body):undefined});
  return res;
 }
 async function expectJson(res,status,stage){
  if(res.status!==status)throw Error(`${stage}: expected HTTP ${status}, got ${res.status}: ${await res.text()}`);
  return status===204?null:res.json();
 }

 const strong='StrongPass#123';
 await expectJson(await req('/api/setup','POST',{setupKey,companyName:'Leave Probe Co',username:'admin1',displayName:'Admin One',password:strong}),201,'setup');
 const loginRes=await req('/api/login','POST',{username:'admin1',password:strong});
 assert.equal(loginRes.status,200);
 const admin=loginRes.headers.get('set-cookie').split(';')[0];

 // Create second admin for independent decision rule.
 const sites=await expectJson(await req('/api/org/sites','GET',undefined,admin),200,'sites');
 const mkEmp=async(code)=> (await expectJson(await req('/api/employees','POST',{employeeNumber:code,displayName:code,email:`${code}@example.invalid`,siteId:sites[0].id,startDate:'2025-01-01'},admin),201,`emp-${code}`)).id;
 const mgrId=await mkEmp('mgr1');
 const empId=await mkEmp('emp1');
 const admin2Emp=await mkEmp('adm2');
 await expectJson(await req('/api/employee-accounts','POST',{employeeId:mgrId,username:'mgr1',password:strong,role:'manager'},admin),201,'mgr-acct');
 await expectJson(await req('/api/employee-accounts','POST',{employeeId:empId,username:'emp1',password:strong,role:'employee'},admin),201,'emp-acct');
 await expectJson(await req('/api/employee-accounts','POST',{employeeId:admin2Emp,username:'adm2',password:strong,role:'manager'},admin),201,'adm2-acct');
 const companyIdSetup=(await db.query('SELECT id FROM companies'))[0].id;
 const adm2UserId=(await db.query('SELECT id FROM users WHERE username=?',['adm2']))[0].id;
 await db.query('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),adm2UserId,companyIdSetup,'hr_admin',new Date().toISOString(),'probe']);
 await expectJson(await req('/api/reporting-lines','PUT',{employeeId:empId,managerEmployeeId:mgrId},admin),204,'reporting-line');
 const mgr=(await req('/api/login','POST',{username:'mgr1',password:strong})).headers.get('set-cookie').split(';')[0];
 const emp=(await req('/api/login','POST',{username:'emp1',password:strong})).headers.get('set-cookie').split(';')[0];
 const adm2=(await req('/api/login','POST',{username:'adm2',password:strong})).headers.get('set-cookie').split(';')[0];

 // 1. Leave calendar & mandatory holiday CRUD.
 await expectJson(await req('/api/leave/calendar','PUT',{weeklyOffDays:[0,6]},admin),204,'calendar');
 const hol=await expectJson(await req('/api/leave/holidays','POST',{date:'2026-01-26',name:'Republic Day'},admin),201,'holiday-create');
 const bulk=await expectJson(await req('/api/leave/holidays/bulk','POST',{holidays:[{date:'2026-01-26',name:'Dup'},{date:'2026-08-15',name:'Independence Day'}]},admin),201,'holiday-bulk');
 assert.equal(bulk.added,1);assert.equal(bulk.skipped,1);
 await expectJson(await req(`/api/leave/holidays/${hol.id}`,'DELETE',undefined,admin),204,'holiday-delete');

 // 2. Leave types CRUD & credit/accrual.
 const cl=await expectJson(await req('/api/leave/types','POST',{code:'CL',name:'Casual Leave',paid:true,tracksBalance:true,annualEntitlement:12,accrual:'monthly',carryForwardMax:6},admin),201,'type-create');
 await expectJson(await req('/api/leave/balances/credit','POST',{employeeId:empId,leaveTypeId:cl.id,days:5,reason:'Opening balance',effectiveDate:'2026-01-01'},admin),204,'credit');

 // 3. Concurrent overspend race: two -3 deductions against 5 balance -> strictly one 204 and one 409.
 const race=await Promise.all([
  req('/api/leave/balances/adjust','POST',{employeeId:empId,leaveTypeId:cl.id,days:-3,reason:'Race A',effectiveDate:'2026-01-02'},admin),
  req('/api/leave/balances/adjust','POST',{employeeId:empId,leaveTypeId:cl.id,days:-3,reason:'Race B',effectiveDate:'2026-01-02'},admin),
 ]);
 const raceBodies=await Promise.all(race.map(r=>r.text()));
 assert.deepEqual(race.map(r=>r.status).sort(),[204,409],`Concurrent leave deductions must not overspend on SQL Server: ${JSON.stringify(raceBodies)}`);
 const balAfterRace=await expectJson(await req('/api/self/leave-balance','GET',undefined,emp),200,'bal-after-race');
 assert.equal(balAfterRace.types.find(t=>t.id===cl.id).balance,2);

 // 4. Accrual run idempotency.
 const acc1=await expectJson(await req('/api/leave/accrual/run','POST',{month:'2026-01'},admin),200,'accrual-1');
 const acc2=await expectJson(await req('/api/leave/accrual/run','POST',{month:'2026-01'},admin),200,'accrual-2');
 assert.ok(acc1.credited>=1,`Expected credited>=1, got ${JSON.stringify(acc1)}`);
 assert.equal(acc2.credited,0,`Expected idempotent credited=0, got ${JSON.stringify(acc2)}`);

 // 5. Employee leave request -> independent approval -> ledger debit -> admin cancel -> reversal.
 const lr=await expectJson(await req('/api/self/leave','POST',{from:'2026-06-08',to:'2026-06-09',reason:'Family event',leaveTypeId:cl.id},emp),201,'leave-request');
 await expectJson(await req(`/api/team/leave/${lr.id}/decision`,'POST',{decision:'Approved',reason:'Approved'},mgr),204,'leave-approve');
 const ledgerAfterApprove=await expectJson(await req('/api/self/leave-ledger','GET',undefined,emp),200,'ledger-approve');
 assert.ok(ledgerAfterApprove.some(e=>e.request_id===lr.id&&e.entry_type==='debit'&&Number(e.days)===-2));
 await expectJson(await req(`/api/leave/requests/${lr.id}/cancel`,'POST',{reason:'Plans changed'},admin),204,'leave-cancel');
 const ledgerAfterCancel=await expectJson(await req('/api/self/leave-ledger','GET',undefined,emp),200,'ledger-cancel');
 assert.ok(ledgerAfterCancel.some(e=>e.request_id===lr.id&&e.entry_type==='reversal'&&Number(e.days)===2));

 // 6. Append-only leave_ledger trigger enforcement.
 await assert.rejects(db.query('UPDATE leave_ledger SET days=999 WHERE request_id=?',[lr.id]),/immutable/i);
 await assert.rejects(db.query('DELETE FROM leave_ledger WHERE request_id=?',[lr.id]),/immutable/i);

 // 7. Optional holiday create -> employee request -> manager approval.
 const oh=await expectJson(await req('/api/optional-holidays','POST',{date:'2026-10-20',name:'Festival',category:'optional'},admin),201,'oh-create');
 const ohr=await expectJson(await req(`/api/self/holidays/${oh.id}/request`,'POST',{},emp),201,'oh-request');
 await expectJson(await req(`/api/team/holidays/${ohr.id}/decision`,'POST',{decision:'Approved',reason:'Enjoy'},mgr),204,'oh-approve');

 // 8. Sealed-period trigger blocks leave & holiday edits in a sealed month.
 const companyId=(await db.query('SELECT id FROM companies'))[0].id;
 const draftId=randomUUID(),now=new Date().toISOString();
 await db.query('INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by) VALUES(?,?,?,?,?)',[draftId,companyId,'2026-06',now,'probe']);
 await db.query('INSERT INTO payroll_reconciliation(draft_id,company_id,state,changed_at,changed_by) VALUES(?,?,?,?,?)',[draftId,companyId,'Sealed',now,'probe']);
 const sealedLr=await req('/api/self/leave','POST',{from:'2026-06-15',to:'2026-06-15',reason:'Should block',leaveTypeId:cl.id},emp);
 assert.equal(sealedLr.status,409,'Leave request in sealed period must be rejected with 409');
 const sealedHol=await req('/api/leave/holidays','POST',{date:'2026-06-16',name:'Sealed Holiday'},admin);
 assert.equal(sealedHol.status,409,'Holiday insert in sealed period must be rejected with 409');

 // 9. Admin cannot self-approve leave they submitted.
 const selfLr=await expectJson(await req('/api/leave/requests','POST',{employeeId:empId,from:'2026-07-06',to:'2026-07-06',reason:'Admin submitted',leaveTypeId:cl.id},admin),201,'admin-lr');
 const selfApprove=await req(`/api/leave/requests/${selfLr.id}/decision`,'POST',{decision:'Approved',reason:'Self'},admin);
 assert.equal(selfApprove.status,403);
 await expectJson(await req(`/api/leave/requests/${selfLr.id}/decision`,'POST',{decision:'Approved',reason:'Independent'},adm2),204,'adm2-approve');

 // 10. Verify leave balance list works on SQL Server without inattend_local_day error.
 const list=await expectJson(await req('/api/leave/balances','GET',undefined,admin),200,'balances-list');
 assert.ok(list.length>=1);
 const paged=await expectJson(await req('/api/leave/balances/paged','GET',undefined,admin),200,'balances-paged');
 assert.ok(paged.total>=1);

 console.log('PASS: live disposable SQL Server leave & optional-holiday workflow verified (calendar, holidays, types, concurrent overspend race, accrual idempotency, approve/cancel/reversal, append-only ledger trigger, optional holidays, sealed-period 409 guard, independent approval).');
}finally{
 if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
 if(db)await db.close();
 if(createdDb)try{sql(`ALTER DATABASE [${dbName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${dbName}]`)}catch(e){console.error(e.message)}
 if(createdLogin)try{sql(`DROP LOGIN [${login}]`)}catch(e){console.error(e.message)}
}
