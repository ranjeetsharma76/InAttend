import {randomUUID} from 'node:crypto';
import {buildShiftWindowUtc,addDaysYmd} from '../../../shared/attendance/punchCalculator.js';
import {employeeWeeklyOffByDate} from './siteWeeklyOff.js';
import {assertRosterSlotAvailable} from '../attendance/rosterSlot.js';
const fail=(message,status=409)=>Object.assign(new Error(message),{status});
export async function publishInitialRoster(q,{company,employeeId,shiftId,startDate,user,siteScope}){
 if(!user.permissions.includes('attendance.write'))throw fail('Attendance administrator permission is required to publish rosters.',403);
 const master=(await q("SELECT * FROM shift_masters WHERE company_id=? AND id=? AND status='Active'",[company,shiftId]))[0];if(!master)throw fail('An active shift master is required.');
 const end=addDaysYmd(startDate,13),offDays=await employeeWeeklyOffByDate(q,company,employeeId,startDate,end);
 const holidays=new Set((await q('SELECT holiday_date FROM leave_holidays WHERE company_id=? AND holiday_date>=? AND holiday_date<=?',[company,startDate,end])).map(x=>x.holiday_date));
 const leaves=await q("SELECT start_date,end_date FROM leave_requests WHERE company_id=? AND employee_id=? AND status='Approved' AND start_date<=? AND end_date>=?",[company,employeeId,end,startDate]);
 let published=0;const now=new Date().toISOString();
 for(let i=0;i<14&&published<7;i++){
  const date=addDaysYmd(startDate,i);if((offDays[date]||[]).includes(new Date(date+'T12:00:00Z').getUTCDay())||holidays.has(date)||leaves.some(l=>l.start_date<=date&&l.end_date>=date))continue;
  const locked=await q("SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation r ON r.company_id=d.company_id AND r.draft_id=d.id WHERE d.company_id=? AND d.period=? AND r.state IN ('Closing','Sealed')",[company,date.slice(0,7)]);if(locked.length)throw fail(`Roster changes are locked for ${locked[0].period}.`);
  const sites=await q('SELECT s.id,COALESCE((SELECT z.time_zone FROM site_time_zones z WHERE z.company_id=s.company_id AND z.site_id=s.id AND z.effective_from<=? ORDER BY z.effective_from DESC LIMIT 1),s.time_zone) AS time_zone FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id WHERE a.company_id=? AND a.employee_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)',[date,company,employeeId,date,date]);
  if(sites.length!==1||(siteScope&&!siteScope.includes(sites[0]?.id)))throw fail('An authorized, unambiguous site assignment is required.');if(master.site_id&&master.site_id!==sites[0].id)throw fail('The selected shift belongs to another site.');
  const w=buildShiftWindowUtc({attendanceDate:date,startTime:master.start_time,endTime:master.end_time,overnight:!!Number(master.overnight),timeZone:sites[0].time_zone,captureBeforeMinutes:Number(master.capture_before_minutes),captureAfterMinutes:Number(master.capture_after_minutes)});
  const overlap=await q('SELECT id FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND (shift_date=? OR (capture_start<? AND capture_end>?))',[company,employeeId,date,w.captureEndUtc,w.captureStartUtc]);if(overlap.length)throw fail(`Existing roster conflicts on ${date}.`);
  await assertRosterSlotAvailable(q,company,employeeId,date);
  const previous=await q('SELECT shift_end FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND shift_end<=? ORDER BY shift_end DESC LIMIT 1',[company,employeeId,w.shiftStartUtc]);const next=await q('SELECT shift_start FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND shift_start>=? ORDER BY shift_start LIMIT 1',[company,employeeId,w.shiftEndUtc]);const rest=Number(master.min_rest_hours||0)*3600000;
  if(previous.length&&Date.parse(w.shiftStartUtc)-Date.parse(previous[0].shift_end)<rest||next.length&&Date.parse(next[0].shift_start)-Date.parse(w.shiftEndUtc)<rest)throw fail(`Minimum rest gap is not met on ${date}.`);
  await q('INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by,shift_master_id,shift_version,status,break_minutes,half_day_minutes,min_present_minutes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[randomUUID(),company,employeeId,date,w.shiftStartUtc,w.shiftEndUtc,w.captureStartUtc,w.captureEndUtc,Number(master.grace_minutes),now,user.id,master.id,Number(master.version),'Published',Number(master.break_minutes),Number(master.half_day_minutes),Number(master.min_present_minutes)]);published++;
 }
 return published;
}
