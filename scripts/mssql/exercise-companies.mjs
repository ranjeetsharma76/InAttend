import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {GatewayQueue} from '../../server/domain/gateway-queue.js'
import {enqueue,sync} from '../rest-gateway.mjs'

export async function start(env){
  const probe=createServer().listen(0,'127.0.0.1')
  await once(probe,'listening')
  const {port}=probe.address()
  await new Promise(resolve=>probe.close(resolve))
  const origin='http://127.0.0.1:'+port
  const child=spawn(process.execPath,['scripts/start-prod.mjs'],{
    windowsHide:true,stdio:['pipe','pipe','pipe'],
    env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,TEMP:process.env.TEMP,...env,PORT:String(port),INATTEND_SERVICE_HOST:'1'}
  })
  const closed=once(child,'close')
  const stop=async()=>{
    if(child.exitCode===null)child.stdin.end('shutdown\n')
    const timer=setTimeout(()=>child.kill(),15000)
    try{await closed}finally{clearTimeout(timer)}
  }
  let cookie=''
  const call=async(path,body,company,method=body?'POST':'GET')=>{
    const r=await fetch(origin+'/api/'+path,{method,redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{origin,cookie,'content-type':'application/json',...(company?{'x-company-id':company}:{})},body:JSON.stringify(body)})
    assert.ok(r.ok,path+' returned '+r.status)
    if(path==='login')cookie=r.headers.get('set-cookie').split(';')[0]
    if(r.status!==204)return r.json()
  }
  try{
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Startup timed out')),30000)
      child.stdout.on('data',chunk=>{if(String(chunk).includes('listening at '+origin)){clearTimeout(timer);resolve()}})
      child.stderr.resume()
      child.once('exit',()=>{clearTimeout(timer);reject(Error('Startup failed'))})
      child.once('error',reject)
    })
    return {call,stop,origin}
  }catch(e){await stop();throw e}
}

export async function exerciseCompanies(env,password,first,limited){
  assert.match(env.DATABASE_URL,/;Database=InAttend_Test_[a-f0-9]{16};/)
  let second
  for(const restart of [false,true]){
    const {call,stop,origin}=await start(env)
    try{
      await call('login',{username:'localadmin',password})
      if(!restart)second=(await call('org/companies',{name:'Second Demo',siteCode:'BETA'})).id
      assert.ok(second&&second!==first)
      const companies=await call('org/companies')
      assert.deepEqual(companies.map(c=>c.id).sort(),[first,second].sort())
      for(const [company,code] of [[first,'MAIN'],[second,'BETA']]){
        await call('session/bootstrap',undefined,company)
        assert.deepEqual((await call('org/sites',undefined,company)).map(s=>s.code),[code])
        if(!restart)await call('optional-holidays',{date:'2027-03-08',name:code,category:'optional'},company)
        assert.deepEqual((await call('optional-holidays',undefined,company)).map(h=>h.name),[code])
        const holiday=await call('leave/holidays',{date:'2027-03-09',name:code},company)
        await call('leave/holidays/'+holiday.id,undefined,company,'DELETE')
        if(!restart)await call('integrations/code-mappings',{scope:'company',externalSource:'GENERIC',category:'SITE',externalCode:'HQ',internalCode:code},company)
        const {mappings}=await call('integrations/code-mappings',undefined,company)
        assert.deepEqual(mappings.map(m=>[m.companyId,m.internalCode]),[[company,code]])
        const mapping=mappings[0]
        const endpoint='integrations/code-mappings/'+mapping.id
        const archived=await call(endpoint+'/archive',{rowVersion:mapping.rowVersion,reason:'Demo check'},company)
        assert.ok(archived.archivedAt)
        const restored=await call(endpoint+'/restore',{rowVersion:archived.rowVersion,reason:'Demo check'},company)
        assert.equal(restored.archivedAt,null)
        assert.deepEqual(await call('employees',undefined,company),[])
      }
      if(restart)await exerciseReader(call,origin,first,second)
      await call('logout',{})
      await call('login',{username:'firstonly',password:limited})
      assert.deepEqual((await call('org/companies')).map(c=>c.id),[first])
      await assert.rejects(call('session/bootstrap',undefined,second),/returned 403/)
      await call('logout',{})
      console.log('SQL company membership, sites, holidays and mapping archive/restore passed',restart?'after restart':'after enrollment')
    }finally{await stop()}
  }
}

async function exerciseReader(call,origin,company,other){
  const {id:employeeId}=await call('employees',{employeeNumber:'SIM001',email:'reader@example.invalid',displayName:'Demo Reader',hireDate:'2025-01-01'},company)
  const {id}=await call('devices',{code:'SIM-P18',name:'Simulator',vendor:'Test'},company)
  const {token}=await call('devices/'+id+'/credential',{},company)
  const queue=new GatewayQueue(':memory:')
  try{
    const event={externalId:'p18-in',deviceEmployeeCode:'SIM001',occurredAt:new Date(Date.now()-3600000).toISOString(),direction:'IN'}
    enqueue(queue,event)
    assert.equal((await sync(queue,origin,token)).held,1)
    await call('devices/'+id+'/mappings',{employeeId,deviceEmployeeCode:event.deviceEmployeeCode},company,'PUT')
    assert.equal((await call('devices/events/reprocess-mapped',{},company)).processed,1)
    assert.equal((await call('devices/events/reprocess-mapped',{},company)).processed,0)
    assert.equal((await sync(queue,origin,token,event.externalId)).accepted,1)
    enqueue(queue,{...event,externalId:'p18-out',direction:'OUT',occurredAt:new Date(Date.now()-60000).toISOString()})
    assert.equal((await sync(queue,origin,token)).accepted,1)
    assert.equal((await call('punches',undefined,company)).filter(p=>p.source==='Device').length,2)
    assert.equal((await call('punches',undefined,other)).length,0)
    await call('devices/'+id+'/credential/revoke',{reason:'End of simulator rehearsal'},company)
    await assert.rejects(sync(queue,origin,token),/check-in failed/)
    console.log('SQL simulator heartbeat, held event, mapping, reprocessing, IN/OUT and revocation passed')
  }finally{queue.close()}
}
