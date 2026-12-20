import { readFileSync } from 'node:fs';

export const FLAG_MAINT_V3_ROLLBACK_PROC = 'inattend_fm_v3_execute_rollback';
export const DENIED_LEGACY_0103_ROLLBACK_PROC = 'inattend_fm_v2_execute_rollback';

// Exact SQL Server HASHBYTES('SHA2_256', OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_fm_v3_execute_rollback', N'P')))
// captured from a clean v104 SQL Server 2022 installation (zero unsafe whitespace normalization).
export const EXPECTED_FLAG_MAINT_V3_PROC_SHA256 = '7b87e7ebd8fda290a9412ecb18b72a10c1d355a97d7c3d9cd7baeaf938e43790';

export async function preflightFlagMaintRollbackV3(q) {
  const rows = await q(`SELECT
    CASE WHEN OBJECT_ID(N'dbo.inattend_fm_v3_execute_rollback') IS NOT NULL AND OBJECT_ID(N'dbo.inattend_fm_v3_execute_rollback', N'P') IS NULL THEN 1 ELSE 0 END AS bad_obj,
    CASE WHEN OBJECT_ID(N'dbo.inattend_fm_v3_execute_rollback', N'P') IS NOT NULL THEN 1 ELSE 0 END AS proc_exists,
    CASE WHEN CERT_ID(N'inattend_flag_maint_v3_cert') IS NOT NULL THEN 1 ELSE 0 END AS cert_exists,
    CASE WHEN DATABASE_PRINCIPAL_ID(N'inattend_flag_maint_v3_signer') IS NOT NULL THEN 1 ELSE 0 END AS signer_exists,
    (SELECT pvt_key_encryption_type FROM sys.certificates WHERE name = N'inattend_flag_maint_v3_cert') AS pvt_type,
    LOWER(CONVERT(NVARCHAR(64), HASHBYTES('SHA2_256', OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_fm_v3_execute_rollback', N'P'))), 2)) AS def_sha256,
    (SELECT COUNT(*) FROM sys.crypt_properties cp JOIN sys.certificates c ON c.thumbprint = cp.thumbprint
      WHERE cp.major_id = OBJECT_ID(N'dbo.inattend_fm_v3_execute_rollback', N'P') AND cp.class = 1 AND cp.crypt_type = N'SPVC' AND c.name = N'inattend_flag_maint_v3_cert') AS sig_cnt`);
  const r = rows?.[0];
  if (!Array.isArray(rows) || rows.length !== 1 || !r) throw new Error('Migration 0104 preflight metadata is unavailable or ambiguous.');
  if (Number(r.bad_obj) !== 0) throw new Error('Migration 0104 blocked: non-procedure object dbo.inattend_fm_v3_execute_rollback already exists.');
  const proc = Number(r.proc_exists) === 1, cert = Number(r.cert_exists) === 1, signer = Number(r.signer_exists) === 1;
  if (proc && !cert) throw new Error('Migration 0104 blocked: pre-existing procedure without certificate (refusing to sign unknown code).');
  if (cert && !proc) throw new Error('Migration 0104 blocked: partial state (certificate exists without procedure).');
  if (signer && !cert) throw new Error('Migration 0104 blocked: orphan inattend_flag_maint_v3_signer without certificate.');
  if (proc && cert) {
    if (r.pvt_type !== 'NA') throw new Error('Migration 0104 blocked: inattend_flag_maint_v3_cert private key is not removed.');
    if (Number(r.sig_cnt) !== 1) throw new Error('Migration 0104 blocked: missing valid SPVC signature.');
    if (String(r.def_sha256 || '').toLowerCase() !== EXPECTED_FLAG_MAINT_V3_PROC_SHA256) {
      throw new Error('Migration 0104 blocked: definition SHA-256 mismatch.');
    }
  }
}

export const flagMaintRollbackV3Migration = {
  version: 104,
  name: 'flag_maint_rollback_validation',
  statements: [],
  async run(q, provider) {
    if (provider === 'mssql') {
      await preflightFlagMaintRollbackV3(q);
      const sql = readFileSync(new URL('../../../migrations/mssql/0104_flag_maint_rollback_validation.sql', import.meta.url), 'utf8');
      for (const batch of sql.split(/^\s*GO\s*$/im).map(s => s.trim()).filter(Boolean)) await q(batch);
      return;
    }
    if (provider === 'postgres') {
      const sql = readFileSync(new URL('../../../migrations/postgres/0104_flag_maint_rollback_validation.sql', import.meta.url), 'utf8');
      await q(sql);
    }
  },
};
