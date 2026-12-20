// Configure only the existing named local test company; no secrets are printed.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import mssql from 'mssql';
import {openDatabase} from '../server/database.js';
import {discover} from '../server/bootstrap-discovery.js';
import {discoveredCompanyIdentity} from '../server/db-scoped-view.js';

const e=JSON.parse(readFileSync('.data/local-mssql/env.json','utf8'));
const info=readFileSync('.data/local-mssql/admin-login.txt','utf8');
const username=info.match(/^Username:\s*(.+)$/im)?.[1].trim();
const password=info.match(/^Password:\s*(.+)$/im)?.[1].trim();
if(username!=='admin'||!password)throw new Error('Unexpected test administrator.');
const cfg=mssql.ConnectionPool.parseConnectionString(e.INATTEND_MIGRATION_DATABASE_URL);
if(cfg.server!=='127.0.0.1'||cfg.database!=='inattend_local'||cfg.user!=='inattend_local_mig')throw new Error('Test database identity mismatch.');
const scoped=JSON.parse(readFileSync('.data/local-mssql/private-test-accounts/scoped-runtime.json','utf8'));
const baseConfig=mssql.ConnectionPool.parseConnectionString(scoped.baseUrl);
if(baseConfig.server!=='127.0.0.1'||baseConfig.database!=='inattend_local'||baseConfig.user!=='inattend_local_base')throw new Error('Test base database identity mismatch.');
const db=await openDatabase({provider:'mssql',url:scoped.baseUrl,bootstrapUrl:e.INATTEND_BOOTSTRAP_DATABASE_URL,companyConnections:JSON.stringify({[scoped.companyId]:e.DATABASE_URL}),trustedTenantRouting:true,schemaMode:'verify'});
let companyId;
try{
 const [identity]=await db.query("SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_NAME() db_name,USER_NAME() principal");
 assert.deepEqual(identity,{server_name:'DESKTOP-RANBAN',db_name:'inattend_local',principal:'inattend_local_base'});
 const ids=await discover(db,'companies');assert.equal(ids.length,1);assert.equal(ids[0].id,scoped.companyId);
 const companyIdentity=await discoveredCompanyIdentity(db,scoped.companyId);
 const companies=await db.scopedTransaction(companyIdentity,q=>q('SELECT id,name FROM dbo.companies WHERE id=?',[scoped.companyId]));
 if(companies.length!==1||companies[0].name!=='InAttend Local Test')throw new Error('Test company inventory mismatch.');
 companyId=companies[0].id;
}finally{await db.close();}
const base='http://127.0.0.1:3000',origin=base;
const login=await fetch(`${base}/api/login`,{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({username,password})});
if(login.status!==200)throw new Error(`Test administrator sign-in failed: ${login.status}`);
const cookie=login.headers.getSetCookie().find(x=>x.startsWith('inattend_session='))?.split(';')[0];
if(!cookie)throw new Error('No local test session.');
async function call(path,{method='GET',body}={}){
 const response=await fetch(`${base}${path}`,{method,headers:{cookie,origin,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const raw=await response.text();let data=null;try{data=raw?JSON.parse(raw):null}catch{}
 if(!response.ok)throw new Error(`${method} ${path} failed (${response.status}): ${String(data?.error||'request failed').slice(0,200)}`);
 return data;
}
const me=await call('/api/me');
if(me.company?.id!==companyId||me.company?.name!=='InAttend Local Test')throw new Error('API company does not match local SQL database.');
const [sites,employees,calendar,shifts,types]=await Promise.all(['/api/org/sites','/api/employees','/api/leave/calendar','/api/shifts/masters','/api/leave/types'].map(path=>call(path)));
const site=sites.find(x=>x.code==='MAIN'),worker=employees.find(x=>x.employee_number==='VT001');
if(!site||!worker||sites.filter(x=>x.code==='MAIN').length!==1||employees.filter(x=>x.employee_number==='VT001').length!==1)throw new Error('Expected unique synthetic site and employee.');
const report={company:'InAttend Local Test',provider:'mssql',runtime:'restricted scoped identities',setup:{},checks:{}};
if(process.argv.includes('--apply')){
 if(calendar.weeklyOffDays===null){await call('/api/leave/calendar',{method:'PUT',body:{weeklyOffDays:[0,6]}});report.setup.weeklyOffs='created';}else report.setup.weeklyOffs='preserved';
 let shift=shifts.find(x=>x.code==='E2E_DAY'&&x.status==='Active');
 if(!shift){const x=await call('/api/shifts/masters',{method:'POST',body:{code:'E2E_DAY',name:'Synthetic day shift',startTime:'09:00',endTime:'18:00',siteId:site.id}});shift={id:x.id};report.setup.shift='created';}else report.setup.shift='preserved';
 let type=types.find(x=>x.code==='E2E_CL'&&x.status==='Active');
 if(!type){const x=await call('/api/leave/types',{method:'POST',body:{code:'E2E_CL',name:'Synthetic test leave',paid:true,tracksBalance:true,annualEntitlement:12,accrual:'none'}});type={id:x.id};report.setup.leaveType='created';}else report.setup.leaveType='preserved';
 const afterCalendar=await call('/api/leave/calendar');
 const afterShifts=await call('/api/shifts/masters');
 const afterTypes=await call('/api/leave/types');
 report.checks.weeklyOffs=Array.isArray(afterCalendar.weeklyOffDays);
 report.checks.shift=afterShifts.some(x=>x.id===shift.id&&x.status==='Active');
 report.checks.leaveType=afterTypes.some(x=>x.id===type.id&&x.status==='Active');
}
report.checks.employee=worker.employee_number==='VT001';report.checks.site=site.time_zone==='Asia/Kolkata';
console.log(JSON.stringify(report));
export {call,companyId,site,worker};
