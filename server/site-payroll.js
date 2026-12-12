import {assertEmployeeSitePeriod} from './site-scope.js';
const fail=(message,status)=>Object.assign(new Error(message),{status});
// A site with only transferred or partial-period employees must still be able
// to acknowledge that company payroll needs to review those excluded records.
export async function siteHasPeriodAssignments(q,company,period,scope){
 if(!scope)return true;
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))throw fail('Invalid payroll period.',400);
 const start=period+'-01',next=new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5,7)),1)).toISOString().slice(0,10),marks=scope.map(()=>'?').join(',');
 const rows=await q(`SELECT a.id FROM employee_assignments a JOIN employments m ON m.id=a.employment_id AND m.company_id=a.company_id AND m.employee_id=a.employee_id WHERE a.company_id=? AND a.site_id IN (${marks}) AND a.effective_from<? AND (a.effective_to IS NULL OR a.effective_to>=?) AND m.start_date<? AND (m.end_date IS NULL OR m.end_date>=?) AND (m.end_date IS NULL OR a.effective_from<=m.end_date) AND (a.effective_to IS NULL OR m.start_date<=a.effective_to) LIMIT 1`,[company,...scope,next,start,next,start]);return rows.length>0;
}

// Aggregate payroll rows may include arrears from earlier periods. Authorize
// every source period before returning the row, not just the target period.
export async function filterSitePayroll(q,company,calculation,scope){
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(calculation?.period||'')||!Array.isArray(calculation.records)||!Array.isArray(calculation.arrears))throw fail('Invalid payroll calculation.',409);
 const byEmployee=new Map();for(const a of calculation.arrears){if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(a.sourcePeriod||''))throw fail('Invalid arrears period.',409);if(!byEmployee.has(a.employeeId))byEmployee.set(a.employeeId,new Set());byEmployee.get(a.employeeId).add(a.sourcePeriod)}
 const visible=[];for(const row of calculation.records){try{for(const period of new Set([calculation.period,...(byEmployee.get(row.employeeId)||[])]))await assertEmployeeSitePeriod(q,company,row.employeeId,period,scope);visible.push(row)}catch(e){if(e.status!==404)throw e}}
 return visible;
}
