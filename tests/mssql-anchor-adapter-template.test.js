import test from 'node:test';
import assert from 'node:assert/strict';
import { createExternalAnchorAdapter, createUnconfiguredAnchorAdapter } from '../scripts/lib/mssql-anchor-adapter-template.mjs';
import { verifyAnchorWithAdapter } from '../scripts/lib/mssql-inventory-anchor.mjs';

const TARGET = { serverName: 'STG-SQL-01', databaseName: 'inattend_stg' };
const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);

test('unconfigured anchor adapter always fails closed', async () => {
  const adapter = createUnconfiguredAnchorAdapter();
  const res = await verifyAnchorWithAdapter({ adapter, att: { ok: true, entryHash: H1, sequenceNo: 1, companyCount: 2, changeVersion: 2 }, expectedTarget: TARGET });
  assert.equal(res.ok, false);
  assert.equal(res.provenanceVerified, false);
  await assert.rejects(() => adapter.advanceAnchor({ target: TARGET, attestation: { entryHash: H1, sequenceNo: 1, companyCount: 2, changeVersion: 2 }, idempotencyKey: 'k1' }), /no authenticated external anchor store provider is configured/i);
});

test('external anchor adapter verifies signatures, target binding, idempotent advance, and blocks regression', async () => {
  let stored = null;
  let version = 0;
  const adapter = createExternalAnchorAdapter({
    source: 'azure-immutable-blob',
    provenance: 'blob://inattend-anchors/stg',
    now: () => Date.parse('2026-12-19T12:00:00.000Z'),
    fetchSignedRecord: async () => (stored ? { record: stored, signature: 'sig-ok', versionToken: `v${version}` } : { authenticated:true,notFound:true,versionToken:'v0',target:TARGET }),
    verifySignature: async ({ signature }) => signature === 'sig-ok',
    supportsConditionalWrites:true,
    writeSignedRecord: async ({ record, expectedVersion }) => { if(expectedVersion!==`v${version}`)return {ok:false,reason:'conflict'};stored = record;version++;return { ok:true,conditional:true }; },
  });

  const att1 = { ok: true, entryHash: H1, sequenceNo: 1, companyCount: 2, changeVersion: 2 };
  await assert.rejects(() => adapter.advanceAnchor({target:TARGET,attestation:att1,idempotencyKey:'k1'}),/explicit operator intent/);
  const adv1 = await adapter.advanceAnchor({ target: TARGET, attestation: att1, idempotencyKey: 'k1', allowInitialize:true });
  assert.equal(adv1.ok, true);
  assert.equal(adv1.idempotent, false);

  // Idempotent retry returns ok without error.
  const retry = await adapter.advanceAnchor({ target: TARGET, attestation: att1, idempotencyKey: 'k1' });
  assert.equal(retry.ok, true);
  assert.equal(retry.idempotent, true);

  // Verified fetch succeeds with matching target and fresh timestamp.
  const ok = await verifyAnchorWithAdapter({ adapter, att: att1, expectedTarget: TARGET, nowMs: Date.parse('2026-12-19T12:05:00.000Z') });
  assert.equal(ok.ok, true);
  assert.equal(ok.provenanceVerified, true);

  // Wrong target fails closed.
  const wrongTarget = await verifyAnchorWithAdapter({ adapter, att: att1, expectedTarget: { serverName: 'OTHER', databaseName: 'inattend_stg' }, nowMs: Date.parse('2026-12-19T12:05:00.000Z') });
  assert.equal(wrongTarget.ok, false);
  assert.equal(wrongTarget.provenanceVerified, false);

  // Same sequenceNo with different entryHash must throw (equivocation rejected).
  await assert.rejects(
    () => adapter.advanceAnchor({ target: TARGET, attestation: { ok: true, entryHash: H2, sequenceNo: 1, companyCount: 2, changeVersion: 2 }, idempotencyKey: 'k-eq' }),
    /equivocation rejected/i,
  );
  await assert.rejects(
    () => adapter.advanceAnchor({ target: TARGET, attestation: {...att1,companyCount:3}, idempotencyKey:'k-count' }),
    /equivocation rejected/i,
  );

  // Advance to seq=2, then attempt regression back to seq=1 (must throw).
  await assert.rejects(() => adapter.advanceAnchor({target:TARGET,attestation:{entryHash:H2,sequenceNo:2,companyCount:2,changeVersion:3},idempotencyKey:'missing-link'}),/immediate attestation/);
  await assert.rejects(() => adapter.advanceAnchor({target:TARGET,attestation:{entryHash:H2,sequenceNo:3,companyCount:2,changeVersion:3,previousEntryHash:H1},idempotencyKey:'skipped'}),/immediate attestation/);
  await adapter.advanceAnchor({ target: TARGET, attestation: { ok: true, entryHash: H2, sequenceNo: 2, companyCount: 2, changeVersion: 3, previousEntryHash:H1 }, idempotencyKey: 'k2' });
  await assert.rejects(
    () => adapter.advanceAnchor({ target: TARGET, attestation: att1, idempotencyKey: 'k3' }),
    /regression rejected/i,
  );
});

test('anchor writes reject unauthenticated, ambiguous and wrong-target current state without writing',async()=>{
 const record={version:1,entryHash:H1,sequenceNo:1,companyCount:2,changeVersion:2,target:TARGET,source:'test-store',provenance:'test-ref'};
 for(const envelope of [null,{notFound:true,versionToken:'v0'}, {authenticated:true,notFound:true,versionToken:'v0',target:{...TARGET,databaseName:'other'}}, {record,signature:'bad',versionToken:'v1'},
  {record:{...record,target:{...TARGET,databaseName:'other'}},signature:'ok',versionToken:'v1'},
  {record:{...record,source:'different'},signature:'ok',versionToken:'v1'},
  {record,signature:'ok'}]){
  let writes=0;
  const adapter=createExternalAnchorAdapter({source:'test-store',provenance:'test-ref',supportsConditionalWrites:true,
   fetchSignedRecord:async()=>envelope,verifySignature:async({signature})=>signature==='ok',writeSignedRecord:async()=>{writes++;return {ok:true,conditional:true}}});
  await assert.rejects(adapter.advanceAnchor({target:TARGET,attestation:{...record,sequenceNo:2},idempotencyKey:'k',allowInitialize:true}));
  assert.equal(writes,0);
 }
});

test('simultaneous anchor advances require one conditional-write winner',async()=>{
 const current={version:1,entryHash:H1,sequenceNo:1,companyCount:2,changeVersion:2,target:TARGET,source:'test-store',provenance:'test-ref'};
 let record=current,version=1;
 const adapter=createExternalAnchorAdapter({source:'test-store',provenance:'test-ref',supportsConditionalWrites:true,
  fetchSignedRecord:async()=>({record,signature:'ok',versionToken:`v${version}`}),verifySignature:async()=>true,
  writeSignedRecord:async({record:next,expectedVersion})=>{await new Promise(resolve=>setImmediate(resolve));if(expectedVersion!==`v${version}`)return {ok:false,reason:'conflict'};record=next;version++;return {ok:true,conditional:true}}});
 const results=await Promise.allSettled([H2,'c'.repeat(64)].map((entryHash,index)=>adapter.advanceAnchor({target:TARGET,attestation:{entryHash,sequenceNo:2,companyCount:2,changeVersion:3,previousEntryHash:H1},idempotencyKey:`k${index}`})));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.match(results.find(r=>r.status==='rejected').reason.message,/conflict/);
 assert.equal(version,2);
});

test('anchor advance requires authenticated read-back of the exact new head',async()=>{
 for(const failure of ['missing','bad-signature','wrong-record','unchanged-version','fetch-error','mutated-input']){
  let writes=0,stored=null;
  const adapter=createExternalAnchorAdapter({source:'test-store',provenance:'test-ref',supportsConditionalWrites:true,
   fetchSignedRecord:async()=>{
    if(!writes)return {authenticated:true,notFound:true,versionToken:'v0',target:TARGET};
    if(failure==='fetch-error')throw new Error('transport unavailable');
    if(failure==='missing')return {authenticated:true,notFound:true,versionToken:'v1',target:TARGET};
    return {record:failure==='wrong-record'?{...stored,companyCount:99}:stored,signature:failure==='bad-signature'?'bad':'ok',versionToken:failure==='unchanged-version'?'v0':'v1'};
   },
   verifySignature:async({signature})=>signature==='ok',
   writeSignedRecord:async({record})=>{writes++;if(failure==='mutated-input')record.companyCount=99;stored=record;return {ok:true,conditional:true}}});
  await assert.rejects(adapter.advanceAnchor({target:TARGET,attestation:{entryHash:H1,sequenceNo:1,companyCount:2,changeVersion:2},idempotencyKey:'k',allowInitialize:true}),/may have committed/);
  assert.equal(writes,1);
 }
});
