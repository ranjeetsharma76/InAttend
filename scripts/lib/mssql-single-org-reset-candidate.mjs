// Disposable-only proof: this creates no production migration or grant.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function exerciseScopedResetCandidate({q,db,data,runtimeLogin}){
 const certificate='inattend_fixture_reset_scope_cert',signer='inattend_fixture_reset_scope_signer',proc='inattend_fixture_scoped_reset_invalidation',secret='FixtureOnly#93047820';
 await q(`CREATE CERTIFICATE ${certificate} ENCRYPTION BY PASSWORD=N'${secret}' WITH SUBJECT=N'Disposable scoped reset exercise'; CREATE USER ${signer} FROM CERTIFICATE ${certificate}; REVOKE CONNECT FROM ${signer}; GRANT SELECT,DELETE ON dbo.password_reset_tokens TO ${signer}`);
 const sql=`CREATE PROCEDURE dbo.${proc} @user_id NVARCHAR(64), @company_id NVARCHAR(64), @unused_only BIT = 1 AS BEGIN SET NOCOUNT ON; IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,'Verified company scope required.',1; DELETE FROM dbo.password_reset_tokens WHERE user_id=@user_id AND company_id=@company_id AND (@unused_only=0 OR used_at IS NULL); SELECT @@ROWCOUNT AS deleted_count; END`;
 await q(`EXEC(N'${sql.replaceAll("'","''")}')`);
 await q(`REVOKE EXECUTE ON dbo.${proc} FROM public; ADD SIGNATURE TO OBJECT::dbo.${proc} BY CERTIFICATE ${certificate} WITH PASSWORD=N'${secret}'; ALTER CERTIFICATE ${certificate} REMOVE PRIVATE KEY; GRANT EXECUTE ON dbo.${proc} TO [${runtimeLogin}]`);
 const ids=[randomUUID(),randomUUID()];
 for(let i=0;i<2;i++)await q('INSERT INTO password_reset_tokens(id,company_id,user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)',[ids[i],data.companies[i],data.users[i?2:0],`fixture-scoped-${randomUUID()}`,'2099-01-01T00:00:00.000Z',data.now]);
 const identity={company_id:data.companies[0],companies:[data.companies[0]],tenant_id:data.tenant};
 const invoke=(user,company)=>db.scopedTransaction(identity,query=>query(`EXEC dbo.${proc} ?,?,1`,[user,company]));
 await assert.rejects(invoke(data.users[2],data.companies[1]),/Verified company scope required/i);
 assert.equal(Number((await q('SELECT COUNT(*) n FROM password_reset_tokens WHERE id=?',[ids[1]]))[0].n),1);
 assert.equal(Number((await invoke(data.users[0],data.companies[0]))[0].deleted_count),1);
 const [permissions]=await db.scopedTransaction(identity,query=>query("SELECT HAS_PERMS_BY_NAME(N'dbo.password_reset_tokens',N'OBJECT',N'DELETE') can_delete"));
 assert.ok(permissions.can_delete===0||permissions.can_delete===false);
 return {candidateOnly:true,sameCompanyAccepted:true,crossCompanyRejected:true,runtimeTableDeleteDenied:true};
}
