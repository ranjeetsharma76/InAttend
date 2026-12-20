import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {newFixtureNames} from '../scripts/lib/mssql-p0-harness.mjs';
import {validateP0Receipt,writeP0Receipt,readP0Receipt} from '../scripts/lib/mssql-p0-receipt.mjs';

const sample=()=>({version:1,server:'DESKTOP-RANBAN',names:newFixtureNames(),databaseId:12,createdAt:'2026-12-19T10:15:00.123',marker:'a'.repeat(48),files:['C:\\data\\test.mdf','C:\\data\\test.ldf'],loginSids:{migration:'0x01',bootstrap:'0x02',runtime:'0x03'},tempFiles:[]});
test('fixture receipt validates ownership fields and forbids additional credential fields',()=>{
 const r=sample();assert.equal(validateP0Receipt(r),r);
 for(const bad of [{...r,password:'secret'}, {...r,names:{...r.names,runtime:'master'}},{...r,databaseId:1},{...r,marker:'bad'},{...r,files:[r.files[0],r.files[0]]},{...r,files:['C:\\data\\..\\other.mdf',r.files[1]]},{...r,loginSids:{...r.loginSids,runtime:'0x01'}}])assert.throws(()=>validateP0Receipt(bad));
});
test('fixture receipts cannot overwrite an existing file and reject malformed files',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'inattend-p0-receipt-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const path=join(dir,'receipt.json'),r=sample();await writeP0Receipt(path,r);assert.deepEqual(await readP0Receipt(path),r);
 await assert.rejects(writeP0Receipt(path,r),error=>error.code==='EEXIST');
 const invalid=join(dir,'invalid.json');await writeFile(invalid,JSON.stringify({...r,credentials:'forbidden'}));await assert.rejects(readP0Receipt(invalid));
});
