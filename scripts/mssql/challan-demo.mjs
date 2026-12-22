import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {download} from './exports-demo.mjs'

export async function checkChallans({checker,report,button,quarter,open,fy}){
  // Simulate a closed quarter for the future-dated demo only.
  await checker.clock.setFixedTime(new Date('2028-05-10T12:00:00Z'))
  const area=checker.getByRole('region',{name:'TDS challans'})
  const field=name=>area.getByLabel(name,{exact:true})
  const click=name=>button(area,name).click()
  const tan='ZZZZ00000Z'
  const monthly=report.filing.monthly
  assert.deepEqual(report.filing.blockers,[])
  assert.ok(monthly.every(m=>m.tds>0))
  await field('Deductor TAN').fill(tan)
  await field('Bank BSR code').fill('0000001')
  async function enter(i,delta=0){
    const m=monthly[i]
    await area.getByRole('combobox',{name:/Payroll month/}).selectOption(m.period)
    await field('Challan serial').fill(String(i+1))
    await field('Deposit date').fill(m.period+'-28')
    await field('TDS deposited (INR)').fill(String(m.tds+delta))
    await click('Add challan')
  }
  await enter(0,-1)
  await enter(0)
  await area.getByText(/Duplicate challan/).waitFor()
  await enter(1,1)
  await enter(2)
  const mismatch=await download(checker,'Export TDS review',area)
  assert.deepEqual(mismatch.map(r=>Number(r[4])),[1,-1,0])
  assert.ok(mismatch[0][5].includes('shortfall')&&mismatch[0][5].includes('excess'))
  for(let i=0;i<2;i++)await button(area,'Remove').first().click()
  await enter(0)
  await enter(1)
  const passed=area.getByText('Local checks passed',{exact:true})
  await passed.waitFor()
  const [file]=await Promise.all([checker.waitForEvent('download'),click('Export challan register')])
  const buffer=readFileSync(await file.path())
  await file.delete()
  const upload=()=>field('Import challan register').setInputFiles({name:'P27.csv',mimeType:'text/csv',buffer})
  await quarter.selectOption('Q1')
  await field('Deductor TAN').fill(tan)
  await upload()
  await area.getByText(/Choose a payroll month/).waitFor()
  await field('Bank BSR code').fill('0000001')
  await field('Challan serial').fill('00001')
  await field('Deposit date').fill(monthly[0].period+'-28')
  await field('TDS deposited (INR)').fill('1')
  await click('Add challan')
  await area.getByText(/Duplicate challan/).waitFor()
  await open(fy)
  await quarter.selectOption('Q4')
  await field('Deductor TAN').fill(tan)
  await upload()
  await passed.waitFor()
  const matched=await download(checker,'Export TDS review',area)
  assert.deepEqual(matched.map(r=>Number(r[4])),[0,0,0])
  await upload()
  await area.getByText(/Duplicate challan/).waitFor()
  await click('Refresh payroll')
  await passed.waitFor()
  console.log('P27 monthly variances, duplicate CIN, quarter isolation, register round trip and local checks passed')
}
