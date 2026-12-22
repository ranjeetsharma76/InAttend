import test from 'node:test';
import assert from 'node:assert/strict';
import {swapEligible} from '../server/modules/attendance/swapEligibility.js';

test('swap eligibility closes when a capture window opens and rejects invalid dates',()=>{
 const now=Date.parse('2026-12-22T16:00:00.000Z');
 assert.equal(swapEligible('2026-12-22T16:00:01.000Z',now),true);
 assert.equal(swapEligible('2026-12-22T16:00:00.000Z',now),false);
 assert.equal(swapEligible('2026-12-22T15:59:59.000Z',now),false);
 assert.equal(swapEligible(null,now),false);
});
