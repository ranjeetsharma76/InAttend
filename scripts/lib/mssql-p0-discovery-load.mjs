import assert from 'node:assert/strict';
import { discover } from '../../server/bootstrap-discovery.js';

// Fixture-only smoke measurement, not a production capacity benchmark.
export async function measureP0Discovery(db) {
 const durations=[];
 await Promise.all(Array.from({length:4},async()=>{
  for(let n=0;n<5;n++){
   const start=performance.now();
   assert.equal((await discover(db,'login',['p0_b'])).length,1);
   durations.push(performance.now()-start);
  }
 }));
 durations.sort((a,b)=>a-b);
 return {companies:2,concurrentUsers:4,requests:durations.length,
  p50Ms:Math.round(durations[Math.floor((durations.length-1)*0.5)]),p95Ms:Math.round(durations[Math.floor((durations.length-1)*0.95)])};
}
