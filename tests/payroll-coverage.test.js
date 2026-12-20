import test from 'node:test';
import assert from 'node:assert/strict';
import {payrollCoverage} from '../server/payroll-coverage.js';

test('coverage classifies by historical site-local date and capture windows',async()=>{
 const punches=[{id:'p1',employee_id:'e1',occurred_at:'2026-01-01T00:30:00.000Z'},{id:'p2',employee_id:'e2',occurred_at:'2025-12-31T20:00:00.000Z'},{id:'p3',employee_id:'e3',occurred_at:'2025-12-15T10:00:00.000Z'}];
 const assignments=[{employee_id:'e1',site_id:'s1',effective_from:'2020-01-01',effective_to:null,time_zone:'Asia/Kolkata'},{employee_id:'e2',site_id:'s2',effective_from:'2020-01-01',effective_to:null,time_zone:'Asia/Kolkata'}];
 const zones=[{site_id:'s1',effective_from:'2020-01-01',time_zone:'America/Los_Angeles'}],rosters=[{employee_id:'e1',capture_start:'2026-01-01T00:00:00.000Z',capture_end:'2026-01-01T01:00:00.000Z'}];
 const q=async sql=>sql.includes('FROM punches')?punches:sql.includes('FROM employee_assignments')?assignments:sql.includes('FROM site_time_zones')?zones:rosters;
 const result=await payrollCoverage(q,'company','2025-12');assert.equal(result.matched,1);assert.equal(result.outsideCount,0);assert.equal(result.uncertainSite,1);assert.equal(result.uncertain[0].id,'p3');
 const withoutRoster=await payrollCoverage(async sql=>sql.includes('FROM active_shift_rosters')?[]:q(sql),'company','2025-12');assert.equal(withoutRoster.outsideCount,1);assert.equal(withoutRoster.outside[0].siteDate,'2025-12-31');
});
