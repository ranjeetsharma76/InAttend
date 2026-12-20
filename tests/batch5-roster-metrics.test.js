import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateRosterMetrics} from '../server/modules/digest/rosterMetrics.js';

test('digest roster metrics use published overnight capture windows, grace and leave conflicts',async()=>{
 const base={capture_start:'2026-12-01T15:00:00.000Z',shift_start:'2026-12-01T16:30:00.000Z',shift_end:'2026-12-02T01:30:00.000Z',capture_end:'2026-12-02T03:00:00.000Z',punch_mode:'FIRST_LAST',grace_minutes:10,half_day_minutes:240,min_present_minutes:420};
 const rosters=[{...base,employee_id:'a'},{...base,employee_id:'b'}];
 const punches=[{id:'1',employee_id:'a',occurred_at:'2026-12-01T16:50:00.000Z',direction:'IN'},{id:'2',employee_id:'a',occurred_at:'2026-12-02T01:20:00.000Z',direction:'OUT'},{id:'3',employee_id:'b',occurred_at:'2026-12-01T16:35:00.000Z',direction:'IN'}];
 const db={query:async sql=>sql.includes('FROM active_shift_rosters')?rosters:sql.includes('FROM punches')?punches:[]};
 const result=await calculateRosterMetrics(db,'company',['a','b'],'2026-12-01','Asia/Kolkata');
 assert.deepEqual(result,{'Shift present':0,'Shift late':1,'Shift punch exceptions':1,'Leave/punch conflicts':0});
});

test('digest does not count rejected evidence or flag an open shift and identifies leave conflict',async()=>{
 const {calculateRosterDetails}=await import('../server/modules/digest/rosterMetrics.js');
 const roster={employee_id:'a',capture_start:'2026-12-01T15:00:00.000Z',shift_start:'2026-12-01T16:30:00.000Z',shift_end:'2026-12-02T01:30:00.000Z',capture_end:'2026-12-02T03:00:00.000Z',punch_mode:'FIRST_LAST',grace_minutes:10,half_day_minutes:240,min_present_minutes:420};
 let evidence=[{id:'1',employee_id:'a',occurred_at:'2026-12-01T16:35:00.000Z',direction:'IN',review_status:'REJECTED'}],leaves=[];
 const db={query:async sql=>sql.includes('FROM active_shift_rosters')?[roster]:sql.includes('FROM punches')?evidence:leaves};
 let out=await calculateRosterDetails(db,'c',['a'],'2026-12-01','Asia/Kolkata',Date.parse('2026-12-01T18:00:00Z'));assert.equal(out.metrics['Shift present'],0);assert.equal(out.missing.size,0);
 evidence=[{...evidence[0],review_status:'NONE'}];out=await calculateRosterDetails(db,'c',['a'],'2026-12-01','Asia/Kolkata',Date.parse('2026-12-01T18:00:00Z'));assert.equal(out.missing.size,0);
 leaves=[{employee_id:'a'}];out=await calculateRosterDetails(db,'c',['a'],'2026-12-01','Asia/Kolkata',Date.parse('2026-12-01T18:00:00Z'));assert.equal(out.metrics['Leave/punch conflicts'],1);assert.equal(out.missing.size,0);
});
