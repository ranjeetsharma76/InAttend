import test from 'node:test';
import assert from 'node:assert/strict';
import {employeeWeeklyOffByDate} from '../server/modules/onboarding/siteWeeklyOff.js';
import {calculateLeaveDays} from '../server/domain/leave.js';

test('site weekly off versions follow historical employee assignments and affect leave days',async()=>{
 const q=async sql=>sql.includes('FROM employee_assignments')?[{site_id:'A',effective_from:'2026-12-01',effective_to:'2026-12-05'},{site_id:'B',effective_from:'2026-12-06',effective_to:null}]:sql.includes('FROM site_weekly_off_policies')?[{site_id:'B',effective_from:'2026-12-06',weekly_off_json:'[0]'},{site_id:'A',effective_from:'2026-12-01',weekly_off_json:'[6]'}]:[{weekly_off_days:'[0,6]'}];
 const rules=await employeeWeeklyOffByDate(q,'company','employee','2026-12-05','2026-12-07');assert.deepEqual(rules['2026-12-05'],[6]);assert.deepEqual(rules['2026-12-06'],[0]);
 const result=calculateLeaveDays({from:'2026-12-05',to:'2026-12-07',weeklyOffDays:[],weeklyOffByDate:rules,holidays:[]});assert.equal(result.leaveDays,1);
 await assert.rejects(()=>employeeWeeklyOffByDate(q,'company','employee','2020-01-01','2026-12-07'),/Invalid calendar range/);
});

test('batch weekly offs respect different sites and explicit shift overrides',async()=>{
 const {employeeWeeklyOffMatrix}=await import('../server/modules/onboarding/siteWeeklyOff.js');
 const q=async sql=>sql.includes('FROM employee_assignments')?[{employee_id:'a',site_id:'A',effective_from:'2026-01-01',effective_to:null},{employee_id:'b',site_id:'B',effective_from:'2026-01-01',effective_to:null}]:sql.includes('FROM site_weekly_off_policies')?[{site_id:'A',effective_from:'2026-01-01',weekly_off_json:'[0]'},{site_id:'B',effective_from:'2026-01-01',weekly_off_json:'[6]'}]:sql.includes('FROM employee_shift_assignments')?[{employee_id:'a',effective_from:'2026-12-06',effective_to:null,weekly_off_json:'[2]'}]:[{weekly_off_days:'[0,6]'}];
 const days=await employeeWeeklyOffMatrix(q,'company',['a','b'],'2026-12-05','2026-12-06');assert.deepEqual(days.a['2026-12-05'],[0]);assert.deepEqual(days.a['2026-12-06'],[2]);assert.deepEqual(days.b['2026-12-05'],[6]);
});
