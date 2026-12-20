// Additional synthetic cases for the guarded rollback fixture.
import assert from 'node:assert/strict';

export async function verifyRollbackAdversarial({ check, valid, row, membership, change, attempt, outside }) {
  const envelope = rows => JSON.stringify({ format: 'lossless-flag-strings-v1', rows });
  await check(envelope([{ ...row, id: 'x'.repeat(64), tenant_id: 't'.repeat(64), module_key: 'm'.repeat(64), mode_code: 'a'.repeat(32) }]));
  const cases = [
    ['escaped duplicate', valid.replace('"id":"flag"', '"id":"flag","\\u0069d":"other"')],
    ['case changed field', valid.replace('"module_key":', '"MODULE_KEY":')],
    ['string flag', envelope([{ ...row, is_enabled: '0' }])],
    ['fractional version', envelope([{ ...row, row_version: 1.5 }])],
    ['negative version', envelope([{ ...row, row_version: -1 }])],
    ['extra row field', envelope([{ ...row, extension: null }])],
    ['oversized tenant', envelope([{ ...row, tenant_id: 't'.repeat(65) }])],
    ['oversized mode', envelope([{ ...row, mode_code: 'a'.repeat(33) }])],
    ['scalar row', envelope([null])],
  ];
  for (const [label, snapshot] of cases) {
    await assert.rejects(check(snapshot), error => [51102, 51103].includes(error.number), label);
  }
  await assert.rejects(check(valid, valid, membership.replace('"tenant_id":"tenant"', '"tenant_id":"tenant","extra":1')),
    error => error.number === 51105);

  const original = '44444444-4444-4444-8444-444444444444';
  await assert.rejects(outside(), error => error.number === 51052);
  await assert.rejects(attempt(original, { event: 'invalid' }), error => error.number === 51053);
  await assert.rejects(attempt(original, { reason: '   ' }), error => error.number === 51053);
  await assert.rejects(attempt('00000000-0000-4000-8000-000000000001'), error => error.number === 51054);
  await change(`INSERT dbo.module_flag_cutover_checkpoints(id,actor_id,reason,legacy_json,staged_json,membership_json,created_at)
    SELECT N'00000000-0000-4000-8000-000000000002',N'synthetic',N'test',legacy_json,staged_json,membership_json,N'2026-01-01T00:00:00Z'
    FROM dbo.module_flag_cutover_checkpoints WHERE id=N'${original}';`).catch(error => { throw new Error('No-cutover fixture setup failed', { cause: error }); });
  await assert.rejects(attempt('00000000-0000-4000-8000-000000000002'), error => error.number === 51055);
  await change(`EXEC(N'CREATE FUNCTION dbo.p0_rollback_scope(@id nvarchar(64)) RETURNS TABLE WITH SCHEMABINDING AS RETURN SELECT 1 AS allowed WHERE @id IS NOT NULL');
    EXEC(N'CREATE SECURITY POLICY dbo.p0_rollback_policy ADD FILTER PREDICATE dbo.p0_rollback_scope(id) ON dbo.companies WITH (STATE=ON)');`).catch(error => { throw new Error('RLS fixture setup failed', { cause: error }); });
  try { await assert.rejects(attempt(original), error => error.number === 51051); }
  finally { await change('DROP SECURITY POLICY dbo.p0_rollback_policy; DROP FUNCTION dbo.p0_rollback_scope;'); }

  const checkpoint = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  await change(`INSERT dbo.module_flag_cutover_checkpoints(id,actor_id,reason,legacy_json,staged_json,membership_json,created_at)
    SELECT N'${checkpoint}',N'synthetic',N'test',JSON_MODIFY(legacy_json,N'append $.rows',JSON_QUERY(legacy_json,N'$.rows[0]')),staged_json,membership_json,N'2026-01-01T00:00:00Z'
    FROM dbo.module_flag_cutover_checkpoints WHERE id=N'44444444-4444-4444-8444-444444444444';
    INSERT dbo.module_flag_cutover_events(id,checkpoint_id,event_type,actor_id,reason,details_json,created_at)
    VALUES(N'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',N'${checkpoint}',N'CUTOVER',N'synthetic',N'test',N'{}',N'2026-01-01T00:00:00Z');`);
  await assert.rejects(attempt(checkpoint), error => error.number === 51057);
  const duplicateMembership = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  await change(`INSERT dbo.module_flag_cutover_checkpoints(id,actor_id,reason,legacy_json,staged_json,membership_json,created_at)
    SELECT N'${duplicateMembership}',N'synthetic',N'test',legacy_json,staged_json,
      JSON_MODIFY(membership_json,N'append $',JSON_QUERY(membership_json,N'$[0]')),N'2026-01-01T00:00:00Z'
    FROM dbo.module_flag_cutover_checkpoints WHERE id=N'44444444-4444-4444-8444-444444444444';
    INSERT dbo.module_flag_cutover_events(id,checkpoint_id,event_type,actor_id,reason,details_json,created_at)
    VALUES(N'abababab-abab-4bab-8bab-abababababab',N'${duplicateMembership}',N'CUTOVER',N'synthetic',N'test',N'{}',N'2026-01-01T00:00:00Z');`);
  await assert.rejects(attempt(duplicateMembership), error => error.number === 51057);
  await change("UPDATE dbo.tenant_module_flags_v2 SET row_version=1 WHERE id=N'synthetic-flag';");
  await assert.rejects(attempt('44444444-4444-4444-8444-444444444444'), error => error.number === 51058);
  await change("UPDATE dbo.tenant_module_flags_v2 SET row_version=2 WHERE id=N'synthetic-flag';");
  await change("UPDATE dbo.tenant_module_flags_v2 SET updated_by=N'synthetic-tamper' WHERE id=N'synthetic-flag';");
  // Version 2 already exceeds the checkpoint version 1, so a new checkpoint is
  // needed to show a metadata mutation without a corresponding version bump.
  await change(`BEGIN TRANSACTION; EXEC dbo.inattend_fm_v2_record_checkpoint N'aaaaaaaa-0000-4000-8000-000000000001',N'synthetic'; COMMIT;
    INSERT dbo.module_flag_cutover_events(id,checkpoint_id,event_type,actor_id,reason,details_json,created_at)
    VALUES(N'aaaaaaaa-0000-4000-8000-000000000002',N'aaaaaaaa-0000-4000-8000-000000000001',N'CUTOVER',N'synthetic',N'test',N'{}',N'2026-01-01T00:00:00Z');
    UPDATE dbo.tenant_module_flags_v2 SET updated_by=N'second-change' WHERE id=N'synthetic-flag';`);
  await assert.rejects(attempt('aaaaaaaa-0000-4000-8000-000000000001'), error => error.number === 51058);
  // Characterize the staged procedure: version-only regression currently passes
  // when every other field equals the checkpoint. The production gate stays closed.
  await change("UPDATE dbo.tenant_module_flags_v2 SET updated_by=N'synthetic-tamper',row_version=1 WHERE id=N'synthetic-flag';");
  const versionRegression = await attempt('aaaaaaaa-0000-4000-8000-000000000001');
  assert.equal(versionRegression[0].flags_restored, 1, 'Expected to reproduce the staged version-regression gap.');
  await change("UPDATE dbo.tenant_module_flags_v2 SET updated_by=NULL,row_version=2 WHERE id=N'synthetic-flag';");
  await change("UPDATE dbo.tenant_module_flags SET updated_at=N'2026-01-01T00:00:00.123455Z' WHERE id=N'synthetic-flag';");
  await assert.rejects(attempt(original), error => error.number === 51058);
  await change("UPDATE dbo.tenant_module_flags SET updated_at=N'2026-01-01T00:00:00.123456Z' WHERE id=N'synthetic-flag';");
  await change("UPDATE dbo.tenant_module_flags_v2 SET module_key=N'OTHER' WHERE id=N'synthetic-flag';");
  await assert.rejects(attempt(original), error => error.number === 51058);
  await change("UPDATE dbo.tenant_module_flags_v2 SET module_key=N'SYNTHETIC' WHERE id=N'synthetic-flag';");
  await change(`INSERT dbo.tenant_module_flags_v2(id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,effective_from,disabled_reason,row_version,updated_by,updated_at)
    VALUES(N'synthetic-new',N'synthetic-t',NULL,N'NEW_FLAG',1,1,NULL,NULL,NULL,1,NULL,N'2026-01-01T00:00:00.123456Z');`);
  try { const accepted = await attempt(original); assert.equal(accepted[0].flags_restored, 2); }
  finally { await change("DELETE dbo.tenant_module_flags_v2 WHERE id=N'synthetic-new';"); }
  return { boundarySnapshotAccepted: true, malformedSnapshotsRejected: cases.length + 1,
    duplicateIdentityRejectedByProcedure: true, duplicateMembershipRejected: true,
    staleRowVersionRejected: true, unversionedMetadataChangeRejected: true,
    missingTransactionRejected: true, malformedIdentityRejected: true, missingReasonRejected: true,
    missingCheckpointRejected: true, missingCutoverRejected: true, activeRlsRejected: true,
    submillisecondDriftRejected: true, stagedIdentityChangeRejected: true, newStagedRowRestoredInRolledBackTransaction: true,
    versionOnlyRegressionAcceptedByStagedProcedure: true };
}
