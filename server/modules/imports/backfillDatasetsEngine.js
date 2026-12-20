import { randomUUID } from 'node:crypto';
import { parseDateWithFormat } from '../../../shared/imports/csvUtils.js';
import { buildEmployeeLookupMaps, projectRowByMapping, resolveEmpFromMaps } from './importHelpers.js';

const VALID_ATT_STATUS = new Set(['P', 'A', 'L', 'WO', 'H', 'HD', 'MP', 'LT', 'HISTORICAL_SEALED']);

function guardCutover(dateIso, ctx) {
  if (ctx.importMode !== 'HISTORICAL_BACKFILL' || !ctx.cutoverDate) return null;
  if (dateIso > ctx.cutoverDate && !ctx.overrideCutover) {
    return `Date ${dateIso} exceeds cutover date ${ctx.cutoverDate}.`;
  }
  return null;
}

export async function runBackfillDataset(q, ctx, { datasetType, records, mapping, dryRun }) {
  const { companyId, user, batchId, importMode, dateFormat, attendanceMode, cutoverDate } = ctx;
  const maps = await buildEmployeeLookupMaps(q, companyId);
  const leaveTypes = await q('SELECT id, code FROM leave_types WHERE company_id=?', [companyId]);
  const ltByCode = new Map(leaveTypes.map(lt => [lt.code.toLowerCase(), lt.id]));

  const dlq = [];
  const previewRows = [];
  let createdCount = 0, updatedCount = 0, skippedCount = 0;
  const now = new Date().toISOString();
  const origin = importMode === 'HISTORICAL_BACKFILL' ? 'HISTORICAL_IMPORT' : 'LIVE';

  for (const rec of records) {
    const { fields } = projectRowByMapping(rec.data, mapping);
    const emp = resolveEmpFromMaps(maps, fields.identifier);
    const identifier = String(fields.identifier || `row:${rec.rowNumber}`).trim();
    if (!emp) {
      dlq.push({ rowNumber: rec.rowNumber, errorCode: 'EMPLOYEE_NOT_FOUND', errorMessage: `Employee "${identifier}" not found.`, identifier, rawRow: rec.data });
      previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: `Employee "${identifier}" not found.` });
      continue;
    }

    if (datasetType === 'DAILY_ATTENDANCE') {
      const dt = parseDateWithFormat(fields.attendance_date, dateFormat) || parseDateWithFormat(fields.attendance_date, 'YYYY-MM-DD');
      if (!dt) {
        dlq.push({ rowNumber: rec.rowNumber, errorCode: 'INVALID_DATE', errorMessage: `Invalid attendance_date (${dateFormat}).`, identifier, rawRow: rec.data });
        previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: 'Invalid attendance_date.' });
        continue;
      }
      const cutErr = guardCutover(dt, ctx);
      if (cutErr) {
        dlq.push({ rowNumber: rec.rowNumber, errorCode: 'CUTOVER_DATE_VIOLATION', errorMessage: cutErr, identifier, rawRow: rec.data });
        previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: cutErr });
        continue;
      }
      const rawSt = String(fields.status_code || '').trim().toUpperCase();
      if (!VALID_ATT_STATUS.has(rawSt)) {
        dlq.push({ rowNumber: rec.rowNumber, errorCode: 'INVALID_STATUS', errorMessage: `Unsupported status_code "${rawSt}".`, identifier, rawRow: rec.data });
        previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: `Unsupported status_code "${rawSt}".` });
        continue;
      }
      const sealed = attendanceMode === 'AS_IS_SEALED';
      const finalStatus = sealed ? 'HISTORICAL_SEALED' : rawSt;
      const workedMin = Math.max(0, Math.round(Number(fields.worked_minutes || 0) || 0));
      const otMin = Math.max(0, Math.round(Number(fields.overtime_minutes || 0) || 0));
      const lateMin = Math.max(0, Math.round(Number(fields.late_minutes || 0) || 0));
      createdCount++;
      previewRows.push({ rowNumber: rec.rowNumber, action: 'CREATE', identifier, summary: `${dt} · ${finalStatus} · ${workedMin}m` });
      if (!dryRun) {
        const existing = await q(
          'SELECT id FROM attendance_daily WHERE company_id=? AND employee_id=? AND attendance_date=?',
          [companyId, emp.id, dt]
        );
        if (existing.length) {
          await q(
            `UPDATE attendance_daily
             SET status_code=?,in_time=?,out_time=?,worked_minutes=?,overtime_minutes=?,late_minutes=?,
                 is_sealed=?,sealed_mode=?,data_origin=?,import_batch_id=?,updated_at=?
             WHERE company_id=? AND employee_id=? AND attendance_date=?`,
            [finalStatus, fields.in_time || null, fields.out_time || null, workedMin, otMin, lateMin, sealed ? 1 : 0, sealed ? 'AS_IS_SEALED' : 'RECALCULATE_OPEN', origin, batchId, now, companyId, emp.id, dt]
          );
        } else {
          await q(
            `INSERT INTO attendance_daily(id,company_id,employee_id,attendance_date,status_code,in_time,out_time,worked_minutes,overtime_minutes,late_minutes,shift_code,is_sealed,sealed_mode,data_origin,import_batch_id,created_at,updated_at)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [randomUUID(), companyId, emp.id, dt, finalStatus, fields.in_time || null, fields.out_time || null, workedMin, otMin, lateMin, fields.shift_code || null, sealed ? 1 : 0, sealed ? 'AS_IS_SEALED' : 'RECALCULATE_OPEN', origin, batchId, now, now]
          );
        }
      }
    } else if (datasetType === 'RAW_PUNCHES') {
      let occurredAt = null;
      let attDate = null;
      if (fields.occurred_at && Number.isFinite(Date.parse(fields.occurred_at))) {
        occurredAt = new Date(fields.occurred_at).toISOString();
        attDate = occurredAt.slice(0, 10);
      } else {
        attDate = parseDateWithFormat(fields.punch_date, dateFormat) || parseDateWithFormat(fields.punch_date, 'YYYY-MM-DD');
        const tm = String(fields.punch_time || '09:00').trim();
        if (attDate && /^\d{2}:\d{2}(:\d{2})?$/.test(tm)) {
          occurredAt = `${attDate}T${tm.length === 5 ? tm + ':00' : tm}+05:30`;
          if (Number.isFinite(Date.parse(occurredAt))) occurredAt = new Date(occurredAt).toISOString();
          else occurredAt = null;
        }
      }
      const dir = String(fields.direction || '').trim().toUpperCase();
      if (!occurredAt || !attDate || !['IN', 'OUT'].includes(dir)) {
        dlq.push({ rowNumber: rec.rowNumber, errorCode: 'INVALID_PUNCH', errorMessage: 'Valid punch date/time and direction (IN/OUT) required.', identifier, rawRow: rec.data });
        previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: 'Invalid punch timestamp or direction.' });
        continue;
      }
      const cutErr = guardCutover(attDate, ctx);
      if (cutErr) {
        dlq.push({ rowNumber: rec.rowNumber, errorCode: 'CUTOVER_DATE_VIOLATION', errorMessage: cutErr, identifier, rawRow: rec.data });
        previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: cutErr });
        continue;
      }
      createdCount++;
      previewRows.push({ rowNumber: rec.rowNumber, action: 'CREATE', identifier, summary: `${attDate} ${dir} (${origin})` });
      if (!dryRun) {
        await q(
          `INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,work_mode,attendance_date,capture_method,import_batch_id,data_origin,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
          [randomUUID(), companyId, emp.id, occurredAt, dir, fields.source || 'Historical', fields.work_mode || null, attDate, 'HISTORICAL_CSV', batchId, origin, now]
        );
      }
    } else if (datasetType === 'LEAVE_OPENING_BALANCES') {
      const ltId = ltByCode.get(String(fields.leave_type_code || '').trim().toLowerCase());
      const days = Number(fields.days);
      const effDate = (fields.effective_date ? (parseDateWithFormat(fields.effective_date, dateFormat) || parseDateWithFormat(fields.effective_date, 'YYYY-MM-DD')) : cutoverDate) || new Date().toISOString().slice(0, 10);
      if (!ltId || !Number.isFinite(days)) {
        dlq.push({ rowNumber: rec.rowNumber, errorCode: 'INVALID_LEAVE_BALANCE', errorMessage: 'Valid leave_type_code and numeric days required.', identifier, rawRow: rec.data });
        previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: 'Invalid leave_type_code or days.' });
        continue;
      }
      const cutErr = guardCutover(effDate, ctx);
      if (cutErr) {
        dlq.push({ rowNumber: rec.rowNumber, errorCode: 'CUTOVER_DATE_VIOLATION', errorMessage: cutErr, identifier, rawRow: rec.data });
        previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: cutErr });
        continue;
      }
      createdCount++;
      previewRows.push({ rowNumber: rec.rowNumber, action: 'CREATE', identifier, summary: `${fields.leave_type_code}: ${days}d as of ${effDate}` });
      if (!dryRun) {
        await q(
          `INSERT INTO leave_ledger(id,company_id,employee_id,leave_type_id,entry_type,days,effective_date,period,idempotency_key,reason,import_batch_id,data_origin,created_at,actor_id)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [randomUUID(), companyId, emp.id, ltId, 'Opening', days, effDate, effDate.slice(0, 7), `hist-open:${batchId}:${rec.rowNumber}`, fields.reason || `Historical opening balance (${effDate})`, batchId, origin, now, user.id]
        );
      }
    } else if (datasetType === 'OT_OD_RECORDS') {
      const dt = parseDateWithFormat(fields.record_date, dateFormat) || parseDateWithFormat(fields.record_date, 'YYYY-MM-DD');
      const rType = String(fields.record_type || '').trim().toUpperCase();
      const mins = Math.round(Number(fields.minutes));
      if (!dt || !['OT', 'OD'].includes(rType) || !Number.isFinite(mins) || mins <= 0) {
        dlq.push({ rowNumber: rec.rowNumber, errorCode: 'INVALID_OT_OD', errorMessage: 'Valid date, record_type (OT/OD), and positive minutes required.', identifier, rawRow: rec.data });
        previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: 'Invalid OT/OD row.' });
        continue;
      }
      const cutErr = guardCutover(dt, ctx);
      if (cutErr) {
        dlq.push({ rowNumber: rec.rowNumber, errorCode: 'CUTOVER_DATE_VIOLATION', errorMessage: cutErr, identifier, rawRow: rec.data });
        previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: cutErr });
        continue;
      }
      createdCount++;
      previewRows.push({ rowNumber: rec.rowNumber, action: 'CREATE', identifier, summary: `${dt} · ${rType} ${mins}m` });
      if (!dryRun) {
        const existing = await q(
          'SELECT id FROM ot_od_records WHERE company_id=? AND employee_id=? AND record_date=? AND record_type=?',
          [companyId, emp.id, dt, rType]
        );
        if (existing.length) {
          await q(
            `UPDATE ot_od_records
             SET minutes=?,status=?,remarks=?,import_batch_id=?
             WHERE company_id=? AND employee_id=? AND record_date=? AND record_type=?`,
            [mins, fields.status || 'Approved', fields.remarks || null, batchId, companyId, emp.id, dt, rType]
          );
        } else {
          await q(
            `INSERT INTO ot_od_records(id,company_id,employee_id,record_date,record_type,minutes,status,remarks,data_origin,import_batch_id,created_by,created_at)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
            [randomUUID(), companyId, emp.id, dt, rType, mins, fields.status || 'Approved', fields.remarks || null, origin, batchId, user.id, now]
          );
        }
      }
    } else if (datasetType === 'HISTORICAL_PAYROLL') {
      const period = String(fields.period || '').trim();
      const payable = Number(fields.payable_days);
      const gross = Number(fields.gross_amount);
      const net = Number(fields.net_amount);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period) || !Number.isFinite(payable) || !Number.isFinite(gross) || !Number.isFinite(net)) {
        dlq.push({ rowNumber: rec.rowNumber, errorCode: 'INVALID_PAYROLL', errorMessage: 'Valid YYYY-MM period, payable_days, gross_amount, and net_amount required.', identifier, rawRow: rec.data });
        previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: 'Invalid historical payroll fields.' });
        continue;
      }
      const cutErr = guardCutover(`${period}-01`, ctx);
      if (cutErr) {
        dlq.push({ rowNumber: rec.rowNumber, errorCode: 'CUTOVER_DATE_VIOLATION', errorMessage: cutErr, identifier, rawRow: rec.data });
        previewRows.push({ rowNumber: rec.rowNumber, action: 'ERROR', identifier, error: cutErr });
        continue;
      }
      createdCount++;
      previewRows.push({ rowNumber: rec.rowNumber, action: 'CREATE', identifier, summary: `${period} · ${payable}d · Net ${net}` });
      if (!dryRun) {
        const existing = await q(
          'SELECT id FROM historical_payroll_summaries WHERE company_id=? AND employee_id=? AND period=?',
          [companyId, emp.id, period]
        );
        if (existing.length) {
          await q(
            `UPDATE historical_payroll_summaries
             SET payable_days=?,lop_days=?,ot_minutes=?,gross_amount=?,net_amount=?,import_batch_id=?
             WHERE company_id=? AND employee_id=? AND period=?`,
            [payable, Number(fields.lop_days || 0), Math.round(Number(fields.ot_minutes || 0)), gross, net, batchId, companyId, emp.id, period]
          );
        } else {
          await q(
            `INSERT INTO historical_payroll_summaries(id,company_id,employee_id,period,payable_days,lop_days,ot_minutes,gross_amount,net_amount,currency,data_origin,import_batch_id,created_by,created_at)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [randomUUID(), companyId, emp.id, period, payable, Number(fields.lop_days || 0), Math.round(Number(fields.ot_minutes || 0)), gross, net, fields.currency || 'INR', origin, batchId, user.id, now]
          );
        }
      }
    }
  }

  return { totalRows: records.length, createdCount, updatedCount, skippedCount, dlqCount: dlq.length, dlq, previewRows: previewRows.slice(0, 200), purgeDropWarning: null };
}
