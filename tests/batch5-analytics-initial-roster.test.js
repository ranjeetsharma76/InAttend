import test from 'node:test';
import assert from 'node:assert/strict';
import {computeWorkingDayCoverage} from '../server/modules/attendance/analyticsCoverage.js';
import {publishInitialRoster} from '../server/modules/onboarding/initialRoster.js';

test('analytics coverage counts employee working days using site schedules, holidays and approved leave',()=>{
 const days=[{date:'2026-12-04',presentSet:new Set(['a','b']),onLeaveSet:new Set()},{date:'2026-12-05',presentSet:new Set(['a']),onLeaveSet:new Set(['b'])},{date:'2026-12-06',presentSet:new Set(),onLeaveSet:new Set()}];
 const rules={a:{'2026-12-04':[5],'2026-12-05':[],'2026-12-06':[]},b:{'2026-12-04':[],'2026-12-05':[],'2026-12-06':[]}};
 assert.deepEqual(computeWorkingDayCoverage(days,['a','b'],rules,new Set(['2026-12-06'])),{expectedEmployeeDays:2,presentEmployeeDays:2,percentage:100});
});

test('initial roster honors site weekly offs and timezone, and blocks closed periods',async()=>{
 const inserted=[];let locked=false;
 const q=async(sql,args=[])=>{
  if(sql.includes('FROM shift_masters'))return [{id:'shift',version:1,status:'Active',start_time:'09:00',end_time:'18:00',capture_before_minutes:60,capture_after_minutes:90,grace_minutes:10,min_rest_hours:11,break_minutes:30,half_day_minutes:240,min_present_minutes:420}];
  if(sql.includes('FROM employee_assignments a JOIN sites'))return [{id:'site',time_zone:'Asia/Kolkata'}];
  if(sql.includes('FROM employee_assignments'))return [{site_id:'site',effective_from:'2020-01-01',effective_to:null}];
  if(sql.includes('FROM site_weekly_off_policies'))return [{site_id:'site',effective_from:'2020-01-01',weekly_off_json:'[5]'}];
  if(sql.includes('FROM leave_calendars'))return [{weekly_off_days:'[0,6]'}];
  if(sql.includes('FROM payroll_period_drafts'))return locked?[{period:'2026-12'}]:[];
  if(sql.startsWith('INSERT INTO shift_rosters')){inserted.push(args);return []};return [];
 };
 const input={company:'company',employeeId:'e',shiftId:'shift',startDate:'2026-12-01',user:{id:'u',permissions:['attendance.write']},siteScope:null};
 assert.equal(await publishInitialRoster(q,input),7);assert.ok(inserted.every(row=>new Date(row[3]+'T12:00:00Z').getUTCDay()!==5));assert.equal(inserted[0][4],'2026-12-01T03:30:00.000Z');
 locked=true;await assert.rejects(()=>publishInitialRoster(q,input),/locked/);await assert.rejects(()=>publishInitialRoster(q,{...input,user:{id:'x',permissions:[]}}),/permission/);
});
