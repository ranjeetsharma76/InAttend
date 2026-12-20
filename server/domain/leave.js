const DAY = 86400000;
function dateValue(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Date must use YYYY-MM-DD.');
  const time = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) throw new Error('Invalid date.');
  return time;
}

// Requires the caller to supply the employee's applicable schedule and holidays.
export function calculateLeaveDays({from, to, weeklyOffDays, holidays, weeklyOffByDate = {}}) {
  const start = dateValue(from), end = dateValue(to);
  if (end < start || (end - start) / DAY > 365) throw new Error('Invalid leave period.');
  if (!Array.isArray(weeklyOffDays) || weeklyOffDays.some(day => !Number.isInteger(day) || day < 0 || day > 6) || !Array.isArray(holidays)) throw new Error('Schedule and holidays are required.');
  const excludedHolidays = new Set();
  for (const holiday of holidays) {
    dateValue(holiday.date);
    if (!['mandatory', 'optional', 'restricted'].includes(holiday.type)) throw new Error('Invalid holiday type.');
    if (holiday.type === 'mandatory' || holiday.approvedForEmployee === true) excludedHolidays.add(holiday.date);
  }
  const days = [];
  for (let time = start; time <= end; time += DAY) {
    const date = new Date(time), key = date.toISOString().slice(0, 10);
    const classification = (weeklyOffByDate[key] || weeklyOffDays).includes(date.getUTCDay()) ? 'weekly-off' : excludedHolidays.has(key) ? 'holiday' : 'leave';
    days.push({date: key, classification});
  }
  return {leaveDays: days.filter(day => day.classification === 'leave').length, days};
}
