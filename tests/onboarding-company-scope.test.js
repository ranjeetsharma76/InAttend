import test from 'node:test';
import assert from 'node:assert/strict';
import {registerOnboardingProgressRoutes} from '../server/modules/onboarding/progressRoutes.js';
import {registerSetupApplyRoutes} from '../server/modules/onboarding/setupApplyRoutes.js';
import {registerWeeklyOffResolutionRoutes} from '../server/modules/onboarding/weeklyOffResolutionRoutes.js';

const company='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const tenant='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const site='cccccccc-cccc-4ccc-8ccc-cccccccccccc';

test('onboarding and weekly-off routes use authenticated tenant and company connections',async()=>{
 const routes=new Map(),seen=[];
 const app={};for(const method of ['get','post','put'])app[method]=(path,...handlers)=>routes.set(`${method} ${path}`,handlers.at(-1));
 const db={provider:'sqlite',query(){throw Error('shared query used')},transaction(){throw Error('shared transaction used')},
  async scopedTransaction(identity,fn){seen.push(identity);assert.equal(identity.company_id,company);assert.equal(identity.tenant_id,tenant);
   return fn(async sql=>{
    if(sql.includes('SELECT time_zone FROM sites'))return [{time_zone:'Asia/Kolkata'}];
    if(sql.includes('SELECT draft_json,row_version'))return [{draft_json:'{"enableQr":false}',row_version:1}];
    return [];
   });
  }};
 const deps={db,auth:()=>{},canAtSite:()=>()=>{},wrap:fn=>fn,audit:async()=>{}};
 registerOnboardingProgressRoutes(app,deps);registerSetupApplyRoutes(app,deps);registerWeeklyOffResolutionRoutes(app,deps);
 const user={id:'user',company_id:company,tenant_id:tenant,companies:[company],roles:['system_admin']};
 const res={json(value){return value},status(){return this}};
 const state=await routes.get('get /api/onboarding/state')({user},res);
 assert.equal(state.rowVersion,0);
 const conflicts=await routes.get('get /api/rosters/weekly-off-conflicts')({user,query:{siteId:site},siteScope:null},res);
 assert.equal(conflicts.total,0);
 await assert.rejects(routes.get('post /api/onboarding/enable-qr')({user,body:{rowVersion:1}},res),/Select and save optional QR/);
 assert.ok(seen.length>=4);
 const wrong={...user,company_id:site};
 await assert.rejects(routes.get('get /api/onboarding/state')({user:wrong},res),/company/i);
});
