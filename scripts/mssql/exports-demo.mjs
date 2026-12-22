import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseCsv} from '../../shared/imports/csvUtils.js'

export function syntheticDetails(i){
  return {bankName:'Demo Bank',bankAccountNo:'00000000000'+(i+1),bankIfsc:i?'ICIC0000000':'HDFC0000000',
    uanNumber:'00000000000'+(i+1),esiNumber:i?undefined:'0000000001'}
}

export async function download(page,label,scope=page){
  const [file]=await Promise.all([page.waitForEvent('download'),scope.getByRole('button',{name:label,exact:true}).click()])
  const text=readFileSync(await file.path(),'utf8').replace(/^\uFEFF/,'')
  await file.delete()
  console.log('Checked download',label)
  if(label.endsWith('(.txt)'))return text.trim().split(/\r?\n/).map(s=>s.split('#~#'))
  const {rows,headers}=parseCsv(text)
  assert.ok(headers.length>1 && rows.every(r=>r.length===headers.length),label)
  return rows
}

export async function preview({page,button,reviewer,run,openPage}){
  await reviewer('payroll/runs/'+run.id+'/bank-advice/generic.csv',undefined,409)
  const preview=await download(page,'Draft NEFT Preview CSV')
  assert.equal(preview.length,2)
  assert.ok(preview.every(r=>r[0]==='DRAFT PREVIEW'&&r[4].includes('•')))
  const maker=await openPage('localadmin','hr/payroll')
  await button(maker.locator('tr').filter({hasText:'October 2026'}),'Open pay run').click()
  for(const held of [true,false]){
    await button(maker.locator('tr').filter({hasText:'P20-002'}),'Adjust').click()
    await maker.getByLabel(/Place this employee/).setChecked(held)
    await maker.getByLabel(/Adjustment note/).fill(held?'P22 hold payout':'P22 release payout')
    await Promise.all([maker.waitForResponse(r=>r.request().method()==='PATCH'&&r.ok()),button(maker,'Save adjustments').click()])
    await maker.locator('#adjust-slip-form').waitFor({state:'hidden'})
    const rows=await download(maker,'Draft NEFT Preview CSV')
    assert.equal(rows.length,held?1:2)
    if(held)assert.equal(rows[0][1],'P20-001')
  }
  await maker.close()
}

export async function verify({page,button,admin,reviewer,result}){
  const {run,payslips}=result
  const sum=(rows,col)=>rows.reduce((a,r)=>a+Number(r[col]),0)
  const reg=await download(page,'Register CSV')
  const stat=await download(page,'Statutory CSV')
  const neft=await download(page,'NEFT Bank CSV')
  assert.equal(reg.length,2)
  assert.equal(stat.length,2)
  assert.equal(sum(reg,16)-sum(reg,22),run.total_net_pay)
  assert.equal(sum(reg,24),run.total_net_pay)
  for(const p of payslips){
    const row=reg.find(r=>r[1]===p.employeeNumber)
    assert.equal(Number(row[24]),p.netPay)
    assert.equal(row.slice(17,22).reduce((n,x)=>n+Number(x),0),p.totalDeductions)
  }
  function payout(rows,account,ifsc,amount){
    assert.equal(rows.length,2)
    for(const i of [0,1]){
      const details=syntheticDetails(i)
      const row=rows.find(r=>r[account]===details.bankAccountNo)
      assert.equal(row[ifsc],details.bankIfsc)
      assert.equal(Number(row[amount]),payslips.find(p=>p.employeeNumber==='P20-00'+(i+1)).netPay)
    }
    assert.equal(sum(rows,amount),run.total_net_pay)
  }
  payout(neft,4,5,7)
  const tab=name=>page.getByRole('tab',{name,exact:true}).click()
  const select=id=>page.getByLabel('Select payroll run',{exact:true}).selectOption(id)
  const settlement=await admin('payroll/fnf/calculate',{
    employeeId:payslips.find(p=>p.employeeNumber==='P20-002').employeeId,
    separationDate:'2026-12-20',workedDays:5,notes:'P22 synthetic settlement'
  })
  assert.ok(settlement.netPayable>0)
  await reviewer('payroll/fnf/'+settlement.id+'/approve',{})
  await tab('Statutory, Bank & F&F')
  await select(run.id)
  const epf=await download(page,'Download EPF ECR (.txt)')
  const esi=await download(page,'Download ESIC (.csv)')
  const pt=await download(page,'Download PT Register (.csv)')
  assert.equal(epf.length,2)
  assert.equal(sum(epf,6),sum(stat,6))
  assert.equal(sum(epf,7)+sum(epf,8),sum(stat,7))
  assert.equal(esi.length,1)
  assert.ok(sum(esi,4)>0)
  assert.equal(sum(esi,4),sum(stat,9))
  assert.equal(sum(esi,5),sum(stat,10))
  assert.equal(pt.length,2)
  assert.equal(sum(pt,6),sum(stat,11))
  await tab('Bank Advice / NEFT')
  await page.getByText(/Payout matches payroll/).waitFor()
  for(const [bank,...cols] of [['HDFC',2,5,3],['ICICI',2,3,4],['AXIS',3,4,5],['SBI',4,3,5],['GENERIC',3,4,6]]){
    payout(await download(page,'Export '+bank+' CSV'),...cols)
  }
  console.log('Balanced six payment formats',run.total_net_pay)
  const runs=await reviewer('payroll-runs')
  const nov=runs.find(r=>r.period==='2026-11')
  await select(nov.id)
  await page.getByText(/Check beneficiary/).waitFor()
  assert.ok(await button(page,'Export GENERIC CSV').isDisabled())
  await reviewer('payroll-runs/'+nov.id+'/bank-file.csv',undefined,409)
  await reviewer('payroll/runs/'+nov.id+'/statutory/epf-ecr.txt',undefined,409)
  await page.getByRole('tab',{name:/Full & Final/}).click()
  const settlementRows=await download(page,'Bank CSV',page.locator('tr').filter({hasText:'P20-002'}))
  assert.equal(settlementRows.length,1)
  assert.equal(settlementRows[0][3],syntheticDetails(1).bankAccountNo)
  assert.equal(Number(settlementRows[0][6]),settlement.netPayable)
  await tab('Variance Audit')
  await select(runs.find(r=>r.period==='2026-12').id)
  const variance=await download(page,'Variance CSV')
  assert.equal(sum(variance,7),234709)
  assert.equal(sum(variance,6),234934)
  assert.equal(sum(variance,8),-225)
  await tab('LWF · 24Q · Gratuity · Bonus')
  await download(page,'LWF CSV')
  await tab('Form 24Q (Quarterly TDS)')
  await page.getByLabel('Financial year',{exact:true}).fill('2026-27')
  await page.getByLabel('Quarter',{exact:true}).selectOption('Q3')
  const quarterly=await download(page,'Form 24Q CSV')
  assert.equal(quarterly.length,8)
  assert.equal(sum(quarterly,4),8)
  const november=(await reviewer('payroll-runs/'+nov.id)).payslips
  assert.equal(sum(quarterly,5),[...payslips,...november].reduce((n,p)=>n+p.totalEarnings,0))
  await tab('Gratuity Provision (5Y)')
  await download(page,'Gratuity CSV')
  await tab('Statutory Bonus Act')
  await download(page,'Bonus CSV')
}
