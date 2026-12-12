import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {GatewayQueue} from '../server/domain/gateway-queue.js';

test('gateway outbox survives restart and distinguishes acknowledged, held, retry and conflict',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'inattend-gateway-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const path=join(dir,'queue.sqlite');let q=new GatewayQueue(path);
 const event={externalId:'matrix-device-1',deviceEmployeeCode:'7',occurredAt:'2026-01-01T00:00:00.000Z',direction:'IN'};
 assert.equal(q.enqueue(event).duplicate,false);assert.equal(q.enqueue(event).duplicate,true);assert.throws(()=>q.enqueue({...event,direction:'OUT'}),/different data/);
 q.close();q=new GatewayQueue(path);assert.equal(q.list()[0].state,'pending');
 await assert.rejects(()=>q.flush({baseUrl:'http://example.com',token:'secret'}),/HTTPS/);
 await assert.rejects(()=>q.heartbeat({baseUrl:'http://example.com',token:'secret'}),/HTTPS/);
 assert.equal(await q.heartbeat({baseUrl:'http://127.0.0.1:5100',token:'secret',fetcher:async()=>({ok:true})}),true);
 let response=await q.flush({baseUrl:'http://127.0.0.1:5100',token:'secret',fetcher:async()=>{throw new Error('offline')}});assert.equal(response.pending,1);
 response=await q.flush({baseUrl:'http://127.0.0.1:5100',token:'secret',fetcher:async()=>({status:202})});assert.equal(response.held,1);assert.equal(q.list()[0].state,'held');
 q.enqueue({...event,externalId:'matrix-device-2'});response=await q.flush({baseUrl:'http://localhost:5100',token:'secret',fetcher:async()=>({status:409})});assert.equal(response.blocked,1);
 q.enqueue({...event,externalId:'matrix-device-3'});response=await q.flush({baseUrl:'http://localhost:5100',token:'secret',fetcher:async()=>({status:401})});assert.equal(response.pending,1);
 response=await q.flush({baseUrl:'http://localhost:5100',token:'secret',fetcher:async()=>({status:200})});assert.equal(response.accepted,1);assert.equal(response.pending,0);q.close();
});

test('rollover acknowledgement survives restart and permits only the exact stored event under a new epoch',t=>{
 const dir=mkdtempSync(join(tmpdir(),'inattend-rollover-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const path=join(dir,'queue.sqlite'),event={'device-type':'0','serial-no':'ABC123456789','seq-no':'500000',evt_id:'452','date-yyyy':'2026','date-mm':'12','date-dd':'12','time-hh':'09','time-mm':'15','time-ss':'00'},config={offset:'+05:30',entryCode:'0',exitCode:'1',sequenceEpoch:'cycle1'};
 let q=new GatewayQueue(path);q.quarantineMatrix(event,config);const id=q.listQuarantine()[0].external_id;assert.equal(q.acknowledgeRollover(id,'cycle2','Verified device sequence').duplicate,false);q.close();
 q=new GatewayQueue(path);assert.equal(q.rolloverAcknowledged(event,'cycle1'),false);assert.equal(q.rolloverAcknowledged(event,'cycle2'),true);assert.equal(q.rolloverAcknowledged({...event,'time-ss':'01'},'cycle2'),false);assert.equal(q.acknowledgeRollover(id,'cycle2','Retry').duplicate,true);q.close();
});
