import test from 'node:test'
import assert from 'node:assert/strict'
import {importRegister,registerCsv,validateDeposit,reconcile} from '../shared/finance/tdsChallans.js'

const months=['2027-10','2027-11','2027-12']
const tan='ZZZZ00000Z', today='2028-01-07'
const rows=months.map((period,i)=>({period,bsr:'0000001',serial:'0000'+(i+1),date:period+'-30',amount:'100.01'}))
const filing={monthly:months.map(period=>({period,tds:100.01})),blockers:[]}
const csv=registerCsv('A',tan,rows)
const read=(text,existing=[])=>importRegister(text,'A',tan,months,today,existing)

test('TDS register round trip retains leading zeros and paise and isolates company and TAN',()=>{
  assert.deepEqual(read(csv),rows)
  assert.throws(()=>read(registerCsv('B',tan,rows)),/company/)
  assert.throws(()=>read(registerCsv('A','ZZZZ00001Z',rows)),/TAN/)
  assert.throws(()=>read(csv.replace('2027-11','2028-01')),/month/)
  assert.throws(()=>read(csv+'""extra'),/columns/)
  assert.throws(()=>read('bad'),/exported/)
})

test('TDS challans reject duplicate CIN, invalid dates and nonpositive or imprecise amounts',()=>{
  assert.throws(()=>read(csv,[{...rows[0],serial:'1'}]),/Duplicate/)
  assert.throws(()=>read(registerCsv('A',tan,[...rows,rows[1]])),/Duplicate/)
  for(const patch of [{date:'2027-11-31'},{date:'2027-09-30'},{date:'2028-01-08'},{serial:'000012'},{bsr:'12345'},
    ...['-1','1e2','0.00','1.111','NaN',''].map(amount=>({amount}))]){
    assert.throws(()=>validateDeposit({...rows[0],...patch},months,today))
  }
})

test('TDS monthly reconciliation rejects offsetting differences and respects filing blockers',()=>{
  const check=(data,receipts=rows)=>reconcile(data,tan,receipts,today)
  assert.deepEqual(check(filing).issues,[])
  const adjusted=rows.map((r,i)=>({...r,amount:['100','100.02','100.01'][i]}))
  assert.deepEqual(check(filing,adjusted).totals.map(t=>t.delta),[0.01,-0.01,0])
  assert.equal(check(filing,adjusted).issues.length,2)
  assert.deepEqual(check({...filing,blockers:['Unpublished payroll']} ).issues,['Unpublished payroll'])
  assert.ok(reconcile(filing,'bad',rows,'2027-12-31').issues.length>=2)
  assert.ok(check({...filing,monthly:months.map(period=>({period,tds:0}))},[]).issues.length)
})
