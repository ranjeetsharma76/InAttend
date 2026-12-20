import { readFileSync } from 'node:fs';

export const FLAG_MAINT_V2_PROCS = Object.freeze([
  'inattend_fm_v2_backfill_copy',
  'inattend_fm_v2_record_checkpoint',
  'inattend_fm_v2_execute_rollback',
]);

export const DENIED_LEGACY_0102_WRITE_PROCS = Object.freeze([
  'inattend_fm_insert_staged_flag',
  'inattend_fm_insert_checkpoint',
  'inattend_fm_insert_cutover_event',
]);

// Exact SQL Server HASHBYTES('SHA2_256', OBJECT_DEFINITION(OBJECT_ID(N'dbo.<proc>', N'P')))
// captured from a clean v103 SQL Server 2022 installation (zero unsafe whitespace normalization).
export const EXPECTED_FLAG_MAINT_V2_PROC_SHA256 = Object.freeze({
  inattend_fm_v2_backfill_copy: 'c9dc9e3c35833346784d70962798c0c2f695c8dc9e1d40209ff650173c9b0030',
  inattend_fm_v2_record_checkpoint: '03eba0aa96f2db7b3232476566e2b30cdc4d6ade3fa2f5f9741e54c8eef8a0c4',
  inattend_fm_v2_execute_rollback: 'ec32ded6ab631ac13aaf4b031217951cb4b1aef4fceb63211af9fa32dfe831b0',
});

export async function preflightFlagMaintBoundary(q) {
  const procIn = FLAG_MAINT_V2_PROCS.map(() => '?').join(',');
  const certRows = await q(`SELECT
    CASE WHEN CERT_ID(N'inattend_flag_maint_v2_cert') IS NOT NULL THEN 1 ELSE 0 END AS cert_exists,
    CASE WHEN DATABASE_PRINCIPAL_ID(N'inattend_flag_maint_v2_signer') IS NOT NULL THEN 1 ELSE 0 END AS signer_exists,
    (SELECT pvt_key_encryption_type FROM sys.certificates WHERE name = N'inattend_flag_maint_v2_cert') AS pvt_type`);
  const c = certRows?.[0];
  if (!Array.isArray(certRows) || certRows.length !== 1 || !c) {
    throw new Error('Migration 0103 preflight metadata is unavailable or ambiguous.');
  }
  const cert = Number(c.cert_exists) === 1;
  const signer = Number(c.signer_exists) === 1;
  if (signer && !cert) throw new Error('Migration 0103 blocked: orphan inattend_flag_maint_v2_signer without certificate.');

  const objRows = await q(`SELECT o.name, o.type,
    (SELECT COUNT(*) FROM sys.crypt_properties cp JOIN sys.certificates ce ON ce.thumbprint = cp.thumbprint
      WHERE cp.major_id = o.object_id AND cp.class = 1 AND cp.crypt_type = N'SPVC' AND ce.name = N'inattend_flag_maint_v2_cert') AS sig_cnt,
    LOWER(CONVERT(NVARCHAR(64), HASHBYTES('SHA2_256', OBJECT_DEFINITION(o.object_id)), 2)) AS def_sha256
    FROM sys.objects o
    WHERE SCHEMA_NAME(o.schema_id) = N'dbo' AND o.name IN (${procIn})`, [...FLAG_MAINT_V2_PROCS]);

  const byName = new Map(objRows.map(r => [r.name, r]));
  for (const name of FLAG_MAINT_V2_PROCS) {
    const row = byName.get(name);
    if (row && row.type.trim() !== 'P') {
      throw new Error(`Migration 0103 blocked: non-procedure object dbo.${name} already exists.`);
    }
  }
  if (objRows.length > 0 && !cert) {
    throw new Error('Migration 0103 blocked: pre-existing v2 flag maintenance procedure(s) without certificate (refusing to sign unknown code).');
  }
  if (cert && objRows.length !== FLAG_MAINT_V2_PROCS.length) {
    throw new Error('Migration 0103 blocked: partial state (certificate exists without all 3 procedures).');
  }
  if (cert) {
    if (c.pvt_type !== 'NA') throw new Error('Migration 0103 blocked: inattend_flag_maint_v2_cert private key is not removed.');
    for (const name of FLAG_MAINT_V2_PROCS) {
      const row = byName.get(name);
      if (Number(row.sig_cnt) !== 1) throw new Error(`Migration 0103 blocked: dbo.${name} is missing valid SPVC signature.`);
      const expected = EXPECTED_FLAG_MAINT_V2_PROC_SHA256[name];
      if (!expected || String(row.def_sha256 || '').toLowerCase() !== expected) {
        throw new Error(`Migration 0103 blocked: dbo.${name} definition SHA-256 mismatch.`);
      }
    }
  }
}

export const flagMaintBoundaryMigration = {
  version: 103,
  name: 'flag_maint_boundary_hardening',
  statements: [],
  async run(q, provider) {
    if (provider === 'mssql') {
      await preflightFlagMaintBoundary(q);
      const sql = readFileSync(new URL('../../../migrations/mssql/0103_flag_maint_boundary_hardening.sql', import.meta.url), 'utf8');
      for (const batch of sql.split(/^\s*GO\s*$/im).map(s => s.trim()).filter(Boolean)) await q(batch);
      return;
    }
    if (provider === 'postgres') {
      const sql = readFileSync(new URL('../../../migrations/postgres/0103_flag_maint_boundary_hardening.sql', import.meta.url), 'utf8');
      await q(sql);
    }
  },
};
