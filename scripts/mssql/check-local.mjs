// Use the operator's existing Windows metadata access without widening app permissions.
import {execFileSync} from 'node:child_process'
import {inspectMssqlSchemaHealth} from '../verify-mssql-schema-health.mjs'
import assert from 'node:assert/strict'
import {migrations} from '../../server/database.js'

const database=process.argv[2]??'InAttend'
assert.ok(['InAttend','InAttendProduction'].includes(database),'Unrecognized InAttend database')
console.log('Checking',database)
async function query(sql, params=[]) {
  let index=0
  const statement=sql.replace(/\?/g,()=>{
    const value=params[index++]
    assert.match(value,/^[a-zA-Z0-9_]+$/)
    return "N'"+value+"'"
  })
  assert.equal(index,params.length)
  const output=execFileSync('sqlcmd',[
    '-S','localhost','-E','-C','-b','-x','-d',database,'-y','0','-w','65535',
    '-Q','SET NOCOUNT ON; SELECT ('+statement+' FOR JSON PATH) AS result'
  ],{encoding:'utf8',windowsHide:true})
  return output.trim()==='NULL' ? [] : JSON.parse(output.trim())
}

const [db]=await query("SELECT compatibility_level AS level FROM sys.databases WHERE name=DB_NAME() AND name=?",[database])
assert.equal(db?.level,160)
const ledger=await query('SELECT version,name FROM dbo.schema_migrations ORDER BY version')
assert.deepEqual(ledger,migrations.map(({version,name})=>({version,name})).sort((a,b)=>a.version-b.version),'Migration ledger does not match release')
console.log(ledger.length,'migration names and versions verified through',ledger.at(-1).version)
const [multiplier]=await query("SELECT COUNT(*) AS present FROM sys.columns WHERE object_id=OBJECT_ID('dbo.overtime_requests') AND name='pay_multiplier' AND TYPE_NAME(user_type_id)='decimal' AND precision=9 AND scale=4 AND is_nullable=1")
assert.equal(multiplier?.present,1,'Schema 142 overtime column missing or incompatible')
const report=await inspectMssqlSchemaHealth(query)
assert.deepEqual(report.problems,[])
console.log(report.checks.length,'schema checks passed at level',db.level)
const base='http://127.0.0.1:3000'
const probe=async path=>{
  const response=await fetch(base+path,{redirect:'error',signal:AbortSignal.timeout(10000)})
  assert.equal(response.status,200)
  return response
}
assert.match(await (await probe('/')).text(),/id="root"/)
for(let i=0;i<5;i++){
  await Promise.all(Array.from({length:4},async()=>{
    const res=await probe('/api/health')
    assert.equal((await res.json()).ok,true)
  }))
}
console.log('UI shell and 20 local database health requests passed')
