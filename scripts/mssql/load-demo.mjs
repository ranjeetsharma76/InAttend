// Bounded loopback-only application load test against the seeded P8 demo.
import fs from 'node:fs'
import assert from 'node:assert/strict'
const origin='http://127.0.0.1:3000'
let cookie=''
async function request(path,body){
  const response=await fetch(origin+'/api/'+path,{
    method:body?'POST':'GET',body:JSON.stringify(body),
    headers:{origin,cookie,'content-type':'application/json'},
    signal:AbortSignal.timeout(30000),redirect:'error'
  })
  assert.ok(response.ok,path+' returned '+response.status)
  if(path==='login') cookie=response.headers.get('set-cookie').split(';')[0]
  return response.status===204?null:response.json()
}
await request('login',{username:'localadmin',password:fs.readFileSync('.data/localadmin.txt','utf8').trim()})
try {
  assert.equal((await request('me')).company.name,'InAttend Demo')
  const routes=[
    ['employees',x=>x.length===6],
    ['org/sites',x=>x.length===2],
    ['payroll-runs',x=>x.some(run=>run.period==='2026-11'&&run.status==='Published')],
    ['heatmap/attendance?scope=org_rollup&month=2026-11&page=1&pageSize=100',x=>x.rows.length===6]
  ]
  const probe=async i=>{
    const [path,valid]=routes[i%routes.length]
    const t=performance.now()
    assert.ok(valid(await request(path)),path+' returned unexpected demo data')
    return performance.now()-t
  }
  for(let i=0;i<routes.length;i++) await probe(i)
  for(const concurrency of [1,4,8,16]){
    const start=performance.now(),times=[]
    for(let batch=0;batch<64/concurrency;batch++){
      times.push(...await Promise.all(Array.from({length:concurrency},(_,i)=>probe(batch*concurrency+i))))
    }
    times.sort((a,b)=>a-b)
    console.log({concurrency,requests:times.length,rps:Math.round(64000/(performance.now()-start)),
      p50:Math.ceil(times[31]),p95:Math.ceil(times[60]),max:Math.ceil(times[63])})
  }
} finally {await request('logout',{})}
