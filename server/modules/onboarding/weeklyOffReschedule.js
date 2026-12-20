import {randomUUID} from 'node:crypto';
import {buildShiftWindowUtc} from '../../../shared/attendance/punchCalculator.js';
import {assertEmployeeSiteRange} from '../../site-scope.js';
import {employeeWeeklyOffByDate} from './siteWeeklyOff.js';
import {activeKeepRevision,loadKeepRevisions,rosterFingerprint} from './rosterKeep.js';
import {assertRosterSlotAvailable} from '../attendance/rosterSlot.js';

const fail=(message,status=409)=>Object.assign(new Error(message),{status});

// Move only an untouched future roster. Its existing ID and revision history remain intact.
export async function rescheduleWeeklyOffConflict(q,{company,user,siteScope,rosterId,policyId,fingerprint,reason,targetDate,audit}){
 await q('UPDATE companies SET name=name WHERE id=?',[company]);
 const r=(await q('SELECT * FROM active_shift_rosters WHERE company_id=? AND id=?',[company,rosterId]))[0];
 if(!r)throw fail('Roster not found.',404);
 if(!(await q("SELECT id FROM employees WHERE company_id=? AND id=? AND status='Active'",[company,r.employee_id])).length)throw fail('An active employee is required.');
 await assertEmployeeSiteRange(q,company,r.employee_id,r.shift_date,r.shift_date,siteScope);
 await assertEmployeeSiteRange(q,company,r.employee_id,targetDate,targetDate,siteScope);
 if((await q('SELECT employee_id FROM employee_accounts WHERE company_id=? AND user_id=?',[company,user.id])).some(x=>x.employee_id===r.employee_id))throw fail('You cannot resolve your own roster conflict.',403);
 if(r.status!=='Published'||Date.parse(r.capture_start)<=Date.now())throw fail('Only future published shifts with unopened capture windows can be rescheduled.');
 if(rosterFingerprint(r)!==fingerprint)throw fail('Roster changed; reload before deciding.');
 if(targetDate===r.shift_date)throw fail('Choose a different date.');
 const locks=await q("SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id WHERE d.company_id=? AND (d.period=? OR d.period=?) AND p.state IN ('Closing','Sealed')",[company,r.shift_date.slice(0,7),targetDate.slice(0,7)]);
 if(locks.length)throw fail('The source or destination attendance period is closing or sealed.');
 const sourceSites=await q('SELECT site_id FROM employee_assignments WHERE company_id=? AND employee_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)',[company,r.employee_id,r.shift_date,r.shift_date]);
 if(sourceSites.length!==1)throw fail('An unambiguous source site assignment is required.');
 const policy=(await q('SELECT * FROM site_weekly_off_policies WHERE company_id=? AND site_id=? AND effective_from<=? ORDER BY effective_from DESC LIMIT 1',[company,sourceSites[0].site_id,r.shift_date]))[0];
 if(!policy||policy.id!==policyId||!JSON.parse(policy.weekly_off_json).includes(new Date(r.shift_date+'T12:00:00Z').getUTCDay()))throw fail('The weekly-off policy changed; reload the conflict.');
 if(activeKeepRevision((await loadKeepRevisions(q,company,[r.id])).get(r.id)||[],r,policy.id))throw fail('This shift has already been retained as an exception; reload the conflict.');
 if((await q('SELECT id FROM employee_shift_assignments WHERE company_id=? AND employee_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?) AND weekly_off_json IS NOT NULL',[company,r.employee_id,r.shift_date,r.shift_date])).length)throw fail('An explicit shift schedule takes precedence; reload the conflict.');
 const refs=[['attendance_reviews','roster_id'],['attendance_outcome_confirmations','roster_id'],['overtime_requests','roster_id'],['payroll_confirmed_absences','roster_id'],['comp_off_requests','roster_id']];
 for(const [table,column] of refs)if((await q(`SELECT id FROM ${table} WHERE company_id=? AND ${column}=? LIMIT 1`,[company,r.id])).length)throw fail('This roster has attendance or payroll history and must be reviewed separately.');
 if((await q('SELECT id FROM shift_swap_requests WHERE company_id=? AND (requester_roster_id=? OR colleague_roster_id=?) LIMIT 1',[company,r.id,r.id])).length)throw fail('This roster has a shift-swap history and must be reviewed separately.');
 for(const date of [r.shift_date,targetDate]){
  if((await q('SELECT id FROM attendance_daily WHERE company_id=? AND employee_id=? AND attendance_date=? LIMIT 1',[company,r.employee_id,date])).length||(await q('SELECT id FROM overtime_approvals WHERE company_id=? AND employee_id=? AND work_date=? LIMIT 1',[company,r.employee_id,date])).length||(await q('SELECT id FROM comp_off_requests WHERE company_id=? AND employee_id=? AND work_date=? LIMIT 1',[company,r.employee_id,date])).length)throw fail('Attendance or overtime history exists on a source or destination date; review it before moving this roster.');
 }
 const master=(await q("SELECT * FROM shift_masters WHERE company_id=? AND id=? AND status='Active'",[company,r.shift_master_id]))[0];
 if(!master||Number(master.version)!==Number(r.shift_version))throw fail('The original shift version is no longer active; use roster planning.');
 const sites=await q('SELECT s.id,COALESCE((SELECT z.time_zone FROM site_time_zones z WHERE z.company_id=s.company_id AND z.site_id=s.id AND z.effective_from<=? ORDER BY z.effective_from DESC LIMIT 1),s.time_zone) AS time_zone FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id WHERE a.company_id=? AND a.employee_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)',[targetDate,company,r.employee_id,targetDate,targetDate]);
 if(sites.length!==1||(siteScope&&!siteScope.includes(sites[0]?.id)))throw fail('An authorized, unambiguous destination site is required.');
 if(master.site_id&&master.site_id!==sites[0].id)throw fail('The shift master belongs to a different site.');
 const off=await employeeWeeklyOffByDate(q,company,r.employee_id,targetDate,targetDate);
 if((off[targetDate]||[]).includes(new Date(targetDate+'T12:00:00Z').getUTCDay()))throw fail('The destination is a weekly off.');
 if((await q("SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status='Approved' AND start_date<=? AND end_date>=?",[company,r.employee_id,targetDate,targetDate])).length)throw fail('The employee has approved leave on the destination date.');
 if((await q('SELECT id FROM leave_holidays WHERE company_id=? AND holiday_date=?',[company,targetDate])).length)throw fail('The destination is a company holiday.');
 if((await q("SELECT h.id FROM optional_holidays h JOIN holiday_requests x ON x.holiday_id=h.id AND x.company_id=h.company_id WHERE x.company_id=? AND x.employee_id=? AND x.status='Approved' AND h.holiday_date=?",[company,r.employee_id,targetDate])).length)throw fail('The employee has an approved optional holiday on the destination date.');
 const w=buildShiftWindowUtc({attendanceDate:targetDate,startTime:master.start_time,endTime:master.end_time,overnight:!!Number(master.overnight),timeZone:sites[0].time_zone,captureBeforeMinutes:Number(master.capture_before_minutes),captureAfterMinutes:Number(master.capture_after_minutes)});
 if(Date.parse(w.captureStartUtc)<=Date.now())throw fail('The destination capture window must be in the future.');
 const overlaps=await q('SELECT id FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND id<>? AND (shift_date=? OR (capture_start<? AND capture_end>?))',[company,r.employee_id,r.id,targetDate,w.captureEndUtc,w.captureStartUtc]);if(overlaps.length)throw fail('A roster or capture window already overlaps the destination.');
 await assertRosterSlotAvailable(q,company,r.employee_id,targetDate);
 const previous=await q('SELECT shift_end FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND id<>? AND shift_end<=? ORDER BY shift_end DESC LIMIT 1',[company,r.employee_id,r.id,w.shiftStartUtc]);
 const next=await q('SELECT shift_start FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND id<>? AND shift_start>=? ORDER BY shift_start LIMIT 1',[company,r.employee_id,r.id,w.shiftEndUtc]);
 const rest=Number(master.min_rest_hours||0)*3600000;if((previous.length&&Date.parse(w.shiftStartUtc)-Date.parse(previous[0].shift_end)<rest)||(next.length&&Date.parse(next[0].shift_start)-Date.parse(w.shiftEndUtc)<rest))throw fail('The destination does not meet the minimum rest gap.');
 for(const [from,to] of [[r.capture_start,r.capture_end],[w.captureStartUtc,w.captureEndUtc]]){
  for(const table of ['punches','device_event_log','regularization_requests'])if((await q(`SELECT id FROM ${table} WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? LIMIT 1`,[company,r.employee_id,from,to])).length)throw fail('Punch or device evidence exists in a source or destination window; review it before moving this roster.');
 }
 const now=new Date().toISOString();
 await q('UPDATE shift_rosters SET shift_date=?,shift_start=?,shift_end=?,capture_start=?,capture_end=? WHERE company_id=? AND id=?',[targetDate,w.shiftStartUtc,w.shiftEndUtc,w.captureStartUtc,w.captureEndUtc,company,r.id]);
 await q('INSERT INTO shift_roster_revisions(id,company_id,roster_id,before_data,after_data,reason,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),company,r.id,JSON.stringify(r),JSON.stringify({kind:'weekly_off_rescheduled',policyId,shiftDate:targetDate,shiftStart:w.shiftStartUtc,shiftEnd:w.shiftEndUtc,captureStart:w.captureStartUtc,captureEnd:w.captureEndUtc}),reason,user.id,now]);
 await audit(q,user,'roster.weekly_off_rescheduled',r.id);
 return {rosterId:r.id,date:targetDate};
}
