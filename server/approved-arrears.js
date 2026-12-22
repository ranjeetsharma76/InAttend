import {createHash} from 'node:crypto';

const digest = payload => createHash('sha256').update(payload).digest('hex');

// Both attendance closing and payslip generation must use the same sealed evidence.
export async function approvedArrears(q, companyId, draftId, blockers) {
  if (!draftId) return [];
  const adjustments=await q(`SELECT a.id,a.source_draft_id,a.source_version_id,a.employee_id,a.payable_day_delta,a.overtime_minute_delta,a.reason,a.decided_by,a.decided_at,a.decision_reason,d.period AS source_period,r.state AS source_state,v.payload AS calculation_payload,v.sha256 AS calculation_sha,sn.id AS sealed_id,sn.payload AS sealed_payload,sn.sha256 AS sealed_sha,sn.calculation_version_id AS sealed_calculation
    FROM payroll_arrears a
    JOIN payroll_period_drafts d ON d.id=a.source_draft_id AND d.company_id=a.company_id
    LEFT JOIN payroll_reconciliation r ON r.draft_id=d.id AND r.company_id=d.company_id
    JOIN payroll_calculation_versions v ON v.id=a.source_version_id AND v.company_id=a.company_id AND v.draft_id=d.id
    LEFT JOIN payroll_sealed_snapshots sn ON sn.company_id=d.company_id AND sn.draft_id=d.id AND sn.version=(SELECT MAX(x.version)
    FROM payroll_sealed_snapshots x WHERE x.draft_id=d.id AND x.company_id=d.company_id) WHERE a.company_id=? AND a.target_draft_id=? AND a.status='Approved'
    AND NOT EXISTS (SELECT 1
    FROM payroll_arrears_voids av WHERE av.company_id=a.company_id AND av.arrears_id=a.id) ORDER BY a.id`,[companyId,draftId]);
  const valid = [];
  for (const a of adjustments) {
    if (a.source_state !== 'Sealed' || !a.sealed_id || a.sealed_calculation !== a.source_version_id ||
        digest(a.calculation_payload) !== a.calculation_sha || digest(a.sealed_payload) !== a.sealed_sha) {
      blockers.push('An approved arrears adjustment has a stale or invalid source. Void it and submit against the latest seal.');
      continue;
    }
    let source;
    try { source = JSON.parse(a.calculation_payload); }
    catch { blockers.push('An approved arrears source calculation is invalid.'); continue; }
    if (!source.calculation?.records?.some(x => x.employeeId === a.employee_id)) {
      blockers.push('An approved arrears employee is missing from its source calculation.');
      continue;
    }
    valid.push(a);
  }
  return valid;
}

export async function arrearsByEmployee(q, companyId, draftId, blockers) {
  const totals = new Map();
  for (const a of await approvedArrears(q, companyId, draftId, blockers)) {
    const row = totals.get(a.employee_id) || { arrearsDays: 0, arrearsOvertimeMinutes: 0 };
    row.arrearsDays += Number(a.payable_day_delta);
    row.arrearsOvertimeMinutes += Number(a.overtime_minute_delta);
    totals.set(a.employee_id, row);
  }
  return totals;
}
