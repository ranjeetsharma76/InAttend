import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { approvalTeamPredicate } from './approvalTeamScope.js';
import { calculateLeaveDays } from '../../domain/leave.js';
import { checkRequestType } from '../../leave-balances.js';
import { getWorkflowRule } from '../../enterprise-ops.js';
import { employeeWeeklyOffByDate } from '../onboarding/siteWeeklyOff.js';
import { isFlagActive } from '../flags/flagsCache.js';
import { registerOnBehalfPunch } from './onBehalfPunch.js';

const fail=(message,status)=>Object.assign(new Error(message),{status});
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const d=new Date(`${v}T00:00:00Z`);return Number.isFinite(+d)&&d.toISOString().slice(0,10)===v},'Invalid date.');

export function registerManagerOnBehalf(app,{db,auth,wrap,audit}) {
  registerOnBehalfPunch(app,{db,auth,wrap,audit});
  app.get('/api/team/on-behalf/options',auth,wrap(async(req,res)=>{
    if(!req.user.roles.includes('manager'))throw fail('Manager access required.',403);
    const leaveTypes=isFlagActive(req.moduleState,'MOD_LEAVE')?await db.scopedTransaction(req.user,q=>q("SELECT id,code,name FROM leave_types WHERE company_id=? AND status='Active' ORDER BY name,id",[req.user.company_id])):[];
    res.json({leaveTypes});
  }));
  app.post('/api/team/requests/on-behalf',auth,wrap(async(req,res)=>{
    if(!req.user.roles.includes('manager'))throw fail('Manager access required.',403);
    if(!['sqlite','mssql'].includes(db.provider))throw fail('On-behalf requests require a verified provider.',409);
    const d=z.object({kind:z.enum(['leave','work_mode']),employeeId:z.string().uuid(),from:date,to:date,reason:z.string().trim().min(3).max(500),leaveTypeId:z.string().uuid().optional(),mode:z.enum(['WFH','OnDuty']).optional()}).strict().parse(req.body);
    if(d.to<d.from)throw fail('End date cannot be before start date.',400);
    if((Date.parse(`${d.to}T00:00:00Z`)-Date.parse(`${d.from}T00:00:00Z`))/86400000>=31)throw fail('Requests can span at most 31 days.',400);
    if(!isFlagActive(req.moduleState,d.kind==='leave'?'MOD_LEAVE':'MOD_ON_DUTY'))throw fail('The requested module is disabled.',403);
    if(d.kind==='leave'&&d.from.slice(0,4)!==d.to.slice(0,4))throw fail('Split leave crossing a calendar year into two requests.',400);
    const id=randomUUID(),c=req.user.company_id,now=new Date().toISOString();
    await db.scopedTransaction(req.user,async q=>{
      // Serialize the period check and write with other SQLite closing operations.
      await q('UPDATE companies SET name=name WHERE id=?',[c]);
      const me=await q("SELECT e.id FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.company_id=? AND a.user_id=? AND e.status='Active'",[c,req.user.id]);
      if(!me.length)throw fail('No active employee is linked to this manager account.',403);
      if(me[0].id===d.employeeId)throw fail('Submit personal requests from My Workspace.',403);
      const scope=await approvalTeamPredicate(q,c,me[0].id,'e.id','e.company_id');
      const employee=await q(`SELECT e.id FROM employees e WHERE e.company_id=? AND e.id=? AND e.status='Active' AND ${scope}`,[c,d.employeeId]);
      if(!employee.length)throw fail('Employee not found in your authorized team.',404);
      const manager=await q('SELECT manager_employee_id FROM reporting_lines WHERE company_id=? AND employee_id=?',[c,d.employeeId]);
      if(!manager.length)throw fail('No reporting manager is assigned.',400);
      const locks=await q("SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation r ON r.company_id=d.company_id AND r.draft_id=d.id WHERE d.company_id=? AND d.period>=? AND d.period<=? AND r.state IN ('Closing','Sealed')",[c,d.from.slice(0,7),d.to.slice(0,7)]);
      if(locks.length)throw fail(`Period ${locks[0].period} is locked.`,409);
      if(d.kind==='work_mode'){
        if(!d.mode)throw fail('Work mode is required.',400);
        const overlap=await q("SELECT id FROM work_mode_requests WHERE company_id=? AND employee_id=? AND status IN ('Pending','Approved') AND start_date<=? AND end_date>=?",[c,d.employeeId,d.to,d.from]);
        if(overlap.length)throw fail('A pending or approved WFH/On-Duty request overlaps these dates.',409);
        await q('INSERT INTO work_mode_requests(id,company_id,employee_id,mode,start_date,end_date,location_note,reason,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[id,c,d.employeeId,d.mode,d.from,d.to,'Submitted by manager',d.reason,'Pending',req.user.id,now]);
      }else{
        const calendars=await q('SELECT weekly_off_days FROM leave_calendars WHERE company_id=?',[c]);
        if(!calendars.length)throw fail('Leave calendar is not configured.',400);
        const holidays=await q('SELECT holiday_date FROM leave_holidays WHERE company_id=? AND holiday_date>=? AND holiday_date<=?',[c,d.from,d.to]);
        const optional=await q("SELECT h.holiday_date,h.category FROM optional_holidays h JOIN holiday_requests r ON r.holiday_id=h.id AND r.company_id=h.company_id WHERE r.company_id=? AND r.employee_id=? AND r.status='Approved' AND h.holiday_date>=? AND h.holiday_date<=?",[c,d.employeeId,d.from,d.to]);
        const config={from:d.from,to:d.to,weeklyOffDays:JSON.parse(calendars[0].weekly_off_days),holidays:[...holidays.map(x=>({date:x.holiday_date,type:'mandatory'})),...optional.map(x=>({date:x.holiday_date,type:x.category,approvedForEmployee:true}))],weeklyOffByDate:await employeeWeeklyOffByDate(q,c,d.employeeId,d.from,d.to)};
        let calc;try{calc=calculateLeaveDays(config)}catch(e){throw fail(e.message,400)}
        if(!calc.leaveDays)throw fail('The selected period contains no leave days.',400);
        const typeId=await checkRequestType(q,req.user,d.employeeId,d.leaveTypeId,calc.leaveDays,d);
        const rule=await getWorkflowRule(q,c,'leave'),requiresL2=rule.enabled&&calc.leaveDays>Number(rule.threshold_value||5)?1:0;
        await q('INSERT INTO leave_requests(id,company_id,employee_id,start_date,end_date,leave_days,reason,calendar_snapshot,status,approval_stage,requires_l2,submitted_by,submitted_at,leave_type_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[id,c,d.employeeId,d.from,d.to,calc.leaveDays,d.reason,JSON.stringify({config,days:calc.days}),'Pending','L1',requiresL2,req.user.id,now,typeId]);
      }
      await audit(q,req.user,`${d.kind}.requested_on_behalf`,id);
    });
    res.status(201).json({id,kind:d.kind,status:'Pending'});
  }));
}
