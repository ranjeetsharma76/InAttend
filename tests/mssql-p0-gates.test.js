import test from 'node:test';
import assert from 'node:assert/strict';
import {canAtSite,canAtSiteRead} from '../server/access.js';

function invoke(provider,permissions,sitePermissions,required,middleware=canAtSite){
 const req={app:{locals:{dbProvider:provider}},user:{permissions,sitePermissions},siteScope:'unset'};
 const result={status:null,body:null,next:false};
 const res={status(value){result.status=value;return this},json(value){result.body=value;return this}};
 middleware(required)(req,res,()=>{result.next=true});return {req,result};
}

test('SQL Server site-only permissions remain closed until the isolated matrix is verified',()=>{
 for(const permission of ['people.read','leave.read','attendance.read','attendance.write','devices.manage']){
  const {result}=invoke('mssql',[],{[permission]:['site-a']},permission);
  assert.equal(result.status,409,permission);assert.equal(result.next,false,permission);
 }
});

test('provider gate does not promote site-only permissions to company scope',()=>{
 const sqlite=invoke('sqlite',[],{'leave.read':['site-a']},'leave.read');
 assert.equal(sqlite.result.next,true);assert.deepEqual(sqlite.req.siteScope,['site-a']);
 const denied=invoke('mssql',[],{},'leave.read');assert.equal(denied.result.status,403);
 const company=invoke('mssql',['leave.read'],{},'leave.read');assert.equal(company.result.next,true);assert.equal(company.req.siteScope,null);
});

test('canAtSiteRead allows verified SQLite/MSSQL site-scoped reads and fails closed elsewhere',()=>{
 for(const provider of ['sqlite','mssql']){
  const ok=invoke(provider,[],{'people.read':['site-a']},'people.read',canAtSiteRead);
  assert.equal(ok.result.next,true,provider);assert.deepEqual(ok.req.siteScope,['site-a'],provider);
  const company=invoke(provider,['people.read'],{},'people.read',canAtSiteRead);
  assert.equal(company.result.next,true,provider);assert.equal(company.req.siteScope,null,provider);
  const denied=invoke(provider,[],{},'people.read',canAtSiteRead);
  assert.equal(denied.result.status,403,provider);assert.equal(denied.result.next,false,provider);
 }
 for(const provider of ['postgres','mysql',undefined]){
  const blocked=invoke(provider,[],{'people.read':['site-a']},'people.read',canAtSiteRead);
  assert.equal(blocked.result.status,409,String(provider));assert.equal(blocked.result.next,false,String(provider));
 }
});
