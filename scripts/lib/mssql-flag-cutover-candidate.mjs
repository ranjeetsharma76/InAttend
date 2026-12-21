// Disposable-only prototypes; never registers a migration or grants production access.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createNetworkFlagCheckpoint} from '../../server/modules/flags/networkFlagCheckpoint.js';

export async function setupCutoverCandidates({admin,pool,guard,operator}){
 if(!/^[A-Za-z0-9_]+$/.test(operator))throw Error('Invalid fixture operator.');
 await assert.rejects(pool.request().query(`${guard} EXEC dbo.inattend_fm_v7_execute_cutover N'1',N'2',N'test'`),e=>e.number===229);
 await assert.rejects(pool.request().query(`${guard} EXEC dbo.inattend_fm_v7_record_checkpoint N'1',N'test'`),e=>e.number===229);
 await assert.rejects(pool.request().query(`${guard} EXEC dbo.inattend_fm_v2_record_checkpoint N'1',N'test'`),e=>e.number===229);
 await assert.rejects(pool.request().query(`${guard} EXEC dbo.inattend_fm_v8_execute_cutover N'1',N'2',N'test'`),e=>e.number===229);
 await assert.rejects(pool.request().query(`${guard} EXEC dbo.inattend_fm_v9_execute_cutover N'1',N'2',N'test'`),e=>e.number===229);
 await assert.rejects(pool.request().query(`${guard} EXEC dbo.inattend_fm_v8_record_checkpoint N'1',N'test'`),e=>e.number===229);
 await admin(`GRANT EXECUTE ON dbo.inattend_fm_v9_execute_cutover TO [${operator}]; GRANT EXECUTE ON dbo.inattend_fm_v8_record_checkpoint TO [${operator}]; GRANT EXECUTE ON dbo.inattend_fm_v7_execute_cutover TO [${operator}];`);
 try{await assert.rejects(pool.request().query(`${guard} EXEC dbo.inattend_fm_v7_execute_cutover N'1',N'2',N'test'`),e=>e.number===229)}
 finally{await admin(`REVOKE EXECUTE ON dbo.inattend_fm_v7_execute_cutover FROM [${operator}];`)}
 await admin(`GRANT EXECUTE ON dbo.inattend_fm_v8_execute_cutover TO [${operator}];`);
 try{await assert.rejects(pool.request().query(`${guard} EXEC dbo.inattend_fm_v8_execute_cutover N'1',N'2',N'test'`),e=>e.number===229)}
 finally{await admin(`REVOKE EXECUTE ON dbo.inattend_fm_v8_execute_cutover FROM [${operator}];`)}
 const permissions=(await pool.request().query(`${guard} SELECT HAS_PERMS_BY_NAME(N'dbo.tenant_module_flags',N'OBJECT',N'ALTER') AS ddl,HAS_PERMS_BY_NAME(N'dbo.module_flag_cutover_events',N'OBJECT',N'INSERT') AS event_insert`)).recordset[0];
 assert.deepEqual(permissions,{ddl:0,event_insert:0});
}

export async function fixtureCheckpoint(db){
 return createNetworkFlagCheckpoint(db,{actorId:'fixture',reason:'fixture',maintenanceConfirmed:true});
}

export async function testCutoverCandidate({admin,pool,db,guard,operator,checkpoint}){
 const call=id=>db.transaction(q=>q('EXEC dbo.inattend_fm_v9_execute_cutover ?,?,?',[randomUUID(),id,'fixture']));
 await assert.rejects(pool.request().query(`${guard} EXEC dbo.inattend_fm_v9_execute_cutover N'${randomUUID()}',N'${checkpoint}',N'fixture'`),e=>e.number===51400);
 const state=async()=>admin(`SET NOCOUNT ON; SELECT 'FK='+OBJECT_NAME(fk.referenced_object_id) FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=fk.object_id JOIN sys.columns c ON c.object_id=fc.parent_object_id AND c.column_id=fc.parent_column_id WHERE fk.parent_object_id=OBJECT_ID(N'dbo.tenant_module_flags') AND c.name=N'tenant_id'; SELECT 'EVENTS='+CONVERT(VARCHAR(10),COUNT(*)) FROM dbo.module_flag_cutover_events WHERE event_type=N'CUTOVER';`);
 const canonical=randomUUID(),invalid=[canonical+'suffix',canonical+' ',canonical.slice(0,-1),'{'+canonical+'}',canonical.slice(0,-1)+'z'];
 for(const id of invalid){
  await assert.rejects(db.transaction(q=>q('EXEC dbo.inattend_fm_v8_record_checkpoint ?,?',[id,'fixture'])),e=>e.number===51300);
  await assert.rejects(db.transaction(q=>q('EXEC dbo.inattend_fm_v9_execute_cutover ?,?,?',[id,checkpoint,'fixture'])),e=>e.number===51300);
  await assert.rejects(call(id),e=>e.number===51300);
 }
 const probeState=await state();assert.ok(probeState.includes('FK=companies')&&probeState.includes('EVENTS=0'));
 const reject=async(id,code)=>{await assert.rejects(call(id),e=>e.number===code);const s=await state();assert.ok(s.includes('FK=companies')&&s.includes('EVENTS=0'))};
 const replaceFk=async suffix=>admin(`DECLARE @fk sysname=(SELECT fk.name FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=fk.object_id JOIN sys.columns c ON c.object_id=fc.parent_object_id AND c.column_id=fc.parent_column_id WHERE fk.parent_object_id=OBJECT_ID(N'dbo.tenant_module_flags') AND c.name=N'tenant_id'); IF @fk IS NULL THROW 51000,'Fixture FK missing',1; DECLARE @ddl nvarchar(max)=N'ALTER TABLE dbo.tenant_module_flags DROP CONSTRAINT '+QUOTENAME(@fk); EXEC(@ddl); EXEC(N'ALTER TABLE dbo.tenant_module_flags WITH CHECK ADD CONSTRAINT p0_cutover_fk FOREIGN KEY(tenant_id) REFERENCES dbo.companies(id) ${suffix}');`);
 for(const suffix of ['ON DELETE CASCADE','ON UPDATE CASCADE','NOT FOR REPLICATION']){await replaceFk(suffix);await reject(checkpoint,51402)}
 await replaceFk('');
 const rejectUnsafeShape=async()=>{
  await assert.rejects(call(checkpoint),e=>e.number===51402);
  const s=await state();assert.ok(s.includes('EVENTS=0'),'unsafe FK must not write a cutover event');
 };
 await admin('ALTER TABLE dbo.tenant_module_flags NOCHECK CONSTRAINT p0_cutover_fk');
 await reject(checkpoint,51402);
 await admin('ALTER TABLE dbo.tenant_module_flags CHECK CONSTRAINT p0_cutover_fk');
 await reject(checkpoint,51402); // enabled but untrusted
 await admin('ALTER TABLE dbo.tenant_module_flags WITH CHECK CHECK CONSTRAINT p0_cutover_fk');
 await admin('ALTER TABLE dbo.tenant_module_flags WITH CHECK ADD CONSTRAINT p0_duplicate_fk FOREIGN KEY(tenant_id) REFERENCES dbo.companies(id)');
 try{await rejectUnsafeShape()}finally{await admin('ALTER TABLE dbo.tenant_module_flags DROP CONSTRAINT p0_duplicate_fk')}
 await admin('ALTER TABLE dbo.tenant_module_flags DROP CONSTRAINT p0_cutover_fk');
 await rejectUnsafeShape();
 await admin('ALTER TABLE dbo.tenant_module_flags WITH CHECK ADD CONSTRAINT p0_cutover_fk FOREIGN KEY(tenant_id) REFERENCES dbo.inattend_tenants(id)');
 await rejectUnsafeShape();
 await replaceFk('');
 await admin("CREATE CERTIFICATE p0_delegate_cert ENCRYPTION BY PASSWORD='P0-Delegate-Only-42!' WITH SUBJECT='fixture signature'");
 try{
  for(const [name,operation] of [['inattend_fm_v7_record_checkpoint',()=>fixtureCheckpoint(db)],['inattend_fm_v7_execute_cutover',()=>call(checkpoint)]]){
   await admin(`ADD SIGNATURE TO OBJECT::dbo.${name} BY CERTIFICATE p0_delegate_cert WITH PASSWORD='P0-Delegate-Only-42!'`);
   try{await assert.rejects(operation(),e=>e.number===51301)}finally{await admin(`DROP SIGNATURE FROM OBJECT::dbo.${name} BY CERTIFICATE p0_delegate_cert`)}
  }
 }finally{await admin('DROP CERTIFICATE p0_delegate_cert')}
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
 await admin("UPDATE dbo.inattend_tenants SET status=N'active' WHERE id=N'ca'");
 try{await reject(checkpoint,51208);await assert.rejects(fixtureCheckpoint(db),e=>e.number===51224)}finally{await admin("UPDATE dbo.inattend_tenants SET status=N'Active' WHERE id=N'ca'")}
 await admin('REVOKE VIEW DEFINITION FROM inattend_flag_cutover_v7_signer;');
 try{await reject(checkpoint,51202);await assert.rejects(fixtureCheckpoint(db),e=>e.number===51222)}finally{await admin('GRANT VIEW DEFINITION TO inattend_flag_cutover_v7_signer;')}
 await admin("INSERT dbo.companies(id,name,created_at) VALUES(N'cc',N'C',N'2026-01-01T00:00:00Z'); INSERT dbo.inattend_tenants(id,name,status,created_at) VALUES(N'cc',N'C',N'Active',N'2026-01-01T00:00:00Z'); INSERT dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(N'cc',N'cc',N'fixture',N'2026-01-01T00:00:00Z');");
 try{await reject(checkpoint,51207)}finally{await admin("DELETE FROM dbo.inattend_company_tenants WHERE company_id=N'cc'; DELETE FROM dbo.inattend_tenants WHERE id=N'cc'; DELETE FROM dbo.companies WHERE id=N'cc';")}
 await admin(`EXEC(N'CREATE SCHEMA p0_cutover_hidden'); EXEC(N'CREATE FUNCTION dbo.p0_cutover_scope(@id nvarchar(64)) RETURNS TABLE WITH SCHEMABINDING AS RETURN SELECT 1 AS allowed WHERE @id IS NOT NULL'); EXEC(N'CREATE SECURITY POLICY p0_cutover_hidden.[policy] ADD FILTER PREDICATE dbo.p0_cutover_scope(id) ON dbo.companies WITH (STATE=ON)');`);
 try{await reject(checkpoint,51203);await assert.rejects(fixtureCheckpoint(db),e=>e.number===51223)}
 finally{await admin('DROP SECURITY POLICY p0_cutover_hidden.[policy]; DROP FUNCTION dbo.p0_cutover_scope; DROP SCHEMA p0_cutover_hidden;')}
 await admin("EXEC(N'CREATE TRIGGER dbo.p0_cutover_failure ON dbo.module_flag_cutover_events AFTER INSERT AS THROW 51230, ''fixture failure'', 1');");
 try{
  await reject(checkpoint,51230);
  const swallowed=await admin(`SET NOCOUNT ON; DECLARE @code INT=0,@remaining INT=-1; BEGIN TRY BEGIN TRAN; EXECUTE AS USER=N'${operator}'; EXEC dbo.inattend_fm_v9_execute_cutover N'${randomUUID()}',N'${checkpoint}',N'fixture'; REVERT; COMMIT; END TRY BEGIN CATCH SET @code=ERROR_NUMBER(); SET @remaining=@@TRANCOUNT; IF USER_NAME()=N'${operator}' REVERT; IF @@TRANCOUNT>0 COMMIT; END CATCH; SELECT 'CODE='+CONVERT(VARCHAR(10),@code); SELECT 'TRAN='+CONVERT(VARCHAR(10),@remaining);`);
  assert.ok(swallowed.includes('CODE=51230')&&swallowed.includes('TRAN=0'));
  const s=await state();assert.ok(s.includes('FK=companies')&&s.includes('EVENTS=0'));
 }finally{await admin('DROP TRIGGER dbo.p0_cutover_failure')}
 const race=await Promise.allSettled([call(checkpoint),call(checkpoint)]);
 assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(race.find(r=>r.status==='rejected')?.reason?.number,51402);
 const committed=await state();assert.ok(committed.includes('FK=inattend_tenants')&&committed.includes('EVENTS=1'));
 const later=await fixtureCheckpoint(db);await assert.rejects(call(later.checkpointId),e=>e.number===51402);
 return {deniedByDefault:true,unsafeFkActionsRejected:3,disabledUntrustedMissingDuplicateAndWrongTargetRejected:true,malformedUuidCasesRejected:invalid.length*3,unexpectedDelegateSignaturesRejected:2,missingCheckpointRejected:true,legacyAndStagedDriftRejected:true,divergentCheckpointRejected:true,membershipDriftRejected:true,missingMetadataRejected:true,crossSchemaRlsRejected:true,failedEventRolledBackDdl:true,swallowedErrorCannotCommitDdl:true,concurrentWinnerCount:1,alreadyCutOverRejected:true};
}
