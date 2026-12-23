import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

const source=await readFile(new URL('../src/lib/offlineQueueStorage.ts',import.meta.url),'utf8');
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {readOfflinePunchQueue,writeOfflinePunchQueue,pendingPunchDirection}=await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);

test('offline queue preserves punches and selfie evidence when full or storage fails',()=>{
 const values=new Map();
 const storage={setItem:(key,value)=>values.set(key,value)};
 const punches=Array.from({length:50},(_,i)=>({id:i,selfieData:i===0?'selfie-evidence':null}));
 writeOfflinePunchQueue(storage,'user-a',punches);
 const original=values.get('user-a');
 assert.equal(JSON.parse(original)[0].selfieData,'selfie-evidence');
 assert.throws(()=>writeOfflinePunchQueue(storage,'user-a',[...punches,{id:50}]),/queue is full/i);
 assert.equal(values.get('user-a'),original);
 const fullStorage={setItem:()=>{throw new Error('QuotaExceededError')}};
 assert.throws(()=>writeOfflinePunchQueue(fullStorage,'user-a',punches),/could not save/i);
 assert.equal(values.get('user-a'),original);
 assert.throws(()=>writeOfflinePunchQueue(storage,'',[]),/sign in/i);
});

test('unreadable or malformed queue storage is not treated as empty',()=>{
 const values=new Map([['queue','{broken json']]);
 const storage={getItem:key=>values.get(key)??null};
 assert.throws(()=>readOfflinePunchQueue(storage,'queue'),/could not read offline punches/i);
 assert.equal(values.get('queue'),'{broken json');
 assert.deepEqual(readOfflinePunchQueue(storage,'missing'),[]);
 assert.throws(()=>readOfflinePunchQueue({getItem:()=>{throw new Error('blocked')}},'queue'),/could not read offline punches/i);
});

test('the newest unsynced punch determines the pending state',()=>{
 const items=[{direction:'IN',occurredAt:'2026-12-22T09:00:00Z'},{direction:'OUT',occurredAt:'2026-12-22T17:00:00Z'}];
 assert.equal(pendingPunchDirection(items,null),'OUT');
 assert.equal(pendingPunchDirection(items,'2026-12-22T10:00:00Z'),'OUT');
 assert.equal(pendingPunchDirection(items,'2026-12-22T18:00:00Z'),null);
 assert.equal(pendingPunchDirection([],null),null);
});
