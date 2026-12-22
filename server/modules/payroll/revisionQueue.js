import {addExact} from '../../../shared/finance/exactDecimal.js';

export async function queuedRevisions(q, company, period) {
  const rows = await q(
    `SELECT id,employee_id,source_period,earnings_delta,pf_delta,tds_delta
     FROM compensation_arrears_queue
     WHERE company_id=? AND status='Queued' AND source_period<?
     ORDER BY employee_id,source_period,id`, [company,period]);
  const grouped = new Map();
  for (const row of rows) {
    if (!grouped.has(row.employee_id)) grouped.set(row.employee_id, []);
    grouped.get(row.employee_id).push(row);
  }
  return grouped;
}

export function matchesRevisionQueue(slip, rows) {
  const saved = JSON.parse(slip.bank_snapshot_json || '{}').revisionArrearsIds ?? [];
  if (saved.length !== rows.length || rows.some((row,i) => row.id !== saved[i])) return false;
  const earnings = JSON.parse(slip.earnings_json || '[]');
  const deductions = JSON.parse(slip.deductions_json || '[]');
  const amount = (lines,code) => addExact(lines.filter(x=>x.code===code).map(x=>x.amount));
  const sum = key => addExact(rows.map(r=>r[key] ?? 0));
  return amount(earnings,'RETRO_ARREARS') === sum('earnings_delta') &&
    amount(deductions,'RETRO_PF') === sum('pf_delta') &&
    amount(deductions,'RETRO_TDS') === sum('tds_delta');
}

// An attendance override must never mark a salary adjustment paid on a stale slip.
export async function validateRevisionSlips(q, company, run) {
  const queued = await queuedRevisions(q,company,run.period);
  const slips = await q(
    `SELECT employee_id,salary_structure_id,bank_snapshot_json,earnings_json,deductions_json
     FROM payslips WHERE company_id=? AND payroll_run_id=? AND status!='Hold'`, [company,run.id]);
  const next = new Date(Date.UTC(Number(run.period.slice(0,4)),Number(run.period.slice(5)),1)).toISOString().slice(0,10);
  const structures = await q(
    `SELECT employee_id,id FROM employee_salary_structures
     WHERE company_id=? AND effective_from<? AND (effective_to IS NULL OR effective_to>=?)
     ORDER BY effective_from DESC,created_at DESC`, [company,next,run.period+'-01']);
  const latest = new Map();
  for (const s of structures) if (!latest.has(s.employee_id)) latest.set(s.employee_id,s.id);
  for (const slip of slips) {
    const current = latest.get(slip.employee_id);
    if ((current && current !== slip.salary_structure_id) ||
        !matchesRevisionQueue(slip, queued.get(slip.employee_id) ?? [])) {
      throw Object.assign(new Error('Salary revisions or arrears changed. Return the pay run to Draft and sync attendance before approval or publication.'), {status:409});
    }
  }
  return queued;
}
