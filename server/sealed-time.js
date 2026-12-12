// Shared SQLite expression for a single sealed period and punch. Inputs are trusted SQL expressions.
// A matching capture window belongs to its shift date, including overnight shifts. Otherwise use
// the employee's effective site and historical zone; ambiguous or missing assignments fail closed.
export function sealedTimeMatch(company,employee,instant){
 const zone='COALESCE(z.time_zone,s.time_zone)',day=`inattend_local_day(${instant},${zone})`;
 const candidates=`SELECT ${day} AS local_day FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id LEFT JOIN site_time_zones z ON z.site_id=s.id AND z.company_id=s.company_id WHERE a.company_id=${company} AND a.employee_id=${employee} AND ${day} IS NOT NULL AND a.effective_from<=${day} AND (a.effective_to IS NULL OR a.effective_to>=${day}) AND (z.id IS NULL OR (z.effective_from<=${day} AND NOT EXISTS (SELECT 1 FROM site_time_zones later WHERE later.site_id=s.id AND later.company_id=s.company_id AND later.effective_from>z.effective_from AND later.effective_from<=${day})))`;
 const shift=`SELECT r.shift_date FROM shift_rosters r WHERE r.company_id=${company} AND r.employee_id=${employee} AND r.capture_start<=${instant} AND r.capture_end>${instant}`;
 return `(EXISTS (SELECT 1 FROM (${shift}) w WHERE substr(w.shift_date,1,7)=d.period) OR ((SELECT COUNT(*) FROM (${shift}))=0 AND ((SELECT COUNT(*) FROM (${candidates}))=1 AND EXISTS (SELECT 1 FROM (${candidates}) v WHERE substr(v.local_day,1,7)=d.period) OR (SELECT COUNT(*) FROM (${candidates}))<>1 AND d.period||'-01'<=date(${instant},'+2 days') AND date(d.period||'-01','+1 month')>date(${instant},'-2 days'))))`;
}
export async function sealedPeriodForPunch(q,company,employee,instant){
 const rows=await q(`SELECT d.period FROM (SELECT ? AS company,? AS employee,? AS instant) t JOIN payroll_period_drafts d ON d.company_id=t.company JOIN payroll_reconciliation p ON p.draft_id=d.id AND p.company_id=d.company_id AND p.state='Sealed' WHERE ${sealedTimeMatch('t.company','t.employee','t.instant')} LIMIT 1`,[company,employee,instant]);return rows[0]?.period||null;
}
