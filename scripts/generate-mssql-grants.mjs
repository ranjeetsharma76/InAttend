// Review-only generator for SQL Server 2022 least-privilege grants (migrations 0071–0096).
// Never connects to SQL Server and never weakens DENY ... TO public in 0071/0073/0080.
// Usage: node scripts/generate-mssql-grants.mjs --boot bootLogin --run runLogin [--audit auditRole] [--sftp] [--setup]
import { pathToFileURL } from 'node:url';
import { buildRuntimeTableGrants } from './lib/mssql-runtime-table-grants.mjs';

export const BOOT_DISCOVERY_PROCS = Object.freeze([
  'inattend_bootstrap_setup_state',
  'inattend_discover_login',
  'inattend_discover_session',
  'inattend_discover_logout',
  'inattend_discover_role_companies',
  'inattend_discover_reset',
  'inattend_discover_device',
  'inattend_discover_recovery_username',
  'inattend_discover_recovery_email',
]);

export const RUN_SESSION_PROCS = Object.freeze([
  'inattend_revoke_session',
  'inattend_revoke_user_sessions',
  'inattend_prune_expired_sessions',
  'inattend_revoke_session_by_id',
  'inattend_revoke_other_sessions',
]);

export const RUN_SIGNED_ZDEL_PROCS = Object.freeze([
  'inattend_revoke_device_credential',
  'inattend_delete_user_mfa',
  'inattend_delete_alert_deliveries',
  'inattend_delete_asset_events',
]);
export const RUN_SCOPED_RESET_PROCS = Object.freeze(['inattend_scoped_invalidate_password_resets']);

export const RUN_SIGNED_TIER4_PROCS = Object.freeze([
  'inattend_delete_alert_rules_by_channel',
  'inattend_delete_alert_rule',
  'inattend_delete_alert_channel',
  'inattend_delete_leave_holiday',
  'inattend_delete_company_asset',
  'inattend_delete_leave_type',
  'inattend_delete_site_time_zones',
  'inattend_delete_site',
  'inattend_delete_org_master',
  'inattend_delete_reporting_line',
  'inattend_delete_payroll_export_template',
  'inattend_delete_pt_state_slabs',
  'inattend_delete_salary_component',
  'inattend_delete_salary_template',
  'inattend_delete_company_ip_allowlist',
  'inattend_delete_shift_master',
  'inattend_delete_company_announcement',
  'inattend_delete_import_mapping_profile',
  'inattend_delete_external_code_mapping',
  'inattend_delete_integration_connection',
]);
export const RUN_SCOPED_OFFBOARDING_PROCS = Object.freeze(['inattend_scoped_revoke_role_assignment','inattend_scoped_revoke_user_role_grant','inattend_scoped_delete_device_employee_mappings']);
export const RUN_SCOPED_LEGACY_CLEANUP_PROCS = Object.freeze([
  'inattend_scoped_revoke_device_credential','inattend_scoped_delete_user_mfa','inattend_scoped_delete_alert_deliveries','inattend_scoped_delete_alert_rules_by_channel','inattend_scoped_delete_alert_rule','inattend_scoped_delete_alert_channel','inattend_scoped_delete_asset_events','inattend_scoped_delete_leave_holiday','inattend_scoped_delete_company_asset','inattend_scoped_delete_leave_type','inattend_scoped_delete_import_mapping_profile','inattend_scoped_delete_external_code_mapping','inattend_scoped_delete_integration_connection','inattend_scoped_delete_site_time_zones','inattend_scoped_delete_site','inattend_scoped_delete_org_master','inattend_scoped_delete_reporting_line','inattend_scoped_delete_payroll_export_template','inattend_scoped_delete_pt_state_slabs','inattend_scoped_delete_salary_component','inattend_scoped_delete_salary_template','inattend_scoped_delete_company_ip_allowlist','inattend_scoped_delete_shift_master','inattend_scoped_delete_company_announcement'
]);

export const AUDIT_PROCS = Object.freeze([
  'inattend_audit_tenant_registry_summary',
  'inattend_audit_flag_staging_summary',
  'inattend_audit_tenant_readiness',
]);

const safeId = (name, label) => {
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(String(name || ''))) {
    throw new Error(`Invalid SQL Server identifier for ${label}: ${name}`);
  }
  return `[${name}]`;
};

export function buildMssqlGrantsSql({
  bootPrincipal,
  runPrincipal,
  auditPrincipal = '',
  includeSftp = false,
  includeSetupGrant = false,
  includeRlsFunctions = true,
  scopeCoverage = null,
} = {}) {
  const boot = safeId(bootPrincipal, 'bootPrincipal');
  const run = safeId(runPrincipal, 'runPrincipal');
  if (bootPrincipal === runPrincipal) {
    throw new Error('bootPrincipal and runPrincipal must be distinct SQL Server principals.');
  }
  const lines = [
    '-- REVIEW ONLY: Generated SQL Server 2022 least-privilege grants (migrations 0071-0096).',
    '-- Run with sqlcmd -I (SET QUOTED_IDENTIFIER ON;). Does NOT weaken 0071/0073/0080 DENY ... TO public.',
    '-- Zero DELETE, zero DDL, and zero db_owner granted to runtime or bootstrap principals.',
    'SET QUOTED_IDENTIFIER ON;',
    'GO',
    '',
    `-- 1. Bootstrap principal (${bootPrincipal}): zero direct SELECT on identity/token/employee tables.`,
    `GRANT SELECT ON OBJECT::dbo.schema_migrations TO ${boot};`,
    ...BOOT_DISCOVERY_PROCS.map(p => `GRANT EXECUTE ON OBJECT::dbo.${p} TO ${boot};`),
  ];
  if (includeSftp) {
    lines.push(`GRANT SELECT ON OBJECT::dbo.inattend_sftp_tenant_members TO ${boot};`);
  }
  lines.push(
    '',
    `-- 2. Runtime principal (${runPrincipal}): zero DELETE, zero DDL, zero db_owner.`,
    ...buildRuntimeTableGrants(runPrincipal,scopeCoverage),
    `GRANT SELECT ON OBJECT::dbo.schema_migrations TO ${run};`,
  );
  if (includeRlsFunctions) {
    lines.push(
      `GRANT SELECT ON OBJECT::dbo.inattend_company_scope_authorized TO ${run};`,
      `GRANT SELECT ON OBJECT::dbo.inattend_tenant_scope_authorized TO ${run};`,
      `GRANT SELECT ON OBJECT::dbo.inattend_resolved_tenant TO ${run};`,
    );
  }
  if (includeSetupGrant) {
    lines.push(
      '-- Initial setup ONLY (revoke immediately after POST /api/setup and INATTEND_SETUP_KEY removal):',
      `GRANT EXECUTE ON OBJECT::dbo.inattend_bootstrap_setup_state TO ${run};`,
    );
  }
  lines.push(
    '-- Session lifecycle procs (0096 certificate-signed caller scope):',
    ...RUN_SESSION_PROCS.map(p => `GRANT EXECUTE ON OBJECT::dbo.${p} TO ${run};`),
    '-- Legacy 0092/0094 cleanup procedures are intentionally not granted. Use scoped replacements below.',
    '-- Scoped reset replacement (0113):',
    ...RUN_SCOPED_RESET_PROCS.map(p => `GRANT EXECUTE ON OBJECT::dbo.${p} TO ${run};`),
    '-- Scoped offboarding cleanup (0114):',
    ...RUN_SCOPED_OFFBOARDING_PROCS.map(p => `GRANT EXECUTE ON OBJECT::dbo.${p} TO ${run};`),
    '-- Migration 0116 cleanup grants withheld pending restricted-identity verification and individual review.',
  );
  if (auditPrincipal) {
    const audit = safeId(auditPrincipal, 'auditPrincipal');
    lines.push(
      '',
      `-- 3. Read-only audit principal (${auditPrincipal}): aggregate summary procs only (0083 + 0089).`,
      ...AUDIT_PROCS.map(p => `GRANT EXECUTE ON OBJECT::dbo.${p} TO ${audit};`),
    );
  }
  lines.push(
    '',
    '-- Post-setup cleanup (run after creating first Admin and removing INATTEND_SETUP_KEY):',
    `-- REVOKE EXECUTE ON OBJECT::dbo.inattend_bootstrap_setup_state FROM ${run};`,
    'GO',
    '',
  );
  return lines.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const args = process.argv.slice(2);
  const val = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : ''; };
  const bootPrincipal = val('--boot');
  const runPrincipal = val('--run');
  if (!bootPrincipal || !runPrincipal) {
    console.error('Usage: node scripts/generate-mssql-grants.mjs --boot <bootLogin> --run <runLogin> [--audit <auditRole>] [--sftp] [--setup]');
    process.exitCode = 1;
  } else {
    let scopeCoverage=null;
    if(process.env.INATTEND_MIGRATION_DATABASE_URL&&process.env.DB_PROVIDER==='mssql'){
      const {openDatabase}=await import('../server/database.js');
      const {collectMssqlRlsCoverage}=await import('./lib/mssql-rls-coverage.mjs');
      const db=await openDatabase({provider:'mssql',url:process.env.INATTEND_MIGRATION_DATABASE_URL,schemaMode:'verify'});
      try{scopeCoverage=await collectMssqlRlsCoverage(db.query)}finally{await db.close()}
    }
    console.log(buildMssqlGrantsSql({
      bootPrincipal,
      runPrincipal,
      auditPrincipal: val('--audit'),
      includeSftp: args.includes('--sftp'),
      includeSetupGrant: args.includes('--setup'),
      scopeCoverage,
    }));
  }
}
