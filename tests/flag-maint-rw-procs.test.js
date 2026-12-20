import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FLAG_MAINT_RW_PROCS,
  EXPECTED_FLAG_MAINT_RW_PROC_SHA256,
  preflightFlagMaintRwProcs,
} from '../server/modules/attendance/flagMaintRwProcsMigration.js';
import { wrapMssqlFlagRw } from '../server/modules/flags/mssqlFlagRwAdapter.js';

test('0102 preflight exports all 7 SHA-256 hashes (64 lowercase hex)', () => {
  assert.equal(FLAG_MAINT_RW_PROCS.length, 7);
  for (const name of FLAG_MAINT_RW_PROCS) {
    assert.match(EXPECTED_FLAG_MAINT_RW_PROC_SHA256[name], /^[0-9a-f]{64}$/);
  }
});

test('0102 preflight fails closed on pre-existing proc without cert, orphan signer, bad key, or SHA mismatch', async () => {
  // Pre-existing proc without cert
  await assert.rejects(
    preflightFlagMaintRwProcs(async sql => sql.includes('CERT_ID')
      ? [{ cert_exists: 0, signer_exists: 0, pvt_type: null }]
      : [{ name: 'inattend_fm_read_memberships', type: 'P ', sig_cnt: 0, def_sha256: '0'.repeat(64) }]),
    /refusing to sign unknown code/,
  );
  // Orphan signer
  await assert.rejects(
    preflightFlagMaintRwProcs(async () => [{ cert_exists: 0, signer_exists: 1, pvt_type: null }]),
    /orphan/,
  );
  // Private key not removed
  await assert.rejects(
    preflightFlagMaintRwProcs(async sql => sql.includes('CERT_ID')
      ? [{ cert_exists: 1, signer_exists: 1, pvt_type: 'MK' }]
      : FLAG_MAINT_RW_PROCS.map(name => ({ name, type: 'P ', sig_cnt: 1, def_sha256: EXPECTED_FLAG_MAINT_RW_PROC_SHA256[name] }))),
    /private key is not removed/,
  );
  // SHA-256 mismatch
  await assert.rejects(
    preflightFlagMaintRwProcs(async sql => sql.includes('CERT_ID')
      ? [{ cert_exists: 1, signer_exists: 1, pvt_type: 'NA' }]
      : FLAG_MAINT_RW_PROCS.map(name => ({ name, type: 'P ', sig_cnt: 1, def_sha256: 'f'.repeat(64) }))),
    /SHA-256 mismatch/,
  );
});

test('wrapMssqlFlagRw routes all 7 denied-table queries to signed EXEC procs and passes non-denied through', async () => {
  const seen = [];
  const wrapped = wrapMssqlFlagRw(async (sql, args) => { seen.push({ sql, args }); return []; });
  await wrapped("SELECT m.company_id,m.tenant_id FROM inattend_company_tenants m JOIN inattend_tenants t ON t.id=m.tenant_id WHERE t.status='Active' ORDER BY m.company_id");
  await wrapped('SELECT id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,effective_from,disabled_reason,row_version,updated_by,updated_at FROM tenant_module_flags_v2 ORDER BY id');
  await wrapped('INSERT INTO tenant_module_flags_v2(a) VALUES(?)', [1,2,3,4,5,6,7,8,9,10,11,12]);
  await wrapped('INSERT INTO module_flag_cutover_checkpoints(a) VALUES(?)', [1,2,3,4,5,6,7]);
  await wrapped('SELECT legacy_json,staged_json,membership_json FROM module_flag_cutover_checkpoints WHERE id=?', ['id1']);
  await wrapped("SELECT id FROM module_flag_cutover_events WHERE checkpoint_id=? AND event_type='CUTOVER'", ['id1']);
  await wrapped("SELECT id FROM module_flag_cutover_events WHERE checkpoint_id=? AND event_type='ROLLBACK'", ['id1']);
  await wrapped('INSERT INTO module_flag_cutover_events(a) VALUES(?)', [1,2,3,4,5,6,7]);
  await wrapped('SELECT id FROM companies');
  assert.equal(seen[0].sql, 'EXEC dbo.inattend_fm_read_memberships');
  assert.equal(seen[1].sql, 'EXEC dbo.inattend_fm_read_staged_flags');
  assert.equal(seen[2].sql, 'EXEC dbo.inattend_fm_insert_staged_flag ?,?,?,?,?,?,?,?,?,?,?,?');
  assert.equal(seen[3].sql, 'EXEC dbo.inattend_fm_insert_checkpoint ?,?,?,?,?,?,?');
  assert.equal(seen[4].sql, 'EXEC dbo.inattend_fm_read_checkpoint ?');
  assert.equal(seen[5].sql, "EXEC dbo.inattend_fm_has_cutover_event ?, N'CUTOVER'");
  assert.equal(seen[6].sql, "EXEC dbo.inattend_fm_has_cutover_event ?, N'ROLLBACK'");
  assert.equal(seen[7].sql, 'EXEC dbo.inattend_fm_insert_cutover_event ?,?,?,?,?,?,?');
  assert.equal(seen[8].sql, 'SELECT id FROM companies');
});
