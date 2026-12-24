import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateGoLiveGate,
  collectGoLiveSnapshot,
  isExpectedCompanyFilter,
  DENIED_PUBLIC_TABLES,
  EXPECTED_RLS_POLICIES,
  SIGNED_RUNTIME_PROCS,
  REQUIRED_MIGRATION_VERSIONS,
} from '../scripts/mssql-go-live-gate.mjs';
import { PREAUTH_DISCOVERY_TABLES } from '../scripts/generate-mssql-rls-policy.mjs';

const cleanSnapshot = () => ({
  maxVersion: REQUIRED_MIGRATION_VERSIONS.at(-1),
  appliedVersions: [...REQUIRED_MIGRATION_VERSIONS],
  has0068: false,
  deniedPublicTables: [...DENIED_PUBLIC_TABLES],
  healthyTriggers: 5,
  expectedTriggers: 5,
  signedProcs: SIGNED_RUNTIME_PROCS.map(p => p.name),
  sessionSignerSafe: true,
  flagMaintSignerSafe: true,
  flagMaintRwSignerSafe: true,
  flagMaintV2SignerSafe: true,
  flagMaintV3SignerSafe: true,
  flagMaintV4SignerSafe: true,
  flagMaintV6SignerSafe: true,
  flagCutoverV7SignerSafe: true,
  flagOperatorV8SignerSafe: true,
  flagCutoverV9SignerSafe: true,
  bindingFoundationSafe: true,
  rlsPolicies: EXPECTED_RLS_POLICIES.map(name => ({ name, is_enabled: true })),
  filteredPreauthTables: [...PREAUTH_DISCOVERY_TABLES],
  scopeCoverage: { tableCount: 1, problems: [] },
  effectivePermissions: { ok: true, tablesChecked: 1 },
  companyInventory: { ok: true, configured: 1, observed: 1, missing: 0, extra: 0 },
  companyConnections: { ok: true, companies: 1 },
  companyAttestation: { ok: true, companyCount: 1, sequenceNo: 1, anchorVerified: true, reconciledAt: new Date().toISOString() },
  anchorCheck: { ok: true, mode: 'authenticated_adapter', provenanceVerified: true, source: 'test-adapter' },
  companyBindings: { ok: true, checked: 1, failed: 0 },
  configuredRuntimePermissions: { ok: true, checked: 1, failed: 0 },
  fkTmfTarget: 'inattend_tenants',
  fkTmfMeta: { catalogVisible: true, count: 1, colCount: 1, targetSchema: 'dbo', targetTable: 'inattend_tenants', targetColumn: 'id', isDisabled: 0, isNotTrusted: 0, deleteAction: 0, updateAction: 0, isNotForReplication: 0 },
  runtimePrincipalFound: true,
  runtimeIsDbOwner: false,
  runtimeHasSchemaDelete: false,
  runtimeEffectiveDeleteGrants: 0,
});

test('production gate blocks missing or unsafe 0109 signer evidence',()=>{
 for(const value of [undefined,false,0,'1']){
  const snapshot=cleanSnapshot();snapshot.flagCutoverV7SignerSafe=value;
  assert.ok(evaluateGoLiveGate(snapshot,{runtimePrincipal:'runtime'}).blockers.some(c=>c.id==='procs.flag_cutover_v7_signer'));
 }
});

test('production gate blocks missing or unsafe 0110 signer evidence',()=>{
 for(const value of [undefined,false,0,'1']){
  const snapshot=cleanSnapshot();snapshot.flagOperatorV8SignerSafe=value;
  assert.ok(evaluateGoLiveGate(snapshot,{runtimePrincipal:'runtime'}).blockers.some(c=>c.id==='procs.flag_operator_v8_signer'));
 }
});

test('production gate blocks missing or unsafe 0111 signer evidence',()=>{
 for(const value of [undefined,false,0,'1']){
  const snapshot=cleanSnapshot();snapshot.flagCutoverV9SignerSafe=value;
  assert.ok(evaluateGoLiveGate(snapshot,{runtimePrincipal:'runtime'}).blockers.some(c=>c.id==='procs.flag_cutover_v9_signer'));
 }
});

test('company bindings cannot pass without the checked principal key and scope functions',()=>{
 for(const value of [undefined,null,false,0,'1']){
  const snapshot=cleanSnapshot();snapshot.bindingFoundationSafe=value;
  const blockers=evaluateGoLiveGate(snapshot,{runtimePrincipal:'runtime'}).blockers;
  assert.ok(blockers.some(c=>c.id==='tenant.binding_foundation'));
  assert.ok(blockers.some(c=>c.id==='tenant.company_principal_bindings'));
 }
});

test('company configuration requires matching, complete evidence counts',()=>{
 for(const patch of [{companies:0},{companies:'1'},{companies:2},{companies:null}]){
  const s=cleanSnapshot();s.companyConnections={...s.companyConnections,...patch};
  const result=evaluateGoLiveGate(s,{runtimePrincipal:'runtime'});
  for(const id of ['tenant.company_configuration','tenant.company_principal_bindings','runtime.company_principal_permissions'])
   assert.ok(result.blockers.some(c=>c.id===id),id);
 }
 for(const patch of [{checked:0},{checked:2},{checked:'1'},{failed:1},{failed:null}]){
  const s=cleanSnapshot();s.configuredRuntimePermissions={...s.configuredRuntimePermissions,...patch};
  assert.ok(evaluateGoLiveGate(s,{runtimePrincipal:'runtime'}).blockers.some(c=>c.id==='runtime.company_principal_permissions'));
 }
 for(const patch of [{companyCount:0},{companyCount:2},{companyCount:'1'},{companyCount:null}]){
  const s=cleanSnapshot();s.companyInventory={ok:false};s.companyAttestation={...s.companyAttestation,...patch};
  const result=evaluateGoLiveGate(s,{runtimePrincipal:'runtime'});
  for(const id of ['tenant.company_configuration','tenant.company_inventory_attestation','tenant.company_inventory_anchor'])
   assert.ok(result.blockers.some(c=>c.id===id),id);
 }
 for(const patch of [{configured:0},{observed:2},{missing:1},{extra:1},{missing:null}]){
  const s=cleanSnapshot();s.companyAttestation={ok:false};s.companyInventory={...s.companyInventory,...patch};
  assert.ok(evaluateGoLiveGate(s,{runtimePrincipal:'runtime'}).blockers.some(c=>c.id==='tenant.company_configuration'));
 }
});

test('migration ledger rejects coercion, duplicates, and applied or unverified 0068',()=>{
 for(const value of [null,String(REQUIRED_MIGRATION_VERSIONS.at(-1)),true,135.5,REQUIRED_MIGRATION_VERSIONS.at(-1)+1,Number.NaN]){
  const s=cleanSnapshot();s.maxVersion=value;
  assert.ok(evaluateGoLiveGate(s,{runtimePrincipal:'runtime'}).blockers.some(c=>c.id==='migrations.version'));
 }
 for(const value of [null,'68',true,68,109]){
  const s=cleanSnapshot();s.appliedVersions=[...s.appliedVersions,value];
  assert.ok(evaluateGoLiveGate(s,{runtimePrincipal:'runtime'}).blockers.some(c=>['migrations.required_set','migrations.0068_deferred'].includes(c.id)));
 }
 for(const value of [undefined,null,0,'false',true]){
  const s=cleanSnapshot();s.has0068=value;
  assert.ok(evaluateGoLiveGate(s,{runtimePrincipal:'runtime'}).blockers.some(c=>c.id==='migrations.0068_deferred'));
 }
});

test('snapshot collection preserves invalid migration metadata as unverified',async()=>{
 for(const versions of [[{version:109},{version:'68'}],[{version:109},{version:null}],[{version:109},{version:109}]]){
  const snap=await collectGoLiveSnapshot(async sql=>sql.includes('FROM schema_migrations')?versions:[],{runtimePrincipal:'missing'});
  assert.equal(snap.appliedVersions,null);assert.equal(snap.has0068,null);assert.equal(snap.maxVersion,0);
  const blockers=evaluateGoLiveGate(snap,{runtimePrincipal:'missing'}).blockers;
  assert.ok(blockers.some(c=>c.id==='migrations.required_set'));
  assert.ok(blockers.some(c=>c.id==='migrations.0068_deferred'));
 }
});

test('production gate blocks missing, legacy, disabled, untrusted, invisible, or ambiguous fk_tmf_tenant metadata', () => {
  // Omitted fkTmfMeta MUST fail closed even if legacy fkTmfTarget says inattend_tenants.
  const omitted = cleanSnapshot();
  delete omitted.fkTmfMeta;
  const omittedRes = evaluateGoLiveGate(omitted, { runtimePrincipal: 'runLogin' });
  assert.equal(omittedRes.ok, false);
  assert.ok(omittedRes.blockers.some(c => c.id === 'flags.fk_tmf_tenant_target'));
  assert.equal(evaluateGoLiveGate(omitted, { allowSetupMode: true }).ok, true);

  const goodMeta = { catalogVisible: true, count: 1, colCount: 1, targetSchema: 'dbo', targetTable: 'inattend_tenants', targetColumn: 'id', isDisabled: 0, isNotTrusted: 0, deleteAction: 0, updateAction: 0, isNotForReplication: 0 };
  const okSnap = cleanSnapshot();
  okSnap.fkTmfMeta = goodMeta;
  assert.equal(evaluateGoLiveGate(okSnap, { runtimePrincipal: 'runLogin' }).checks.find(c => c.id === 'flags.fk_tmf_tenant_target').pass, true);
  const badMetas = [
    null,
    [],
    { ...goodMeta, catalogVisible: undefined },
    { ...goodMeta, catalogVisible: null },
    { ...goodMeta, catalogVisible: 0 },
    { ...goodMeta, catalogVisible: 1 },
    { ...goodMeta, catalogVisible: 'true' },
    { ...goodMeta, catalogVisible: '1' },
    { ...goodMeta, catalogVisible: false },
    { ...goodMeta, count: 0 },
    { ...goodMeta, count: 2 },
    { ...goodMeta, count: '1' },
    { ...goodMeta, colCount: 2 },
    { ...goodMeta, targetSchema: 'other' },
    { ...goodMeta, targetTable: 'companies' },
    { ...goodMeta, targetColumn: 'code' },
    { ...goodMeta, isDisabled: 1 },
    { ...goodMeta, isNotTrusted: 1 },
    { ...goodMeta, isDisabled: null },
    { ...goodMeta, isDisabled: '0' },
    { ...goodMeta, isNotTrusted: '0' },
    { ...goodMeta, isNotTrusted: null },
    ...['deleteAction','updateAction','isNotForReplication'].flatMap(key=>[1,2,3,null,undefined,'0'].map(value=>({...goodMeta,[key]:value}))),
  ];
  for (const fkTmfMeta of badMetas) {
    const snap = cleanSnapshot();
    snap.fkTmfMeta = fkTmfMeta;
    const res = evaluateGoLiveGate(snap, { runtimePrincipal: 'runLogin' });
    assert.equal(res.ok, false);
    assert.ok(res.blockers.some(c => c.id === 'flags.fk_tmf_tenant_target'));
    assert.equal(evaluateGoLiveGate(snap, { allowSetupMode: true }).ok, true);
  }
});

test('production gate blocks missing or unsafe 0108 signer and procedure guards', () => {
  for (const flagMaintV6SignerSafe of [undefined, false, 0, '1']) {
    const snap=cleanSnapshot(); snap.flagMaintV6SignerSafe=flagMaintV6SignerSafe;
    assert.ok(evaluateGoLiveGate(snap,{runtimePrincipal:'runLogin'}).blockers.some(c=>c.id==='procs.flag_maint_v6_signer'));
  }
});

test('production gate blocks missing or unsafe 0105 exact rollback signer or legacy 0104 DENY guard', () => {
  for (const flagMaintV4SignerSafe of [undefined, false, 0, '1']) {
    const snap = cleanSnapshot();
    snap.flagMaintV4SignerSafe = flagMaintV4SignerSafe;
    const res = evaluateGoLiveGate(snap, { runtimePrincipal: 'runLogin' });
    assert.equal(res.ok, false);
    assert.ok(res.blockers.some(c => c.id === 'procs.flag_maint_v4_signer'));
  }
});

test('production gate blocks missing or unsafe 0104 rollback signer or legacy 0103 DENY guard', () => {
  for (const flagMaintV3SignerSafe of [undefined, false, 0, '1']) {
    const snap = cleanSnapshot();
    snap.flagMaintV3SignerSafe = flagMaintV3SignerSafe;
    const res = evaluateGoLiveGate(snap, { runtimePrincipal: 'runLogin' });
    assert.equal(res.ok, false);
    assert.ok(res.blockers.some(c => c.id === 'procs.flag_maint_v3_signer'));
  }
});

test('production gate blocks missing or unsafe 0103 boundary signer or legacy DENY guards', () => {
  for (const flagMaintV2SignerSafe of [undefined, false, 0, '1']) {
    const snap = cleanSnapshot();
    snap.flagMaintV2SignerSafe = flagMaintV2SignerSafe;
    const res = evaluateGoLiveGate(snap, { runtimePrincipal: 'runLogin' });
    assert.equal(res.ok, false);
    assert.ok(res.blockers.some(c => c.id === 'procs.flag_maint_v2_signer'));
  }
});

test('production gate blocks missing or unsafe flag maintenance R/W signer', () => {
  for (const flagMaintRwSignerSafe of [undefined, false, 0, '1']) {
    const snap = cleanSnapshot();
    snap.flagMaintRwSignerSafe = flagMaintRwSignerSafe;
    const res = evaluateGoLiveGate(snap, { runtimePrincipal: 'runLogin' });
    assert.equal(res.ok, false);
    assert.ok(res.blockers.some(c => c.id === 'procs.flag_maint_rw_signer'));
  }
});

test('production gate blocks missing or unsafe flag maintenance signer', () => {
  for (const flagMaintSignerSafe of [undefined, false, 0, '1']) {
    const snap = cleanSnapshot();
    snap.flagMaintSignerSafe = flagMaintSignerSafe;
    const res = evaluateGoLiveGate(snap, { runtimePrincipal: 'runLogin' });
    assert.equal(res.ok, false);
    assert.ok(res.blockers.some(c => c.id === 'procs.flag_maint_signer'));
  }
});

test('production gate requires verified external inventory anchor hash', () => {
  const unanchored = cleanSnapshot();
  delete unanchored.anchorCheck;
  unanchored.companyAttestation = { ok: true, companyCount: 1, sequenceNo: 1, anchorVerified: false, reconciledAt: new Date().toISOString() };
  const res = evaluateGoLiveGate(unanchored, { runtimePrincipal: 'runLogin' });
  assert.equal(res.ok, false);
  assert.ok(res.blockers.some(c => c.id === 'tenant.company_inventory_anchor'));
  // Self-declared JSON or bare env hash (ok: true, provenanceVerified: false) MUST still fail closed!
  const selfDeclared = cleanSnapshot();
  selfDeclared.anchorCheck = { ok: true, mode: 'self_declared_record', provenanceVerified: false };
  const sdRes = evaluateGoLiveGate(selfDeclared, { runtimePrincipal: 'runLogin' });
  assert.equal(sdRes.ok, false);
  assert.ok(sdRes.blockers.some(c => c.id === 'tenant.company_inventory_anchor'));
  for(const mode of ['env_hash_only','self_declared_record','unknown',undefined]){
    const forged=cleanSnapshot();forged.anchorCheck={ok:true,mode,provenanceVerified:true};
    assert.ok(evaluateGoLiveGate(forged,{runtimePrincipal:'runLogin'}).blockers.some(c=>c.id==='tenant.company_inventory_anchor'));
  }
  // Missing anchorCheck MUST fail closed even if companyAttestation.anchorVerified is true
  const missingAnchorCheck = cleanSnapshot();
  delete missingAnchorCheck.anchorCheck;
  const macRes = evaluateGoLiveGate(missingAnchorCheck, { runtimePrincipal: 'runLogin' });
  assert.equal(macRes.ok, false);
  assert.ok(macRes.blockers.some(c => c.id === 'tenant.company_inventory_anchor'));
  assert.equal(evaluateGoLiveGate(unanchored, { allowSetupMode: true }).ok, true);
});

test('production gate requires durable company inventory attestation', () => {
  for (const companyAttestation of [undefined, { ok: false, reason: 'stale' }]) {
    const snap = cleanSnapshot();
    snap.companyAttestation = companyAttestation;
    const res = evaluateGoLiveGate(snap, { runtimePrincipal: 'runLogin' });
    assert.ok(res.blockers.some(c => c.id === 'tenant.company_inventory_attestation'));
  }
  // Under active company RLS, unfiltered companyInventory is blocked; v2 attestation satisfies completeness.
  const rlsActive = cleanSnapshot();
  rlsActive.companyInventory = { ok: false, reason: 'Unfiltered company inventory access cannot be verified.' };
  assert.equal(evaluateGoLiveGate(rlsActive, { runtimePrincipal: 'runLogin' }).checks.find(c => c.id === 'tenant.company_configuration').pass, true);
  // Both failing must stay blocked.
  rlsActive.companyAttestation = { ok: false, reason: 'stale' };
  const bothFail = evaluateGoLiveGate(rlsActive, { runtimePrincipal: 'runLogin' });
  assert.ok(bothFail.blockers.some(c => c.id === 'tenant.company_configuration'));
  assert.ok(bothFail.blockers.some(c => c.id === 'tenant.company_inventory_attestation'));
  const snap = cleanSnapshot();
  delete snap.companyAttestation;
  assert.equal(evaluateGoLiveGate(snap, { allowSetupMode: true }).ok, true);
});

test('production gate requires verified bindings for every configured company',()=>{
 for(const binding of [undefined,{ok:false,checked:1,failed:0},{ok:true,checked:0,failed:0},{ok:true,checked:2,failed:0},{ok:true,checked:1,failed:1}]){
  const snap=cleanSnapshot();snap.companyBindings=binding;
  assert.ok(evaluateGoLiveGate(snap,{runtimePrincipal:'runLogin'}).blockers.some(c=>c.id==='tenant.company_principal_bindings'));
 }
});

test('production gate requires actual runtime permissions and company inventory evidence', () => {
  const snap=cleanSnapshot();delete snap.effectivePermissions;delete snap.companyInventory;delete snap.companyAttestation;
  const res=evaluateGoLiveGate(snap,{runtimePrincipal:'runLogin'});
  assert.ok(res.blockers.some(c=>c.id==='runtime.effective_permissions'));
  assert.ok(res.blockers.some(c=>c.id==='tenant.company_configuration'));
  delete snap.configuredRuntimePermissions;
  assert.ok(evaluateGoLiveGate(snap,{runtimePrincipal:'runLogin'}).blockers.some(c=>c.id==='runtime.company_principal_permissions'));
  assert.equal(evaluateGoLiveGate(snap,{allowSetupMode:true}).ok,true);
});

test('production gate rejects missing or incomplete table coverage', () => {
  for (const scopeCoverage of [undefined, { tableCount: 0, problems: [] }, { tableCount: 2, problems: ['sessions: FILTER'] }]) {
    const snap = cleanSnapshot();
    snap.scopeCoverage = scopeCoverage;
    assert.ok(evaluateGoLiveGate(snap, { runtimePrincipal: 'runLogin' }).blockers.some(c => c.id === 'rls.scoped_table_coverage'));
  }
});

test('pre-auth filter must use the expected company predicate', () => {
  assert.equal(isExpectedCompanyFilter('[dbo].[inattend_company_scope_authorized]([company_id])'), true);
  assert.equal(isExpectedCompanyFilter('([dbo].[inattend_company_scope_authorized]([company_id]))'), true);
  assert.equal(isExpectedCompanyFilter('dbo.allow_everyone(company_id)'), false);
  assert.equal(isExpectedCompanyFilter(null), false);
});

test('snapshot rejects arbitrary enabled filter predicates', async () => {
  const snapshot = await collectGoLiveSnapshot(async sql => {
    if (sql.includes('sys.security_predicates')) return [
      { table_name: 'users', predicate_definition: 'dbo.allow_everyone(company_id)' },
      { table_name: 'employees', predicate_definition: '([dbo].[inattend_company_scope_authorized]([company_id]))' },
    ];
    return [];
  });
  assert.deepEqual(snapshot.filteredPreauthTables, ['employees']);
});

test('production gate rejects missing pre-auth read filters even when all policies are enabled', () => {
  const snap = cleanSnapshot();
  snap.filteredPreauthTables = snap.filteredPreauthTables.slice(1);
  const res = evaluateGoLiveGate(snap, { runtimePrincipal: 'runLogin' });
  assert.ok(res.blockers.some(c => c.id === 'rls.preauth_read_filters'));
  assert.equal(evaluateGoLiveGate(snap, { allowSetupMode: true }).ok, true);
});

test('production gate rejects an absent or invisible runtime principal', () => {
  for (const found of [false, undefined]) {
    const snap = cleanSnapshot();
    snap.runtimePrincipalFound = found;
    const res = evaluateGoLiveGate(snap, { runtimePrincipal: 'missingLogin' });
    assert.ok(res.blockers.some(c => c.id === 'runtime.principal_exists'));
  }
});

test('REQUIRED_MIGRATION_VERSIONS matches real exported migrations list without drift and excludes 0068', async () => {
  const { migrations } = await import('../server/database.js');
  const registered = migrations.map(m => m.version).sort((a, b) => a - b);
  assert.deepEqual([...REQUIRED_MIGRATION_VERSIONS], registered);
  assert.equal(registered.includes(68), false);
  assert.equal(REQUIRED_MIGRATION_VERSIONS.includes(68), false);
});

test('production gate rejects missing intermediate migrations even when maxVersion >= 101', () => {
  const missingOne = cleanSnapshot();
  missingOne.appliedVersions = REQUIRED_MIGRATION_VERSIONS.filter(v => v !== 96 && v !== 100);
  const res1 = evaluateGoLiveGate(missingOne, { runtimePrincipal: 'runLogin' });
  assert.equal(res1.ok, false);
  const chk1 = res1.blockers.find(c => c.id === 'migrations.required_set');
  assert.ok(chk1);
  assert.match(chk1.detail, /96, 100/);

  const omitted = cleanSnapshot();
  delete omitted.appliedVersions;
  const res2 = evaluateGoLiveGate(omitted, { runtimePrincipal: 'runLogin' });
  assert.equal(res2.ok, false);
  assert.ok(res2.blockers.some(c => c.id === 'migrations.required_set'));
});

test('snapshot queries require four object-level dbo denials and exact signature type', async () => {
  const queries = [];
  const q = async (sql) => {
    queries.push(sql);
    if (sql.includes('FROM schema_migrations')) return [{ version: 95 }, { version: 101 }];
    if (sql.includes('sys.database_principals WHERE name')) return [];
    return [];
  };
  const snap = await collectGoLiveSnapshot(q, { runtimePrincipal: 'missingLogin' });
  assert.equal(snap.runtimePrincipalFound, false);
  assert.equal(snap.maxVersion, 101);
  assert.deepEqual(snap.appliedVersions, [95, 101]);
  assert.equal(snap.has0068, false);
  const deny = queries.find(s => s.includes('p.state_desc = N\'DENY\''));
  assert.match(deny, /COUNT\(DISTINCT p\.permission_name\) = 4/);
  assert.match(deny, /p\.minor_id = 0/);
  assert.match(deny, /OBJECT_SCHEMA_NAME\(p\.major_id\) = N'dbo'/);
  const signed = queries.filter(s => s.includes('sys.crypt_properties'));
  assert.equal(signed.length, 11);
  for (const sql of signed) assert.match(sql, /cp\.crypt_type = N'SPVC'/);
  assert.match(signed[2], /HASHBYTES\('SHA2_256', OBJECT_DEFINITION/);
  assert.match(signed[0], /OBJECT_SCHEMA_NAME\(t\.parent_id\) = N'dbo'/);
});

test('mssql go-live gate blocks until rollback snapshot integrity is remediated', () => {
  const res = evaluateGoLiveGate(cleanSnapshot(), { runtimePrincipal: 'runLogin' });
  assert.equal(res.ok, false);
  assert.ok(res.blockers.some(c => c.id === 'flags.rollback_snapshot_integrity'));
});

test('mssql go-live gate fails closed by default when RLS is OFF or runtime principal omitted', () => {
  const snap = cleanSnapshot();
  snap.rlsPolicies = snap.rlsPolicies.map(p => ({ ...p, is_enabled: false }));
  const res = evaluateGoLiveGate(snap);
  assert.equal(res.ok, false);
  const ids = res.blockers.map(b => b.id);
  assert.ok(ids.includes('rls.policies_enabled'));
  assert.ok(ids.includes('runtime.principal_checked'));
  assert.ok(evaluateGoLiveGate(snap, { runtimePrincipal: 'runLogin', requireRlsOn: false }).blockers.some(c => c.id === 'rls.policies_enabled'));
  snap.rlsPolicies = snap.rlsPolicies.map(p => ({ ...p, is_enabled: '0' }));
  assert.ok(evaluateGoLiveGate(snap, { runtimePrincipal: 'runLogin' }).blockers.some(c => c.id === 'rls.policies_enabled'));
});

test('mssql go-live gate allows RLS OFF only with explicit allowSetupMode override', () => {
  const snap = cleanSnapshot();
  snap.rlsPolicies = snap.rlsPolicies.map(p => ({ ...p, is_enabled: false }));
  const res = evaluateGoLiveGate(snap, { allowSetupMode: true });
  assert.equal(res.ok, true);
});

test('mssql go-live gate blocks on missing denies, unsigned/wrong-cert procs, transitive db_owner, or effective DELETE', () => {
  const bad = cleanSnapshot();
  bad.deniedPublicTables = bad.deniedPublicTables.slice(1);
  bad.signedProcs = bad.signedProcs.slice(1);
  bad.sessionSignerSafe = false;
  bad.healthyTriggers = 4;
  bad.runtimeIsDbOwner = true;
  bad.runtimeEffectiveDeleteGrants = 2;
  const res = evaluateGoLiveGate(bad, { runtimePrincipal: 'runLogin' });
  assert.equal(res.ok, false);
  const ids = res.blockers.map(b => b.id);
  assert.ok(ids.includes('security.public_denies'));
  assert.ok(ids.includes('bootstrap.0085_counters'));
  assert.ok(ids.includes('procs.signed_runtime'));
  assert.ok(ids.includes('procs.session_signer'));
  assert.ok(ids.includes('runtime.no_db_owner_transitive'));
  assert.ok(ids.includes('runtime.no_effective_delete'));
});
