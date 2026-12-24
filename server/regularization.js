import {paddedDate,rosterDateLookup} from './domain/attendance-days.js';
import {requestScopedDb} from './db-scoped-view.js';
import {approvalTeamPredicate} from './modules/attendance/approvalTeamScope.js';
import {employeeWeeklyOffMatrix} from './modules/onboarding/siteWeeklyOff.js';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {DEFAULT_TIME_ZONE} from './database.js';
import {summarizePunches} from './domain/attendance.js';
import {siteDay,siteLocalDateTime} from './domain/site-time.js';
import {buildReportingTree} from './heatmap.js';
import {evaluateRegularizationPolicy} from './regularization-policy.js';
import {getEffectiveManagerEmployeeIds} from './security-governance.js';
import {neutralizeCsvCell} from '../shared/imports/csvUtils.js';
import {assertOnBehalfPeriodOpen,assertOnBehalfWorkModePeriodOpen} from './modules/attendance/onBehalfPeriodGuard.js';

const fail=(message,status)=>Object.assign(new Error(message),{status});
const isoDate=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const t=new Date(`${v}T00:00:00.000Z`);return Number.isFinite(t.getTime())&&t.toISOString().slice(0,10)===v},'Invalid date.');
const hhmmSchema=z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/,'Use HH:MM 24-hour time.');

export const REGULARIZATION_CATEGORIES=[
  'forgot_punch',
  'biometric_issue',
  'shift_mismatch',
  'early_leave',
  'strike_bandh',
  'company_event',
  'weather_outage',
  'client_visit',
  'plant_remote_visit',
  'training',
  'official_travel',
  'custom'
];

function hhmmToMin(v){
  const [h,m]=v.split(':').map(Number);
  return h*60+m;
}

function enumerateDates(from,to){
  const out=[];
  const cur=new Date(`${from}T00:00:00.000Z`);
  const end=new Date(`${to}T00:00:00.000Z`);
  while(cur.getTime()<=end.getTime()&&out.length<=31){
    out.push(cur.toISOString().slice(0,10));
    cur.setUTCDate(cur.getUTCDate()+1);
  }
  return out;
}

const bulkBodySchema=z.object({
  targetScope:z.enum(['all','site','department','shift_group','selected']).default('all'),
  siteId:z.string().uuid().optional().nullable(),
  departmentId:z.string().uuid().optional().nullable(),
  shiftMasterId:z.string().uuid().optional().nullable(),
  employeeIds:z.array(z.string().uuid()).max(500).optional(),
  anomalyFilter:z.enum(['all','anomalies_only','missing_or_absent','late_or_early']).default('all'),
  durationType:z.enum(['full_day','partial_hours']),
  fromDate:isoDate,
  toDate:isoDate.optional(),
  hoursMode:z.enum(['time_window','credit_hours']).default('time_window'),
  inTime:hhmmSchema.default('09:00'),
  outTime:hhmmSchema.default('18:00'),
  creditHours:z.coerce.number().min(0.5).max(8).default(2),
  skipWeekOffAndHolidays:z.boolean().default(true),
  category:z.enum(REGULARIZATION_CATEGORIES).default('company_event'),
  locationNote:z.string().trim().max(200).optional().default(''),
  reason:z.string().trim().min(3).max(500).optional().default('Bulk regularization')
});

export function registerRegularization(app,{db,auth,wrap,audit}){
  const linked=async(q,user)=>{const rows=await q('SELECT e.id FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status=?',[user.id,user.company_id,'Active']);if(!rows.length)throw fail('No active employee is linked to this account.',403);return rows[0].id};
  const manager=(req,res,next)=>req.user.roles.includes('manager')?next():res.status(403).json({error:'Manager access required.'});

  async function resolveBulkAccess(q,req){
    const c=req.user.company_id;
    const isAdmin=req.user.permissions.includes('attendance.write');
    const siteScope=!isAdmin?(req.user.sitePermissions?.['attendance.write']||[]):null;
    const hasSiteAdmin=Boolean(siteScope&&siteScope.length>0);
    const isManager=req.user.roles.includes('manager');

    if(!isAdmin&&!hasSiteAdmin&&!isManager){
      throw fail('Attendance write or manager access is required for bulk regularization.',403);
    }

    const latestAssignment=db.provider==='mssql'
      ? `SELECT TOP (1) a2.id FROM employee_assignments a2 WHERE a2.company_id=e.company_id AND a2.employee_id=e.id ORDER BY CASE WHEN a2.effective_to IS NULL THEN 0 ELSE 1 END,a2.effective_from DESC,a2.id DESC`
      : `SELECT a2.id FROM employee_assignments a2 WHERE a2.company_id=e.company_id AND a2.employee_id=e.id ORDER BY CASE WHEN a2.effective_to IS NULL THEN 0 ELSE 1 END,a2.effective_from DESC,a2.id DESC LIMIT 1`;
    const activeEmps=await q(
      `SELECT e.id,e.employee_number,e.display_name,e.default_shift_master_id,
              a.site_id,s.name AS site_name,s.time_zone AS site_time_zone,
              a.department_id,dp.name AS department_name
       FROM employees e
       LEFT JOIN employee_assignments a ON a.id=(${latestAssignment})
       LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=e.company_id
       LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=e.company_id
       WHERE e.company_id=? AND e.status='Active'
       ORDER BY e.display_name ASC,e.employee_number ASC`,
      [c]
    );

    let scopedEmployees=activeEmps;
    let roleLabel='admin';
    if(isAdmin){
      roleLabel='admin';
    }else if(hasSiteAdmin){
      roleLabel='site_admin';
      const allowedSites=new Set(siteScope);
      scopedEmployees=activeEmps.filter(e=>e.site_id&&allowedSites.has(e.site_id));
    }else{
      roleLabel='manager';
      const myEmpId=await linked(q,req.user);
      const mgrIds=await getEffectiveManagerEmployeeIds(q,c,myEmpId);
      const lines=await q('SELECT employee_id,manager_employee_id FROM reporting_lines WHERE company_id=?',[c]);
      const tree=buildReportingTree(lines,mgrIds,4);
      scopedEmployees=activeEmps.filter(e=>tree.nodeById.has(e.id));
    }

    const siteMap=new Map();
    const deptMap=new Map();
    for(const e of scopedEmployees){
      if(e.site_id&&e.site_name&&!siteMap.has(e.site_id))siteMap.set(e.site_id,{id:e.site_id,name:e.site_name,timeZone:e.site_time_zone||DEFAULT_TIME_ZONE});
      if(e.department_id&&e.department_name&&!deptMap.has(e.department_id))deptMap.set(e.department_id,{id:e.department_id,name:e.department_name});
    }

    const shiftGroups=await q(
      "SELECT id,code,name,start_time AS startTime,end_time AS endTime,overnight,grace_minutes AS graceMinutes FROM shift_masters WHERE company_id=? AND status='Active' ORDER BY name ASC",
      [c]
    );

    if(isAdmin){
      const allSites=await q("SELECT id,name,time_zone AS timeZone FROM sites WHERE company_id=? AND status='Active' ORDER BY name",[c]);
      const allDepts=await q("SELECT id,name FROM org_masters WHERE company_id=? AND kind='department' AND status='Active' ORDER BY name",[c]);
      for(const s of allSites)if(!siteMap.has(s.id))siteMap.set(s.id,s);
      for(const d of allDepts)if(!deptMap.has(d.id))deptMap.set(d.id,d);
    }

    return {
      roleLabel,
      employees:scopedEmployees,
      sites:[...siteMap.values()].sort((a,b)=>a.name.localeCompare(b.name)),
      departments:[...deptMap.values()].sort((a,b)=>a.name.localeCompare(b.name)),
      shiftGroups
    };
  }

  async function createApprovedRegularizationPunches(q,companyId,x,{checkOnly=false}={}){
    const now=new Date().toISOString();
    const existingIn=await q('SELECT id FROM punches WHERE company_id=? AND employee_id=? AND occurred_at=? AND direction=?',[companyId,x.employee_id,x.occurred_at,x.direction]);
    if(existingIn.length)throw fail('An identical punch already exists.',409);
    const isPaired=(x.request_mode==='full_day'||x.request_mode==='partial_hours')&&Boolean(x.pair_out_at);
    let pairOutPunchId=null;
    if(isPaired){
      const existingOut=await q('SELECT id FROM punches WHERE company_id=? AND employee_id=? AND occurred_at=? AND direction=?',[companyId,x.employee_id,x.pair_out_at,'OUT']);
      if(existingOut.length)throw fail('An identical OUT punch already exists.',409);
    }
    if(checkOnly)return;
    const punchId=randomUUID();
    await q('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',[punchId,companyId,x.employee_id,x.occurred_at,x.direction,'Regularization',now]);
    if(isPaired){
      pairOutPunchId=randomUUID();
      await q('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',[pairOutPunchId,companyId,x.employee_id,x.pair_out_at,'OUT','Regularization',now]);
    }
    return {punchId,pairOutPunchId};
  }

  // Attendance regularization requests (supports single missed punch, full-day IN+OUT, and partial-hours with policy engine auto-approval)
  app.get('/api/self/regularizations',auth,wrap(async(req,res)=>{
    const id=await linked(requestScopedDb(db,req.user).query,req.user);
    res.json(await requestScopedDb(db,req.user).query(
      'SELECT id,occurred_at,direction,request_mode,pair_out_at,category,location_note,reason,status,decision_reason,submitted_at,auto_approved,rule_matched,policy_id FROM regularization_requests WHERE company_id=? AND employee_id=? ORDER BY submitted_at DESC LIMIT 100',
      [req.user.company_id,id]
    ));
  }));

  app.post('/api/self/regularizations',auth,wrap(async(req,res)=>{
    const d=z.object({
      requestMode:z.enum(['single','full_day','partial_hours']).default('single'),
      occurredAt:z.string().datetime({offset:true}),
      outOccurredAt:z.string().datetime({offset:true}).optional().nullable(),
      direction:z.enum(['IN','OUT']).default('IN'),
      category:z.enum(REGULARIZATION_CATEGORIES).default('forgot_punch'),
      locationNote:z.string().trim().max(200).optional().default(''),
      reason:z.string().trim().min(1).max(500)
    }).parse(req.body);
    const inTime=new Date(d.occurredAt);
    if(inTime.getTime()>Date.now())throw fail('The proposed punch time cannot be in the future.',400);
    let outTime=null;
    const isPaired=d.requestMode==='full_day'||d.requestMode==='partial_hours';
    const effectiveDirection=isPaired?'IN':d.direction;
    if(isPaired){
      if(!d.outOccurredAt)throw fail('Paired attendance regularization requires both IN and OUT times.',400);
      outTime=new Date(d.outOccurredAt);
      if(outTime.getTime()>Date.now())throw fail('The proposed OUT time cannot be in the future.',400);
      if(outTime.getTime()<=inTime.getTime())throw fail('OUT time must be after IN time.',400);
      if(outTime.getTime()-inTime.getTime()>24*3600000)throw fail('Regularization span cannot exceed 24 hours.',400);
    }

    const id=randomUUID();
    let outcome={id,status:'Pending',autoApproved:false,ruleMatched:'standard_no_policy',decisionReason:null};

    await db.scopedTransaction(req.user,async q=>{
      const c=req.user.company_id;
      const employee=await linked(q,req.user);
      const mgr=await q('SELECT manager_employee_id FROM reporting_lines WHERE company_id=? AND employee_id=?',[c,employee]);
      if(!mgr.length)throw fail('No reporting manager is assigned.',400);

      // Serialize with reconciliation so auto-approval cannot race a period close.
      await q('UPDATE companies SET name=name WHERE id=?',[c]);
      await assertOnBehalfPeriodOpen(q,c,{
        employee_id:employee,occurred_at:inTime.toISOString(),pair_out_at:outTime?.toISOString()
      });
      const evalRes=await evaluateRegularizationPolicy(q,c,employee,{
        occurredAt:inTime.toISOString(),
        outOccurredAt:outTime?outTime.toISOString():null,
        direction:effectiveDirection,
        requestMode:d.requestMode,
        category:d.category,
        locationNote:d.locationNote
      });
      if(!evalRes.allowed){
        throw fail(evalRes.reason||'Request is outside company regularization policy window.',evalRes.statusCode||409);
      }

      const now=new Date().toISOString();
      const inIso=inTime.toISOString();
      const outIso=outTime?outTime.toISOString():null;

      if(evalRes.autoApprove){
        const created=await createApprovedRegularizationPunches(q,c,{
          employee_id:employee,
          occurred_at:inIso,
          direction:effectiveDirection,
          request_mode:d.requestMode,
          pair_out_at:outIso
        });
        await q(
          `INSERT INTO regularization_requests(
            id,company_id,employee_id,occurred_at,direction,request_mode,pair_out_at,
            category,location_note,reason,status,submitted_by,submitted_at,
            decided_by,decided_at,decision_reason,punch_id,pair_out_punch_id,
            auto_approved,policy_id,rule_matched
          ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            id,c,employee,inIso,effectiveDirection,d.requestMode,outIso,
            d.category,d.locationNote||null,d.reason,'Approved',req.user.id,now,
            'policy-engine',now,evalRes.decisionReason,created.punchId,created.pairOutPunchId,
            1,evalRes.policyId,evalRes.ruleMatched
          ]
        );
        await audit(q,req.user,'regularization.auto_approved',`${id}:${evalRes.ruleMatched}`);
        outcome={
          id,
          status:'Approved',
          autoApproved:true,
          ruleMatched:evalRes.ruleMatched,
          decisionReason:evalRes.decisionReason
        };
      }else{
        await q(
          `INSERT INTO regularization_requests(
            id,company_id,employee_id,occurred_at,direction,request_mode,pair_out_at,
            category,location_note,reason,status,submitted_by,submitted_at,
            auto_approved,policy_id,rule_matched
          ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            id,c,employee,inIso,effectiveDirection,d.requestMode,outIso,
            d.category,d.locationNote||null,d.reason,'Pending',req.user.id,now,
            0,evalRes.policyId||null,evalRes.ruleMatched||null
          ]
        );
        await audit(q,req.user,'regularization.requested',id);
        outcome={
          id,
          status:'Pending',
          autoApproved:false,
          ruleMatched:evalRes.ruleMatched||'standard_no_policy',
          decisionReason:evalRes.decisionReason||null
        };
      }
    });
    res.status(201).json(outcome);
  }));

  app.get('/api/regularizations/bulk-context',auth,wrap(async(req,res)=>{
    const ctx=await db.scopedTransaction(req.user,q=>resolveBulkAccess(q,req));
    res.json({
      roleScope:ctx.roleLabel,
      employees:ctx.employees.map(e=>({
        id:e.id,
        employeeNumber:e.employee_number,
        displayName:e.display_name,
        siteId:e.site_id||null,
        siteName:e.site_name||null,
        departmentId:e.department_id||null,
        departmentName:e.department_name||null,
        defaultShiftMasterId:e.default_shift_master_id||null
      })),
      sites:ctx.sites,
      departments:ctx.departments,
      shiftGroups:ctx.shiftGroups
    });
  }));

  async function runBulkPlan(q,req,d,{applyChanges}){
    const endDate=d.toDate||d.fromDate;
    if(endDate<d.fromDate)throw fail('End date cannot be before start date.',400);
    const dates=enumerateDates(d.fromDate,endDate);
    if(dates.length>14)throw fail('Bulk regularization can span at most 14 calendar days per batch.',400);

    const maxAllowedDate=new Date(Date.now()+14*3600000).toISOString().slice(0,10);
    if(endDate>maxAllowedDate)throw fail('Bulk regularization can only be applied to past dates or today.',400);

    if(d.durationType==='full_day'||d.hoursMode==='time_window'){
      if(hhmmToMin(d.outTime)<=hhmmToMin(d.inTime)){
        throw fail('End time (OUT) must be after start time (IN).',400);
      }
      if(d.durationType==='partial_hours'&&(hhmmToMin(d.outTime)-hhmmToMin(d.inTime))>12*60){
        throw fail('Partial-hours regularization window cannot exceed 12 hours. Use Full Day instead.',400);
      }
    }

    const creditMinutes=Math.round(d.creditHours*60);
    const batchId=randomUUID();
    const now=new Date().toISOString();
    const c=req.user.company_id;
    const ctx=await resolveBulkAccess(q,req);

    const minDate=dates[0],maxDate=dates[dates.length-1];
    let targets=ctx.employees;
    let rosterRowsForScope=[];

    if(d.targetScope==='site'){
      if(!d.siteId)throw fail('Select a site to apply site-wide regularization.',400);
      targets=targets.filter(e=>e.site_id===d.siteId);
    }else if(d.targetScope==='department'){
      if(!d.departmentId)throw fail('Select a department to apply department-wide regularization.',400);
      targets=targets.filter(e=>e.department_id===d.departmentId);
    }else if(d.targetScope==='shift_group'){
      if(!d.shiftMasterId)throw fail('Select a shift group to apply shift-wide regularization.',400);
      if(targets.length){
        const marks=targets.map(()=>'?').join(',');
        rosterRowsForScope=await q(
          `SELECT employee_id,shift_date,shift_start,shift_end,grace_minutes,shift_master_id
           FROM active_shift_rosters
           WHERE company_id=? AND employee_id IN (${marks}) AND shift_date>=? AND shift_date<=?`,
          [c,...targets.map(t=>t.id),minDate,maxDate]
        );
      }
      const hasShiftRoster=new Set(rosterRowsForScope.filter(r=>r.shift_master_id===d.shiftMasterId).map(r=>r.employee_id));
      targets=targets.filter(e=>hasShiftRoster.has(e.id)||e.default_shift_master_id===d.shiftMasterId);
    }else if(d.targetScope==='selected'){
      const wanted=new Set(d.employeeIds||[]);
      if(!wanted.size)throw fail('Select at least one employee.',400);
      targets=targets.filter(e=>wanted.has(e.id));
      if(targets.length!==wanted.size){
        throw fail('One or more selected employees are inactive or outside your authorized scope.',403);
      }
    }

    if(!targets.length){
      if(applyChanges)throw fail('No active employees match the selected scope.',400);
      return {
        batchId:null,
        targetEmployeesCount:0,
        appliedCount:0,
        skippedCount:0,
        totalEmployeeDays:0,
        anomalyBreakdown:{absent:0,missingPunch:0,late:0,earlyExit:0},
        appliedSample:[],
        skipped:[]
      };
    }

    if(applyChanges){
      const periods=[...new Set(dates.map(dt=>dt.slice(0,7)))];
      const sealed=await q(
        `SELECT d.period FROM payroll_period_drafts d
         JOIN payroll_reconciliation p ON p.draft_id=d.id AND p.company_id=d.company_id AND p.state='Sealed'
         WHERE d.company_id=? AND d.period IN (${periods.map(()=>'?').join(',')}) LIMIT 1`,
        [c,...periods]
      );
      if(sealed.length){
        throw fail(`Payroll period ${sealed[0].period} is sealed. Submit a Next-Period Arrear Adjustment or formally reopen the period first.`,409);
      }
    }

    const empIds=targets.map(t=>t.id);
    const empMarks=empIds.map(()=>'?').join(',');
    const bufStart=new Date(`${minDate}T00:00:00.000Z`);bufStart.setUTCDate(bufStart.getUTCDate()-2);
    const bufEnd=new Date(`${maxDate}T23:59:59.999Z`);bufEnd.setUTCDate(bufEnd.getUTCDate()+2);

    const calRows=await q('SELECT weekly_off_days FROM leave_calendars WHERE company_id=?',[c]);
    const holidayRows=await q('SELECT holiday_date,name FROM leave_holidays WHERE company_id=? AND holiday_date>=? AND holiday_date<=?',[c,d.fromDate,endDate]);
    const leaveRows=await q(`SELECT employee_id,start_date,end_date FROM leave_requests WHERE company_id=? AND employee_id IN (${empMarks}) AND status='Approved' AND start_date<=? AND end_date>=?`,[c,...empIds,maxDate,minDate]);
    const existingPunches=await q(`SELECT id,employee_id,occurred_at,direction,source FROM punches WHERE company_id=? AND employee_id IN (${empMarks}) AND occurred_at>=? AND occurred_at<=? ORDER BY occurred_at ASC,id ASC`,[c,...empIds,bufStart.toISOString(),bufEnd.toISOString()]);
    const existingAssigns=await q(`SELECT employee_id,a.site_id,s.time_zone,a.effective_from,a.effective_to FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id WHERE a.company_id=? AND a.employee_id IN (${empMarks}) AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) ORDER BY a.effective_from DESC`,[c,...empIds,maxDate,minDate]);
    const tzHistory=await q('SELECT site_id,effective_from,time_zone FROM site_time_zones WHERE company_id=? ORDER BY effective_from DESC',[c]);
    const rosterRows=await q(`SELECT employee_id,shift_date,shift_start,shift_end,grace_minutes,shift_master_id,status,capture_start,capture_end FROM active_shift_rosters WHERE company_id=? AND employee_id IN (${empMarks}) AND shift_date>=? AND shift_date<=?`,[c,...empIds,paddedDate(minDate,-2),paddedDate(maxDate,2)]);
    const rosterDate=rosterDateLookup(rosterRows);

    const rawWo=String(calRows[0]?.weekly_off_days||'0,6').trim();
    const weeklyOffs=new Set(rawWo.startsWith('[')?JSON.parse(rawWo):rawWo.split(',').filter(Boolean).map(Number));
    const offMatrix=await employeeWeeklyOffMatrix(q,c,empIds,minDate,maxDate);
    const holidaySet=new Set(holidayRows.map(h=>h.holiday_date));
    const shiftMasterMap=new Map(ctx.shiftGroups.map(sg=>[sg.id,sg]));

    const punchesByEmp=new Map();
    for(const p of existingPunches){
      if(!punchesByEmp.has(p.employee_id))punchesByEmp.set(p.employee_id,[]);
      punchesByEmp.get(p.employee_id).push(p);
    }
    const rosterByEmpDate=new Map();
    for(const r of rosterRows){
      rosterByEmpDate.set(`${r.employee_id}|${r.shift_date}`,r);
    }

    const resolveEmpZone=(emp,date)=>{
      const asg=existingAssigns.find(a=>a.employee_id===emp.id&&a.effective_from<=date&&(!a.effective_to||a.effective_to>=date));
      const sId=asg?.site_id||emp.site_id;
      if(sId){
        const zHist=tzHistory.find(z=>z.site_id===sId&&z.effective_from<=date);
        if(zHist?.time_zone)return zHist.time_zone;
      }
      return asg?.time_zone||emp.site_time_zone||DEFAULT_TIME_ZONE;
    };

    const resolveShiftBounds=(emp,date,tz,roster)=>{
      if(roster){
        return {
          startMs:Date.parse(roster.shift_start),
          endMs:Date.parse(roster.shift_end),
          graceMin:Number(roster.grace_minutes||0)
        };
      }
      const sm=emp.default_shift_master_id?shiftMasterMap.get(emp.default_shift_master_id):null;
      const startTime=sm?.startTime||'09:00';
      const endTime=sm?.endTime||'18:00';
      const startMs=Date.parse(siteLocalDateTime(date,startTime,tz));
      let endMs=Date.parse(siteLocalDateTime(date,endTime,tz));
      if(sm?.overnight||endMs<=startMs)endMs+=86400000;
      return {startMs,endMs,graceMin:Number(sm?.graceMinutes??15)};
    };

    let appliedCount=0;
    const skipped=[];
    const appliedSample=[];
    const anomalyBreakdown={absent:0,missingPunch:0,late:0,earlyExit:0};

    for(const date of dates){
      const dow=new Date(`${date}T00:00:00.000Z`).getUTCDay();
      for(const emp of targets){
        const isWeeklyOff=(offMatrix[emp.id]?.[date]||[...weeklyOffs]).includes(dow);
        if(d.skipWeekOffAndHolidays&&(holidaySet.has(date)||isWeeklyOff)){skipped.push({date,employeeId:emp.id,employeeName:emp.display_name,reason:holidaySet.has(date)?'Company holiday':'Weekly off'});continue;}
        const roster=rosterByEmpDate.get(`${emp.id}|${date}`)||null;
        if(d.targetScope==='shift_group'){
          const effShiftId=roster?roster.shift_master_id:emp.default_shift_master_id;
          if(effShiftId!==d.shiftMasterId){
            skipped.push({date,employeeId:emp.id,employeeName:emp.display_name,reason:'Assigned to a different shift on this date'});
            continue;
          }
        }

        const onLeave=leaveRows.some(l=>l.employee_id===emp.id&&l.start_date<=date&&l.end_date>=date);
        if(onLeave){
          skipped.push({date,employeeId:emp.id,employeeName:emp.display_name,reason:'On approved leave'});
          continue;
        }

        const tz=resolveEmpZone(emp,date);
        const win=siteDay(date,tz);
        const winEndMs=Math.max(Date.parse(win.to),roster?.status==='Published'?Date.parse(roster.capture_end):0);
        const empAllPunches=punchesByEmp.get(emp.id)||[];
        const dayPunches=empAllPunches.filter(p=>{
          const assigned=rosterDate(emp.id,p.occurred_at);
          return assigned?assigned===date:p.occurred_at>=win.from&&p.occurred_at<win.to;
        });
        const daySummary=summarizePunches(dayPunches);
        const lastPunch=dayPunches.length?dayPunches[dayPunches.length-1]:null;
        const isOpenIn=lastPunch?.direction==='IN';
        const shiftBounds=resolveShiftBounds(emp,date,tz,roster);

        const isAbsent=dayPunches.length===0&&!holidaySet.has(date)&&!isWeeklyOff;
        const isMissingPunch=dayPunches.length>0&&(isOpenIn||daySummary.exceptions.length>0);
        const isLate=dayPunches.length>0&&Date.parse(dayPunches[0].occurred_at)>shiftBounds.startMs+shiftBounds.graceMin*60000;
        const isEarlyExit=dayPunches.length>0&&!isOpenIn&&Date.parse(lastPunch.occurred_at)<shiftBounds.endMs-5*60000;

        if(isAbsent)anomalyBreakdown.absent++;
        if(isMissingPunch)anomalyBreakdown.missingPunch++;
        if(isLate)anomalyBreakdown.late++;
        if(isEarlyExit)anomalyBreakdown.earlyExit++;

        if(d.anomalyFilter==='anomalies_only'&&!(isAbsent||isMissingPunch||isLate||isEarlyExit)){
          skipped.push({date,employeeId:emp.id,employeeName:emp.display_name,reason:'No attendance anomaly'});
          continue;
        }
        if(d.anomalyFilter==='missing_or_absent'&&!(isAbsent||isMissingPunch)){
          skipped.push({date,employeeId:emp.id,employeeName:emp.display_name,reason:'No missing punch or absence'});
          continue;
        }
        if(d.anomalyFilter==='late_or_early'&&!(isLate||isEarlyExit)){
          skipped.push({date,employeeId:emp.id,employeeName:emp.display_name,reason:'No late arrival or early exit'});
          continue;
        }

        let insertInIso=null;
        let insertOutIso=null;
        let regDirection='IN';
        let regMode=d.durationType==='full_day'?'full_day':'partial_hours';
        let actionDetail='';

        if(d.durationType==='full_day'){
          const targetInIso=siteLocalDateTime(date,d.inTime,tz);
          const targetOutIso=siteLocalDateTime(date,d.outTime,tz);
          const targetSpanMin=Math.round((Date.parse(targetOutIso)-Date.parse(targetInIso))/60000);

          if(dayPunches.length===0){
            insertInIso=targetInIso;
            insertOutIso=targetOutIso;
            actionDetail=`Full day ${d.inTime}–${d.outTime}`;
          }else if(isOpenIn){
            const lastInMs=Date.parse(lastPunch.occurred_at);
            const targetOutMs=Date.parse(targetOutIso);
            if(targetOutMs<=lastInMs+60000){
              skipped.push({date,employeeId:emp.id,employeeName:emp.display_name,reason:'Open IN punch extends past shift end'});
              continue;
            }
            insertInIso=targetOutIso;
            regDirection='OUT';
            regMode='single';
            actionDetail=`Closed open IN at ${d.outTime}`;
          }else if(daySummary.workedMinutes>=Math.max(60,targetSpanMin*0.9)){
            skipped.push({date,employeeId:emp.id,employeeName:emp.display_name,reason:'Already has full shift attendance'});
            continue;
          }else{
            const effStartMs=Math.max(Date.parse(targetInIso),Date.parse(lastPunch.occurred_at)+1000);
            const effEndMs=Date.parse(targetOutIso);
            if(effEndMs<=effStartMs+60000){
              skipped.push({date,employeeId:emp.id,employeeName:emp.display_name,reason:'Existing punches cover shift end'});
              continue;
            }
            insertInIso=new Date(effStartMs).toISOString();
            insertOutIso=targetOutIso;
            actionDetail=`Topped up to ${d.outTime}`;
          }
        }else if(d.hoursMode==='time_window'){
          const winInIso=siteLocalDateTime(date,d.inTime,tz);
          const winOutIso=siteLocalDateTime(date,d.outTime,tz);
          const winInMs=Date.parse(winInIso);
          const winOutMs=Date.parse(winOutIso);

          if(dayPunches.length===0){
            insertInIso=winInIso;
            insertOutIso=winOutIso;
            actionDetail=`Window ${d.inTime}–${d.outTime}`;
          }else if(isOpenIn){
            const lastInMs=Date.parse(lastPunch.occurred_at);
            if(winOutMs<=lastInMs+60000){
              skipped.push({date,employeeId:emp.id,employeeName:emp.display_name,reason:'Existing IN punch is after regularized end time'});
              continue;
            }
            insertInIso=winOutIso;
            regDirection='OUT';
            regMode='partial_hours';
            actionDetail=`Early/event exit closed at ${d.outTime}`;
          }else{
            const lastOutMs=Date.parse(lastPunch.occurred_at);
            const effStartMs=Math.max(winInMs,lastOutMs+1000);
            if(winOutMs<=effStartMs+60000){
              skipped.push({date,employeeId:emp.id,employeeName:emp.display_name,reason:'Already worked through regularized window'});
              continue;
            }
            insertInIso=new Date(effStartMs).toISOString();
            insertOutIso=winOutIso;
            const minsAdded=Math.round((winOutMs-effStartMs)/60000);
            actionDetail=`+${Math.floor(minsAdded/60)}h ${minsAdded%60}m until ${d.outTime}`;
          }
        }else{
          if(dayPunches.length===0){
            const baseStartMs=Date.parse(siteLocalDateTime(date,'09:00',tz));
            const endMs=Math.min(winEndMs-1000,baseStartMs+creditMinutes*60000);
            insertInIso=new Date(baseStartMs).toISOString();
            insertOutIso=new Date(endMs).toISOString();
            actionDetail=`+${d.creditHours}h credited (from 09:00)`;
          }else if(isOpenIn){
            const lastInMs=Date.parse(lastPunch.occurred_at);
            const endMs=Math.min(winEndMs-1000,lastInMs+creditMinutes*60000);
            if(endMs<=lastInMs+60000){
              skipped.push({date,employeeId:emp.id,employeeName:emp.display_name,reason:'No room left in site day to close punch'});
              continue;
            }
            insertInIso=new Date(endMs).toISOString();
            regDirection='OUT';
            regMode='partial_hours';
            actionDetail=`Closed open punch (+${d.creditHours}h)`;
          }else{
            const lastOutMs=Date.parse(lastPunch.occurred_at);
            const startMs=lastOutMs+1000;
            const endMs=Math.min(winEndMs-1000,startMs+creditMinutes*60000);
            if(endMs<=startMs+60000){
              skipped.push({date,employeeId:emp.id,employeeName:emp.display_name,reason:'Site day window fully elapsed'});
              continue;
            }
            insertInIso=new Date(startMs).toISOString();
            insertOutIso=new Date(endMs).toISOString();
            actionDetail=`+${d.creditHours}h added`;
          }
        }

        if(applyChanges){
          let punchId=null;
          let pairOutPunchId=null;
          if(insertOutIso){
            punchId=randomUUID();
            pairOutPunchId=randomUUID();
            await q('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',[punchId,c,emp.id,insertInIso,'IN','Regularization',now]);
            await q('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',[pairOutPunchId,c,emp.id,insertOutIso,'OUT','Regularization',now]);
            empAllPunches.push({id:punchId,employee_id:emp.id,occurred_at:insertInIso,direction:'IN',source:'Regularization'});
            empAllPunches.push({id:pairOutPunchId,employee_id:emp.id,occurred_at:insertOutIso,direction:'OUT',source:'Regularization'});
          }else if(insertInIso){
            punchId=randomUUID();
            await q('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',[punchId,c,emp.id,insertInIso,regDirection,'Regularization',now]);
            empAllPunches.push({id:punchId,employee_id:emp.id,occurred_at:insertInIso,direction:regDirection,source:'Regularization'});
          }

          const regId=randomUUID();
          const decisionNote=`Bulk ${d.durationType==='full_day'?'Full-Day':'Partial-Hours'} Regularization (${actionDetail})`;
          await q(
            `INSERT INTO regularization_requests(id,company_id,employee_id,occurred_at,direction,request_mode,pair_out_at,category,location_note,reason,status,submitted_by,submitted_at,decided_by,decided_at,decision_reason,punch_id,pair_out_punch_id,auto_approved,rule_matched)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [
              regId,c,emp.id,insertInIso,regDirection,regMode,insertOutIso,
              d.category,d.locationNote||null,d.reason,'Approved',
              req.user.id,now,req.user.id,now,decisionNote,punchId,pairOutPunchId,
              0,d.anomalyFilter==='all'?'bulk_admin':`bulk_${d.anomalyFilter}`
            ]
          );
        }

        appliedCount++;
        if(appliedSample.length<8){
          appliedSample.push({date,employeeId:emp.id,employeeName:emp.display_name,detail:actionDetail});
        }
      }
    }

    if(applyChanges){
      await audit(q,req.user,'regularization.bulk_applied',`${batchId}:scope=${d.targetScope}:type=${d.durationType}:cat=${d.category}:filter=${d.anomalyFilter}:applied=${appliedCount}:skipped=${skipped.length}`);
    }

    return {
      batchId:applyChanges?batchId:null,
      targetEmployeesCount:targets.length,
      appliedCount,
      skippedCount:skipped.length,
      totalEmployeeDays:dates.length*targets.length,
      anomalyBreakdown,
      appliedSample,
      skipped:skipped.slice(0,25)
    };
  }

  app.post('/api/regularizations/bulk-preview',auth,wrap(async(req,res)=>{
    const d=bulkBodySchema.parse(req.body);
    const out=await db.scopedTransaction(req.user,q=>runBulkPlan(q,req,d,{applyChanges:false}));
    res.json(out);
  }));

  app.post('/api/regularizations/bulk-apply',auth,wrap(async(req,res)=>{
    const d=bulkBodySchema.extend({reason:z.string().trim().min(3).max(500)}).parse(req.body);
    let summary;
    await db.scopedTransaction(req.user,async q=>{
      summary=await runBulkPlan(q,req,d,{applyChanges:true});
    });
    res.status(201).json(summary);
  }));

  const approvalPage=z.object({page:z.coerce.number().int().min(1).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(25),status:z.enum(['All','Pending','Approved','Rejected']).default('Pending'),export:z.enum(['true','false']).default('false')});
  for(const kind of ['regularizations','work-modes'])app.get(`/api/team/${kind}/paged`,auth,manager,wrap(async(req,res)=>{
    const d=approvalPage.parse(req.query),alias=kind==='regularizations'?'x':'w';
    const result=await db.scopedTransaction(req.user,async q=>{
    const me=await linked(q,req.user),scope=await approvalTeamPredicate(q,req.user.company_id,me,`${alias}.employee_id`,`${alias}.company_id`);
    const table=kind==='regularizations'?'regularization_requests':'work_mode_requests';
    const fields=kind==='regularizations'?'x.id,x.employee_id,e.display_name,x.occurred_at,x.direction,x.request_mode,x.pair_out_at,x.category,x.location_note,x.reason,x.status,x.submitted_at,x.decision_reason,x.auto_approved,x.rule_matched':'w.id,w.employee_id,e.display_name,e.employee_number,w.mode,w.start_date,w.end_date,w.location_note,w.reason,w.status,w.submitted_at,w.decided_at,w.decision_reason';
    const args=[req.user.company_id],status=d.status==='All'?'':` AND ${alias}.status=?`;if(status)args.push(d.status);
    const from=`FROM ${table} ${alias} JOIN employees e ON e.id=${alias}.employee_id AND e.company_id=${alias}.company_id WHERE ${alias}.company_id=? AND ${scope} AND e.status='Active'${status}`;
    const total=Number((await q(`SELECT COUNT(*) AS n ${from}`,args))[0].n),fetchPage=(size,offset)=>q(`SELECT ${fields} ${from} ORDER BY ${alias}.submitted_at DESC,${alias}.id DESC LIMIT ? OFFSET ?`,[...args,size,offset]);
    if(d.export==='true'){
      if(total>10000)throw fail('Approval export is too large; narrow the filters.',422);
      const rows=[kind==='regularizations'?['Employee','Date & Time','Direction','Mode','Category','Location','Reason','Status','Decision Note']:['Employee','Code','Type','Start Date','End Date','Location','Reason','Status','Decision Note']];
      for(let offset=0;offset<total;offset+=100){for(const row of await fetchPage(100,offset))rows.push(kind==='regularizations'?[row.display_name,row.occurred_at,row.direction,row.request_mode,row.category,row.location_note,row.reason,row.status,row.decision_reason]:[row.display_name,row.employee_number,row.mode,row.start_date,row.end_date,row.location_note,row.reason,row.status,row.decision_reason]);}
      return {csv:rows.map(row=>row.map(neutralizeCsvCell).join(',')).join('\r\n')+'\r\n'};
    }
    const items=await fetchPage(d.pageSize,(d.page-1)*d.pageSize);
    return {items,total,page:d.page,pageSize:d.pageSize,totalPages:Math.ceil(total/d.pageSize),hasMore:d.page*d.pageSize<total};
    });
    if('csv' in result)return res.type('text/csv').attachment(`${kind}-approvals.csv`).send(result.csv);
    res.json(result);
  }));
  app.get('/api/team/regularizations',auth,manager,wrap(async(req,res)=>{
    const rows=await db.scopedTransaction(req.user,async q=>{
    const id=await linked(q,req.user);
    const scope=await approvalTeamPredicate(q,req.user.company_id,id,'x.employee_id','x.company_id');
    return q(
      `SELECT x.id,x.employee_id,e.display_name,x.occurred_at,x.direction,x.request_mode,x.pair_out_at,x.category,x.location_note,x.reason,x.status,x.submitted_at,x.decision_reason,x.auto_approved,x.rule_matched FROM regularization_requests x JOIN employees e ON e.id=x.employee_id AND e.company_id=x.company_id WHERE x.company_id=? AND ${scope} ORDER BY x.submitted_at DESC LIMIT 100`,
      [req.user.company_id]
    );});res.json(rows);
  }));

  app.post('/api/team/regularizations/:id/decision',auth,manager,wrap(async(req,res)=>{
    const d=z.object({decision:z.enum(['Approved','Rejected']),reason:z.string().trim().min(1).max(500)}).parse(req.body);
    await db.scopedTransaction(req.user,async q=>{
      const me=await linked(q,req.user);
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      const scope=await approvalTeamPredicate(q,req.user.company_id,me,'x.employee_id','x.company_id');
      const rows=await q(`SELECT x.* FROM regularization_requests x WHERE x.id=? AND x.company_id=? AND ${scope}`,[req.params.id,req.user.company_id]);
      if(!rows.length)throw fail('Request not found.',404);
      const x=rows[0];
      if(x.employee_id===me||x.submitted_by===req.user.id)throw fail('You cannot decide your own request.',403);
      if(x.status!=='Pending')throw fail('Request has already been decided.',409);
      let punch=null,pairOutPunch=null;
      if(d.decision==='Approved'){
        await assertOnBehalfPeriodOpen(q,req.user.company_id,x);
        const created=await createApprovedRegularizationPunches(q,req.user.company_id,x);
        punch=created.punchId;pairOutPunch=created.pairOutPunchId;
      }
      await q('UPDATE regularization_requests SET status=?,decided_by=?,decided_at=?,decision_reason=?,punch_id=?,pair_out_punch_id=? WHERE id=? AND company_id=?',[d.decision,req.user.id,new Date().toISOString(),d.reason,punch,pairOutPunch,x.id,req.user.company_id]);
      await audit(q,req.user,'regularization.'+d.decision.toLowerCase(),x.id);
    });
    res.status(204).end();
  }));

  // WFH & On-Duty requests (employee self-service + manager approval)
  app.get('/api/self/work-modes',auth,wrap(async(req,res)=>{
    const id=await linked(requestScopedDb(db,req.user).query,req.user);
    res.json(await requestScopedDb(db,req.user).query('SELECT id,mode,start_date,end_date,location_note,reason,status,decision_reason,submitted_at,decided_at FROM work_mode_requests WHERE company_id=? AND employee_id=? ORDER BY submitted_at DESC LIMIT 100',[req.user.company_id,id]));
  }));
  app.post('/api/self/work-modes',auth,wrap(async(req,res)=>{
    const d=z.object({
      mode:z.enum(['WFH','OnDuty']),
      startDate:isoDate,
      endDate:isoDate,
      locationNote:z.string().trim().max(200).optional().default(''),
      reason:z.string().trim().min(1).max(500)
    }).parse(req.body);
    if(d.endDate<d.startDate)throw fail('End date cannot be before start date.',400);
    const spanDays=Math.round((Date.parse(`${d.endDate}T00:00:00Z`)-Date.parse(`${d.startDate}T00:00:00Z`))/86400000)+1;
    if(spanDays>31)throw fail('Requests can span at most 31 days at a time.',400);
    const id=randomUUID();
    await db.scopedTransaction(req.user,async q=>{
      const employee=await linked(q,req.user);
      // Serialize overlap checks with other submissions and decisions for this company.
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      const mgr=await q('SELECT manager_employee_id FROM reporting_lines WHERE company_id=? AND employee_id=?',[req.user.company_id,employee]);
      if(!mgr.length)throw fail('No reporting manager is assigned.',400);
      const overlap=await q("SELECT id FROM work_mode_requests WHERE company_id=? AND employee_id=? AND status IN ('Pending','Approved') AND start_date<=? AND end_date>=?",[req.user.company_id,employee,d.endDate,d.startDate]);
      if(overlap.length)throw fail('A pending or approved WFH/On-Duty request already overlaps these dates.',409);
      await q('INSERT INTO work_mode_requests(id,company_id,employee_id,mode,start_date,end_date,location_note,reason,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[id,req.user.company_id,employee,d.mode,d.startDate,d.endDate,d.locationNote||null,d.reason,'Pending',req.user.id,new Date().toISOString()]);
      await audit(q,req.user,'work_mode.requested',id);
    });
    res.status(201).json({id});
  }));
  app.post('/api/self/work-modes/:id/cancel',auth,wrap(async(req,res)=>{
    const id=z.string().uuid().parse(req.params.id);
    await db.scopedTransaction(req.user,async q=>{
      const employee=await linked(q,req.user);
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      const rows=await q('SELECT id,status,start_date FROM work_mode_requests WHERE id=? AND company_id=? AND employee_id=?',[id,req.user.company_id,employee]);
      if(!rows.length)throw fail('Request not found.',404);
      const r=rows[0];
      if(!['Pending','Approved'].includes(r.status))throw fail('Only pending or approved requests can be cancelled.',409);
      const today=new Date().toISOString().slice(0,10);
      if(r.status==='Approved'&&r.start_date<today)throw fail('Past approved WFH/On-Duty requests cannot be cancelled.',409);
      await q('UPDATE work_mode_requests SET status=? WHERE id=? AND company_id=?',['Cancelled',id,req.user.company_id]);
      await audit(q,req.user,'work_mode.cancelled',id);
    });
    res.status(204).end();
  }));
  app.get('/api/team/work-modes',auth,manager,wrap(async(req,res)=>{
    const rows=await db.scopedTransaction(req.user,async q=>{
    const me=await linked(q,req.user);
    const scope=await approvalTeamPredicate(q,req.user.company_id,me,'w.employee_id','w.company_id');
    return q(`SELECT w.id,w.employee_id,e.display_name,e.employee_number,w.mode,w.start_date,w.end_date,w.location_note,w.reason,w.status,w.submitted_at,w.decided_at,w.decision_reason
      FROM work_mode_requests w
      JOIN employees e ON e.id=w.employee_id AND e.company_id=w.company_id
      WHERE w.company_id=? AND ${scope} AND e.status='Active'
      ORDER BY w.submitted_at DESC LIMIT 150`,[req.user.company_id]);});res.json(rows);
  }));
  app.post('/api/team/work-modes/:id/decision',auth,manager,wrap(async(req,res)=>{
    const id=z.string().uuid().parse(req.params.id);
    const d=z.object({decision:z.enum(['Approved','Rejected']),reason:z.string().trim().min(1).max(500)}).parse(req.body);
    await db.scopedTransaction(req.user,async q=>{
      const me=await linked(q,req.user);
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      const scope=await approvalTeamPredicate(q,req.user.company_id,me,'w.employee_id','w.company_id');
      const rows=await q(`SELECT w.* FROM work_mode_requests w WHERE w.id=? AND w.company_id=? AND ${scope}`,[id,req.user.company_id]);
      if(!rows.length)throw fail('Request not found.',404);
      const w=rows[0];
      if(w.employee_id===me||w.submitted_by===req.user.id)throw fail('You cannot decide your own request.',403);
      if(w.status!=='Pending')throw fail('Request has already been decided.',409);
      if(d.decision==='Approved')await assertOnBehalfWorkModePeriodOpen(q,req.user.company_id,w);
      await q('UPDATE work_mode_requests SET status=?,decided_by=?,decided_at=?,decision_reason=? WHERE id=? AND company_id=?',[d.decision,req.user.id,new Date().toISOString(),d.reason,id,req.user.company_id]);
      await audit(q,req.user,'work_mode.'+d.decision.toLowerCase(),id);
    });
    res.status(204).end();
  }));
  app.post('/api/team/regularizations/bulk-decision',auth,manager,wrap(async(req,res)=>{
    const d=z.object({ids:z.array(z.string().uuid()).min(1).max(100),decision:z.enum(['Approved','Rejected']),reason:z.string().trim().min(1).max(500)}).parse(req.body);
    let processed=0;const skipped=[];
    await db.scopedTransaction(req.user,async q=>{
      const me=await linked(q,req.user);
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      const scope=await approvalTeamPredicate(q,req.user.company_id,me,'x.employee_id','x.company_id');
      for(const id of [...new Set(d.ids)]){
        const rows=await q(`SELECT x.*,e.display_name FROM regularization_requests x JOIN employees e ON e.id=x.employee_id AND e.company_id=x.company_id WHERE x.id=? AND x.company_id=? AND ${scope}`,[id,req.user.company_id]);
        if(!rows.length){skipped.push({id,error:'Not in your authorized reporting tree or not found.'});continue}
        const x=rows[0];
        if(x.employee_id===me||x.submitted_by===req.user.id){skipped.push({id,name:x.display_name,error:'You cannot decide your own request.'});continue}
        if(x.status!=='Pending'){skipped.push({id,name:x.display_name,error:'Request has already been decided.'});continue}
        let punch=null,pairOutPunch=null;
        if(d.decision==='Approved'){
          try{
            await assertOnBehalfPeriodOpen(q,req.user.company_id,x);
            await createApprovedRegularizationPunches(q,req.user.company_id,x,{checkOnly:true});
          }catch(err){
            if(err?.status!==409)throw err;
            skipped.push({id,name:x.display_name,error:err.message});continue;
          }
          const created=await createApprovedRegularizationPunches(q,req.user.company_id,x);
          punch=created.punchId;pairOutPunch=created.pairOutPunchId;
        }
        await q('UPDATE regularization_requests SET status=?,decided_by=?,decided_at=?,decision_reason=?,punch_id=?,pair_out_punch_id=? WHERE id=? AND company_id=?',[d.decision,req.user.id,new Date().toISOString(),d.reason,punch,pairOutPunch,x.id,req.user.company_id]);
        await audit(q,req.user,'regularization.'+d.decision.toLowerCase(),x.id);
        processed++;
      }
    });
    res.json({processed,skipped});
  }));
  app.post('/api/team/work-modes/bulk-decision',auth,manager,wrap(async(req,res)=>{
    const d=z.object({ids:z.array(z.string().uuid()).min(1).max(100),decision:z.enum(['Approved','Rejected']),reason:z.string().trim().min(1).max(500)}).parse(req.body);
    let processed=0;const skipped=[];
    await db.scopedTransaction(req.user,async q=>{
      const me=await linked(q,req.user);
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      const scope=await approvalTeamPredicate(q,req.user.company_id,me,'w.employee_id','w.company_id');
      for(const id of [...new Set(d.ids)]){
        const rows=await q(`SELECT w.*,e.display_name FROM work_mode_requests w JOIN employees e ON e.id=w.employee_id AND e.company_id=w.company_id WHERE w.id=? AND w.company_id=? AND ${scope}`,[id,req.user.company_id]);
        if(!rows.length){skipped.push({id,error:'Not in your authorized reporting tree or not found.'});continue}
        const w=rows[0];
        if(w.employee_id===me||w.submitted_by===req.user.id){skipped.push({id,name:w.display_name,error:'You cannot decide your own request.'});continue}
        if(w.status!=='Pending'){skipped.push({id,name:w.display_name,error:'Request has already been decided.'});continue}
        if(d.decision==='Approved'){
          try{await assertOnBehalfWorkModePeriodOpen(q,req.user.company_id,w)}catch(err){if(err.status!==409)throw err;skipped.push({id,name:w.display_name,error:err.message});continue}
        }
        await q('UPDATE work_mode_requests SET status=?,decided_by=?,decided_at=?,decision_reason=? WHERE id=? AND company_id=?',[d.decision,req.user.id,new Date().toISOString(),d.reason,id,req.user.company_id]);
        await audit(q,req.user,'work_mode.'+d.decision.toLowerCase(),id);
        processed++;
      }
    });
    res.json({processed,skipped});
  }));
}

