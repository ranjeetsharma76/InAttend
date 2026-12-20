import { readFileSync } from 'node:fs';

export const FLAG_MAINT_V5_ROLLBACK_PROC = 'inattend_fm_v5_execute_rollback';
export const EXPECTED_FLAG_MAINT_V5_PROC_SHA256 = 'e6e04eb0cb4fa284614caa5875202448669ce2af5d371b31a6fdbcb0a7288e20';

// Installation refuses pre-existing objects: never sign unreviewed code.
export async function preflightFlagMaintRollbackV5(q) {
  const rows = await q(`SELECT
    ISNULL(HAS_PERMS_BY_NAME(N'dbo', N'SCHEMA', N'VIEW DEFINITION'), 0) AS visible,
    CASE WHEN OBJECT_ID(N'dbo.inattend_fm_v5_execute_rollback') IS NOT NULL THEN 1 ELSE 0 END AS proc_exists,
    CASE WHEN CERT_ID(N'inattend_flag_maint_v5_cert') IS NOT NULL THEN 1 ELSE 0 END AS cert_exists,
    CASE WHEN DATABASE_PRINCIPAL_ID(N'inattend_flag_maint_v5_signer') IS NOT NULL THEN 1 ELSE 0 END AS signer_exists`);
  if (!Array.isArray(rows) || rows.length !== 1 || Number(rows[0].visible) !== 1 ||
      [rows[0].proc_exists, rows[0].cert_exists, rows[0].signer_exists].some(value => value !== 0 && value !== false)) {
    throw new Error('Migration 0107 requires visible metadata and no existing v5 rollback objects.');
  }
}

export const flagMaintRollbackV5Migration = {
  version: 107,
  name: 'flag_rollback_snapshot_guard',
  statements: [],
  async run(q, provider) {
    if (provider === 'mssql') await preflightFlagMaintRollbackV5(q);
    if (!['mssql', 'postgres'].includes(provider)) return;
    const sql = readFileSync(new URL(`../../../migrations/${provider}/0107_flag_rollback_snapshot_guard.sql`, import.meta.url), 'utf8');
    for (const batch of sql.split(/^\s*GO\s*$/im).map(s => s.trim()).filter(Boolean)) await q(batch);
  },
};
