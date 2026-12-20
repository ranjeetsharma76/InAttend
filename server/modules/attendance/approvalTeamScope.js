import {getEffectiveManagerEmployeeIds} from '../../security-governance.js';

// The expressions supplied by callers are fixed application-owned SQL identifiers.
// Only server-resolved UUIDs enter the query text; UNION bounds traversal to L1–L4.
export async function approvalTeamPredicate(q,company,managerId,employeeExpression,companyExpression){
 const roots=await getEffectiveManagerEmployeeIds(q,company,managerId);
 if(roots.length>5000||roots.some(id=>!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)))throw Object.assign(new Error('Invalid or excessive reporting scope.'),{status:422});
 const ids=roots.map(id=>`'${id}'`).join(','),branches=[];
 for(let depth=1;depth<=4;depth++){
  let sql=`SELECT r${depth}.employee_id FROM reporting_lines r1`;
  for(let n=2;n<=depth;n++)sql+=` JOIN reporting_lines r${n} ON r${n}.company_id=r1.company_id AND r${n}.manager_employee_id=r${n-1}.employee_id`;
  branches.push(sql+` WHERE r1.company_id=${companyExpression} AND r1.manager_employee_id IN (${ids})`);
 }
 return `(${employeeExpression} IN (${branches.join(' UNION ')}) AND ${employeeExpression}<>'${managerId}')`;
}
