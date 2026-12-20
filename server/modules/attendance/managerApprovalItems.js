import {isFlagActive} from '../flags/flagsCache.js';
import {approvalTeamPredicate} from './approvalTeamScope.js';
import {getEffectiveManagerEmployeeIds} from '../../security-governance.js';
import {localPartsInZone} from '../../../shared/attendance/punchCalculator.js';
import {DEFAULT_TIME_ZONE} from '../../database.js';

// Uses the same scope, feature gates and pending predicates as managerApprovals.
export async function managerApprovalItems(q,user,flags,employeeId){
 if(!employeeId||!user.roles.includes('manager'))return [];
 const c=user.company_id,tree=await approvalTeamPredicate(q,c,employeeId,'x.employee_id','x.company_id');
 const specs=[
  ['leave','leave_requests','submitted_at','MOD_LEAVE','x.start_date AS target_date',''],
  ['regularizations','regularization_requests','submitted_at',null,'x.occurred_at AS target_raw',''],
  ['workModes','work_mode_requests','submitted_at','MOD_ON_DUTY','x.start_date AS target_date',''],
  ['holidays','holiday_requests','submitted_at','MOD_LEAVE','oh.holiday_date AS target_date',' JOIN optional_holidays oh ON oh.id=x.holiday_id AND oh.company_id=x.company_id'],
  ['compOff','comp_off_requests','submitted_at','MOD_LEAVE','x.work_date AS target_date',''],
  ['overtime','overtime_requests','submitted_at','MOD_OVERTIME','roster.shift_date AS target_date',' JOIN active_shift_rosters roster ON roster.id=x.roster_id AND roster.company_id=x.company_id'],
  ['expenses','expense_claims','created_at','MOD_EXPENSES_LOANS','x.claim_date AS target_date',''],
  ['loans','employee_loans','created_at','MOD_EXPENSES_LOANS','x.start_period AS target_date',''],
 ];
 const pages=[];
 for(const [key,table,date,flag,targetSel,extraJoin] of specs){
  if(flag&&!isFlagActive(flags,flag))continue;
  const finance=key==='expenses'||key==='loans';
  const from=`FROM ${table} x JOIN employees e ON e.id=x.employee_id AND e.company_id=x.company_id${extraJoin}`;
  const extra=finance?'':" AND x.submitted_by<>? AND e.status='Active'";
  const rows=await q(`SELECT x.id,x.employee_id,e.display_name,x.${date} AS submitted_at,${targetSel} ${from} WHERE x.company_id=? AND ${tree} AND x.status='Pending'${extra} ORDER BY x.${date},x.id LIMIT 5`,finance?[c]:[c,user.id]);
  pages.push(rows.map(row=>({...row,category:key})));
 }
 if(isFlagActive(flags,'MOD_SHIFTS_ROSTER')){
  const first=await approvalTeamPredicate(q,c,employeeId,'x.requester_employee_id','x.company_id'),second=await approvalTeamPredicate(q,c,employeeId,'x.colleague_employee_id','x.company_id');
  const rows=await q(`SELECT x.id,x.requester_employee_id AS employee_id,x.colleague_employee_id AS colleague_id,e.display_name,ce.display_name AS colleague_name,x.created_at AS submitted_at,rr.shift_date AS target_date FROM shift_swap_requests x JOIN employees e ON e.id=x.requester_employee_id AND e.company_id=x.company_id JOIN employees ce ON ce.id=x.colleague_employee_id AND ce.company_id=x.company_id JOIN active_shift_rosters rr ON rr.id=x.requester_roster_id AND rr.company_id=x.company_id JOIN active_shift_rosters cr ON cr.id=x.colleague_roster_id AND cr.company_id=x.company_id WHERE x.company_id=? AND x.status='PendingManager' AND x.requester_employee_id<>? AND x.colleague_employee_id<>? AND (${first} OR ${second}) ORDER BY x.created_at,x.id LIMIT 5`,[c,employeeId,employeeId]);
  pages.push(rows.map(row=>({...row,category:'swaps'})));
 }
 const selected=pages.flat().sort((a,b)=>String(a.submitted_at).localeCompare(String(b.submitted_at))||String(a.id).localeCompare(String(b.id))).slice(0,20);
 const regRows=selected.filter(r=>r.category==='regularizations'&&r.target_raw);
 const regTz=new Map();
 if(regRows.length){
  const empIds=[...new Set(regRows.map(r=>r.employee_id))];
  const marks=empIds.map(()=>'?').join(',');
  const tzRows=await q(`SELECT a.employee_id,a.effective_from,s.time_zone FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id WHERE a.company_id=? AND a.employee_id IN (${marks}) ORDER BY a.effective_from DESC`,[c,...empIds]);
  for(const tr of tzRows){if(!regTz.has(tr.employee_id)&&tr.time_zone)regTz.set(tr.employee_id,tr.time_zone);}
 }
 const roots=new Set(await getEffectiveManagerEmployeeIds(q,c,employeeId));
 for(const row of selected){
  if(row.target_raw){
   const tz=regTz.get(row.employee_id)||DEFAULT_TIME_ZONE;
   try{row.target_date=localPartsInZone(row.target_raw,tz).date}catch{row.target_date=String(row.target_raw).slice(0,10)}
   delete row.target_raw;
  }
  row.scope='Extended';
  for(const id of [row.employee_id,row.colleague_id].filter(Boolean)){
   let current=id;const visited=new Set();
   for(let depth=1;depth<=4&&!visited.has(current);depth++){
    visited.add(current);
    const parent=await q('SELECT manager_employee_id FROM reporting_lines WHERE company_id=? AND employee_id=?',[c,current]);
    if(!parent.length)break;
    current=parent[0].manager_employee_id;
    if(current===employeeId){row.scope=depth===1?'Direct':`L${depth}`;break}
    if(roots.has(current)){row.scope='Delegated';break}
   }
   if(row.scope!=='Extended')break;
  }
  if(row.colleague_name)row.display_name+=` ↔ ${row.colleague_name}`;
  delete row.colleague_id;delete row.colleague_name;
 }
 return selected;
}
