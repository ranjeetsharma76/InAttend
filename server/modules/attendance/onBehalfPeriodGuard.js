import {sealedPeriodForPunch} from '../../sealed-time.js';

const fail=message=>Object.assign(new Error(message),{status:409});
const localDay=(instant,zone)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(instant));

export async function assertAttendancePeriodOpen(q,company,request){
 const rows=await q("SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation r ON r.company_id=d.company_id AND r.draft_id=d.id WHERE d.company_id=? AND d.period>=? AND d.period<=? AND r.state IN ('Closing','Sealed')",[company,request.start_date.slice(0,7),request.end_date.slice(0,7)]);
 if(rows.length)throw fail(`Period ${rows[0].period} is locked.`);
}

export async function assertNoWorkModeOverlap(q,company,employee,from,to){
 const rows=await q("SELECT id FROM work_mode_requests WHERE company_id=? AND employee_id=? AND status IN ('Pending','Approved') AND start_date<=? AND end_date>=?",[company,employee,to,from]);
 if(rows.length)throw fail('A pending or approved WFH/On-Duty request overlaps these dates.');
}

export async function assertLeavePeriodOpen(q,company,request){
 await assertAttendancePeriodOpen(q,company,request);
 await assertNoWorkModeOverlap(q,company,request.employee_id,request.start_date,request.end_date);
}

export async function assertWorkModeAllowed(q,company,request){
 await assertAttendancePeriodOpen(q,company,request);
 const leave=await q("SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status IN ('Pending','L1 Approved','Approved') AND start_date<=? AND end_date>=?",[company,request.employee_id,request.end_date,request.start_date]);
 if(leave.length)throw fail('A pending or approved leave request overlaps these dates.');
}

// Recheck at approval time: a period may have entered reconciliation after
// the request was submitted. Shift capture windows take precedence.
export async function assertOnBehalfPeriodOpen(q,company,request){
 // Employee and manager submissions share the same attendance lock.
 const periods=await q("SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation r ON r.company_id=d.company_id AND r.draft_id=d.id WHERE d.company_id=? AND r.state IN ('Closing','Sealed')",[company]);
 if(!periods.length)return;
 const locked=new Set(periods.map(x=>x.period));
 for(const instant of [request.occurred_at,...(request.pair_out_at?[request.pair_out_at]:[])]){
  const sealed=await sealedPeriodForPunch(q,company,request.employee_id,instant);
  if(sealed)throw fail(`Period ${sealed} is sealed.`);
  const shifts=await q('SELECT shift_date FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND capture_start<=? AND capture_end>?',[company,request.employee_id,instant,instant]);
  if(shifts.length){
   for(const shift of shifts){
    const period=shift.shift_date.slice(0,7);
    if(locked.has(period))throw fail(`Period ${period} is locked.`);
   }
   continue;
  }
  const candidates=new Set();
  const rows=await q('SELECT a.site_id,a.effective_from,a.effective_to,s.time_zone FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id WHERE a.company_id=? AND a.employee_id=?',[company,request.employee_id]);
  const versions=await q('SELECT site_id,time_zone,effective_from FROM site_time_zones WHERE company_id=?',[company]);
  let siteMatches=0;
  for(const row of rows){
   const history=versions.filter(v=>v.site_id===row.site_id);
   // The site's base zone applies before its first effective-dated version.
   for(const version of [{time_zone:row.time_zone,effective_from:null},...history]){
    let day;try{day=localDay(instant,version.time_zone)}catch{continue}
    if(row.effective_from>day||(row.effective_to&&row.effective_to<day)||(version.effective_from&&version.effective_from>day))continue;
    if(history.some(v=>(!version.effective_from||v.effective_from>version.effective_from)&&v.effective_from<=day))continue;
    siteMatches++;
    candidates.add(day);
   }
  }
  if(siteMatches!==1)throw fail('The employee site and time zone cannot be resolved unambiguously for this correction.');
  for(const day of candidates)if(locked.has(day.slice(0,7)))throw fail(`Period ${day.slice(0,7)} is locked.`);
 }
}
