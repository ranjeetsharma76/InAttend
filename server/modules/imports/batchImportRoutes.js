import { registerExcelOnboarding } from './excelOnboarding.js';
import {requestScopedDb} from '../../db-scoped-view.js';
import {starterShifts} from '../onboarding/starterShifts.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DATASET_TYPES } from '../../../shared/imports/canonicalTemplates.js';
import { buildCsv, DATE_FORMATS, parseCsv } from '../../../shared/imports/csvUtils.js';
import { isFlagActive } from '../flags/flagsCache.js';
import { loadCompanyCustomFieldDefs } from '../customFields/employeeCustomFieldsHelper.js';
import { runBackfillDataset } from './backfillDatasetsEngine.js';
import { runEmployeesMapper } from './employeeMapperEngine.js';
import { assertNoDuplicateChecksum, checkIdempotencyRun, saveIdempotencyRun, sha256Hex } from './importHelpers.js';

const fail = (message, status, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const isoDateOpt = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal('').transform(() => null));

const mapperInputSchema = z.object({
  datasetType: z.enum(DATASET_TYPES),
  importMode: z.enum(['LIVE', 'HISTORICAL_BACKFILL']).default('LIVE'),
  sourceSystem: z.string().trim().max(32).default('CSV'),
  fileName: z.string().trim().max(200).optional().default('upload.csv'),
  csvText: z.string().min(1).max(6_000_000),
  dateFormat: z.enum(DATE_FORMATS).default('YYYY-MM-DD'),
  cutoverDate: isoDateOpt,
  overrideCutover: z.boolean().optional().default(false),
  overrideReason: z.string().trim().max(400).optional().default(''),
  attendanceMode: z.enum(['AS_IS_SEALED', 'RECALCULATE_OPEN']).optional().default('AS_IS_SEALED'),
  purgeMode: z.boolean().optional().default(false),
  confirmPurgeDrop: z.boolean().optional().default(false),
  mapping: z.record(z.string(), z.object({
    target: z.string().trim().min(1).max(64),
    isMultiValue: z.boolean().optional(),
    delimiter: z.string().max(16).optional(),
  })),
  auditNote: z.string().trim().max(500).optional().default(''),
  strictAtomic: z.boolean().optional().default(false),
  starterShiftAssignments: z.boolean().optional().default(false),
});

function assertDatasetAuth(req, datasetType) {
  if (datasetType === 'HISTORICAL_PAYROLL' && !isFlagActive(req.moduleState, 'MOD_PAYROLL')) {
    throw fail('Salary Payroll module (MOD_PAYROLL) is not active for this organization.', 403, { code: 'MODULE_DISABLED', module: 'MOD_PAYROLL' });
  }
  if (datasetType === 'LEAVE_OPENING_BALANCES' && !isFlagActive(req.moduleState, 'MOD_LEAVE')) {
    throw fail('Leave Management module (MOD_LEAVE) is not active for this organization.', 403, { code: 'MODULE_DISABLED', module: 'MOD_LEAVE' });
  }
  if (datasetType === 'EMPLOYEES' && !req.user.permissions.includes('people.write')) throw fail('Requires people.write permission.', 403);
  if (['DAILY_ATTENDANCE', 'RAW_PUNCHES', 'OT_OD_RECORDS'].includes(datasetType) && !req.user.permissions.includes('attendance.write')) throw fail('Requires attendance.write permission.', 403);
  if (datasetType === 'LEAVE_OPENING_BALANCES' && !req.user.permissions.includes('leave.admin')) throw fail('Requires leave.admin permission.', 403);
  if (datasetType === 'HISTORICAL_PAYROLL' && !req.user.permissions.includes('payroll.prepare') && !req.user.permissions.includes('payroll.close')) {
    throw fail('Requires payroll.prepare or payroll.close permission.', 403);
  }
}

export function registerBatchImportRoutes(app, { db, auth, can, wrap, audit }) {
  registerExcelOnboarding(app,{db,auth,can,wrap,audit});
  const canImport = can('people.write', 'attendance.write', 'leave.admin', 'payroll.prepare', 'payroll.close');

  app.post('/api/imports/mapper/preview', auth, canImport, wrap(async (req, res) => {
    const d = mapperInputSchema.parse(req.body);
    assertDatasetAuth(req, d.datasetType);
    if (d.importMode === 'HISTORICAL_BACKFILL' && !d.cutoverDate) throw fail('cutoverDate is required for Historical Backfill mode.', 400);
    if (d.overrideCutover && d.overrideReason.length < 5) throw fail('Provide an overrideReason (min 5 chars) when overriding cutoverDate.', 400);

    if(d.starterShiftAssignments && (d.datasetType!=='EMPLOYEES'||!d.strictAtomic||req.siteScope||!req.user.permissions.includes('attendance.write')||!isFlagActive(req.moduleState,'MOD_SHIFTS_ROSTER'))) throw fail('Company-wide attendance administration and atomic employee import are required for starter shifts.',403);
    const parsed = parseCsv(d.csvText);
    if (!parsed.records.length) throw fail('CSV contains no data rows.', 400);
    const checksum = sha256Hex(d.csvText);
    const dup = await requestScopedDb(db,req.user).query("SELECT id FROM integration_sync_runs WHERE company_id=? AND source_checksum_sha256=? AND status='COMMITTED' LIMIT 1", [req.user.company_id, checksum]);
    const cfDefs = await loadCompanyCustomFieldDefs(requestScopedDb(db,req.user).query, req.user.company_id);

    const ctx = {
      companyId: req.user.company_id, provider: db.provider, singleIdentityRouting:db.singleIdentityRouting, user: req.user, batchId: 'preview', starterShiftAssignments:d.starterShiftAssignments,
      importMode: d.importMode, sourceSystem: d.sourceSystem, dateFormat: d.dateFormat,
      cutoverDate: d.cutoverDate, overrideCutover: d.overrideCutover, attendanceMode: d.attendanceMode, purgeMode: d.purgeMode,
    };
    const result = d.datasetType === 'EMPLOYEES'
      ? await runEmployeesMapper(requestScopedDb(db,req.user).query, ctx, { records: parsed.records, mapping: d.mapping, cfDefs, dryRun: true })
      : await runBackfillDataset(requestScopedDb(db,req.user).query, ctx, { datasetType: d.datasetType, records: parsed.records, mapping: d.mapping, dryRun: true });

    if(d.starterShiftAssignments)await starterShifts(requestScopedDb(db,req.user).query,{company:req.user.company_id,user:req.user,records:parsed.records,dryRun:true,weeklyOffDays:[]});
    res.json({
      checksum,
      duplicateBatchId: dup[0]?.id || null,
      headers: parsed.headers,
      ...result,
    });
  }));

  app.post('/api/imports/mapper/commit', auth, canImport, wrap(async (req, res) => {
    const d = mapperInputSchema.parse(req.body);
    assertDatasetAuth(req, d.datasetType);
    if (d.auditNote.length < 3) throw fail('Mandatory auditNote (min 3 characters) is required to commit an import batch.', 400);
    if (d.importMode === 'HISTORICAL_BACKFILL' && !d.cutoverDate) throw fail('cutoverDate is required for Historical Backfill mode.', 400);
    if (d.overrideCutover && d.overrideReason.length < 5) throw fail('Provide an overrideReason (min 5 chars) when overriding cutoverDate.', 400);

    const parsed = parseCsv(d.csvText);
    if (!parsed.records.length) throw fail('CSV contains no data rows.', 400);

    const c = req.user.company_id;
    const tenantId = req.user.tenant_id||req.user.home_company_id|| c;
    const checksum = sha256Hex(d.csvText);
    const payloadHash = sha256Hex(JSON.stringify({ checksum, datasetType: d.datasetType, importMode: d.importMode, mapping: d.mapping, cutoverDate: d.cutoverDate, strictAtomic: d.strictAtomic, starterShiftAssignments:d.starterShiftAssignments }));
    const idemKey = String(req.get('Idempotency-Key') || '').trim().slice(0, 128) || null;
    const batchId = randomUUID();
    const now = new Date().toISOString();

    let out;
    await requestScopedDb(db,req.user).transaction(async q => {
      const replay = await checkIdempotencyRun(q, c, '/api/imports/mapper/commit', idemKey, payloadHash);
      if (replay) { out = replay; return; }
      await assertNoDuplicateChecksum(q, c, checksum);

      const cfDefs = await loadCompanyCustomFieldDefs(q, c);
      const ctx = {
        companyId: c, provider: db.provider, singleIdentityRouting:db.singleIdentityRouting, user: req.user, batchId, starterShiftAssignments:d.starterShiftAssignments, importMode: d.importMode, sourceSystem: d.sourceSystem,
        dateFormat: d.dateFormat, cutoverDate: d.cutoverDate, overrideCutover: d.overrideCutover,
        attendanceMode: d.attendanceMode, purgeMode: d.purgeMode,
      };
      // Create sync run parent row first for FK integrity on integration_dlq
      await q(
        `INSERT INTO integration_sync_runs(id,company_id,tenant_id,dataset_type,import_mode,source_system,source_filename,source_checksum_sha256,cutover_date,date_format,attendance_mode,purge_mode,status,audit_note,idempotency_key,payload_hash,created_by,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'COMMITTED',?,?,?,?,?)`,
        [batchId, c, tenantId, d.datasetType, d.importMode, d.sourceSystem, d.fileName, checksum, d.cutoverDate ?? null, d.dateFormat, d.attendanceMode, d.purgeMode ? 1 : 0, d.auditNote, idemKey, payloadHash, req.user.id, now]
      );

      const resRun = d.datasetType === 'EMPLOYEES'
        ? await runEmployeesMapper(q, ctx, { records: parsed.records, mapping: d.mapping, cfDefs, dryRun: false })
        : await runBackfillDataset(q, ctx, { datasetType: d.datasetType, records: parsed.records, mapping: d.mapping, dryRun: false });

      if(d.starterShiftAssignments && resRun.dlqCount===0){const progress=(await q('SELECT draft_json FROM onboarding_progress WHERE tenant_id=? AND company_id=?',[tenantId,c]))[0];const weeklyOffDays=progress?JSON.parse(progress.draft_json).weeklyOffDays??[0,6]:[0,6];resRun.shiftsAssigned=await starterShifts(q,{company:c,user:req.user,records:parsed.records,dryRun:false,weeklyOffDays});}
      if (d.strictAtomic && resRun.dlqCount > 0) throw fail('Import contains invalid rows; nothing was committed. Preview and correct the file.', 409, { code: 'IMPORT_INVALID_ROWS' });
      if (resRun.purgeDropWarning && !d.confirmPurgeDrop) {
        throw fail(resRun.purgeDropWarning, 409, { code: 'PURGE_DROP_CONFIRMATION_REQUIRED' });
      }

      await q(
        'UPDATE integration_sync_runs SET total_rows=?,created_count=?,updated_count=?,skipped_count=?,dlq_count=? WHERE id=? AND company_id=?',
        [resRun.totalRows, resRun.createdCount, resRun.updatedCount, resRun.skippedCount, resRun.dlqCount, batchId, c]
      );
      for (const item of resRun.dlq) {
        await q(
          'INSERT INTO integration_dlq(id,company_id,sync_run_id,row_number,error_code,error_message,identifier,raw_row_json,resolved,created_at) VALUES(?,?,?,?,?,?,?,?,0,?)',
          [randomUUID(), c, batchId, item.rowNumber, item.errorCode, item.errorMessage.slice(0, 500), item.identifier?.slice(0, 190) || null, JSON.stringify(item.rawRow || {}), now]
        );
      }
      await audit(q, req.user, `import.batch_committed.${d.datasetType.toLowerCase()}`, `${batchId}:${d.auditNote.slice(0, 80)}`);
      const body = { batchId, checksum, status: 'COMMITTED', ...resRun };
      await saveIdempotencyRun(q, randomUUID(), c, '/api/imports/mapper/commit', idemKey, payloadHash, 201, body);
      out = { status: 201, body };
    });

    res.status(out.status).json(out.body);
  }));

  app.get('/api/imports/batches', auth, canImport, wrap(async (req, res) => {
    const rows = await requestScopedDb(db,req.user).query(
      `SELECT id, dataset_type, import_mode, source_system, source_filename, source_checksum_sha256,
              cutover_date, date_format, attendance_mode, status, total_rows, created_count,
              updated_count, skipped_count, dlq_count, audit_note, rollback_note, rolled_back_at, created_at
       FROM integration_sync_runs
       WHERE company_id=?
       ORDER BY created_at DESC LIMIT 100`,
      [req.user.company_id]
    );
    res.json({ batches: rows });
  }));

  app.get('/api/imports/batches/:id/dlq', auth, canImport, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const items = await requestScopedDb(db,req.user).query(
      'SELECT id, row_number, error_code, error_message, identifier, raw_row_json, resolved, created_at FROM integration_dlq WHERE company_id=? AND sync_run_id=? ORDER BY row_number ASC',
      [req.user.company_id, id]
    );
    res.json({ items });
  }));

  app.get('/api/imports/batches/:id/dlq.csv', auth, canImport, wrap(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const items = await requestScopedDb(db,req.user).query(
      'SELECT row_number, error_code, error_message, identifier, raw_row_json FROM integration_dlq WHERE company_id=? AND sync_run_id=? ORDER BY row_number ASC',
      [req.user.company_id, id]
    );
    const csv = buildCsv(
      ['row_number', 'error_code', 'identifier', 'error_message', 'raw_row_json'],
      items.map(i => [i.row_number, i.error_code, i.identifier || '', i.error_message, i.raw_row_json])
    );
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="inattend-import-dlq-${id.slice(0, 8)}.csv"`);
    res.send(csv);
  }));

  app.post('/api/imports/batches/:id/rollback', auth, canImport, wrap(async (req, res) => {
    if (db.provider === 'mssql') {
      throw fail('Import batch rollback requires a maintenance identity on SQL Server; runtime DELETE is disabled.', 409);
    }
    const id = z.string().uuid().parse(req.params.id);
    const { rollbackNote } = z.object({ rollbackNote: z.string().trim().min(3).max(500) }).parse(req.body);
    const c = req.user.company_id;
    const now = new Date().toISOString();

    await requestScopedDb(db,req.user).transaction(async q => {
      const runs = await q('SELECT * FROM integration_sync_runs WHERE id=? AND company_id=?', [id, c]);
      if (!runs.length) throw fail('Import batch not found.', 404);
      const run = runs[0];
      if (run.status === 'ROLLED_BACK') throw fail('Batch has already been rolled back.', 409);

      const sealedRuns = await q(
        "SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation r ON r.draft_id=d.id AND r.company_id=d.company_id WHERE d.company_id=? AND r.state='Sealed' ORDER BY d.period DESC",
        [c]
      );
      if (sealedRuns.length) {
        const latestSealed = sealedRuns[0].period;
        if (!run.cutover_date || run.cutover_date.slice(0, 7) <= latestSealed) {
          throw fail(`Cannot roll back batch ${id} because Sealed payroll period ${latestSealed} depends on or follows it.`, 409, { code: 'BATCH_LOCKED_BY_SEALED_RUN' });
        }
      }

      await q('DELETE FROM person_relationships WHERE company_id=? AND import_batch_id=?', [c, id]);
      await q('DELETE FROM attendance_daily WHERE company_id=? AND import_batch_id=?', [c, id]);
      await q('DELETE FROM punches WHERE company_id=? AND import_batch_id=?', [c, id]);
      await q('DELETE FROM ot_od_records WHERE company_id=? AND import_batch_id=?', [c, id]);
      await q('DELETE FROM historical_payroll_summaries WHERE company_id=? AND import_batch_id=?', [c, id]);

      const ledgerRows = await q('SELECT id, employee_id, leave_type_id, days, effective_date, period FROM leave_ledger WHERE company_id=? AND import_batch_id=?', [c, id]);
      for (const lr of ledgerRows) {
        await q(
          `INSERT INTO leave_ledger(id,company_id,employee_id,leave_type_id,entry_type,days,effective_date,period,idempotency_key,reason,reverses_entry_id,data_origin,created_at,actor_id)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [randomUUID(), c, lr.employee_id, lr.leave_type_id, 'Reversal', -Number(lr.days), lr.effective_date, lr.period, `rb:${id}:${lr.id}`, `Batch rollback: ${rollbackNote.slice(0, 120)}`, lr.id, 'ROLLBACK', now, req.user.id]
        );
      }

      const empCreated = await q('SELECT id FROM employees WHERE company_id=? AND import_batch_id=?', [c, id]);
      if (empCreated.length) {
        const empIds = empCreated.map(e => e.id);
        const marks = empIds.map(() => '?').join(',');
        await q(`DELETE FROM reporting_lines WHERE company_id=? AND (employee_id IN (${marks}) OR manager_employee_id IN (${marks}))`, [c, ...empIds, ...empIds]);
        await q(`DELETE FROM employee_assignments WHERE company_id=? AND employee_id IN (${marks})`, [c, ...empIds]);
        await q(`DELETE FROM employments WHERE company_id=? AND employee_id IN (${marks})`, [c, ...empIds]);
        await q(`DELETE FROM preboarding_items WHERE company_id=? AND employee_id IN (${marks})`, [c, ...empIds]).catch(() => {});
        await q(`DELETE FROM employees WHERE company_id=? AND id IN (${marks})`, [c, ...empIds]);
      }

      await q('UPDATE integration_sync_runs SET status=?, rollback_note=?, rolled_back_by=?, rolled_back_at=? WHERE id=? AND company_id=?', ['ROLLED_BACK', rollbackNote, req.user.id, now, id, c]);
      await audit(q, req.user, 'import.batch_rolled_back', `${id}:${rollbackNote.slice(0, 80)}`);
    });

    res.json({ ok: true, batchId: id, status: 'ROLLED_BACK' });
  }));
}
