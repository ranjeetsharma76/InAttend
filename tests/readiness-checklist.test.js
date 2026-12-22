import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';
import {invalidateFlagsCache} from '../server/modules/flags/flagsCache.js';

test('readiness uses enabled modules for both queries and completion totals',async t=>{
  const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
  const queries=[];
  const scoped=db.scopedTransaction.bind(db);
  db.scopedTransaction=(identity,run)=>scoped(identity,query=>run((sql,...args)=>{
    queries.push(sql);
    return query(sql,...args);
  }));
  const setupKey='readiness-isolated-test-setup-key-only';
  const server=createApp(db,{setupKey}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await db.close()});
  const origin='http://127.0.0.1:'+server.address().port;
  const post=(path,body)=>fetch(origin+'/api/'+path,{
    method:'POST',body:JSON.stringify(body),headers:{origin,'Content-Type':'application/json'}
  });
  const creds={username:'test.admin',password:'Synthetic-fixture-123!'};
  assert.equal((await post('setup',{setupKey,companyName:'Fixture',displayName:'Admin',...creds})).status,201);
  const cookie=(await post('login',creds)).headers.get('set-cookie').split(';')[0];
  const company=(await db.query('SELECT id FROM companies'))[0].id;
  const modules=['MOD_SHIFTS_ROSTER','MOD_LEAVE','MOD_BIOMETRIC_HW','MOD_PAYROLL','MOD_PERIOD_CLOSE'];
  const set=async(key,on)=>{
    await db.query('DELETE FROM tenant_module_flags WHERE tenant_id=? AND module_key=?',[company,key]);
    await db.query('INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_enabled,mode_code,updated_at) VALUES(?,?,?,?,?,?,?)',
      [randomUUID(),company,company,key,on?1:0,key==='MOD_PAYROLL'?'BASIC_NON_STAT':null,new Date().toISOString()]);
    invalidateFlagsCache(company);
  };
  async function check(optional){
    queries.length=0;
    const res=await fetch(origin+'/api/dashboard/setup-checklist',{headers:{cookie}});
    assert.equal(res.status,200);
    const {items,total,completed,percent}=await res.json();
    assert.deepEqual(items.map(i=>i.id),['sites','masters','employees','access',...optional]);
    assert.equal(total,items.length);
    assert.equal(completed,items.filter(i=>i.done).length);
    assert.equal(percent,Math.round(100*completed/total));
    assert.ok(queries.some(sql=>sql.includes('FROM org_masters')));
    for(const [key,table] of Object.entries({shifts:'shift_masters',leave:'leave_calendars',devices:'device_credentials',payroll:'payroll_period_drafts'})){
      assert.equal(queries.some(sql=>sql.includes('FROM '+table)),optional.includes(key),table);
    }
  }
  for(const key of modules)await set(key,false);
  await check([]);
  for(const key of modules)await set(key,true);
  await check(['shifts','leave','devices','payroll']);
  await set('MOD_PERIOD_CLOSE',false);
  await set('MOD_BIOMETRIC_HW',false);
  await check(['shifts','leave']);
});
