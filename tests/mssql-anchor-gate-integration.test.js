import test from 'node:test';
import assert from 'node:assert/strict';
import { collectAnchorGateEvidence } from '../scripts/lib/mssql-anchor-gate-integration.mjs';

const target = { serverName:'test-server', databaseName:'test-db' };
const entryHash = 'a'.repeat(64);
const attestation = { ok:true, entryHash, sequenceNo:1, companyCount:2, changeVersion:3 };
const record = { version:1, entryHash, sequenceNo:1, companyCount:2, changeVersion:3,
  updatedAt:new Date().toISOString(), target, source:'fixture-store', provenance:'fixture' };
const snapshot = async () => attestation;

test('injected anchor is checked against the coherent attestation and target', async () => {
  const adapter = { fetchVerifiedAnchor:async()=>({ authenticated:true, record }) };
  const evidence = await collectAnchorGateEvidence({ expectedTarget:target, adapter, verifySnapshot:snapshot });
  assert.equal(evidence.anchorCheck.provenanceVerified,true);
  assert.equal(evidence.companyAttestation.anchorVerified,true);
  const wrongTarget = await collectAnchorGateEvidence({ expectedTarget:{...target,databaseName:'other'}, adapter, verifySnapshot:snapshot });
  assert.equal(wrongTarget.anchorCheck.ok,false);
  assert.equal(wrongTarget.companyAttestation.anchorVerified,false);
});

test('missing, failing, and mismatched adapters cannot fall back to caller-provided evidence', async () => {
  const rawJson = JSON.stringify(record);
  for (const adapter of [null, {fetchVerifiedAnchor:async()=>{throw new Error('offline')}},
    {fetchVerifiedAnchor:async()=>({authenticated:true,record:{...record,entryHash:'b'.repeat(64)}})}]) {
    const evidence = await collectAnchorGateEvidence({ expectedTarget:target, adapter, rawJson, verifySnapshot:snapshot });
    assert.notEqual(evidence.anchorCheck.provenanceVerified,true);
    assert.equal(evidence.companyAttestation.anchorVerified,false);
  }
  let fetched=false;
  const failed = await collectAnchorGateEvidence({ expectedTarget:target,
    adapter:{fetchVerifiedAnchor:async()=>{fetched=true;return {authenticated:true,record}}},
    verifySnapshot:async()=>({ok:false,reason:'invalid snapshot'}) });
  assert.equal(failed.companyAttestation.ok,false);
  assert.equal(fetched,false);
});
