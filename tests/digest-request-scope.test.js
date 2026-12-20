import test from 'node:test';
import assert from 'node:assert/strict';
import {requestScopedDb} from '../server/db-scoped-view.js';
import {registerDigestTestRoutes} from '../server/modules/digest/testRoutes.js';
import {registerDigestPreviewRoutes} from '../server/modules/digest/previewRoutes.js';

const company='11111111-1111-4111-8111-111111111111';
const identity={company_id:company,companies:[company],home_company_id:company};
test('request database view rejects unauthorized company before querying',async()=>{
 let called=false;const db={scopedTransaction:async()=>{called=true}};
 assert.throws(()=>requestScopedDb(db,{company_id:company,companies:[]}),/authorization/);
 assert.equal(called,false);
});
test('digest preview and test-send use the authorized company connection',async()=>{
 const routes={},queries=[];
 const app={get:(path,...handlers)=>{routes[path]=handlers.at(-1)},post:(path,...handlers)=>{routes[path]=handlers.at(-1)}};
 const db={query:async()=>{throw Error('shared query used')},transaction:async()=>{throw Error('shared transaction used')},scopedTransaction:async(user,fn)=>{assert.equal(user,identity);return fn(async(sql,args)=>{queries.push([sql,args]);return []})}};
 const deps={db,auth(){},can:()=>()=>{},wrap:fn=>fn,requireModule:()=>()=>{},audit:async()=>{}};
 registerDigestTestRoutes(app,deps);registerDigestPreviewRoutes(app,deps);
 const response={statusCode:200,status(n){this.statusCode=n;return this},json(value){this.body=value;return this}};
 await routes['/api/digest/send-test']({user:identity,body:{channel:'EMAIL'},get:()=> 'abcdefghijklmnop'},response);
 assert.equal(response.statusCode,409);
 assert.deepEqual(queries[0][1],[company,company]);
 queries.length=0;
 await routes['/api/digest/preview']({user:identity,query:{siteId:'all'},moduleState:{}},response);
 assert.ok(queries.length>0);
 assert.ok(queries.every(([,args])=>args[0]===company));
});
