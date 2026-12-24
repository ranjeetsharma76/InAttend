import test from 'node:test';
import assert from 'node:assert/strict';
import {assertOnBehalfPeriodOpen} from '../server/modules/attendance/onBehalfPeriodGuard.js';
import {sealedPeriodForPunch} from '../server/sealed-time.js';

function queries(period,state){
 return async sql=>{
  if(sql.includes("p.state='Sealed'"))return state==='Sealed'?[{period}]:[];
  if(sql.includes("r.state IN ('Closing','Sealed')"))return [{period}];
  if(sql.includes('FROM active_shift_rosters'))return [];
  if(sql.includes('FROM employee_assignments'))return [{site_id:'site',effective_from:'2020-01-01',effective_to:null,time_zone:'Asia/Kolkata'}];
  if(sql.includes('FROM site_time_zones'))return [{site_id:'site',time_zone:'America/New_York',effective_from:'2026-03-01'}];
  throw Error(`Unexpected query: ${sql}`);
 };
}
const instant='2026-01-31T20:00:00.000Z';
const request={employee_id:'employee',occurred_at:instant,location_note:'Submitted by manager · Site'};
test('manager approvals use the base site zone before the first timezone version',async()=>{
 await assert.rejects(assertOnBehalfPeriodOpen(queries('2026-02','Closing'),'company',request),/2026-02/);
 await assert.doesNotReject(assertOnBehalfPeriodOpen(queries('2026-01','Closing'),'company',request));
 assert.equal(await sealedPeriodForPunch(queries('2026-02','Sealed'),'company','employee',instant),'2026-02');
 assert.equal(await sealedPeriodForPunch(queries('2026-01','Sealed'),'company','employee',instant),null);
});

test('employee requests check both punches and use the roster date across month-end',async()=>{
 const q=queries('2026-02','Closing');
 const pair={employee_id:'employee',occurred_at:'2026-01-31T13:00:00.000Z',pair_out_at:instant};
 await assert.rejects(assertOnBehalfPeriodOpen(q,'company',pair),/2026-02/);
 const overnight=async sql=>sql.includes('FROM active_shift_rosters')?[{shift_date:'2026-01-31'}]:q(sql);
 await assert.doesNotReject(assertOnBehalfPeriodOpen(overnight,'company',pair));
});
