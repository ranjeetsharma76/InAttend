// Read-only SQL Server schema health verifier for migrations 0081, 0082, 0084, 0085, and 0073/0080 denials.
// Performs ZERO DDL, ZERO writes, and ZERO permission changes.
// Usage: DB_PROVIDER=mssql DATABASE_URL=<read-only-url-with-view-def> node scripts/verify-mssql-schema-health.mjs
import { openDatabase } from '../server/database.js';

export async function inspectMssqlSchemaHealth(query) {
  const problems = [];
  const checks = [];
  const record = (name, ok, detail = '') => {
    checks.push({ name, ok, detail });
    if (!ok) problems.push(`${name}${detail ? `: ${detail}` : ''}`);
  };

  // 1. Verify filtered unique indexes (0081 + 0082)
  const expectedIndexes = [
    ['leave_ledger', 'uq_leave_ledger_company_idempotency', '[idempotency_key]isnotnull', ['company_id', 'idempotency_key']],
    ['device_event_log', 'uq_device_event_log_external_id', '[external_id]isnotnull', ['device_id', 'external_id']],
    ['external_code_mappings', 'uq_ecm_tenant_company_code', '[company_id]isnotnull', ['tenant_id', 'company_id', 'external_source', 'category', 'external_code']],
    ['external_code_mappings', 'uq_ecm_tenant_default_code', '[company_id]isnull', ['tenant_id', 'external_source', 'category', 'external_code']],
  ];
  for (const [table, indexName, normFilter, keyCols] of expectedIndexes) {
    const rows = await query(
      `SELECT i.is_unique, i.has_filter, i.filter_definition, c.name AS col_name, ic.key_ordinal
       FROM sys.indexes i
       JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.is_included_column = 0
       JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
       WHERE i.object_id = OBJECT_ID(N'dbo.' + ?, N'U') AND i.name = ?
       ORDER BY ic.key_ordinal`,
      [table, indexName]
    );
    const filter = String(rows[0]?.filter_definition || '').toLowerCase().replace(/[()\s]/g, '');
    const cols = rows.map(r => r.col_name);
    const ok = rows.length === keyCols.length
      && Boolean(rows[0]?.is_unique)
      && Boolean(rows[0]?.has_filter)
      && filter === normFilter
      && keyCols.every((col, idx) => cols[idx] === col);
    record(`index:${table}.${indexName}`, ok, ok ? filter : `found cols=[${cols.join(',')}] filter=${filter || 'NONE'}`);
  }

  // 2. Verify no unexpected UQ constraints remain on leave_ledger.idempotency_key / device_event_log.external_id
  for (const [table, col] of [['leave_ledger', 'idempotency_key'], ['device_event_log', 'external_id']]) {
    const rows = await query(
      `SELECT kc.name FROM sys.key_constraints kc
       JOIN sys.index_columns ic ON ic.object_id = kc.parent_object_id AND ic.index_id = kc.unique_index_id AND ic.is_included_column = 0
       JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
       WHERE kc.type = 'UQ' AND kc.parent_object_id = OBJECT_ID(N'dbo.' + ?, N'U') AND c.name = ?`,
      [table, col]
    );
    record(`no_stale_uq:${table}.${col}`, rows.length === 0, rows.length ? rows.map(r => r.name).join(',') : 'clean');
  }

  // 3. Verify 0084/0085 certificate private key removed & 5/5 triggers healthy + SPVC signed
  const certRows = await query(`SELECT pvt_key_encryption_type, thumbprint FROM sys.certificates WHERE name = N'inattend_bc_cert'`);
  record('cert:inattend_bc_cert', certRows.length === 1 && certRows[0].pvt_key_encryption_type === 'NA', certRows[0]?.pvt_key_encryption_type || 'MISSING');

  const signerRows = await query(`SELECT DATABASE_PRINCIPAL_ID(N'inattend_bc_signer') AS pid`);
  record('principal:inattend_bc_signer', Boolean(signerRows[0]?.pid));

  const trRows = await query(`
    SELECT req.tr_name, t.is_disabled, cp.crypt_type
    FROM (VALUES
      (N'tr_inattend_companies_bc', N'companies'),
      (N'tr_inattend_tenants_bc', N'inattend_tenants'),
      (N'tr_inattend_setup_lock_bc', N'setup_lock'),
      (N'tr_inattend_users_bc', N'users'),
      (N'tr_inattend_role_assignments_bc', N'role_assignments')
    ) AS req(tr_name, tbl_name)
    LEFT JOIN sys.triggers t
      ON t.object_id = OBJECT_ID(N'dbo.' + req.tr_name, N'TR')
      AND t.parent_id = OBJECT_ID(N'dbo.' + req.tbl_name, N'U')
    LEFT JOIN sys.crypt_properties cp
      ON cp.major_id = t.object_id
      AND cp.class = 1
      AND cp.crypt_type = N'SPVC'
      AND cp.thumbprint = (SELECT thumbprint FROM sys.certificates WHERE name = N'inattend_bc_cert')`);
  const healthy = trRows.filter(r => r.is_disabled === false || r.is_disabled === 0).filter(r => r.crypt_type === 'SPVC').length;
  record('triggers:bootstrap_counters_signed', healthy === 5, `${healthy}/5 healthy SPVC-signed`);

  // 4. Verify 0073/0080 DENY ... TO public remains intact on protected registry & staging tables
  for (const tbl of ['inattend_tenants', 'inattend_company_tenants', 'tenant_module_flags_v2', 'module_flag_cutover_checkpoints', 'module_flag_cutover_events']) {
    const denies = await query(
      `SELECT COUNT(DISTINCT permission_name) AS n FROM sys.database_permissions
       WHERE grantee_principal_id = DATABASE_PRINCIPAL_ID(N'public')
         AND major_id = OBJECT_ID(N'dbo.' + ?, N'U')
         AND state = 'D'
         AND permission_name IN ('SELECT','INSERT','UPDATE','DELETE')`,
      [tbl]
    );
    const n = Number(denies[0]?.n || 0);
    record(`deny_public:${tbl}`, n === 4, `${n}/4 DML ops denied to public`);
  }

  // 5. Verify 0087 performance index & sealed-punch short-circuit
  const empIdx = await query(`SELECT name FROM sys.indexes WHERE name = N'idx_employments_company_emp_dates' AND object_id = OBJECT_ID(N'dbo.employments')`);
  record('index:employments.idx_employments_company_emp_dates', empIdx.length === 1);
  const punchTr = await query(`SELECT OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_punch_sealed', N'TR')) AS def`);
  record('trigger:inattend_punch_sealed_shortcircuit', /state\s*=\s*'Sealed'/i.test(String(punchTr[0]?.def || '')) && /RETURN;/i.test(String(punchTr[0]?.def || '')));

  // 6. Verify 0088, 0089, 0090 & 0091 EXECUTE AS OWNER procedures and sessions.company_id column
  const sessCol = await query(`SELECT COL_LENGTH(N'dbo.sessions', N'company_id') AS len`);
  record('column:sessions.company_id', Number(sessCol[0]?.len || 0) > 0);
  const requiredProcs = [
    'inattend_revoke_session', 'inattend_revoke_user_sessions', 'inattend_prune_expired_sessions',
    'inattend_discover_login', 'inattend_discover_session', 'inattend_discover_logout',
    'inattend_discover_role_companies', 'inattend_revoke_device_credential', 'inattend_audit_tenant_readiness',
    'inattend_invalidate_password_resets', 'inattend_delete_user_mfa',
    'inattend_discover_reset', 'inattend_discover_device',
    'inattend_discover_recovery_username', 'inattend_discover_recovery_email',
    'inattend_revoke_role_assignment', 'inattend_revoke_user_role_grant',
    'inattend_delete_alert_deliveries', 'inattend_delete_asset_events',
    'inattend_revoke_session_by_id', 'inattend_revoke_other_sessions',
  ];
  for (const proc of requiredProcs) {
    const pRows = await query(`SELECT object_id FROM sys.procedures WHERE object_id = OBJECT_ID(N'dbo.' + ?, N'P')`, [proc]);
    record(`proc:${proc}`, pRows.length === 1);
  }

  // 7. Verify 0092 certificate private key removed & 7/7 runtime zero-DELETE procs SPVC-signed (EXECUTE AS CALLER)
  const zCert = await query(`SELECT pvt_key_encryption_type FROM sys.certificates WHERE name = N'inattend_zdel_cert'`);
  record('cert:inattend_zdel_cert', zCert.length === 1 && zCert[0].pvt_key_encryption_type === 'NA', zCert[0]?.pvt_key_encryption_type || 'MISSING');
  const zSigner = await query(`SELECT DATABASE_PRINCIPAL_ID(N'inattend_zdel_signer') AS pid`);
  record('principal:inattend_zdel_signer', Boolean(zSigner[0]?.pid));
  const zSigned = await query(`
    SELECT req.p_name, cp.crypt_type
    FROM (VALUES
      (N'inattend_revoke_device_credential'),
      (N'inattend_invalidate_password_resets'),
      (N'inattend_delete_user_mfa'),
      (N'inattend_revoke_role_assignment'),
      (N'inattend_revoke_user_role_grant'),
      (N'inattend_delete_alert_deliveries'),
      (N'inattend_delete_asset_events')
    ) AS req(p_name)
    LEFT JOIN sys.crypt_properties cp
      ON cp.major_id = OBJECT_ID(N'dbo.' + req.p_name, N'P')
      AND cp.class = 1
      AND cp.crypt_type = N'SPVC'
      AND cp.thumbprint = (SELECT thumbprint FROM sys.certificates WHERE name = N'inattend_zdel_cert')`);
  const zHealthy = zSigned.filter(r => r.crypt_type === 'SPVC').length;
  record('procs:zdel_rls_safe_signed', zHealthy === 7, `${zHealthy}/7 SPVC-signed`);

  // 8. Verify 0094 certificate private key removed & 21/21 Tier 4 procs SPVC-signed (EXECUTE AS CALLER)
  const cCert = await query(`SELECT pvt_key_encryption_type FROM sys.certificates WHERE name = N'inattend_cfgdel_cert'`);
  record('cert:inattend_cfgdel_cert', cCert.length === 1 && cCert[0].pvt_key_encryption_type === 'NA', cCert[0]?.pvt_key_encryption_type || 'MISSING');
  const cSigner = await query(`SELECT DATABASE_PRINCIPAL_ID(N'inattend_cfgdel_signer') AS pid`);
  record('principal:inattend_cfgdel_signer', Boolean(cSigner[0]?.pid));
  const cSigned = await query(`
    SELECT req.p_name, cp.crypt_type
    FROM (VALUES
      (N'inattend_delete_alert_rules_by_channel'), (N'inattend_delete_alert_rule'), (N'inattend_delete_alert_channel'),
      (N'inattend_delete_leave_holiday'), (N'inattend_delete_company_asset'), (N'inattend_delete_leave_type'),
      (N'inattend_delete_device_employee_mappings'), (N'inattend_delete_site_time_zones'), (N'inattend_delete_site'),
      (N'inattend_delete_org_master'), (N'inattend_delete_reporting_line'), (N'inattend_delete_payroll_export_template'),
      (N'inattend_delete_pt_state_slabs'), (N'inattend_delete_salary_component'), (N'inattend_delete_salary_template'),
      (N'inattend_delete_company_ip_allowlist'), (N'inattend_delete_shift_master'), (N'inattend_delete_company_announcement'),
      (N'inattend_delete_import_mapping_profile'), (N'inattend_delete_external_code_mapping'), (N'inattend_delete_integration_connection')
    ) AS req(p_name)
    LEFT JOIN sys.crypt_properties cp
      ON cp.major_id = OBJECT_ID(N'dbo.' + req.p_name, N'P')
      AND cp.class = 1
      AND cp.crypt_type = N'SPVC'
      AND cp.thumbprint = (SELECT thumbprint FROM sys.certificates WHERE name = N'inattend_cfgdel_cert')`);
  const cHealthy = cSigned.filter(r => r.crypt_type === 'SPVC').length;
  record('procs:tier4_cfgdel_signed', cHealthy === 21, `${cHealthy}/21 SPVC-signed`);

  // 9. Verify 0095 covering index for heatmap punches
  const pCovIdx = await query(`SELECT name FROM sys.indexes WHERE name = N'idx_punches_heatmap_cover' AND object_id = OBJECT_ID(N'dbo.punches')`);
  record('index:punches.idx_punches_heatmap_cover', pCovIdx.length === 1);

  return { ok: problems.length === 0, checks, problems };
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}`) {
  const provider = process.env.DB_PROVIDER;
  const url = process.env.DATABASE_URL;
  if (provider !== 'mssql' || !url) {
    console.error('Set DB_PROVIDER=mssql and DATABASE_URL to a read-only identity with VIEW DEFINITION.');
    process.exitCode = 1;
  } else {
    const db = await openDatabase({ provider: 'mssql', url, schemaMode: 'verify' });
    try {
      const report = await inspectMssqlSchemaHealth(db.query);
      console.log(JSON.stringify(report, null, 2));
      if (!report.ok) process.exitCode = 2;
    } finally {
      await db.close();
    }
  }
}
