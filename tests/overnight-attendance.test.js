import test from 'node:test';
import assert from 'node:assert/strict';
import {indexAttendanceDays,rosterDateLookup} from '../server/domain/attendance-days.js';
import {summarizePunches} from '../server/domain/attendance.js';
import {siteDay} from '../server/domain/site-time.js';

const night={employee_id:'night',shift_date:'2026-12-31',status:'Published',
  capture_start:'2026-12-31T15:30:00.000Z',capture_end:'2027-01-01T01:30:00.000Z'};
const punches=[
  {id:'in',employee_id:'night',direction:'IN',occurred_at:'2026-12-31T16:30:00.000Z'},
  {id:'out',employee_id:'night',direction:'OUT',occurred_at:'2027-01-01T00:30:00.000Z'}
];
const local=date=>siteDay(date,'Asia/Kolkata');

test('published night shifts pair across years, including the last punch after midnight UTC',()=>{
  const owner=rosterDateLookup([night]);
  const days=indexAttendanceDays(punches,owner);
  assert.deepEqual(summarizePunches(days('night',night.shift_date,local(night.shift_date))),
    {workedMinutes:480,punchCount:2,exceptions:[]});
  assert.deepEqual(days('night','2027-01-01',local('2027-01-01')),[]);
  assert.equal(owner('night',night.capture_start),night.shift_date);
  assert.equal(owner('night',night.capture_end),undefined);
  assert.equal(owner('other',punches[1].occurred_at),undefined);
});

test('a draft or cancelled shift cannot pair otherwise incomplete site days',()=>{
  for(const status of ['Draft','Cancelled']){
    const days=indexAttendanceDays(punches,rosterDateLookup([{...night,status}]));
    assert.deepEqual(days('night',night.shift_date,local(night.shift_date)),[punches[0]]);
    assert.deepEqual(days('night','2027-01-01',local('2027-01-01')),[punches[1]]);
  }
});
