import {assertAttendancePeriodOpen} from './modules/attendance/onBehalfPeriodGuard.js';
import {requestScopedDb} from './db-scoped-view.js';
import {checkOvertimeLimits} from './overtime-limits.js';
import {approvalTeamPredicate} from './modules/attendance/approvalTeamScope.js';
import {approvalPage} from './modules/attendance/approvalPagination.js';
import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {previewShift} from './domain/attendance.js';

const fail=(message,status,extra={})=>Object.assign(new Error(message),{status,...extra});
const reason=z.string().trim().min(1).max(500);
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const d=new Date(s+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s},'Invalid date');
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const punchModeSchema=z.enum(['EVERY_PUNCH','FIRST_LAST','SINGLE_PUNCH']).optional().default('FIRST_LAST');

async function assertPeriodNotSealed(q,companyId,effectiveFrom){
 const period=String(effectiveFrom||'').slice(0,7);
 if(!/^\d{4}-\d{2}$/.test(period))return;
 const sealed=await q("SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.draft_id=d.id AND p.company_id=d.company_id WHERE d.company_id=? AND d.period>=? AND p.state='Sealed' LIMIT 1",[companyId,period]);
 if(sealed.length)throw fail(`Period ${sealed[0].period} is sealed and cannot be modified by attendance policy changes.`,409,{code:'PERIOD_SEALED'});
}

export async function attendanceEvidence(q,c,id){
 const rows=await q('SELECT id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes FROM active_shift_rosters WHERE company_id=? AND id=?',[c,id]);
 if(!rows.length)throw fail('Assigned shift not found.',404);
 const roster=rows[0],punches=await q('SELECT id,occurred_at,direction FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id',[c,roster.employee_id,roster.capture_start,roster.capture_end]);
 const preview=previewShift({shiftStartUtc:roster.shift_start,shiftEndUtc:roster.shift_end,captureStartUtc:roster.capture_start,captureEndUtc:roster.capture_end,punches});
 return {roster,punches,preview,hash:hash({roster,punches})};
}
const evidence=attendanceEvidence;
async function linked(q,user){const rows=await q('SELECT e.id FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.company_id=? AND a.user_id=? AND e.status=?',[user.company_id,user.id,'Active']);if(rows.length!==1)throw fail('An active linked employee is required.',403);return rows[0].id}
const manager=(req,res,next)=>req.user.roles.includes('manager')?next():res.status(403).json({error:'Manager access required.'});
const sqlite=db=>{if(!['sqlite','mssql'].includes(db.provider))throw fail('Attendance reviews require a verified provider.',409)};

export function registerAttendancePolicy(app,{db,auth,can,wrap,audit}){
 app.get('/api/attendance/policies',auth,can('attendance.read'),wrap(async(req,res)=>res.json(await requestScopedDb(db,req.user).query('SELECT id,effective_from,max_overtime_minutes,punch_mode,auto_break_minutes,break_threshold_minutes,geofence_max_accuracy_m,row_version,reason,created_at FROM attendance_policies WHERE company_id=? ORDER BY effective_from DESC LIMIT 100',[req.user.company_id]))));
 app.post('/api/attendance/policies',auth,can('attendance.write'),wrap(async(req,res)=>{sqlite(db);
  const d=z.object({
   effectiveFrom:date,
   maxOvertimeMinutes:z.number().int().min(0).max(720),
   punchMode:punchModeSchema,
   autoBreakMinutes:z.number().int().min(0).max(240).optional().default(0),
   breakThresholdMinutes:z.number().int().min(60).max(720).optional().default(360),
   geofenceMaxAccuracyM:z.number().int().min(10).max(2000).optional().default(100),
   reason
  }).strict().parse(req.body),id=randomUUID();
  if(d.effectiveFrom<=new Date(Date.now()+86400000).toISOString().slice(0,10))throw fail('Policy must start at least two UTC dates in the future.',400);
  await db.scopedTransaction(req.user,async q=>{
   await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
   await assertPeriodNotSealed(q,req.user.company_id,d.effectiveFrom);
   await q('INSERT INTO attendance_policies(id,company_id,effective_from,max_overtime_minutes,punch_mode,auto_break_minutes,break_threshold_minutes,geofence_max_accuracy_m,row_version,reason,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[id,req.user.company_id,d.effectiveFrom,d.maxOvertimeMinutes,d.punchMode,d.autoBreakMinutes,d.breakThresholdMinutes,d.geofenceMaxAccuracyM,1,d.reason,new Date().toISOString(),req.user.id]);
   await audit(q,req.user,'attendance.policy_created',id);
  });res.status(201).json({id,rowVersion:1});
 }));
 app.patch('/api/attendance/policies/:id',auth,can('attendance.write'),wrap(async(req,res)=>{sqlite(db);
  const id=z.string().uuid().parse(req.params.id);
  const d=z.object({
   maxOvertimeMinutes:z.number().int().min(0).max(720).optional(),
   punchMode:z.enum(['EVERY_PUNCH','FIRST_LAST','SINGLE_PUNCH']).optional(),
   autoBreakMinutes:z.number().int().min(0).max(240).optional(),
   breakThresholdMinutes:z.number().int().min(60).max(720).optional(),
   geofenceMaxAccuracyM:z.number().int().min(10).max(2000).optional(),
   reason,
   rowVersion:z.number().int().min(1)
  }).strict().parse(req.body);
  let nextVersion=1;
  await db.scopedTransaction(req.user,async q=>{
   await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
   const rows=await q('SELECT * FROM attendance_policies WHERE id=? AND company_id=?',[id,req.user.company_id]);
   if(!rows.length)throw fail('Attendance policy not found.',404);
   const cur=rows[0];
   if(Number(cur.row_version||1)!==d.rowVersion)throw fail('Attendance policy was modified by another administrator. Reload and retry.',409,{code:'VERSION_CONFLICT'});
   await assertPeriodNotSealed(q,req.user.company_id,cur.effective_from);
   nextVersion=Number(cur.row_version||1)+1;
   await q(
    'UPDATE attendance_policies SET max_overtime_minutes=?,punch_mode=?,auto_break_minutes=?,break_threshold_minutes=?,geofence_max_accuracy_m=?,reason=?,row_version=? WHERE id=? AND company_id=? AND row_version=?',
    [d.maxOvertimeMinutes??cur.max_overtime_minutes,d.punchMode??cur.punch_mode,d.autoBreakMinutes??cur.auto_break_minutes,d.breakThresholdMinutes??cur.break_threshold_minutes,d.geofenceMaxAccuracyM??cur.geofence_max_accuracy_m,d.reason,nextVersion,id,req.user.company_id,d.rowVersion]
   );
   await audit(q,req.user,'attendance.policy_updated',id);
  });
  res.json({id,rowVersion:nextVersion});
 }));
 app.get('/api/attendance/rosters/:id/reviews',auth,can('attendance.read'),wrap(async(req,res)=>{const e=await evidence(requestScopedDb(db,req.user).query,req.user.company_id,req.params.id),rows=await requestScopedDb(db,req.user).query('SELECT id,disposition,reason,evidence_hash,created_at FROM attendance_reviews WHERE company_id=? AND roster_id=? ORDER BY created_at DESC',[req.user.company_id,req.params.id]);res.json({exceptions:e.preview.exceptions,workedMinutes:e.preview.workedMinutes,reviews:rows.map(r=>({...r,current:r.evidence_hash===e.hash}))})}));
 app.post('/api/attendance/rosters/:id/reviews',auth,can('attendance.write'),wrap(async(req,res)=>{sqlite(db);const d=z.object({disposition:z.enum(['Reviewed','Correction required']),reason}).strict().parse(req.body),id=randomUUID();await db.scopedTransaction(req.user,async q=>{await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);const e=await evidence(q,req.user.company_id,req.params.id);if(Date.parse(e.roster.capture_end)>Date.now())throw fail('The shift capture window is still open.',409);if(!e.preview.exceptions.length)throw fail('There is no punch exception to review.',409);const self=await q('SELECT employee_id FROM employee_accounts WHERE company_id=? AND user_id=?',[req.user.company_id,req.user.id]);if(self.some(x=>x.employee_id===e.roster.employee_id))throw fail('You cannot review your own attendance.',403);await q('INSERT INTO attendance_reviews(id,company_id,roster_id,evidence_hash,disposition,reason,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)',[id,req.user.company_id,e.roster.id,e.hash,d.disposition,d.reason,new Date().toISOString(),req.user.id]);await audit(q,req.user,'attendance.exception_reviewed',id)});res.status(201).json({id})}));
 app.get('/api/self/overtime',auth,wrap(async(req,res)=>{const id=await linked(requestScopedDb(db,req.user).query,req.user);res.json(await requestScopedDb(db,req.user).query('SELECT o.id,o.roster_id,r.shift_date,o.requested_minutes,o.pay_multiplier,o.reason,o.status,o.decision_reason,o.submitted_at FROM overtime_requests o JOIN active_shift_rosters r ON r.id=o.roster_id AND r.company_id=o.company_id WHERE o.company_id=? AND o.employee_id=? ORDER BY o.submitted_at DESC LIMIT 100',[req.user.company_id,id]))}));
  app.post('/api/self/overtime',auth,wrap(async(req,res)=>{sqlite(db);const d=z.object({rosterId:z.string().uuid(),minutes:z.number().int().min(1).max(720),reason}).strict().parse(req.body),id=randomUUID(),c=req.user.company_id;await db.scopedTransaction(req.user,async q=>{await q('UPDATE companies SET name=name WHERE id=?',[c]);const employee=await linked(q,req.user),e=await evidence(q,c,d.rosterId);if(e.roster.employee_id!==employee)throw fail('Assigned shift not found.',404);await assertAttendancePeriodOpen(q,c,{start_date:e.roster.shift_date,end_date:e.roster.shift_date});if(Date.parse(e.roster.capture_end)>Date.now()||e.preview.exceptions.length||!e.punches.length)throw fail('A completed shift with paired punch evidence is required.',409);const policy=await q('SELECT id,max_overtime_minutes FROM attendance_policies WHERE company_id=? AND effective_from<=? ORDER BY effective_from DESC LIMIT 1',[c,e.roster.shift_date]);if(!policy.length)throw fail('No overtime policy applies to this shift.',409);const excess=Math.max(0,e.preview.workedMinutes-Math.ceil((Date.parse(e.roster.shift_end)-Date.parse(e.roster.shift_start))/60000));if(d.minutes>excess||d.minutes>Number(policy[0].max_overtime_minutes))throw fail('Requested overtime exceeds recorded excess or the policy limit.',409);const otPolicy=await checkOvertimeLimits(q,c,employee,e.roster.shift_date,d.minutes,'self');if(!(await q('SELECT manager_employee_id FROM reporting_lines WHERE company_id=? AND employee_id=?',[c,employee])).length)throw fail('No reporting manager is assigned.',409);if((await q("SELECT id FROM overtime_requests WHERE company_id=? AND roster_id=? AND status IN ('Pending','Approved')",[c,d.rosterId])).length)throw fail('This shift already has a pending or approved request.',409);if((await q("SELECT id FROM comp_off_requests WHERE company_id=? AND (roster_id=? OR (employee_id=? AND work_date=?)) AND status IN ('Pending','Approved')",[c,d.rosterId,employee,e.roster.shift_date])).length)throw fail('Comp-off was already requested or approved for this shift; overtime cannot also be paid.',409);await q('INSERT INTO overtime_requests(id,company_id,roster_id,employee_id,policy_id,requested_minutes,evidence_hash,reason,status,submitted_by,submitted_at,pay_multiplier) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[id,c,d.rosterId,employee,policy[0].id,d.minutes,e.hash,d.reason,'Pending',req.user.id,new Date().toISOString(),otPolicy.defaultMultiplier]);await audit(q,req.user,'overtime.requested',id)});res.status(201).json({id})}));
 app.get('/api/team/overtime/paged',auth,manager,wrap(async(req,res)=>{const me=await linked(requestScopedDb(db,req.user).query,req.user),scope=await approvalTeamPredicate(requestScopedDb(db,req.user).query,req.user.company_id,me,'o.employee_id','o.company_id');const status=String(req.query.status||'All');if(!['All','Pending','Approved','Rejected'].includes(status))throw fail('Invalid status.',400);res.json(await approvalPage(requestScopedDb(db,req.user).query,req.query,{select:'o.id,o.employee_id,e.display_name,r.shift_date,o.requested_minutes,o.pay_multiplier,o.reason,o.status,o.decision_reason',from:'FROM overtime_requests o JOIN employees e ON e.id=o.employee_id AND e.company_id=o.company_id JOIN active_shift_rosters r ON r.id=o.roster_id AND r.company_id=o.company_id',where:`o.company_id=? AND ${scope}`+(status==='All'?'':' AND o.status=?'),args:status==='All'?[req.user.company_id]:[req.user.company_id,status],order:'o.submitted_at DESC,o.id DESC'}))}));
 app.get('/api/team/overtime',auth,manager,wrap(async(req,res)=>{const me=await linked(requestScopedDb(db,req.user).query,req.user),scope=await approvalTeamPredicate(requestScopedDb(db,req.user).query,req.user.company_id,me,'o.employee_id','o.company_id');res.json(await requestScopedDb(db,req.user).query(`SELECT o.id,o.employee_id,e.display_name,r.shift_date,o.requested_minutes,o.pay_multiplier,o.reason,o.status,o.decision_reason FROM overtime_requests o JOIN employees e ON e.id=o.employee_id AND e.company_id=o.company_id JOIN active_shift_rosters r ON r.id=o.roster_id AND r.company_id=o.company_id WHERE o.company_id=? AND ${scope} ORDER BY o.submitted_at DESC LIMIT 100`,[req.user.company_id]))}));
 app.post('/api/team/overtime/:id/decision',auth,manager,wrap(async(req,res)=>{sqlite(db);const d=z.object({decision:z.enum(['Approved','Rejected']),reason}).strict().parse(req.body),c=req.user.company_id;await db.scopedTransaction(req.user,async q=>{await q('UPDATE companies SET name=name WHERE id=?',[c]);const me=await linked(q,req.user),scope=await approvalTeamPredicate(q,c,me,'o.employee_id','o.company_id'),rows=await q(`SELECT o.*, r.shift_date FROM overtime_requests o JOIN active_shift_rosters r ON r.id=o.roster_id AND r.company_id=o.company_id WHERE o.id=? AND o.company_id=? AND ${scope}`,[req.params.id,c]);if(!rows.length)throw fail('Request not found.',404);const x=rows[0];if(x.employee_id===me||x.submitted_by===req.user.id)throw fail('You cannot decide your own request.',403);if(x.status!=='Pending')throw fail('Request already decided.',409);if(d.decision==='Approved'){await assertAttendancePeriodOpen(q,c,{start_date:x.shift_date,end_date:x.shift_date});if((await evidence(q,c,x.roster_id)).hash!==x.evidence_hash)throw fail('Punch or roster evidence changed; reject and request again.',409);if((await q("SELECT id FROM comp_off_requests WHERE company_id=? AND (roster_id=? OR (employee_id=? AND work_date=?)) AND status IN ('Pending','Approved')",[c,x.roster_id,x.employee_id,x.shift_date])).length)throw fail('Cannot approve overtime: comp-off already exists for this shift date.',409)}await q('UPDATE overtime_requests SET status=?,decided_by=?,decided_at=?,decision_reason=? WHERE id=? AND company_id=?',[d.decision,req.user.id,new Date().toISOString(),d.reason,x.id,c]);await audit(q,req.user,'overtime.'+d.decision.toLowerCase(),x.id)});res.status(204).end()}));
}
