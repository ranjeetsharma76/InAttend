import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
const base='http://127.0.0.1:3000'
let cookie=''
async function api(path,body,method=body?'POST':'GET'){
const r=await fetch(base+'/api/'+path,{redirect:'error',method,headers:{origin:base,cookie,'Content-Type':'application/json'},body:JSON.stringify(body)})
if(path==='login'&&r.ok)cookie=r.headers.get('set-cookie').split(';')[0]
const data=await r.json().catch(()=>null)
if(!r.ok)throw Error(path+' '+r.status+' '+(data?.error||'Request failed'))
return data
}
await api('login',{username:'localadmin',password:fs.readFileSync('.data/localadmin.txt','utf8').trim()})
try{
const me=await api('me');if(me.company.name!=='InAttend Demo')throw Error('Unexpected company')

const sites=await api('org/sites'), templates=await api('salary/templates')
const leave=(await api('leave/types')).find(x=>x.code==='DEMO_PL')
const file='.data/p8-accounts.json'
if (!fs.existsSync(file)) {
 if ((await api('employees')).length) throw Error('Expected empty demo')
 fs.writeFileSync(file,'{}',{flag:'wx',mode:0o600})
}
if (process.platform==='win32') {
 const identity=execFileSync('whoami.exe',{encoding:'utf8'}).trim()
 execFileSync('icacls.exe',[file,'/inheritance:r','/grant:r',identity+':(F)','SYSTEM:(F)'])
}
const state=JSON.parse(fs.readFileSync(file))
function save(){fs.writeFileSync(file,JSON.stringify(state,null,2))}
const masters=await api('shifts/masters')
const main=masters.find(x=>x.code==='DEMO_DAY'&&x.status==='Active')
if (!main || !leave || !['MAIN','MHDEMO'].every(code=>sites.some(x=>x.code===code)) ||
    !['DEMO_STAFF','DEMO_SHIFT'].every(code=>templates.some(x=>x.code===code))) {
 throw Error('Configure demo sites, leave, salary templates and day shift before seeding.')
}
const employees=await api('employees')
const expected=Object.values(state).map(x=>x.employee).filter(Boolean)
if(employees.length!==expected.length || expected.some(id=>!employees.some(x=>x.id===id))){
 throw Error('Demo employee list does not match local checkpoints. Verify the target and state file.')
}
const mh=masters.find(x=>x.code==='P8_MH'&&x.status==='Active')||await api('shifts/masters',{
 code:'P8_MH',name:'Demo Maharashtra Day',siteId:sites.find(x=>x.code==='MHDEMO').id,
 startTime:'09:00',endTime:'18:00',breakMinutes:60,autoBreakMinutes:60
})
const dates=Array.from({length:30},(_,i)=>'2026-11-'+String(i+1).padStart(2,'0'))
 .filter(day=>![0,6].includes(new Date(day).getUTCDay()))
for (const [i,firstName] of ['Mira','Kiran','Asha','Dev','Neha','Ravi'].entries()){
 const role=i<2?'manager':'employee', username='demo'+firstName.toLowerCase()
 const s=state[username]??={password:'Aa9!'+crypto.randomUUID()}
 save()
 async function step(key,path,body,method){
  if(!s[key]){
   s[key]=(await api(path,body,method))?.id||true
   save()
  }
 }
 await step('employee','employees',{employeeNumber:'P8-00'+(i+1),firstName,lastName:'Demo',hireDate:'2026-11-01',siteId:sites.find(x=>x.code===(i%2?'MHDEMO':'MAIN')).id,email:username+'@example.test'})
 const employeeId=s.employee
 await step('category','employees/'+employeeId+'/custom-fields',{values:{cf_10:i%2?'M':'F'}},'PATCH')
 await step('salary','salary/employees/'+employeeId,{templateId:templates.find(t=>t.code===(i>=4?'DEMO_SHIFT':'DEMO_STAFF')).id,annualCtc:i<2?840000:i<4?480000:216000,effectiveFrom:'2026-11-01',taxRegime:'new',pfEnabled:true,pfCapped:true,esiEnabled:true,ptEnabled:true,revisionReason:'Synthetic workflow demo'})
 await step('account','employee-accounts',{employeeId,username,password:s.password,role,notifyEmployee:false,notifyHr:false,notifyManager:false})
 if(i>=2)await step('manager','reporting-lines',{employeeId,managerEmployeeId:state[i%2?'demokiran':'demomira'].employee},'PUT')
 await step('credit','leave/balances/credit',{employeeId,leaveTypeId:leave.id,days:12,reason:'Synthetic demo annual balance'})
 await step('novRoster','rosters/from-master',{employeeId,dates,shiftMasterId:(i%2?mh:main).id,status:'Published'})
 for(const day of [...dates,'2026-12-18']){
  for(const direction of ['IN','OUT']){
   const time=direction==='IN'?'09:00:00':'18:00:00'
   await step(day+direction,'punches',{employeeId,occurredAt:day+'T'+time+'+05:30',direction})
  }
 }
 console.log(username,'ready')
}
}finally{await api('logout',{})}
