// Exercises the denied-by-default candidate only in the ownership-guarded fixture.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import mssql from 'mssql';
import {EXPECTED_FLAG_MAINT_V6_PROC_SHA256,EXPECTED_FLAG_MAINT_V6_OPERATOR_SHA256} from '../../server/modules/attendance/flagMaintRollbackV6Migration.js';

export async function verifyV6Candidate({run,change,operator,operatorGuard,operatorName}){
 if(!/^[A-Za-z0-9_]+$/.test(operatorName))throw new Error('Invalid fixture operator.');
 await assert.rejects(operator.request().query(`${operatorGuard}\nEXEC dbo.inattend_fm_v6_execute_rollback N'66666666-6666-4666-8666-666666666666',N'44444444-4444-4444-8444-444444444444',N'fixture'`),error=>error.number===229);
 await assert.rejects(operator.request().query(`${operatorGuard}\nEXEC dbo.inattend_fm_v6_operator_rollback N'66666666-6666-4666-8666-666666666666',N'44444444-4444-4444-8444-444444444444',N'fixture'`),error=>error.number===229);
 const [signer]=await run(`SELECT (SELECT COUNT(*) FROM sys.crypt_properties p JOIN sys.certificates c ON c.thumbprint=p.thumbprint WHERE p.class=1 AND p.crypt_type=N'SPVC' AND p.major_id=OBJECT_ID(N'dbo.inattend_fm_v6_execute_rollback') AND c.name=N'inattend_flag_maint_v6_cert') signatures,
  (SELECT COUNT(*) FROM sys.crypt_properties p JOIN sys.certificates c ON c.thumbprint=p.thumbprint WHERE p.class=1 AND p.crypt_type=N'SPVC' AND p.major_id=OBJECT_ID(N'dbo.inattend_fm_v6_operator_rollback') AND c.name=N'inattend_flag_maint_v6_cert') operator_signature,
  (SELECT COUNT(*) FROM sys.database_principals p JOIN sys.certificates c ON p.sid=c.sid WHERE p.name=N'inattend_flag_maint_v6_signer' AND p.type=N'C' AND c.name=N'inattend_flag_maint_v6_cert' AND c.pvt_key_encryption_type=N'NA') binding,
  LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_fm_v6_execute_rollback'))),2)) body_hash,
  LOWER(CONVERT(VARCHAR(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_fm_v6_operator_rollback'))),2)) operator_hash`);
 assert.deepEqual(signer,{signatures:1,operator_signature:1,binding:1,body_hash:EXPECTED_FLAG_MAINT_V6_PROC_SHA256,operator_hash:EXPECTED_FLAG_MAINT_V6_OPERATOR_SHA256});
 await change(`GRANT EXECUTE ON OBJECT::dbo.inattend_fm_v8_operator_rollback TO [${operatorName}];`);
 await assert.rejects(operator.request().query(`${operatorGuard}\nEXEC dbo.inattend_fm_v6_execute_rollback N'66666666-6666-4666-8666-666666666666',N'44444444-4444-4444-8444-444444444444',N'fixture'`),error=>error.number===229);
 const attempt=async checkpoint=>{
  const tx=new mssql.Transaction(operator);await tx.begin();
  try{const req=new mssql.Request(tx).input('event',randomUUID()).input('checkpoint',checkpoint);
   const rows=(await req.query(`${operatorGuard}\nEXEC dbo.inattend_fm_v8_operator_rollback @event,@checkpoint,N'fixture'`)).recordset;
   await tx.rollback();return rows;
  }catch(error){try{await tx.rollback()}catch{}throw error;}
 };
 await change('REVOKE VIEW DEFINITION FROM inattend_flag_maint_v6_signer;');
 try{await assert.rejects(attempt('44444444-4444-4444-8444-444444444444'),error=>error.number===51050);}
 finally{await change('GRANT VIEW DEFINITION TO inattend_flag_maint_v6_signer;');}
 for(const [id,code] of [['11111111-1111-4111-8111-111111111111',51101],['77777777-7777-4777-8777-777777777777',51103],['88888888-8888-4888-8888-888888888888',51103],['99999999-9999-4999-8999-999999999999',51100]])
  await assert.rejects(attempt(id),error=>error.number===code);
 await change(`EXEC(N'CREATE SCHEMA p0_v6_hidden');
  EXEC(N'CREATE FUNCTION dbo.p0_v6_scope(@id nvarchar(64)) RETURNS TABLE WITH SCHEMABINDING AS RETURN SELECT 1 AS allowed WHERE @id IS NOT NULL');
  EXEC(N'CREATE SECURITY POLICY p0_v6_hidden.[policy] ADD FILTER PREDICATE dbo.p0_v6_scope(id) ON dbo.companies WITH (STATE=ON)');`);
 try{await assert.rejects(attempt('44444444-4444-4444-8444-444444444444'),error=>error.number===51051);}
 finally{await change('DROP SECURITY POLICY p0_v6_hidden.[policy]; DROP FUNCTION dbo.p0_v6_scope; DROP SCHEMA p0_v6_hidden;');}
 const checkpoint='cececece-cece-4ece-8ece-cececececece';
 await change(`BEGIN TRANSACTION; EXEC dbo.inattend_fm_v2_record_checkpoint N'${checkpoint}',N'fixture'; COMMIT;
  INSERT dbo.module_flag_cutover_events(id,checkpoint_id,event_type,actor_id,reason,details_json,created_at) VALUES(N'fafafafa-fafa-4afa-8afa-fafafafafafa',N'${checkpoint}',N'CUTOVER',N'fixture',N'fixture',N'{}',N'2026-01-01T00:00:00Z');
  UPDATE dbo.tenant_module_flags_v2 SET row_version=1 WHERE id=N'synthetic-flag';`);
 await assert.rejects(attempt(checkpoint),error=>error.number===51058);
 await change("UPDATE dbo.tenant_module_flags_v2 SET row_version=2 WHERE id=N'synthetic-flag';");
 await change("EXEC(N'CREATE TRIGGER dbo.p0_rollback_event_failure ON dbo.module_flag_cutover_events AFTER INSERT AS THROW 51230, ''fixture failure'', 1');");
 try{
  const failed=await change(`SET NOCOUNT ON; SET XACT_ABORT OFF; DECLARE @code int=0,@state int=0; BEGIN TRY BEGIN TRANSACTION; EXECUTE AS USER=N'${operatorName}'; EXEC dbo.inattend_fm_v8_operator_rollback N'${randomUUID()}',N'${checkpoint}',N'fixture'; REVERT; COMMIT; END TRY BEGIN CATCH SET @code=ERROR_NUMBER(); SET @state=XACT_STATE(); IF @@TRANCOUNT>0 ROLLBACK; IF USER_NAME()=N'${operatorName}' REVERT; END CATCH; SELECT 'CODE='+CONVERT(varchar(10),@code); SELECT 'STATE='+CONVERT(varchar(10),@state); SELECT 'ORIGINAL='+CONVERT(varchar(10),COUNT(*)) FROM dbo.tenant_module_flags WHERE id=N'synthetic-flag' AND is_enabled=1 AND row_version=1; SELECT 'EVENTS='+CONVERT(varchar(10),COUNT(*)) FROM dbo.module_flag_cutover_events WHERE checkpoint_id=N'${checkpoint}' AND event_type=N'ROLLBACK';`);
  assert.ok(failed.includes('CODE=51230') && (failed.includes('STATE=-1') || failed.includes('STATE=0')) && failed.includes('ORIGINAL=1') && failed.includes('EVENTS=0'),'failed rollback audit insert must leave no committable partial transaction');
 }finally{await change('DROP TRIGGER dbo.p0_rollback_event_failure');}
 assert.equal((await attempt(checkpoint))[0].flags_restored,1);
 await change(`INSERT dbo.tenant_module_flags_v2(id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,effective_from,disabled_reason,row_version,updated_by,updated_at)
  VALUES(REPLICATE(N'x',64)+N' ',N'synthetic-t',NULL,N'LONG_FIXTURE',1,1,NULL,NULL,NULL,1,NULL,N'2026-01-01T00:00:00Z');`);
 try{await assert.rejects(attempt(checkpoint),error=>error.number===51058);}
 finally{await change("DELETE FROM dbo.tenant_module_flags_v2 WHERE module_key=N'LONG_FIXTURE';");}
 return {deniedByDefault:true,operatorGrantedOnlyInFixture:true,directV6StillDenied:true,signature:true,missingDatabaseMetadataRejected:true,malformedCheckpointsRejected:4,crossSchemaRlsRejected:true,versionRegressionRejected:true,failedAuditCannotCommitPartialRollback:true,oversizedTrailingSpaceIdRejected:true,validRollbackAccepted:true};
}

export async function verifyV6Race({change,operator,operatorGuard}){
 const checkpoint='bcbcbcbc-bcbc-4bcb-8bcb-bcbcbcbcbcbc';
 await change(`BEGIN TRANSACTION; EXEC dbo.inattend_fm_v2_record_checkpoint N'${checkpoint}',N'fixture'; COMMIT;
  INSERT dbo.module_flag_cutover_events(id,checkpoint_id,event_type,actor_id,reason,details_json,created_at) VALUES(N'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',N'${checkpoint}',N'CUTOVER',N'fixture',N'fixture',N'{}',N'2026-01-01T00:00:00Z');
  UPDATE dbo.tenant_module_flags_v2 SET is_enabled=1,row_version=3 WHERE id=N'synthetic-flag';`);
 const attempt=async()=>{
  const tx=new mssql.Transaction(operator);await tx.begin();
  try{const req=new mssql.Request(tx).input('event',randomUUID()).input('checkpoint',checkpoint);
   const rows=(await req.query(`${operatorGuard}\nEXEC dbo.inattend_fm_v8_operator_rollback @event,@checkpoint,N'fixture'`)).recordset;
   await tx.commit();return rows;
  }catch(error){try{await tx.rollback()}catch{}throw error;}
 };
 const results=await Promise.allSettled([attempt(),attempt()]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(results.find(r=>r.status==='rejected')?.reason?.number,51056);
 const state=await change(`SET NOCOUNT ON; SELECT 'EVENTS='+CONVERT(VARCHAR(10),COUNT(*)) FROM dbo.module_flag_cutover_events WHERE checkpoint_id=N'${checkpoint}' AND event_type=N'ROLLBACK'; SELECT 'RESTORED='+CONVERT(VARCHAR(10),COUNT(*)) FROM dbo.tenant_module_flags WHERE id=N'synthetic-flag' AND is_enabled=1 AND row_version=3;`);
 assert.ok(state.includes('EVENTS=1')&&state.includes('RESTORED=1'));
 return {winnerCount:1,loserError:51056,events:1,restored:1};
}
