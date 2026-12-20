import test from 'node:test';
import assert from 'node:assert/strict';
import {registerManagerOnBehalf} from '../server/modules/attendance/managerOnBehalf.js';

for(const provider of ['postgres','mysql',undefined])test(`${String(provider)} on-behalf writes fail closed before database access`,async()=>{
 const routes=new Map();let touched=false;
 const app={get(){},post(path,...handlers){routes.set(path,handlers.at(-1))}};
 const db={provider,scopedTransaction(){touched=true;throw Error('Unexpected database access')}};
 registerManagerOnBehalf(app,{db,auth:()=>{},wrap:fn=>fn,audit:()=>{}});
 for(const path of ['/api/team/requests/on-behalf','/api/team/regularizations/on-behalf']){
  await assert.rejects(routes.get(path)({user:{roles:['manager']}},{}),error=>error.status===409);
 }
 assert.equal(touched,false);
});
