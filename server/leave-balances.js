import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {assertEmployeeSiteRange,assertEmployeeSiteInstant} from './site-scope.js';

// Leave types and a running ledger. Balance = sum of ledger entries for (employee, leave type).
// Entry types: opening, credit, accrual, adjustment, debit (approved leave), reversal (cancelled leave), lapse (year-end).
// Idempotency keys make approvals, accruals and year-end safe to repeat. Decisions lock the company's calendar row.
const fail=(message,status)=>Object.assign(new Error(message),{status});
const text=(min,max)=>z.string().trim().min(min).max(max);
const round2=n=>Math.round(n*100)/100;
const today=()=>new Date().toISOString().slice(0,10);
const isoDate=z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function addEntry(q,user,{employeeId,typeId,entryType,days,effectiveDate,period=null,requestId=null,key=null,reason,reversesId=null}){
  if(key&&(await q('SELECT id FROM leave_ledger WHERE company_id=? AND idempotency_key=?',[user.company_id,key])).length)return false;
  await q('INSERT INTO leave_ledger(id,company_id,employee_id,leave_type_id,entry_type,days,effective_date,period,request_id,idempotency_key,reason,created_at,actor_id,reverses_entry_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[randomUUID(),user.company_id,employeeId,typeId,entryType,round2(days),effectiveDate,period,requestId,key,reason,new Date().toISOString(),user.id,reversesId]);
  return true;
}
export async function balanceOf(q,companyId,employeeId,typeId,asOf=null){
  const rows=await q(`SELECT COALESCE(SUM(days),0) AS days,COUNT(*) AS n FROM leave_ledger WHERE company_id=? AND employee_id=? AND leave_type_id=?${asOf?' AND effective_date<=?':''}`,asOf?[companyId,employeeId,typeId,asOf]:[companyId,employeeId,typeId]);
  return {days:round2(Number(rows[0].days)),tracked:Number(rows[0].n)>0};
}
async function pendingDays(q,companyId,employeeId,typeId,exceptId=null){
  const rows=await q('SELECT COALESCE(SUM(leave_days),0) AS days FROM leave_requests WHERE company_id=? AND employee_id=? AND leave_type_id=? AND status=? AND id<>?',[companyId,employeeId,typeId,'Pending',exceptId||'-']);
  return Number(rows[0].days);
}
async function generalType(q,companyId){const r=await q('SELECT id FROM leave_types WHERE company_id=? AND code=?',[companyId,'GEN']);return r[0]?.id||null}

// Called when a request is submitted. Returns the leave type to store, or null for legacy untyped requests.
export async function checkRequestType(q,user,employeeId,leaveTypeId,leaveDays){
  if(!leaveTypeId){
    const active=await q('SELECT COUNT(*) AS n FROM leave_types WHERE company_id=? AND status=? AND code<>?',[user.company_id,'Active','GEN']);
    if(Number(active[0].n))throw fail('Choose a leave type.',400);
    return null; // Legacy behaviour: untyped request, debited from the General pool only if the employee has one.
  }
  const t=await q('SELECT id,name,tracks_balance FROM leave_types WHERE id=? AND company_id=? AND status=?',[leaveTypeId,user.company_id,'Active']);
  if(!t.length)throw fail('Leave type not found.',404);
  if(Number(t[0].tracks_balance)){
    const bal=await balanceOf(q,user.company_id,employeeId,leaveTypeId),pend=await pendingDays(q,user.company_id,employeeId,leaveTypeId);
    if(bal.days-pend<leaveDays)throw fail(`Not enough ${t[0].name} balance: ${round2(bal.days-pend)} day(s) available after pending requests, ${leaveDays} requested.`,409);
  }
  return leaveTypeId;
}
// Called inside the approval transaction (after the calendar row lock).
export async function debitTrackedBalance(q,user,requestId,employeeId,days){
  const r=await q('SELECT leave_type_id,start_date FROM leave_requests WHERE id=? AND company_id=?',[requestId,user.company_id]);
  let typeId=r[0]?.leave_type_id||null,tracks=false;
  if(typeId){const t=await q('SELECT tracks_balance FROM leave_types WHERE id=?',[typeId]);tracks=Number(t[0]?.tracks_balance)===1}
  else{typeId=await generalType(q,user.company_id);if(!typeId)return;tracks=(await balanceOf(q,user.company_id,employeeId,typeId)).tracked;if(tracks)await q('UPDATE leave_requests SET leave_type_id=? WHERE id=?',[typeId,requestId])}
  if(!tracks)return;
  const bal=await balanceOf(q,user.company_id,employeeId,typeId);
  if(bal.days<days)throw fail('Insufficient tracked leave balance.',409);
  await addEntry(q,user,{employeeId,typeId,entryType:'debit',days:-days,effectiveDate:r[0].start_date,requestId,key:`debit:${requestId}`,reason:'Approved leave'});
}
// Reverses exactly what was debited for a request (nothing if it was never debited).
async function reverseDebit(q,user,requestId,reason){
  const d=await q('SELECT id,employee_id,leave_type_id,days,effective_date FROM leave_ledger WHERE company_id=? AND idempotency_key=?',[user.company_id,`debit:${requestId}`]);
  if(!d.length)return 0;
  await addEntry(q,user,{employeeId:d[0].employee_id,typeId:d[0].leave_type_id,entryType:'reversal',days:-Number(d[0].days),effectiveDate:d[0].effective_date,requestId,key:`reversal:${requestId}`,reason,reversesId:d[0].id});
  return -Number(d[0].days);
}
const lockCalendar=(q,c)=>q('UPDATE companies SET name=name WHERE id=?',[c]);
async function ensureGeneral(q,user){let id=await generalType(q,user.company_id);if(!id){id=randomUUID();await q('INSERT INTO leave_types(id,company_id,code,name,paid,tracks_balance,annual_entitlement,accrual,carry_forward_max,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[id,user.company_id,'GEN','General leave',1,1,null,'none',null,'Active',new Date().toISOString()])}return id}
async function linkedEmployee(q,user){const e=await q('SELECT e.id FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status=?',[user.id,user.company_id,'Active']);if(!e.length)throw fail('No active employee linked.',403);return e[0].id}

const typeBody=z.object({code:text(1,16).transform(v=>v.toUpperCase()),name:text(1,100),paid:z.boolean(),tracksBalance:z.boolean(),annualEntitlement:z.number().min(0).max(366).nullable().optional(),accrual:z.enum(['none','monthly','yearly']).default('none'),carryForwardMax:z.number().min(0).max(366).nullable().optional()}).refine(x=>x.accrual==='none'||(x.tracksBalance&&x.annualEntitlement),'Accrual needs a tracked balance and an annual entitlement.');

export function registerLeaveBalances(app,{db,auth,can,canAtSite,wrap,audit}){
  // ----- Leave types -----
  app.get('/api/leave/types',auth,wrap(async(req,res)=>res.json(await db.query('SELECT id,code,name,paid,tracks_balance,annual_entitlement,accrual,carry_forward_max,status FROM leave_types WHERE company_id=? ORDER BY status,name',[req.user.company_id]))));
  app.post('/api/leave/types',auth,can('leave.admin'),wrap(async(req,res)=>{
    const d=typeBody.parse(req.body),id=randomUUID();
    await db.transaction(async q=>{await q('INSERT INTO leave_types(id,company_id,code,name,paid,tracks_balance,annual_entitlement,accrual,carry_forward_max,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[id,req.user.company_id,d.code,d.name,d.paid?1:0,d.tracksBalance?1:0,d.annualEntitlement??null,d.accrual,d.carryForwardMax??null,'Active',new Date().toISOString()]);await audit(q,req.user,'leave.type_created',id)});
    res.status(201).json({id});
  }));
  // Name, entitlement, accrual and carry-forward may change; paid and tracked-balance are fixed once created so history stays meaningful.
  app.patch('/api/leave/types/:id',auth,can('leave.admin'),wrap(async(req,res)=>{
    const d=z.object({name:text(1,100).optional(),annualEntitlement:z.number().min(0).max(366).nullable().optional(),accrual:z.enum(['none','monthly','yearly']).optional(),carryForwardMax:z.number().min(0).max(366).nullable().optional(),status:z.enum(['Active','Inactive']).optional()}).parse(req.body);
    await db.transaction(async q=>{
      const r=await q('SELECT * FROM leave_types WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);if(!r.length)throw fail('Leave type not found.',404);const t=r[0];
      const accrual=d.accrual??t.accrual,ent=d.annualEntitlement!==undefined?d.annualEntitlement:t.annual_entitlement;
      if(accrual!=='none'&&(!Number(t.tracks_balance)||!ent))throw fail('Accrual needs a tracked balance and an annual entitlement.',400);
      if(d.status==='Inactive'){const p=await q('SELECT COUNT(*) AS n FROM leave_requests WHERE company_id=? AND leave_type_id=? AND status=?',[req.user.company_id,t.id,'Pending']);if(Number(p[0].n))throw fail('Decide pending requests of this type before deactivating it.',409)}
      await q('UPDATE leave_types SET name=?,annual_entitlement=?,accrual=?,carry_forward_max=?,status=? WHERE id=?',[d.name??t.name,ent,accrual,d.carryForwardMax!==undefined?d.carryForwardMax:t.carry_forward_max,d.status??t.status,t.id]);
      await audit(q,req.user,'leave.type_updated',t.id);
    });
    res.status(204).end();
  }));

  // ----- Balances -----
  app.get('/api/leave/balances',auth,canAtSite('leave.read'),wrap(async(req,res)=>{
    const c=req.user.company_id;
    const read=async q=>{
    const rows=await q('SELECT l.employee_id,l.leave_type_id,SUM(l.days) AS days,e.display_name,e.employee_number FROM leave_ledger l JOIN employees e ON e.id=l.employee_id AND e.company_id=l.company_id WHERE l.company_id=? GROUP BY l.employee_id,l.leave_type_id,e.display_name,e.employee_number ORDER BY e.display_name',[c]);
    const pending=await q('SELECT employee_id,leave_type_id,SUM(leave_days) AS days FROM leave_requests WHERE company_id=? AND status=? AND leave_type_id IS NOT NULL GROUP BY employee_id,leave_type_id',[c,'Pending']);
    const pend=new Map(pending.map(p=>[p.employee_id+'|'+p.leave_type_id,Number(p.days)]));
    const general=await generalType(q,c);
    let allowed=null;
    if(req.siteScope!==null){
      const now=new Date().toISOString();allowed=new Set();
      for(const employeeId of new Set(rows.map(r=>r.employee_id))){try{await assertEmployeeSiteInstant(q,c,employeeId,now,req.siteScope,{useShifts:false});allowed.add(employeeId)}catch(e){if(e.status!==404)throw e}}
    }
    return rows.filter(r=>!allowed||allowed.has(r.employee_id)).map(r=>({...r,days:round2(Number(r.days)),pending:pend.get(r.employee_id+'|'+r.leave_type_id)||0,legacy_general:r.leave_type_id===general}));
    };
    res.json(req.siteScope!==null?await db.transaction(read):await read(db.query));
  }));
  // Manual adjustment (positive or negative) with a reason. Kept for compatibility: /credit adds to General leave when no type is given.
  const adjust=async(req,res,{defaultEntry})=>{
    const d=z.object({employeeId:z.string().uuid(),leaveTypeId:z.string().uuid().optional(),days:z.number().min(-366).max(366).refine(v=>v!==0&&Math.round(v*100)===v*100,'Use a non-zero amount with at most two decimals.'),reason:text(1,500),entryType:z.enum(['opening','credit','adjustment']).optional(),effectiveDate:isoDate.optional()}).parse(req.body);
    await db.transaction(async q=>{
      await lockCalendar(q,req.user.company_id);
      const cal=await q('SELECT company_id FROM leave_calendars WHERE company_id=?',[req.user.company_id]);if(!cal.length)throw fail('Configure the leave calendar first.',400);
      const emp=await q('SELECT id FROM employees WHERE id=? AND company_id=? AND status=?',[d.employeeId,req.user.company_id,'Active']);if(!emp.length)throw fail('Employee not found.',404);
      const currentDate=await assertEmployeeSiteInstant(q,req.user.company_id,d.employeeId,new Date().toISOString(),req.siteScope,{useShifts:false}),effectiveDate=d.effectiveDate||currentDate||today();
      await assertEmployeeSiteRange(q,req.user.company_id,d.employeeId,effectiveDate,effectiveDate,req.siteScope);
      let typeId=d.leaveTypeId;
      if(typeId){const t=await q('SELECT tracks_balance FROM leave_types WHERE id=? AND company_id=? AND status=?',[typeId,req.user.company_id,'Active']);if(!t.length)throw fail('Leave type not found.',404);if(!Number(t[0].tracks_balance))throw fail('This leave type does not track a balance.',400)}
      else{if(d.days<0)throw fail('Choose a leave type for a deduction.',400);typeId=await ensureGeneral(q,req.user)}
      if(d.days<0){const b=await balanceOf(q,req.user.company_id,d.employeeId,typeId);if(b.days+d.days<0)throw fail(`Deduction exceeds the balance of ${b.days} day(s).`,409)}
      await addEntry(q,req.user,{employeeId:d.employeeId,typeId,entryType:d.entryType||defaultEntry,days:d.days,effectiveDate,reason:d.reason});
      await audit(q,req.user,d.days>0?'leave.balance_credited':'leave.balance_deducted',d.employeeId);
    });
    res.status(204).end();
  };
  app.post('/api/leave/balances/credit',auth,canAtSite('leave.admin'),wrap((req,res)=>adjust(req,res,{defaultEntry:'credit'})));
  app.post('/api/leave/balances/adjust',auth,canAtSite('leave.admin'),wrap((req,res)=>adjust(req,res,{defaultEntry:'adjustment'})));

  // ----- Accrual -----
  // Credits each accruing type for employees employed at any point in the month. Safe to re-run (idempotent per employee, type and month).
  // Mid-month joiners receive the full monthly amount (no proration yet).
  app.post('/api/leave/accrual/run',auth,can('leave.admin'),wrap(async(req,res)=>{
    const d=z.object({month:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)}).parse(req.body);
    if(d.month>today().slice(0,7))throw fail('Accrual cannot run for a future month.',400);
    const [y,m]=d.month.split('-').map(Number),start=`${d.month}-01`,end=new Date(Date.UTC(y,m,0)).toISOString().slice(0,10);
    const result=await db.transaction(async q=>{
      await lockCalendar(q,req.user.company_id);
      const types=await q("SELECT id,code,name,annual_entitlement,accrual FROM leave_types WHERE company_id=? AND status=? AND tracks_balance=1 AND accrual<>'none' AND annual_entitlement IS NOT NULL",[req.user.company_id,'Active']);
      const people=await q('SELECT DISTINCT em.employee_id FROM employments em WHERE em.company_id=? AND em.start_date<=? AND (em.end_date IS NULL OR em.end_date>=?)',[req.user.company_id,end,start]);
      let credited=0,skipped=0;const byType=[];
      for(const t of types){
        if(t.accrual==='yearly'&&m!==1){byType.push({type:t.name,credited:0,skipped:0,note:'Yearly accrual runs in January'});continue}
        const amount=t.accrual==='monthly'?round2(Number(t.annual_entitlement)/12):Number(t.annual_entitlement);let c=0,s=0;
        for(const p of people){(await addEntry(q,req.user,{employeeId:p.employee_id,typeId:t.id,entryType:'accrual',days:amount,effectiveDate:start,period:d.month,key:`accrual:${t.id}:${p.employee_id}:${t.accrual==='yearly'?y:d.month}`,reason:`${t.accrual==='monthly'?'Monthly':'Yearly'} accrual ${t.accrual==='monthly'?d.month:y}`}))?c++:s++}
        credited+=c;skipped+=s;byType.push({type:t.name,amount,credited:c,skipped:s});
      }
      await audit(q,req.user,'leave.accrual_run',`${req.user.company_id}:${d.month}`);
      return {month:d.month,types:types.length,credited,skipped,byType};
    });
    res.json(result);
  }));
  app.get('/api/leave/accrual/status',auth,can('leave.read'),wrap(async(req,res)=>{
    res.json(await db.query("SELECT t.id,t.name,t.code,t.accrual,t.annual_entitlement,(SELECT MAX(l.period) FROM leave_ledger l WHERE l.leave_type_id=t.id AND l.entry_type='accrual') AS last_period,(SELECT COUNT(*) FROM leave_ledger l WHERE l.leave_type_id=t.id AND l.entry_type='accrual') AS entries FROM leave_types t WHERE t.company_id=? AND t.status=? AND t.accrual<>'none' ORDER BY t.name",[req.user.company_id,'Active']));
  }));

  // ----- Year-end -----
  // Balances above the type's carry-forward limit lapse on 31 December. Types without a limit carry everything forward.
  const yearEnd=async(q,user,year,write)=>{
    const end=`${year}-12-31`,types=await q('SELECT id,name,carry_forward_max FROM leave_types WHERE company_id=? AND tracks_balance=1 AND carry_forward_max IS NOT NULL',[user.company_id]);
    const out=[];
    for(const t of types){
      const rows=await q('SELECT l.employee_id,e.display_name,SUM(l.days) AS days FROM leave_ledger l JOIN employees e ON e.id=l.employee_id WHERE l.company_id=? AND l.leave_type_id=? AND l.effective_date<=? GROUP BY l.employee_id,e.display_name',[user.company_id,t.id,end]);
      for(const r of rows){
        const bal=round2(Number(r.days)),lapse=round2(Math.max(0,bal-Number(t.carry_forward_max))),key=`yearend:${t.id}:${r.employee_id}:${year}`;
        const done=(await q('SELECT id FROM leave_ledger WHERE company_id=? AND idempotency_key=?',[user.company_id,key])).length>0;
        if(lapse>0||done)out.push({employee:r.display_name,type:t.name,balance:bal,carryForward:round2(bal-lapse),lapse,processed:done});
        if(write&&lapse>0&&!done)await addEntry(q,user,{employeeId:r.employee_id,typeId:t.id,entryType:'lapse',days:-lapse,effectiveDate:end,period:String(year),key,reason:`Year-end ${year}: above carry-forward limit of ${Number(t.carry_forward_max)}`});
      }
    }
    return out;
  };
  const yearOf=v=>{const y=z.coerce.number().int().min(2000).max(2100).parse(v);if(y>=new Date().getUTCFullYear())throw fail('Year-end can only be processed after the year has ended.',400);return y};
  app.get('/api/leave/year-end/preview',auth,can('leave.read'),wrap(async(req,res)=>{const y=yearOf(req.query.year);res.json({year:y,rows:await yearEnd(db.query,req.user,y,false)})}));
  app.post('/api/leave/year-end',auth,can('leave.admin'),wrap(async(req,res)=>{const y=yearOf(req.body?.year);const rows=await db.transaction(async q=>{await lockCalendar(q,req.user.company_id);const r=await yearEnd(q,req.user,y,true);await audit(q,req.user,'leave.year_end',`${req.user.company_id}:${y}`);return r});res.json({year:y,rows})}));

  // ----- Cancellation -----
  // Employee: withdraw a pending request, or cancel an approved one that has not started. Approved leave is credited back.
  app.post('/api/self/leave/:id/cancel',auth,wrap(async(req,res)=>{
    await db.transaction(async q=>{
      await lockCalendar(q,req.user.company_id);const emp=await linkedEmployee(q,req.user);
      const r=await q('SELECT status,start_date FROM leave_requests WHERE id=? AND company_id=? AND employee_id=?',[req.params.id,req.user.company_id,emp]);if(!r.length)throw fail('Request not found.',404);
      if(r[0].status==='Pending'){await q('UPDATE leave_requests SET status=?,decided_by=?,decided_at=?,decision_reason=? WHERE id=?',['Withdrawn',req.user.id,new Date().toISOString(),'Withdrawn by employee',req.params.id]);await audit(q,req.user,'leave.withdrawn',req.params.id);return}
      if(r[0].status!=='Approved')throw fail('Only pending or approved requests can be cancelled.',409);
      if(r[0].start_date<=today())throw fail('Leave that has started can only be cancelled by an administrator.',409);
      await reverseDebit(q,req.user,req.params.id,'Cancelled by employee before start');
      await q('UPDATE leave_requests SET status=?,decided_by=?,decided_at=?,decision_reason=? WHERE id=?',['Cancelled',req.user.id,new Date().toISOString(),'Cancelled by employee',req.params.id]);
      await audit(q,req.user,'leave.cancelled',req.params.id);
    });
    res.status(204).end();
  }));
  // Administrator cancellation of approved leave (including leave that has started), with a reason.
  app.post('/api/leave/requests/:id/cancel',auth,canAtSite('leave.admin'),wrap(async(req,res)=>{
    const d=z.object({reason:text(1,500)}).parse(req.body);
    await db.transaction(async q=>{
      await lockCalendar(q,req.user.company_id);
      const r=await q('SELECT status,employee_id,start_date,end_date FROM leave_requests WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);if(!r.length)throw fail('Request not found.',404);await assertEmployeeSiteRange(q,req.user.company_id,r[0].employee_id,r[0].start_date,r[0].end_date,req.siteScope);
      if(r[0].status!=='Approved')throw fail('Only approved requests can be cancelled here.',409);
      await reverseDebit(q,req.user,req.params.id,`Cancelled: ${d.reason}`);
      await q('UPDATE leave_requests SET status=?,decided_by=?,decided_at=?,decision_reason=? WHERE id=?',['Cancelled',req.user.id,new Date().toISOString(),d.reason,req.params.id]);
      await audit(q,req.user,'leave.cancelled',req.params.id);
    });
    res.status(204).end();
  }));

  // ----- Employee views -----
  app.get('/api/self/leave-balance',auth,wrap(async(req,res)=>{
    const emp=await linkedEmployee(db.query,req.user),c=req.user.company_id;
    const types=await db.query('SELECT id,code,name,paid,tracks_balance,annual_entitlement,accrual,status FROM leave_types WHERE company_id=? ORDER BY name',[c]);
    const out=[];
    for(const t of types){
      const b=await balanceOf(db.query,c,emp,t.id);
      // Hide inactive types without history, and the legacy General pool from employees who never had it.
      if((t.status!=='Active'||t.code==='GEN')&&!b.tracked)continue;
      const p=await pendingDays(db.query,c,emp,t.id);
      out.push({id:t.id,code:t.code,name:t.name,paid:!!Number(t.paid),tracksBalance:!!Number(t.tracks_balance),active:t.status==='Active',balance:b.days,pending:p,available:round2(b.days-p),accrual:t.accrual,annualEntitlement:t.annual_entitlement===null?null:Number(t.annual_entitlement)});
    }
    const tracked=out.filter(t=>t.tracksBalance);
    res.json({tracked:tracked.length>0,days:tracked.length?round2(tracked.reduce((s,t)=>s+t.balance,0)):null,types:out});
  }));
  app.get('/api/self/leave-ledger',auth,wrap(async(req,res)=>{
    const emp=await linkedEmployee(db.query,req.user);
    res.json(await db.query('SELECT l.id,l.days,l.reason,l.request_id,l.created_at,l.entry_type,l.effective_date,t.name AS leave_type FROM leave_ledger l JOIN leave_types t ON t.id=l.leave_type_id WHERE l.company_id=? AND l.employee_id=? ORDER BY l.created_at DESC LIMIT 100',[req.user.company_id,emp]));
  }));
  // Manager decision context: requester's balance for the type and overlapping approved/pending team leave.
  app.get('/api/team/leave/:id/context',auth,wrap(async(req,res)=>{
    if(!req.user.roles.includes('manager'))throw fail('Manager access required.',403);
    const me=await linkedEmployee(db.query,req.user),c=req.user.company_id;
    const r=await db.query('SELECT r.employee_id,r.leave_type_id,r.start_date,r.end_date,t.name AS leave_type,t.tracks_balance FROM leave_requests r JOIN reporting_lines l ON l.employee_id=r.employee_id AND l.company_id=r.company_id LEFT JOIN leave_types t ON t.id=r.leave_type_id WHERE r.id=? AND r.company_id=? AND l.manager_employee_id=?',[req.params.id,c,me]);
    if(!r.length)throw fail('Request not found.',404);const x=r[0];
    const bal=x.leave_type_id&&Number(x.tracks_balance)?await balanceOf(db.query,c,x.employee_id,x.leave_type_id):null;
    const overlaps=await db.query('SELECT e.display_name,o.start_date,o.end_date,o.status FROM leave_requests o JOIN reporting_lines l ON l.employee_id=o.employee_id AND l.company_id=o.company_id JOIN employees e ON e.id=o.employee_id WHERE o.company_id=? AND l.manager_employee_id=? AND o.id<>? AND o.status IN (?,?) AND o.start_date<=? AND o.end_date>=?',[c,me,req.params.id,'Approved','Pending',x.end_date,x.start_date]);
    res.json({leaveType:x.leave_type||null,balance:bal?bal.days:null,overlaps});
  }));
}
