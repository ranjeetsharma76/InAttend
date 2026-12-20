import {addDaysYmd} from '../../../shared/attendance/punchCalculator.js';
import {digestForScope} from './scope.js';
import {calculateRosterDetails} from './rosterMetrics.js';
import {z} from 'zod';
import {siteDay} from '../../domain/site-time.js';
import {summarizePunches} from '../../domain/attendance.js';
import {isFlagActive} from '../flags/flagsCache.js';
import {renderDigest} from '../../../shared/digest/render.js';
import {requestScopedDb} from '../../db-scoped-view.js';

export async function computeDigest(db,company,siteId,date,moduleState){
  const sites=await db.query('SELECT id,name,time_zone FROM sites WHERE company_id=? AND id=?',[company,siteId]);
  if(!sites.length)throw Object.assign(new Error('Site not found.'),{status:404});
  const site=sites[0];
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:site.time_zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  date=date||today;
  if(!Number.isFinite(Date.parse(`${date}T00:00:00Z`))||new Date(`${date}T00:00:00Z`).toISOString().slice(0,10)!==date)throw Object.assign(new Error('Invalid date.'),{status:400});
  const zones=await db.query('SELECT time_zone FROM site_time_zones WHERE company_id=? AND site_id=? AND effective_from<=? ORDER BY effective_from DESC LIMIT 1',[company,siteId,date]);
  const zone=zones[0]?.time_zone||site.time_zone, window=siteDay(date,zone);
  const people=await db.query("SELECT e.id FROM employees e JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id JOIN employments m ON m.id=a.employment_id AND m.company_id=a.company_id WHERE e.company_id=? AND a.site_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) AND m.start_date<=? AND (m.end_date IS NULL OR m.end_date>=?)",[company,siteId,date,date,date,date]);
  const ids=[...new Set(people.map(p=>p.id))];
  const punches=ids.length?await db.query(`SELECT id,employee_id,occurred_at,direction,review_status FROM punches WHERE company_id=? AND employee_id IN (${ids.map(()=>'?').join(',')}) AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id`,[company,...ids,window.from,window.to]):[];
  const rosterDetail=await calculateRosterDetails(db,company,ids,date,zone);
  const marksForAdjacent=ids.map(()=>'?').join(',');
  const adjacent=ids.length?await db.query(`SELECT employee_id,capture_start,capture_end FROM active_shift_rosters WHERE company_id=? AND employee_id IN (${marksForAdjacent}) AND status='Published' AND shift_date>=? AND shift_date<=? AND shift_date<>? AND capture_start<? AND capture_end>?`,[company,...ids,addDaysYmd(date,-1),addDaysYmd(date,1),date,window.to,window.from]):[];
  const belongsElsewhere=p=>adjacent.some(r=>r.employee_id===p.employee_id&&p.occurred_at>=r.capture_start&&p.occurred_at<r.capture_end);
  const attributed=punches.filter(p=>!belongsElsewhere(p));
  const groups=new Map();for(const p of attributed.filter(p=>p.review_status!=='REJECTED')){if(!groups.has(p.employee_id))groups.set(p.employee_id,[]);groups.get(p.employee_id).push(p)}
  const employeesWithPunches=new Set([...groups.keys(),...rosterDetail.punched]);
  const metrics={'Active employees':ids.length,'Employees with punches':employeesWithPunches.size,'Employees with unpaired punches':0,'Punches pending review':0};
  const unpaired=new Set(rosterDetail.missing);for(const [employee,entries] of groups)if(!rosterDetail.rostered.has(employee)&&summarizePunches(entries).exceptions.length&&Date.now()>=Date.parse(window.to))unpaired.add(employee);metrics['Employees with unpaired punches']=unpaired.size;
  const pending=new Set(attributed.filter(p=>p.review_status==='REVIEW_PENDING').map(p=>p.id));for(const id of rosterDetail.pending)pending.add(id);metrics['Punches pending review']=pending.size;
  if(isFlagActive(moduleState,'MOD_LEAVE')&&ids.length){const rows=await db.query(`SELECT COUNT(*) AS n FROM leave_requests WHERE company_id=? AND employee_id IN (${ids.map(()=>'?').join(',')}) AND status='Pending'`,[company,...ids]);metrics['Pending leave requests']=Number(rows[0].n)}
  if(ids.length){
    const marks=ids.map(()=>'?').join(',');
    const daily=await db.query(`SELECT status_code,COUNT(*) AS n FROM attendance_daily WHERE company_id=? AND employee_id IN (${marks}) AND attendance_date=? GROUP BY status_code`,[company,...ids,date]);
    const counts=Object.fromEntries(daily.map(r=>[String(r.status_code).toUpperCase(),Number(r.n)]));
    metrics['Recorded present']=Number(counts.P||0);metrics['Recorded late']=Number(counts.LT||0);
    const absent=await db.query(`SELECT COUNT(DISTINCT employee_id) AS n FROM payroll_confirmed_absences WHERE company_id=? AND employee_id IN (${marks}) AND absence_date=? AND revoked_at IS NULL`,[company,...ids,date]);
    metrics['Confirmed absences']=Number(absent[0].n);
    if(isFlagActive(moduleState,'MOD_LEAVE')){const leaves=await db.query(`SELECT COUNT(DISTINCT employee_id) AS n FROM leave_requests WHERE company_id=? AND employee_id IN (${marks}) AND status='Approved' AND start_date<=? AND end_date>=?`,[company,...ids,date,date]);metrics['On approved leave']=Number(leaves[0].n);}
    if(isFlagActive(moduleState,'MOD_ON_DUTY')){const requests=await db.query(`SELECT employee_id FROM work_mode_requests WHERE company_id=? AND employee_id IN (${marks}) AND status='Approved' AND mode='OnDuty' AND start_date<=? AND end_date>=?`,[company,...ids,date,date]);const imported=await db.query(`SELECT employee_id FROM ot_od_records WHERE company_id=? AND employee_id IN (${marks}) AND record_date=? AND record_type='OD' AND status='Approved'`,[company,...ids,date]);metrics['Approved on duty']=new Set([...requests,...imported].map(r=>r.employee_id)).size;const pending=await db.query(`SELECT COUNT(*) AS n FROM work_mode_requests WHERE company_id=? AND employee_id IN (${marks}) AND status='Pending' AND mode='OnDuty'`,[company,...ids]);metrics['Pending duty approvals']=Number(pending[0].n);}
    if(isFlagActive(moduleState,'MOD_OVERTIME')){const ot=await db.query(`SELECT COUNT(*) AS n FROM overtime_approvals WHERE company_id=? AND employee_id IN (${marks}) AND status='Pending'`,[company,...ids]);metrics['Pending overtime approvals']=Number(ot[0].n);}
  }
  Object.assign(metrics,rosterDetail.metrics);
  metrics['Confirmed present']=0;metrics['Confirmed late']=0;metrics['Confirmed half day']=0;
  const candidates=rosterDetail.candidates.filter(x=>x.eligible);
  if(candidates.length){const confirmations=await db.query(`SELECT c.roster_id,c.evidence_hash,c.outcome FROM attendance_outcome_confirmations c WHERE c.company_id=? AND c.roster_id IN (${candidates.map(()=>'?').join(',')}) AND NOT EXISTS (SELECT 1 FROM attendance_outcome_confirmation_voids v WHERE v.company_id=c.company_id AND v.confirmation_id=c.id)`,[company,...candidates.map(x=>x.rosterId)]);
   const matches=new Set(confirmations.map(c=>`${c.roster_id}|${c.evidence_hash}|${c.outcome}`));for(const item of candidates)if(matches.has(`${item.rosterId}|${item.evidenceHash}|${item.outcome}`)){if(item.outcome==='PRESENT')metrics['Confirmed present']++;else if(item.outcome==='LATE')metrics['Confirmed late']++;else if(item.outcome==='HALF_DAY')metrics['Confirmed half day']++;}}

  const c=await db.query('SELECT name FROM companies WHERE id=?',[company]);
  return {date,site:site.name,timeZone:zone,metrics,rendered:renderDigest({company:c[0]?.name||'',site:site.name,date,metrics}),notice:'Shift counts are provisional. Confirmed outcomes require a review of unchanged, completed shift evidence; absences are separately confirmed records.'};
}

export function registerDigestPreviewRoutes(app,{db,auth,can,wrap,requireModule}){
 app.get('/api/digest/preview',auth,requireModule(db,'MOD_ALERTS_DIGEST'),can('company.configure'),wrap(async(req,res)=>{
  if(req.siteScope) return res.status(403).json({error:'Company-wide access is required for this preview.'});
  const siteId=req.query.siteId==='all'?null:z.string().uuid().parse(req.query.siteId);
  const date=req.query.date?z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.date):null;
  const scoped=requestScopedDb(db,req.user);
  res.json(await digestForScope(scoped,req.user.company_id,siteId,date,req.moduleState));
 }));
}
