import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

const source=await readFile(new URL('../src/lib/offlineQueueSync.ts',import.meta.url),'utf8');
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {syncQueueBatches}=await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);

test('all batches progress while rejected punches remain queued',async()=>{
 let queue=Array.from({length:50},(_,i)=>({clientEventId:String(i)}));
 const sizes=[];
 const result=await syncQueueBatches([...queue],async batch=>{
  sizes.push(batch.length);
  const rejected=batch.filter(x=>x.clientEventId==='0').map(x=>({...x,error:'invalid'}));
  const synced=batch.filter(x=>x.clientEventId!=='0').map(x=>({...x,id:x.clientEventId}));
  return {syncedCount:synced.length,duplicateCount:0,rejectedCount:rejected.length,synced,duplicates:[],rejected};
 },ids=>{queue=queue.filter(item=>!ids.has(item.clientEventId))});
 assert.deepEqual(sizes,[30,20]);
 assert.equal(result.syncedCount,49);
 assert.equal(result.rejectedCount,1);
 assert.deepEqual(queue.map(x=>x.clientEventId),['0']);
});

test('later batch failure preserves unconfirmed punches and earlier progress',async()=>{
 let queue=Array.from({length:35},(_,i)=>({clientEventId:String(i)}));
 let calls=0;
 await assert.rejects(syncQueueBatches([...queue],async batch=>{
  if(++calls===2)throw new Error('network unavailable');
  const duplicates=batch.map(x=>({...x,id:x.clientEventId}));
  return {syncedCount:0,duplicateCount:duplicates.length,rejectedCount:0,synced:[],duplicates,rejected:[]};
 },ids=>{queue=queue.filter(item=>!ids.has(item.clientEventId))}),/network unavailable/);
 assert.deepEqual(queue.map(x=>x.clientEventId),['30','31','32','33','34']);
});

test('a punch queued while a batch is in flight survives batch cleanup',async()=>{
 let queue=[{clientEventId:'old'}];
 await syncQueueBatches([...queue],async batch=>{
  queue.push({clientEventId:'new'});
  return {syncedCount:1,duplicateCount:0,rejectedCount:0,synced:batch.map(item=>({...item,id:'1'})),duplicates:[],rejected:[]};
 },ids=>{queue=queue.filter(item=>!ids.has(item.clientEventId))});
 assert.deepEqual(queue.map(item=>item.clientEventId),['new']);
});
