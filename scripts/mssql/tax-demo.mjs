import assert from 'node:assert/strict'
import {jsPDF} from 'jspdf'

// Only invoked by close-demo on a disposable, verified InAttend restore.
export async function checkTax({admin,reviewer,openPage,button,quarter=false}){
  const draft=(await admin('payroll-runs')).find(r=>r.period==='2026-12')
  assert.equal(draft.status,'Draft')
  const path='payroll-runs/'+draft.id
  const e=(await admin('salary/employees')).employees.find(r=>r.employeeNumber==='P8-003')
  const s=e.structure
  await admin('salary/employees/'+e.employeeId,{
    templateId:s.templateId,annualCtc:3000000,effectiveFrom:'2026-12-01',taxRegime:'old',
    revisionReason:'P25 synthetic taxable salary',bankName:s.bankName,bankAccountNo:s.bankAccountNo,
    bankIfsc:s.bankIfsc,uanNumber:s.uanNumber
  })
  const [maker,checker,emp]=await Promise.all([openPage('localadmin','hr/payroll'),
    openPage('p8review','hr/payroll'),openPage('demoasha','my/documents')])
  const tab=(p,name)=>p.getByRole('tab',{name,exact:typeof name==='string'}).click()
  const row=(p,text)=>p.locator('tr').filter({hasText:text})
  async function post(p,locator,suffix){
    const [r]=await Promise.all([p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith(suffix)),locator.click()])
    if(!r.ok())throw Error(suffix+' '+r.status()+' '+(await r.text()).slice(0,140))
    if(r.status()!==204)return r.json()
  }
  async function sync(){
    await maker.reload()
    await tab(maker,'Pay Runs & Payslips')
    await button(row(maker,'December 2026'),'Open pay run').click()
    await post(maker,button(maker,'Sync attendance'),'/recalculate')
    return (await admin(path)).payslips.find(p=>p.employeeId===e.employeeId).taxBreakdown
  }
  const base=await sync()
  assert.ok(base.annualTaxLiability>0)
  console.log('P25 baseline annual liability',base.annualTaxLiability)
  const pdf=new jsPDF()
  pdf.text('P25 synthetic investment proof - demo only',20,20)
  const file='P25-DEMO.pdf'
  await button(emp,'Upload Files').first().click()
  await emp.locator('input[type=file]').first().setInputFiles({name:file,mimeType:'application/pdf',buffer:Buffer.from(pdf.output('arraybuffer'))})
  await post(emp,button(emp,'Save Document'),'/self/documents/batch')
  const [download]=await Promise.all([emp.waitForEvent('download'),button(row(emp,file),'Download').click()])
  const bytes=[]
  for await(const chunk of await download.createReadStream())bytes.push(chunk)
  assert.ok(Buffer.concat(bytes).equals(Buffer.from(pdf.output('arraybuffer'))))
  console.log('P25 synthetic PDF upload and download matched')
  await emp.goto(new URL('/#/my/payslips',emp.url()).href)
  const field=name=>emp.getByLabel(name)
  async function declaration(){
    await emp.reload()
    await tab(emp,'Tax Declarations & Regime')
    await field(/Financial year/).fill('2026-27')
  }
  await declaration()
  assert.equal(await field(/Section 80C/).inputValue(),'0')
  await field(/Chosen tax regime/).selectOption('old')
  await field(/Section 80C/).fill('120000')
  await field(/Section 80D/).fill('25000')
  await field(/Investment proof reference/).fill('Incomplete')
  const submit=()=>post(emp,button(emp,'Submit declaration for HR review'),'/self/tax-declarations')
  const {id}=await submit()
  async function review(action,proof){
    await checker.reload()
    await tab(checker,'Statutory, Bank & F&F')
    await tab(checker,/Tax Proof Approvals/)
    await button(row(checker,'P8-003'),'Review').click()
    const dialog=checker.getByRole('dialog')
    await dialog.getByText(proof,{exact:true}).waitFor()
    await dialog.locator('textarea').fill('P25 synthetic review '+proof)
    await post(checker,button(dialog,action),'/'+id+'/review')
  }
  await review('Reject','Incomplete')
  assert.deepEqual(await sync(),base)
  await declaration()
  assert.equal(await field(/Section 80C/).inputValue(),'120000')
  await field(/Investment proof reference/).fill(file)
  assert.equal((await submit()).id,id)
  await review('Approve & apply',file)
  await reviewer('payroll/tax-declarations/'+id+'/review',{status:'Rejected',reviewNote:'Duplicate decision'},409)
  const status=(status,expected)=>admin(path+'/status',{status,overrideReason:'P25 disposable demo only, synthetic payroll'},expected)
  await status('Approved',409)
  const after=await sync()
  assert.equal(after.declarationId,id)
  assert.equal(after.remainingMonthsInFy,4)
  assert.equal(after.taxableAnnualIncome,after.projectedAnnualIncome-50000-120000-25000)
  const tax=after.taxableAnnualIncome
  const liability=Math.round((12500+Math.min(tax-500000,500000)*0.2+Math.max(tax-1000000,0)*0.3)*1.04)
  assert.ok(tax>500000 && liability<base.annualTaxLiability)
  assert.equal(after.annualTaxLiability,liability)
  const monthly=Math.round((liability-after.ytdTdsPaid)/4)
  console.log('P25 approved annual liability and monthly TDS',liability,monthly)
  async function form(){
    await emp.reload()
    const [response]=await Promise.all([emp.waitForResponse(r=>r.url().includes('/self/form16')),button(emp,'Form 16 (Part B)').click()])
    const dialog=emp.getByRole('dialog')
    await dialog.getByText(/Total TDS Deducted/).waitFor()
    assert.equal(new URL(response.url()).searchParams.get('fy'),'2026-27')
    return response.json()
  }
  await status('Approved',204)
  assert.equal((await form()).monthsCovered,1)
  await status('Published',204)
  const summary=await form()
  assert.equal(summary.employee.id,e.employeeId)
  assert.equal(summary.monthsCovered,2)
  assert.equal(summary.monthly[1].tds,monthly)
  assert.equal(summary.partB.tdsDeductedToDate,monthly+after.ytdTdsPaid)
  assert.equal(summary.partB.chapterVia.total,145000)
  assert.equal(summary.partB.grossSalary,summary.monthly.reduce((n,m)=>n+m.gross,0))
  await button(emp,'Print / Save PDF').waitFor()
  await emp.emulateMedia({media:'print'})
  await emp.getByRole('dialog').getByText(/Total TDS Deducted/).waitFor()
  assert.equal(await button(emp,'Form 16 (Part B)').isVisible(),false)
  assert.ok((await emp.pdf()).length>1000)
  await emp.emulateMedia({media:'screen'})
  const jan=await admin('payroll-runs',{period:'2027-01',payDate:'2027-01-31'})
  const next=(await admin('payroll-runs/'+jan.id)).payslips.find(p=>p.employeeId===e.employeeId)
  assert.equal(next.taxBreakdown.ytdTdsPaid,summary.partB.tdsDeductedToDate)
  assert.equal(next.taxBreakdown.remainingMonthsInFy,3)
  console.log('P25 Form 16 Part B, TDS and January carry-forward passed')
  if(quarter){
    const {checkQuarters}=await import('./quarter-demo.mjs')
    await checkQuarters({admin,reviewer,checker,emp,button,tab,jan,employeeId:e.employeeId})
  }
}
