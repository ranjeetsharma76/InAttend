// External anchor evidence contract & authenticated adapter interface.
// Caller-supplied JSON labels and bare env hashes are NEVER treated as verified provenance.
// Only an authenticated external store adapter returning { authenticated: true, record }
// (backed by IAM/WORM/KMS outside the SQL Server DB) can yield provenanceVerified: true.
// No production external anchor provider is configured in this repository yet.
const HEX64_RE = /^[0-9a-f]{64}$/i;
const DISALLOWED_SOURCES = new Set(['mssql', 'database', 'db', 'local-db', 'inattend', 'app-db', 'sqlserver']);
const authenticatedEvidence = Symbol('authenticated anchor evidence');
export const DEFAULT_MAX_ANCHOR_AGE_MS = 24 * 60 * 60 * 1000;

export function parseAnchorEvidence({ rawJson = '', envHash = '', nowMs = Date.now(), maxAgeMs = DEFAULT_MAX_ANCHOR_AGE_MS } = {}) {
  const jsonText = String(rawJson || '').trim();
  const bareHash = String(envHash || '').trim();
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs <= 0 || !Number.isSafeInteger(nowMs) || nowMs < 0) return { ok: false, provenanceVerified: false, reason: 'Invalid anchor clock or maxAgeMs.' };

  if (jsonText) {
    let rec;
    try { rec = JSON.parse(jsonText); } catch { return { ok: false, provenanceVerified: false, reason: 'INATTEND_INVENTORY_ANCHOR_JSON is invalid JSON.' }; }
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return { ok: false, provenanceVerified: false, reason: 'Anchor record must be a JSON object.' };
    if (rec.version !== 1) return { ok: false, provenanceVerified: false, reason: 'Unsupported anchor record version (expected 1).' };
    if (typeof rec.entryHash !== 'string' || !HEX64_RE.test(rec.entryHash)) return { ok: false, provenanceVerified: false, reason: 'Anchor entryHash is malformed.' };
    if (!Number.isSafeInteger(rec.sequenceNo) || rec.sequenceNo < 1) return { ok: false, provenanceVerified: false, reason: 'Anchor sequenceNo is invalid.' };
    if (!Number.isSafeInteger(rec.companyCount) || rec.companyCount < 0) return { ok: false, provenanceVerified: false, reason: 'Anchor companyCount is invalid.' };
    if (!Number.isSafeInteger(rec.changeVersion) || rec.changeVersion < 0) return { ok: false, provenanceVerified: false, reason: 'Anchor changeVersion is invalid.' };
    const updatedMs = typeof rec.updatedAt === 'string' ? Date.parse(rec.updatedAt) : NaN;
    if (!Number.isFinite(updatedMs) || updatedMs > nowMs + 60_000 || nowMs - updatedMs > maxAgeMs) {
      return { ok: false, provenanceVerified: false, reason: 'Anchor updatedAt is missing, stale, or future-dated.' };
    }
    const source = String(rec.source || '').trim().toLowerCase();
    if (!source || DISALLOWED_SOURCES.has(source)) {
      return { ok: false, provenanceVerified: false, reason: 'Anchor source must identify an independent store outside the application database.' };
    }
    const provenance = String(rec.provenance || '').trim();
    if (!provenance) return { ok: false, provenanceVerified: false, reason: 'Anchor provenance reference is required.' };
    return {
      ok: true,
      mode: 'self_declared_record',
      provenanceVerified: false, // Self-declared JSON never proves independent store authentication.
      entryHash: rec.entryHash.toLowerCase(),
      sequenceNo: rec.sequenceNo,
      companyCount: rec.companyCount,
      changeVersion: rec.changeVersion,
      updatedAt: rec.updatedAt,
      target: rec.target && typeof rec.target === 'object' ? rec.target : null,
      source,
      provenance,
    };
  }

  if (bareHash) {
    if (!HEX64_RE.test(bareHash)) return { ok: false, provenanceVerified: false, reason: 'INATTEND_INVENTORY_ANCHOR_HASH is malformed.' };
    return { ok: true, mode: 'env_hash_only', provenanceVerified: false, entryHash: bareHash.toLowerCase() };
  }

  return { ok: false, provenanceVerified: false, reason: 'No external inventory anchor evidence supplied.' };
}

export function verifyAnchorAgainstAttestation(anchor, att, { expectedTarget = null } = {}) {
  if (!anchor?.ok) return { ok: false, provenanceVerified: false, reason: anchor?.reason || 'Anchor evidence invalid.' };
  if (!att?.ok) return { ok: false, provenanceVerified: false, reason: att?.reason || 'Attestation invalid.' };
  if (!['self_declared_record','env_hash_only','authenticated_adapter'].includes(anchor.mode)) return { ok: false, provenanceVerified: false, reason: 'Unknown anchor evidence mode.' };
  if (typeof att.entryHash !== 'string' || !HEX64_RE.test(att.entryHash) || typeof anchor.entryHash !== 'string' || !HEX64_RE.test(anchor.entryHash) || att.entryHash.toLowerCase() !== anchor.entryHash.toLowerCase()) {
    return { ok: false, provenanceVerified: false, reason: 'External anchor entryHash mismatch (possible privileged rewrite or unanchored head).' };
  }
  if (anchor.mode === 'self_declared_record' || anchor.mode === 'authenticated_adapter') {
    if (anchor.mode === 'authenticated_adapter' && !expectedTarget) return { ok: false, provenanceVerified: false, reason: 'Authenticated anchor target binding is required.' };
    if (!Number.isSafeInteger(att.sequenceNo) || att.sequenceNo < 1 || att.sequenceNo !== anchor.sequenceNo) return { ok: false, provenanceVerified: false, reason: 'Anchor sequenceNo mismatch or invalid attestation.' };
    if (!Number.isSafeInteger(att.companyCount) || att.companyCount < 0 || att.companyCount !== anchor.companyCount) return { ok: false, provenanceVerified: false, reason: 'Anchor companyCount mismatch or invalid attestation.' };
    if (!Number.isSafeInteger(att.changeVersion) || att.changeVersion < 0 || att.changeVersion !== anchor.changeVersion) return { ok: false, provenanceVerified: false, reason: 'Anchor changeVersion mismatch or invalid attestation.' };
    if (expectedTarget) {
      if (!anchor.target || typeof expectedTarget.serverName !== 'string' || !expectedTarget.serverName || typeof expectedTarget.databaseName !== 'string' || !expectedTarget.databaseName) return { ok: false, provenanceVerified: false, reason: 'Anchor target binding is missing or invalid.' };
      if (expectedTarget.serverName && anchor.target.serverName !== expectedTarget.serverName) return { ok: false, provenanceVerified: false, reason: 'Anchor serverName does not match target installation.' };
      if (expectedTarget.databaseName && anchor.target.databaseName !== expectedTarget.databaseName) return { ok: false, provenanceVerified: false, reason: 'Anchor databaseName does not match target database.' };
    }
  }
  if (anchor.mode !== 'authenticated_adapter' || anchor.provenanceVerified !== true || anchor[authenticatedEvidence] !== true) {
    return {
      ok: true,
      mode: anchor.mode,
      provenanceVerified: false,
      reason: 'Hash matched unauthenticated caller input; independent store provenance is NOT verified.',
    };
  }
  return { ok: true, mode: anchor.mode, provenanceVerified: true, source: anchor.source };
}

/**
 * Authenticated external anchor store adapter contract (for production integration).
 * Must authenticate to a store outside SQL Server and return { authenticated: true, record }.
 */
export async function verifyAnchorWithAdapter({ adapter, att, expectedTarget = null, nowMs = Date.now(), maxAgeMs = DEFAULT_MAX_ANCHOR_AGE_MS } = {}) {
  if (!expectedTarget || typeof expectedTarget.serverName !== 'string' || !expectedTarget.serverName.trim() || typeof expectedTarget.databaseName !== 'string' || !expectedTarget.databaseName.trim()) {
    return { ok: false, provenanceVerified: false, reason: 'A target server and database are required for authenticated anchor verification.' };
  }
  if (!adapter || typeof adapter.fetchVerifiedAnchor !== 'function') {
    return { ok: false, provenanceVerified: false, reason: 'No authenticated external anchor adapter is configured.' };
  }
  try {
    const res = await adapter.fetchVerifiedAnchor({ target: expectedTarget });
    if (!res || res.authenticated !== true || !res.record) {
      return { ok: false, provenanceVerified: false, reason: 'External anchor adapter did not return authenticated evidence.' };
    }
    const parsed = parseAnchorEvidence({ rawJson: JSON.stringify(res.record), nowMs, maxAgeMs });
    if (!parsed.ok) return parsed;
    if (expectedTarget && !parsed.target) return { ok: false, provenanceVerified: false, reason: 'Authenticated anchor is missing installation target binding.' };
    return verifyAnchorAgainstAttestation({ ...parsed, mode: 'authenticated_adapter', provenanceVerified: true, [authenticatedEvidence]: true }, att, { expectedTarget });
  } catch (err) {
    return { ok: false, provenanceVerified: false, reason: `External anchor store error: ${err.message}` };
  }
}
