import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

const url=source=>`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const compile=async name=>ts.transpileModule(await readFile(new URL(`../src/lib/${name}.ts`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const storageUrl=url(await compile('offlineQueueStorage'));
const syncUrl=url(await compile('offlineQueueSync'));
const reactUrl=url('export const useEffect=()=>{}; export const useState=()=>{};');
const apiUrl=url('export const api=(...args)=>globalThis.offlineTestApi(...args);');
const moduleSource=(await compile('offlineQueue'))
 .replace("from 'react'",`from '${reactUrl}'`)
 .replace("from '../api'",`from '${apiUrl}'`)
 .replace("from './offlineQueueStorage'",`from '${storageUrl}'`)
 .replace("from './offlineQueueSync'",`from '${syncUrl}'`);
const queue=await import(url(moduleSource));

test('concurrent sync shares a request and an account switch cannot modify another queue',async()=>{
 const values=new Map();
 globalThis.localStorage={get length(){return values.size},key:index=>[...values.keys()][index]??null,getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 globalThis.window=new EventTarget();
 let resolveRequest;
 let requests=0;
 globalThis.offlineTestApi=()=>{requests++;return new Promise(resolve=>{resolveRequest=resolve})};
 queue.setOfflineQueueUser('a','company-1');
 const punch=queue.enqueueOfflinePunch({direction:'IN',workMode:'Duty'});
 const first=queue.syncOfflinePunches();
 const second=queue.syncOfflinePunches();
 assert.equal(requests,1);
 queue.setOfflineQueueUser('b','company-1');
 const other=queue.enqueueOfflinePunch({direction:'OUT',workMode:'Duty'});
 resolveRequest({syncedCount:1,duplicateCount:0,rejectedCount:0,synced:[{clientEventId:punch.clientEventId,id:'1'}],duplicates:[],rejected:[]});
 await assert.rejects(first,/changed during offline sync/i);
 await assert.rejects(second,/changed during offline sync/i);
 assert.deepEqual(queue.getOfflinePunches().map(x=>x.clientEventId),[other.clientEventId]);
 queue.setOfflineQueueUser('a','company-1');
 assert.deepEqual(queue.getOfflinePunches().map(x=>x.clientEventId),[punch.clientEventId]);
});

test('queued punches remain isolated by company, including in-flight sync and old queues',async()=>{
 const values=new Map();
 globalThis.localStorage={get length(){return values.size},key:index=>[...values.keys()][index]??null,getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 globalThis.window=new EventTarget();
 queue.setOfflineQueueUser('employee','company-a');
 const first=queue.enqueueOfflinePunch({direction:'IN',workMode:'Duty'});
 let complete;
 globalThis.offlineTestApi=()=>new Promise(resolve=>{complete=resolve});
 const pending=queue.syncOfflinePunches();
 queue.setOfflineQueueUser('employee','company-b');
 assert.equal(queue.getOfflinePunches().length,0);
 const second=queue.enqueueOfflinePunch({direction:'OUT',workMode:'Duty'});
 complete({syncedCount:1,duplicateCount:0,rejectedCount:0,synced:[{clientEventId:first.clientEventId,id:'1'}],duplicates:[],rejected:[]});
 await assert.rejects(pending,/changed during offline sync/i);
 assert.deepEqual(queue.getOfflinePunches().map(x=>x.clientEventId),[second.clientEventId]);
 assert.equal(queue.getAllOfflinePunchCount('employee'),2);
 const old={clientEventId:'legacy',direction:'IN',occurredAt:'2026-01-01T00:00:00Z',workMode:'Duty'};
 localStorage.setItem('inattend.offline.punches.v2.employee',JSON.stringify([old]));
 assert.equal(queue.getLegacyOfflinePunches().length,1);
 assert.equal(queue.getAllOfflinePunchCount('employee'),3);
 assert.deepEqual(queue.getOfflinePunches().map(x=>x.clientEventId),[second.clientEventId]);
 queue.assignLegacyOfflinePunchesToCurrentCompany();
 assert.equal(queue.getLegacyOfflinePunches().length,0);
 assert.deepEqual(queue.getOfflinePunches().map(x=>x.clientEventId),[second.clientEventId,'legacy']);
 queue.setOfflineQueueUser('employee','company-a');
 assert.deepEqual(queue.getOfflinePunches().map(x=>x.clientEventId),[first.clientEventId]);
 queue.clearOfflineQueueForUser('employee');
 assert.equal(queue.getAllOfflinePunchCount('employee'),0);
});
