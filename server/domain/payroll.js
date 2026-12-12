// A contract for a future closed-period handoff, not a payroll calculation.
export function buildPayrollHandoff({period, state, sealedAt, records}) {
  if (typeof period !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new Error('Invalid period.');
  if (state !== 'Closed' || typeof sealedAt !== 'string' || !Number.isFinite(Date.parse(sealedAt))) throw new Error('A sealed closed period is required.');
  if (!Array.isArray(records)) throw new Error('Records are required.');
  const ids = new Set();
  const items = records.map(record => {
    if (typeof record.employeeId !== 'string' || !record.employeeId.trim() || ids.has(record.employeeId)) throw new Error('Employee identifiers must be unique.');
    ids.add(record.employeeId);
    for (const key of ['workedMinutes', 'approvedOvertimeMinutes', 'leaveDays']) {
      if (!Number.isFinite(record[key]) || record[key] < 0 || (key !== 'leaveDays' && !Number.isInteger(record[key]))) throw new Error('Invalid attendance total.');
    }
    return {employeeId: record.employeeId, workedMinutes: record.workedMinutes, approvedOvertimeMinutes: record.approvedOvertimeMinutes, leaveDays: record.leaveDays};
  }).sort((a, b) => a.employeeId < b.employeeId ? -1 : a.employeeId > b.employeeId ? 1 : 0);
  return {version: 1, period, sealedAt, records: items};
}
