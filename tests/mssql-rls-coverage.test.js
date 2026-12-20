import test from 'node:test';
import assert from 'node:assert/strict';
import { assessMssqlRlsCoverage, collectMssqlRlsCoverage } from '../scripts/lib/mssql-rls-coverage.mjs';

const operations = [['FILTER', null], ['BLOCK', 'AFTER INSERT'], ['BLOCK', 'AFTER UPDATE'], ['BLOCK', 'BEFORE UPDATE'], ['BLOCK', 'BEFORE DELETE']];
const rows = (name, hasCompany = 1, hasTenant = 0, nullable = 0, definition = '([dbo].[inattend_company_scope_authorized]([company_id]))') =>
  operations.map(([predicate_type, operation]) => ({ table_name: name, has_company: hasCompany, has_tenant: hasTenant,
    company_nullable: nullable, is_enabled: 1, predicate_type, operation, predicate_definition: definition }));

test('scoped inventory requires expected enabled filter and all write blocks including sessions', () => {
  const complete = [...rows('sites'), ...rows('sessions', 1, 0, 1)];
  assert.deepEqual(assessMssqlRlsCoverage(complete), { tableCount: 2, problems: [], verifiedTables: ['sites','sessions'] });
  const incomplete = complete.filter(r => !(r.table_name === 'sessions' && r.predicate_type === 'FILTER'));
  assert.match(assessMssqlRlsCoverage(incomplete).problems.join(' '), /sessions: FILTER/);
  assert.deepEqual(assessMssqlRlsCoverage(incomplete).verifiedTables,['sites']);
  incomplete[0].is_enabled = 0;
  assert.match(assessMssqlRlsCoverage(incomplete).problems.join(' '), /sites: FILTER/);
});

test('shared tenant predicates, unknown scope, and invalid inventory fail closed', () => {
  const shared = rows('integration_connections', 1, 1, 1, '([dbo].[inattend_tenant_or_company_authorized]([company_id],[tenant_id]))');
  assert.deepEqual(assessMssqlRlsCoverage(shared).problems, []);
  assert.ok(assessMssqlRlsCoverage(rows('company_shared', 1, 0, 1)).problems.some(p => p.includes('shared-row design')));
  assert.ok(assessMssqlRlsCoverage(rows('sites', 1, 0, 0, 'dbo.allow_everyone(company_id)')).problems.length);
  assert.ok(assessMssqlRlsCoverage([]).problems.length);
  assert.ok(assessMssqlRlsCoverage([{ table_name: 'sites', has_company: 1, has_tenant: 0 }]).problems.length);
});

test('company root is scoped only by the expected id predicate',()=>{
  const company=rows('companies',0,0,0,'([dbo].[inattend_company_scope_authorized]([id]))');
  assert.deepEqual(assessMssqlRlsCoverage(company).verifiedTables,['companies']);
  assert.ok(assessMssqlRlsCoverage(rows('companies',0,0,0,'dbo.allow_everyone(id)')).problems.length);
});

test('coverage refuses incomplete catalog visibility before inventorying', async () => {
  let calls = 0;
  const report = await collectMssqlRlsCoverage(async () => { calls++; return [{ visible: null }]; });
  assert.equal(calls, 1);
  assert.match(report.problems[0], /visibility/);
});
