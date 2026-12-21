import test from 'node:test'
import assert from 'node:assert/strict'
import {lanPolicy} from '../server/lan-https.js'

const office={hostname:'DEMO',address:'10.0.2.10',network:'10.0.2.0',prefix:23}
test('LAN transport only accepts local IPv4 with configured authority and matching browser origin',()=>{
  const allow=lanPolicy(office)
  assert.ok(allow('10.0.3.5','demo:443','https://demo'))
  assert.ok(allow('10.0.2.50',office.address))
  assert.equal(allow('10.0.4.1','demo'),false)
  assert.equal(allow('10.0.2.50','demo','https://other'),false)
  assert.equal(allow('10.0.2.50','other'),false)
  assert.throws(()=>lanPolicy({...office,address:'203.0.113.1'}))
  assert.throws(()=>lanPolicy({...office,prefix:0}))
})
