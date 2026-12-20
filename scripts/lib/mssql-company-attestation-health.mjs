// Shared strict health, dual signer-SID binding, hashers & v1-prefix validation.
// Strictly rejects NULL, empty string, undefined, boolean, fraction, negative, or unsafe integers.
import { createHash } from 'node:crypto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const HEX64_RE = /^[0-9a-f]{64}$/i;
export const DEFAULT_MAX_ATTESTATION_AGE_MS = 24 * 60 * 60 * 1000;

export const HEALTH_SQL = `SELECT
  HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'VIEW DEFINITION') AS visible,
  ORIGINAL_LOGIN() AS orig_login, USER_NAME() AS db_user,
  (SELECT COUNT(*) FROM sys.security_predicates sp JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1 AND sp.target_object_id = OBJECT_ID(N'dbo.companies')) AS company_rls,
  (SELECT COUNT(*) FROM sys.security_predicates sp JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1 AND sp.target_object_id IN (OBJECT_ID(N'dbo.inattend_bootstrap_counters'),
      OBJECT_ID(N'dbo.inattend_company_inventory_state'), OBJECT_ID(N'dbo.inattend_company_inventory_attestations'),
      OBJECT_ID(N'dbo.inattend_company_inventory_chain'), OBJECT_ID(N'dbo.inattend_company_inventory_chain_v2'),
      OBJECT_ID(N'dbo.inattend_company_inventory_v2_checkpoints'))) AS evidence_rls,
  (SELECT TOP (1) c.thumbprint FROM sys.triggers t
    JOIN sys.crypt_properties cp ON cp.major_id = t.object_id AND cp.class = 1 AND cp.crypt_type = N'SPVC'
    JOIN sys.certificates c ON c.thumbprint = cp.thumbprint AND c.name = N'inattend_bc_cert' AND c.pvt_key_encryption_type = N'NA'
    JOIN sys.database_principals dp ON dp.name = N'inattend_bc_signer' AND dp.type = N'C' AND dp.sid = c.sid
    WHERE t.object_id = OBJECT_ID(N'dbo.tr_inattend_companies_bc', N'TR') AND t.parent_id = OBJECT_ID(N'dbo.companies', N'U') AND t.is_disabled = 0) AS bc_thumb,
  (SELECT TOP (1) c.thumbprint FROM sys.triggers t
    JOIN sys.crypt_properties cp ON cp.major_id = t.object_id AND cp.class = 1 AND cp.crypt_type = N'SPVC'
    JOIN sys.certificates c ON c.thumbprint = cp.thumbprint AND c.name = N'inattend_inv_cert' AND c.pvt_key_encryption_type = N'NA'
    JOIN sys.database_principals dp ON dp.name = N'inattend_inv_signer' AND dp.type = N'C' AND dp.sid = c.sid
    WHERE t.object_id = OBJECT_ID(N'dbo.tr_inattend_companies_epoch', N'TR') AND t.parent_id = OBJECT_ID(N'dbo.companies', N'U') AND t.is_disabled = 0) AS inv_thumb,
  (SELECT COUNT(*) FROM sys.database_principals dp
    JOIN sys.certificates c ON c.name = N'inattend_bc_cert' AND c.sid = dp.sid AND c.pvt_key_encryption_type = N'NA'
    WHERE dp.name = N'inattend_bc_signer' AND dp.type = N'C'
      AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id = dp.principal_id AND p.state = N'G'
        AND p.class = 1 AND p.major_id IN (OBJECT_ID(N'dbo.inattend_bootstrap_counters'), OBJECT_ID(N'dbo.inattend_bootstrap_admin_state')) AND p.minor_id = 0 AND p.permission_name IN (N'SELECT', N'INSERT', N'UPDATE', N'DELETE')) = 8
      AND NOT EXISTS (SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id = dp.principal_id AND p.state = N'W')
      AND NOT EXISTS (SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id = dp.principal_id AND p.state IN (N'G', N'W')
        AND NOT (p.state = N'G' AND (
          (p.class = 0 AND p.permission_name = N'CONNECT') OR
          (p.class = 1 AND p.major_id IN (OBJECT_ID(N'dbo.inattend_bootstrap_counters'), OBJECT_ID(N'dbo.inattend_bootstrap_admin_state')) AND p.minor_id = 0 AND p.permission_name IN (N'SELECT', N'INSERT', N'UPDATE', N'DELETE'))
        )))
      AND NOT EXISTS (SELECT 1 FROM sys.database_permissions p WHERE p.state IN (N'G', N'W') AND p.permission_name = N'IMPERSONATE' AND p.major_id = dp.principal_id)
      AND NOT EXISTS (SELECT 1 FROM sys.database_role_members rm WHERE rm.member_principal_id = dp.principal_id)) AS bc_signer_safe,
  (SELECT COUNT(*) FROM sys.database_principals dp
    JOIN sys.certificates c ON c.name = N'inattend_inv_cert' AND c.sid = dp.sid AND c.pvt_key_encryption_type = N'NA'
    WHERE dp.name = N'inattend_inv_signer' AND dp.type = N'C'
      AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id = dp.principal_id AND p.state = N'G'
        AND p.class = 1 AND p.major_id = OBJECT_ID(N'dbo.inattend_company_inventory_state') AND p.minor_id = 0 AND p.permission_name IN (N'SELECT', N'UPDATE')) = 2
      AND NOT EXISTS (SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id = dp.principal_id AND p.state IN (N'G', N'W')
        AND NOT (p.state = N'G' AND p.class = 1 AND p.major_id = OBJECT_ID(N'dbo.inattend_company_inventory_state') AND p.minor_id = 0 AND p.permission_name IN (N'SELECT', N'UPDATE')))
      AND NOT EXISTS (SELECT 1 FROM sys.database_permissions p WHERE p.state IN (N'G', N'W') AND p.permission_name = N'IMPERSONATE' AND p.major_id = dp.principal_id)
      AND NOT EXISTS (SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id = DATABASE_PRINCIPAL_ID(N'public') AND p.state IN (N'G', N'W')
        AND p.permission_name IN (N'CONTROL', N'ALTER', N'IMPERSONATE', N'DELETE', N'UPDATE', N'INSERT')
        AND (p.class_desc = N'DATABASE' OR (p.class_desc = N'SCHEMA' AND SCHEMA_NAME(p.major_id) = N'dbo')
          OR (p.class_desc = N'OBJECT_OR_COLUMN' AND p.major_id IN (OBJECT_ID(N'dbo.inattend_company_inventory_state'), OBJECT_ID(N'dbo.inattend_bootstrap_counters'), OBJECT_ID(N'dbo.inattend_bootstrap_admin_state'), OBJECT_ID(N'dbo.inattend_company_inventory_attestations'), OBJECT_ID(N'dbo.inattend_company_inventory_chain'), OBJECT_ID(N'dbo.inattend_company_inventory_chain_v2'), OBJECT_ID(N'dbo.inattend_company_inventory_v2_checkpoints')))))
      AND NOT EXISTS (SELECT 1 FROM sys.database_role_members rm WHERE rm.member_principal_id = dp.principal_id)) AS inv_signer_safe,
  (SELECT COUNT(*) FROM sys.triggers t WHERE t.is_disabled = 0 AND (
    (t.object_id = OBJECT_ID(N'dbo.tr_inattend_cia_append_only', N'TR') AND t.parent_id = OBJECT_ID(N'dbo.inattend_company_inventory_attestations', N'U')) OR
    (t.object_id = OBJECT_ID(N'dbo.tr_inattend_cic_append_only', N'TR') AND t.parent_id = OBJECT_ID(N'dbo.inattend_company_inventory_chain', N'U')) OR
    (t.object_id = OBJECT_ID(N'dbo.tr_inattend_cic2_append_only', N'TR') AND t.parent_id = OBJECT_ID(N'dbo.inattend_company_inventory_chain_v2', N'U')) OR
    (t.object_id = OBJECT_ID(N'dbo.tr_inattend_cic2cp_append_only', N'TR') AND t.parent_id = OBJECT_ID(N'dbo.inattend_company_inventory_v2_checkpoints', N'U')))) AS append_only_triggers`;

export function parseCount(value, label = 'counter') {
  if (!(typeof value === 'number' || typeof value === 'bigint' || (typeof value === 'string' && /^\d+$/.test(value)))) {
    throw new Error(`Invalid or missing ${label} value.`);
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`Invalid ${label} value.`);
  return n;
}

export const toHex = buf => (buf ? (typeof buf === 'string' ? buf.replace(/^0x/i, '') : Buffer.from(buf).toString('hex')).toLowerCase() : '');

export function computeCompanyInventoryHash(companyIds) {
  if (!Array.isArray(companyIds)) throw new Error('Company IDs must be an array.');
  const norm = companyIds.map(id => (typeof id === 'string' ? id.toLowerCase() : ''));
  if (norm.some(id => !UUID_RE.test(id))) throw new Error('Company inventory contains invalid UUID.');
  if (new Set(norm).size !== norm.length) throw new Error('Company inventory contains duplicate IDs.');
  return createHash('sha256').update([...norm].sort().join('\n'), 'utf8').digest('hex');
}

export function computeAttestationEntryHash({ sequenceNo, attestationId, companyCount, changeVersion, inventoryHash, reconciledAt, certThumbHex, previousEntryHash }) {
  const payload = [sequenceNo, attestationId, companyCount, changeVersion, inventoryHash.toLowerCase(), reconciledAt, certThumbHex.toLowerCase(), previousEntryHash || 'GENESIS'].join('|');
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

export function computeAttestationV2Hash(e) {
  const canonical = JSON.stringify([2, e.sequenceNo, e.attestationId, e.companyCount, e.counterBefore, e.counterAfter, e.changeVersion, e.inventoryHash.toLowerCase(), e.actorName, e.reason, e.reconciledAt, e.bcThumbHex.toLowerCase(), e.invThumbHex.toLowerCase(), e.previousEntryHash || null]);
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export async function checkAttestationHealth(q, { requireUnfiltered = true } = {}) {
  const rows = await q(HEALTH_SQL);
  const r = rows?.[0];
  if (!Array.isArray(rows) || rows.length !== 1 || !r || !(r.visible === 1 || r.visible === true)) {
    throw new Error('Catalog metadata visibility is missing or ambiguous.');
  }
  const evidenceRls = parseCount(r.evidence_rls, 'evidence_rls');
  const companyRls = parseCount(r.company_rls, 'company_rls');
  const invSignerSafe = parseCount(r.inv_signer_safe, 'inv_signer_safe');
  const bcSignerSafe = parseCount(r.bc_signer_safe, 'bc_signer_safe');
  const appendOnlyTriggers = parseCount(r.append_only_triggers, 'append_only_triggers');

  if (evidenceRls !== 0) throw new Error('Unexpected RLS policy detected on protected attestation/counter evidence table.');
  if (requireUnfiltered && companyRls !== 0) throw new Error('Unfiltered company visibility required; active company RLS detected.');
  if (!r.bc_thumb || !r.inv_thumb || invSignerSafe !== 1 || bcSignerSafe !== 1 || appendOnlyTriggers !== 4) {
    throw new Error('Required SID-bound signed triggers, minimal bc/inv signer privileges, or 4 append-only triggers failed check.');
  }
  return {
    actorName: `${String(r.orig_login || '').slice(0, 120)} / ${String(r.db_user || '').slice(0, 120)}`,
    bcThumb: r.bc_thumb, bcThumbHex: toHex(r.bc_thumb), invThumb: r.inv_thumb, invThumbHex: toHex(r.inv_thumb),
  };
}

export async function validateV1ChainPrefix(q, { upToSeq = null } = {}) {
  const where = upToSeq === null ? '' : 'WHERE c.sequence_no <= ?';
  const args = upToSeq === null ? [] : [upToSeq];
  const rows = await q(`SELECT a.id, a.company_count, a.inventory_hash, a.trigger_cert_thumbprint, a.reconciled_at, a.previous_attestation_id,
      c.sequence_no, c.change_version_at, c.previous_entry_hash, c.entry_hash
    FROM dbo.inattend_company_inventory_chain c
    JOIN dbo.inattend_company_inventory_attestations a ON a.id = c.attestation_id
    ${where}
    ORDER BY c.sequence_no ASC`, args);
  if (!rows?.length) throw new Error('No v1 attestation history found to validate.');
  let prevHash = null, prevSeq = 0, prevId = null, prevMs = -Infinity;
  for (const r of rows) {
    const seq = parseCount(r.sequence_no, 'v1 sequence_no'), recMs = Date.parse(r.reconciled_at);
    if (seq !== prevSeq + 1 || !Number.isFinite(recMs) || recMs <= prevMs) throw new Error(`v1 chain sequence or timestamp invalid at seq=${seq}.`);
    if ((r.previous_entry_hash ? String(r.previous_entry_hash).toLowerCase() : null) !== prevHash || (r.previous_attestation_id || null) !== prevId) throw new Error(`Broken v1 chain link at seq=${seq}.`);
    const expected = computeAttestationEntryHash({
      sequenceNo: seq, attestationId: r.id, companyCount: parseCount(r.company_count), changeVersion: parseCount(r.change_version_at),
      inventoryHash: String(r.inventory_hash || ''), reconciledAt: r.reconciled_at, certThumbHex: toHex(r.trigger_cert_thumbprint), previousEntryHash: prevHash,
    });
    if (String(r.entry_hash || '').toLowerCase() !== expected) throw new Error(`v1 hash digest mismatch at seq=${seq}.`);
    prevHash = expected; prevSeq = seq; prevId = r.id; prevMs = recMs;
  }
  if (upToSeq !== null && prevSeq !== upToSeq) throw new Error(`v1 chain prefix incomplete (expected ${upToSeq}, got ${prevSeq}).`);
  return { count: rows.length, headSequenceNo: prevSeq, headAttestationId: prevId, headEntryHash: prevHash, headReconciledAt: rows[rows.length - 1].reconciled_at, headMs: prevMs, headBcThumbHex: toHex(rows[rows.length - 1].trigger_cert_thumbprint) };
}
