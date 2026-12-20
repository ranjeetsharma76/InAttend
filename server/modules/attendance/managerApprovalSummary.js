import {isFlagActive} from '../flags/flagsCache.js';
import {getEffectiveManagerEmployeeIds} from '../../security-governance.js';
import {approvalTeamPredicate} from './approvalTeamScope.js';

// Counts only requests the current manager can reach through an existing decision route.
export async function managerApprovals(q,user,flags,employeeId){
 const keys=['leave','regularizations','workModes','holidays','overtime','compOff','swaps','expenses','loans'];
 const zero=()=>Object.fromEntries(keys.map(k=>[k,0]));
 const direct=zero(),assigned=zero();
 if(!employeeId||!user.roles.includes('manager'))return {direct,allAssigned:assigned,directTotal:0,totalPending:0};
 const c=user.company_id,roots=await getEffectiveManagerEmployeeIds(q,c,employeeId);
 if(roots.length>5000)throw Object.assign(new Error('Too many delegated managers; narrow the scope.'),{status:422});
 async function count(table,status,ids,{extra='',active=true}={}){
  const ms=ids.map(()=>'?').join(',');
  const rows=await q(`SELECT COUNT(DISTINCT x.id) AS n FROM ${table} x JOIN reporting_lines rl ON rl.employee_id=x.employee_id AND rl.company_id=x.company_id JOIN employees e ON e.id=x.employee_id AND e.company_id=x.company_id ${extra} WHERE x.company_id=? AND rl.manager_employee_id IN (${ms}) AND x.status=? AND x.employee_id<>? AND x.submitted_by<>?${active?" AND e.status='Active'":''}`,[c,...ids,status,employeeId,user.id]);
  return Number(rows[0]?.n||0);
 }
 const leave=isFlagActive(flags,'MOD_LEAVE'),duty=isFlagActive(flags,'MOD_ON_DUTY'),ot=isFlagActive(flags,'MOD_OVERTIME'),shifts=isFlagActive(flags,'MOD_SHIFTS_ROSTER'),expenses=isFlagActive(flags,'MOD_EXPENSES_LOANS');
 const specs=[['leave','leave_requests',leave,'Pending',true],['regularizations','regularization_requests',true,'Pending',false],['workModes','work_mode_requests',duty,'Pending',false],['holidays','holiday_requests',leave,'Pending',false],['compOff','comp_off_requests',leave,'Pending',false],['overtime','overtime_requests',ot,'Pending',false]];
 for(const [key,table,enabled,status,delegated] of specs){if(!enabled)continue;const extra=key==='overtime'?'JOIN active_shift_rosters roster ON roster.id=x.roster_id AND roster.company_id=x.company_id':'';direct[key]=await count(table,status,[employeeId],{extra});assigned[key]=delegated&&roots.length>1?await count(table,status,roots,{extra}):direct[key]}
 const tree=await approvalTeamPredicate(q,c,employeeId,'x.employee_id','x.company_id');
 for(const [key,table,enabled] of [['leave','leave_requests',leave],['regularizations','regularization_requests',true],['workModes','work_mode_requests',duty],['holidays','holiday_requests',leave],['compOff','comp_off_requests',leave],['overtime','overtime_requests',ot]])if(enabled){const extra=key==='overtime'?'JOIN active_shift_rosters roster ON roster.id=x.roster_id AND roster.company_id=x.company_id':'';const rows=await q(`SELECT COUNT(*) AS n FROM ${table} x JOIN employees e ON e.id=x.employee_id AND e.company_id=x.company_id ${extra} WHERE x.company_id=? AND ${tree} AND x.status='Pending' AND x.submitted_by<>? AND e.status='Active'`,[c,user.id]);assigned[key]=Number(rows[0]?.n||0)}
 if(shifts){const base="FROM shift_swap_requests x JOIN active_shift_rosters rr ON rr.id=x.requester_roster_id AND rr.company_id=x.company_id JOIN active_shift_rosters cr ON cr.id=x.colleague_roster_id AND cr.company_id=x.company_id WHERE x.company_id=? AND x.status='PendingManager' AND x.requester_employee_id<>? AND x.colleague_employee_id<>?";const directRows=await q(`SELECT COUNT(DISTINCT x.id) AS n ${base} AND EXISTS (SELECT 1 FROM reporting_lines rl WHERE rl.company_id=x.company_id AND rl.manager_employee_id=? AND rl.employee_id IN (x.requester_employee_id,x.colleague_employee_id))`,[c,employeeId,employeeId,employeeId]);const first=await approvalTeamPredicate(q,c,employeeId,'x.requester_employee_id','x.company_id'),second=await approvalTeamPredicate(q,c,employeeId,'x.colleague_employee_id','x.company_id');const treeRows=await q(`SELECT COUNT(DISTINCT x.id) AS n ${base} AND (${first} OR ${second})`,[c,employeeId,employeeId]);direct.swaps=Number(directRows[0]?.n||0);assigned.swaps=Number(treeRows[0]?.n||0)}
 if(expenses){for(const [key,table] of [['expenses','expense_claims'],['loans','employee_loans']]){const sql=ids=>`SELECT COUNT(DISTINCT x.id) AS n FROM ${table} x JOIN reporting_lines rl ON rl.employee_id=x.employee_id AND rl.company_id=x.company_id WHERE x.company_id=? AND rl.manager_employee_id IN (${ids.map(()=>'?').join(',')}) AND x.status='Pending' AND x.employee_id<>?`;direct[key]=Number((await q(sql([employeeId]),[c,employeeId,employeeId]))[0]?.n||0);assigned[key]=Number((await q(`SELECT COUNT(*) AS n FROM ${table} x WHERE x.company_id=? AND ${tree} AND x.status='Pending'`,[c]))[0]?.n||0)}}
 return {direct,allAssigned:assigned,directTotal:keys.reduce((s,k)=>s+direct[k],0),totalPending:keys.reduce((s,k)=>s+assigned[k],0)};
}
