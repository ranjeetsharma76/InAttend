// Read-only SQL Server 2022 pre-go-live gate (zero DDL, zero mutations, never weakens DENY).
// Fails CLOSED by default: requires all 3 RLS policies ON and --check-runtime-grants <principal>.
// Usage:
//   DB_PROVIDER=mssql INATTEND_MIGRATION_DATABASE_URL=... node scripts/mssql-go-live-gate.mjs --check-runtime-grants <principal>
//   DB_PROVIDER=mssql INATTEND_MIGRATION_DATABASE_URL=... node scripts/mssql-go-live-gate.mjs --allow-rls-off-setup
import { pathToFileURL } from 'node:url';
import { RUN_SIGNED_ZDEL_PROCS, RUN_SIGNED_TIER4_PROCS, RUN_SESSION_PROCS, RUN_SCOPED_RESET_PROCS, RUN_SCOPED_OFFBOARDING_PROCS } from './generate-mssql-grants.mjs';
import { PREAUTH_DISCOVERY_TABLES } from './generate-mssql-rls-policy.mjs';
import { collectMssqlRlsCoverage } from './lib/mssql-rls-coverage.mjs';
import { inspectMssqlEffectivePermissions, inspectMssqlConfiguredPrincipals } from './lib/mssql-effective-permissions.mjs';
import { inspectMssqlCompanyInventory, validateMssqlCompanyConnections } from './lib/mssql-company-inventory.mjs';
import { inspectMssqlCompanyBindings } from './lib/mssql-company-bindings.mjs';
import { collectAnchorGateEvidence } from './lib/mssql-anchor-gate-integration.mjs';
import { parseCompanyConnectionConfig } from '../shared/companyConnectionConfig.js';
import { EXPECTED_FLAG_MAINT_PROC_SHA256 } from '../server/modules/attendance/flagMaintLockProcMigration.js';
import { FLAG_MAINT_RW_PROCS, EXPECTED_FLAG_MAINT_RW_PROC_SHA256 } from '../server/modules/attendance/flagMaintRwProcsMigration.js';
import { FLAG_MAINT_V2_PROCS, DENIED_LEGACY_0102_WRITE_PROCS, EXPECTED_FLAG_MAINT_V2_PROC_SHA256 } from '../server/modules/attendance/flagMaintBoundaryMigration.js';
import { FLAG_MAINT_V3_ROLLBACK_PROC, DENIED_LEGACY_0103_ROLLBACK_PROC, EXPECTED_FLAG_MAINT_V3_PROC_SHA256 } from '../server/modules/attendance/flagMaintRollbackV3Migration.js';
import { FLAG_MAINT_V4_ROLLBACK_PROC, DENIED_LEGACY_0104_ROLLBACK_PROC, EXPECTED_FLAG_MAINT_V4_PROC_SHA256 } from '../server/modules/attendance/flagMaintRollbackV4Migration.js';
import {inspectFlagV6Signer} from './lib/mssql-flag-v6-health.mjs';
import {inspectFlagV7Signer} from './lib/mssql-flag-v7-health.mjs';
import {inspectMssqlBindingFoundation} from './lib/mssql-binding-foundation.mjs';
import {inspectFlagV8Signer} from './lib/mssql-flag-v8-health.mjs';
import {inspectFlagV9Signer} from './lib/mssql-flag-v9-health.mjs';

export const REQUIRED_MIGRATION_VERSIONS = Object.freeze(
  Array.from({ length: 115 }, (_, i) => i + 1).filter(v => v !== 68),
);

export const DENIED_PUBLIC_TABLES = Object.freeze([
  'inattend_company_principal_grants',
  'inattend_company_tenants',
  'tenant_module_flags_v2',
  'module_flag_cutover_checkpoints',
  'module_flag_cutover_events',
  'inattend_company_inventory_attestations',
  'inattend_company_inventory_state',
  'inattend_company_inventory_chain',
  'inattend_company_inventory_chain_v2',
  'inattend_company_inventory_v2_checkpoints',
]);

export const EXPECTED_RLS_POLICIES = Object.freeze([
  'inattend_company_rls_policy',
  'inattend_nullable_company_rls_policy',
  'inattend_preauth_block_rls_policy',
]);

export const EXPECTED_COUNTER_TRIGGERS = Object.freeze([
  { name: 'tr_inattend_companies_bc', parent: 'companies', cert: 'inattend_bc_cert' },
  { name: 'tr_inattend_tenants_bc', parent: 'inattend_tenants', cert: 'inattend_bc_cert' },
  { name: 'tr_inattend_setup_lock_bc', parent: 'setup_lock', cert: 'inattend_bc_cert' },
  { name: 'tr_inattend_users_bc', parent: 'users', cert: 'inattend_bc_cert' },
  { name: 'tr_inattend_role_assignments_bc', parent: 'role_assignments', cert: 'inattend_bc_cert' },
]);

export const SIGNED_RUNTIME_PROCS = Object.freeze([
  ...RUN_SIGNED_ZDEL_PROCS.map(name => ({ name, cert: 'inattend_zdel_cert' })),
  ...RUN_SCOPED_RESET_PROCS.map(name => ({ name, cert: 'inattend_scoped_reset_cert' })),
  ...RUN_SCOPED_OFFBOARDING_PROCS.map(name => ({ name, cert: 'inattend_scoped_offboarding_cert' })),
  ...RUN_SIGNED_TIER4_PROCS.map(name => ({ name, cert: 'inattend_cfgdel_cert' })),
  ...RUN_SESSION_PROCS.map(name => ({ name, cert: 'inattend_session_zdel_cert' })),
]);

// The presence of an arbitrary FILTER (for example, an always-true function)
// is not evidence that these rows use our company authorization predicate.
export function isExpectedCompanyFilter(definition) {
  if (typeof definition !== 'string') return false;
  const normalized = definition.toLowerCase().replace(/[\[\]\s]/g, '');
  const expected = 'dbo.inattend_company_scope_authorized(company_id)';
  return normalized === expected || normalized === `(${expected})`;
}

export function evaluateGoLiveGate(snapshot, { runtimePrincipal = '', allowSetupMode = false } = {}) {
  // Only the explicit setup override may make enabled RLS non-blocking.
  const effectiveRequireRlsOn = !allowSetupMode;
  const checks = [];
  const add = (id, pass, detail, blocking = true) => checks.push({ id, pass: Boolean(pass), blocking, detail });

  const validVersions = Array.isArray(snapshot.appliedVersions) && snapshot.appliedVersions.every(v=>Number.isSafeInteger(v)&&v>0)
    && new Set(snapshot.appliedVersions).size===snapshot.appliedVersions.length;
  const ledgerMax=validVersions?snapshot.appliedVersions.reduce((max,v)=>Math.max(max,v),0):null;
  add(
    'migrations.version',
    Number.isSafeInteger(snapshot.maxVersion) && snapshot.maxVersion >= 115 && snapshot.maxVersion===ledgerMax,
    `maxVersion=${snapshot.maxVersion} ledgerMax=${ledgerMax} (require >= 115 and exact agreement)`,
  );
  const appliedSet = new Set(validVersions ? snapshot.appliedVersions : []);
  const missingMigrations = REQUIRED_MIGRATION_VERSIONS.filter(v => !appliedSet.has(v));
  add(
    'migrations.required_set',
    validVersions && missingMigrations.length === 0,
    !validVersions
      ? 'appliedVersions missing or invalid (cannot prove intermediate migrations are present)'
      : missingMigrations.length
        ? `missing required migrations: ${missingMigrations.slice(0, 10).join(', ')}${missingMigrations.length > 10 ? ` (+${missingMigrations.length - 10} more)` : ''}`
        : `${REQUIRED_MIGRATION_VERSIONS.length}/${REQUIRED_MIGRATION_VERSIONS.length} required migrations applied (0068 excluded)`,
  );
  add(
    'migrations.0068_deferred',
    validVersions && snapshot.has0068 === false && !appliedSet.has(68),
    validVersions && snapshot.has0068 === false && !appliedSet.has(68) ? '0068 deferred' : '0068 is applied or its status is unverified',
  );

  const missingDenies = DENIED_PUBLIC_TABLES.filter(t => !snapshot.deniedPublicTables.includes(t));
  add(
    'security.public_denies',
    missingDenies.length === 0,
    missingDenies.length ? `missing DENY TO public on: ${missingDenies.join(', ')}` : `${DENIED_PUBLIC_TABLES.length}/${DENIED_PUBLIC_TABLES.length} intact`,
  );

  const trigOk = Number(snapshot.healthyTriggers) === EXPECTED_COUNTER_TRIGGERS.length
    && Number(snapshot.expectedTriggers) === EXPECTED_COUNTER_TRIGGERS.length;
  add(
    'bootstrap.0085_counters',
    trigOk,
    `healthy=${snapshot.healthyTriggers}/${EXPECTED_COUNTER_TRIGGERS.length} (exact parent + inattend_bc_cert)`,
  );

  const signedSet = new Set(snapshot.signedProcs);
  const missingSigned = SIGNED_RUNTIME_PROCS.filter(p => !signedSet.has(p.name)).map(p => p.name);
  add(
    'procs.signed_runtime',
    missingSigned.length === 0,
    missingSigned.length ? `unsigned/wrong-cert/missing: ${missingSigned.join(', ')}` : `${SIGNED_RUNTIME_PROCS.length}/${SIGNED_RUNTIME_PROCS.length} signed by expected certs`,
  );
  add('procs.session_signer',snapshot.sessionSignerSafe===true,
    snapshot.sessionSignerSafe===true?'session signer exists and private key is removed':'session signer is missing or its private key state is unsafe');
  add('procs.flag_maint_signer',snapshot.flagMaintSignerSafe===true,
    snapshot.flagMaintSignerSafe===true?'flag maintenance lock signer is SID-bound, private key removed, minimal 8 SELECT + dbo VIEW DEFINITION, valid SPVC':'flag maintenance lock signer/signature is missing, unsafe, or unverified');
  add('procs.flag_maint_rw_signer',snapshot.flagMaintRwSignerSafe===true,
    snapshot.flagMaintRwSignerSafe===true?'flag maintenance R/W signer is SID-bound, private key removed, minimal 5 SELECT + 3 INSERT + dbo VIEW DEFINITION, 7/7 valid SPVC':'flag maintenance R/W signer/signatures are missing, unsafe, or unverified');
  add('procs.flag_maint_v2_signer',snapshot.flagMaintV2SignerSafe===true,
    snapshot.flagMaintV2SignerSafe===true?'0103 server-authoritative signer is SID-bound, NA key, 3/3 valid SPVC, and 3 legacy 0102 write procs DENIED to public':'0103 server-authoritative signer or legacy 0102 DENY EXECUTE guards are missing, unsafe, or unverified');
  add('procs.flag_maint_v3_signer',snapshot.flagMaintV3SignerSafe===true,
    snapshot.flagMaintV3SignerSafe===true?'0104 rollback validation signer is SID-bound, NA key, exact grants, valid SPVC, and superseded 0103 rollback proc DENIED to public':'0104 rollback validation signer or legacy 0103 DENY EXECUTE guard is missing, unsafe, or unverified');
  add('procs.flag_maint_v4_signer',snapshot.flagMaintV4SignerSafe===true,
    snapshot.flagMaintV4SignerSafe===true?'0105 exact-comparison rollback signer is SID-bound, NA key, exact grants, valid SPVC, and superseded 0104 rollback proc DENIED to public':'0105 exact-comparison rollback signer or legacy 0104 DENY EXECUTE guard is missing, unsafe, or unverified');
  add('procs.flag_maint_v6_signer',snapshot.flagMaintV6SignerSafe===true,
    snapshot.flagMaintV6SignerSafe===true?'0108 v6 signer, definitions, signatures, grants and public guards verified':'0108 v6 signer, definitions, signatures, grants or public guards are missing, unsafe or unverified');
  add('procs.flag_cutover_v7_signer',snapshot.flagCutoverV7SignerSafe===true,
    snapshot.flagCutoverV7SignerSafe===true?'0109 signer, definitions, signatures, grants and public guards verified':'0109 signer, definitions, signatures, grants or public guards are missing, unsafe or unverified');
  add('procs.flag_operator_v8_signer',snapshot.flagOperatorV8SignerSafe===true,
    snapshot.flagOperatorV8SignerSafe===true?'0110 signer, definitions, signatures, grants and superseded entry-point denials verified':'0110 signer, definitions, signatures, grants or denials are missing, unsafe or unverified');
  add('procs.flag_cutover_v9_signer',snapshot.flagCutoverV9SignerSafe===true,
    snapshot.flagCutoverV9SignerSafe===true?'0111 signer and guarded cutover verified':'0111 signer, guarded procedure or superseded denial is unsafe or unverified');
  add('flags.rollback_snapshot_integrity', false,
    'Rollback remains disabled: legacy v4 accepts ambiguous JSON and v5 accepts row-version regression; v6 requires independent deployment validation.', !allowSetupMode);

  const policyMap = new Map(snapshot.rlsPolicies.map(p => [p.name, p.is_enabled === true || p.is_enabled === 1 || p.is_enabled === '1']));
  const missingPolicies = EXPECTED_RLS_POLICIES.filter(n => !policyMap.has(n));
  const offPolicies = EXPECTED_RLS_POLICIES.filter(n => policyMap.has(n) && !policyMap.get(n));
  add(
    'rls.policies_present',
    missingPolicies.length === 0,
    missingPolicies.length ? `missing: ${missingPolicies.join(', ')}` : `${EXPECTED_RLS_POLICIES.length}/${EXPECTED_RLS_POLICIES.length} present`,
  );
  add(
    'rls.policies_enabled',
    !effectiveRequireRlsOn || (missingPolicies.length === 0 && offPolicies.length === 0),
    offPolicies.length
      ? `OFF: ${offPolicies.join(', ')}${effectiveRequireRlsOn ? ' (blocked)' : ' (setup-only override)'}`
      : 'all 3 policies STATE = ON',
    effectiveRequireRlsOn,
  );

  // Runtime currently receives schema-wide SELECT. A BLOCK predicate does not
  // protect reads, so require an enabled FILTER on every pre-auth table until
  // restricted projections and their effective permissions are verified.
  const filtered = new Set(snapshot.filteredPreauthTables || []);
  const missingPreauthFilters = [...PREAUTH_DISCOVERY_TABLES].filter(name => !filtered.has(name));
  add(
    'rls.preauth_read_filters',
    missingPreauthFilters.length === 0,
    missingPreauthFilters.length ? `missing enabled read filters: ${missingPreauthFilters.join(', ')}` : 'all pre-auth tables have enabled read filters; predicate behavior still needs live verification',
    !allowSetupMode,
  );
  const coverage = snapshot.scopeCoverage;
  const coverageValid = Number.isSafeInteger(coverage?.tableCount) && coverage.tableCount > 0 && Array.isArray(coverage.problems);
  add('rls.scoped_table_coverage', coverageValid && coverage.problems.length === 0,
    coverageValid ? `${coverage.tableCount} scoped tables assessed; ${coverage.problems.length} incomplete: ${coverage.problems.slice(0, 5).join('; ')}` : 'scoped table coverage was not verified',
    !allowSetupMode);
  add('runtime.effective_permissions', snapshot.effectivePermissions?.ok === true,
    snapshot.effectivePermissions?.ok === true ? `checked ${snapshot.effectivePermissions.tablesChecked} tables under the runtime identity` : 'runtime effective permissions are unsafe or unverified',
    !allowSetupMode);
  const connections=snapshot.companyConnections;
  const connectionsValid=connections?.ok===true&&Number.isSafeInteger(connections.companies)&&connections.companies>0;
  const configuredPerms=snapshot.configuredRuntimePermissions;
  const configuredPermsValid=connectionsValid&&configuredPerms?.ok===true&&configuredPerms.failed===0&&configuredPerms.checked===connections.companies;
  add('runtime.company_principal_permissions', configuredPermsValid,
    configuredPermsValid ? `checked ${configuredPerms.checked} configured company identities` : 'one or more configured company identities are unsafe or unverified',
    !allowSetupMode);
  const bindings=snapshot.companyBindings;
  add('tenant.binding_foundation',snapshot.bindingFoundationSafe===true,
    snapshot.bindingFoundationSafe===true?'scope function definitions and principal key verified':'scope function definitions or principal key missing, changed, or unverified',!allowSetupMode);
  const bindingsValid=connectionsValid&&snapshot.bindingFoundationSafe===true&&bindings?.ok===true&&bindings.failed===0&&Number.isSafeInteger(bindings.checked)&&bindings.checked>0&&bindings.checked===connections.companies;
  add('tenant.company_principal_bindings',bindingsValid,
    bindingsValid?`verified ${bindings.checked} scoped company and tenant bindings`:'company principal binding or isolation was not verified',!allowSetupMode);
  const inventory=snapshot.companyInventory,attestation=snapshot.companyAttestation;
  const inventoryValid=connectionsValid&&inventory?.ok===true&&inventory.configured===connections.companies&&inventory.observed===connections.companies&&inventory.missing===0&&inventory.extra===0;
  const attestationValid=connectionsValid&&attestation?.ok===true&&Number.isSafeInteger(attestation.companyCount)&&attestation.companyCount===connections.companies;
  const invVerified = inventoryValid || attestationValid;
  const invDetail = !connectionsValid
    ? 'company connection identities are unsafe or unverified'
    : inventoryValid
      ? `unfiltered inventory matched ${snapshot.companyInventory.observed} companies`
      : attestationValid
        ? `v2 epoch+hash-chained attestation verified ${snapshot.companyAttestation.companyCount} companies under active RLS`
        : 'company inventory and v2 attestation are both unsafe or unverified';
  add('tenant.company_configuration', connectionsValid && invVerified, invDetail, !allowSetupMode);
  add('tenant.company_inventory_attestation', attestationValid,
    attestationValid
      ? `v2 attested ${snapshot.companyAttestation.companyCount} companies (seq=${snapshot.companyAttestation.sequenceNo}, anchorVerified=${snapshot.companyAttestation.anchorVerified === true}) at ${snapshot.companyAttestation.reconciledAt}`
      : (snapshot.companyAttestation?.reason || 'durable v2 company inventory attestation is missing or unverified'),
    !allowSetupMode);
  const anchorCheck = snapshot.anchorCheck;
  const anchorPassed = attestationValid
    && anchorCheck?.ok === true
    && anchorCheck?.mode === 'authenticated_adapter'
    && anchorCheck?.provenanceVerified === true;
  add('tenant.company_inventory_anchor',
    anchorPassed,
    anchorPassed
      ? `authenticated external anchor verified (source=${anchorCheck.source || 'verified'})`
      : (anchorCheck?.reason || 'authenticated external inventory anchor required (bare env hash, self-declared JSON, or missing adapter check cannot establish provenance)'),
    !allowSetupMode);

  const fkMeta = snapshot.fkTmfMeta;
  const isStrictInt = v => typeof v === 'number' && Number.isSafeInteger(v);
  const isBitFalse = v => v === false || v === 0;
  let fkCutoverComplete = false;
  let fkDetail = 'fkTmfMeta is missing or invalid (complete FK catalog metadata required)';
  if (fkMeta && typeof fkMeta === 'object' && !Array.isArray(fkMeta)) {
    const visible = fkMeta.catalogVisible === true;
    const disabled = isBitFalse(fkMeta.isDisabled);
    const trusted = isBitFalse(fkMeta.isNotTrusted);
    const noCascade = isStrictInt(fkMeta.deleteAction) && fkMeta.deleteAction === 0 && isStrictInt(fkMeta.updateAction) && fkMeta.updateAction === 0;
    const enforcedForReplication = isBitFalse(fkMeta.isNotForReplication);
    const unique = isStrictInt(fkMeta.count) && fkMeta.count === 1 && isStrictInt(fkMeta.colCount) && fkMeta.colCount === 1;
    const exactRef = fkMeta.targetSchema === 'dbo' && fkMeta.targetTable === 'inattend_tenants' && fkMeta.targetColumn === 'id';
    fkCutoverComplete = visible && unique && exactRef && disabled && trusted && noCascade && enforcedForReplication;
    fkDetail = fkCutoverComplete
      ? 'target=dbo.inattend_tenants(id) unique=true enabled=true trusted=true noCascade=true enforcedForReplication=true'
      : `target=${fkMeta.targetSchema || '?'}.${fkMeta.targetTable || 'missing'}(${fkMeta.targetColumn || '?'}) visible=${visible} count=${String(fkMeta.count)} colCount=${String(fkMeta.colCount)} enabled=${disabled} trusted=${trusted} noCascade=${noCascade} enforcedForReplication=${enforcedForReplication}`;
  }
  add(
    'flags.fk_tmf_tenant_target',
    fkCutoverComplete,
    fkDetail,
    !allowSetupMode,
  );

  if (!runtimePrincipal) {
    add(
      'runtime.principal_checked',
      allowSetupMode,
      allowSetupMode ? 'skipped (setup-only override)' : 'missing --check-runtime-grants <principal> (blocked)',
      !allowSetupMode,
    );
  } else {
    add(
      'runtime.principal_exists',
      snapshot.runtimePrincipalFound === true,
      snapshot.runtimePrincipalFound === true ? `${runtimePrincipal} exists` : `${runtimePrincipal} missing or not visible`,
    );
    add(
      'runtime.no_db_owner_transitive',
      !snapshot.runtimeIsDbOwner,
      `${runtimePrincipal} effective_db_owner=${snapshot.runtimeIsDbOwner ? 'YES' : 'NO'}`,
    );
    const delCount = Number(snapshot.runtimeEffectiveDeleteGrants ?? (snapshot.runtimeHasSchemaDelete ? 1 : 0));
    add(
      'runtime.no_effective_delete',
      delCount === 0 && !snapshot.runtimeHasSchemaDelete,
      `${runtimePrincipal} effective_delete_or_control_grants=${delCount}`,
    );
  }

  const blockers = checks.filter(c => c.blocking && !c.pass);
  return { ok: blockers.length === 0, blockers, checks };
}

export async function collectGoLiveSnapshot(q, { runtimePrincipal = '' } = {}) {
  const verRows = await q('SELECT version FROM schema_migrations ORDER BY version');
  const validVersionRows=Array.isArray(verRows)&&verRows.every(r=>Number.isSafeInteger(r?.version)&&r.version>0)
    && new Set(verRows.map(r=>r.version)).size===verRows.length;
  const appliedVersions = validVersionRows ? verRows.map(r=>r.version) : null;
  const maxVersion = appliedVersions?.reduce((max,v)=>Math.max(max,v),0) ?? 0;
  const has0068 = appliedVersions ? appliedVersions.includes(68) : null;

  const denyIn = DENIED_PUBLIC_TABLES.map(() => '?').join(',');
  const denyRows = await q(
    `SELECT OBJECT_NAME(p.major_id) AS tbl
     FROM sys.database_permissions p
     WHERE p.grantee_principal_id = DATABASE_PRINCIPAL_ID(N'public')
       AND p.state_desc = N'DENY'
       AND p.class_desc = N'OBJECT_OR_COLUMN'
       AND p.minor_id = 0
       AND OBJECT_SCHEMA_NAME(p.major_id) = N'dbo'
       AND p.permission_name IN (N'SELECT', N'INSERT', N'UPDATE', N'DELETE')
       AND OBJECT_NAME(p.major_id) IN (${denyIn})
     GROUP BY p.major_id
     HAVING COUNT(DISTINCT p.permission_name) = 4`,
    DENIED_PUBLIC_TABLES,
  );

  // Exact trigger name + exact parent table + enabled + signed by inattend_bc_cert thumbprint.
  const trigRows = await q(
    `SELECT
       COUNT(DISTINCT t.name) AS expected_triggers,
       COUNT(DISTINCT CASE
         WHEN t.is_disabled = 0
          AND c.name = N'inattend_bc_cert'
          AND OBJECT_SCHEMA_NAME(t.parent_id) = N'dbo'
          AND (
            (t.name = N'tr_inattend_companies_bc' AND OBJECT_NAME(t.parent_id) = N'companies') OR
            (t.name = N'tr_inattend_tenants_bc' AND OBJECT_NAME(t.parent_id) = N'inattend_tenants') OR
            (t.name = N'tr_inattend_setup_lock_bc' AND OBJECT_NAME(t.parent_id) = N'setup_lock') OR
            (t.name = N'tr_inattend_users_bc' AND OBJECT_NAME(t.parent_id) = N'users') OR
            (t.name = N'tr_inattend_role_assignments_bc' AND OBJECT_NAME(t.parent_id) = N'role_assignments')
          )
         THEN t.name ELSE NULL END) AS healthy_triggers
     FROM sys.triggers t
     LEFT JOIN sys.crypt_properties cp ON cp.major_id = t.object_id AND cp.class = 1 AND cp.crypt_type = N'SPVC'
     LEFT JOIN sys.certificates c ON c.thumbprint = cp.thumbprint
     WHERE t.name IN (
       N'tr_inattend_companies_bc',
       N'tr_inattend_tenants_bc',
       N'tr_inattend_setup_lock_bc',
       N'tr_inattend_users_bc',
       N'tr_inattend_role_assignments_bc'
     )`,
  );

  // Exact certificate identity per signed procedure (inattend_zdel_cert for 0092, inattend_cfgdel_cert for 0094).
  const procNames = SIGNED_RUNTIME_PROCS.map(p => p.name);
  const procIn = procNames.map(() => '?').join(',');
  const procRows = await q(
    `SELECT DISTINCT o.name AS proc_name, c.name AS cert_name
     FROM sys.objects o
     INNER JOIN sys.crypt_properties cp ON cp.major_id = o.object_id AND cp.class = 1 AND cp.crypt_type = N'SPVC'
     INNER JOIN sys.certificates c ON c.thumbprint = cp.thumbprint
     WHERE o.type = N'P' AND SCHEMA_NAME(o.schema_id) = N'dbo' AND o.name IN (${procIn})`,
    procNames,
  );
  const expectedCert = new Map(SIGNED_RUNTIME_PROCS.map(p => [p.name, p.cert]));
  const signedProcs = procRows.filter(r => expectedCert.get(r.proc_name) === r.cert_name).map(r => r.proc_name);
  const sessionCert=await q(`SELECT COUNT(*) AS cnt FROM sys.certificates
WHERE name=N'inattend_session_zdel_cert' AND pvt_key_encryption_type=N'NA'
 AND DATABASE_PRINCIPAL_ID(N'inattend_session_zdel_signer') IS NOT NULL
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'inattend_session_zdel_signer')
      AND p.state IN (N'G',N'W') AND p.class=1 AND p.major_id=OBJECT_ID(N'dbo.sessions') AND p.minor_id=0 AND p.permission_name IN (N'SELECT',N'DELETE'))=2
 AND NOT EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'inattend_session_zdel_signer')
      AND p.state IN (N'G',N'W') AND NOT (p.class=1 AND p.major_id=OBJECT_ID(N'dbo.sessions') AND p.minor_id=0 AND p.permission_name IN (N'SELECT',N'DELETE')))
 AND NOT EXISTS(SELECT 1 FROM sys.database_role_members WHERE member_principal_id=DATABASE_PRINCIPAL_ID(N'inattend_session_zdel_signer'))`);

  const flagMaintCert=await q(`SELECT COUNT(*) AS cnt FROM sys.certificates c
INNER JOIN sys.database_principals dp ON dp.type=N'C' AND dp.sid=c.sid AND dp.name=N'inattend_flag_maint_signer'
WHERE c.name=N'inattend_flag_maint_cert' AND c.pvt_key_encryption_type=N'NA'
 AND EXISTS(SELECT 1 FROM sys.crypt_properties cp WHERE cp.major_id=OBJECT_ID(N'dbo.inattend_lock_flag_tables',N'P') AND cp.class=1 AND cp.crypt_type = N'SPVC' AND cp.thumbprint=c.thumbprint)
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state IN (N'G',N'W') AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'SELECT'
      AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id) IN (N'companies',N'inattend_company_tenants',N'inattend_tenants',N'module_flag_audit',N'module_flag_cutover_checkpoints',N'module_flag_cutover_events',N'tenant_module_flags',N'tenant_module_flags_v2'))=8
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state IN (N'G',N'W') AND p.class=3 AND p.permission_name=N'VIEW DEFINITION' AND SCHEMA_NAME(p.major_id)=N'dbo')=1
 AND NOT EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state IN (N'G',N'W')
      AND NOT ((p.class=1 AND p.minor_id=0 AND p.permission_name=N'SELECT' AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id) IN (N'companies',N'inattend_company_tenants',N'inattend_tenants',N'module_flag_audit',N'module_flag_cutover_checkpoints',N'module_flag_cutover_events',N'tenant_module_flags',N'tenant_module_flags_v2'))
               OR (p.class=3 AND p.permission_name=N'VIEW DEFINITION' AND SCHEMA_NAME(p.major_id)=N'dbo')))
 AND LOWER(CONVERT(NVARCHAR(64), HASHBYTES('SHA2_256', OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_lock_flag_tables', N'P'))), 2)) = ?
 AND NOT EXISTS(SELECT 1 FROM sys.database_role_members WHERE member_principal_id=dp.principal_id)`, [EXPECTED_FLAG_MAINT_PROC_SHA256]);
  const rwCertRows=await q(`SELECT COUNT(*) AS cnt FROM sys.certificates c
INNER JOIN sys.database_principals dp ON dp.type=N'C' AND dp.sid=c.sid AND dp.name=N'inattend_flag_maint_rw_signer'
WHERE c.name=N'inattend_flag_maint_rw_cert' AND c.pvt_key_encryption_type=N'NA'
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state IN (N'G',N'W') AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'SELECT'
      AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id) IN (N'inattend_company_tenants',N'inattend_tenants',N'tenant_module_flags_v2',N'module_flag_cutover_checkpoints',N'module_flag_cutover_events'))=5
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state IN (N'G',N'W') AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'INSERT'
      AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id) IN (N'tenant_module_flags_v2',N'module_flag_cutover_checkpoints',N'module_flag_cutover_events'))=3
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state IN (N'G',N'W') AND p.class=3 AND p.permission_name=N'VIEW DEFINITION' AND SCHEMA_NAME(p.major_id)=N'dbo')=1
 AND NOT EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state IN (N'G',N'W')
      AND NOT ((p.class=1 AND p.minor_id=0 AND p.permission_name=N'SELECT' AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id) IN (N'inattend_company_tenants',N'inattend_tenants',N'tenant_module_flags_v2',N'module_flag_cutover_checkpoints',N'module_flag_cutover_events'))
               OR (p.class=1 AND p.minor_id=0 AND p.permission_name=N'INSERT' AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id) IN (N'tenant_module_flags_v2',N'module_flag_cutover_checkpoints',N'module_flag_cutover_events'))
               OR (p.class=3 AND p.permission_name=N'VIEW DEFINITION' AND SCHEMA_NAME(p.major_id)=N'dbo')))
 AND NOT EXISTS(SELECT 1 FROM sys.database_role_members WHERE member_principal_id=dp.principal_id)`);
  const rwProcIn = FLAG_MAINT_RW_PROCS.map(() => '?').join(',');
  const rwProcRows = await q(
    `SELECT o.name AS proc_name,
       LOWER(CONVERT(NVARCHAR(64), HASHBYTES('SHA2_256', OBJECT_DEFINITION(o.object_id)), 2)) AS def_sha256
     FROM sys.objects o
     INNER JOIN sys.crypt_properties cp ON cp.major_id = o.object_id AND cp.class = 1 AND cp.crypt_type = N'SPVC'
     INNER JOIN sys.certificates c ON c.thumbprint = cp.thumbprint
     WHERE o.type = N'P' AND SCHEMA_NAME(o.schema_id) = N'dbo' AND c.name = N'inattend_flag_maint_rw_cert'
       AND o.name IN (${rwProcIn})`,
    [...FLAG_MAINT_RW_PROCS],
  );
  const rwMatchCount = rwProcRows.filter(r => String(r.def_sha256 || '').toLowerCase() === EXPECTED_FLAG_MAINT_RW_PROC_SHA256[r.proc_name]).length;
  const flagMaintRwSignerSafe = Number(rwCertRows[0]?.cnt) === 1 && rwProcRows.length === FLAG_MAINT_RW_PROCS.length && rwMatchCount === FLAG_MAINT_RW_PROCS.length;
  const v2CertRows = await q(`SELECT COUNT(*) AS cnt FROM sys.certificates c
INNER JOIN sys.database_principals dp ON dp.type=N'C' AND dp.sid=c.sid AND dp.name=N'inattend_flag_maint_v2_signer'
WHERE c.name=N'inattend_flag_maint_v2_cert' AND c.pvt_key_encryption_type=N'NA'
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=3 AND p.permission_name=N'VIEW DEFINITION' AND SCHEMA_NAME(p.major_id)=N'dbo')=1
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'SELECT' AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id) IN (N'companies',N'inattend_company_tenants',N'inattend_tenants',N'module_flag_audit',N'tenant_module_flags',N'tenant_module_flags_v2',N'module_flag_cutover_checkpoints',N'module_flag_cutover_events'))=8
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'INSERT' AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id) IN (N'tenant_module_flags_v2',N'module_flag_cutover_checkpoints',N'module_flag_cutover_events',N'audit_events',N'tenant_module_flags',N'module_flag_audit'))=6
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'UPDATE' AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id)=N'tenant_module_flags')=1
 AND NOT EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'W')
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G')=16
 AND NOT EXISTS(SELECT 1 FROM sys.database_role_members WHERE member_principal_id=dp.principal_id)`);
  const v2ProcIn = FLAG_MAINT_V2_PROCS.map(() => '?').join(',');
  const v2ProcRows = await q(
    `SELECT o.name AS proc_name,
       LOWER(CONVERT(NVARCHAR(64), HASHBYTES('SHA2_256', OBJECT_DEFINITION(o.object_id)), 2)) AS def_sha256
     FROM sys.objects o
     INNER JOIN sys.crypt_properties cp ON cp.major_id = o.object_id AND cp.class = 1 AND cp.crypt_type = N'SPVC'
     INNER JOIN sys.certificates c ON c.thumbprint = cp.thumbprint
     WHERE o.type = N'P' AND SCHEMA_NAME(o.schema_id) = N'dbo' AND c.name = N'inattend_flag_maint_v2_cert'
       AND o.name IN (${v2ProcIn})`,
    [...FLAG_MAINT_V2_PROCS],
  );
  const v2MatchCount = v2ProcRows.filter(r => String(r.def_sha256 || '').toLowerCase() === EXPECTED_FLAG_MAINT_V2_PROC_SHA256[r.proc_name]).length;
  const legacyDenyIn = DENIED_LEGACY_0102_WRITE_PROCS.map(() => '?').join(',');
  const legacyDenyRows = await q(
    `SELECT OBJECT_NAME(p.major_id) AS proc_name
     FROM sys.database_permissions p
     WHERE p.grantee_principal_id = DATABASE_PRINCIPAL_ID(N'public')
       AND p.state_desc = N'DENY' AND p.class_desc = N'OBJECT_OR_COLUMN'
       AND p.permission_name = N'EXECUTE' AND OBJECT_SCHEMA_NAME(p.major_id) = N'dbo'
       AND OBJECT_NAME(p.major_id) IN (${legacyDenyIn})`,
    [...DENIED_LEGACY_0102_WRITE_PROCS],
  );
  const flagMaintV2SignerSafe = Number(v2CertRows[0]?.cnt) === 1
    && v2ProcRows.length === FLAG_MAINT_V2_PROCS.length
    && v2MatchCount === FLAG_MAINT_V2_PROCS.length
    && legacyDenyRows.length === DENIED_LEGACY_0102_WRITE_PROCS.length;
  const v3CertRows = await q(`SELECT COUNT(*) AS cnt FROM sys.certificates c
INNER JOIN sys.database_principals dp ON dp.type=N'C' AND dp.sid=c.sid AND dp.name=N'inattend_flag_maint_v3_signer'
WHERE c.name=N'inattend_flag_maint_v3_cert' AND c.pvt_key_encryption_type=N'NA'
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=3 AND p.permission_name=N'VIEW DEFINITION' AND SCHEMA_NAME(p.major_id)=N'dbo')=1
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'SELECT' AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id) IN (N'companies',N'inattend_company_tenants',N'inattend_tenants',N'module_flag_audit',N'tenant_module_flags',N'tenant_module_flags_v2',N'module_flag_cutover_checkpoints',N'module_flag_cutover_events'))=8
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'INSERT' AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id) IN (N'module_flag_cutover_events',N'tenant_module_flags',N'module_flag_audit'))=3
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'UPDATE' AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id)=N'tenant_module_flags')=1
 AND NOT EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'W')
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G')=13
 AND NOT EXISTS(SELECT 1 FROM sys.database_role_members WHERE member_principal_id=dp.principal_id)`);
  const v3ProcRows = await q(
    `SELECT o.name AS proc_name,
       LOWER(CONVERT(NVARCHAR(64), HASHBYTES('SHA2_256', OBJECT_DEFINITION(o.object_id)), 2)) AS def_sha256
     FROM sys.objects o
     INNER JOIN sys.crypt_properties cp ON cp.major_id = o.object_id AND cp.class = 1 AND cp.crypt_type = N'SPVC'
     INNER JOIN sys.certificates c ON c.thumbprint = cp.thumbprint
     WHERE o.type = N'P' AND SCHEMA_NAME(o.schema_id) = N'dbo' AND c.name = N'inattend_flag_maint_v3_cert'
       AND o.name = ?`,
    [FLAG_MAINT_V3_ROLLBACK_PROC],
  );
  const v3DenyRows = await q(
    `SELECT OBJECT_NAME(p.major_id) AS proc_name
     FROM sys.database_permissions p
     WHERE p.grantee_principal_id = DATABASE_PRINCIPAL_ID(N'public')
       AND p.state_desc = N'DENY' AND p.class_desc = N'OBJECT_OR_COLUMN'
       AND p.permission_name = N'EXECUTE' AND OBJECT_SCHEMA_NAME(p.major_id) = N'dbo'
       AND OBJECT_NAME(p.major_id) = ?`,
    [DENIED_LEGACY_0103_ROLLBACK_PROC],
  );
  const flagMaintV3SignerSafe = Number(v3CertRows[0]?.cnt) === 1
    && v3ProcRows.length === 1
    && String(v3ProcRows[0].def_sha256 || '').toLowerCase() === EXPECTED_FLAG_MAINT_V3_PROC_SHA256
    && v3DenyRows.length === 1;
  const v4CertRows = await q(`SELECT COUNT(*) AS cnt FROM sys.certificates c
INNER JOIN sys.database_principals dp ON dp.type=N'C' AND dp.sid=c.sid AND dp.name=N'inattend_flag_maint_v4_signer'
WHERE c.name=N'inattend_flag_maint_v4_cert' AND c.pvt_key_encryption_type=N'NA'
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=3 AND p.permission_name=N'VIEW DEFINITION' AND SCHEMA_NAME(p.major_id)=N'dbo')=1
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'SELECT' AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id) IN (N'companies',N'inattend_company_tenants',N'inattend_tenants',N'module_flag_audit',N'tenant_module_flags',N'tenant_module_flags_v2',N'module_flag_cutover_checkpoints',N'module_flag_cutover_events'))=8
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'INSERT' AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id) IN (N'module_flag_cutover_events',N'tenant_module_flags',N'module_flag_audit'))=3
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G' AND p.class=1 AND p.minor_id=0 AND p.permission_name=N'UPDATE' AND OBJECT_SCHEMA_NAME(p.major_id)=N'dbo' AND OBJECT_NAME(p.major_id)=N'tenant_module_flags')=1
 AND NOT EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'W')
 AND (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=dp.principal_id AND p.state=N'G')=13
 AND NOT EXISTS(SELECT 1 FROM sys.database_role_members WHERE member_principal_id=dp.principal_id)`);
  const v4ProcRows = await q(
    `SELECT o.name AS proc_name,
       LOWER(CONVERT(NVARCHAR(64), HASHBYTES('SHA2_256', OBJECT_DEFINITION(o.object_id)), 2)) AS def_sha256
     FROM sys.objects o
     INNER JOIN sys.crypt_properties cp ON cp.major_id = o.object_id AND cp.class = 1 AND cp.crypt_type = N'SPVC'
     INNER JOIN sys.certificates c ON c.thumbprint = cp.thumbprint
     WHERE o.type = N'P' AND SCHEMA_NAME(o.schema_id) = N'dbo' AND c.name = N'inattend_flag_maint_v4_cert'
       AND o.name = ?`,
    [FLAG_MAINT_V4_ROLLBACK_PROC],
  );
  const v4DenyRows = await q(
    `SELECT OBJECT_NAME(p.major_id) AS proc_name
     FROM sys.database_permissions p
     WHERE p.grantee_principal_id = DATABASE_PRINCIPAL_ID(N'public')
       AND p.state_desc = N'DENY' AND p.class_desc = N'OBJECT_OR_COLUMN'
       AND p.permission_name = N'EXECUTE' AND OBJECT_SCHEMA_NAME(p.major_id) = N'dbo'
       AND OBJECT_NAME(p.major_id) = ?`,
    [DENIED_LEGACY_0104_ROLLBACK_PROC],
  );
  const flagMaintV4SignerSafe = Number(v4CertRows[0]?.cnt) === 1
    && v4ProcRows.length === 1
    && String(v4ProcRows[0].def_sha256 || '').toLowerCase() === EXPECTED_FLAG_MAINT_V4_PROC_SHA256
    && v4DenyRows.length === 1;
  const flagMaintV6SignerSafe=await inspectFlagV6Signer(q);
  const flagCutoverV7SignerSafe=await inspectFlagV7Signer(q);
  const bindingFoundationSafe=await inspectMssqlBindingFoundation(q);
  const flagOperatorV8SignerSafe=await inspectFlagV8Signer(q);
  const flagCutoverV9SignerSafe=await inspectFlagV9Signer(q);
  const polIn = EXPECTED_RLS_POLICIES.map(() => '?').join(',');
  const polRows = await q(
    `SELECT name, is_enabled FROM sys.security_policies WHERE name IN (${polIn})`,
    EXPECTED_RLS_POLICIES,
  );

  const preauthNames = [...PREAUTH_DISCOVERY_TABLES];
  const preauthRows = await q(
    `SELECT DISTINCT t.name AS table_name, sp.predicate_definition
     FROM sys.tables t
     JOIN sys.schemas s ON s.schema_id = t.schema_id
     JOIN sys.security_predicates sp ON sp.target_object_id = t.object_id
     JOIN sys.security_policies p ON p.object_id = sp.object_id
     WHERE s.name = N'dbo' AND t.name IN (${preauthNames.map(() => '?').join(',')})
       AND p.is_enabled = 1 AND sp.predicate_type_desc = N'FILTER'`,
    preauthNames,
  );
  const scopeCoverage = await collectMssqlRlsCoverage(q);

  const fkVisRows = await q(
    `SELECT CASE WHEN OBJECT_ID(N'dbo.tenant_module_flags') IS NOT NULL AND HAS_PERMS_BY_NAME(N'dbo.tenant_module_flags', N'OBJECT', N'VIEW DEFINITION') = 1 THEN 1 ELSE 0 END AS vis`,
  );
  const fkCatalogVisible = fkVisRows[0]?.vis === 1 || fkVisRows[0]?.vis === true;
  const fkRows = fkCatalogVisible ? await q(
    `SELECT
       fk.name AS fk_name,
       OBJECT_SCHEMA_NAME(fk.referenced_object_id) AS target_schema,
       OBJECT_NAME(fk.referenced_object_id) AS target_tbl,
       rc.name AS target_col,
       fk.is_disabled,
       fk.is_not_trusted,
       fk.delete_referential_action,
       fk.update_referential_action,
       fk.is_not_for_replication,
       (SELECT COUNT(*) FROM sys.foreign_key_columns x WHERE x.constraint_object_id = fk.object_id) AS col_count
     FROM sys.foreign_keys fk
     INNER JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
     INNER JOIN sys.columns col ON col.object_id = fkc.parent_object_id AND col.column_id = fkc.parent_column_id
     INNER JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
     WHERE fk.parent_object_id = OBJECT_ID(N'dbo.tenant_module_flags')
       AND col.name = N'tenant_id'`,
  ) : [];
  const fkFirst = fkRows[0] || null;
  const fkTmfMeta = {
    catalogVisible: fkCatalogVisible,
    count: fkRows.length,
    colCount: fkFirst ? fkFirst.col_count : 0,
    targetSchema: fkFirst?.target_schema || null,
    targetTable: fkFirst?.target_tbl || null,
    targetColumn: fkFirst?.target_col || null,
    isDisabled: fkFirst ? fkFirst.is_disabled : null,
    isNotTrusted: fkFirst ? fkFirst.is_not_trusted : null,
    deleteAction: fkFirst ? fkFirst.delete_referential_action : null,
    updateAction: fkFirst ? fkFirst.update_referential_action : null,
    isNotForReplication: fkFirst ? fkFirst.is_not_for_replication : null,
  };

  let runtimeIsDbOwner = false;
  let runtimeEffectiveDeleteGrants = 0;
  let runtimePrincipalFound = false;
  if (runtimePrincipal) {
    const principalRows = await q(
      `SELECT COUNT(*) AS cnt FROM sys.database_principals WHERE name = ? AND type IN (N'S', N'U', N'G', N'E', N'X')`,
      [runtimePrincipal],
    );
    runtimePrincipalFound = Number(principalRows[0]?.cnt) === 1;
    // Recursive role closure catches transitive db_owner / db_datawriter / DELETE / CONTROL / ALTER grants.
    const ownerRows = await q(
      `;WITH MemberRoles AS (
         SELECT principal_id AS id FROM sys.database_principals WHERE name = ?
         UNION ALL
         SELECT DATABASE_PRINCIPAL_ID(N'public')
         UNION ALL
         SELECT rm.role_principal_id
         FROM sys.database_role_members rm
         INNER JOIN MemberRoles mr ON mr.id = rm.member_principal_id
       )
       SELECT COUNT(*) AS cnt
       FROM MemberRoles mr
       INNER JOIN sys.database_principals r ON r.principal_id = mr.id
       WHERE r.name IN (N'db_owner', N'db_datawriter', N'db_ddladmin', N'db_securityadmin')`,
      [runtimePrincipal],
    );
    runtimeIsDbOwner = Number(ownerRows[0]?.cnt || 0) > 0;

    const delRows = await q(
      `;WITH MemberRoles AS (
         SELECT principal_id AS id FROM sys.database_principals WHERE name = ?
         UNION ALL
         SELECT DATABASE_PRINCIPAL_ID(N'public')
         UNION ALL
         SELECT rm.role_principal_id
         FROM sys.database_role_members rm
         INNER JOIN MemberRoles mr ON mr.id = rm.member_principal_id
       )
       SELECT COUNT(*) AS cnt
       FROM sys.database_permissions p
       INNER JOIN MemberRoles mr ON mr.id = p.grantee_principal_id
       WHERE p.state_desc IN (N'GRANT', N'GRANT_WITH_GRANT_OPTION')
         AND p.permission_name IN (N'DELETE', N'CONTROL', N'ALTER')
         AND (
           p.class_desc = N'DATABASE'
           OR (p.class_desc = N'SCHEMA' AND SCHEMA_NAME(p.major_id) = N'dbo')
           OR (p.class_desc = N'OBJECT_OR_COLUMN' AND OBJECT_SCHEMA_NAME(p.major_id) = N'dbo')
         )`,
      [runtimePrincipal],
    );
    runtimeEffectiveDeleteGrants = Number(delRows[0]?.cnt || 0);
  }

  return {
    maxVersion,
    appliedVersions,
    has0068,
    deniedPublicTables: denyRows.map(r => r.tbl),
    healthyTriggers: Number(trigRows[0]?.healthy_triggers || 0),
    expectedTriggers: Number(trigRows[0]?.expected_triggers || 0),
    signedProcs,
    sessionSignerSafe:Number(sessionCert[0]?.cnt)===1,
    flagMaintSignerSafe:Number(flagMaintCert[0]?.cnt)===1,
    flagMaintRwSignerSafe,
    flagMaintV2SignerSafe,
    flagMaintV3SignerSafe,
    flagMaintV4SignerSafe,
    flagMaintV6SignerSafe,
    flagCutoverV7SignerSafe,
    bindingFoundationSafe,
    flagOperatorV8SignerSafe,
    flagCutoverV9SignerSafe,
    rlsPolicies: polRows,
    filteredPreauthTables: preauthRows.filter(r => isExpectedCompanyFilter(r.predicate_definition)).map(r => r.table_name),
    scopeCoverage,
    fkTmfTarget: fkRows[0]?.target_tbl || null,
    fkTmfMeta,
    runtimePrincipalFound,
    runtimeIsDbOwner,
    runtimeHasSchemaDelete: runtimeEffectiveDeleteGrants > 0,
    runtimeEffectiveDeleteGrants,
  };
}

export async function main({ anchorAdapter = null } = {}) {
  const args = process.argv.slice(2);
  const allowSetupMode = args.includes('--allow-rls-off-setup');
  const idx = args.indexOf('--check-runtime-grants');
  const runtimePrincipal = idx >= 0 ? (args[idx + 1] || '') : '';
  const url = process.env.INATTEND_MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!url || (process.env.DB_PROVIDER || 'mssql') !== 'mssql') {
    throw new Error('Set DB_PROVIDER=mssql and INATTEND_MIGRATION_DATABASE_URL.');
  }
  const { openDatabase } = await import('../server/database.js');
  const db = await openDatabase({ provider: 'mssql', url, schemaMode: 'verify' });
  let runtimeDb;
  try {
    const snap = await collectGoLiveSnapshot(db.query, { runtimePrincipal });
    snap.companyInventory=await inspectMssqlCompanyInventory(db.query,process.env.INATTEND_COMPANY_DB_URLS);
    const {default:mssql}=await import('mssql');
    snap.companyConnections=validateMssqlCompanyConnections({rawConfig:process.env.INATTEND_COMPANY_DB_URLS,baseUrl:process.env.DATABASE_URL,
      bootstrapUrl:process.env.INATTEND_BOOTSTRAP_DATABASE_URL,parseMssql:mssql.ConnectionPool.parseConnectionString.bind(mssql.ConnectionPool)});
    if(snap.companyConnections.ok){
      try{
        const mapping=parseCompanyConnectionConfig(process.env.INATTEND_COMPANY_DB_URLS);
        const targetRows=await db.query('SELECT @@SERVERNAME AS server_name, DB_NAME() AS database_name');
        const expectedTarget={serverName:targetRows[0]?.server_name||'',databaseName:targetRows[0]?.database_name||''};
        const evidence = await collectAnchorGateEvidence({ transaction: db.transaction, configuredCompanyIds: Object.keys(mapping),
          expectedTarget, adapter: anchorAdapter, rawJson: process.env.INATTEND_INVENTORY_ANCHOR_JSON || '',
          envHash: process.env.INATTEND_INVENTORY_ANCHOR_HASH || '' });
        snap.companyAttestation = evidence.companyAttestation;
        snap.anchorCheck = evidence.anchorCheck;
      }catch{snap.companyAttestation={ok:false,reason:'Company inventory attestation snapshot verification failed.'}}
    }
    if(snap.companyConnections.ok&&!allowSetupMode){
      snap.configuredRuntimePermissions=await inspectMssqlConfiguredPrincipals(db.query,process.env.INATTEND_COMPANY_DB_URLS,
        companyUrl=>openDatabase({provider:'mssql',url:companyUrl,schemaMode:'verify'}),mssql.ConnectionPool.parseConnectionString.bind(mssql.ConnectionPool));
      snap.companyBindings=await inspectMssqlCompanyBindings(process.env.INATTEND_COMPANY_DB_URLS,
        companyUrl=>openDatabase({provider:'mssql',url:companyUrl,schemaMode:'verify'}),mssql.ConnectionPool.parseConnectionString.bind(mssql.ConnectionPool));
    }
    if(process.env.INATTEND_RUNTIME_AUDIT_DATABASE_URL&&runtimePrincipal){
      try{
        runtimeDb=await openDatabase({provider:'mssql',url:process.env.INATTEND_RUNTIME_AUDIT_DATABASE_URL,schemaMode:'verify'});
        snap.effectivePermissions=await inspectMssqlEffectivePermissions(db.query,runtimeDb.query,runtimePrincipal);
      }catch{snap.effectivePermissions={ok:false,problems:['Runtime identity inspection failed.']}}
    }
    const res = evaluateGoLiveGate(snap, { runtimePrincipal, allowSetupMode });
    for (const c of res.checks) {
      const tag = c.pass ? 'PASS' : (c.blocking ? 'FAIL' : 'WARN');
      console.log(`[${tag}] ${c.id}: ${c.detail}`);
    }
    if (!res.ok) process.exitCode = 1;
  } finally {
    if(runtimeDb)await runtimeDb.close();
    await db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => {
    console.error(err.message);
    process.exit(1);
  });
}
