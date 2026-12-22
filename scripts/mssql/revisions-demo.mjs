import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {download} from './exports-demo.mjs'

export async function checkRevisions({admin,reviewer,openPage,button}){
  const endpoint='compensation/revisions'
  const runs=await admin('payroll-runs')
  const closed='payroll-runs/'+runs.find(r=>r.period==='2026-11').id
  const draft=runs.find(r=>r.period==='2026-12')
  const path='payroll-runs/'+draft.id
  const original=await admin(closed)
  assert.equal(original.run.status,'Published')
  assert.equal(draft.status,'Draft')
  const {employees}=await admin('salary/employees')
  const employee=code=>employees.find(e=>e.employeeNumber===code)
  const tab=(page,name)=>page.getByRole('tab',{name,exact:true}).click()
  const [maker,checker]=await Promise.all(['localadmin','p8review'].map(u=>openPage(u,'hr/payroll')))
  const row=(p,code)=>p.locator('tr').filter({hasText:code})
  async function post(p,locator,suffix){
    const [r]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(suffix)),locator.click()])
    if(!r.ok())throw Error(suffix+' '+r.status()+' '+(await r.text()).slice(0,150))
    if(r.status()!==204)return r.json()
  }
  async function revisions(p){
    await p.reload()
    await tab(p,'Increments & Revisions')
    await button(p,'Refresh').first().waitFor()
  }
  async function propose(code,amount,date,ctc=false){
    await revisions(maker)
    await button(maker,'New Salary Revision').click()
    const dialog=maker.getByRole('dialog')
    const id=employee(code).employeeId
    await dialog.locator('select').first().selectOption(id)
    if(ctc)await button(dialog,'New Annual CTC').click()
    await dialog.locator('input[type=number]').first().fill(String(amount))
    await dialog.locator('select').last().selectOption('hr_finance')
    const response=maker.waitForResponse(r=>r.url().endsWith('/revisions/preview')&&r.request().postDataJSON().effectiveFrom===date)
    await dialog.locator('input[type=date]').fill(date)
    const preview=await (await response).json()
    console.log('Preview',code,preview.currentAnnualCtc,preview.proposedAnnualCtc,preview.retroArrears)
    assert.equal(preview.proposedAnnualCtc,ctc?amount:employee(code).structure.annualCtc*(100+amount)/100)
    const saved=await post(maker,button(dialog,'Save as Draft'),'/compensation/revisions')
    await post(maker,button(row(maker,code),'Submit'),'/submit')
    return {id:saved.id,preview}
  }
  async function approve(code){
    for(const [p,stage] of [[maker,'HR'],[checker,'Finance']]){
      await revisions(p)
      await button(row(p,code),'Review ('+stage+')').click()
      await post(p,button(p,'Approve ('+stage+')'),'/decide')
    }
    const published=await post(checker,button(row(checker,code),'Publish'),'/publish')
    console.log('Published',code,published.queuedArrearsCount,published.queuedArrearsTotal)
    const [pdf]=await Promise.all([checker.waitForEvent('download'),button(row(checker,code),'Letter PDF').click()])
    assert.equal(readFileSync(await pdf.path()).subarray(0,4).toString(),'%PDF')
    await pdf.delete()
    return published
  }
  async function sync(){
    await maker.reload()
    await tab(maker,'Pay Runs & Payslips')
    await button(row(maker,'December 2026'),'Open pay run').click()
    await post(maker,button(maker,'Sync attendance'),'/recalculate')
    return admin(path)
  }
  const before=await sync()
  const first=await propose('P8-003',10,'2026-11-16')
  assert.deepEqual(first.preview.retroArrears,[{sourcePeriod:'2026-11',earningsDelta:2000,pfDelta:0,tdsDelta:0,netDelta:2000}])
  const published=await approve('P8-003')
  assert.equal(published.queuedArrearsTotal,2000)
  await admin(endpoint+'/'+first.id+'/publish',{},409)
  await tab(checker,'Retroactive Arrears Queue (1)')
  await row(checker,'P8-003').getByText('Queued',{exact:true}).waitFor()
  const second=await propose('P8-004',510000,'2026-12-01',true)
  assert.deepEqual(second.preview.retroArrears,[])
  await revisions(checker)
  await button(row(checker,'P8-004'),'Review (HR)').click()
  await button(checker,'Return for Edit').click()
  await checker.locator('#rev-decide-form textarea').fill('Adjust proposed annual amount')
  await post(checker,button(checker,'Return to Draft'),'/decide')
  await revisions(maker)
  await button(row(maker,'P8-004'),'Edit').click()
  const edit=maker.getByRole('dialog')
  await edit.getByText(/Adjust proposed annual amount/).waitFor()
  await edit.locator('input[type=number]').first().fill('504000')
  const [change]=await Promise.all([maker.waitForResponse(r=>r.request().method()==='PATCH'),button(edit,'Save changes').click()])
  assert.ok(change.ok(),String(change.status()))
  await edit.waitFor({state:'hidden'})
  await post(maker,button(row(maker,'P8-004'),'Submit'),'/submit')
  assert.equal((await approve('P8-004')).queuedArrearsCount,0)
  const status=path+'/status'
  const overrideReason='P24 disposable database, synthetic payroll only'
  await admin(status,{status:'Approved',overrideReason},409)
  const after=await sync()
  assert.equal(after.run.total_net_pay,before.run.total_net_pay+8000)
  const asha=after.payslips.find(p=>p.employeeNumber==='P8-003')
  assert.equal(asha.annualCtc,528000)
  assert.equal(asha.arrearsPay,2000)
  assert.equal(asha.earnings.filter(e=>e.code==='RETRO_ARREARS').length,1)
  assert.equal(after.payslips.find(p=>p.employeeNumber==='P8-004').annualCtc,504000)
  assert.equal((await sync()).run.total_net_pay,after.run.total_net_pay)
  const register=await download(maker,'Register CSV')
  assert.equal(Number(register.find(r=>r[1]==='P8-003')[12]),2000)
  const updated=(await admin('salary/employees')).employees
  for(const code of ['P8-003','P8-004']){
    const old=employee(code).structure
    const revised=updated.find(e=>e.employeeNumber===code).structure
    for(const key of ['bankAccountNo','bankIfsc','uanNumber'])assert.equal(revised[key],old[key])
  }
  await tab(maker,'Variance Audit')
  await maker.getByLabel('Select payroll run',{exact:true}).selectOption(draft.id)
  const variance=await download(maker,'Variance CSV')
  assert.equal(variance.reduce((n,r)=>n+Number(r[8]),0),after.run.total_net_pay-original.run.total_net_pay)
  assert.equal(Number(variance.find(r=>r[0]==='P8-003')[8]),asha.netPay-36200)
  console.log('Variance and register agree',before.run.total_net_pay,after.run.total_net_pay)
  await revisions(maker)
  await button(maker,'Bulk Increment Cycle').click()
  const bulk=maker.getByRole('dialog')
  await bulk.locator('thead input[type=checkbox]').uncheck()
  for(const code of ['P8-001','P8-002'])await row(bulk,code).locator('input[type=checkbox]').check()
  await bulk.getByLabel('Default % Increment').fill('5')
  await bulk.getByLabel('Effective Date').fill('2027-01-01')
  const batch=await post(maker,button(bulk,'Save Batch as Draft'),'/bulk')
  assert.equal(batch.count,2)
  assert.equal(batch.totalAnnualDelta,84000)
  await post(maker,button(row(maker,'P8-001'),'Submit'),'/submit')
  await revisions(checker)
  await button(row(checker,'P8-001'),'Review (Manager)').click()
  await button(checker,'Reject').click()
  await checker.locator('#rev-decide-form textarea').fill('P24 synthetic cycle declined')
  await post(checker,button(checker,'Reject Revision'),'/decide')
  await row(checker,'P8-001').getByText('Rejected',{exact:true}).waitFor()
  const next=await admin('payroll-runs',{period:'2027-01',notes:'P24 overlap check'})
  const nextPath='payroll-runs/'+next.id
  await admin(status,{status:'Approved',overrideReason},204)
  await admin(status,{status:'Published',overrideReason},204)
  await revisions(checker)
  await tab(checker,'Retroactive Arrears Queue (0)')
  await row(checker,'P8-003').getByText('Applied',{exact:true}).waitFor()
  const queue=(await admin(endpoint)).arrearsQueue
  assert.equal(queue.length,1)
  assert.equal(queue[0].applied_in_run_id,draft.id)
  // January was drafted before December consumed the queue.
  await admin(nextPath+'/status',{status:'Approved',overrideReason},409)
  await admin(nextPath+'/recalculate',{})
  const january=(await reviewer(nextPath)).payslips.find(p=>p.employeeNumber==='P8-003')
  assert.equal(january.annualCtc,528000)
  assert.equal(january.arrearsPay,0)
  assert.ok(!january.earnings.some(e=>e.code==='RETRO_ARREARS'))
  console.log('Bulk rejection, one-time settlement and January recalculation verified')
  assert.deepEqual(await admin(closed),original)
}
