import test from 'node:test'
import assert from 'node:assert/strict'
import {approvalDate} from '../src/lib/approvalDate.ts'

test('manager preview accepts a loan recovery month alongside dated requests',()=>{
  assert.equal(approvalDate('2027-04'),'Apr 2027')
  assert.equal(approvalDate('2026-12-22'),'22 Dec')
  assert.equal(approvalDate('2026-12-22T23:59:00Z'),'22 Dec')
  for(const value of [null,undefined,'','2026-13','2026-02-30','invalid']){
    assert.equal(approvalDate(value),'—')
  }
})
