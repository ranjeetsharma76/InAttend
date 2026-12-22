import {getOvertimePolicy} from './plant-shift-contractors.js';

// Both request paths share one allowance. Call inside a transaction after
// acquiring the company write lock used by policy and overtime submissions.
export async function checkOvertimeLimits(q,company,employee,date,minutes,source){
 const policy=await getOvertimePolicy(q,company);
 const prefix=date.slice(0,7);
 const self=await q("SELECT r.shift_date AS work_date,o.requested_minutes AS minutes FROM overtime_requests o JOIN active_shift_rosters r ON r.id=o.roster_id AND r.company_id=o.company_id WHERE o.company_id=? AND o.employee_id=? AND r.shift_date LIKE ? AND o.status IN ('Pending','Approved')",[company,employee,`${prefix}-%`]);
 const logged=await q("SELECT work_date,CASE WHEN status='Approved' THEN approved_ot_minutes ELSE recorded_ot_minutes END AS minutes FROM overtime_approvals WHERE company_id=? AND employee_id=? AND work_date LIKE ? AND status IN ('Pending','Approved')",[company,employee,`${prefix}-%`]);
 const other=source==='self'?logged:self;
 if(other.some(row=>row.work_date===date))throw Object.assign(new Error('An overtime request already exists for this date in the other overtime workflow.'),{status:409});
 const all=[...self,...logged];
 const day=all.filter(row=>row.work_date===date).reduce((n,row)=>n+Number(row.minutes||0),0);
 const month=all.reduce((n,row)=>n+Number(row.minutes||0),0);
 if(day+minutes>policy.dailyCapMinutes)throw Object.assign(new Error(`Daily overtime cap (${policy.dailyCapMinutes} min) would be exceeded (already ${day} min).`),{status:400});
 if(month+minutes>policy.monthlyCapMinutes)throw Object.assign(new Error(`Monthly overtime cap (${policy.monthlyCapMinutes} min) would be exceeded (already ${month} min in ${prefix}).`),{status:400});
 return policy;
}
