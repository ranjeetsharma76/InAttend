import {employeeWeeklyOffByDate} from './siteWeeklyOff.js';
import {randomUUID} from 'node:crypto';
import {addDaysYmd,buildShiftWindowUtc,localPartsInZone} from '../../../shared/attendance/punchCalculator.js';
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export async function starterShifts(q,{company,user,records,dryRun,weeklyOffDays}){
 const seen=new Set(),now=new Date().toISOString();let count=0;
 for(const row of records){
  const code=String(row.data.EmployeeCode||'').trim(),shiftCode=String(row.data.ShiftCode||'').trim().toUpperCase();if(!shiftCode)continue;
  if(!code||seen.has(code.toLowerCase()))throw fail(`Row ${row.rowNumber}: Shift assignment requires a unique employee code.`);seen.add(code.toLowerCase());
  const master=(await q("SELECT * FROM shift_masters WHERE company_id=? AND code=? AND status='Active' ORDER BY version DESC LIMIT 1",[company,shiftCode]))[0];if(!master)throw fail(`Row ${row.rowNumber}: Shift ${shiftCode} is not active in this company.`);
  if(dryRun)continue;
  const employee=(await q("SELECT id FROM employees WHERE company_id=? AND employee_number=? AND status='Active'",[company,code]))[0];if(!employee)throw fail(`Row ${row.rowNumber}: Active employee was not imported.`);
  const site=(await q('SELECT s.id,s.time_zone FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id WHERE a.company_id=? AND a.employee_id=? AND a.effective_to IS NULL ORDER BY a.effective_from DESC LIMIT 1',[company,employee.id]))[0];
  if(!site)throw fail(`Row ${row.rowNumber}: Employee needs an active site assignment.`);
  if(master.site_id&&master.site_id!==site.id)throw fail(`Row ${row.rowNumber}: Shift belongs to a different site. Supply the employee site code.`);
  const from=localPartsInZone(now,site.time_zone).date,to=addDaysYmd(from,29);
  const windowFor=date=>buildShiftWindowUtc({attendanceDate:date,startTime:master.start_time,endTime:master.end_time,overnight:!!Number(master.overnight),timeZone:site.time_zone,captureBeforeMinutes:Number(master.capture_before_minutes),captureAfterMinutes:Number(master.capture_after_minutes)});
  const first=windowFor(from),next=windowFor(addDaysYmd(from,1));
  if(Date.parse(next.shiftStartUtc)-Date.parse(first.shiftEndUtc)<Number(master.min_rest_hours||0)*3600000)throw fail(`Row ${row.rowNumber}: Shift does not provide its required daily rest gap.`,409);
  const locked=await q("SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation r ON r.draft_id=d.id AND r.company_id=d.company_id WHERE d.company_id=? AND d.period>=? AND d.period<=? AND r.state IN ('Closing','Sealed')",[company,from.slice(0,7),to.slice(0,7)]);if(locked.length)throw fail(`Row ${row.rowNumber}: Attendance period ${locked[0].period} is locked.`,409);
  const overlap=await q('SELECT id FROM employee_shift_assignments WHERE company_id=? AND employee_id=? AND (effective_to IS NULL OR effective_to>=?)',[company,employee.id,from]);
  const rosters=await q('SELECT id FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND shift_date>=? AND shift_date<=?',[company,employee.id,addDaysYmd(from,-1),addDaysYmd(to,1)]);
  if(overlap.length||rosters.length)throw fail(`Row ${row.rowNumber}: Existing schedules must be changed in Rosters.`,409);
  await q('INSERT INTO employee_shift_assignments(id,company_id,employee_id,effective_from,effective_to,shift_master_id,weekly_off_json,reason,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[randomUUID(),company,employee.id,from,null,master.id,null,'Starter employee import',user.id,now]);
  const leaves=await q("SELECT start_date,end_date FROM leave_requests WHERE company_id=? AND employee_id=? AND status='Approved' AND start_date<=? AND end_date>=?",[company,employee.id,to,from]);
  const siteOffs=await employeeWeeklyOffByDate(q,company,employee.id,from,to);
  for(let i=0;i<30;i++){const date=addDaysYmd(from,i);if((siteOffs[date]||weeklyOffDays).includes(new Date(`${date}T12:00:00Z`).getUTCDay())||leaves.some(l=>l.start_date<=date&&l.end_date>=date))continue;
   const win=buildShiftWindowUtc({attendanceDate:date,startTime:master.start_time,endTime:master.end_time,overnight:!!Number(master.overnight),timeZone:site.time_zone,captureBeforeMinutes:Number(master.capture_before_minutes),captureAfterMinutes:Number(master.capture_after_minutes)});
   await q('INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by,shift_master_id,shift_version,status,break_minutes,half_day_minutes,min_present_minutes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[randomUUID(),company,employee.id,date,win.shiftStartUtc,win.shiftEndUtc,win.captureStartUtc,win.captureEndUtc,Number(master.grace_minutes),now,user.id,master.id,Number(master.version),'Published',Number(master.break_minutes),Number(master.half_day_minutes),Number(master.min_present_minutes)]);
  }count++;
 }return count;
}
