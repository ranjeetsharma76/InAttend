import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

const url=source=>`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const compile=async name=>ts.transpileModule(await readFile(new URL(`../src/lib/${name}.ts`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const storageUrl=url(await compile('offlineQueueStorage'));
const code=(await compile('kioskQueue')).replace("from './offlineQueueStorage'",`from '${storageUrl}'`);
const {kioskQueueKey,kioskQueueCount,clearKioskQueues,assignLegacyKioskQueue,LEGACY_KIOSK_QUEUE_KEY}=await import(url(code));

test('kiosk queues are scoped to operator and company and cleared at sign-out',()=>{
 const data=new Map();
 const storage={get length(){return data.size},key:i=>[...data.keys()][i]??null,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
 const a=kioskQueueKey('operator-a','company-a'),b=kioskQueueKey('operator-a','company-b'),other=kioskQueueKey('operator-b','company-a');
 storage.setItem(a,JSON.stringify([{clientId:'a',pin:'test-pin'}]));
 storage.setItem(b,JSON.stringify([{clientId:'b',pin:'test-pin'}]));
 storage.setItem(other,JSON.stringify([{clientId:'other',pin:'test-pin'}]));
 storage.setItem(LEGACY_KIOSK_QUEUE_KEY,JSON.stringify([{clientId:'legacy',pin:'test-pin'}]));
 assert.equal(kioskQueueCount(storage,'operator-a'),3);
 const assigned=assignLegacyKioskQueue(storage,b);
 assert.deepEqual(assigned.map(item=>item.clientId),['b','legacy']);
 assert.equal(storage.getItem(LEGACY_KIOSK_QUEUE_KEY),null);
 clearKioskQueues(storage,'operator-a');
 assert.equal(storage.getItem(a),null);assert.equal(storage.getItem(b),null);
 assert.notEqual(storage.getItem(other),null);
});

test('an unreadable legacy kiosk queue is preserved instead of being assigned',()=>{
 const data=new Map([[LEGACY_KIOSK_QUEUE_KEY,'{invalid']]);
 const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
 assert.throws(()=>assignLegacyKioskQueue(storage,kioskQueueKey('op','company')),/could not read offline punches/i);
 assert.equal(data.get(LEGACY_KIOSK_QUEUE_KEY),'{invalid');
});
