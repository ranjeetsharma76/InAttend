import assert from 'node:assert/strict'
import {download} from './exports-demo.mjs'

const sum=(rows,col)=>rows.reduce((n,r)=>n+Number(r[col]),0)
const codes=['001','002','003','004','005','006']
const ifsc='DEMO0000023'

export async function checkBeneficiaries({admin,reviewer,openPage,button}){
  const runs=await admin('payroll-runs')
  const draft=runs.find(r=>r.period==='2026-12')
  const published=runs.find(r=>r.period==='2026-11')
  const path='payroll-runs/'+draft.id
  const original=await reviewer('payroll-runs/'+published.id)
  assert.equal(draft.status,'Draft')
  assert.equal(draft.total_net_pay,234709)
  const {payslips}=await reviewer(path)
  const {employees}=await admin('salary/employees')
  assert.equal(payslips.length,6)
  for(const code of codes){
    const {structure:s}=employees.find(e=>e.employeeNumber==='P8-'+code)
    assert.equal(s.bankAccountNo,'DEMO00000'+code)
    assert.equal(s.bankIfsc,ifsc)
    assert.equal(s.uanNumber,'000000023'+code)
    assert.equal(s.esiNumber,Number(code)>4?'0000023'+code:'')
  }
  const page=await openPage('p8review','hr/payroll')
  const open=async()=>button(page.locator('tr').filter({hasText:'December 2026'}),'Open pay run').click()
  await open()
  const preview=await download(page,'Draft NEFT Preview CSV')
  assert.equal(preview.length,6)
  assert.ok(preview.every(r=>r[0]==='DRAFT PREVIEW'&&r[4].includes('•')&&!r[4].includes('DEMO')))
  assert.equal(sum(preview,7),234709)
  await reviewer('payroll/runs/'+draft.id+'/bank-advice/generic.csv',undefined,409)
  // The unsealed month stays in Draft on the office host. This test runs only on a restore.
  await admin(path+'/status',{status:'Approved'},409)
  const overrideReason='P23 disposable database only, synthetic export rehearsal. '+ 'Test '.repeat(75)+'End of audit reason'
  await admin(path+'/status',{status:'Approved',overrideReason},204)
  const audit=await admin('system/audit-events?category=payroll&q='+draft.id)
  assert.ok(audit.items.some(row=>row.action==='payroll_run.governance_override'&&
    row.target_id.includes(overrideReason+'|blockers=')))
  await page.reload()
  await open()
  const reg=await download(page,'Register CSV')
  const stat=await download(page,'Statutory CSV')
  assert.equal(reg.length,6)
  assert.equal(stat.length,6)
  assert.equal(sum(reg,16)-sum(reg,22),234709)
  assert.equal(sum(reg,24),234709)
  for(const code of codes){
    const row=reg.find(r=>r[1]==='P8-'+code)
    assert.equal(row.slice(17,22).reduce((n,x)=>n+Number(x),0),Number(row[22]))
    assert.equal(stat.find(r=>r[1]===row[1])[4],'000000023'+code)
  }
  function bank(rows,account,routing,amount){
    assert.equal(rows.length,6)
    assert.equal(sum(rows,amount),234709)
    for(const code of codes){
      const row=rows.find(r=>r[account]==='DEMO00000'+code)
      assert.equal(row[routing],ifsc)
      const slip=payslips.find(p=>p.employeeNumber==='P8-'+code)
      assert.ok(row.includes(slip.displayName))
      assert.equal(Number(row[amount]),slip.netPay)
    }
  }
  bank(await download(page,'NEFT Bank CSV'),4,5,7)
  const tab=name=>page.getByRole('tab',{name,exact:true}).click()
  await tab('Statutory, Bank & F&F')
  await page.getByLabel('Select payroll run',{exact:true}).selectOption(draft.id)
  const epf=await download(page,'Download EPF ECR (.txt)')
  const esi=await download(page,'Download ESIC (.csv)')
  const pt=await download(page,'Download PT Register (.csv)')
  assert.deepEqual(epf.map(r=>r[0]).sort(),codes.map(c=>'000000023'+c))
  assert.deepEqual(esi.map(r=>r[0]).sort(),['0000023005','0000023006'])
  assert.equal(sum(epf,6),sum(stat,6))
  assert.equal(sum(epf,7)+sum(epf,8),sum(stat,7))
  assert.equal(sum(esi,4),sum(stat,9))
  assert.equal(sum(esi,5),sum(stat,10))
  assert.equal(pt.length,6)
  assert.equal(sum(pt,6),sum(stat,11))
  await tab('Bank Advice / NEFT')
  await page.getByText(/Payout matches payroll/).waitFor()
  for(const [name,...cols] of [['HDFC',2,5,3],['ICICI',2,3,4],['AXIS',3,4,5],['SBI',4,3,5],['GENERIC',3,4,6]]){
    bank(await download(page,'Export '+name+' CSV'),...cols)
  }
  await tab('Variance Audit')
  await page.getByLabel('Select payroll run',{exact:true}).selectOption(draft.id)
  const variance=await download(page,'Variance CSV')
  assert.equal(sum(variance,8),-225)
  assert.ok(variance.every(r=>!r[10].includes('Missing Bank')&&!r[10].includes('Missing UAN')))
  await admin(path+'/status',{status:'Draft'},204)
  assert.deepEqual(await reviewer('payroll-runs/'+published.id),original)
  console.log('Six beneficiaries, six UANs, two ESIs, six payout formats and INR 234709 verified')
}
