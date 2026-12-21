import test from 'node:test'
import assert from 'node:assert/strict'
import { rosterReview, sealBlockers } from '../shared/finance/sealChecks.js'

test('roster attestation is manual and unresolved punch errors still block sealing', () => {
  const checks = Object.freeze([rosterReview,'Unpaired punch'])
  assert.deepEqual(sealBlockers(checks),['Unpaired punch'])
  assert.deepEqual(sealBlockers([rosterReview]),[])
  assert.equal(checks.length,2)
})
