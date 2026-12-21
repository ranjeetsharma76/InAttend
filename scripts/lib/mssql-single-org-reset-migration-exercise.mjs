import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import mssql from 'mssql';

export async function exerciseScopedResetMigration({q,db,data,runtimeLogin,fixture,execute}){
 const proc='inattend_scoped_invalidate_password_resets',ids=[randomUUID(),randomUUID(),randomUUID()];
 await q(`GRANT EXECUTE ON dbo.${proc} TO [${runtimeLogin}]`);
 try{
  const signer=await q("SELECT type,(SELECT COUNT(*) FROM sys.database_role_members WHERE member_principal_id=p.principal_id) roles,(SELECT COUNT(*) FROM sys.database_permissions d WHERE d.grantee_principal_id=p.principal_id AND d.state IN ('G','W') AND NOT (d.class=1 AND d.major_id=OBJECT_ID(N'dbo.password_reset_tokens') AND d.minor_id=0 AND d.permission_name IN ('SELECT','DELETE'))) extra_grants,(SELECT COUNT(*) FROM sys.database_permissions d WHERE d.grantee_principal_id=p.principal_id AND d.state='G' AND d.class=1 AND d.major_id=OBJECT_ID(N'dbo.password_reset_tokens') AND d.minor_id=0 AND d.permission_name IN ('SELECT','DELETE')) token_grants FROM sys.database_principals p WHERE name=N'inattend_scoped_reset_signer'");
  assert.equal(signer.length,1);assert.equal(signer[0].type,'C');assert.equal(signer[0].roles,0);assert.equal(signer[0].extra_grants,0);assert.equal(signer[0].token_grants,2);
  for(let i=0;i<3;i++)await q('INSERT INTO password_reset_tokens(id,company_id,user_id,token_hash,expires_at,created_at,used_at) VALUES(?,?,?,?,?,?,?)',[ids[i],data.companies[i===1?1:0],data.users[i===1?2:0],`fixture-migrated-${randomUUID()}`,'2099-01-01T00:00:00.000Z',data.now,i===2?data.now:null]);
  const unscoped=await new mssql.ConnectionPool({server:'127.0.0.1',database:fixture.intent.names.database,user:runtimeLogin,password:fixture.passwords.runtime,options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}}).connect();
  try{await assert.rejects(execute(unscoped,`EXEC dbo.${proc} ?,?,1`,[data.users[0],data.companies[0]]),/Verified company scope required/i)}finally{await unscoped.close()}
  const identity={company_id:data.companies[0],companies:[data.companies[0]],tenant_id:data.tenant};
  const invoke=(user,company,unused=1)=>db.scopedTransaction(identity,query=>query(`EXEC dbo.${proc} ?,?,?`,[user,company,unused]));
  await assert.rejects(invoke(data.users[2],data.companies[1]),/Verified company scope required/i);
  assert.equal(Number((await q('SELECT COUNT(*) n FROM password_reset_tokens WHERE id=?',[ids[1]]))[0].n),1);
  assert.equal(Number((await invoke(data.users[0],data.companies[0]))[0].deleted_count),1);
  assert.equal(Number((await q('SELECT COUNT(*) n FROM password_reset_tokens WHERE id=?',[ids[2]]))[0].n),1);
  assert.equal(Number((await invoke(data.users[0],data.companies[0],0))[0].deleted_count),1);
  assert.equal(Number((await invoke(data.users[0],data.companies[0],0))[0].deleted_count),0);
  const [permissions]=await db.scopedTransaction(identity,query=>query("SELECT HAS_PERMS_BY_NAME(N'dbo.password_reset_tokens',N'OBJECT',N'DELETE') can_delete"));
  assert.ok(permissions.can_delete===0||permissions.can_delete===false);
  return {migration:113,sameCompanyAccepted:true,crossCompanyRejected:true,missingContextRejected:true,usedTokenHandling:true,idempotent:true,runtimeTableDeleteDenied:true,signerHasOnlyTokenSelectDelete:true};
 }finally{await q(`REVOKE EXECUTE ON dbo.${proc} FROM [${runtimeLogin}]`)}
}
