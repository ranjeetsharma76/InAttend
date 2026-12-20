import { readFileSync } from 'node:fs';

// Exact SQL Server HASHBYTES('SHA2_256', OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_lock_flag_tables', N'P')))
// captured from a clean v101 SQL Server 2022 installation (zero unsafe whitespace normalization).
export const EXPECTED_FLAG_MAINT_PROC_SHA256 = 'b698a9ce9402380f0e5e92cac641600cf35d76bc0d11a73bb4bc82db25f9ea91';

export async function preflightFlagMaintLockProc(q) {
  const rows = await q(`SELECT
    CASE WHEN OBJECT_ID(N'dbo.inattend_lock_flag_tables') IS NOT NULL AND OBJECT_ID(N'dbo.inattend_lock_flag_tables', N'P') IS NULL THEN 1 ELSE 0 END AS bad_obj,
    CASE WHEN OBJECT_ID(N'dbo.inattend_lock_flag_tables', N'P') IS NOT NULL THEN 1 ELSE 0 END AS proc_exists,
    CASE WHEN CERT_ID(N'inattend_flag_maint_cert') IS NOT NULL THEN 1 ELSE 0 END AS cert_exists,
    CASE WHEN DATABASE_PRINCIPAL_ID(N'inattend_flag_maint_signer') IS NOT NULL THEN 1 ELSE 0 END AS signer_exists,
    (SELECT pvt_key_encryption_type FROM sys.certificates WHERE name = N'inattend_flag_maint_cert') AS pvt_type,
    LOWER(CONVERT(NVARCHAR(64), HASHBYTES('SHA2_256', OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_lock_flag_tables', N'P'))), 2)) AS def_sha256,
    (SELECT COUNT(*) FROM sys.crypt_properties cp JOIN sys.certificates c ON c.thumbprint = cp.thumbprint
      WHERE cp.major_id = OBJECT_ID(N'dbo.inattend_lock_flag_tables', N'P') AND cp.class = 1 AND cp.crypt_type = N'SPVC' AND c.name = N'inattend_flag_maint_cert') AS sig_cnt`);
  const r = rows?.[0];
  if (!Array.isArray(rows) || rows.length !== 1 || !r) throw new Error('Migration 0101 preflight metadata is unavailable or ambiguous.');
  if (Number(r.bad_obj) !== 0) throw new Error('Migration 0101 blocked: non-procedure object dbo.inattend_lock_flag_tables already exists.');
  const proc = Number(r.proc_exists) === 1, cert = Number(r.cert_exists) === 1, signer = Number(r.signer_exists) === 1;
  if (proc && !cert) throw new Error('Migration 0101 blocked: pre-existing dbo.inattend_lock_flag_tables without inattend_flag_maint_cert (refusing to sign unknown procedure).');
  if (cert && !proc) throw new Error('Migration 0101 blocked: partial state (inattend_flag_maint_cert exists without procedure).');
  if (signer && !cert) throw new Error('Migration 0101 blocked: partial state (orphan inattend_flag_maint_signer without certificate).');
  if (proc && cert) {
    if (r.pvt_type !== 'NA') throw new Error('Migration 0101 blocked: existing inattend_flag_maint_cert private key is not removed.');
    if (Number(r.sig_cnt) !== 1) throw new Error('Migration 0101 blocked: existing dbo.inattend_lock_flag_tables is missing a valid SPVC signature from inattend_flag_maint_cert.');
    if (String(r.def_sha256 || '').toLowerCase() !== EXPECTED_FLAG_MAINT_PROC_SHA256) {
      throw new Error('Migration 0101 blocked: dbo.inattend_lock_flag_tables definition SHA-256 mismatch (altered or unreadable definition).');
    }
  }
}

export const flagMaintLockProcMigration = {
  version: 101,
  name: 'flag_maint_lock_proc',
  statements: [],
  async run(q, provider) {
    if (provider === 'mssql') {
      await preflightFlagMaintLockProc(q);
      const sql = readFileSync(new URL('../../../migrations/mssql/0101_flag_maint_lock_proc.sql', import.meta.url), 'utf8');
      for (const batch of sql.split(/^\s*GO\s*$/im).map(s => s.trim()).filter(Boolean)) await q(batch);
      return;
    }
    if (provider === 'postgres') {
      const sql = readFileSync(new URL('../../../migrations/postgres/0101_flag_maint_lock_proc.sql', import.meta.url), 'utf8');
      await q(sql);
    }
  },
};
