// Atomic, auditable operator primitive for onboarding a new company on SQL Server.
// Keeps POST /api/org/companies at 409 under trustedTenantRouting=true and refuses active RLS
// (no general-purpose RLS bypass; runtime never creates logins or credentials).
// Fails CLOSED when server-level metadata (VIEW ANY DEFINITION) is unavailable.
import { randomUUID } from 'node:crypto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRINCIPAL_RE = /^[A-Za-z0-9_.-]{1,128}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;

function assertUuid(value, label) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw new Error(`Invalid UUID for ${label}.`);
  return value.toLowerCase();
}
function assertStrictZero(rows, label) {
  if (!Array.isArray(rows) || rows.length !== 1 || !Number.isInteger(rows[0]?.cnt)) throw new Error(`${label} returned missing, NULL, or ambiguous metadata.`);
  if (rows[0].cnt !== 0) throw new Error(`${label} failed safety check (count=${rows[0].cnt}).`);
}
function assertStrictOne(rows, label) {
  if (!Array.isArray(rows) || rows.length !== 1 || !Number.isInteger(rows[0]?.cnt) || rows[0].cnt !== 1) throw new Error(`${label} could not be strictly verified.`);
}
function assertValidTimeZone(tz) {
  if (typeof tz !== 'string' || !tz.trim() || tz.length > 64) throw new Error('Invalid timeZone.');
  try { Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { throw new Error(`Unsupported IANA timeZone: ${tz}`); }
}

async function assertPrincipalSafeAndUnbound(q, principalName) {
  if (typeof principalName !== 'string' || !PRINCIPAL_RE.test(principalName)) throw new Error('Invalid pre-provisioned principalName.');
  assertStrictOne(
    await q(`SELECT COUNT(*) AS cnt FROM sys.database_principals WHERE name = ? AND type IN (N'S', N'U', N'G', N'E', N'X')`, [principalName]),
    `Pre-provisioned database principal '${principalName}'`,
  );
  // Transitive database roles (including public anchor)
  assertStrictZero(
    await q(`;WITH MemberRoles AS (
       SELECT principal_id AS id FROM sys.database_principals WHERE name = ?
       UNION ALL SELECT DATABASE_PRINCIPAL_ID(N'public')
       UNION ALL SELECT rm.role_principal_id FROM sys.database_role_members rm INNER JOIN MemberRoles mr ON mr.id = rm.member_principal_id
     ) SELECT COUNT(*) AS cnt FROM MemberRoles mr INNER JOIN sys.database_principals r ON r.principal_id = mr.id
       WHERE r.name IN (N'db_owner', N'db_datawriter', N'db_ddladmin', N'db_securityadmin')`, [principalName]),
    `Privileged database role check for '${principalName}'`,
  );
  // Effective DELETE / CONTROL / ALTER / IMPERSONATE grants (including public and nested roles)
  assertStrictZero(
    await q(`;WITH MemberRoles AS (
       SELECT principal_id AS id FROM sys.database_principals WHERE name = ?
       UNION ALL SELECT DATABASE_PRINCIPAL_ID(N'public')
       UNION ALL SELECT rm.role_principal_id FROM sys.database_role_members rm INNER JOIN MemberRoles mr ON mr.id = rm.member_principal_id
     ) SELECT COUNT(*) AS cnt FROM sys.database_permissions p INNER JOIN MemberRoles mr ON mr.id = p.grantee_principal_id
       WHERE p.state_desc IN (N'GRANT', N'GRANT_WITH_GRANT_OPTION')
         AND p.permission_name IN (N'DELETE', N'CONTROL', N'ALTER', N'IMPERSONATE')
         AND (p.class_desc = N'DATABASE' OR (p.class_desc = N'SCHEMA' AND SCHEMA_NAME(p.major_id) = N'dbo')
           OR (p.class_desc = N'OBJECT_OR_COLUMN' AND OBJECT_SCHEMA_NAME(p.major_id) = N'dbo'))`, [principalName]),
    `Effective DELETE/CONTROL/ALTER/IMPERSONATE check for '${principalName}'`,
  );
  // Fail CLOSED if server-level metadata is unavailable (never silently skip server checks).
  const srvVisRows = await q(`SELECT HAS_PERMS_BY_NAME(NULL, NULL, N'VIEW ANY DEFINITION') AS vis`);
  const srvVis = srvVisRows?.[0]?.vis;
  if (srvVisRows?.length !== 1 || !(srvVis === 1 || srvVis === true)) {
    throw new Error('Server-level metadata visibility (VIEW ANY DEFINITION) is required to verify principal safety.');
  }
  assertStrictZero(
    await q(`SELECT COUNT(*) AS cnt FROM sys.database_principals dp
       JOIN sys.server_principals sp ON sp.sid = dp.sid
       JOIN sys.server_role_members srm ON srm.member_principal_id = sp.principal_id
       JOIN sys.server_principals r ON r.principal_id = srm.role_principal_id
      WHERE dp.name = ? AND r.name IN (N'sysadmin', N'securityadmin', N'serveradmin', N'setupadmin', N'dbcreator', N'processadmin', N'diskadmin', N'bulkadmin')`, [principalName]),
    `Server-level role check for '${principalName}'`,
  );
  assertStrictZero(
    await q(`SELECT COUNT(*) AS cnt FROM sys.database_principals dp
       JOIN sys.server_principals sp ON sp.sid = dp.sid
       JOIN sys.server_permissions p ON p.grantee_principal_id = sp.principal_id
      WHERE dp.name = ? AND p.state_desc IN (N'GRANT', N'GRANT_WITH_GRANT_OPTION')
        AND p.permission_name IN (N'CONTROL SERVER', N'ALTER ANY LOGIN', N'ALTER ANY SERVER ROLE', N'IMPERSONATE ANY LOGIN', N'ALTER ANY DATABASE', N'CREATE ANY DATABASE')`, [principalName]),
    `Server-level permission check for '${principalName}'`,
  );
  const bound = await q('SELECT company_id FROM dbo.inattend_company_principal_grants WHERE principal_name = ?', [principalName]);
  if (!Array.isArray(bound) || bound.length > 0) throw new Error(`Principal '${principalName}' is already bound or binding could not be verified.`);
}

export async function onboardMssqlCompanyAtomic({
  transaction, companyId = randomUUID(), name, tenantId, principalName, approvedBy,
  siteCode = 'MAIN', siteName = 'Main site', timeZone = 'Asia/Kolkata', currency = 'INR', fyStartMonth = 4, now = new Date(),
} = {}) {
  if (typeof transaction !== 'function') throw new Error('An operator SQL transaction is required.');
  const cid = assertUuid(companyId, 'companyId'), tid = assertUuid(tenantId, 'tenantId');
  const cleanName = String(name || '').trim(), cleanApprover = String(approvedBy || '').trim();
  const cleanSiteCode = String(siteCode || '').trim().toUpperCase(), cleanSiteName = String(siteName || '').trim();
  const cleanCurrency = String(currency || '').trim().toUpperCase(), fyMonth = Number(fyStartMonth);
  if (!cleanName || cleanName.length > 160) throw new Error('Company name (1-160 chars) is required.');
  if (!cleanApprover || cleanApprover.length > 64) throw new Error('approvedBy (1-64 chars, fits audit_events.actor_id) is required.');
  if (!cleanSiteCode || cleanSiteCode.length > 32) throw new Error('siteCode (1-32 chars) is required.');
  if (!cleanSiteName || cleanSiteName.length > 150) throw new Error('siteName (1-150 chars) is required.');
  if (!CURRENCY_RE.test(cleanCurrency)) throw new Error('currency must be a 3-letter ISO code.');
  if (!Number.isInteger(fyMonth) || fyMonth < 1 || fyMonth > 12) throw new Error('fyStartMonth must be an integer between 1 and 12.');
  assertValidTimeZone(timeZone);
  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();

  return transaction(async q => {
    const meta = await q(`SELECT HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'VIEW DEFINITION') AS visible,
      (SELECT COUNT(*) FROM sys.security_predicates sp JOIN sys.security_policies p ON p.object_id = sp.object_id
        WHERE p.is_enabled = 1 AND sp.target_object_id IN (OBJECT_ID(N'dbo.companies'), OBJECT_ID(N'dbo.sites'), OBJECT_ID(N'dbo.site_time_zones'), OBJECT_ID(N'dbo.audit_events'))) AS active_policies`);
    if (meta?.length !== 1 || !(meta[0]?.visible === 1 || meta[0]?.visible === true) || meta[0]?.active_policies !== 0) {
      throw new Error('Operator onboarding requires unfiltered table visibility; active RLS is blocked.');
    }
    const tenantRows = await q('SELECT id, status FROM dbo.inattend_tenants WITH (UPDLOCK, HOLDLOCK) WHERE id = ?', [tid]);
    if (tenantRows?.length !== 1) throw new Error(`Tenant '${tid}' does not exist.`);
    if (tenantRows[0].status !== 'Active') throw new Error(`Tenant '${tid}' is ${tenantRows[0].status}; onboarding blocked.`);
    await assertPrincipalSafeAndUnbound(q, principalName);
    if ((await q('SELECT id FROM dbo.companies WHERE id = ?', [cid]))?.length) throw new Error(`Company '${cid}' already exists.`);
    if ((await q(`SELECT c.id FROM dbo.companies c JOIN dbo.inattend_company_tenants m ON m.company_id = c.id WHERE m.tenant_id = ? AND LOWER(c.name) = LOWER(?)`, [tid, cleanName]))?.length) {
      throw new Error(`A company named '${cleanName}' already exists in tenant '${tid}'.`);
    }
    const siteId = randomUUID();
    await q('INSERT INTO dbo.companies(id, name, currency, fy_start_month, created_at) VALUES(?, ?, ?, ?, ?)', [cid, cleanName, cleanCurrency, fyMonth, nowIso]);
    await q('INSERT INTO dbo.inattend_company_tenants(company_id, tenant_id, approved_by, approved_at) VALUES(?, ?, ?, ?)', [cid, tid, cleanApprover, nowIso]);
    await q('INSERT INTO dbo.inattend_company_principal_grants(principal_name, company_id) VALUES(?, ?)', [principalName, cid]);
    await q('INSERT INTO dbo.sites(id, company_id, code, name, site_type, time_zone, status, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)', [siteId, cid, cleanSiteCode, cleanSiteName, 'Head Office', timeZone, 'Active', nowIso]);
    await q('INSERT INTO dbo.site_time_zones(id, company_id, site_id, effective_from, time_zone, recorded_at, recorded_by) VALUES(?, ?, ?, ?, ?, ?, ?)', [randomUUID(), cid, siteId, '0001-01-01', timeZone, nowIso, cleanApprover]);
    await q('INSERT INTO dbo.audit_events(id, company_id, actor_id, action, target_id, occurred_at) VALUES(?, ?, ?, ?, ?, ?)', [randomUUID(), cid, cleanApprover, 'company.onboarded', cid, nowIso]);
    return { companyId: cid, tenantId: tid, principalName, siteId, onboardedAt: nowIso };
  });
}
