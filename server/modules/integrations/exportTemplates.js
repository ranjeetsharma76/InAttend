import { createHash } from 'node:crypto';
import { EXPORT_TEMPLATE_META, EXPORT_TEMPLATE_TYPES } from '../../../shared/integrations/constants.js';
import { buildCsv } from '../../../shared/imports/csvUtils.js';
import { loadExternalCodeLookup, resolveExternalCode } from './codeMappingsHelper.js';
import { getCompanySealedDraft, listCompanySealedSnapshots, getCompanyEvidenceSnapshot } from './companySyncAndExportService.js';
import {buildPaidLeaveCounts} from './exportLeaveCounts.js';

const fail = (message, status, code) => Object.assign(new Error(message), { status, code });
const sha256 = s => createHash('sha256').update(s, 'utf8').digest('hex');

function formatInTimeZone(isoUtc, timeZone = 'Asia/Kolkata') {
  const dt = new Date(isoUtc);
  if (Number.isNaN(dt.getTime())) return { date: '', time: '' };
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone || 'Asia/Kolkata',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(dt);
  const get = t => parts.find(p => p.type === t)?.value || '00';
  const hr = get('hour') === '24' ? '00' : get('hour');
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${hr}:${get('minute')}:${get('second')}` };
}

function round2(n) { return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100; }

function trackWarning(warningsMap, category, internalCode) {
  if (!internalCode) return;
  const key = `${category}|${internalCode}`;
  const cur = warningsMap.get(key) || { category, internalCode, count: 0 };
  cur.count++;
  warningsMap.set(key, cur);
}

async function loadSealedPeriodSnapshots(q, tenantId, companyId, periodKey, db = {}) {
  const drafts = db.provider === 'mssql'&&!db.singleIdentityRouting
    ? await getCompanySealedDraft(q, { tenant: tenantId, company: companyId, periodKey })
    : await q(
        `SELECT d.id, d.period, COALESCE(r.state, 'Open') AS state
         FROM payroll_period_drafts d
         LEFT JOIN payroll_reconciliation r ON r.draft_id=d.id AND r.company_id=d.company_id
         WHERE d.company_id=? AND d.period=? LIMIT 1`,
        [companyId, periodKey]
      );
  if (!drafts.length) throw fail(`Payroll period ${periodKey} not found.`, 404, 'PERIOD_NOT_FOUND');
  if (drafts[0].state !== 'Sealed') {
    throw fail(`Period ${periodKey} is currently "${drafts[0].state}". Sealed outbound exports require a Sealed snapshot.`, 409, 'PERIOD_NOT_SEALED');
  }
  const snaps = db.provider === 'mssql'&&!db.singleIdentityRouting
    ? await listCompanySealedSnapshots(q, { tenant: tenantId, company: companyId, draftId: drafts[0].id })
    : await q(
        'SELECT id, version, evidence_snapshot_id, payload, sha256, sealed_at FROM payroll_sealed_snapshots WHERE company_id=? AND draft_id=? ORDER BY version DESC LIMIT 2',
        [companyId, drafts[0].id]
      );
  if (!snaps.length) throw fail(`No sealed snapshot found for period ${periodKey}.`, 409, 'PERIOD_NOT_SEALED');
  for (const s of snaps) {
    if (sha256(s.payload) !== s.sha256) throw fail(`Sealed snapshot v${s.version} integrity check failed.`, 409, 'INTEGRITY_ERROR');
  }
  return { draft: drafts[0], latest: snaps[0], previous: snaps[1] || null };
}

export async function generateSealedExportPackage(q, user, { periodKey, templateType, retroDelta = false },db = {}) {
  if (!EXPORT_TEMPLATE_TYPES.includes(templateType)) throw fail('Unknown export template type.', 400, 'INVALID_TEMPLATE');
  const companyId = user.company_id;
  const tenantId = user.tenant_id||user.home_company_id|| companyId;
  const meta = EXPORT_TEMPLATE_META[templateType];

  const { latest, previous } = await loadSealedPeriodSnapshots(q, tenantId, companyId, periodKey, db);
  const latestPayload = JSON.parse(latest.payload);
  const latestCalc = latestPayload.calculation;
  const prevCalc = previous ? JSON.parse(previous.payload).calculation : null;

  const useRetroDelta = Boolean(retroDelta && meta.supportsRetroDelta && prevCalc);
  const rowType = useRetroDelta ? 'RETRO_DELTA' : 'REGULAR';
  const prevByEmp = new Map((prevCalc?.records || []).map(r => [r.employeeId, r]));

  const empIds = [...new Set((latestCalc.records || []).map(r => r.employeeId))];
  const empMeta = new Map();
  const smeTemplate = templateType === 'TALLY_ZOHO_SUMMARY' || templateType === 'GENERIC_CA_MUSTER';
  const customFields = smeTemplate ? await q('SELECT slot_key FROM custom_field_definitions WHERE company_id=? AND tenant_id=? AND is_enabled=1 AND include_in_export=1 ORDER BY slot_key', [companyId, tenantId]) : [];
  const customSlots = customFields.map(x => x.slot_key).filter(x => /^cf_(0[1-9]|10)$/.test(x));
  if (empIds.length) {
    const marks = empIds.map(() => '?').join(',');
    const empRows = await q(
      `SELECT e.id, e.employee_number, e.display_name, e.external_person_id, e.payroll_code,
              e.cost_center_code, e.base_site_code, e.work_site_code${customSlots.map(x => `, e.${x}`).join('')}
       FROM employees e WHERE e.company_id=? AND e.id IN (${marks})`,
      [companyId, ...empIds]
    );
    for (const e of empRows) empMeta.set(e.id, e);
  }

  // These descriptive fields are not in older sealed snapshots. Resolve them at
  // the end of the period and label them as current metadata in the export note.
  const assignmentMeta = new Map();
  if (smeTemplate && empIds.length) {
    const periodEnd = new Date(Date.UTC(Number(periodKey.slice(0, 4)), Number(periodKey.slice(5, 7)), 0)).toISOString().slice(0, 10);
    const marks = empIds.map(() => '?').join(',');
    const assignments = await q(`SELECT a.employee_id, s.name AS site_name, d.name AS department_name
      FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id
      LEFT JOIN org_masters d ON d.id=a.department_id AND d.company_id=a.company_id
      WHERE a.company_id=? AND a.employee_id IN (${marks}) AND a.effective_from<=?
      AND (a.effective_to IS NULL OR a.effective_to>=?) ORDER BY a.effective_from DESC`, [companyId, ...empIds, periodEnd, periodEnd]);
    for (const a of assignments) if (!assignmentMeta.has(a.employee_id)) assignmentMeta.set(a.employee_id, a);
  }

  const lookup=await loadExternalCodeLookup(q, tenantId, companyId,db);
  const summaryTemplate=['PAYROLL_LOP_SUMMARY','TALLY_ZOHO_SUMMARY','GENERIC_CA_MUSTER'].includes(templateType);
  const periodStart=`${periodKey}-01`,nextPeriod=new Date(Date.UTC(Number(periodKey.slice(0,4)),Number(periodKey.slice(5,7)),1)).toISOString().slice(0,10);
  const dataWarnings=[];
  const optionalRows=async(label,sql,args)=>{try{return await q(sql,args)}catch{dataWarnings.push(`${label} unavailable; corresponding export cells are blank.`);return null}};
  const leaves=summaryTemplate?await optionalRows('Paid leave',"SELECT r.employee_id,r.calendar_snapshot,r.leave_days,t.paid FROM leave_requests r LEFT JOIN leave_types t ON t.id=r.leave_type_id AND t.company_id=r.company_id WHERE r.company_id=? AND r.status='Approved' AND r.start_date<? AND r.end_date>=?",[companyId,nextPeriod,periodStart]):[];
  const odRows=summaryTemplate?await optionalRows('On-duty counts',"SELECT employee_id, COUNT(*) AS od_days FROM ot_od_records WHERE company_id=? AND record_type='OD' AND status IN ('Approved','Settled') AND record_date>=? AND record_date<? GROUP BY employee_id",[companyId,periodStart,nextPeriod]):[];
  const lateRows=summaryTemplate?await optionalRows('Late counts','SELECT employee_id, COUNT(*) AS late_cnt FROM attendance_daily WHERE company_id=? AND attendance_date>=? AND attendance_date<? AND late_minutes>0 GROUP BY employee_id',[companyId,periodStart,nextPeriod]):[];
  const leaveData=leaves===null?null:buildPaidLeaveCounts(leaves,periodStart,nextPeriod);
  if(leaveData?.unknown.size)dataWarnings.push('Some paid leave snapshots or leave types need review; affected export cells are blank.');
  const odByEmp = odRows===null?null:new Map(odRows.map(o => [o.employee_id, Number(o.od_days || 0)]));
  const lateByEmp = lateRows===null?null:new Map(lateRows.map(l => [l.employee_id, Number(l.late_cnt || 0)]));
  const warningsMap = new Map();
  const extSource = meta.source || 'GENERIC';

  const mapCostCenter = rawCc => {
    if (!rawCc) return '';
    const mapped = resolveExternalCode(lookup, extSource, 'COST_CENTER', rawCc);
    if (!mapped) trackWarning(warningsMap, 'COST_CENTER', rawCc);
    return mapped || rawCc;
  };

  let headers = [];
  const rows = [];

  if (templateType === 'PAYROLL_LOP_SUMMARY' || templateType === 'TALLY_ZOHO_SUMMARY' || templateType === 'GENERIC_CA_MUSTER') {
    if (templateType === 'PAYROLL_LOP_SUMMARY') {
      headers = ['external_person_id', 'payroll_code', 'cost_center_code', 'pay_period', 'snapshot_version', 'row_type', 'payable_days', 'lop_days', 'paid_leave_days', 'od_days', 'absent_days', 'late_count', 'ot_hours_total'];
    } else if (templateType === 'TALLY_ZOHO_SUMMARY') {
      headers = ['external_person_id', 'payroll_code', 'cost_center_code', 'pay_period', 'snapshot_version', 'row_type', 'payable_days', 'lop_days', 'ot_hours_total', 'arrears_days', 'employee_number', 'employee_name', 'site', 'department', 'present_days', 'paid_leave_days', 'od_days', 'absent_days', 'late_count', ...customSlots];
    } else {
      headers = ['employee_number', 'external_person_id', 'employee_name', 'cost_center_code', 'pay_period', 'calendar_days', 'payable_days', 'lop_days', 'paid_leave_days', 'absent_days', 'od_days', 'late_count', 'ot_hours_total', 'payroll_code', 'site', 'department', 'present_days', 'snapshot_version', ...customSlots];
    }

    for (const r of latestCalc.records || []) {
      const em = empMeta.get(r.employeeId) || {};
      const prev = useRetroDelta ? (prevByEmp.get(r.employeeId) || {}) : {};
      const basePay = Number(r.adjustedPayableDays ?? r.payableDays ?? 0);
      const prevPay = Number(prev.adjustedPayableDays ?? prev.payableDays ?? 0);
      const payableDays = useRetroDelta ? round2(basePay - prevPay) : round2(basePay);

      const curLop = Number(r.unpaidLeaveDays || 0) + Number(r.confirmedAbsenceDays || 0);
      const prevLop = Number(prev.unpaidLeaveDays || 0) + Number(prev.confirmedAbsenceDays || 0);
      const lopDays = useRetroDelta ? round2(curLop - prevLop) : round2(curLop);

      const curAbs = Number(r.confirmedAbsenceDays || 0);
      const prevAbs = Number(prev.confirmedAbsenceDays || 0);
      const absentDays = useRetroDelta ? round2(curAbs - prevAbs) : round2(curAbs);

      const curOtHrs = round2(Number(r.adjustedOvertimeMinutes ?? r.approvedOvertimeMinutes ?? 0) / 60);
      const prevOtHrs = round2(Number(prev.adjustedOvertimeMinutes ?? prev.approvedOvertimeMinutes ?? 0) / 60);
      const otHours = useRetroDelta ? round2(curOtHrs - prevOtHrs) : curOtHrs;

      if (useRetroDelta && payableDays === 0 && lopDays === 0 && absentDays === 0 && otHours === 0) continue;

      const extId = em.external_person_id || r.employeeNumber || r.employeeId;
      const payCode = em.payroll_code || r.employeeNumber || '';
      const cc = mapCostCenter(em.cost_center_code || '');
      const paidLv = useRetroDelta ? 0 : !leaveData||leaveData.unknown.has(r.employeeId) ? '' : round2(leaveData.counts.get(r.employeeId) || 0);
      const odDays = useRetroDelta ? 0 : !odByEmp ? '' : round2(odByEmp.get(r.employeeId) || 0);
      const lateCnt = useRetroDelta ? 0 : !lateByEmp ? '' : Number(lateByEmp.get(r.employeeId) || 0);
      const assignment = assignmentMeta.get(r.employeeId) || {};
      // Historical snapshots do not include a canonical present-days count.
      const presentDays = r.presentDays ?? '';
      const extra = customSlots.map(slot => em[slot] ?? '');

      if (templateType === 'PAYROLL_LOP_SUMMARY') {
        rows.push([extId, payCode, cc, periodKey, latest.version, rowType, payableDays, lopDays, paidLv, odDays, absentDays, lateCnt, otHours]);
      } else if (templateType === 'TALLY_ZOHO_SUMMARY') {
        rows.push([extId, payCode, cc, periodKey, latest.version, rowType, payableDays, lopDays, otHours, round2(r.arrearsPayableDays || 0), r.employeeNumber || '', r.name || em.display_name || '', assignment.site_name || '', assignment.department_name || '', presentDays, paidLv, odDays, absentDays, lateCnt, ...extra]);
      } else {
        rows.push([r.employeeNumber || '', extId, r.name || em.display_name || '', cc, periodKey, r.calendarDays || 0, payableDays, lopDays, paidLv, absentDays, odDays, lateCnt, otHours, payCode, assignment.site_name || '', assignment.department_name || '', presentDays, latest.version, ...extra]);
      }
    }
  } else if (templateType === 'SF_OT_NON_RECURRING') {
    headers = ['userId', 'payComponent', 'value', 'unit', 'startDate', 'seqNumber'];
    const compInternal = 'OT_REGULAR';
    const mappedComp = resolveExternalCode(lookup, 'SUCCESSFACTORS', 'OT_PAY_COMPONENT', compInternal);
    if (!mappedComp) trackWarning(warningsMap, 'OT_PAY_COMPONENT', compInternal);
    const payComponent = mappedComp || compInternal;
    const seqNumber = Number(`${periodKey.replace('-', '')}${String(latest.version).padStart(2, '0')}`);

    for (const r of latestCalc.records || []) {
      const em = empMeta.get(r.employeeId) || {};
      const prev = useRetroDelta ? (prevByEmp.get(r.employeeId) || {}) : {};
      const curOtHrs = round2(Number(r.adjustedOvertimeMinutes ?? r.approvedOvertimeMinutes ?? 0) / 60);
      const prevOtHrs = round2(Number(prev.adjustedOvertimeMinutes ?? prev.approvedOvertimeMinutes ?? 0) / 60);
      const deltaHrs = useRetroDelta ? round2(curOtHrs - prevOtHrs) : curOtHrs;
      if (deltaHrs === 0) continue;
      rows.push([em.external_person_id || r.employeeNumber || r.employeeId, payComponent, deltaHrs, 'HOURS', `${periodKey}-01`, seqNumber]);
    }
  } else if (templateType === 'SF_EXTERNAL_TIME_DATA') {
    headers = ['externalCode', 'userId', 'startDate', 'startTime', 'endDate', 'endTime', 'timeType'];
    const evRows = db.provider === 'mssql'&&!db.singleIdentityRouting
      ? await getCompanyEvidenceSnapshot(q, { tenant: tenantId, company: companyId, id: latest.evidence_snapshot_id })
      : await q('SELECT payload FROM payroll_evidence_snapshots WHERE id=? AND company_id=?', [latest.evidence_snapshot_id, companyId]);
    const ev = evRows.length ? JSON.parse(evRows[0].payload) : { shifts: [] };
    const siteZones = new Map((await q('SELECT employee_id, s.time_zone FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id WHERE a.company_id=?', [companyId])).map(x => [x.employee_id, x.time_zone]));
    const timeTypeInternal = 'REGULAR_SHIFT';
    const mappedTimeType = resolveExternalCode(lookup, 'SUCCESSFACTORS', 'OD_TYPE', timeTypeInternal);
    if (!mappedTimeType) trackWarning(warningsMap, 'OD_TYPE', timeTypeInternal);
    const timeType = mappedTimeType || timeTypeInternal;

    for (const sh of ev.shifts || []) {
      const em = empMeta.get(sh.employee_id) || {};
      const tz = siteZones.get(sh.employee_id) || 'Asia/Kolkata';
      const st = formatInTimeZone(sh.shift_start, tz);
      const en = formatInTimeZone(sh.shift_end, tz);
      // Critical SAP ExternalTimeData Cross-Midnight Rule:
      // Populate endDate ONLY when startDate !== endDate; leave blank for same-day shifts.
      const endDate = st.date !== en.date ? en.date : '';
      const userId = em.external_person_id || em.employee_number || sh.employee_id;
      const extCode = `${userId}_${st.date}_${sh.id.slice(0, 8)}`;
      rows.push([extCode, userId, st.date, st.time, endDate, en.time, timeType]);
    }
  }

  const csvText = buildCsv(headers, rows);
  const checksumSha256 = sha256(csvText);

  return {
    periodKey,
    templateType,
    snapshotId: latest.id,
    snapshotVersion: Number(latest.version),
    previousSnapshotVersion: useRetroDelta ? Number(previous.version) : null,
    isRetroDelta: useRetroDelta,
    headers,
    rows,
    rowCount: rows.length,
    unmappedWarnings: [...warningsMap.values()],
    unmappedWarningCount: warningsMap.size,
    adminNote: [meta.adminNote, summaryTemplate ? 'Supplementary leave, duty and late counts are read at export time; they are not frozen in older sealed snapshots.' : null, smeTemplate ? 'Employee metadata and custom fields are read at export time. Present days are blank if unavailable in the snapshot.' : null, ...dataWarnings].filter(Boolean).join(' ') || null,
    checksumSha256,
    csvText,
    filename: `inattend-${templateType.toLowerCase()}-${periodKey}-v${latest.version}${useRetroDelta ? '-retro' : ''}.csv`,
  };
}
