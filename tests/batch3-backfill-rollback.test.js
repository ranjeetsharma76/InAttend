import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setupBatch3Env } from './helpers/batch3TestEnv.js';

test('Historical backfill cutover locks, AS_IS_SEALED, MOD_PAYROLL gate, checksum/idempotency, and guarded rollback', async t => {
  const { db, req, adminCookie, companyId, empId } = await setupBatch3Env(t);

  // 1. Cutover date violation vs override + AS_IS_SEALED DAILY_ATTENDANCE
  const attCsv = [
    'identifier,attendance_date,status_code,worked_minutes,overtime_minutes',
    'EMP1,15-12-2025,P,480,30',
    'EMP1,10-01-2026,P,480,0',
  ].join('\n');
  const attMapping = {
    identifier: { target: 'identifier' },
    attendance_date: { target: 'attendance_date' },
    status_code: { target: 'status_code' },
    worked_minutes: { target: 'worked_minutes' },
    overtime_minutes: { target: 'overtime_minutes' },
  };

  const attCommit = await req('/api/imports/mapper/commit', 'POST', {
    datasetType: 'DAILY_ATTENDANCE',
    importMode: 'HISTORICAL_BACKFILL',
    sourceSystem: 'CSV',
    fileName: 'hist-att.csv',
    csvText: attCsv,
    dateFormat: 'DD-MM-YYYY',
    cutoverDate: '2025-12-31',
    attendanceMode: 'AS_IS_SEALED',
    mapping: attMapping,
    auditNote: 'Backfill Dec 2025 attendance',
  }, adminCookie, { 'Idempotency-Key': 'att-backfill-1' });
  assert.equal(attCommit.status, 201);
  const attJson = await attCommit.json();
  assert.equal(attJson.createdCount, 1);
  assert.equal(attJson.dlqCount, 1);
  assert.equal(attJson.dlq[0].errorCode, 'CUTOVER_DATE_VIOLATION');

  const sealedAtt = await db.query("SELECT status_code, is_sealed, data_origin FROM attendance_daily WHERE company_id=? AND employee_id=?", [companyId, empId]);
  assert.equal(sealedAtt.length, 1);
  assert.equal(sealedAtt[0].status_code, 'HISTORICAL_SEALED');
  assert.equal(Number(sealedAtt[0].is_sealed), 1);
  assert.equal(sealedAtt[0].data_origin, 'HISTORICAL_IMPORT');

  // 2. Duplicate checksum rejected with 409 DUPLICATE_IMPORT_FILE, Idempotency-Key mismatch -> 409
  const dupRes = await req('/api/imports/mapper/commit', 'POST', {
    datasetType: 'DAILY_ATTENDANCE',
    importMode: 'HISTORICAL_BACKFILL',
    sourceSystem: 'CSV',
    fileName: 'hist-att.csv',
    csvText: attCsv,
    dateFormat: 'DD-MM-YYYY',
    cutoverDate: '2025-12-31',
    attendanceMode: 'AS_IS_SEALED',
    mapping: attMapping,
    auditNote: 'Duplicate commit attempt',
  }, adminCookie, { 'Idempotency-Key': 'att-backfill-2' });
  assert.equal(dupRes.status, 409);
  assert.equal((await dupRes.json()).code, 'DUPLICATE_IMPORT_FILE');

  const idemConflict = await req('/api/imports/mapper/commit', 'POST', {
    datasetType: 'DAILY_ATTENDANCE',
    importMode: 'HISTORICAL_BACKFILL',
    sourceSystem: 'CSV',
    fileName: 'other.csv',
    csvText: `${attCsv}\nEMP1,16-12-2025,P,480,0`,
    dateFormat: 'DD-MM-YYYY',
    cutoverDate: '2025-12-31',
    attendanceMode: 'AS_IS_SEALED',
    mapping: attMapping,
    auditNote: 'Idempotency collision test',
  }, adminCookie, { 'Idempotency-Key': 'att-backfill-1' });
  assert.equal(idemConflict.status, 409);
  assert.equal((await idemConflict.json()).code, 'IDEMPOTENCY_CONFLICT');

  // 3. DLQ CSV formula-injection neutralization
  const formulaCsv = [
    'identifier,attendance_date,status_code',
    '=CMD("calc"),10-01-2026,P',
  ].join('\n');
  const fCommit = await req('/api/imports/mapper/commit', 'POST', {
    datasetType: 'DAILY_ATTENDANCE',
    importMode: 'HISTORICAL_BACKFILL',
    sourceSystem: 'CSV',
    fileName: 'formula.csv',
    csvText: formulaCsv,
    dateFormat: 'DD-MM-YYYY',
    cutoverDate: '2025-12-31',
    mapping: { identifier: { target: 'identifier' }, attendance_date: { target: 'attendance_date' }, status_code: { target: 'status_code' } },
    auditNote: 'Formula DLQ test',
  }, adminCookie, { 'Idempotency-Key': 'formula-dlq-1' });
  assert.equal(fCommit.status, 201);
  const fBatchId = (await fCommit.json()).batchId;
  const dlqCsv = await (await req(`/api/imports/batches/${fBatchId}/dlq.csv`, 'GET', undefined, adminCookie)).text();
  assert.ok(dlqCsv.includes("'=CMD("));

  // 4. Leave Opening Balances + Append-only Rollback via Reversal entry
  let lts = await db.query('SELECT code FROM leave_types WHERE company_id=? LIMIT 1', [companyId]);
  if (!lts.length) {
    const ltRes = await req('/api/leave/types', 'POST', { code: 'EL', name: 'Earned Leave', paid: true, tracksBalance: true, annualEntitlement: 18 }, adminCookie);
    assert.equal(ltRes.status, 201);
    lts = [{ code: 'EL' }];
  }
  const lt = lts[0];
  const leaveCsv = `identifier,leave_type_code,days,effective_date,reason\nEMP1,${lt.code},12,2025-12-31,Opening Dec25`;
  const lCommit = await req('/api/imports/mapper/commit', 'POST', {
    datasetType: 'LEAVE_OPENING_BALANCES',
    importMode: 'HISTORICAL_BACKFILL',
    sourceSystem: 'CSV',
    fileName: 'leave-open.csv',
    csvText: leaveCsv,
    dateFormat: 'YYYY-MM-DD',
    cutoverDate: '2025-12-31',
    mapping: {
      identifier: { target: 'identifier' },
      leave_type_code: { target: 'leave_type_code' },
      days: { target: 'days' },
      effective_date: { target: 'effective_date' },
      reason: { target: 'reason' },
    },
    auditNote: 'Opening leave balances',
  }, adminCookie, { 'Idempotency-Key': 'leave-open-1' });
  assert.equal(lCommit.status, 201);
  const lBatchId = (await lCommit.json()).batchId;

  const rbOk = await req(`/api/imports/batches/${lBatchId}/rollback`, 'POST', { rollbackNote: 'Reversing test opening balance' }, adminCookie);
  assert.equal(rbOk.status, 200);
  const netLeave = await db.query('SELECT COALESCE(SUM(days),0) AS net FROM leave_ledger WHERE company_id=? AND employee_id=?', [companyId, empId]);
  assert.equal(Number(netLeave[0].net), 0);

  // 5. Rollback blocked by Sealed payroll run (409 BATCH_LOCKED_BY_SEALED_RUN)
  const draftId = randomUUID();
  const now = new Date().toISOString();
  await db.query(
    "INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by,status) VALUES(?,?,?,?,?,?)",
    [draftId, companyId, '2026-01', now, 'hradmin', 'Published']
  );
  await db.query(
    "INSERT INTO payroll_reconciliation(draft_id,company_id,state,changed_at,changed_by) VALUES(?,?,?,?,?)",
    [draftId, companyId, 'Sealed', now, 'hradmin']
  );

  const blockedRb = await req(`/api/imports/batches/${attJson.batchId}/rollback`, 'POST', { rollbackNote: 'Try rollback after seal' }, adminCookie);
  assert.equal(blockedRb.status, 409);
  assert.equal((await blockedRb.json()).code, 'BATCH_LOCKED_BY_SEALED_RUN');
});
