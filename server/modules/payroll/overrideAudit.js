import {randomUUID} from 'node:crypto';

// SQL Server stores audit targets as nvarchar(64). Keep the run ID searchable
// and store the complete explanation in ordered parts in the same transaction.
export const partPrefix = 'payroll.override.detail.';
export async function recordOverride(q, user, runId, status, reason, blockers) {
  const id = randomUUID();
  const at = new Date().toISOString();
  const insert = (key, action, target) => q(
    'INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',
    [key,user.company_id,user.id,action,target,at]);
  await insert(id, 'payroll_run.governance_override', runId);
  const detail = `|target=${status}|reason=${reason}|blockers=${blockers.join(' ; ')}`;
  let part = 0;
  for (let start = 0; start < detail.length;) {
    let end = Math.min(start+64, detail.length);
    if (end < detail.length && /[\uD800-\uDBFF]/.test(detail[end-1])) end--;
    await insert(randomUUID(), partPrefix+id+'.'+String(part++).padStart(6,'0'), detail.slice(start,end));
    start = end;
  }
}

// Reconstruct before filtering so searches and pagination see one logical event.
export const auditSource = `(
  SELECT ev.id, ev.company_id, ev.actor_id, ev.action, ev.occurred_at,
         CONCAT(ev.target_id, detail.suffix) AS target_id
  FROM audit_events ev
  LEFT JOIN (
    SELECT company_id, actor_id, SUBSTRING(action,${partPrefix.length+1},36) AS event_id,
           STRING_AGG(CONVERT(nvarchar(max),target_id),'') WITHIN GROUP (ORDER BY action) AS suffix
    FROM audit_events
    WHERE action LIKE '${partPrefix}%'
    GROUP BY company_id, actor_id, SUBSTRING(action,${partPrefix.length+1},36)
  ) detail ON ev.action='payroll_run.governance_override' AND detail.company_id=ev.company_id
          AND detail.actor_id=ev.actor_id AND detail.event_id=ev.id
  WHERE ev.action NOT LIKE '${partPrefix}%'
)`;
