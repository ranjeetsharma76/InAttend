import {assertNoWorkModeOverlap} from './modules/attendance/onBehalfPeriodGuard.js';
import {requestScopedDb} from './db-scoped-view.js';
import {loadLocalDayMap,localDayExpr} from './site-scope.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {assertEmployeeSiteRange,assertEmployeeSiteInstant} from './site-scope.js';
import {executeMonthlyCompanyAccrual} from './leave-accrual-service.js';
import {neutralizeCsvCell} from '../shared/imports/csvUtils.js';
import {approvalTeamPredicate} from './modules/attendance/approvalTeamScope.js';

import { round2Exact, addExact, subExact } from '../shared/finance/exactDecimal.js';
// Leave types and a running ledger. Balance = sum of ledger entries for (employee, leave type).
// Entry types: opening, credit, accrual, adjustment, debit (approved leave), reversal (cancelled leave), lapse (year-end).
// Idempotency keys make approvals, accruals and year-end safe to repeat. Decisions lock the company's calendar row.
const fail=(message,status)=>Object.assign(new Error(message),{status});
const text=(min,max)=>z.string().trim().min(min).max(max);
const round2=round2Exact;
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
export async function checkRequestType(q,user,employeeId,leaveTypeId,leaveDays,{from,to}){
  await assertNoWorkModeOverlap(q,user.company_id,employeeId,from,to);
  // All three submission paths hold the company write lock until insertion.
  const overlaps=await q(
    "SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status IN ('Pending','L1 Approved','Approved') AND start_date<=? AND end_date>=?",
    [user.company_id,employeeId,to,from]
  );
  if(overlaps.length)throw fail('A pending or approved leave request overlaps these dates. Choose different dates or review the existing request.',409);
  if(!leaveTypeId){
    const active=await q('SELECT COUNT(*) AS n FROM leave_types WHERE company_id=? AND status=? AND code<>?',[user.company_id,'Active','GEN']);
    if(Number(active[0].n))throw fail('Choose a leave type.',400);
    return null; // Legacy behaviour: untyped request, debited from the General pool only if the employee has one.
  }
  const t=await q('SELECT id,name,tracks_balance FROM leave_types WHERE id=? AND company_id=? AND status=?',[leaveTypeId,user.company_id,'Active']);
  if(!t.length)throw fail('Leave type not found.',404);
  if(Number(t[0].tracks_balance)){
    const bal=await balanceOf(q,user.company_id,employeeId,leaveTypeId),pend=await pendingDays(q,user.company_id,employeeId,leaveTypeId);
    if(subExact(bal.days,pend)<leaveDays)throw fail(`Not enough ${t[0].name} balance: ${subExact(bal.days,pend)} day(s) available after pending requests, ${leaveDays} requested.`,409);
  }
  return leaveTypeId;
}
// Called inside the approval transaction (after the calendar row lock).
export async function debitTrackedBalance(q,user,requestId,employeeId,days,{checkOnly=false}={}){
  const r=await q('SELECT leave_type_id,start_date FROM leave_requests WHERE id=? AND company_id=?',[requestId,user.company_id]);
  let typeId=r[0]?.leave_type_id||null,tracks=false;
  if(typeId){const t=await q('SELECT tracks_balance FROM leave_types WHERE id=? AND company_id=?',[typeId,user.company_id]);tracks=Number(t[0]?.tracks_balance)===1}
  else{typeId=await generalType(q,user.company_id);if(!typeId)return;tracks=(await balanceOf(q,user.company_id,employeeId,typeId)).tracked}
  if(!tracks)return;
  const bal=await balanceOf(q,user.company_id,employeeId,typeId);
  if(bal.days<days)throw fail('Insufficient tracked leave balance.',409);
  if(checkOnly)return;
  if(!r[0]?.leave_type_id)await q('UPDATE leave_requests SET leave_type_id=? WHERE id=? AND company_id=?',[typeId,requestId,user.company_id]);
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

const typeBody=z.object({code:text(1,16).transform(v=>v.toUpperCase()),name:text(1,100),paid:z.boolean(),tracksBalance:z.boolean(),annualEntitlement:z.number().min(0).max(366).nullable().optional(),accrual:z.enum(['none','monthly','yearly']).default('none'),carryForwardMax:z.number().min(0).max(366).nullable().optional(),prorateMidPeriod:z.boolean().default(true),minServiceDays:z.number().int().min(0).max(1825).default(0),expiryMonths:z.number().int().min(1).max(60).nullable().optional(),encashable:z.boolean().default(false),encashmentMax:z.number().min(0).max(366).nullable().optional()}).refine(x=>x.accrual==='none'||(x.tracksBalance&&x.annualEntitlement),'Accrual needs a tracked balance and an annual entitlement.');

export function registerLeaveBalances(app,{db,auth,can,canAtSite,canAtSiteRead=canAtSite,wrap,audit}){
  // ----- Leave types -----
  app.get('/api/leave/types',auth,wrap(async(req,res)=>res.json(await requestScopedDb(db,req.user).query('SELECT id,code,name,paid,tracks_balance,annual_entitlement,accrual,carry_forward_max,status,prorate_mid_period,min_service_days,expiry_months,encashable,encashment_max FROM leave_types WHERE company_id=? ORDER BY status,name',[req.user.company_id]))));
  app.post('/api/leave/types',auth,can('leave.admin'),wrap(async(req,res)=>{
    const d=typeBody.parse(req.body),id=randomUUID();
    await db.scopedTransaction(req.user,async q=>{await q('INSERT INTO leave_types(id,company_id,code,name,paid,tracks_balance,annual_entitlement,accrual,carry_forward_max,status,created_at,prorate_mid_period,min_service_days,expiry_months,encashable,encashment_max) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[id,req.user.company_id,d.code,d.name,d.paid?1:0,d.tracksBalance?1:0,d.annualEntitlement??null,d.accrual,d.carryForwardMax??null,'Active',new Date().toISOString(),d.prorateMidPeriod?1:0,d.minServiceDays,d.expiryMonths??null,d.encashable?1:0,d.encashmentMax??null]);await audit(q,req.user,'leave.type_created',id)});
    res.status(201).json({id});
  }));
  // Name, entitlement, accrual, carry-forward and policy options may change; paid and tracked-balance are fixed once created so history stays meaningful.
  app.patch('/api/leave/types/:id',auth,can('leave.admin'),wrap(async(req,res)=>{
    const d=z.object({name:text(1,100).optional(),annualEntitlement:z.number().min(0).max(366).nullable().optional(),accrual:z.enum(['none','monthly','yearly']).optional(),carryForwardMax:z.number().min(0).max(366).nullable().optional(),status:z.enum(['Active','Inactive']).optional(),prorateMidPeriod:z.boolean().optional(),minServiceDays:z.number().int().min(0).max(1825).optional(),expiryMonths:z.number().int().min(1).max(60).nullable().optional(),encashable:z.boolean().optional(),encashmentMax:z.number().min(0).max(366).nullable().optional()}).parse(req.body);
    await db.scopedTransaction(req.user,async q=>{
      const r=await q('SELECT * FROM leave_types WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);if(!r.length)throw fail('Leave type not found.',404);const t=r[0];
      const accrual=d.accrual??t.accrual,ent=d.annualEntitlement!==undefined?d.annualEntitlement:t.annual_entitlement;
      if(accrual!=='none'&&(!Number(t.tracks_balance)||!ent))throw fail('Accrual needs a tracked balance and an annual entitlement.',400);
      if(d.status==='Inactive'){const p=await q('SELECT COUNT(*) AS n FROM leave_requests WHERE company_id=? AND leave_type_id=? AND status=?',[req.user.company_id,t.id,'Pending']);if(Number(p[0].n))throw fail('Decide pending requests of this type before deactivating it.',409)}
      await q('UPDATE leave_types SET name=?,annual_entitlement=?,accrual=?,carry_forward_max=?,status=?,prorate_mid_period=?,min_service_days=?,expiry_months=?,encashable=?,encashment_max=? WHERE id=?',[d.name??t.name,ent,accrual,d.carryForwardMax!==undefined?d.carryForwardMax:t.carry_forward_max,d.status??t.status,d.prorateMidPeriod!==undefined?(d.prorateMidPeriod?1:0):t.prorate_mid_period,d.minServiceDays!==undefined?d.minServiceDays:t.min_service_days,d.expiryMonths!==undefined?d.expiryMonths:t.expiry_months,d.encashable!==undefined?(d.encashable?1:0):t.encashable,d.encashmentMax!==undefined?d.encashmentMax:t.encashment_max,t.id]);
      await audit(q,req.user,'leave.type_updated',t.id);
    });
    res.status(204).end();
  }));
  app.delete('/api/leave/types/:id',auth,can('leave.admin'),wrap(async(req,res)=>{
    const id=z.string().uuid().parse(req.params.id);
    await db.scopedTransaction(req.user,async q=>{
      const c=req.user.company_id;
      const r=await q('SELECT id,name FROM leave_types WHERE id=? AND company_id=?',[id,c]);
      if(!r.length)throw fail('Leave type not found.',404);
      const reqs=await q('SELECT id FROM leave_requests WHERE company_id=? AND leave_type_id=? LIMIT 1',[c,id]);
      if(reqs.length)throw fail(`Cannot delete "${r[0].name}" because leave requests reference it. Deactivate it instead.`,409);
      const led=await q('SELECT id FROM leave_ledger WHERE company_id=? AND leave_type_id=? LIMIT 1',[c,id]);
      if(led.length)throw fail(`Cannot delete "${r[0].name}" because employee leave balances exist in the ledger. Deactivate it instead.`,409);
      if(db.provider==='mssql')await q('EXEC dbo.inattend_scoped_delete_leave_type ?, ?',[id,c]);
      else await q('DELETE FROM leave_types WHERE id=? AND company_id=?',[id,c]);
      await audit(q,req.user,'leave.type_deleted',id);
    });
    res.status(204).end();
  }));

  // ----- Balances -----
  // Apply site-local assignment scope before counting, paging, and exporting.
  app.get('/api/leave/balances/paged',auth,canAtSiteRead('leave.read'),wrap(async(req,res)=>{
    const d=z.object({page:z.coerce.number().int().min(1).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(25),search:z.string().trim().max(120).default(''),siteId:z.string().uuid().optional(),departmentId:z.string().uuid().optional(),pending:z.enum(['true','false']).default('false'),export:z.enum(['true','false']).default('false')}).parse(req.query);
    const c=req.user.company_id,day=today(),siteScoped=req.siteScope!==null,where=["e.company_id=?","e.status='Active'"],args=[];
    let assignment;
    if(['sqlite','mssql'].includes(db.provider)){
      const instant=new Date().toISOString();
      const tzMap=await loadLocalDayMap(requestScopedDb(db,req.user).query,c,instant);
      const ld=localDayExpr('COALESCE(z.time_zone,st.time_zone)',tzMap);
      const candidate=`a2.company_id=e.company_id AND a2.employee_id=e.id AND ${ld.sql} IS NOT NULL AND a2.effective_from<=${ld.sql} AND (a2.effective_to IS NULL OR a2.effective_to>=${ld.sql}) AND (z.effective_from IS NULL OR z.effective_from<=${ld.sql}) AND NOT EXISTS (SELECT 1 FROM site_time_zones later WHERE later.site_id=st.id AND later.company_id=st.company_id AND later.effective_from<=${ld.sql} AND (z.effective_from IS NULL OR later.effective_from>z.effective_from))`;
      // Include the site's base zone as a candidate even when history contains only future changes.
      const source='employee_assignments a2 JOIN sites st ON st.id=a2.site_id AND st.company_id=a2.company_id JOIN (SELECT company_id,site_id,effective_from,time_zone FROM site_time_zones UNION ALL SELECT company_id,id AS site_id,NULL AS effective_from,time_zone FROM sites) z ON z.site_id=st.id AND z.company_id=st.company_id';
      const candParams=[...ld.params,...ld.params,...ld.params,...ld.params,...ld.params];
      if(siteScoped){
        assignment='';args.push(c);
        where.push(`(SELECT COUNT(*) FROM ${source} WHERE ${candidate})=1 AND EXISTS (SELECT 1 FROM ${source} WHERE ${candidate} AND a2.id=a.id AND a2.site_id IN (${req.siteScope.map(()=>'?').join(',')}))`);
        args.push(...candParams,...candParams,...req.siteScope);
      }else{
        assignment=` AND (SELECT COUNT(*) FROM ${source} WHERE ${candidate})=1 AND EXISTS (SELECT 1 FROM ${source} WHERE ${candidate} AND a2.id=a.id)`;
        args.push(...candParams,...candParams,c);
      }
    }else{
      if(siteScoped)throw fail('Site-scoped leave balances require a verified provider.',409);
      assignment=` AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) AND NOT EXISTS (SELECT 1 FROM employee_assignments x WHERE x.company_id=a.company_id AND x.employee_id=a.employee_id AND x.effective_from<=? AND (x.effective_to IS NULL OR x.effective_to>=?) AND (x.effective_from>a.effective_from OR (x.effective_from=a.effective_from AND x.id>a.id)))`;
      args.push(day,day,day,day,c);
    }
    if(d.siteId){where.push('a.site_id=?');args.push(d.siteId)}
    if(d.departmentId){where.push('a.department_id=?');args.push(d.departmentId)}
    if(d.search){where.push('(LOWER(e.display_name) LIKE ? OR LOWER(e.employee_number) LIKE ? OR LOWER(s.name) LIKE ? OR LOWER(dp.name) LIKE ?)');args.push(...Array(4).fill(`%${d.search.toLowerCase()}%`))}
    if(d.pending==='true')where.push("EXISTS (SELECT 1 FROM leave_requests r JOIN leave_types t ON t.company_id=r.company_id AND t.id=r.leave_type_id AND t.tracks_balance=1 WHERE r.company_id=e.company_id AND r.employee_id=e.id AND r.status='Pending' AND EXISTS (SELECT 1 FROM leave_ledger l WHERE l.company_id=r.company_id AND l.employee_id=r.employee_id AND l.leave_type_id=r.leave_type_id))");
    const from=`FROM employees e LEFT JOIN employee_assignments a ON a.company_id=e.company_id AND a.employee_id=e.id${assignment} LEFT JOIN sites s ON s.company_id=e.company_id AND s.id=a.site_id LEFT JOIN org_masters dp ON dp.company_id=e.company_id AND dp.id=a.department_id WHERE ${where.join(' AND ')}`;
    const total=Number((await requestScopedDb(db,req.user).query(`SELECT COUNT(*) AS n ${from}`,args))[0].n);
    const fetchPage=async(size,offset)=>{
     const employees=await requestScopedDb(db,req.user).query(`SELECT e.id,e.employee_number,e.display_name,s.name AS site_name,dp.name AS department_name ${from} ORDER BY e.display_name,e.id LIMIT ? OFFSET ?`,[...args,size,offset]);
     const ids=employees.map(e=>e.id);let balances=[];
     if(ids.length){const marks=ids.map(()=>'?').join(',');balances=await requestScopedDb(db,req.user).query(`SELECT l.employee_id,l.leave_type_id,SUM(l.days) AS days,COALESCE((SELECT SUM(r.leave_days) FROM leave_requests r WHERE r.company_id=l.company_id AND r.employee_id=l.employee_id AND r.leave_type_id=l.leave_type_id AND r.status='Pending'),0) AS pending FROM leave_ledger l WHERE l.company_id=? AND l.employee_id IN (${marks}) GROUP BY l.company_id,l.employee_id,l.leave_type_id`,[c,...ids]);}
     return {employees,balances};
    };
    if(d.export==='true'){
     if(total>10000)throw fail('Leave balance export is too large; narrow the filters.',422);
     const types=await requestScopedDb(db,req.user).query('SELECT id,name FROM leave_types WHERE company_id=? AND tracks_balance=1 ORDER BY name,id',[c]);
     const rows=[['Employee Code','Employee Name','Site','Department',...types.flatMap(t=>[`${t.name} (Days)`,`${t.name} (Pending)`])]];
     for(let offset=0;offset<total;offset+=100){const page=await fetchPage(100,offset);const values=new Map(page.balances.map(r=>[`${r.employee_id}|${r.leave_type_id}`,r]));for(const e of page.employees)rows.push([e.employee_number,e.display_name,e.site_name,e.department_name,...types.flatMap(t=>{const r=values.get(`${e.id}|${t.id}`);return [r?Number(r.days):0,r?Number(r.pending):0]})]);}
     return res.type('text/csv').attachment('leave-balances.csv').send(rows.map(row=>row.map(neutralizeCsvCell).join(',')).join('\r\n')+'\r\n');
    }
    const {employees,balances}=await fetchPage(d.pageSize,(d.page-1)*d.pageSize);
    const summary=(await requestScopedDb(db,req.user).query(`SELECT COUNT(*) AS tracked_ledgers,COALESCE(SUM(CASE WHEN b.days<=2 THEN 1 ELSE 0 END),0) AS low_balances,COALESCE(SUM(COALESCE(p.days,0)),0) AS pending_days FROM (SELECT e.id ${from}) authorized JOIN (SELECT employee_id,leave_type_id,SUM(days) AS days FROM leave_ledger WHERE company_id=? GROUP BY employee_id,leave_type_id) b ON b.employee_id=authorized.id LEFT JOIN (SELECT employee_id,leave_type_id,SUM(leave_days) AS days FROM leave_requests WHERE company_id=? AND status='Pending' GROUP BY employee_id,leave_type_id) p ON p.employee_id=b.employee_id AND p.leave_type_id=b.leave_type_id`,[...args,c,c]))[0];
    res.json({items:employees,balances:balances.map(r=>({...r,days:round2(Number(r.days)),pending:Number(r.pending)})),total,summary:{lowBalances:Number(summary.low_balances),pendingDays:Number(summary.pending_days)},page:d.page,pageSize:d.pageSize,totalPages:Math.ceil(total/d.pageSize),hasMore:d.page*d.pageSize<total});
  }));
  app.get('/api/leave/balances',auth,canAtSiteRead('leave.read'),wrap(async(req,res)=>{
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
    res.json(await db.scopedTransaction(req.user,read));
  }));
  // Manual adjustment (positive or negative) with a reason. Kept for compatibility: /credit adds to General leave when no type is given.
  const adjust=async(req,res,{defaultEntry})=>{
    const d=z.object({employeeId:z.string().uuid(),leaveTypeId:z.string().uuid().optional(),days:z.number().min(-366).max(366).refine(v=>v!==0&&/^-?\d+(?:\.\d{1,2})?$/.test(String(v)),'Use a non-zero amount with at most two decimals.'),reason:text(1,500),entryType:z.enum(['opening','credit','adjustment']).optional(),effectiveDate:isoDate.optional()}).parse(req.body);
    await db.scopedTransaction(req.user,async q=>{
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
  // Delegates to unified idempotent leave-accrual-service so batch and rule-driven accruals share identical keys & caps.
  app.post('/api/leave/accrual/run',auth,can('leave.admin'),wrap(async(req,res)=>{
    const d=z.object({month:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)}).parse(req.body);
    if(d.month>today().slice(0,7))throw fail('Accrual cannot run for a future month.',400);
    const result=await db.scopedTransaction(req.user,async q=>{
      await lockCalendar(q,req.user.company_id);
      const out=await executeMonthlyCompanyAccrual(q,{companyId:req.user.company_id,actorId:req.user.id,month:d.month});
      await audit(q,req.user,'leave.accrual_run',`${req.user.company_id}:${d.month}`);
      return out;
    });
    res.json(result);
  }));
  app.get('/api/leave/accrual/status',auth,can('leave.read'),wrap(async(req,res)=>{
    res.json(await requestScopedDb(db,req.user).query("SELECT t.id,t.name,t.code,t.accrual,t.annual_entitlement,(SELECT MAX(l.period) FROM leave_ledger l WHERE l.leave_type_id=t.id AND l.entry_type='accrual') AS last_period,(SELECT COUNT(*) FROM leave_ledger l WHERE l.leave_type_id=t.id AND l.entry_type='accrual') AS entries FROM leave_types t WHERE t.company_id=? AND t.status=? AND t.accrual<>'none' ORDER BY t.name",[req.user.company_id,'Active']));
  }));

  // ----- Year-end -----
  // Balances above the type's carry-forward limit lapse on 31 December. Types without a limit carry everything forward.
  const yearEnd=async(q,user,year,write)=>{
    const end=`${year}-12-31`,types=await q('SELECT id,name,carry_forward_max FROM leave_types WHERE company_id=? AND tracks_balance=1 AND carry_forward_max IS NOT NULL',[user.company_id]);
    const out=[];
    for(const t of types){
      const rows=await q('SELECT l.employee_id,e.display_name,SUM(l.days) AS days FROM leave_ledger l JOIN employees e ON e.id=l.employee_id AND e.company_id=l.company_id WHERE l.company_id=? AND l.leave_type_id=? AND l.effective_date<=? GROUP BY l.employee_id,e.display_name',[user.company_id,t.id,end]);
      for(const r of rows){
        const bal=round2(Number(r.days)),lapse=round2(Math.max(0,subExact(bal,Number(t.carry_forward_max)))),key=`yearend:${t.id}:${r.employee_id}:${year}`;
        const done=(await q('SELECT id FROM leave_ledger WHERE company_id=? AND idempotency_key=?',[user.company_id,key])).length>0;
        if(lapse>0||done)out.push({employee:r.display_name,type:t.name,balance:bal,carryForward:subExact(bal,lapse),lapse,processed:done});
        if(write&&lapse>0&&!done)await addEntry(q,user,{employeeId:r.employee_id,typeId:t.id,entryType:'lapse',days:-lapse,effectiveDate:end,period:String(year),key,reason:`Year-end ${year}: above carry-forward limit of ${Number(t.carry_forward_max)}`});
      }
    }
    return out;
  };
  const yearOf=v=>{const y=z.coerce.number().int().min(2000).max(2100).parse(v);if(y>=new Date().getUTCFullYear())throw fail('Year-end can only be processed after the year has ended.',400);return y};
  app.get('/api/leave/year-end/preview',auth,can('leave.read'),wrap(async(req,res)=>{const y=yearOf(req.query.year);res.json({year:y,rows:await yearEnd(requestScopedDb(db,req.user).query,req.user,y,false)})}));
  app.post('/api/leave/year-end',auth,can('leave.admin'),wrap(async(req,res)=>{const y=yearOf(req.body?.year);const rows=await db.scopedTransaction(req.user,async q=>{await lockCalendar(q,req.user.company_id);const r=await yearEnd(q,req.user,y,true);await audit(q,req.user,'leave.year_end',`${req.user.company_id}:${y}`);return r});res.json({year:y,rows})}));

  // ----- Cancellation -----
  // Employee: withdraw a pending request, or cancel an approved one that has not started. Approved leave is credited back.
  app.post('/api/self/leave/:id/cancel',auth,wrap(async(req,res)=>{
    await db.scopedTransaction(req.user,async q=>{
      await lockCalendar(q,req.user.company_id);const emp=await linkedEmployee(q,req.user);
      const r=await q('SELECT status,start_date FROM leave_requests WHERE id=? AND company_id=? AND employee_id=?',[req.params.id,req.user.company_id,emp]);if(!r.length)throw fail('Request not found.',404);
      if(r[0].status==='Pending'){await q('UPDATE leave_requests SET status=?,decided_by=?,decided_at=?,decision_reason=? WHERE id=? AND company_id=?',['Withdrawn',req.user.id,new Date().toISOString(),'Withdrawn by employee',req.params.id,req.user.company_id]);await audit(q,req.user,'leave.withdrawn',req.params.id);return}
      if(r[0].status!=='Approved')throw fail('Only pending or approved requests can be cancelled.',409);
      if(r[0].start_date<=today())throw fail('Leave that has started can only be cancelled by an administrator.',409);
      await reverseDebit(q,req.user,req.params.id,'Cancelled by employee before start');
      await q('UPDATE leave_requests SET status=?,decided_by=?,decided_at=?,decision_reason=? WHERE id=? AND company_id=?',['Cancelled',req.user.id,new Date().toISOString(),'Cancelled by employee',req.params.id,req.user.company_id]);
      await audit(q,req.user,'leave.cancelled',req.params.id);
    });
    res.status(204).end();
  }));
  // Administrator cancellation of approved leave (including leave that has started), with a reason.
  app.post('/api/leave/requests/:id/cancel',auth,canAtSite('leave.admin'),wrap(async(req,res)=>{
    const d=z.object({reason:text(1,500)}).parse(req.body);
    await db.scopedTransaction(req.user,async q=>{
      await lockCalendar(q,req.user.company_id);
      const r=await q('SELECT status,employee_id,start_date,end_date FROM leave_requests WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);if(!r.length)throw fail('Request not found.',404);await assertEmployeeSiteRange(q,req.user.company_id,r[0].employee_id,r[0].start_date,r[0].end_date,req.siteScope);
      if(r[0].status!=='Approved')throw fail('Only approved requests can be cancelled here.',409);
      await reverseDebit(q,req.user,req.params.id,`Cancelled: ${d.reason}`);
      await q('UPDATE leave_requests SET status=?,decided_by=?,decided_at=?,decision_reason=? WHERE id=? AND company_id=?',['Cancelled',req.user.id,new Date().toISOString(),d.reason,req.params.id,req.user.company_id]);
      await audit(q,req.user,'leave.cancelled',req.params.id);
    });
    res.status(204).end();
  }));

  // ----- Employee views -----
  app.get('/api/self/leave-balance',auth,wrap(async(req,res)=>{
    const result=await db.scopedTransaction(req.user,async q=>{
    const emp=await linkedEmployee(q,req.user),c=req.user.company_id;
    const types=await q('SELECT id,code,name,paid,tracks_balance,annual_entitlement,accrual,status FROM leave_types WHERE company_id=? ORDER BY name',[c]);
    const out=[];
    for(const t of types){
      const b=await balanceOf(q,c,emp,t.id);
      // Hide inactive types without history, and the legacy General pool from employees who never had it.
      if((t.status!=='Active'||t.code==='GEN')&&!b.tracked)continue;
      const p=await pendingDays(q,c,emp,t.id);
      out.push({id:t.id,code:t.code,name:t.name,paid:!!Number(t.paid),tracksBalance:!!Number(t.tracks_balance),active:t.status==='Active',balance:b.days,pending:p,available:subExact(b.days,p),accrual:t.accrual,annualEntitlement:t.annual_entitlement===null?null:Number(t.annual_entitlement)});
    }
    const tracked=out.filter(t=>t.tracksBalance);
    return {tracked:tracked.length>0,days:tracked.length?addExact(tracked.map(t=>t.balance)):null,types:out};
    });
    res.json(result);
  }));
  app.get('/api/self/leave-ledger',auth,wrap(async(req,res)=>{
    const emp=await linkedEmployee(requestScopedDb(db,req.user).query,req.user);
    res.json(await requestScopedDb(db,req.user).query('SELECT l.id,l.days,l.reason,l.request_id,l.created_at,l.entry_type,l.effective_date,t.name AS leave_type FROM leave_ledger l JOIN leave_types t ON t.id=l.leave_type_id WHERE l.company_id=? AND l.employee_id=? ORDER BY l.created_at DESC LIMIT 100',[req.user.company_id,emp]));
  }));
  // Manager decision context: requester's balance for the type and overlapping approved/pending team leave.
  app.get('/api/team/leave/:id/context',auth,wrap(async(req,res)=>{
    if(!req.user.roles.includes('manager'))throw fail('Manager access required.',403);
    const c=req.user.company_id;
    const result=await db.scopedTransaction(req.user,async q=>{
    const me=await linkedEmployee(q,req.user);
    const scope=await approvalTeamPredicate(q,c,me,'r.employee_id','r.company_id');
    const r=await q(`SELECT r.employee_id,r.leave_type_id,r.start_date,r.end_date,t.name AS leave_type,t.tracks_balance FROM leave_requests r LEFT JOIN leave_types t ON t.id=r.leave_type_id AND t.company_id=r.company_id WHERE r.id=? AND r.company_id=? AND ${scope}`,[req.params.id,c]);
    if(!r.length)throw fail('Request not found.',404);const x=r[0];
    const bal=x.leave_type_id&&Number(x.tracks_balance)?await balanceOf(q,c,x.employee_id,x.leave_type_id):null;
    const overlapScope=await approvalTeamPredicate(q,c,me,'o.employee_id','o.company_id');
    const overlaps=await q(`SELECT e.display_name,o.start_date,o.end_date,o.status FROM leave_requests o JOIN employees e ON e.id=o.employee_id AND e.company_id=o.company_id WHERE o.company_id=? AND ${overlapScope} AND o.id<>? AND o.status IN (?,?) AND o.start_date<=? AND o.end_date>=?`,[c,req.params.id,'Approved','Pending',x.end_date,x.start_date]);
    return {leaveType:x.leave_type||null,balance:bal?bal.days:null,overlaps};
    });res.json(result);
  }));
}
