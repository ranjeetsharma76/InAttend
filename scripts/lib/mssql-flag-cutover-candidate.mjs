// Disposable-only prototypes; never registers a migration or grants production access.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID,randomBytes} from 'node:crypto';

export async function setupCutoverCandidates({admin,pool,guard,operator}){
 if(!/^[A-Za-z0-9_]+$/.test(operator))throw Error('Invalid fixture operator.');
 const load=name=>readFileSync(new URL(name,import.meta.url),'utf8');
 const lit=s=>`N'${s.replaceAll("'","''")}'`,pw=randomBytes(24).toString('hex');
 const tables=['companies','inattend_company_tenants','inattend_tenants','module_flag_audit','tenant_module_flags','tenant_module_flags_v2','module_flag_cutover_checkpoints','module_flag_cutover_events'];
 await admin(`EXEC sys.sp_executesql ${lit(load('./mssql-flag-cutover-event-candidate.sql'))};
  EXEC sys.sp_executesql ${lit(load('./mssql-flag-checkpoint-candidate.sql'))};
  CREATE CERTIFICATE p0_cutover_cert ENCRYPTION BY PASSWORD='${pw}' WITH SUBJECT='Fixture cutover';
  CREATE USER p0_cutover_signer FROM CERTIFICATE p0_cutover_cert; REVOKE CONNECT FROM p0_cutover_signer;
  GRANT VIEW DEFINITION TO p0_cutover_signer; GRANT VIEW DEFINITION ON SCHEMA::dbo TO p0_cutover_signer;
  ${tables.map(t=>`GRANT SELECT ON OBJECT::dbo.${t} TO p0_cutover_signer;`).join('\n')}
  GRANT INSERT ON OBJECT::dbo.module_flag_cutover_events TO p0_cutover_signer;
  GRANT ALTER ON OBJECT::dbo.tenant_module_flags TO p0_cutover_signer;
  GRANT REFERENCES ON OBJECT::dbo.inattend_tenants TO p0_cutover_signer;
  GRANT EXECUTE ON OBJECT::dbo.inattend_fm_v2_record_checkpoint TO p0_cutover_signer;
  ADD SIGNATURE TO OBJECT::dbo.inattend_fixture_record_flag_cutover BY CERTIFICATE p0_cutover_cert WITH PASSWORD='${pw}';
  ADD SIGNATURE TO OBJECT::dbo.inattend_fixture_flag_checkpoint BY CERTIFICATE p0_cutover_cert WITH PASSWORD='${pw}';
  ALTER CERTIFICATE p0_cutover_cert REMOVE PRIVATE KEY;
  DENY EXECUTE ON OBJECT::dbo.inattend_fm_v2_record_checkpoint TO public;
  REVOKE EXECUTE ON dbo.inattend_fixture_record_flag_cutover FROM public; REVOKE EXECUTE ON dbo.inattend_fixture_flag_checkpoint FROM public;`);
 await assert.rejects(pool.request().query(`${guard} EXEC dbo.inattend_fixture_record_flag_cutover N'1',N'2',N'test'`),e=>e.number===229);
 await assert.rejects(pool.request().query(`${guard} EXEC dbo.inattend_fixture_flag_checkpoint N'1',N'test'`),e=>e.number===229);
 await assert.rejects(pool.request().query(`${guard} EXEC dbo.inattend_fm_v2_record_checkpoint N'1',N'test'`),e=>e.number===229);
 await admin(`GRANT EXECUTE ON dbo.inattend_fixture_record_flag_cutover TO [${operator}]; GRANT EXECUTE ON dbo.inattend_fixture_flag_checkpoint TO [${operator}];`);
 const permissions=(await pool.request().query(`${guard} SELECT HAS_PERMS_BY_NAME(N'dbo.tenant_module_flags',N'OBJECT',N'ALTER') AS ddl,HAS_PERMS_BY_NAME(N'dbo.module_flag_cutover_events',N'OBJECT',N'INSERT') AS event_insert`)).recordset[0];
 assert.deepEqual(permissions,{ddl:0,event_insert:0});
}

export async function fixtureCheckpoint(db){
 const id=randomUUID();const rows=await db.transaction(q=>q('EXEC dbo.inattend_fixture_flag_checkpoint ?,?',[id,'fixture']));
 assert.equal(rows[0].checkpoint_id,id);return {checkpointId:id,flags:Number(rows[0].flags),companies:Number(rows[0].companies)};
}

export async function testCutoverCandidate({admin,pool,db,guard,operator,checkpoint}){
 const call=id=>db.transaction(q=>q('EXEC dbo.inattend_fixture_record_flag_cutover ?,?,?',[randomUUID(),id,'fixture']));
 await assert.rejects(pool.request().query(`${guard} EXEC dbo.inattend_fixture_record_flag_cutover N'${randomUUID()}',N'${checkpoint}',N'fixture'`),e=>e.number===51200);
 const state=async()=>admin(`SET NOCOUNT ON; SELECT 'FK='+OBJECT_NAME(fk.referenced_object_id) FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=fk.object_id JOIN sys.columns c ON c.object_id=fc.parent_object_id AND c.column_id=fc.parent_column_id WHERE fk.parent_object_id=OBJECT_ID(N'dbo.tenant_module_flags') AND c.name=N'tenant_id'; SELECT 'EVENTS='+CONVERT(VARCHAR(10),COUNT(*)) FROM dbo.module_flag_cutover_events WHERE event_type=N'CUTOVER';`);
 const reject=async(id,code)=>{await assert.rejects(call(id),e=>e.number===code);const s=await state();assert.ok(s.includes('FK=companies')&&s.includes('EVENTS=0'))};
 await reject(randomUUID(),51205);
 await admin("UPDATE dbo.tenant_module_flags_v2 SET mode_code=N'changed ' WHERE id=N'fa'");
 try{await reject(checkpoint,51207);await assert.rejects(fixtureCheckpoint(db),e=>e.number===51225)}
 finally{await admin("UPDATE dbo.tenant_module_flags_v2 SET mode_code=NULL WHERE id=N'fa'")}
 for(const [mutate,restore] of [
  ["UPDATE dbo.tenant_module_flags_v2 SET disabled_reason=N'__NULL__' WHERE id=N'fa'","UPDATE dbo.tenant_module_flags_v2 SET disabled_reason=NULL WHERE id=N'fa'"],
  ["UPDATE dbo.tenant_module_flags_v2 SET updated_at=N'2026-01-01T00:00:00.123457Z' WHERE id=N'fa'","UPDATE dbo.tenant_module_flags_v2 SET updated_at=N'2026-01-01T00:00:00.123456Z' WHERE id=N'fa'"]
 ]){await admin(mutate);try{await assert.rejects(fixtureCheckpoint(db),e=>e.number===51225)}finally{await admin(restore)}}
 const afterFailed=await admin("SET NOCOUNT ON; SELECT 'CHECKPOINTS='+CONVERT(VARCHAR(10),COUNT(*)) FROM dbo.module_flag_cutover_checkpoints;");
 assert.ok(afterFailed.includes('CHECKPOINTS=1'));
 await admin("UPDATE dbo.tenant_module_flags SET is_enabled=0 WHERE id=N'fa'");
 try{await reject(checkpoint,51207)}finally{await admin("UPDATE dbo.tenant_module_flags SET is_enabled=1 WHERE id=N'fa'")}
 await admin('REVOKE VIEW DEFINITION FROM p0_cutover_signer;');
 try{await reject(checkpoint,51202);await assert.rejects(fixtureCheckpoint(db),e=>e.number===51222)}finally{await admin('GRANT VIEW DEFINITION TO p0_cutover_signer;')}
 await admin("INSERT dbo.companies(id,name,created_at) VALUES(N'cc',N'C',N'2026-01-01T00:00:00Z'); INSERT dbo.inattend_tenants(id,name,status,created_at) VALUES(N'cc',N'C',N'Active',N'2026-01-01T00:00:00Z'); INSERT dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(N'cc',N'cc',N'fixture',N'2026-01-01T00:00:00Z');");
 try{await reject(checkpoint,51207)}finally{await admin("DELETE FROM dbo.inattend_company_tenants WHERE company_id=N'cc'; DELETE FROM dbo.inattend_tenants WHERE id=N'cc'; DELETE FROM dbo.companies WHERE id=N'cc';")}
 await admin(`EXEC(N'CREATE SCHEMA p0_cutover_hidden'); EXEC(N'CREATE FUNCTION dbo.p0_cutover_scope(@id nvarchar(64)) RETURNS TABLE WITH SCHEMABINDING AS RETURN SELECT 1 AS allowed WHERE @id IS NOT NULL'); EXEC(N'CREATE SECURITY POLICY p0_cutover_hidden.[policy] ADD FILTER PREDICATE dbo.p0_cutover_scope(id) ON dbo.companies WITH (STATE=ON)');`);
 try{await reject(checkpoint,51203);await assert.rejects(fixtureCheckpoint(db),e=>e.number===51223)}
 finally{await admin('DROP SECURITY POLICY p0_cutover_hidden.[policy]; DROP FUNCTION dbo.p0_cutover_scope; DROP SCHEMA p0_cutover_hidden;')}
 await admin("EXEC(N'CREATE TRIGGER dbo.p0_cutover_failure ON dbo.module_flag_cutover_events AFTER INSERT AS THROW 51230, ''fixture failure'', 1');");
 try{
  await reject(checkpoint,51230);
  const swallowed=await admin(`SET NOCOUNT ON; DECLARE @code INT=0,@remaining INT=-1; BEGIN TRY BEGIN TRAN; EXECUTE AS USER=N'${operator}'; EXEC dbo.inattend_fixture_record_flag_cutover N'${randomUUID()}',N'${checkpoint}',N'fixture'; REVERT; COMMIT; END TRY BEGIN CATCH SET @code=ERROR_NUMBER(); SET @remaining=@@TRANCOUNT; IF USER_NAME()=N'${operator}' REVERT; IF @@TRANCOUNT>0 COMMIT; END CATCH; SELECT 'CODE='+CONVERT(VARCHAR(10),@code); SELECT 'TRAN='+CONVERT(VARCHAR(10),@remaining);`);
  assert.ok(swallowed.includes('CODE=51230')&&swallowed.includes('TRAN=0'));
  const s=await state();assert.ok(s.includes('FK=companies')&&s.includes('EVENTS=0'));
 }finally{await admin('DROP TRIGGER dbo.p0_cutover_failure')}
 const race=await Promise.allSettled([call(checkpoint),call(checkpoint)]);
 assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(race.find(r=>r.status==='rejected')?.reason?.number,51204);
 const committed=await state();assert.ok(committed.includes('FK=inattend_tenants')&&committed.includes('EVENTS=1'));
 const later=await fixtureCheckpoint(db);await assert.rejects(call(later.checkpointId),e=>e.number===51204);
 return {deniedByDefault:true,missingCheckpointRejected:true,legacyAndStagedDriftRejected:true,divergentCheckpointRejected:true,membershipDriftRejected:true,missingMetadataRejected:true,crossSchemaRlsRejected:true,failedEventRolledBackDdl:true,swallowedErrorCannotCommitDdl:true,concurrentWinnerCount:1,alreadyCutOverRejected:true};
}
