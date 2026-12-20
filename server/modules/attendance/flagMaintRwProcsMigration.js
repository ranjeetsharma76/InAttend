import { readFileSync } from 'node:fs';

export const FLAG_MAINT_RW_PROCS = Object.freeze([
  'inattend_fm_read_memberships',
  'inattend_fm_read_staged_flags',
  'inattend_fm_insert_staged_flag',
  'inattend_fm_insert_checkpoint',
  'inattend_fm_read_checkpoint',
  'inattend_fm_has_cutover_event',
  'inattend_fm_insert_cutover_event',
]);

// Exact SQL Server HASHBYTES('SHA2_256', OBJECT_DEFINITION(OBJECT_ID(N'dbo.<proc>', N'P')))
// captured from a clean v102 SQL Server 2022 installation (zero unsafe whitespace normalization).
export const EXPECTED_FLAG_MAINT_RW_PROC_SHA256 = Object.freeze({
  inattend_fm_read_memberships: '0c8d21a2d416ca4b93b5680de6035b4911eb2a24a9ca1474e9db2cc39eac6812',
  inattend_fm_read_staged_flags: '512d3967d7969337dec0564c9406b94456cb1f98edc891095bf499c16bc6216b',
  inattend_fm_insert_staged_flag: 'd443615965f215b24e3e8fb2613601efc12013cfe86d0e91b1e3e1b9103929a5',
  inattend_fm_insert_checkpoint: 'c139391650246a19d6c9cd3ba3864cc5ef628b6d9b462b795b269e00f874abcc',
  inattend_fm_read_checkpoint: '93a4b1feb48891b240539396df8b77304e7ce86cc20dd1a18c0cc80c78a14fb5',
  inattend_fm_has_cutover_event: 'ef30e0ee2a702ea86199b5fedbc3986de82cae605251b0f8a9f0662a929cbcbd',
  inattend_fm_insert_cutover_event: '4f842a82fe86065d71ada87303a313fa05eb9157b062121cfb2e8bc19b4acad4',
});

export async function preflightFlagMaintRwProcs(q) {
  const procIn = FLAG_MAINT_RW_PROCS.map(() => '?').join(',');
  const certRows = await q(`SELECT
    CASE WHEN CERT_ID(N'inattend_flag_maint_rw_cert') IS NOT NULL THEN 1 ELSE 0 END AS cert_exists,
    CASE WHEN DATABASE_PRINCIPAL_ID(N'inattend_flag_maint_rw_signer') IS NOT NULL THEN 1 ELSE 0 END AS signer_exists,
    (SELECT pvt_key_encryption_type FROM sys.certificates WHERE name = N'inattend_flag_maint_rw_cert') AS pvt_type`);
  const c = certRows?.[0];
  if (!Array.isArray(certRows) || certRows.length !== 1 || !c) {
    throw new Error('Migration 0102 preflight metadata is unavailable or ambiguous.');
  }
  const cert = Number(c.cert_exists) === 1;
  const signer = Number(c.signer_exists) === 1;
  if (signer && !cert) throw new Error('Migration 0102 blocked: orphan inattend_flag_maint_rw_signer without certificate.');

  const objRows = await q(`SELECT o.name, o.type,
    (SELECT COUNT(*) FROM sys.crypt_properties cp JOIN sys.certificates ce ON ce.thumbprint = cp.thumbprint
      WHERE cp.major_id = o.object_id AND cp.class = 1 AND cp.crypt_type = N'SPVC' AND ce.name = N'inattend_flag_maint_rw_cert') AS sig_cnt,
    LOWER(CONVERT(NVARCHAR(64), HASHBYTES('SHA2_256', OBJECT_DEFINITION(o.object_id)), 2)) AS def_sha256
    FROM sys.objects o
    WHERE SCHEMA_NAME(o.schema_id) = N'dbo' AND o.name IN (${procIn})`, [...FLAG_MAINT_RW_PROCS]);

  const byName = new Map(objRows.map(r => [r.name, r]));
  for (const name of FLAG_MAINT_RW_PROCS) {
    const row = byName.get(name);
    if (row && row.type.trim() !== 'P') {
      throw new Error(`Migration 0102 blocked: non-procedure object dbo.${name} already exists.`);
    }
  }
  if (objRows.length > 0 && !cert) {
    throw new Error('Migration 0102 blocked: pre-existing flag maintenance R/W procedure(s) without certificate (refusing to sign unknown code).');
  }
  if (cert && objRows.length !== FLAG_MAINT_RW_PROCS.length) {
    throw new Error('Migration 0102 blocked: partial state (certificate exists without all 7 procedures).');
  }
  if (cert) {
    if (c.pvt_type !== 'NA') throw new Error('Migration 0102 blocked: inattend_flag_maint_rw_cert private key is not removed.');
    for (const name of FLAG_MAINT_RW_PROCS) {
      const row = byName.get(name);
      if (Number(row.sig_cnt) !== 1) throw new Error(`Migration 0102 blocked: dbo.${name} is missing valid SPVC signature.`);
      const expected = EXPECTED_FLAG_MAINT_RW_PROC_SHA256[name];
      if (!expected || String(row.def_sha256 || '').toLowerCase() !== expected) {
        throw new Error(`Migration 0102 blocked: dbo.${name} definition SHA-256 mismatch.`);
      }
    }
  }
}

export const flagMaintRwProcsMigration = {
  version: 102,
  name: 'flag_maint_rw_procs',
  statements: [],
  async run(q, provider) {
    if (provider === 'mssql') {
      await preflightFlagMaintRwProcs(q);
      const sql = readFileSync(new URL('../../../migrations/mssql/0102_flag_maint_rw_procs.sql', import.meta.url), 'utf8');
      for (const batch of sql.split(/^\s*GO\s*$/im).map(s => s.trim()).filter(Boolean)) await q(batch);
      return;
    }
    if (provider === 'postgres') {
      const sql = readFileSync(new URL('../../../migrations/postgres/0102_flag_maint_rw_procs.sql', import.meta.url), 'utf8');
      await q(sql);
    }
  },
};
