import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateLeaveDays } from '../server/domain/leave.js';
import { buildPayrollHandoff } from '../server/domain/payroll.js';
import { summarizePunches,previewShift } from '../server/domain/attendance.js';

test('shift preview handles cross-midnight punches and preserves exceptions',()=>{
 const config={shiftStartUtc:'2026-12-21T16:30:00.000Z',shiftEndUtc:'2026-12-22T00:30:00.000Z',captureStartUtc:'2026-12-21T15:30:00.000Z',captureEndUtc:'2026-12-22T01:30:00.000Z',punches:[{id:'a',occurred_at:'2026-12-21T16:40:00.000Z',direction:'IN'},{id:'b',occurred_at:'2026-12-22T00:25:00.000Z',direction:'OUT'}]};
 const result=previewShift(config);assert.equal(result.workedMinutes,465);assert.equal(result.lateMinutes,10);assert.equal(result.earlyMinutes,5);assert.deepEqual(result.exceptions,[]);
 assert.throws(()=>previewShift({...config,captureEndUtc:config.shiftStartUtc}));
});

test('attendance pairs punches in timestamp order and reports incomplete evidence', () => {
  const result=summarizePunches([{id:'2',occurred_at:'2026-12-10T12:00:00.000Z',direction:'OUT'},{id:'1',occurred_at:'2026-12-10T08:00:00.000Z',direction:'IN'},{id:'3',occurred_at:'2026-12-10T13:00:00.000Z',direction:'IN'}]);
  assert.equal(result.workedMinutes,240);
  assert.deepEqual(result.exceptions,['Missing OUT punch']);
  assert.deepEqual(summarizePunches([{id:'1',occurred_at:'2026-12-10T08:00:00.000Z',direction:'OUT'}]).exceptions,['OUT without IN']);
});

test('leave excludes weekly offs and mandatory or individually approved holidays', () => {
  const input = {from:'2026-12-21',to:'2026-12-27',weeklyOffDays:[0,6],holidays:[{date:'2026-12-25',type:'mandatory'},{date:'2026-12-24',type:'optional',approvedForEmployee:false},{date:'2026-12-23',type:'restricted',approvedForEmployee:true}]};
  const result = calculateLeaveDays(input);
  assert.equal(result.leaveDays, 3);
  assert.equal(result.days.find(x => x.date === '2026-12-24').classification, 'leave');
  assert.equal(result.days.find(x => x.date === '2026-12-23').classification, 'holiday');
  assert.throws(() => calculateLeaveDays({...input,from:'2026-02-30'}));
  assert.throws(() => calculateLeaveDays({...input,weeklyOffDays:undefined}));
  assert.throws(() => calculateLeaveDays({...input,to:'2028-01-01'}));
});

test('payroll handoff only accepts closed periods and preserves separate overtime', () => {
  const input = {period:'2026-12',state:'Closed',sealedAt:'2027-01-01T00:00:00Z',records:[{employeeId:'B',workedMinutes:600,approvedOvertimeMinutes:30,leaveDays:1},{employeeId:'A',workedMinutes:300,approvedOvertimeMinutes:0,leaveDays:0.5}]};
  const result = buildPayrollHandoff(input);
  assert.deepEqual(result.records.map(x => x.employeeId), ['A','B']);
  assert.equal(result.records[1].approvedOvertimeMinutes,30);
  assert.throws(() => buildPayrollHandoff({...input,state:'Open'}));
  assert.throws(() => buildPayrollHandoff({...input,records:[input.records[0],input.records[0]]}));
  assert.throws(() => buildPayrollHandoff({...input,records:[{...input.records[0],workedMinutes:-1}]}));
});
