import {buildCsv,parseCsv} from '../imports/csvUtils.js'

const headers=['Company','TAN','Payroll month','BSR','Deposit date','Serial','TDS INR']
export const validTan=value=>/^[A-Z]{4}\d{5}[A-Z]$/.test(value)
export const cin=row=>[row.bsr,row.date,row.serial.padStart(5,'0')].join('-')

export function validateDeposit(row,months,today){
  if(!months.includes(row.period))throw Error('Choose a payroll month in this quarter.')
  if(!/^\d{7}$/.test(row.bsr))throw Error('Enter a seven-digit BSR code.')
  if(!/^\d{1,5}$/.test(row.serial))throw Error('Enter a one to five digit serial number.')
  if(!/^\d{4}-\d\d-\d\d$/.test(row.date)||!Number.isFinite(Date.parse(row.date))||
    new Date(row.date).toISOString().slice(0,10)!==row.date||row.date<row.period+'-01'||row.date>today)
    throw Error('Check the deposit date against the payroll month and today.')
  if(!/^\d{1,10}(\.\d{1,2})?$/.test(row.amount)||Number(row.amount)<=0)
    throw Error('Enter a positive TDS amount with up to two decimal places.')
}

export function registerCsv(company,tan,rows){
  return buildCsv(headers,rows.map(r=>[company,tan,r.period,r.bsr,r.date,r.serial.padStart(5,'0'),r.amount]))
}

export function importRegister(text,company,tan,months,today,existing){
  if(!validTan(tan))throw Error('Enter the deductor TAN before importing.')
  if(text.length>200000||text.split('"').length%2===0)throw Error('Invalid CSV or file too large.')
  const parsed=parseCsv(text)
  if(JSON.stringify(parsed.headers)!==JSON.stringify(headers)||!parsed.rows.length)
    throw Error('Use the exported challan register with at least one deposit.')
  if(existing.length+parsed.rows.length>500)throw Error('Maximum 500 deposits per quarter.')
  const seen=new Set(existing.map(cin))
  return parsed.rows.map((cells,i)=>{
    const [owner,id,period,bsr,date,serial,amount]=cells
    if(cells.length!==headers.length||owner!==company||id!==tan)throw Error('Check the company, TAN and columns on row '+(i+2)+'.')
    const row={period,bsr,date,serial,amount}
    validateDeposit(row,months,today)
    if(seen.has(cin(row)))throw Error('Duplicate challan on row '+(i+2)+'.')
    seen.add(cin(row))
    return row
  })
}

export function reconcile(filing,tan,rows,today){
  const issues=[...filing.blockers]
  if(!validTan(tan))issues.push('Enter a valid deductor TAN.')
  const end=filing.monthly[2].period
  if(today.slice(0,7)<=end)issues.push('The quarter is still open or has not started.')
  const totals=filing.monthly.map(({period,tds})=>{
    const paid=rows.filter(r=>r.period===period).reduce((n,r)=>n+Math.round(Number(r.amount)*100),0)
    const delta=Math.round(tds*100)-paid
    if(delta)issues.push(period+(delta>0?' has a shortfall.':' has an excess deposit.'))
    return {period,tds,paid:paid/100,delta:delta/100}
  })
  if(!totals.some(t=>t.tds>0))issues.push('No positive TDS. Review whether a return is needed.')
  return {totals,issues}
}
