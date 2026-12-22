import assert from 'node:assert/strict'
import {download} from './exports-demo.mjs'

// Invoked after the P25 proof exercise on a restored database only.
export async function checkQuarters({admin,reviewer,checker,emp,button,tab,jan,employeeId}){
  const endpoint='payroll/statutory/form24q'
  const sum=(rows,get)=>rows.reduce((n,row)=>n+Math.round(Number(get(row))*100),0)/100
  const tds=s=>sum(s.deductions.filter(d=>['TDS','RETRO_TDS'].includes(d.code)),d=>d.amount)
  const slips=[]
  const runPath=id=>'payroll-runs/'+id
  async function collect(id,period){
    const data=await admin(runPath(id))
    assert.equal(data.run.status,'Published')
    for(const s of data.payslips)if(s.status==='Published')slips.push({...s,period})
  }
  for(const r of await admin('payroll-runs'))if(['2026-11','2026-12'].includes(r.period))await collect(r.id,r.period)
  const input=checker.getByLabel('Financial year',{exact:true})
  const quarter=checker.getByLabel('Quarter',{exact:true})
  const exportButton=button(checker,'Form 24Q CSV')
  async function open(fy){
    await checker.reload()
    await tab(checker,'LWF · 24Q · Gratuity · Bonus')
    await tab(checker,'Form 24Q (Quarterly TDS)')
    await input.fill('2026-29')
    await checker.getByText(/Enter consecutive years/).waitFor()
    assert.ok(await exportButton.isDisabled())
    await input.fill(fy)
  }
  async function csv(q){
    await quarter.selectOption(q)
    await checker.getByText((await input.inputValue())+' '+q,{exact:true}).first().waitFor()
    return download(checker,'Form 24Q CSV')
  }
  for(let i=0;i<=15;i++){
    const date=new Date(Date.UTC(2027,i+1,0)).toISOString().slice(0,10)
    const period=date.slice(0,7)
    if(i===3){
      const demo=(await admin('salary/employees')).employees.filter(e=>/^P8-00[1-6]$/.test(e.employeeNumber))
      assert.equal(demo.length,6)
      for(const e of demo){
        const s=e.structure
        await admin('salary/employees/'+e.employeeId,{
          ...s,templateId:s.templateId||undefined,components:undefined,effectiveFrom:period+'-01',
          panNumber:'ZZZPZ000'+e.employeeNumber.slice(-1)+'Z',revisionReason:'P27 disposable synthetic PAN'
        })
      }
    }
    const run=i===0?jan:await admin('payroll-runs',{period,payDate:date})
    const close=status=>admin(runPath(run.id)+'/status',{status,overrideReason:'P26 isolated synthetic year-end rehearsal'},204)
    await close('Approved')
    if(i===0){
      await open('2026-27')
      assert.equal((await csv('Q4')).length,0)
      await checker.getByLabel('Preview including approved runs').check()
      const preview=await csv('Q4')
      assert.ok(preview.length && preview.every(r=>r[9].includes('PREVIEW')))
    }
    await close('Published')
    await collect(run.id,period)
    const slip=slips.find(s=>s.employeeId===employeeId&&s.period===period)
    const tax=slip.taxBreakdown
    const prior=slips.filter(s=>s.employeeId===employeeId&&s.period<period&&s.period>=tax.fyLabel.slice(3,7)+'-04')
    assert.equal(tax.ytdTdsPaid,sum(prior,tds))
    if(period.endsWith('-03')){
      assert.equal(tax.remainingMonthsInFy,1)
      assert.equal(tds(slip),Math.max(0,tax.annualTaxLiability-tax.ytdTdsPaid))
    }
    if(period.endsWith('-04')){
      assert.equal(tax.ytdMonthsPaid,0)
      assert.equal(tax.ytdTaxableEarnings,0)
      assert.equal(tax.ytdTdsPaid,0)
      assert.equal(tax.remainingMonthsInFy,12)
      assert.equal(tax.declarationId,null)
      console.log('P26 April reset verified',period)
    }
  }
  await emp.reload()
  const selector=emp.getByLabel('Select financial year')
  for(const y of [2026,2027,2028]){
    const fy=y+'-'+String(y+1).slice(-2)
    const year=slips.filter(s=>s.period>=y+'-04'&&s.period<(y+1)+'-04')
    const byPerson=id=>year.filter(s=>s.employeeId===id)
    await open(fy)
    const report=await reviewer(endpoint+'?fy='+fy+'&quarter=Q4')
    assert.equal(report.yearTotals.grossPaid,sum(year,s=>s.totalEarnings))
    assert.equal(report.yearTotals.tdsDeducted,sum(year,tds))
    assert.equal(report.reconciliation.flatMap(q=>q.missingPeriods).length,12-new Set(year.map(s=>s.period)).size)
    for(let i=0;i<4;i++){
      const paid=year.filter(s=>Math.floor(((Number(s.period.slice(5))+8)%12)/3)===i)
      const rows=await csv('Q'+(i+1))
      assert.equal(rows.length,new Set(paid.map(s=>s.employeeId)).size)
      for(const r of rows){
        const person=paid.filter(s=>s.employeeNumber===r[0])
        assert.equal(Number(r[4]),person.length)
        assert.equal(Number(r[5]),sum(person,s=>s.totalEarnings))
        assert.equal(Number(r[6]),sum(person,tds))
        assert.deepEqual(r.slice(7),[fy,'Q'+(i+1),'Published'])
      }
    }
    for(const id of new Set(year.map(s=>s.employeeId))){
      const form=await reviewer('payroll/form16/'+id+'?fy='+fy)
      assert.equal(form.partB.grossSalary,sum(byPerson(id),s=>s.totalEarnings))
      assert.equal(form.partB.tdsDeductedToDate,sum(byPerson(id),tds))
    }
    await selector.selectOption({label:'FY '+fy.replace('-','–')})
    const annual=await download(emp,'Export CSV')
    assert.deepEqual(annual.map(r=>r[0]).sort(),byPerson(employeeId).map(s=>s.period).sort())
    assert.equal(sum(annual,r=>r[6]),sum(byPerson(employeeId),s=>s.totalEarnings))
    assert.equal(sum(annual,r=>r[7]),sum(byPerson(employeeId),s=>s.totalDeductions))
    assert.equal(sum(annual,r=>r[9]),sum(byPerson(employeeId),s=>s.netPay))
    const [resp]=await Promise.all([emp.waitForResponse(r=>r.url().endsWith('/self/form16?fy='+fy)),button(emp,'Form 16 (Part B)').click()])
    const summary=await resp.json()
    assert.equal(summary.monthsCovered,byPerson(employeeId).length)
    assert.equal(summary.partB.tdsDeductedToDate,sum(byPerson(employeeId),tds))
    await emp.getByRole('dialog').getByText(/Total TDS Deducted/).waitFor()
    await emp.keyboard.press('Escape')
    console.log('P26 reconciled',fy,year.length,report.yearTotals)
    if(y===2026)assert.ok(report.filing.blockers.some(reason=>reason.includes('PAN')))
    if(y===2027){
      const {checkChallans}=await import('./challan-demo.mjs')
      await checkChallans({checker,report,button,quarter,open,fy})
    }
  }
}
