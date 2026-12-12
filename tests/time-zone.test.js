import test from 'node:test';
import assert from 'node:assert/strict';
import {zoneDate,zonedDay,zonedMonth} from '../src/lib/time.ts';
import {siteDay} from '../server/domain/site-time.js';
test('attendance day boundaries use the site zone including daylight saving',()=>{
 assert.equal(zoneDate(new Date('2026-01-01T20:00:00Z'),'Asia/Kolkata'),'2026-01-02');
 assert.deepEqual(zonedDay('2026-01-02','Asia/Kolkata'),{date:'2026-01-02',from:'2026-01-01T18:30:00.000Z',to:'2026-01-02T18:30:00.000Z'});
 const spring=zonedDay('2026-03-08','America/New_York');
 assert.equal((Date.parse(spring.to)-Date.parse(spring.from))/3600000,23);
 const autumn=zonedDay('2026-11-01','America/New_York');
 assert.equal((Date.parse(autumn.to)-Date.parse(autumn.from))/3600000,25);
 assert.equal(zonedMonth(2026,0,'Asia/Kolkata').from,'2025-12-31T18:30:00.000Z');
 assert.equal(siteDay('2026-01-02','Asia/Kolkata').from,'2026-01-01T18:30:00.000Z');
});
