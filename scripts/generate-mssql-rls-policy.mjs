// Read-only generator for reviewable SQL Server RLS policy DDL (never executes DDL).
// Usage: DB_PROVIDER=mssql INATTEND_MIGRATION_DATABASE_URL=... node scripts/generate-mssql-rls-policy.mjs
import { pathToFileURL } from 'node:url';

export const EXCLUDED_RECURSIVE_OR_DENIED = new Set([
  'inattend_company_principal_grants', // 0071 DENY ... TO public; RLS here recurses inside predicate
  'inattend_company_tenants',          // 0073 DENY ... TO public; RLS here recurses inside tenant predicate
  'tenant_module_flags_v2',            // 0080 DENY ... TO public; staging only
  'module_flag_cutover_checkpoints',   // 0080 DENY ... TO public; staging only
  'module_flag_cutover_events',        // 0080 DENY ... TO public; staging only
  'inattend_bootstrap_counters',       // 0084 MUST stay outside RLS (checked by 0085)
  'inattend_bootstrap_admin_state',    // 0084 MUST stay outside RLS (checked by 0085)
  'sessions',                          // 0089 additive nullable company_id; isolate via 0088/0089 procs until NOT NULL
]);

export const PREAUTH_DISCOVERY_TABLES = new Set([
  'users',
  'role_assignments',
  'password_reset_tokens',
  'device_credentials',
  'employees',
  'employee_accounts',
]);

export function classifyTables(tableRows, columnRows, { includePreauthFilter = false } = {}) {
  const map = new Map();
  for (const t of tableRows) map.set(t.table_name, { name: t.table_name, company: null, tenant: null });
  for (const c of columnRows) {
    const entry = map.get(c.table_name);
    if (!entry) continue;
    if (c.col_name === 'company_id') entry.company = { nullable: Boolean(c.is_nullable), type: c.type_name };
    if (c.col_name === 'tenant_id') entry.tenant = { nullable: Boolean(c.is_nullable), type: c.type_name };
  }
  const companyNotNull = [], preauthBlockOnly = [], companyNullableWithTenant = [], companyNullableNoTenant = [];
  const excluded = [], unkeyed = [];
  for (const info of [...map.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    if (EXCLUDED_RECURSIVE_OR_DENIED.has(info.name)) { excluded.push(info); continue; }
    if (info.company && !info.company.nullable) {
      if (PREAUTH_DISCOVERY_TABLES.has(info.name)) preauthBlockOnly.push(info);
      else companyNotNull.push(info);
    }
    else if (info.company && info.company.nullable && info.tenant) companyNullableWithTenant.push(info);
    else if (info.company && info.company.nullable) companyNullableNoTenant.push(info);
    else unkeyed.push(info);
  }
  return { companyNotNull, preauthBlockOnly, companyNullableWithTenant, companyNullableNoTenant, excluded, unkeyed, includePreauthFilter };
}

export function buildMssqlRlsPolicySql(classified) {
  const lists=['companyNotNull','preauthBlockOnly','companyNullableWithTenant','companyNullableNoTenant','excluded','unkeyed'];
  if(!classified||lists.some(key=>!Array.isArray(classified[key])||classified[key].some(t=>typeof t?.name!=='string'||!/^[A-Za-z0-9_]{1,128}$/.test(t.name))))
    throw new Error('RLS catalog inventory contains invalid table names.');
  if (classified.companyNullableNoTenant.length) {
    throw new Error(`Nullable company_id without tenant_id requires manual policy design: ${classified.companyNullableNoTenant.map(t => t.name).join(', ')}`);
  }
  const preauth = classified.preauthBlockOnly || [];
  const lines = [
    '-- REVIEW ONLY: Generated SQL Server RLS policy draft (STATE = OFF until verified on staging).',
    '-- Requires migrations 0071, 0073, 0084, 0085, 0089, 0090. Do NOT weaken DENY ... TO public in 0071/0073/0080.',
    '-- PRE-AUTH NOTE: In SQL Server, WITH EXECUTE AS OWNER does NOT bypass enabled FILTER PREDICATEs.',
    '--   By default, the 6 tables read by 0089/0090 pre-auth discovery procs receive BLOCK-only predicates',
    '--   (Policy 3) so cross-tenant writes stay blocked while login/recovery/device discovery keep working.',
    '--   Pass --include-preauth-filter ONLY after verifying trusted company-scoped discovery.',
    '-- Run with sqlcmd -I (SET QUOTED_IDENTIFIER ON;).',
    'SET QUOTED_IDENTIFIER ON;',
    'GO',
    '',
    '-- Excluded (protected by 0071/0073/0080 DENY or 0084 bootstrap counter design):',
    ...classified.excluded.map(t => `--   dbo.${t.name}${t.name === 'sessions' ? '  [HIGH RISK: nullable company_id; isolate via 0088/0089 procs until NOT NULL + RLS verified]' : ''}`),
    '',
    '-- Manual review required (no company_id column):',
    ...classified.unkeyed.filter(t=>t.name!=='companies').map(t => `--   dbo.${t.name}`),
    '',
    '-- Helper predicate for nullable company_id + tenant_id tables:',
    'CREATE FUNCTION dbo.inattend_tenant_or_company_authorized(@company_id NVARCHAR(64), @tenant_id NVARCHAR(64))',
    'RETURNS TABLE WITH SCHEMABINDING AS RETURN',
    '  SELECT 1 AS permitted FROM dbo.inattend_company_scope_authorized(@company_id) WHERE @company_id IS NOT NULL',
    '  UNION ALL',
    '  SELECT 1 AS permitted FROM dbo.inattend_tenant_scope_authorized(@tenant_id) WHERE @company_id IS NULL;',
    'GO',
    '',
    `-- Policy 1: ${classified.companyNotNull.length} company_id NOT NULL tables (FILTER + full BLOCK).`,
    'CREATE SECURITY POLICY dbo.inattend_company_rls_policy',
  ];
  const companyPreds = classified.companyNotNull.flatMap(t => [
    `  ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.[${t.name}]`,
    `  ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.[${t.name}] AFTER INSERT`,
    `  ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.[${t.name}] AFTER UPDATE`,
    `  ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.[${t.name}] BEFORE UPDATE`,
    `  ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.[${t.name}] BEFORE DELETE`,
  ]);
  lines.push(companyPreds.join(',\n'));
  lines.push('  WITH (STATE = OFF, SCHEMABINDING = ON);', 'GO', '');

  if (classified.unkeyed.some(t=>t.name==='companies')) {
    lines.push('-- Company rows are scoped by id. New-company provisioning and global inventory need a separate trusted path.');
    lines.push('CREATE SECURITY POLICY dbo.inattend_companies_rls_policy');
    lines.push('  ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(id) ON dbo.companies,');
    for (const [i,operation] of ['AFTER INSERT','AFTER UPDATE','BEFORE UPDATE','BEFORE DELETE'].entries())
      lines.push(`  ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(id) ON dbo.companies ${operation}${i===3?'':','}`);
    lines.push('  WITH (STATE = OFF, SCHEMABINDING = ON);', 'GO', '');
  }

  if (classified.excluded.some(t=>t.name==='sessions'&&t.company)) {
    lines.push('-- Sessions: reconcile null/mismatched company IDs and verify scoped discovery before enabling.');
    lines.push('CREATE SECURITY POLICY dbo.inattend_sessions_rls_policy');
    lines.push('  ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.sessions,');
    for (const [i,operation] of ['AFTER INSERT','AFTER UPDATE','BEFORE UPDATE','BEFORE DELETE'].entries())
      lines.push(`  ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.sessions ${operation}${i===3?'':','}`);
    lines.push('  WITH (STATE = OFF, SCHEMABINDING = ON);', 'GO', '');
  }

  if (classified.companyNullableWithTenant.length) {
    lines.push(`-- Policy 2: ${classified.companyNullableWithTenant.length} nullable company_id + tenant_id tables.`);
    lines.push('CREATE SECURITY POLICY dbo.inattend_nullable_company_rls_policy');
    const nullPreds = classified.companyNullableWithTenant.flatMap(t => [
      `  ADD FILTER PREDICATE dbo.inattend_tenant_or_company_authorized(company_id, tenant_id) ON dbo.[${t.name}]`,
      `  ADD BLOCK PREDICATE dbo.inattend_tenant_or_company_authorized(company_id, tenant_id) ON dbo.[${t.name}] AFTER INSERT`,
      `  ADD BLOCK PREDICATE dbo.inattend_tenant_or_company_authorized(company_id, tenant_id) ON dbo.[${t.name}] AFTER UPDATE`,
      `  ADD BLOCK PREDICATE dbo.inattend_tenant_or_company_authorized(company_id, tenant_id) ON dbo.[${t.name}] BEFORE UPDATE`,
      `  ADD BLOCK PREDICATE dbo.inattend_tenant_or_company_authorized(company_id, tenant_id) ON dbo.[${t.name}] BEFORE DELETE`,
    ]);
    lines.push(nullPreds.join(',\n'));
    lines.push('  WITH (STATE = OFF, SCHEMABINDING = ON);', 'GO', '');
  }

  if (preauth.length) {
    lines.push(`-- Policy 3: ${preauth.length} pre-auth tables (${classified.includePreauthFilter?'FILTER + BLOCK':'BLOCK-only; legacy discovery compatibility'}).`);
    lines.push('CREATE SECURITY POLICY dbo.inattend_preauth_block_rls_policy');
    const preauthPreds = preauth.flatMap(t => [
      ...(classified.includePreauthFilter?[`  ADD FILTER PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.[${t.name}]`]:[]),
      `  ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.[${t.name}] AFTER INSERT`,
      `  ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.[${t.name}] AFTER UPDATE`,
      `  ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.[${t.name}] BEFORE UPDATE`,
      `  ADD BLOCK PREDICATE dbo.inattend_company_scope_authorized(company_id) ON dbo.[${t.name}] BEFORE DELETE`,
    ]);
    lines.push(preauthPreds.join(',\n'));
    lines.push('  WITH (STATE = OFF, SCHEMABINDING = ON);', 'GO', '');
  }

  lines.push('-- Enable ONLY after staging verification and approved per-company login grants:');
  lines.push('-- ALTER SECURITY POLICY dbo.inattend_company_rls_policy WITH (STATE = ON);');
  if(classified.unkeyed.some(t=>t.name==='companies'))lines.push('-- ALTER SECURITY POLICY dbo.inattend_companies_rls_policy WITH (STATE = ON);');
  if(classified.excluded.some(t=>t.name==='sessions'&&t.company))lines.push('-- ALTER SECURITY POLICY dbo.inattend_sessions_rls_policy WITH (STATE = ON);');
  if (classified.companyNullableWithTenant.length) {
    lines.push('-- ALTER SECURITY POLICY dbo.inattend_nullable_company_rls_policy WITH (STATE = ON);');
  }
  if (preauth.length) {
    lines.push('-- ALTER SECURITY POLICY dbo.inattend_preauth_block_rls_policy WITH (STATE = ON);');
  }
  lines.push('');
  return lines.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const url = process.env.INATTEND_MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  const includePreauthFilter = process.argv.includes('--include-preauth-filter');
  if (process.env.DB_PROVIDER !== 'mssql' || !url) {
    console.error('Set DB_PROVIDER=mssql and INATTEND_MIGRATION_DATABASE_URL (or DATABASE_URL) to inspect schema read-only.');
    process.exitCode = 1;
  } else {
    const { openDatabase } = await import('../server/database.js');
    const db = await openDatabase({ provider: 'mssql', url, schemaMode: 'verify' });
    try {
      const tableRows = await db.query(`SELECT t.name AS table_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id AND s.name='dbo' WHERE t.is_ms_shipped=0 ORDER BY t.name`);
      const columnRows = await db.query(`SELECT t.name AS table_name, c.name AS col_name, c.is_nullable, ty.name AS type_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id AND s.name='dbo' JOIN sys.columns c ON c.object_id=t.object_id JOIN sys.types ty ON ty.user_type_id=c.user_type_id WHERE t.is_ms_shipped=0 AND c.name IN ('company_id','tenant_id') ORDER BY t.name, c.name`);
      console.log(buildMssqlRlsPolicySql(classifyTables(tableRows, columnRows, { includePreauthFilter })));
    } finally {
      await db.close();
    }
  }
}
