import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tier4CfgDeleteMigration } from '../server/modules/attendance/tier4CfgDeleteMigration.js';

const PROCS = [
  'inattend_delete_alert_rules_by_channel', 'inattend_delete_alert_rule', 'inattend_delete_alert_channel',
  'inattend_delete_leave_holiday', 'inattend_delete_company_asset', 'inattend_delete_leave_type',
  'inattend_delete_device_employee_mappings', 'inattend_delete_site_time_zones', 'inattend_delete_site',
  'inattend_delete_org_master', 'inattend_delete_reporting_line', 'inattend_delete_payroll_export_template',
  'inattend_delete_pt_state_slabs', 'inattend_delete_salary_component', 'inattend_delete_salary_template',
  'inattend_delete_company_ip_allowlist', 'inattend_delete_shift_master', 'inattend_delete_company_announcement',
  'inattend_delete_import_mapping_profile', 'inattend_delete_external_code_mapping', 'inattend_delete_integration_connection',
];

test('migration 0094 cert-signs all 21 Tier 4 config/master/integration zero-DELETE procs', () => {
  assert.equal(tier4CfgDeleteMigration.version, 94);
  const mssqlSql = readFileSync(new URL('../migrations/mssql/0094_tier4_cfg_delete_procs.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  const pgSql = readFileSync(new URL('../migrations/postgres/0094_tier4_cfg_delete_procs.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  assert.match(mssqlSql, /inattend_cfgdel_cert/);
  assert.match(mssqlSql, /REMOVE PRIVATE KEY/);
  assert.match(mssqlSql, /pvt_key_encryption_type = N'NA'/);
  assert.doesNotMatch(mssqlSql, /EXECUTE AS OWNER/i);
  for (const name of PROCS) {
    assert.match(mssqlSql, new RegExp(`CREATE OR ALTER PROCEDURE dbo\\.${name}\\b`));
    assert.match(mssqlSql, new RegExp(`REVOKE EXECUTE ON OBJECT::dbo\\.${name} FROM public;`));
    assert.match(mssqlSql, new RegExp(`ADD SIGNATURE TO OBJECT::dbo\\.${name} BY CERTIFICATE inattend_cfgdel_cert WITH PASSWORD`));
    assert.match(pgSql, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\b`));
    assert.match(pgSql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC;`));
  }
});
