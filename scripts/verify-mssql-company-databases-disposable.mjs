// Two marker-owned synthetic databases only. Never accepts an application DB name.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import mssql from 'mssql';
import {newFixtureNames} from './lib/mssql-p0-harness.mjs';
import {createLocalP0Adapter} from './lib/mssql-p0-local-adapter.mjs';
import {runP0Attempt} from './lib/mssql-p0-attempt.mjs';
import {createCompanyDatabaseRouter} from './lib/mssql-company-database-routing.mjs';

const [server,scratch]=process.argv.slice(2);
if(!server||!scratch)throw new Error('Verified local server and owned scratch directory required.');
const directory=resolve(scratch), companyIds=[randomUUID(),randomUUID()];
const attempts=[newFixtureNames(),newFixtureNames()];
const paths=attempts.map(n=>join(directory,`${n.database}.intent.json`));
const options=index=>({names:attempts[index],server,intentPath:paths[index],minFreeBytes:192*1024*1024,
  adapter:createLocalP0Adapter({scratch:{directory,sentinel:join(directory,'sentinel.txt')}})});
const config=(fixture,key)=>({server:'127.0.0.1',database:fixture.intent.names.database,user:fixture.intent.names[key],password:fixture.passwords[key],
  options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}});

async function prepare(fixture,companyId){
  const {intent,observed}=fixture, pool=await new mssql.ConnectionPool(config(fixture,'migration')).connect();
  try{
    const req=pool.request().input('company',companyId);
    await req.query(`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_NAME()<>N'${intent.names.database}' OR DB_ID()<>${observed.databaseId} OR SUSER_SID()<>${intent.loginSids.migration} OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture identity mismatch',1;
      CREATE TABLE dbo.inattend_database_identity(company_id varchar(36) NOT NULL PRIMARY KEY);
      INSERT dbo.inattend_database_identity(company_id) VALUES(@company);
      CREATE TABLE dbo.fixture_records(id int NOT NULL PRIMARY KEY, company_id varchar(36) NOT NULL, value varchar(32) NOT NULL, CONSTRAINT [ck_fixture_company] CHECK(company_id='${companyId}'));
      INSERT dbo.fixture_records VALUES(1,@company,'synthetic');
      GRANT SELECT ON dbo.inattend_database_identity TO [${intent.names.runtime}];
      GRANT SELECT,INSERT,UPDATE ON dbo.fixture_records TO [${intent.names.runtime}];`);
    const policies=await pool.request().query('SELECT COUNT(*) AS n FROM sys.security_policies');
    assert.equal(policies.recordset[0].n,0,'fixture must not use RLS');
  } finally {await pool.close()}
}

async function exercise(fixtures){
  await prepare(fixtures[0],companyIds[0]);await prepare(fixtures[1],companyIds[1]);
  const entries=fixtures.map((f,i)=>({companyId:companyIds[i],server,database:f.intent.names.database,login:f.intent.names.runtime}));
  const open=async entry=>{
    const fixture=fixtures.find(f=>f.intent.names.database===entry.database);
    if(!fixture)throw new Error('Unknown disposable target.');
    const pool=await new mssql.ConnectionPool(config(fixture,'runtime')).connect();
    return {query:async(sql)=>(await pool.request().query(sql)).recordset||[],close:()=>pool.close()};
  };
  const route=createCompanyDatabaseRouter(entries,open);
  const identity=id=>({company_id:id,companies:[id]});
  for(let i=0;i<2;i++){
    const wrongTarget={...config(fixtures[i],'runtime'),database:fixtures[1-i].intent.names.database};
    const wrongPool=new mssql.ConnectionPool(wrongTarget);
    try { await assert.rejects(wrongPool.connect(),'runtime login must not connect to the other database'); }
    finally { await wrongPool.close().catch(()=>{}); }
    await route(identity(companyIds[i]),async db=>{
      const rows=await db.query('SELECT company_id,value FROM dbo.fixture_records');
      assert.deepEqual(rows,[{company_id:companyIds[i],value:'synthetic'}]);
      const perm=(await db.query("SELECT IS_ROLEMEMBER('db_owner') AS owner, HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CONTROL') AS control, HAS_PERMS_BY_NAME('dbo.fixture_records','OBJECT','DELETE') AS can_delete, HAS_PERMS_BY_NAME('dbo','SCHEMA','ALTER') AS can_alter"))[0];
      assert.deepEqual(perm,{owner:0,control:0,can_delete:0,can_alter:0});
      await db.query(`INSERT dbo.fixture_records VALUES(3,'${companyIds[i]}','own')`);
      await db.query("UPDATE dbo.fixture_records SET value='updated' WHERE id=3");
      assert.deepEqual(await db.query("SELECT value FROM dbo.fixture_records WHERE id=3"),[{value:'updated'}]);
      await assert.rejects(db.query(`SELECT * FROM [${fixtures[1-i].intent.names.database}].dbo.fixture_records`));
      await assert.rejects(db.query('DELETE FROM dbo.fixture_records WHERE id=1'));
      await assert.rejects(db.query(`UPDATE dbo.inattend_database_identity SET company_id='${companyIds[1-i]}'`));
      await assert.rejects(db.query('CREATE TABLE dbo.forbidden_fixture(id int)'));
      await assert.rejects(db.query(`INSERT dbo.fixture_records VALUES(2,'${companyIds[1-i]}','wrong')`));
    });
  }
  await assert.rejects(route({company_id:companyIds[0],companies:[companyIds[1]]},async()=>{}));
  await assert.rejects(route(identity(randomUUID()),async()=>{}));
  const swapped=createCompanyDatabaseRouter(entries.map((e,i)=>({...e,companyId:companyIds[1-i]})),open);
  await assert.rejects(swapped(identity(companyIds[0]),async()=>{}),/identity verification failed/);
  return {databases:2,rlsPolicies:0,restrictedLogins:2,ownDatabaseReadsAndWrites:true,crossDatabaseConnectionsDenied:true,crossDatabaseReadsDenied:true,deleteAndDdlDenied:true,identityChangesDenied:true,wrongCompanyWritesDenied:true,spoofedCompanyDenied:true,swappedMappingDenied:true};
}

const result=await runP0Attempt({...options(0),exercise:async first=>{
  const second=await runP0Attempt({...options(1),exercise:async next=>exercise([first,next])});
  await unlink(paths[1]);
  return {checks:second.result,secondCleanup:second.cleanup};
}});
await unlink(paths[0]);
console.log(JSON.stringify(result));
