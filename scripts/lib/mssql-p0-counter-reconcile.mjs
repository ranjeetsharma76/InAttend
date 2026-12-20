import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {translateSqlForProvider} from '../../server/db-dialect.js';
import {reconcileMssqlCompanyCounter} from './mssql-company-counter-reconcile.mjs';

// The supplied pool, guard, and company are from the owned disposable fixture.
export async function verifyP0CounterReconcile({q,pool,guard,driver,company}){
 const read=async()=>Number((await q("EXECUTE AS USER=N'dbo'; SELECT company_count FROM dbo.inattend_bootstrap_counters WHERE id=1; REVERT;"))[0].company_count);
 const original=await read();
 await q("EXECUTE AS USER=N'dbo'; UPDATE dbo.inattend_bootstrap_counters SET company_count=company_count+1 WHERE id=1; REVERT;");
 const transaction=async fn=>{
  const tx=new driver.Transaction(pool);await tx.begin();
  try{
   const execute=async(sql,args=[])=>{const req=new driver.Request(tx);args.forEach((value,index)=>req.input(`p${index}`,value));
    return (await req.query(`${guard}\n${translateSqlForProvider('mssql',sql)}`)).recordset||[]};
   const result=await fn(execute);await tx.commit();return result;
  }catch(error){try{await tx.rollback()}catch{}throw error}
 };
 await assert.rejects(reconcileMssqlCompanyCounter({transaction,reason:'fixture repair',audit:async()=>{throw Error('fixture audit failure')}}),/fixture audit failure/);
 assert.equal(await read(),original+1,'audit failure must roll back counter');
 const result=await reconcileMssqlCompanyCounter({transaction,reason:'fixture repair',audit:async(q,event)=>{
  assert.equal(event.before,original+1);assert.equal(event.after,original);
  await q('INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',
   [randomUUID(),company,'fixture','company.counter_reconciled','fixture',new Date().toISOString()]);return true;
 }});
 assert.deepEqual(result,{changed:true,companyCount:original});assert.equal(await read(),original);
 return true;
}
