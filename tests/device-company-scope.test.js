import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../server/database.js';
import {createApp} from '../server/app.js';
import {tokenHash} from '../server/security.js';

test('device credentials resolve company before scoped heartbeat and ingestion, and revoked credentials fail',async t=>{
  const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
  const server=createApp(db,{setupKey:'0123456789abcdef0123456789abcdef'}).listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  t.after(async()=>{await new Promise(r=>server.close(r));await db.close()});
  const company=randomUUID(),device=randomUUID(),now=new Date().toISOString(),token='test-device-token-123456789';
  await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[company,'Device company',now]);
  await db.query('INSERT INTO devices(id,company_id,code,name,vendor,created_at) VALUES(?,?,?,?,?,?)',[device,company,'D1','Reader','Vendor',now]);
  await db.query('INSERT INTO device_credentials(device_id,company_id,token_hash,created_at) VALUES(?,?,?,?)',[device,company,tokenHash(token),now]);
  const scoped=db.scopedTransaction,queries=[];
  db.scopedTransaction=(identity,fn)=>scoped(identity,q=>fn(async(sql,args=[])=>{queries.push({identity,sql});return q(sql,args)}));
  const url=`http://127.0.0.1:${server.address().port}`;
  const send=(path,body)=>fetch(url+path,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await send('/api/device-heartbeat',{})).status,200);
  assert.ok(queries.some(x=>x.sql.includes('FROM device_credentials c')));
  assert.ok(queries.some(x=>x.sql.includes('device_heartbeats')));
  assert.ok(queries.every(x=>x.identity.company_id===company));
  queries.length=0;
  assert.equal((await send('/api/device-events',{externalId:'unknown',deviceEmployeeCode:'missing',occurredAt:now,direction:'IN'})).status,202);
  assert.ok(queries.some(x=>x.sql.includes('INSERT INTO device_event_log')));
  assert.ok(queries.every(x=>x.identity.company_id===company));
  // Simulate network-provider routing while SQLite executes the functional test.
  const tenant=randomUUID();queries.length=0;db.trustedTenantRouting=true;
  db.resolveTrustedCompanyTenant=async identity=>{assert.equal(identity.company_id,company);return tenant};
  db.scopedTransaction=(identity,fn)=>{
    queries.push({identity});const {tenant_id,...sqliteIdentity}=identity;
    return scoped(sqliteIdentity,fn);
  };
  assert.equal((await send('/api/device-heartbeat',{})).status,200);
  assert.equal((await send('/api/device-events',{externalId:'trusted',deviceEmployeeCode:'missing',occurredAt:now,direction:'IN'})).status,202);
  assert.ok(queries.length>=4);assert.ok(queries.every(x=>x.identity.tenant_id===tenant));
  queries.length=0;db.resolveTrustedCompanyTenant=async()=>{throw Error('membership unavailable')};
  assert.equal((await send('/api/device-heartbeat',{})).status,500);
  assert.equal(queries.length,0,'failed tenant resolution must prevent device queries and writes');
  db.trustedTenantRouting=false;
  // A credential revoked after bootstrap discovery must fail the scoped recheck.
  db.scopedTransaction=async(identity,fn)=>{
    await db.query('DELETE FROM device_credentials WHERE device_id=?',[device]);
    return scoped(identity,fn);
  };
  assert.equal((await send('/api/device-heartbeat',{})).status,401);
  db.scopedTransaction=(identity,fn)=>scoped(identity,q=>fn(async(sql,args=[])=>{queries.push({identity,sql});return q(sql,args)}));
  queries.length=0;
  assert.equal((await send('/api/device-heartbeat',{})).status,401);
  assert.equal(queries.length,0);
});
