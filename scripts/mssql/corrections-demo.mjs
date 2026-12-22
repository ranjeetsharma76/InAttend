import assert from 'node:assert/strict'
import {sealBlockers} from '../../shared/finance/sealChecks.js'

export async function exerciseCorrections({admin,reviewer,openPage,button,failures}){
  const source='2026-11',target='2026-12'
  const runs=await admin('payroll-runs')
  const published=runs.find(r=>r.period===source)
  const draft=runs.find(r=>r.period===target)
  assert.equal(published.status,'Published')
  assert.equal(draft.status,'Draft')
  const payroll='payroll-runs/'
  const original=await admin(payroll+published.id)
  assert.equal(original.run.total_net_pay,234934)
  const periods=await admin('payroll/drafts')
  const base='payroll/drafts/'+periods.find(d=>d.period===source).id
  const targetId=periods.find(d=>d.period===target).id
  const previous=await admin(base+'/sealed')
  const [maker,checker]=await Promise.all(['localadmin','p8review'].map(u=>openPage(u,'hr/payroll')))
  async function checklist(p){
    await p.reload()
    await p.getByRole('tab',{name:/Attendance Closing/}).click()
    await button(p.locator('tr').filter({hasText:source}),'Open checklist').click()
    await p.locator('.step-btn').first().waitFor()
  }
  async function step(p,label){await p.locator('.step-btn').filter({hasText:label}).click()}
  async function post(p,label,suffix){
    const [response]=await Promise.all([
      p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(suffix)),
      button(p,label).click()
    ])
    if(!response.ok())throw Error(label+' '+response.status()+' '+(await response.text()).slice(0,180))
    if(response.status()!==204)return response.json()
  }
  async function transition(label,code){
    await step(maker,'Review payable days')
    assert.equal(await maker.locator('select[name=code]').inputValue(),code)
    await maker.locator('form.roster-form input[name=reason]').fill('P21 demo attendance correction')
    await post(maker,label,'/reconciliation')
    await maker.getByText(/Payroll period moved to/).first().waitFor()
  }
  await checklist(maker)
  await transition('Reopen sealed month','correction')
  console.log('Reopened November')
  await step(maker,'Verify attendance')
  const snapshot=await post(maker,'Capture snapshot','/snapshots')
  const evidence=await reviewer('payroll/snapshots/'+snapshot.id+'/export')
  assert.equal(evidence.snapshot.shifts.length,126)
  assert.ok(evidence.snapshot.shifts.every(s=>s.punches.length===2&&s.punches[0].direction==='IN'&&s.punches[1].direction==='OUT'))
  await transition('Start Closing','review')
  const version=await post(maker,'Save calculation version','/calculation-versions')
  assert.deepEqual(sealBlockers(version.blockers),[])
  const {version:{calculation}}=await reviewer('payroll/calculation-versions/'+version.id)
  assert.equal(calculation.snapshotId,snapshot.id)
  assert.equal(calculation.records.length,6)
  assert.ok(calculation.records.every(r=>r.payableDays===30&&r.shiftCount===21&&!r.evidenceIssues))
  await checklist(checker)
  await step(checker,'Finalize & export')
  const seal=checker.locator('form').filter({has:checker.locator('[name=roster]')})
  await seal.locator('[name=reason]').fill('P21 independent review of six employees')
  await seal.locator('[name=roster]').check()
  await seal.locator('[name=certify]').check()
  await post(checker,'Seal & lock '+source,'/seal')
  const after=await admin(base+'/sealed')
  assert.deepEqual(after.slice(1),previous)
  assert.equal(after[0].calculation_version_id,version.id)
  console.log('Re-sealed version',version.version,'and retained previous seals')
  async function request(days,minutes){
    await checklist(maker)
    await step(maker,'Review payable days')
    await button(maker,'Add arrears').click()
    const form=maker.locator('#arrears-form')
    await form.locator('select[name=employee]').selectOption({label:'Asha Demo · P8-003'})
    await form.locator('[name=target]').selectOption(targetId)
    await form.locator('[name=days]').fill(String(days))
    await form.locator('[name=minutes]').fill(String(minutes))
    await form.locator('[name=reason]').fill('P21 signed attendance correction')
    const {id}=await post(maker,'Submit for review','/arrears')
    await admin('payroll/arrears/'+id+'/decision',{decision:'Approved',reason:'Self approval must fail'},403)
  }
  async function decide(action){
    await checklist(checker)
    await step(checker,'Review payable days')
    await button(checker,action==='Void adjustment'?'Void':'Review').first().click()
    await checker.getByLabel('Decision reason').fill('P21 independently reviewed')
    await post(checker,action,action==='Void adjustment'?'/void':'/decision')
  }
  async function sync(){
    await maker.reload()
    await maker.getByRole('tab',{name:'Pay Runs & Payslips'}).click()
    await button(maker.locator('tr').filter({hasText:'December 2026'}),'Open pay run').click()
    await post(maker,'Sync attendance','/recalculate')
    const result=await admin(payroll+draft.id)
    return result.payslips.find(p=>p.employeeNumber==='P8-003')
  }
  const before=await sync()
  await request(-1,60)
  assert.equal((await sync()).totalEarnings,before.totalEarnings)
  await decide('Approve')
  const changed=await sync()
  console.log('Before and after',before.totalEarnings,changed.totalEarnings,changed.arrearsDays,changed.arrearsPay)
  assert.equal(changed.arrearsDays,-1)
  assert.equal(changed.arrearsPay,-1001)
  assert.equal(changed.totalEarnings,before.totalEarnings-1001)
  assert.equal(changed.earnings.find(x=>x.code==='OT_ARREARS').amount,231)
  assert.equal(changed.earnings.find(x=>x.code==='ARREARS').amount,-1232)
  assert.equal(changed.overtimePay,before.overtimePay)
  assert.equal((await sync()).totalEarnings,changed.totalEarnings)
  await button(maker.locator('tr').filter({hasText:'P8-003'}),'Adjust').click()
  await maker.getByLabel(/Adjustment note/).fill('P21 preserve signed corrections')
  await button(maker,'Save adjustments').click()
  await maker.getByText(/Updated payslip adjustments/).waitFor()
  const edited=(await admin(payroll+draft.id)).payslips.find(p=>p.id===changed.id)
  assert.equal(edited.arrearsPay,changed.arrearsPay)
  assert.equal(edited.totalEarnings,changed.totalEarnings)
  assert.equal(edited.netPay,changed.netPay)
  await decide('Void adjustment')
  const reset=await sync()
  assert.equal(reset.totalEarnings,before.totalEarnings)
  assert.equal(reset.arrearsDays,before.arrearsDays)
  assert.equal(reset.netPay,before.netPay)
  await request(1,-60)
  await decide('Approve')
  const replacement=await sync()
  assert.equal(replacement.totalEarnings,before.totalEarnings+1001)
  assert.equal(replacement.arrearsPay,1001)
  assert.deepEqual(await admin(payroll+published.id),original)
  console.log('Void restored draft, replacement added INR 1001 and original published pay stayed unchanged')
  return {maker,checker}
}
