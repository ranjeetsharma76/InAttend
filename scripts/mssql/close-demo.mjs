// Synthetic P8 fixture only. Never run against the office service.
import {start} from './exercise-companies.mjs'
import {createRequire} from 'node:module'
import {rosterReview} from '../../shared/finance/sealChecks.js'
import {parseEnv} from 'node:util'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'

const target=process.argv[2]
assert.match(target||'',/^InAttend_Restore_[a-f0-9]{32}$/)
const env=parseEnv(readFileSync('.env.mssql','utf8'))
assert.ok(!env.INATTEND_COMPANY_DB_URLS && env.INATTEND_SINGLE_SQL_COMPANIES)
assert.equal(env.DATABASE_URL.match(/(?:Database|Initial Catalog)=/gi)?.length,1)
assert.ok(env.DATABASE_URL.includes('Database=InAttend;'))
env.DATABASE_URL=env.DATABASE_URL.replace('Database=InAttend;','Database='+target+';')
const accounts=JSON.parse(readFileSync('.data/p8-accounts.json','utf8'))
const {chromium}=createRequire(new URL('../../.data/p19/package.json',import.meta.url))('playwright-core')
let browser
const {origin,stop}=await start(env)
const period='2026-10',effectiveFrom=period+'-01',reason='Synthetic October close rehearsal'
const dates=Array.from({length:31},(_,i)=>period+'-'+String(i+1).padStart(2,'0')).filter(d=>![0,6].includes(new Date(d).getUTCDay()))
const passwordFor=user=>user==='localadmin'?readFileSync('.data/localadmin.txt','utf8').trim():accounts[user].password
const failures=[]
async function openPage(user,path){
  const page=await browser.newPage({viewport:{width:1500,height:950}})
  page.setDefaultTimeout(10000)
  page.on('pageerror',err=>failures.push(err.name))
  page.on('response',r=>{
    const route=new URL(r.url()).pathname
    if(r.status()>=400&&!(route==='/api/session/bootstrap'&&r.status()===401))failures.push([route,r.status()])
  })
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
  await page.goto(origin)
  await page.locator('[autocomplete=username]').fill(user)
  const input=page.locator('[autocomplete=current-password]')
  await input.fill(passwordFor(user))
  await input.press('Enter')
  await page.locator('.sidebar nav a').first().waitFor()
  await page.goto(origin+'/#/'+path)
  return page
}
const button=(page,name)=>page.getByRole('button',{name,exact:true})
async function sign(user,employeeNumber,other){
  const page=await openPage(user,'site/home')
  for(const name of ['people','attendance','leave','payroll']){
    await page.locator('.sidebar nav a[href="#/site/'+name+'"]').click()
    await page.waitForTimeout(550)
    if(name==='attendance'){
      for(const label of ['Roster Planner (Week & Month)','Daily Inspector']){
        await page.getByRole('tab',{name:label,exact:true}).click()
        await page.waitForTimeout(600)
      }
    }
    assert.equal(await page.locator('.error-boundary-card').count(),0)
  }
  await page.locator('.content input[type=month]').fill(period)
  await button(page,'Find versions').click()
  await page.getByLabel('Saved version').selectOption({index:1})
  await page.getByText(employeeNumber,{exact:true}).waitFor()
  assert.equal(await page.getByText(other,{exact:true}).count(),0)
  await button(page,'Sign off').click()
  const form=page.locator('#sign-site-form')
  await form.locator('input[required]:not([type=checkbox])').fill(reason)
  for(const box of await form.locator('input[type=checkbox]').all())await box.check()
  await button(page,'Record site sign-off').click()
  await page.getByText('Signed',{exact:true}).first().waitFor()
  return page
}
async function login(username){
  let cookie=''
  async function call(path,body,expected){
    const r=await fetch(origin+'/api/'+path,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(30000),
      headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify(body)})
    if(expected){assert.equal(r.status,expected,path+' returned '+r.status);return}
    if(!r.ok)throw Error(path+' '+r.status+' '+(await r.text()).slice(0,180))
    if(path==='login')cookie=r.headers.get('set-cookie').split(';')[0]
    if(r.status!==204)return r.json()
  }
  await call('login',{username,password:passwordFor(username)})
  assert.equal((await call('me')).company.name,'InAttend Demo')
  return call
}
async function run(){
  const admin=await login('localadmin'),reviewer=await login('p8review')
  if(process.argv.includes('--tax')||process.argv.includes('--quarter')){
    browser=await chromium.launch({channel:'chrome'})
    const {checkTax}=await import('./tax-demo.mjs')
    await checkTax({admin,reviewer,openPage,button,quarter:process.argv.includes('--quarter')})
    assert.deepEqual(failures,[])
    return
  }
  if(process.argv.includes('--revisions')){
    browser=await chromium.launch({channel:'chrome'})
    const {checkRevisions}=await import('./revisions-demo.mjs')
    await checkRevisions({admin,reviewer,openPage,button})
    assert.deepEqual(failures,[])
    return
  }
  if(process.argv.includes('--beneficiaries')){
    browser=await chromium.launch({channel:'chrome'})
    const {checkBeneficiaries}=await import('./beneficiaries-demo.mjs')
    await checkBeneficiaries({admin,reviewer,openPage,button})
    assert.deepEqual(failures,[])
    return
  }
  const exportsDemo=process.argv.includes('--exports') ? await import('./exports-demo.mjs') : null
  const corrections=process.argv.includes('--corrections')
  let sessions
  if(corrections){
    browser??=await chromium.launch({channel:'chrome'})
    const {exerciseCorrections}=await import('./corrections-demo.mjs')
    sessions=await exerciseCorrections({admin,reviewer,openPage,button,failures})
    assert.deepEqual(failures,[])
  }
  const sites=await admin('org/sites'),users=await admin('access/assignments')
  const templates=await admin('salary/templates'),masters=await admin('shifts/masters')
  const staff=await admin('employees')
  assert.equal(staff.length,6)
  assert.equal(sites.length,2)
  assert.equal((await admin('payroll-runs')).some(r=>r.period===period),false)
  const operators=[]
  for(const [i,username] of ['demoasha','demodev'].entries()){
    const siteId=sites.find(s=>s.code===(i?'MHDEMO':'MAIN')).id
    await admin('access/assignments',{role:'hr_admin',userId:users.find(u=>u.username===username).id,siteId})
    const operator=await login(username)
    assert.deepEqual((await operator('org/sites')).map(s=>s.id),[siteId])
    const employeeNumber='P20-00'+(i+1)
    const {id:employeeId}=await admin('employees',{employeeNumber,firstName:'Demo',lastName:i?'West':'South',hireDate:effectiveFrom,siteId,email:employeeNumber+'@example.invalid'})
    await admin('salary/employees/'+employeeId,{templateId:templates.find(t=>t.code==='DEMO_STAFF').id,annualCtc:i?480000:(exportsDemo?180000:840000),...exportsDemo?.syntheticDetails(i),effectiveFrom,taxRegime:'new',pfEnabled:true,pfCapped:true,esiEnabled:true,ptEnabled:true,revisionReason:reason})
    const recipient='p20staff'+i
    accounts[recipient]={password:'Aa9!'+randomUUID()}
    await admin('employee-accounts',{employeeId,username:recipient,password:passwordFor(recipient),role:'employee',notifyEmployee:false,notifyHr:false,notifyManager:false})
    await admin('rosters/from-master',{employeeId,dates,shiftMasterId:masters.find(m=>m.code===(i?'P8_MH':'DEMO_DAY')&&m.status==='Active').id,status:'Published'})
    for(const day of dates)for(const direction of ['IN','OUT']){
      await admin('punches',{employeeId,occurredAt:day+(direction==='IN'?'T09:00:00':'T18:00:00')+'+05:30',direction})
    }
    operators.push({operator,employeeNumber,siteId,username,employeeId,recipient,net:i?36200:66200})
    console.log('Prepared',employeeNumber,dates.length,'shifts')
  }
  await admin('payroll/policies',{effectiveFrom,reason})
  const draft='payroll/drafts/'+(await admin('payroll/drafts',{period})).id
  const {id:snapshotId}=await admin(draft+'/snapshots',{})
  await admin(draft+'/reconciliation',{state:'Closing',reasonCode:'review',reason})
  await admin(draft+'/site-signoffs/require',{reason})
  const {id:versionId,blockers}=await admin(draft+'/calculation-versions',{snapshotId})
  assert.deepEqual(blockers,[rosterReview])
  const {snapshot}=await reviewer('payroll/snapshots/'+snapshotId+'/export')
  assert.equal(snapshot.shifts.length,44)
  for(const {employeeId} of operators){
    const shifts=snapshot.shifts.filter(s=>s.employee_id===employeeId)
    assert.deepEqual(shifts.map(s=>s.shift_date),dates)
    for(const shift of shifts){
      assert.deepEqual(shift.punches.map(p=>p.direction),['IN','OUT'])
      assert.deepEqual(shift.punches.map(p=>Date.parse(p.occurred_at)),[Date.parse(shift.shift_start),Date.parse(shift.shift_end)])
    }
  }
  const seal={calculationVersionId:versionId,rosterComplete:true,certify:true,reason}
  const signoffs=draft+'/site-signoffs'
  const {version}=await reviewer('payroll/calculation-versions/'+versionId)
  const rows=version.calculation.records
  assert.equal(rows.length,2)
  for(const row of rows){
    assert.equal(row.shiftCount,dates.length)
    assert.equal(row.payableDays,31)
    assert.equal(row.evidenceIssues,0)
  }
  await admin(draft+'/seal',seal,403)
  browser??=await chromium.launch({channel:'chrome'})
  for(const entry of operators){
    const {operator,siteId,employeeNumber,username}=entry
    const other=operators.find(s=>s.siteId!==siteId)
    const outcomes=await operator('attendance/outcomes?from='+effectiveFrom+'&to='+period+'-31')
    assert.equal(outcomes.items.length,dates.length)
    assert.ok(outcomes.items.every(item=>item.employeeNumber===employeeNumber&&item.punchCount===2))
    assert.deepEqual(outcomes.sites.map(site=>site.id),[siteId])
    const preview=await operator('payroll/site-calculation?period='+period)
    assert.deepEqual(preview.records.map(r=>r.employeeNumber),[employeeNumber])
    await operator('payroll/site-manual?period='+period,undefined,404)
    assert.deepEqual(await operator(draft+'/arrears'),[])
    const calc=await operator('payroll/site-calculation-versions/'+versionId)
    assert.deepEqual(calc.records.map(r=>r.employeeNumber),[employeeNumber])
    const status=await operator(signoffs+'?versionId='+versionId)
    assert.deepEqual(status.sites.map(s=>s.siteId),[siteId])
    assert.equal(status.sites[0].eligibleCount,1)
    assert.equal(status.sites[0].excludedCount,0)
    await operator(signoffs,{versionId,siteId:other.siteId,reason,certify:true,acknowledgeExcluded:true},404)
    await reviewer(draft+'/seal',seal,409)
    entry.site=await sign(username,employeeNumber,other.employeeNumber)
    if(employeeNumber==='P20-001'){
      const signed=await operator(signoffs+'?versionId='+versionId)
      const withdraw='payroll/site-signoffs/'+signed.sites[0].signoffId+'/withdraw'
      await other.operator(withdraw,{reason},404)
      await operator(withdraw,{reason})
      await operator(signoffs,{versionId,siteId,reason,certify:true,acknowledgeExcluded:true})
    }
    console.log('Site signed',employeeNumber)
  }
  const checks=await reviewer(signoffs+'?versionId='+versionId)
  assert.equal(checks.sites.length,2)
  assert.ok(checks.sites.every(s=>s.current))
  await reviewer(draft+'/seal',seal)
  console.log('Independent seal complete')
  const run=await admin('payroll-runs',{period,notes:reason})
  assert.equal(run.generatedCount,2)
  const path='payroll-runs/'+run.id
  const details=await reviewer(path)
  if(exportsDemo){
    for(const person of operators)person.net=details.payslips.find(p=>p.employeeNumber===person.employeeNumber).netPay
    assert.equal(operators[1].net,36200)
    assert.ok(operators[0].net>0&&operators[0].net<15000)
  }else{
    assert.equal(details.run.total_net_pay,102400)
    assert.deepEqual(details.payslips.map(p=>p.netPay).sort(),[36200,66200])
  }
  for(const {operator,employeeNumber,site} of operators){
    const visible=await operator('payroll/site-sealed?period='+period)
    assert.deepEqual(visible.records.map(r=>r.employeeNumber),[employeeNumber])
    await site.getByRole('tab',{name:'Site Preview & Sealed'}).click()
    await site.locator('.content input[type=month]').last().fill(period)
    await button(site,'View payroll').click()
    await site.getByText(employeeNumber,{exact:true}).first().waitFor()
    await site.close()
  }
  const page=sessions?.checker??await openPage('p8review','hr/payroll')
  if(sessions){
    await page.reload()
    await page.getByRole('tab',{name:'Pay Runs & Payslips'}).click()
  }
  await page.locator('tr').filter({hasText:'October 2026'}).getByRole('button',{name:'Open pay run'}).click()
  if(exportsDemo)await exportsDemo.preview({page,button,reviewer,run,openPage})
  await button(page,'Approve pay run').click()
  if(corrections){
    await button(page,'Reopen draft').click()
    await page.getByText(/Pay run reopened to Draft/).waitFor()
    const reopened=await admin(path)
    assert.equal(reopened.run.status,'Draft')
    assert.ok(reopened.payslips.every(p=>p.status==='Draft'))
    const preparer=sessions.maker
    await preparer.reload()
    await preparer.getByRole('tab',{name:'Pay Runs & Payslips'}).click()
    await button(preparer.locator('tr').filter({hasText:'October 2026'}),'Open pay run').click()
    await button(preparer.locator('tr').filter({hasText:operators[0].employeeNumber}),'Adjust').click()
    await preparer.getByLabel(/Expense reimbursement/).fill('100')
    await preparer.getByLabel(/Adjustment note/).fill('P21 omitted travel expense')
    await button(preparer,'Save adjustments').click()
    await preparer.getByText(/Updated payslip adjustments/).waitFor()
    operators[0].net+=100
    assert.equal((await reviewer(path)).run.total_net_pay,102500)
    await preparer.close()
    await page.reload()
    await button(page.locator('tr').filter({hasText:'October 2026'}),'Open pay run').click()
    await button(page,'Approve pay run').click()
    console.log('Reopened approved October run, corrected reimbursement and requested re-approval')
  }
  await button(page,'Publish payslips').click()
  await page.getByText(/Locked · Published/).first().waitFor()
  const result=await admin(path)
  assert.equal(result.run.status,'Published')
  assert.equal(result.run.total_net_pay,operators.reduce((sum,p)=>sum+p.net,0))
  if(exportsDemo)await exportsDemo.verify({page,button,admin,reviewer,result})
  await admin(path+'/status',{status:'Draft'},409)
  assert.ok(result.payslips.every(p=>p.status==='Published'&&p.payableDays===31))
  for(const {employeeNumber,recipient,net} of operators){
    const employee=await openPage(recipient,'my/payslips')
    await button(employee,'Show amounts').click()
    const row=employee.locator('tr').filter({hasText:'October 2026'})
    await row.waitFor()
    assert.ok((await row.innerText()).includes(net.toLocaleString('en-IN')))
    const [pdf]=await Promise.all([employee.waitForEvent('download'),row.getByRole('button',{name:/Download .* PDF$/}).click()])
    assert.ok(pdf.suggestedFilename().includes(employeeNumber))
    assert.equal(readFileSync(await pdf.path()).subarray(0,4).toString(),'%PDF')
    await employee.close()
    console.log(employeeNumber,'retrieved October payslip',net)
  }
  assert.deepEqual(failures,[])
  console.log('Two site sign-offs, independent seal and publication passed. Two payslips, INR',result.run.total_net_pay)
}
try{await run()}finally{try{await browser?.close()}finally{await stop()}}
