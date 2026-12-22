// Read-only business checks against the local P8/P9 fixture. Only session lifecycle writes.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {X509Certificate} from 'node:crypto'
import {networkInterfaces} from 'node:os'
import {join} from 'node:path'
const lan=process.argv.includes('--lan')
let origin='http://127.0.0.1:3000'
if(lan){
  const cert=new X509Certificate(readFileSync(join(process.env.ProgramFiles,'InAttend','InAttend-LAN.cer')))
  const ip=cert.subjectAltName.match(/IP Address:([0-9.]+)/)?.[1]
  assert.ok(ip && Object.values(networkInterfaces()).flat().some(x=>x.address===ip))
  origin='https://'+ip
}
const accounts=JSON.parse(readFileSync('.data/p8-accounts.json','utf8'))

async function check(username,verify) {
  let cookie=''
  async function api(path,body) {
    const response=await fetch(origin+'/api/'+path,{
      method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{origin,cookie,'Content-Type':'application/json'},body:JSON.stringify(body)
    })
    assert.ok(response.ok,path+' failed with HTTP '+response.status)
    if(path==='login'){
      const header=response.headers.get('set-cookie')
      if(lan)for(const flag of ['secure','httponly','samesite=lax']){
        assert.ok(header.toLowerCase().split(';').map(x=>x.trim()).includes(flag),'Expected '+flag+' cookie')
      }
      cookie=header.split(';')[0]
    }
    if(response.status!==204)return response.json()
  }
  const password=username==='localadmin'?readFileSync('.data/localadmin.txt','utf8').trim():accounts[username].password
  await api('login',{username,password})
  try {
    assert.equal((await api('me')).company.name,'InAttend Demo')
    await verify(api)
  } finally {await api('logout',{})}
  console.log(username,'passed')
}

await check('localadmin',async api=>{
  const diagnostic=await api('system/database/test',{})
  assert.equal(diagnostic.ok,true)
  assert.equal(diagnostic.provider,'mssql')
  assert.equal(diagnostic.schemaVersion,141)
  assert.equal(diagnostic.migrationCount,140)
  const health=await api('system/health')
  assert.equal(health.database.reachable,true)
  assert.equal(health.databaseDetails.databaseName,'InAttend')
  assert.equal(health.databaseDetails.trustedTenantRouting,true)
  assert.equal(health.database.migrations.length,140)
  assert.deepEqual((await api('org/companies')).map(c=>c.name),['InAttend Demo'])
  assert.equal((await api('employees')).length,6)
  assert.deepEqual((await api('org/sites')).map(x=>x.code).sort(),['MAIN','MHDEMO'])
  const runs=await api('payroll-runs')
  const published=runs.find(x=>x.period==='2026-11'&&x.status==='Published')
  assert.equal(Number(published.employee_count),6)
  assert.equal(Number(published.total_net_pay),234934)
  assert.ok(runs.some(x=>x.period==='2026-12'&&x.status==='Draft'))
  assert.ok((await api('payroll/fnf')).items.some(x=>x.employee_number==='P8-006'&&x.status==='Approved'&&Number(x.net_payable)===7920.97))
})
await check('demoasha',async api=>{
  const {payslips}=await api('self/payslips')
  assert.deepEqual(payslips.map(x=>[x.period,x.netPay]),[['2026-11',36200]])
  for(const path of ['leave','regularizations','work-modes','expenses']){
    assert.ok((await api('self/'+path)).some(x=>x.status==='Approved'),path)
  }
  assert.equal(Number((await api('self/leave-balance')).days),11)
  assert.ok((await api('self/loans')).some(x=>x.status==='Active'&&Number(x.emi_amount)===1000))
})
await check('demomira',async api=>{
  for(const [path,status] of [['leave','Approved'],['expenses','Approved'],['loans','Active']]){
    assert.ok((await api('team/'+path)).some(x=>x.employee_id===accounts.demoasha.employee&&x.status===status),path)
  }
})
