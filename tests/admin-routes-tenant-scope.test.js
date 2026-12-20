import test from 'node:test';
import assert from 'node:assert/strict';
import {registerMappingProfilesRoutes} from '../server/modules/imports/mappingProfilesRoutes.js';
import {registerBatchImportRoutes} from '../server/modules/imports/batchImportRoutes.js';
import {registerCustomFieldsRoutes} from '../server/modules/customFields/customFieldsRoutes.js';
import {registerPunchReviewRoutes} from '../server/modules/attendance/punchReviewRoutes.js';
import {registerPayrollDrafts} from '../server/payroll-drafts.js';

const company='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',tenant='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
test('import, custom field and attendance review reads use the verified tenant connection',async()=>{
 const routes=new Map(),seen=[];const app={};
 for(const method of ['get','post','put','patch','delete'])app[method]=(path,...handlers)=>routes.set(`${method} ${path}`,handlers.at(-1));
 const db={query(){throw Error('unscoped query')},transaction(){throw Error('unscoped transaction')},
  async scopedTransaction(identity,fn){assert.equal(identity.company_id,company);assert.equal(identity.tenant_id,tenant);seen.push(identity);return fn(async()=>[]);}};
 const deps={db,auth:()=>{},can:()=>()=>{},wrap:f=>f,audit:async()=>{},requireModule:()=>()=>{}};
 registerMappingProfilesRoutes(app,deps);registerBatchImportRoutes(app,deps);registerCustomFieldsRoutes(app,deps);registerPunchReviewRoutes(app,deps);
 registerPayrollDrafts(app,deps);
 const user={company_id:company,tenant_id:tenant,companies:[company],roles:['attendance_admin'],permissions:['attendance.read']};
 const req={user,query:{},siteScope:null},res={json:x=>x};
 await routes.get('get /api/imports/profiles')(req,res);
 await routes.get('get /api/imports/batches')(req,res);
 await routes.get('get /api/custom-fields')(req,res);
 await routes.get('get /api/attendance/review-queue')(req,res);
 await routes.get('get /api/payroll/drafts')(req,res);
 assert.ok(seen.length>=5);
 await assert.rejects(routes.get('get /api/imports/batches')({...req,user:{...user,company_id:tenant}},res),/company/i);
});
