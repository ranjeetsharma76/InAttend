const conflict = message => Object.assign(new Error(message), { status: 409 });

// Validate the incoming roster against the recipient's existing schedule before
// either side of a consented swap is changed.
export async function validateSwapDestination(q, companyId, current, incoming, resolveSite) {
  if (current.status !== 'Published' || incoming.status !== 'Published') {
    throw conflict('Both shifts must still be published.');
  }
  if (![current.capture_start, incoming.capture_start].every(value => Number.isFinite(Date.parse(value)) && Date.parse(value) > Date.now())) {
    throw conflict('Only future shifts can be swapped.');
  }
  if (![incoming.shift_start, incoming.shift_end, incoming.capture_end].every(value => Number.isFinite(Date.parse(value))) ||
      Date.parse(incoming.shift_start) >= Date.parse(incoming.shift_end) ||
      Date.parse(incoming.capture_start) >= Date.parse(incoming.capture_end)) {
    throw conflict('The incoming shift has an invalid time window.');
  }
  const targetSite = await resolveSite(q, companyId, current.employee_id, incoming.shift_date);
  const sourceSite = await resolveSite(q, companyId, incoming.employee_id, incoming.shift_date);
  if (targetSite.time_zone !== sourceSite.time_zone) {
    throw conflict('Swaps across different site time zones require a roster reassignment.');
  }
  const master = incoming.shift_master_id
    ? (await q('SELECT site_id,min_rest_hours FROM shift_masters WHERE id=? AND company_id=?', [incoming.shift_master_id, companyId]))[0]
    : null;
  if (incoming.shift_master_id && !master) throw conflict('The incoming shift master is unavailable.');
  if (master?.site_id && master.site_id !== targetSite.site_id) throw conflict('The incoming shift is restricted to another site.');
  const clashes = await q('SELECT id FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND id<>? AND (shift_date=? OR (capture_start<? AND capture_end>?))',
    [companyId, current.employee_id, current.id, incoming.shift_date, incoming.capture_end, incoming.capture_start]);
  if (clashes.length) throw conflict('The incoming shift overlaps an existing roster or capture window.');
  const neighbors = await q(`SELECT r.shift_start,r.shift_end,m.min_rest_hours FROM active_shift_rosters r LEFT JOIN shift_masters m ON m.id=r.shift_master_id AND m.company_id=r.company_id
    WHERE r.company_id=? AND r.employee_id=? AND r.id<>? AND r.shift_start<? AND r.shift_end>?`,
    [companyId, current.employee_id, current.id,
      new Date(Date.parse(incoming.shift_end) + 24 * 3600000).toISOString(),
      new Date(Date.parse(incoming.shift_start) - 24 * 3600000).toISOString()]);
  for (const other of neighbors) {
    const required = Math.max(Number(master?.min_rest_hours ?? 0), Number(other.min_rest_hours ?? 0)) * 3600000;
    const gap = Date.parse(other.shift_end) <= Date.parse(incoming.shift_start)
      ? Date.parse(incoming.shift_start) - Date.parse(other.shift_end)
      : Date.parse(other.shift_start) - Date.parse(incoming.shift_end);
    if (gap < required) throw conflict('The incoming shift violates the minimum rest gap.');
  }
}
