import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { GatewayQueue } from '../server/domain/gateway-queue.js'

const id = z.string().trim().min(1).max(128)
const punch = z.object({
  externalId: id, deviceEmployeeCode: id,
  occurredAt: z.string().datetime({offset:true}), direction: z.enum(['IN','OUT'])
}).strict()

export function enqueue(queue, event) {
  return queue.enqueue(punch.parse(event))
}

export async function sync(queue, baseUrl, token, heldId) {
  const options = {baseUrl, token, fetcher: (url, init) => fetch(url, {...init, redirect:'error'})}
  await queue.heartbeat(options)
  return queue.flush({...options,heldId})
}

async function main(command, env) {
  if (!['enqueue','status','sync','reconcile','run'].includes(command)) {
    console.log('node scripts/rest-gateway.mjs enqueue|status|sync|reconcile <externalId>|run (see docs/P18.md)')
    process.exitCode = command === '--help' ? 0 : 1
    return
  }
  const path = env.INATTEND_QUEUE
  if (!path || path === ':memory:') throw Error()
  const queue = new GatewayQueue(path)
  try {
    if (command === 'enqueue') {
      let input = ''
      process.stdin.setEncoding('utf8')
      for await (const part of process.stdin) {
        input += part
        if (input.length > 4096) throw Error()
      }
      console.log(JSON.stringify(enqueue(queue, JSON.parse(input))))
      return
    }
    if (command === 'status') {
      console.log(JSON.stringify(queue.db.prepare('SELECT state, COUNT(*) AS total FROM outbox GROUP BY state').all()))
      return
    }
    const url = new URL(env.INATTEND_URL)
    const token = env.INATTEND_DEVICE_TOKEN
    if (!token || url.href !== url.origin + '/') throw Error()
    if (command === 'reconcile') {
      const result = await sync(queue,url,token,id.parse(process.argv[3]))
      console.log(JSON.stringify(result))
      if (!result.accepted) process.exitCode = 2
      return
    }
    const stop = new AbortController()
    for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => stop.abort())
    let seconds = 5
    do {
      let retry = true
      try {
        const result = await sync(queue, url, token)
        console.log(JSON.stringify(result))
        retry = result.pending > 0 && result.accepted + result.held + result.blocked < 100
        if (command === 'sync') {
          if (result.pending || result.blocked) process.exitCode = 2
          return
        }
      } catch (error) {
        if (command === 'sync') throw error
        console.error('Check-in failed. Retrying.')
      }
      seconds = retry ? Math.min(seconds * 2, 300) : 5
      await delay(seconds * 1000, undefined, {signal:stop.signal}).catch(error => {
        if (!stop.signal.aborted) throw error
      })
    } while (!stop.signal.aborted)
  } finally { queue.close() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2], process.env).catch(() => {
    console.error('Gateway failed. Check configuration, input, queue access and connectivity.')
    process.exitCode = 1
  })
}
