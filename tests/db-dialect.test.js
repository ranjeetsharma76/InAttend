import test from 'node:test';
import assert from 'node:assert/strict';
import { SUPPORTED_DB_PROVIDERS, translateSqlForProvider } from '../server/db-dialect.js';
import { baselineStatements, migrations, openDatabase } from '../server/database.js';

test('supports sqlite, postgres, mssql, and mysql providers', () => {
  assert.deepEqual(SUPPORTED_DB_PROVIDERS, ['sqlite', 'postgres', 'mssql', 'mysql']);
  assert.throws(() => translateSqlForProvider('oracle', 'SELECT 1'), /Unsupported DB_PROVIDER/);
});

test('PostgreSQL placeholder rewriting skips single-quoted string literals', () => {
  const sql = "SELECT id, 'what?' AS q FROM employees WHERE company_id=? AND status=? AND note<>'it''s ok?'";
  const out = translateSqlForProvider('postgres', sql);
  assert.equal(out, "SELECT id, 'what?' AS q FROM employees WHERE company_id=$1 AND status=$2 AND note<>'it''s ok?'");
});

test('MSSQL placeholder rewriting and pagination translation preserve named parameter bindings', () => {
  assert.equal(translateSqlForProvider('mssql', "SELECT rule, 'rule' AS note FROM payroll_policies WHERE rule=?"), "SELECT [rule], 'rule' AS note FROM payroll_policies WHERE [rule]=@p0");
  const paged = 'SELECT id, display_name FROM employees WHERE company_id=? AND status=? ORDER BY display_name ASC LIMIT ? OFFSET ?';
  assert.equal(
    translateSqlForProvider('mssql', paged),
    'SELECT id, display_name FROM employees WHERE company_id=@p0 AND status=@p1 ORDER BY display_name ASC OFFSET @p3 ROWS FETCH NEXT @p2 ROWS ONLY'
  );
  assert.equal(translateSqlForProvider('mssql','SELECT e.id FROM employees e WHERE e.company_id=? ORDER BY e.display_name,e.id LIMIT ? OFFSET ?'),'SELECT e.id FROM employees e WHERE e.company_id=@p0 ORDER BY e.display_name,e.id OFFSET @p2 ROWS FETCH NEXT @p1 ROWS ONLY');

  const limited = 'SELECT id FROM punches WHERE company_id=? ORDER BY occurred_at DESC LIMIT 50';
  assert.equal(
    translateSqlForProvider('mssql', limited),
    'SELECT id FROM punches WHERE company_id=@p0 ORDER BY occurred_at DESC OFFSET 0 ROWS FETCH NEXT 50 ROWS ONLY'
  );

  const unordered = 'SELECT DISTINCT company_id FROM sites LIMIT 5';
  assert.equal(
    translateSqlForProvider('mssql', unordered),
    'SELECT DISTINCT TOP (5) company_id FROM sites'
  );
});

test('all baseline statements and all 46 migrations translate cleanly for PostgreSQL and MSSQL', () => {
  const allStatements = [
    ...baselineStatements,
    ...migrations.flatMap(m => m.statements || [])
  ];
  assert.ok(allStatements.length >= 90, 'Expected full baseline + 46 migrations');

  for (const stmt of allStatements) {
    const pgSql = translateSqlForProvider('postgres', stmt);
    assert.ok(pgSql.length > 0);
    assert.ok(!pgSql.includes('?'), `Postgres DDL should not retain ?: ${pgSql}`);

    const msSql = translateSqlForProvider('mssql', stmt);
    assert.ok(msSql.length > 0);
    assert.ok(!/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS/i.test(msSql), `MSSQL should not contain IF NOT EXISTS CREATE TABLE: ${msSql}`);
    assert.ok(!/ADD\s+COLUMN/i.test(msSql), `MSSQL ALTER TABLE must not contain ADD COLUMN: ${msSql}`);
    assert.ok(!/\bTEXT\b/i.test(msSql.replace(/'[^']*'/g, "''")), `MSSQL DDL should map TEXT to NVARCHAR(MAX): ${msSql}`);
  }

  // Verify nullable unique index gets filtered WHERE clause on MSSQL
  const sessIdx = translateSqlForProvider('mssql', 'CREATE UNIQUE INDEX IF NOT EXISTS sessions_public_id ON sessions(session_id)');
  assert.match(sessIdx, /WHERE session_id IS NOT NULL/i);
});

test('openDatabase validates DATABASE_URL for postgres and mssql and initializes SQLite to v108', async () => {
  await assert.rejects(() => openDatabase({ provider: 'postgres' }), /DATABASE_URL is required/);
  await assert.rejects(() => openDatabase({ provider: 'mssql' }), /DATABASE_URL is required/);

  const db = await openDatabase({ provider: 'sqlite', sqlitePath: ':memory:' });
  try {
    assert.equal(db.schemaVersion, 108);
    assert.deepEqual(db.supportedProviders, ['sqlite', 'postgres', 'mssql', 'mysql']);
    const tables = await db.query("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('fnf_settlements','tax_declarations','alert_channels','alert_rules','alert_deliveries','user_mfa','company_security_policies','company_ip_allowlist','approval_delegations','company_announcements','employee_documents','expense_claims','expense_claim_items','employee_loans','helpdesk_tickets','helpdesk_comments','shift_rotation_rules','overtime_approvals','approval_workflow_rules','company_assets','asset_events','compensation_revisions','compensation_arrears_queue','offboarding_cases','offboarding_tasks','company_policies','policy_acknowledgements','preboarding_items','kiosk_heartbeats','alert_scheduler_config','pt_state_slabs','scheduler_runs','tenant_module_flags','module_flag_audit','bulk_shift_change_batches','employee_shift_assignments','qr_kiosk_nonces','custom_field_definitions','person_relationships','import_mapping_profiles','integration_sync_runs','integration_dlq','attendance_daily','ot_od_records','historical_payroll_summaries','external_code_mappings','integration_connections','sealed_export_runs')");
    assert.equal(tables.length, 48);
  } finally {
    await db.close();
  }
});
