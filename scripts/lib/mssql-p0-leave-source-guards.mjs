// Restricted, marker-guarded synthetic SQL Server fixture only.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function verifyP0LeaveSourceGuards({q,companyA,companyB,employeeB}) {
 const now=new Date().toISOString(),type=randomUUID(),comp=randomUUID(),encash=randomUUID(),oldComp=randomUUID(),oldEncash=randomUUID(),draft=randomUUID();
 await q(2,'INSERT INTO leave_types(id,company_id,code,name,paid,tracks_balance,accrual,status,created_at,encashable) VALUES(?,?,?,?,?,?,?,?,?,?)',[type,companyB,'P0-ENC','Fixture',1,1,'none','Active',now,1]);
 const insertComp=(id,date)=>q(2,'INSERT INTO comp_off_requests(id,company_id,employee_id,work_date,hours_worked,credit_days,reason,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[id,companyB,employeeB,date,8,1,'fixture','Pending','fixture',now]);
 const insertEncash=(id,period)=>q(2,'INSERT INTO leave_encashment_requests(id,company_id,employee_id,leave_type_id,days,period,reason,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[id,companyB,employeeB,type,1,period,'fixture','Pending','fixture',now]);
 try{await insertComp(comp,'2096-01-15');await insertEncash(encash,'2096-01');
  await insertComp(oldComp,'2095-04-15');await insertEncash(oldEncash,'2095-04');}
 catch(error){throw new Error('Open-period fixture setup failed.',{cause:error})}
 await q(2,'INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by) VALUES(?,?,?,?,?)',[draft,companyB,'2095-04',now,'fixture']);
 await q(2,'INSERT INTO payroll_reconciliation(draft_id,company_id,state,changed_at,changed_by) VALUES(?,?,?,?,?)',[draft,companyB,'Sealed',now,'fixture']);
 const blocked=async fn=>assert.rejects(fn(),error=>(error.number??error.originalError?.info?.number)===51000);
 await blocked(()=>insertComp(randomUUID(),'2097-05-01'));
 await blocked(()=>insertEncash(randomUUID(),'2097-05'));
 await blocked(()=>insertComp(randomUUID(),'2096-02-30'));
 await blocked(()=>insertEncash(randomUUID(),'2096-13'));
 await blocked(()=>q(2,'UPDATE comp_off_requests SET work_date=? WHERE id=?',['2097-05-01',comp]));
 await blocked(()=>q(2,'UPDATE leave_encashment_requests SET period=? WHERE id=?',['2097-05',encash]));
 await blocked(()=>q(2,'UPDATE comp_off_requests SET work_date=? WHERE id=?',['2096-01-15',oldComp]));
 await blocked(()=>q(2,'UPDATE leave_encashment_requests SET period=? WHERE id=?',['2096-01',oldEncash]));
 assert.equal((await q(1,'SELECT id FROM comp_off_requests WHERE company_id=?',[companyB])).length,0);
 assert.equal((await q(1,'SELECT id FROM leave_encashment_requests WHERE company_id=?',[companyB])).length,0);
 assert.equal((await q(2,'SELECT id FROM comp_off_requests WHERE company_id=? AND id IN (?,?)',[companyB,comp,oldComp])).length,2);
 return {openWritesAccepted:true,sealedInsertsRejected:true,invalidDatesRejected:true,movingIntoAndOutOfSealedRejected:true,crossCompanyHidden:true};
}
