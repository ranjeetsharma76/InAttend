// Full createApp against two marker-owned synthetic databases, no RLS.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createApp} from '../server/app.js';
import {newFixtureNames} from './lib/mssql-p0-harness.mjs';
import {createLocalP0Adapter} from './lib/mssql-p0-local-adapter.mjs';
import {runP0Attempt} from './lib/mssql-p0-attempt.mjs';
import {fixturePassword,prepareCompanyAppFixture,setFixtureMembership} from './lib/mssql-company-app-fixture.mjs';
import {createDisposableCompanyAppAdapter} from './lib/mssql-company-app-adapter.mjs';
import {verifyCompanyGateFixture} from './lib/mssql-company-gate-fixture.mjs';

const [server,scratch]=process.argv.slice(2);
if(!server||!scratch)throw new Error('Verified local server and owned scratch directory required.');
const directory=resolve(scratch),names=[newFixtureNames(),newFixtureNames()];
const paths=names.map(n=>join(directory,`${n.database}.intent.json`));
const options=i=>({names:names[i],server,intentPath:paths[i],minFreeBytes:192*1024*1024,adapter:createLocalP0Adapter({scratch:{directory,sentinel:join(directory,'sentinel.txt')}})});

async function exercise(fixtures){
  const companies=[],tenantId=randomUUID();
  for(let i=0;i<2;i++)companies.push(await prepareCompanyAppFixture(fixtures[i],i?'B':'A',tenantId));
  await setFixtureMembership(fixtures[1],companies[1],companies[0],'create');
  const gateEvidence=await verifyCompanyGateFixture(fixtures,companies);
  const db=createDisposableCompanyAppAdapter(fixtures,companies);
  const app=createApp(db),listener=app.listen(0,'127.0.0.1');
  try{
    await new Promise(resolve=>listener.once('listening',resolve));
    const base=`http://127.0.0.1:${listener.address().port}`;
    const get=(path,cookie,extra={})=>fetch(base+path,{headers:{...(cookie?{cookie}:{}),...extra}});
    const post=(path,body,cookie)=>fetch(base+path,{method:'POST',headers:{origin:'http://localhost:3000','content-type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(body)});
    assert.equal((await get('/api/session/bootstrap')).status,401);
    assert.equal((await post('/api/login',{username:'company_a',password:'wrong'})).status,401);
    const cookies=[];
    for(const company of companies){
      const response=await post('/api/login',{username:`company_${company.label.toLowerCase()}`,password:fixturePassword});
      assert.equal(response.status,200,`login ${company.label}: ${await response.clone().text()}`);
      const cookie=response.headers.get('set-cookie')?.split(';')[0];assert.ok(cookie);cookies.push(cookie);
    }
    assert.ok(db.fixtureUsage.bootstrap>0&&db.fixtureUsage.runtime>0,'real login must exercise both distinct login classes');
    const bootIdentity={company_id:companies[0].companyId,companies:[companies[0].companyId],tenant_id:companies[0].tenantId};
    await setFixtureMembership(fixtures[0],companies[0],companies[0],'grantBootstrapColumn');
    try{await assert.rejects(db.scopedDiscoveryTransaction(bootIdentity,q=>q('ignored',['company_a',companies[0].companyId]),'login'),/identity is invalid/)}
    finally{await setFixtureMembership(fixtures[0],companies[0],companies[0],'revokeBootstrapColumn')}
    for(let i=0;i<2;i++){
      const identity={company_id:companies[i].companyId,companies:[companies[i].companyId],tenant_id:companies[i].tenantId};
      const permissions=await db.scopedTransaction(identity,q=>q("SELECT IS_ROLEMEMBER('db_owner') AS owner, HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CONTROL') AS control, HAS_PERMS_BY_NAME('dbo.employees','OBJECT','DELETE') AS can_delete, HAS_PERMS_BY_NAME('dbo','SCHEMA','ALTER') AS can_alter"));
      assert.deepEqual(permissions,[{owner:0,control:0,can_delete:0,can_alter:0}]);
      await assert.rejects(db.scopedTransaction(identity,q=>q(`SELECT * FROM [${fixtures[1-i].intent.names.database}].dbo.employees`)));
      const boot=await db.fixtureBootstrapTransaction(identity,q=>q("SELECT ORIGINAL_LOGIN() AS login_name, IS_ROLEMEMBER('db_owner') AS owner, HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CONTROL') AS control, HAS_PERMS_BY_NAME('dbo.sessions','OBJECT','INSERT') AS can_insert, HAS_PERMS_BY_NAME('dbo.sessions','OBJECT','DELETE') AS can_delete, HAS_PERMS_BY_NAME('dbo','SCHEMA','ALTER') AS can_alter"));
      assert.deepEqual(boot,[{login_name:fixtures[i].intent.names.bootstrap,owner:0,control:0,can_insert:0,can_delete:0,can_alter:0}]);
      for(const table of ['users','sessions','role_assignments'])await assert.rejects(db.fixtureBootstrapTransaction(identity,q=>q(`SELECT * FROM dbo.[${table}]`)));
      await assert.rejects(db.fixtureBootstrapTransaction(identity,q=>q(`SELECT id FROM [${fixtures[1-i].intent.names.database}].dbo.users`)));
      await assert.rejects(db.fixtureBootstrapTransaction(identity,q=>q('EXEC dbo.inattend_company_discover_login ?,?',['company_a',companies[1-i].companyId])));
      const session=await get('/api/session/bootstrap',cookies[i]);
      assert.equal(session.status,200,`session ${i}: ${await session.clone().text()}`);
      const body=await session.json();assert.equal(body.company.id,companies[i].companyId);assert.equal(body.user.id,companies[i].userId);
      const list=await get('/api/employees',cookies[i]);assert.equal(list.status,200,`directory ${i}: ${await list.clone().text()}`);
      const employees=await list.json();assert.deepEqual(employees.map(x=>x.id),[companies[i].employeeId]);
      if(i===1)assert.equal((await get('/api/session/bootstrap',cookies[i],{'x-company-id':companies[0].companyId})).status,403);
      assert.equal((await post('/api/self/comp-off',{workDate:'2096-03-01',hoursWorked:8,creditDays:1,reason:'fixture'},cookies[i])).status,409);
      assert.equal((await post('/api/self/encashment',{leaveTypeId:companies[i].employeeId,days:1,reason:'fixture'},cookies[i])).status,409);
    }
    assert.equal((await get('/api/session/bootstrap',cookies[0],{'x-company-id':companies[1].companyId})).status,403,'inactive mirrored account must be denied');
    await setFixtureMembership(fixtures[1],companies[1],companies[0],'activate');
    const switched=await get('/api/session/bootstrap',cookies[0],{'x-company-id':companies[1].companyId});
    assert.equal(switched.status,200,`authorized switch: ${await switched.clone().text()}`);
    const switchedBody=await switched.json();assert.equal(switchedBody.company.id,companies[1].companyId);assert.equal(switchedBody.user.id,companies[0].userId);
    const switchedList=await get('/api/employees',cookies[0],{'x-company-id':companies[1].companyId});
    assert.equal(switchedList.status,200);assert.deepEqual((await switchedList.json()).map(x=>x.id),[companies[1].employeeId]);
    await setFixtureMembership(fixtures[1],companies[1],companies[0],'disable');
    assert.equal((await get('/api/session/bootstrap',cookies[0],{'x-company-id':companies[1].companyId})).status,403,'disabled mirrored account must be denied');
    await setFixtureMembership(fixtures[1],companies[1],companies[0],'activate');
    assert.equal((await get('/api/session/bootstrap',cookies[0],{'x-company-id':companies[1].companyId})).status,200,'reactivation must restore a valid assignment');
    await setFixtureMembership(fixtures[1],companies[1],companies[0],'revoke');
    assert.equal((await get('/api/session/bootstrap',cookies[0],{'x-company-id':companies[1].companyId})).status,403,'membership revocation must take effect');
    await setFixtureMembership(fixtures[0],companies[0],companies[0],'disable');
    assert.equal((await get('/api/session/bootstrap',cookies[0])).status,401,'disabled home account must fail authentication');
    await setFixtureMembership(fixtures[0],companies[0],companies[0],'activate');
    assert.equal((await get('/api/session/bootstrap',cookies[0])).status,401,'revoked session must stay revoked after reactivation');
    const relogin=await post('/api/login',{username:'company_a',password:fixturePassword});
    assert.equal(relogin.status,200);cookies[0]=relogin.headers.get('set-cookie')?.split(';')[0];assert.ok(cookies[0]);
    const logout=await post('/api/logout',{},cookies[0]);assert.equal(logout.status,204,`logout: ${await logout.clone().text()}`);
    assert.equal((await get('/api/session/bootstrap',cookies[0])).status,401);
    assert.equal((await get('/api/session/bootstrap',cookies[1])).status,200);
    return {databases:2,schemaVersion:112,deferred0068:true,rlsPolicies:0,gateEvidence,realApp:true,realLoginAndSessions:true,separateBootstrapAndRuntimeUsed:true,bootstrapFixedProceduresOnly:true,directDiscoveryTableReadsDenied:true,excessBootstrapColumnGrantBlocked:true,crossCompanyDiscoveryDenied:true,restrictedRuntimeVerified:true,crossDatabaseSqlDenied:true,companyDirectoriesIsolated:true,authorizedCompanySwitch:true,inactiveAndDisabledMembershipDenied:true,reactivationVerified:true,membershipRevocationImmediate:true,disabledHomeSessionRevoked:true,unauthorizedCompanySwitchDenied:true,leaveGatesClosed:true,logoutRevoked:true};
  }finally{listener.closeAllConnections();await new Promise(resolve=>listener.close(resolve))}
}

const result=await runP0Attempt({...options(0),exercise:async first=>{
  const second=await runP0Attempt({...options(1),exercise:next=>exercise([first,next])});
  await unlink(paths[1]);return {checks:second.result,secondCleanup:second.cleanup};
}});
await unlink(paths[0]);console.log(JSON.stringify(result));
