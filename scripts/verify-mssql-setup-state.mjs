// Disposable local SQL Server setup-state and bootstrap-isolation probe.
// Never connects to an existing database; cleans up its own DB and logins in finally.
import {randomBytes,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {openDatabase} from '../server/database.js';
import {readSetupState} from '../server/bootstrap-discovery.js';
import {createApp} from '../server/app.js';

const suffix=randomBytes(6).toString('hex');
const dbName=`inattend_setup_probe_${suffix}`;
const ownerLogin=`inattend_setup_own_${suffix}`;
const bootLogin=`inattend_setup_boot_${suffix}`;
const ownerPassword=`T${randomBytes(20).toString('hex')}!a9`;
const bootPassword=`T${randomBytes(20).toString('hex')}!a9`;
const setupKey='temporary-setup-state-probe-key-1234567890';

if(!/^inattend_setup_probe_[a-f0-9]{12}$/.test(dbName))throw Error('Invalid disposable database name');

function sql(statement,database){
 const args=['-S','localhost','-E','-b','-l','5'];
 if(database)args.push('-d',database);
 args.push('-Q',statement);
 const result=spawnSync('sqlcmd',args,{encoding:'utf8',windowsHide:true});
 if(result.status!==0)throw Error(`sqlcmd failed (exit ${result.status ?? 'unknown'}): ${result.stderr||result.stdout}`);
}

let db,bootDb,server,createdDb=false,createdOwner=false,createdBoot=false;
try{
 sql(`CREATE DATABASE [${dbName}]`);createdDb=true;
 sql(`CREATE LOGIN [${ownerLogin}] WITH PASSWORD='${ownerPassword}', CHECK_POLICY=ON`);createdOwner=true;
 sql(`CREATE LOGIN [${bootLogin}] WITH PASSWORD='${bootPassword}', CHECK_POLICY=ON`);createdBoot=true;
 sql(`USE [${dbName}]; CREATE USER [${ownerLogin}] FOR LOGIN [${ownerLogin}]; ALTER ROLE db_owner ADD MEMBER [${ownerLogin}]; CREATE USER [${bootLogin}] FOR LOGIN [${bootLogin}];`);

 process.env.NODE_ENV='test';
 const strictTlsUrl=`Server=127.0.0.1,1433;Database=${dbName};User Id=${ownerLogin};Password=${ownerPassword};Encrypt=true;TrustServerCertificate=false`;
 const ownerUrl=`Server=127.0.0.1,1433;Database=${dbName};User Id=${ownerLogin};Password=${ownerPassword};Encrypt=true;TrustServerCertificate=true`;
 const bootUrl=`Server=127.0.0.1,1433;Database=${dbName};User Id=${bootLogin};Password=${bootPassword};Encrypt=true;TrustServerCertificate=true`;

 let strictTlsOk=false;
 try{
  const probe=await openDatabase({provider:'mssql',url:strictTlsUrl,schemaMode:'verify'});
  strictTlsOk=true;
  await probe.close();
 }catch(error){
  const msg=String(error?.message||'');
  if(/schema_migrations|schema|migration/i.test(msg)){
   strictTlsOk=true;
  }else{
   console.log(`TLS note: Encrypt=true;TrustServerCertificate=false did not verify (${error.code||error.name}); testing Encrypt=true;TrustServerCertificate=true on local disposable SQL Server.`);
  }
 }
 if(strictTlsOk)console.log('TLS note: Encrypt=true;TrustServerCertificate=false verified successfully.');

 // Run full migration set through 0079 as owner login.
 db=await openDatabase({provider:'mssql',url:ownerUrl});
 assert.ok(db.schemaVersion>=79,`Expected schemaVersion >= 79, got ${db.schemaVersion}`);

 // Grant bootstrap login ONLY EXECUTE on dbo.inattend_bootstrap_setup_state and SELECT on schema_migrations.
 sql(`USE [${dbName}]; GRANT EXECUTE ON OBJECT::dbo.inattend_bootstrap_setup_state TO [${bootLogin}]; GRANT SELECT ON OBJECT::dbo.schema_migrations TO [${bootLogin}];`);
 bootDb=await openDatabase({provider:'mssql',url:ownerUrl,bootstrapUrl:bootUrl,schemaMode:'verify'});

 // Verify restricted login directly (without db_owner) cannot read denied registry or users table, yet CAN read setup state.
 const rawBootOnly=await openDatabase({provider:'mssql',url:bootUrl,schemaMode:'verify'});
 try{
  await assert.rejects(rawBootOnly.query('SELECT id FROM dbo.inattend_tenants'),/permission|denied/i);
  await assert.rejects(rawBootOnly.query('SELECT id FROM dbo.users'),/permission|denied/i);
  const directState=await readSetupState(rawBootOnly);
  assert.deepEqual(directState,{userCount:0,activeSystemAdminCount:0,hasCompanies:false,hasTenants:false,hasSetupLock:false,setupRecoveryRequired:false,setupRequired:true});
 }finally{await rawBootOnly.close()}

 server=createApp(bootDb,{setupKey,previewData:true}).listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const base=`http://127.0.0.1:${server.address().port}`;
 const status=async()=>(await fetch(`${base}/api/status`)).json();
 const postSetup=body=>fetch(`${base}/api/setup`,{method:'POST',headers:{'content-type':'application/json',origin:'http://localhost:3000'},body:JSON.stringify(body)});

 // 1. Empty state via restricted bootstrap connection.
 let st=await status();
 assert.equal(st.setupRequired,true);
 assert.equal(st.setupRecoveryRequired,false);
 assert.equal(st.dbProvider,'mssql');

 // 2. Partial company / tenant / setup_lock detection with zero PII leakage.
 const tempId=randomUUID(),now=new Date().toISOString();
 await db.query('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[tempId,'Private Probe Co',now]);
 st=await status();
 assert.equal(st.setupRequired,false);assert.equal(st.setupRecoveryRequired,true);assert.equal(st.previewLoginEnabled,false);
 assert.doesNotMatch(JSON.stringify(st),/Private Probe Co/);
 assert.equal((await postSetup({setupKey,companyName:'X',username:'admin1',displayName:'Admin',password:'StrongPass#123'})).status,409);
 await db.query('DELETE FROM companies WHERE id=?',[tempId]);

 sql(`USE [${dbName}]; INSERT INTO dbo.inattend_tenants(id,name,status,created_at) VALUES ('${tempId}','Private Tenant','Active','${now}');`);
 st=await status();
 assert.equal(st.setupRequired,false);assert.equal(st.setupRecoveryRequired,true);
 assert.doesNotMatch(JSON.stringify(st),/Private Tenant/);
 assert.equal((await postSetup({setupKey,companyName:'X',username:'admin1',displayName:'Admin',password:'StrongPass#123'})).status,409);
 sql(`USE [${dbName}]; DELETE FROM dbo.inattend_tenants WHERE id='${tempId}';`);

 await db.query('INSERT INTO setup_lock(id) VALUES(?)',['initial']);
 st=await status();
 assert.equal(st.setupRequired,false);assert.equal(st.setupRecoveryRequired,true);
 assert.equal((await postSetup({setupKey,companyName:'X',username:'admin1',displayName:'Admin',password:'StrongPass#123'})).status,409);
 await db.query('DELETE FROM setup_lock WHERE id=?',['initial']);

 // 3. Concurrent first-time setup produces exactly [201, 409].
 const payload={setupKey,companyName:'Probe Co',username:'probe.admin',displayName:'Probe Admin',password:'StrongPass#123'};
 const responses=await Promise.all([postSetup(payload),postSetup({...payload,companyName:'Other Co',username:'other.admin'})]);
 assert.deepEqual(responses.map(r=>r.status).sort(),[201,409]);

 const after=await readSetupState(bootDb);
 assert.equal(after.userCount,1);
 assert.equal(after.activeSystemAdminCount,1);
 assert.equal(after.setupRequired,false);
 assert.equal(after.setupRecoveryRequired,false);

 // 4. Enabling an RLS filter policy on dbo.users must make readSetupState fail closed.
 sql(`CREATE FUNCTION dbo.probe_deny_users(@company_id NVARCHAR(64)) RETURNS TABLE WITH SCHEMABINDING AS RETURN SELECT 1 AS ok WHERE 1 = 0;`,dbName);
 sql(`CREATE SECURITY POLICY dbo.probe_users_rls ADD FILTER PREDICATE dbo.probe_deny_users(company_id) ON dbo.users WITH (STATE = ON);`,dbName);
 await assert.rejects(readSetupState(bootDb),/RLS policies target bootstrap tables/);
 sql(`DROP SECURITY POLICY dbo.probe_users_rls; DROP FUNCTION dbo.probe_deny_users;`,dbName);

 console.log('PASS: disposable SQL Server setup-state (0079), restricted bootstrap login, partial-setup recovery, concurrent setup, and RLS fail-closed guard verified.');
}finally{
 if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
 if(bootDb)await bootDb.close();
 if(db)await db.close();
 if(createdDb)try{sql(`ALTER DATABASE [${dbName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${dbName}]`)}catch(e){console.error(e.message)}
 if(createdBoot)try{sql(`DROP LOGIN [${bootLogin}]`)}catch(e){console.error(e.message)}
 if(createdOwner)try{sql(`DROP LOGIN [${ownerLogin}]`)}catch(e){console.error(e.message)}
}
