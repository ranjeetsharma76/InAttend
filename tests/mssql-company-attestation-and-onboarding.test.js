import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCompanyInventoryHash,
  computeAttestationV2Hash,
  attestAndReconcileMssqlCompanyInventory,
  verifyMssqlCompanyAttestation,
  applyHoldlockHints,
} from '../scripts/lib/mssql-company-attestation.mjs';
import { checkAttestationHealth } from '../scripts/lib/mssql-company-attestation-health.mjs';
import { parseAnchorEvidence, verifyAnchorAgainstAttestation, verifyAnchorWithAdapter } from '../scripts/lib/mssql-inventory-anchor.mjs';
import { onboardMssqlCompanyAtomic } from '../scripts/lib/mssql-company-onboarding.mjs';

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const T = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const BC = Buffer.from('01020304', 'hex'), INV = Buffer.from('05060708', 'hex');

test('applyHoldlockHints locks bare, AS, and unaliased FROM/JOIN tables, is idempotent, and rejects conflicting hints', () => {
  const joined = 'SELECT c2.entry_hash FROM dbo.inattend_company_inventory_chain_v2 c2 JOIN dbo.inattend_company_inventory_attestations a ON a.id = c2.attestation_id ORDER BY c2.sequence_no ASC';
  const locked = applyHoldlockHints(joined);
  assert.ok(locked.includes('FROM dbo.inattend_company_inventory_chain_v2 c2 WITH (HOLDLOCK)'));
  assert.ok(locked.includes('JOIN dbo.inattend_company_inventory_attestations a WITH (HOLDLOCK) ON a.id = c2.attestation_id'));
  assert.equal(applyHoldlockHints(locked), locked);

  const asAliased = 'SELECT 1 FROM dbo.inattend_company_inventory_chain  as  c JOIN dbo.inattend_company_inventory_attestations AS a ON a.id = c.attestation_id';
  const lockedAs = applyHoldlockHints(asAliased);
  assert.ok(lockedAs.includes('FROM dbo.inattend_company_inventory_chain  as  c WITH (HOLDLOCK)'));
  assert.ok(lockedAs.includes('JOIN dbo.inattend_company_inventory_attestations AS a WITH (HOLDLOCK) ON a.id = c.attestation_id'));
  assert.equal(applyHoldlockHints(lockedAs), lockedAs);

  const unaliased = 'SELECT 1 FROM dbo.inattend_company_inventory_chain JOIN dbo.inattend_company_inventory_attestations ON 1=1';
  const lockedUnaliased = applyHoldlockHints(unaliased);
  assert.ok(lockedUnaliased.includes('FROM dbo.inattend_company_inventory_chain WITH (HOLDLOCK)'));
  assert.ok(lockedUnaliased.includes('JOIN dbo.inattend_company_inventory_attestations WITH (HOLDLOCK) ON 1=1'));
  assert.equal(applyHoldlockHints(lockedUnaliased), lockedUnaliased);

  const serializable = 'SELECT 1 FROM dbo.inattend_bootstrap_counters WITH (SERIALIZABLE)';
  assert.equal(applyHoldlockHints(serializable), serializable);
  const existingHoldlock = 'SELECT 1 FROM dbo.inattend_bootstrap_counters bc WITH ( UPDLOCK , HOLDLOCK )';
  assert.equal(applyHoldlockHints(existingHoldlock), existingHoldlock);

  for (const bad of [
    'SELECT 1 FROM dbo.inattend_company_inventory_chain c WITH (NOLOCK)',
    'SELECT 1 FROM dbo.inattend_company_inventory_chain AS c WITH (READUNCOMMITTED)',
    'SELECT 1 FROM dbo.inattend_bootstrap_counters WITH (READPAST)',
    'SELECT 1 FROM dbo.inattend_bootstrap_counters WITH (ROWLOCK)',
  ]) {
    assert.throws(() => applyHoldlockHints(bad), /table hint/i);
  }
});

test('computeCompanyInventoryHash is canonical and rejects invalid or duplicate IDs', () => {
  assert.equal(computeCompanyInventoryHash([B, A.toUpperCase()]), computeCompanyInventoryHash([A, B]));
  assert.throws(() => computeCompanyInventoryHash(['not-a-uuid']), /invalid UUID/);
  assert.throws(() => computeCompanyInventoryHash([A, A.toUpperCase()]), /duplicate IDs/);
});

test('attestAndReconcileMssqlCompanyInventory writes v1+v2 chain with both certs and rejects unsafe epoch signer', async () => {
  const queries = [];
  const metaOk = { visible: 1, orig_login: 'ops', db_user: 'dbo', company_rls: 0, evidence_rls: 0, bc_thumb: BC, inv_thumb: INV, bc_signer_safe: 1, inv_signer_safe: 1, append_only_triggers: 4 };
  const tx = fn => fn(async (sql, args) => {
    queries.push({ sql, args });
    if (sql.includes('inv_signer_safe')) return [metaOk];
    if (sql.includes('FROM dbo.companies WITH')) return [{ id: A }, { id: B }];
    if (sql.includes('FROM dbo.inattend_bootstrap_counters WITH')) return [{ company_count: 1 }];
    if (sql.includes('FROM dbo.inattend_company_inventory_state WITH')) return [{ change_version: 2, company_count: 2 }];
    if (sql.includes('TOP (1) c.attestation_id')) return [];
    if (sql.includes('TOP (1) sequence_no')) return [];
    if (sql.startsWith('UPDATE dbo.inattend_bootstrap_counters')) return [{ affected: 1 }];
    return [];
  });
  const res = await attestAndReconcileMssqlCompanyInventory({ transaction: tx, reason: 'initial v2 attestation', now: new Date('2026-12-19T12:00:00.000Z') });
  assert.equal(res.formatVersion, 2);
  assert.equal(res.sequenceNo, 1);
  assert.equal(res.previousEntryHash,null);
  assert.ok(queries.some(q => q.sql.includes('inattend_company_inventory_chain_v2')));

  const badSignerTx = fn => fn(async () => [{ ...metaOk, inv_signer_safe: 0 }]);
  await assert.rejects(attestAndReconcileMssqlCompanyInventory({ transaction: badSignerTx, reason: 'bad signer' }), /minimal bc\/inv signer/);
});

test('verifyMssqlCompanyAttestation verifies v2 all-field hash, dual cert continuity, epoch, and external anchor', async () => {
  const nowMs = Date.parse('2026-12-19T12:00:00.000Z');
  const invHash = computeCompanyInventoryHash([A, B]);
  const e1 = {
    sequenceNo: 1, attestationId: 'att-1', companyCount: 2, counterBefore: 2, counterAfter: 2,
    changeVersion: 2, inventoryHash: invHash, actorName: 'ops / dbo', reason: 'baseline check',
    reconciledAt: '2026-12-19T11:00:00.000Z', bcThumbHex: '01020304', invThumbHex: '05060708', previousEntryHash: null,
  };
  const h1 = computeAttestationV2Hash(e1);
  const row1 = {
    id: 'att-1', company_count: 2, counter_before: 2, counter_after: 2, inventory_hash: invHash,
    actor_name: 'ops / dbo', reason: 'baseline check', trigger_cert_thumbprint: BC,
    reconciled_at: '2026-12-19T11:00:00.000Z', previous_attestation_id: null,
    format_version: 2, sequence_no: 1, change_version_at: 2, inv_cert_thumbprint: INV, previous_entry_hash: null, entry_hash: h1,
  };
  const makeQ = ({ rows = [row1], attCnt = 1, c2Cnt = 1, liveVer = 2, bc = BC, inv = INV, signerSafe = 1 } = {}) => async sql => {
    if (sql.includes('inv_signer_safe')) return [{ visible: 1, company_rls: 0, evidence_rls: 0, bc_thumb: bc, inv_thumb: inv, bc_signer_safe: 1, inv_signer_safe: signerSafe, append_only_triggers: 4 }];
    if (sql.includes('FROM dbo.inattend_company_inventory_chain_v2 c2')) return rows;
    if (sql.includes('FROM dbo.inattend_company_inventory_attestations')) return [{ cnt: attCnt }];
    if (sql.includes('FROM dbo.inattend_company_inventory_chain_v2')) return [{ cnt: c2Cnt }];
    if (sql.includes('FROM dbo.inattend_bootstrap_counters')) return [{ company_count: 2 }];
    if (sql.includes('FROM dbo.inattend_company_inventory_state')) return [{ change_version: liveVer, company_count: 2 }];
    return [];
  };

  const ok = await verifyMssqlCompanyAttestation(makeQ(), [A, B], { nowMs, expectedAnchorHash: h1 });
  assert.equal(ok.ok, true);
  assert.equal(ok.anchorVerified, true);
  assert.equal(ok.previousEntryHash,null);
  for(const badClock of [NaN,Infinity,null,'0',-1]) assert.equal((await verifyMssqlCompanyAttestation(makeQ(),[A,B],{nowMs:badClock})).ok,false);
  assert.equal((await verifyMssqlCompanyAttestation(makeQ(), [A, B], { nowMs, expectedAnchorHash: 'f'.repeat(64) })).ok, false);
  assert.equal((await verifyMssqlCompanyAttestation(makeQ({ rows: [{ ...row1, reason: 'tampered reason' }] }), [A, B], { nowMs })).ok, false);
  assert.equal((await verifyMssqlCompanyAttestation(makeQ({ rows: [{ ...row1, actor_name: 'attacker / dbo' }] }), [A, B], { nowMs })).ok, false);
  assert.equal((await verifyMssqlCompanyAttestation(makeQ({ inv: Buffer.from('deadbeef', 'hex') }), [A, B], { nowMs })).ok, false);
  assert.equal((await verifyMssqlCompanyAttestation(makeQ({ signerSafe: 0 }), [A, B], { nowMs })).ok, false);
  assert.equal((await verifyMssqlCompanyAttestation(makeQ({ liveVer: 4 }), [A, B], { nowMs })).ok, false);
  assert.equal((await verifyMssqlCompanyAttestation(makeQ({ c2Cnt: 0 }), [A, B], { nowMs })).ok, false);
});

test('onboardMssqlCompanyAtomic fails closed when server metadata visibility is unavailable', async () => {
  const tx = overrides => fn => fn(async () => {
    throw new Error('should use switch');
  });
  const makeTx = overrides => fn => fn(async sql => {
    if (sql.includes('active_policies')) return [{ visible: 1, active_policies: 0 }];
    if (sql.includes('FROM dbo.inattend_tenants')) return [{ id: T, status: 'Active' }];
    if (sql.includes("type IN (N'S'")) return [{ cnt: 1 }];
    if (sql.includes("IN (N'db_owner'")) return [{ cnt: 0 }];
    if (sql.includes("IN (N'DELETE'")) return [{ cnt: 0 }];
    if (sql.includes('VIEW ANY DEFINITION')) return [{ vis: overrides.srvVis }];
    if (sql.includes('server_role_members')) return [{ cnt: overrides.srvRole ?? 0 }];
    if (sql.includes('server_permissions')) return [{ cnt: overrides.srvPerm ?? 0 }];
    return [];
  });
  const args = { companyId: A, name: 'Acme', tenantId: T, principalName: 'run_a', approvedBy: 'ops-1' };
  await assert.rejects(onboardMssqlCompanyAtomic({ transaction: makeTx({ srvVis: 0 }), ...args }), /VIEW ANY DEFINITION/);
  await assert.rejects(onboardMssqlCompanyAtomic({ transaction: makeTx({ srvVis: null }), ...args }), /VIEW ANY DEFINITION/);
  await assert.rejects(onboardMssqlCompanyAtomic({ transaction: makeTx({ srvVis: 1, srvRole: 1 }), ...args }), /Server-level role/);
  await assert.rejects(onboardMssqlCompanyAtomic({ transaction: makeTx({ srvVis: 1, srvPerm: 1 }), ...args }), /Server-level permission/);
  assert.equal((await onboardMssqlCompanyAtomic({ transaction: makeTx({ srvVis: 1 }), ...args })).companyId, A);
  void tx;
});

test('checkAttestationHealth strictly rejects NULL, empty string, and unsafe bc_signer metadata', async () => {
  const base = { visible: 1, orig_login: 'ops', db_user: 'dbo', company_rls: 0, evidence_rls: 0, bc_thumb: BC, inv_thumb: INV, bc_signer_safe: 1, inv_signer_safe: 1, append_only_triggers: 4 };
  for (const patch of [
    { evidence_rls: null },
    { company_rls: null },
    { evidence_rls: '' },
    { company_rls: undefined },
    { inv_signer_safe: null },
    { bc_signer_safe: 0 },
    { append_only_triggers: null },
  ]) {
    await assert.rejects(checkAttestationHealth(async () => [{ ...base, ...patch }], { requireUnfiltered: true }));
  }
});

test('parseAnchorEvidence never claims provenanceVerified and verifyAnchorWithAdapter requires authenticated target-bound evidence', async () => {
  const nowMs = Date.parse('2026-12-19T12:00:00.000Z');
  const hash = 'a'.repeat(64);
  const target = { serverName: 'SRV-1', databaseName: 'inattend_prod' };
  const att = { ok: true, entryHash: hash, sequenceNo: 3, companyCount: 2, changeVersion: 5 };
  const record = { version: 1, entryHash: hash, sequenceNo: 3, companyCount: 2, changeVersion: 5, updatedAt: '2026-12-19T11:30:00.000Z', source: 's3-worm-audit', provenance: 'arn:aws:s3:::audit/anchor.json', target };
  const validJson = JSON.stringify(record);

  // Self-declared JSON never returns provenanceVerified: true
  const selfDecl = parseAnchorEvidence({ rawJson: validJson, nowMs });
  assert.equal(selfDecl.ok, true);
  assert.equal(selfDecl.provenanceVerified, false);
  assert.equal(verifyAnchorAgainstAttestation(selfDecl, att, { expectedTarget: target }).provenanceVerified, false);
  for(const mode of ['self_declared_record','env_hash_only','authenticated_adapter','unknown']){
    const forged={...selfDecl,mode,provenanceVerified:true};
    assert.equal(verifyAnchorAgainstAttestation(forged,att,{expectedTarget:target}).provenanceVerified,false);
  }
  // Stale & future-dated updatedAt rejected
  assert.equal(parseAnchorEvidence({ rawJson: JSON.stringify({ ...record, updatedAt: '2026-12-17T11:00:00.000Z' }), nowMs }).ok, false);
  assert.equal(parseAnchorEvidence({ rawJson: JSON.stringify({ ...record, updatedAt: '2026-12-20T11:00:00.000Z' }), nowMs }).ok, false);
  for(const badClock of [NaN,Infinity,null,'0',-1]) assert.equal(parseAnchorEvidence({rawJson:validJson,nowMs:badClock}).ok,false);
  // In-DB source and bare hash rejected / unverified
  assert.equal(parseAnchorEvidence({ rawJson: JSON.stringify({ ...record, source: 'mssql' }), nowMs }).ok, false);
  assert.equal(parseAnchorEvidence({ envHash: hash, nowMs }).provenanceVerified, false);
  assert.equal(parseAnchorEvidence({ nowMs }).ok, false);

  // Authenticated adapter succeeds ONLY with authenticated: true + matching target + matching fields
  const okAdapter = { fetchVerifiedAnchor: async () => ({ authenticated: true, record }) };
  const okRes = await verifyAnchorWithAdapter({ adapter: okAdapter, att, expectedTarget: target, nowMs });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.provenanceVerified, true);
  assert.equal((await verifyAnchorWithAdapter({adapter:okAdapter,att,nowMs})).ok,false);
  for(const bad of [{sequenceNo:'3'},{companyCount:null},{changeVersion:'5'},{entryHash:null}])
    assert.equal((await verifyAnchorWithAdapter({adapter:okAdapter,att:{...att,...bad},expectedTarget:target,nowMs})).ok,false);
  assert.equal((await verifyAnchorWithAdapter({adapter:okAdapter,att,expectedTarget:{serverName:'',databaseName:'inattend_prod'},nowMs})).ok,false);
  // Unauthenticated, wrong target, outage all fail closed
  assert.equal((await verifyAnchorWithAdapter({ adapter: { fetchVerifiedAnchor: async () => ({ authenticated: false, record }) }, att, expectedTarget: target, nowMs })).ok, false);
  assert.equal((await verifyAnchorWithAdapter({ adapter: okAdapter, att, expectedTarget: { serverName: 'OTHER', databaseName: 'inattend_prod' }, nowMs })).ok, false);
  assert.equal((await verifyAnchorWithAdapter({ adapter: { fetchVerifiedAnchor: async () => { throw new Error('store down'); } }, att, expectedTarget: target, nowMs })).ok, false);
});
