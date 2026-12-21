// Direct restricted-identity checks of migration 0112; HTTP workflow gates stay closed.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function exerciseSealedPeriods({q,db,names,data}){
 const company=data.companies[0],employee=data.employees[0],now=data.now,type=randomUUID(),draft=randomUUID(),oldComp=randomUUID(),oldEnc=randomUUID();
 await q('INSERT INTO leave_types(id,company_id,code,name,paid,tracks_balance,accrual,status,created_at,encashable) VALUES(?,?,?,?,?,?,?,?,?,?)',[type,company,'SEAL','Fixture',1,1,'none','Active',now,1]);
 await q('INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by) VALUES(?,?,?,?,?)',[draft,company,'2097-05',now,'fixture']);
 await q('INSERT INTO comp_off_requests(id,company_id,employee_id,work_date,hours_worked,credit_days,reason,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[oldComp,company,employee,'2097-05-10',8,1,'fixture','Pending',data.users[0],now]);
 await q('INSERT INTO leave_encashment_requests(id,company_id,employee_id,leave_type_id,days,period,reason,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[oldEnc,company,employee,type,1,'2097-05','fixture','Pending',data.users[0],now]);
 await q('INSERT INTO payroll_reconciliation(draft_id,company_id,state,changed_at,changed_by) VALUES(?,?,?,?,?)',[draft,company,'Sealed',now,'fixture']);
 for(const table of ['comp_off_requests','leave_encashment_requests'])await q(`GRANT SELECT, INSERT, UPDATE ON dbo.[${table}] TO [${names.runtime}]`);
 const scope={company_id:company,companies:[company],tenant_id:data.tenant};
 const run=(sql,args)=>db.scopedTransaction(scope,x=>x(sql,args));
 const comp=(id,date)=>run('INSERT INTO comp_off_requests(id,company_id,employee_id,work_date,hours_worked,credit_days,reason,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[id,company,employee,date,8,1,'fixture','Pending',data.users[0],now]);
 const enc=(id,period)=>run('INSERT INTO leave_encashment_requests(id,company_id,employee_id,leave_type_id,days,period,reason,status,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[id,company,employee,type,1,period,'fixture','Pending',data.users[0],now]);
 const compId=randomUUID(),encId=randomUUID();await comp(compId,'2096-01-15');await enc(encId,'2096-01');
 const blocked=fn=>assert.rejects(fn,error=>(error.number??error.originalError?.info?.number)===51000);
 await blocked(()=>comp(randomUUID(),'2097-05-01'));await blocked(()=>enc(randomUUID(),'2097-05'));
 await blocked(()=>comp(randomUUID(),'2096-02-30'));await blocked(()=>enc(randomUUID(),'2096-13'));
 await blocked(()=>run('UPDATE comp_off_requests SET work_date=? WHERE id=?',['2097-05-01',compId]));
 await blocked(()=>run('UPDATE leave_encashment_requests SET period=? WHERE id=?',['2097-05',encId]));
 await blocked(()=>run('UPDATE comp_off_requests SET work_date=? WHERE id=?',['2096-01-15',oldComp]));
 await blocked(()=>run('UPDATE leave_encashment_requests SET period=? WHERE id=?',['2096-01',oldEnc]));
 assert.equal((await run('SELECT id FROM comp_off_requests WHERE company_id=?',[company])).length,2);
 assert.equal((await run('SELECT id FROM leave_encashment_requests WHERE company_id=?',[company])).length,2);
 return {restrictedSqlIdentity:true,openWritesAccepted:true,sealedWritesRejected:true,invalidDatesRejected:true,updatesIntoAndOutOfSealedRejected:true};
}
