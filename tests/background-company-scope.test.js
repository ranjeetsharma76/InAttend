import test from 'node:test';
import assert from 'node:assert/strict';
import {checkMissingFileDeadMansSwitch} from '../server/modules/integrations/sftpSyncEngine.js';
import {runBackgroundAlertTick} from '../server/analytics-alerts.js';
import {invalidateFlagsCache} from '../server/modules/flags/flagsCache.js';

const a='a1111111-1111-4111-8111-111111111111';
const b='b2222222-2222-4222-8222-222222222222';

test('missing-file check discovers only permitted company identifiers and scopes all connection work',async()=>{
  invalidateFlagsCache();
  const calls=[];
  const db={
    async query(sql,args){
      calls.push(['discovery',sql,args]);
      assert.match(sql,/SELECT id,tenant_id,company_id FROM integration_connections/);
      assert.match(sql,/company_id IS NULL AND tenant_id=\?/);
      return [{id:'connection-a',tenant_id:a,company_id:a}];
    },
    async scopedTransaction(identity,fn){
      calls.push(['scope',identity]);
      assert.equal(identity.company_id,a);
      return fn(async(sql,args)=>{
        calls.push(['query',sql,args]);
        if(sql.includes('FROM integration_connections'))return [{id:'connection-a',tenant_id:a,company_id:a,name:'Feed',created_at:'2020-01-01T00:00:00.000Z',expected_interval_minutes:15}];
        if(sql.includes('FROM tenant_module_flags'))return [{module_key:'INT_HRIS_SYNC',company_id:null,is_entitled:1,is_enabled:1}];
        return [];
      });
    }
  };
  const result=await checkMissingFileDeadMansSwitch(db,{companyId:a,nowMs:Date.parse('2026-01-01T00:00:00Z')});
  assert.equal(result.length,1);
  assert.equal(result[0].companyId,a);
  assert.deepEqual(calls[0][2],[a,a]);
  assert.ok(calls.some(c=>c[0]==='query'&&c[1].startsWith('UPDATE integration_connections')&&c[2].includes(a)));
  assert.ok(calls.some(c=>c[0]==='query'&&c[1].startsWith('INSERT INTO audit_events')));
});

test('alert scheduler uses company scopes and continues when one company fails',async()=>{
  const scopes=[];
  const db={
    async query(sql){assert.match(sql,/SELECT company_id FROM alert_scheduler_config/);return [{company_id:a},{company_id:b}]},
    async scopedTransaction(identity,fn){
      scopes.push(identity.company_id);
      if(identity.company_id===a)throw new Error('unavailable');
      return fn(async(sql,args)=>{assert.match(sql,/FROM alert_scheduler_config/);assert.deepEqual(args,[b]);return []});
    }
  };
  await runBackgroundAlertTick(db);
  assert.deepEqual(scopes,[a,b]);
});
