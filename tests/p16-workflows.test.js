import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createApp} from '../server/app.js'
import {openDatabase} from '../server/database.js'
import {registerBulkImportsAndBackups} from '../server/bulk-imports-backups.js'

test('SQL Server maintenance delegates scheduling and recovery to the external operator',async()=>{
  const routes=new Map()
  const add=(path,...handlers)=>routes.set(path,handlers.at(-1))
  const app={get(){},post:add,put:add,delete(){},patch(){}}
  registerBulkImportsAndBackups(app,{db:{provider:'mssql'},can:()=>()=>{},wrap:fn=>fn})
  for(const operation of ['backup-schedule','verify-restore']){
    const handler=routes.get('/api/system/maintenance/'+operation)
    await assert.rejects(handler({body:{}},{}),{status:409})
  }
})

test('create a company, switch and return with separate sites and holiday records',async t=>{
  const db=await openDatabase({sqlitePath:':memory:'})
  const setupKey='0123456789abcdef0123456789abcdef'
  const server=createApp(db,{setupKey}).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(async()=>{server.closeAllConnections();server.close();await db.close()})
  let cookie=''
  async function call(path,body,company){
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{
      method:body?'POST':'GET',headers:{origin:'http://localhost:3000','content-type':'application/json',cookie,...(company?{'x-company-id':company}:{})},body:JSON.stringify(body)})
    assert.ok(r.ok,path+' '+r.status)
    if(path==='login')cookie=r.headers.get('set-cookie').split(';')[0]
    if(r.status!==204)return r.json()
  }
  const account={username:'demo.admin',password:'StrongPassword#1'}
  await call('setup',{...account,companyName:'Alpha',displayName:'Demo',setupKey})
  await call('login',account)
  const first=(await call('me')).company.id
  const second=(await call('org/companies',{name:'Beta',siteName:'Beta site',siteCode:'BETA'})).id
  assert.ok(second&&first&&second!==first)
  assert.deepEqual((await call('org/companies')).map(c=>c.name),['Alpha','Beta'])
  for(const [company,code] of [[first,'MAIN'],[second,'BETA']]){
    assert.deepEqual((await call('org/sites',undefined,company)).map(s=>s.code),[code])
    await call('optional-holidays',{date:'2027-03-08',name:code,category:'optional'},company)
  }
  for(const [company,code] of [[second,'BETA'],[first,'MAIN']]){
    assert.deepEqual((await call('optional-holidays',undefined,company)).map(h=>h.name),[code])
  }
  await call('logout',{})
})
