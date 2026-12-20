import test from 'node:test';import assert from 'node:assert/strict';
import {neutralizeCsvCell} from '../shared/imports/csvUtils.js';
import {validateBinaryDataUrl} from '../server/upload-validation.js';
import {pinnedLookup,postPinnedHttps} from '../server/analytics-alerts.js';
test('CSV values neutralize dangerous whitespace and preserve typed numbers',()=>{
 assert.equal(neutralizeCsvCell(' =cmd'),`"' =cmd"`);assert.equal(neutralizeCsvCell('\t+1'),`"'\t+1"`);assert.equal(neutralizeCsvCell('-12.50'),`"'-12.50"`);assert.equal(neutralizeCsvCell(-12.5),'"-12.5"');assert.equal(neutralizeCsvCell('Normal'),'"Normal"');assert.equal(neutralizeCsvCell('\t'),`"'\t"`);
});
test('upload bytes must match type and decoded size',()=>{
 const fake='data:application/pdf;base64,'+Buffer.from('not a pdf').toString('base64');assert.throws(()=>validateBinaryDataUrl(fake,['application/pdf'],64),/content/);
 const big='data:application/pdf;base64,'+Buffer.from('%PDF-'+('x'.repeat(64))).toString('base64');assert.throws(()=>validateBinaryDataUrl(big,['application/pdf'],64),/size/);
 assert.throws(()=>validateBinaryDataUrl('data:image/png;base64,'+Buffer.from('wrong').toString('base64'),['image/png'],64),/content/);
});
test('outbound pinned lookup rejects restricted IPs and returns validated address',()=>{
 assert.throws(()=>pinnedLookup('127.0.0.1'),/public/);let value;pinnedLookup('8.8.8.8')('example.test',{},(_err,ip,family)=>{value={ip,family}});assert.deepEqual(value,{ip:'8.8.8.8',family:4});
});
test('outbound HTTPS uses the pinned lookup and refuses redirects',async()=>{
 let chosen;const fake=(_url,options,callback)=>{
  options.lookup('rebound.example',{},(_err,address)=>{chosen=address});
  return {on(){return this},end(){callback({statusCode:302,resume(){},on(_event,handler){handler()}})}};
 };
 const response=await postPinnedHttps('https://example.com',{},'{}','8.8.8.8',fake);
 assert.equal(chosen,'8.8.8.8');assert.equal(response.ok,false);
});
