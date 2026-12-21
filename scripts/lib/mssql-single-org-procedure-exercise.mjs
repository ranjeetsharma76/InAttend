import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {companyDiscoveryCandidates} from '../../server/mssql-company-discovery-candidates.js';
import {reviewSingleOrgProcedures} from './mssql-single-org-procedure-review.mjs';

export async function exerciseSingleOrgProcedureReview({q,execute,bootstrapPool,runtimePool,runtimeLogin,bootstrapLogins,data}){
 const inspect=()=>reviewSingleOrgProcedures({q,bootstrapQuery:(sql,args)=>execute(bootstrapPool,sql,args),runtimeQuery:(sql,args)=>execute(runtimePool,sql,args)});
 await q(`GRANT EXECUTE ON dbo.inattend_invalidate_password_resets TO [${runtimeLogin}]`);
 await q(`GRANT EXECUTE ON dbo.inattend_scoped_invalidate_password_resets TO [${runtimeLogin}]`);
 try{
  const baseline=await inspect();assert.deepEqual(baseline.problems,[]);assert.equal(baseline.proceduresChecked,14);assert.equal(baseline.releaseApproved,false);
  await q('GRANT EXECUTE ON dbo.inattend_company_discover_login TO public');
  try{assert.equal((await inspect()).ok,false,'Public procedure grant must be detected')}
  finally{await q('REVOKE EXECUTE ON dbo.inattend_company_discover_login FROM public')}
  await q("EXEC(N'ALTER PROCEDURE dbo.inattend_company_discover_login @value nvarchar(100), @company nvarchar(64) AS SELECT 1 id')");
  try{assert.equal((await inspect()).ok,false,'Altered discovery procedure must be detected')}
  finally{
   await q('DROP PROCEDURE dbo.inattend_company_discover_login');
   const sql=companyDiscoveryCandidates().inattend_company_discover_login.sql;
   await q(`EXEC(N'${sql.replaceAll("'","''")}')`);
   for(const login of bootstrapLogins)await q(`GRANT EXECUTE ON dbo.inattend_company_discover_login TO [${login}]`);
  }
  assert.equal((await inspect()).ok,true);
  const id=randomUUID(),token=`synthetic-${randomUUID()}`;
  await q('INSERT INTO password_reset_tokens(id,company_id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)',[id,data.companies[1],data.users[2],token,'2099-01-01T00:00:00.000Z',data.now]);
  await execute(runtimePool,'EXEC dbo.inattend_invalidate_password_resets ?,?,1',[data.users[2],data.companies[1]]);
  const remaining=await q('SELECT COUNT(*) n FROM password_reset_tokens WHERE id=?',[id]);
  assert.equal(Number(remaining[0].n),0,'This procedure currently accepts another company ID from a restricted runtime');
  return {...baseline,alteredProcedureDetected:true,publicGrantDetected:true,crossCompanyResetInvalidationPossible:true};
 }finally{await q(`REVOKE EXECUTE ON dbo.inattend_invalidate_password_resets FROM [${runtimeLogin}]; REVOKE EXECUTE ON dbo.inattend_scoped_invalidate_password_resets FROM [${runtimeLogin}]`)}
}
