import test from 'node:test';
import assert from 'node:assert/strict';
import {partPrefix, recordOverride} from '../server/modules/payroll/overrideAudit.js';

test('SQL Server payroll overrides preserve the full reason and blockers within audit field widths', async () => {
  const user = {company_id:'company', id:'reviewer'};
  const reason = 'x'.repeat(40) + '🧾'.repeat(230);
  const blockers = ['Not sealed', 'Missing review '.repeat(20)];
  const rows = [];
  await recordOverride(async (_, params) => rows.push(params), user, 'run', 'Approved', reason, blockers);
  const [event, ...parts] = rows;
  assert.equal(event[3], 'payroll_run.governance_override');
  assert.equal(event[4], 'run');
  assert.ok(parts.length > 10);
  assert.equal(new Set(rows.map(r=>r[0])).size,rows.length);
  for (const [, company, actor, action, text, at] of parts) {
    assert.equal(company, user.company_id);
    assert.equal(actor, user.id);
    assert.equal(at, event[5]);
    assert.ok(action.startsWith(partPrefix + event[0] + '.'));
    assert.ok(action.length <= 100 && text.length <= 64);
    assert.equal(Buffer.from(text).toString(), text);
  }
  const joined = parts.reverse().sort((a,b)=>a[3].localeCompare(b[3])).map(r=>r[4]).join('');
  assert.equal(joined, '|target=Approved|reason=' + reason + '|blockers=' + blockers.join(' ; '));
});

test('an audit write failure propagates to the payroll transaction', async () => {
  let count = 0;
  const q = async () => { if (++count === 2) throw new Error('write failed'); };
  await assert.rejects(recordOverride(q, {id:'reviewer',company_id:'company'}, 'run', 'Published', 'Demo audit', ['Test']), /write failed/);
});
