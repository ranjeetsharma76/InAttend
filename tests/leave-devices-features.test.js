import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.js';
import { createApp } from '../server/app.js';
import {GatewayQueue} from '../server/domain/gateway-queue.js';

test('leave types, ledger, accrual, cancellation, year-end; device event log; company feature switches',async t=>{
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});const key='Test-only-setup-key-123456789012345';const server=createApp(db,{setupKey:key}).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(async()=>{await new Promise(r=>server.close(r));await db.close()});
 const base=`http://127.0.0.1:${server.address().port}`,password='Testing-Password-2026!';
 const req=(path,method='GET',body,cookie)=>fetch(base+path,{method,headers:{origin:'http://localhost:5173',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const json=async r=>(await r).json();
 await req('/api/setup','POST',{setupKey:key,companyName:'Co',username:'owner',displayName:'Owner',password});
 const login=async u=>(await req('/api/login','POST',{username:u,password})).headers.get('set-cookie').split(';')[0];
 const admin=await login('owner');
 const emp=async n=>(await json(req('/api/employees','POST',{employeeNumber:n,displayName:n,email:`${n}@x.test`,hireDate:'2026-01-01'},admin))).id;
 const w=await emp('worker'),b=await emp('boss');
 for(const [employeeId,username,role] of [[w,'worker','employee'],[b,'boss','manager']])assert.equal((await req('/api/employee-accounts','POST',{employeeId,username,password,role},admin)).status,201);
 await req('/api/reporting-lines','PUT',{employeeId:w,managerEmployeeId:b},admin);await req('/api/leave/calendar','PUT',{weeklyOffDays:[0,6]},admin);
 const worker=await login('worker'),boss=await login('boss');

 // ---- Leave types and ledger ----
 assert.equal((await req('/api/leave/types','POST',{code:'el',name:'Earned leave',paid:true,tracksBalance:true,annualEntitlement:12,accrual:'monthly',carryForwardMax:5},worker)).status,403);
 const el=(await json(req('/api/leave/types','POST',{code:'el',name:'Earned leave',paid:true,tracksBalance:true,annualEntitlement:12,accrual:'monthly',carryForwardMax:5},admin))).id;
 const lop=(await json(req('/api/leave/types','POST',{code:'lop',name:'Loss of pay',paid:false,tracksBalance:false},admin))).id;
 assert.equal((await req('/api/leave/types','POST',{code:'x',name:'Bad',paid:true,tracksBalance:false,accrual:'monthly',annualEntitlement:5},admin)).status,400);
 // Type is required once types exist; untracked type needs no balance
 assert.equal((await req('/api/self/leave','POST',{from:'2027-02-01',to:'2027-02-01',reason:'x'},worker)).status,400);
 assert.equal((await req('/api/self/leave','POST',{from:'2027-02-01',to:'2027-02-01',reason:'x',leaveTypeId:el},worker)).status,409,'no balance yet');
 assert.equal((await req('/api/self/leave','POST',{from:'2027-02-01',to:'2027-02-01',reason:'unpaid',leaveTypeId:lop},worker)).status,201);
 assert.equal((await req('/api/self/leave','POST',{from:'2027-12-31',to:'2028-01-03',reason:'x',leaveTypeId:lop},worker)).status,400,'crosses leave year');
 // Accrual: idempotent, not for future months
 let run=await json(req('/api/leave/accrual/run','POST',{month:'2026-01'},admin));assert.equal(run.credited,2);
 run=await json(req('/api/leave/accrual/run','POST',{month:'2026-01'},admin));assert.equal(run.credited,0);assert.equal(run.skipped,2);
 for(const m of ['02','03','04','05','06'])await req('/api/leave/accrual/run','POST',{month:`2026-${m}`},admin);
 assert.equal((await req('/api/leave/accrual/run','POST',{month:'2099-01'},admin)).status,400);
 let bal=await json(req('/api/self/leave-balance','GET',undefined,worker));const elBal=()=>bal.types.find(x=>x.id===el);assert.equal(elBal().balance,6);assert.equal(bal.tracked,true);
 // Pending requests reduce available balance; over-request refused at submission
 const r1=(await json(req('/api/self/leave','POST',{from:'2027-03-01',to:'2027-03-03',reason:'Trip',leaveTypeId:el},worker))).id;
 const conflict={from:'2027-03-03',to:'2027-03-04',leaveTypeId:lop,reason:'Overlap across leave types'};
 for(const [url,payload,actor] of [
  ['/api/self/leave',conflict,worker],
  ['/api/team/requests/on-behalf',{...conflict,kind:'leave',employeeId:w},boss],
  ['/api/leave/requests',{...conflict,employeeId:w},admin]
 ]){
  const response=await req(url,'POST',payload,actor);
  assert.equal(response.status,409);
  assert.match((await response.json()).error,/overlap/i);
 }
 assert.equal((await req('/api/self/leave','POST',{from:'2027-03-08',to:'2027-03-11',reason:'Too much',leaveTypeId:el},worker)).status,409);
 bal=await json(req('/api/self/leave-balance','GET',undefined,worker));assert.equal(elBal().pending,3);assert.equal(elBal().available,3);
 // Manager sees decision context, approves; ledger debit
 const ctx=await json(req(`/api/team/leave/${r1}/context`,'GET',undefined,boss));assert.equal(ctx.balance,6);assert.equal(ctx.leaveType,'Earned leave');
 assert.equal((await req(`/api/team/leave/${r1}/decision`,'POST',{decision:'Approved',reason:'OK'},boss)).status,204);
 bal=await json(req('/api/self/leave-balance','GET',undefined,worker));assert.equal(elBal().balance,3);
 // Employee cancels approved future leave: exact reversal
 assert.equal((await req(`/api/self/leave/${r1}/cancel`,'POST',undefined,worker)).status,204);
 const reversal=await db.query('SELECT d.id AS debit_id,r.reverses_entry_id FROM leave_ledger d JOIN leave_ledger r ON r.reverses_entry_id=d.id AND r.company_id=d.company_id WHERE d.request_id=? AND d.entry_type=? AND r.entry_type=?',[r1,'debit','reversal']);assert.equal(reversal.length,1);assert.equal(reversal[0].debit_id,reversal[0].reverses_entry_id);
 bal=await json(req('/api/self/leave-balance','GET',undefined,worker));assert.equal(elBal().balance,6);
 assert.equal((await req(`/api/self/leave/${r1}/cancel`,'POST',undefined,worker)).status,409,'already cancelled');
 const mine=await json(req('/api/self/leave','GET',undefined,worker));assert.equal(mine.find(x=>x.id===r1).status,'Cancelled');assert.equal(mine.find(x=>x.id===r1).leave_type,'Earned leave');
 // A cancelled request frees the dates. Concurrent retries reserve them only once.
 const retry={from:'2027-03-01',to:'2027-03-03',reason:'Retry',leaveTypeId:lop};
 const pair=await Promise.all([1,2].map(()=>req('/api/self/leave','POST',retry,worker)));
 assert.deepEqual(pair.map(r=>r.status).sort(),[201,409]);
 const pendingId=(await pair.find(r=>r.status===201).json()).id;
 await db.query("UPDATE leave_requests SET status='L1 Approved',approval_stage='L2' WHERE id=?",[pendingId]);
 assert.equal((await req('/api/self/leave','POST',conflict,worker)).status,409);
 await db.query("UPDATE leave_requests SET status='Rejected' WHERE id=?",[pendingId]);
 // Pending withdrawal
 const r2=(await json(req('/api/self/leave','POST',{from:'2027-04-05',to:'2027-04-05',reason:'x',leaveTypeId:el},worker))).id;
 assert.equal((await req(`/api/self/leave/${r2}/cancel`,'POST',undefined,worker)).status,204);
 // Adjustments
 assert.equal((await req('/api/leave/balances/adjust','POST',{employeeId:w,leaveTypeId:el,days:-10,reason:'Too much'},admin)).status,409);
 assert.equal((await req('/api/leave/balances/adjust','POST',{employeeId:w,leaveTypeId:el,days:2.5,reason:'Opening correction'},admin)).status,204);
 assert.equal((await req('/api/leave/balances/adjust','POST',{employeeId:w,leaveTypeId:lop,days:1,reason:'x'},admin)).status,400,'untracked type');
 // Year-end: 2026 balance 8.5, limit 5 -> lapse 3.5; idempotent; current year refused
 const thisYear=new Date().getUTCFullYear();
 assert.equal((await req('/api/leave/year-end','POST',{year:thisYear},admin)).status,400);
 const preview=await json(req(`/api/leave/year-end/preview?year=${thisYear-1}`,'GET',undefined,admin));assert.ok(Array.isArray(preview.rows));
 // Create a historical balance using immutable compensating entries.
 assert.equal((await req('/api/leave/balances/adjust','POST',{employeeId:w,leaveTypeId:el,days:8.5,effectiveDate:'2025-06-01',reason:'Historical opening'},admin)).status,204);
 assert.equal((await req('/api/leave/balances/adjust','POST',{employeeId:w,leaveTypeId:el,days:-8.5,reason:'Offset test opening'},admin)).status,204);
 const ye=await json(req('/api/leave/year-end','POST',{year:2025},admin));const row=ye.rows.find(r=>r.employee==='worker');assert.equal(row.balance,8.5);assert.equal(row.lapse,3.5);
 await req('/api/leave/year-end','POST',{year:2025},admin);
 bal=await json(req('/api/self/leave-balance','GET',undefined,worker));assert.equal(elBal().balance,5);
 const ledger=await json(req('/api/self/leave-ledger','GET',undefined,worker));assert.equal(ledger.filter(x=>x.entry_type==='lapse').length,1);

 // ---- Device event log ----
 const dev=(await json(req('/api/devices','POST',{code:'G1',name:'Gate',vendor:'Test'},admin))).id;const token=(await json(req(`/api/devices/${dev}/credential`,'POST',undefined,admin))).token;
 const matrix={event:{'device-type':'0','serial-no':'ABC123456789','seq-no':'42',evt_id:'101','field-1':'777','field-3':'entry','date-yyyy':'2026','date-mm':'12','date-dd':'12','time-hh':'09','time-mm':'15','time-ss':'00'},offset:'+05:30',entryCode:'entry',exitCode:'exit',sequenceEpoch:'cycle1'};
 assert.equal((await req('/api/devices/matrix/preview','POST',matrix,worker)).status,403);
 const matrixPreview=await req('/api/devices/matrix/preview','POST',matrix,admin);assert.equal(matrixPreview.status,200);assert.equal((await matrixPreview.json()).event.occurredAt,'2026-12-12T03:45:00.000Z');
 assert.equal((await req('/api/devices/matrix/preview','POST',{...matrix,event:{...matrix.event,evt_id:'151'}},admin)).status,400);
 assert.equal((await fetch(base+'/api/device-heartbeat',{method:'POST'})).status,401);
 assert.equal((await fetch(base+'/api/device-heartbeat',{method:'POST',headers:{authorization:'Bearer invalid'}})).status,401);
 const heartbeat=await fetch(base+'/api/device-heartbeat',{method:'POST',headers:{authorization:`Bearer ${token}`}});assert.equal(heartbeat.status,200);assert.ok((await heartbeat.json()).receivedAt);
 const checked=await json(req('/api/devices','GET',undefined,admin));assert.ok(checked.find(x=>x.id===dev).last_heartbeat_at);
 assert.equal((await fetch(base+'/api/device-heartbeat',{method:'POST',headers:{authorization:`Bearer ${token}`}})).status,200);
 const send=body=>fetch(base+'/api/device-events',{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${token}`},body:JSON.stringify(body)});
 const at=new Date(Date.now()-3600000).toISOString();
 const held=await send({externalId:'e1',deviceEmployeeCode:'777',occurredAt:at,direction:'IN'});assert.equal(held.status,202);const heldId=(await held.json()).id;
 assert.equal((await send({externalId:'e1',deviceEmployeeCode:'777',occurredAt:at,direction:'IN'})).status,202,'retry stays held');
 assert.equal((await send({externalId:'bad',occurredAt:'yesterday',direction:'IN'})).status,400);
 let log=await json(req('/api/devices/events?status=attention','GET',undefined,admin));assert.equal(log.length,2);
 assert.equal((await req(`/api/devices/events/${heldId}/reprocess`,'POST',undefined,admin)).status,409,'still unmapped');
 await req(`/api/devices/${dev}/mappings`,'PUT',{deviceEmployeeCode:'777',employeeId:w},admin);
 assert.equal((await req(`/api/devices/events/${heldId}/reprocess`,'POST',undefined,admin)).status,200);
 const punches=await json(req('/api/punches','GET',undefined,admin));assert.equal(punches.filter(p=>p.source==='Device').length,1);assert.equal(punches[0].occurred_at,at,'original time preserved');
 assert.equal((await send({externalId:'e1',deviceEmployeeCode:'777',occurredAt:at,direction:'IN'})).status,200,'now a replay');
 assert.equal((await send({externalId:'e1',deviceEmployeeCode:'777',occurredAt:at,direction:'OUT'})).status,409);
 assert.equal((await send({externalId:'e2',deviceEmployeeCode:'778',occurredAt:at,direction:'OUT'})).status,202);
 assert.equal((await req('/api/devices/events/reprocess-mapped','POST',undefined,worker)).status,403);
 assert.equal((await (await req('/api/devices/events/reprocess-mapped','POST',undefined,admin)).json()).processed,0);
 await req(`/api/devices/${dev}/mappings`,'PUT',{deviceEmployeeCode:'778',employeeId:w},admin);
 assert.equal((await (await req('/api/devices/events/reprocess-mapped','POST',undefined,admin)).json()).processed,1);
 assert.equal((await (await req('/api/devices/events/reprocess-mapped','POST',undefined,admin)).json()).processed,0);
 assert.equal((await json(req('/api/punches','GET',undefined,admin))).filter(p=>p.source==='Device').length,2);
 const rejected=log.find(x=>x.status==='rejected');assert.equal((await req(`/api/devices/events/${rejected.id}/dismiss`,'POST',{reason:'Test noise'},admin)).status,204);
 log=await json(req('/api/devices/events','GET',undefined,admin));const accepted=log.find(x=>x.external_id==='e1');assert.equal(accepted.status,'accepted');assert.equal(accepted.duplicate_count,1);assert.equal(accepted.conflict_count,1);
 const d=new Date(),from=new Date(d.getTime()-86400000).toISOString(),to=new Date(d.getTime()+86400000).toISOString();
 const ops=await json(req(`/api/dashboard/operations?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&date=${d.toISOString().slice(0,10)}`,'GET',undefined,admin));assert.equal(ops.devices.heldEvents,0);assert.equal(ops.devices.duplicateEvents,1);assert.equal(ops.leave.leaveTypes,2);
 const devices=await json(req('/api/devices','GET',undefined,admin));assert.ok(devices[0].last_event_at);
 const outbox=new GatewayQueue(':memory:');outbox.enqueue({externalId:'queue-e3',deviceEmployeeCode:'777',occurredAt:at,direction:'IN'});
 const sent=await outbox.flush({baseUrl:base,token});assert.equal(sent.accepted,1);assert.equal(outbox.list()[0].state,'accepted');outbox.close();
 const replacement=(await json(req(`/api/devices/${dev}/credential`,'POST',undefined,admin))).token;
 assert.equal((await fetch(base+'/api/device-heartbeat',{method:'POST',headers:{authorization:`Bearer ${token}`}})).status,401);
 assert.equal((await fetch(base+'/api/device-heartbeat',{method:'POST',headers:{authorization:`Bearer ${replacement}`}})).status,200);

 // ---- Company feature switches ----
 assert.equal((await req('/api/org/features','PUT',{leave:false,reason:'x'},worker)).status,403);
 assert.equal((await req('/api/org/features','PUT',{payrollMode:'invalid_mode',reason:'x'},admin)).status,400,'unsupported payroll mode rejected');
 assert.equal((await req('/api/salary/components','GET',undefined,admin)).status,403,'salary module blocked in attendance_only');
 const pend=(await json(req('/api/self/leave','POST',{from:'2027-05-03',to:'2027-05-03',reason:'x',leaveTypeId:lop},worker))).id;
 assert.equal((await req('/api/org/features','PUT',{leave:false,reason:'Attendance only'},admin)).status,409,'pending requests block');
 await req(`/api/self/leave/${pend}/cancel`,'POST',undefined,worker);
 const lopPending=await json(req('/api/self/leave','GET',undefined,worker));for(const x of lopPending.filter(x=>x.status==='Pending'))await req(`/api/team/leave/${x.id}/decision`,'POST',{decision:'Rejected',reason:'cleanup'},boss);
 assert.equal((await req('/api/org/features','PUT',{leave:false,setupMode:'advanced',reason:'Attendance only'},admin)).status,204);
 assert.equal((await req('/api/self/leave','GET',undefined,worker)).status,403);
 assert.equal((await req('/api/leave/requests','GET',undefined,admin)).status,403);
 assert.equal((await req('/api/self/leave-balance','GET',undefined,worker)).status,403);
 assert.equal((await req('/api/self/punches','GET',undefined,worker)).status,200,'attendance unaffected');
 const me=await json(req('/api/me','GET',undefined,worker));assert.equal(me.features.leave,false);
 const f=await json(req('/api/org/features','GET',undefined,admin));assert.equal(f.history.length,1);assert.equal(f.history[0].changes.length,2);assert.equal(f.features.setupMode,'advanced');
 assert.equal((await req('/api/org/features','PUT',{leave:true,reason:'Back on'},admin)).status,204);
 assert.equal((await json(req('/api/self/leave-balance','GET',undefined,worker))).types.find(x=>x.id===el).balance,5,'balances kept while off');
});
