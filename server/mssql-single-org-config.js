// Code-level validator for Phase 1 single-organization SQL Server 2022 configuration.
// Pure validation only: never connects, modifies credentials, or authorizes production startup.
import { resolveSingleOrgCredentials } from './mssql-single-org-credentials.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertEncryptedOptions(conn, label) {
  if (!conn || typeof conn !== 'object') {
    throw new Error(`${label} connection configuration is required.`);
  }
  if (conn.options?.encrypt !== true || conn.options?.trustServerCertificate !== false) {
    throw new Error(`${label} requires encrypt=true and trustServerCertificate=false.`);
  }
}

export function validateSingleOrgConfig({ configuration, audit, env, auditEvidence = null }) {
  const problems = [];
  if (!configuration || typeof configuration !== 'object') {
    return { valid: false, approved: false, problems: ['Missing single-organization configuration object.'] };
  }
  const { organizationId, entries, flagStorage } = configuration;
  if (!UUID_RE.test(organizationId || '')) {
    problems.push('organizationId must be a valid UUID.');
  }
  if (flagStorage !== undefined && flagStorage !== 'organization_v1') {
    problems.push('flagStorage must be undefined or organization_v1.');
  }
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > 1000) {
    problems.push('entries must be a non-empty array of 1..1000 legal entities.');
  }

  let resolved;
  try {
    resolved = resolveSingleOrgCredentials({ configuration, audit }, env);
  } catch (err) {
    problems.push(err.message);
  }

  const companies = new Set();
  const logins = new Set();
  let targetKey = null;
  let endpointKey = null;

  if (resolved) {
    try {
      assertEncryptedOptions(resolved.audit, 'audit');
      const auditLogin = String(resolved.audit.user || '').trim().toLowerCase();
      if (!auditLogin) problems.push('audit login user is required.');
      else logins.add(auditLogin);
    } catch (err) {
      problems.push(err.message);
    }

    for (const entry of resolved.configuration.entries) {
      const cid = String(entry?.companyId || '').toLowerCase();
      if (!UUID_RE.test(cid)) problems.push('Each companyId must be a valid UUID.');
      else if (companies.has(cid)) problems.push(`Duplicate companyId: ${cid}`);
      companies.add(cid);

      if (typeof entry?.serverName !== 'string' || !entry.serverName.trim()
        || typeof entry?.database !== 'string' || !entry.database.trim()
        || !Number.isSafeInteger(entry?.databaseId) || entry.databaseId <= 4) {
        problems.push(`Entity ${cid || '?'} has invalid pinned SQL target metadata.`);
      } else {
        const tk = JSON.stringify([entry.serverName.toLowerCase(), entry.database.toLowerCase(), entry.databaseId]);
        if (targetKey && targetKey !== tk) problems.push('All entities in Phase 1 must share one pinned SQL Server database.');
        targetKey = tk;
      }

      for (const kind of ['runtime', 'bootstrap']) {
        const conn = entry?.[kind];
        try {
          assertEncryptedOptions(conn, `${cid}.${kind}`);
        } catch (err) {
          problems.push(err.message);
          continue;
        }
        const login = String(conn.user || '').trim().toLowerCase();
        if (!login) problems.push(`${cid}.${kind} login user is required.`);
        else if (logins.has(login)) problems.push(`Reused SQL login across identities: ${login}`);
        else logins.add(login);

        const ek = JSON.stringify([String(conn.server || '').toLowerCase(), conn.port || 1433, conn.options?.instanceName || '']);
        if (endpointKey && endpointKey !== ek) problems.push('All identities must target the same SQL Server endpoint.');
        endpointKey = ek;
        if (String(conn.database || '').toLowerCase() !== String(entry.database || '').toLowerCase()) {
          problems.push(`${cid}.${kind} database does not match pinned entity database.`);
        }
      }
    }
  }

  if (auditEvidence !== null) {
    const required = ['metadataVerified', 'schemaVerified', 'rlsAbsent', 'oneOrganization', 'validCompanies', 'validMemberships'];
    for (const key of required) {
      if (auditEvidence?.[key] !== true) problems.push(`Audit evidence check not satisfied: ${key}`);
    }
    if (Number(auditEvidence?.companyCount) !== companies.size) {
      problems.push('Audit evidence companyCount does not match configured entries.');
    }
  } else {
    problems.push('Incomplete audit evidence (auditEvidence required).');
  }

  // Always fail-closed: code-level validation never approves production startup.
  return {
    valid: problems.length === 0,
    approved: false,
    companyCount: companies.size,
    identityCount: logins.size,
    problems,
  };
}
