import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

test('web manifest icons exist at their declared dimensions and the Windows icon contains multiple sizes',()=>{
 const manifest=JSON.parse(readFileSync('public/manifest.webmanifest','utf8'));
 for(const item of manifest.icons.filter(item=>item.type==='image/png')){
  const bytes=readFileSync(join('public',item.src.replace(/^\//,'')));
  assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  const [width,height]=item.sizes.split('x').map(Number);
  assert.equal(bytes.readUInt32BE(16),width);assert.equal(bytes.readUInt32BE(20),height);
 }
 const ico=readFileSync('public/favicon.ico');assert.equal(ico.readUInt16LE(0),0);assert.equal(ico.readUInt16LE(2),1);
 const count=ico.readUInt16LE(4),sizes=[];
 for(let i=0;i<count;i++){
  const pos=6+i*16,width=ico[pos]||256,height=ico[pos+1]||256,length=ico.readUInt32LE(pos+8),offset=ico.readUInt32LE(pos+12);
  assert.equal(width,height);assert.ok(offset+length<=ico.length);assert.equal(ico.subarray(offset,offset+8).toString('hex'),'89504e470d0a1a0a');sizes.push(width);
 }
 assert.deepEqual(sizes,[16,24,32,48,64,128,256]);
});

test('browser symbols share the application mark and refreshed assets invalidate the service-worker cache',()=>{
 const favicon=readFileSync('public/favicon.svg','utf8'),icon=readFileSync('public/icon.svg','utf8'),logo=readFileSync('src/components/brand/InAttendLogo.tsx','utf8');
 assert.equal(favicon,icon);
 for(const part of ['#10283B','#2DD4BF','M16 6.5 A9.5 9.5','M11.5 15 L14.7 18.2']){assert.ok(favicon.includes(part));assert.ok(logo.includes(part))}
 const worker=readFileSync('public/sw.js','utf8');assert.match(worker,/inattend-shell-v8/);assert.match(worker,/pwa-maskable-512x512\.png/);
});
