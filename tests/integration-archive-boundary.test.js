import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {randomUUID} from 'node:crypto';
import {registerCodeMappingsRoutes} from '../server/modules/integrations/codeMappingsRoutes.js';
import {registerConnectionsRoutes} from '../server/modules/integrations/connectionsRoutes.js';
import {runConnectionInboundSync} from '../server/modules/integrations/sftpSyncEngine.js';
import {requireEnabledConnection} from '../server/modules/integrations/archiveBoundary.js';

test('shared integration mutations and destructive deletes fail closed',async t=>{
 const company=randomUUID(),tenant=randomUUID(),id=randomUUID();let mode='shared',writes=0;
 const q=async(sql)=>{if(/^SELECT/i.test(sql))return mode==='empty'?[]:[{id,company_id:mode==='shared'?null:company,row_version:1}];writes++;return []};
 const db={provider:'sqlite',scopedTransaction:async(_identity,fn)=>fn(q)};
 const app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={id:randomUUID(),company_id:company,tenant_id:tenant,companies:[company],permissions:['company.configure']};req.moduleState={byKey:{}};next()});
 const pass=(_req,_res,next)=>next(),wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
 const deps={db,auth:pass,can:()=>pass,wrap,audit:async()=>{writes++}};
 registerCodeMappingsRoutes(app,deps);registerConnectionsRoutes(app,deps);
 app.use((err,_req,res,_next)=>res.status(err.status||500).json({code:err.code,error:err.message}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));
 const request=(path,method,body)=>fetch(`http://127.0.0.1:${server.address().port}${path}`,{method,headers:{'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 const mapping={externalSource:'SUCCESSFACTORS',category:'COST_CENTER',externalCode:'X',internalCode:'Y'};
 assert.equal((await request('/api/integrations/code-mappings','POST',mapping)).status,409);
 assert.equal((await request(`/api/integrations/code-mappings/${id}`,'PUT',mapping)).status,409);
 assert.equal((await request(`/api/integrations/code-mappings/${id}`,'DELETE')).status,409);
 const connection={name:'Fixture',externalSource:'GENERIC',transport:'MANUAL_ONLY'};
 assert.equal((await request('/api/integrations/connections','POST',connection)).status,409);
 assert.equal((await request(`/api/integrations/connections/${id}`,'PUT',connection)).status,409);
 assert.equal((await request(`/api/integrations/connections/${id}`,'DELETE')).status,409);
 mode='company';
 assert.equal((await request(`/api/integrations/code-mappings/${id}`,'DELETE')).status,409);
 assert.equal((await request(`/api/integrations/connections/${id}`,'DELETE')).status,409);
 assert.equal(writes,0);
 mode='empty';
 assert.equal((await request('/api/integrations/code-mappings','POST',{...mapping,scope:'company'})).status,201);
 assert.equal(writes,2,'company mapping creation writes the row and its audit');
});

test('disabled or ambiguous connections cannot initiate a sync',async()=>{
 for(const is_enabled of [0,false,null,undefined,'0']){
  await assert.rejects(runConnectionInboundSync({}, {}, {is_enabled}),error=>error.status===409&&error.code==='INTEGRATION_CONNECTION_DISABLED');
 }
 for(const is_enabled of [1,true,'1'])assert.doesNotThrow(()=>requireEnabledConnection({is_enabled}));
});
