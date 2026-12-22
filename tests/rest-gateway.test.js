import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GatewayQueue } from '../server/domain/gateway-queue.js'
import { enqueue, sync } from '../scripts/rest-gateway.mjs'

test('REST reader survives restart, retries offline delivery and distinguishes held and blocked events', async t => {
  const dir = mkdtempSync(join(tmpdir(),'reader-'))
  const path = join(dir,'queue.db')
  let queue = new GatewayQueue(path)
  t.after(() => { queue.close(); rmSync(dir,{recursive:true,force:true}) })
  const event = {externalId:'A',deviceEmployeeCode:'123',occurredAt:'2026-12-18T09:00:00+05:30',direction:'IN'}
  assert.throws(() => enqueue(queue,{...event,image:'reject'}))
  assert.throws(() => enqueue(queue,{...event,occurredAt:'2026-12-18T09:00:00'}))
  for (const externalId of ['A','B','C']) enqueue(queue,{...event,externalId})
  queue.close()
  queue = new GatewayQueue(path)
  assert.equal(enqueue(queue,event).duplicate,true)
  const statuses = [503,201,202,400,503,202,200]
  const server = createServer((req,res) => {
    if (req.headers.authorization !== 'Bearer test') res.writeHead(401)
    else if (req.url === '/api/device-events') res.writeHead(statuses.shift())
    else res.writeHead(req.url === '/api/device-heartbeat' ? 200 : 404)
    res.end()
  })
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  t.after(() => server.close())
  const url = 'http://127.0.0.1:'+server.address().port
  await assert.rejects(sync(queue,url,'wrong'))
  assert.equal((await sync(queue,url,'test')).pending,3)
  assert.deepEqual(await sync(queue,url,'test'),{accepted:1,held:1,blocked:1,pending:0})
  assert.equal((await sync(queue,url,'test')).accepted,0)
  for(const state of ['pending','held','accepted'])assert.equal((await sync(queue,url,'test','B'))[state],1)
  await assert.rejects(sync(queue,url,'test','B'),/held event/)
})
