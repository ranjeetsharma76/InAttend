// Explicitly opt in on a new, empty local INATTENDTEST instance only.
// Runs actual setup routes and SQL login creation/removal, then removes only
// this run's generated fixture database and application login.
import {randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir,hostname} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import express from 'express';
import {registerMssqlSetupRoutes} from '../../server/setup-mssql-routes.js';

if(process.platform!=='win32'||process.argv[2]!=='--run'||process.argv.length!==3)throw Error('Run only on Windows with --run and INATTEND_TEST_SQL_PORT set.');
const port=Number(process.env.INATTEND_TEST_SQL_PORT);
if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Set INATTEND_TEST_SQL_PORT to the dedicated instance TCP port.');
const sql=(server,query)=>execFileSync('sqlcmd.exe',['-S',server,'-E','-b','-d','master','-h','-1','-W','-Q',query],{encoding:'utf8',timeout:30000}).trim();
const local='lpc:.\\INATTENDTEST',tcp=`tcp:127.0.0.1,${port}`;
const expected=`${hostname()}\\INATTENDTEST`;
const guard="SET NOCOUNT ON; SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))+'|'+CONVERT(varchar(10),(SELECT COUNT(*) FROM sys.databases WHERE database_id>4))+'|'+CONVERT(varchar(1),SERVERPROPERTY('IsIntegratedSecurityOnly'))+'|'+CONVERT(varchar(1),IS_SRVROLEMEMBER('sysadmin'));";
if(sql(local,guard).toLowerCase()!==`${expected}|0|0|1`.toLowerCase()||sql(tcp,guard).toLowerCase()!==`${expected}|0|0|1`.toLowerCase())throw Error('Refusing: target must be the empty, local INATTENDTEST instance with mixed authentication and Windows sysadmin access.');
const id=randomBytes(16).toString('hex'),database=`iatest_${id}`,appLogin=`${database}_app`,token=randomBytes(24).toString('hex');
const directory=await mkdtemp(join(tmpdir(),'inattend-isolated-setup-'));
const sid=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','[Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],{encoding:'utf8'}).trim();
execFileSync('icacls.exe',[directory,'/inheritance:r','/grant:r',`*${sid}:(OI)(CI)F`],{stdio:'ignore'});
const app=express();app.use(express.json());
registerMssqlSetupRoutes(app,{db:{provider:'sqlite'},setupKey:token,limit:(_req,_res,next)=>next(),wrap:fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next),singleIdentitySetup:true,singleIdentitySecretDirectory:directory,statePath:join(directory,'state.json'),envOutputPath:join(directory,'.env.mssql')});
const server=app.listen(0,'127.0.0.1');await once(server,'listening');
let success=false;
try{
 const base=`http://127.0.0.1:${server.address().port}`,post=async(path,body)=>{
  const response=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json','X-InAttend-Setup-Token':token},body:JSON.stringify(body)});
  const result=await response.json();if(!response.ok)throw Error(`Setup step failed: ${result.error||response.status}`);return result;
 };
 const cfg={server:'127.0.0.1',port,instance:'',database,authMode:'sql',username:'',password:'',encrypt:true,trustServerCertificate:true,createDatabaseIfMissing:true};
 const managed=await post('/api/setup/mssql/managed-login',cfg);
 if(!/^inattend_setup_[a-f0-9]{32}$/.test(managed.username)||!/^[a-f0-9]{32}$/.test(managed.managedId))throw Error('Unexpected managed identity.');
 const setup={...cfg,...managed,admin:{displayName:'Test Administrator',username:'fixture_admin',password:'FixtureAdminPassword!123'},companyName:'Isolated Fixture'};
 await post('/api/setup/mssql/test',setup);
 const result=await post('/api/setup/mssql/save',setup);
 if(result.temporaryLogin?.status!=='removed'||result.identities?.applicationLogin!==appLogin)throw Error('Setup did not verify application access and remove the temporary login.');
 const env=await readFile(join(directory,'.env.mssql'),'utf8');
 if(env.includes(managed.username)||/DATABASE_URL=/.test(env))throw Error('Setup credential leaked into application configuration.');
 const check=`SET NOCOUNT ON; IF DB_ID(N'${database}') IS NULL OR SUSER_ID(N'${appLogin}') IS NULL OR SUSER_ID(N'${managed.username}') IS NOT NULL OR (SELECT COUNT(*) FROM sys.databases WHERE database_id>4)<>1 THROW 51000,'Fixture state mismatch',1; SELECT N'verified';`;
 if(sql(local,check)!=='verified')throw Error('SQL fixture verification failed.');
 // Capture the application SID and verify it again in the cleanup batch.
 const appSid=sql(local,`SET NOCOUNT ON; SELECT CONVERT(varchar(256),SUSER_SID(N'${appLogin}'),1);`);
 if(!/^0x[0-9a-f]+$/i.test(appSid))throw Error('Application SID was not verified.');
 const cleanup=`SET NOCOUNT ON; IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${expected.replaceAll("'","''")}' OR (SELECT COUNT(*) FROM sys.databases WHERE database_id>4)<>1 OR DB_ID(N'${database}') IS NULL OR ISNULL(SUSER_SID(N'${appLogin}'),0x)<>CONVERT(varbinary(85),'${appSid}',1) OR SUSER_ID(N'${managed.username}') IS NOT NULL THROW 51000,'Fixture cleanup guard failed',1; ALTER DATABASE [${database}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${database}]; IF ISNULL(SUSER_SID(N'${appLogin}'),0x)<>CONVERT(varbinary(85),'${appSid}',1) THROW 51000,'Fixture login changed',1; DROP LOGIN [${appLogin}]; SELECT N'clean';`;
 if(sql(local,cleanup)!=='clean')throw Error('Fixture cleanup could not be confirmed.');
 success=true;console.log('Passed: real SQL setup, protected app connection, temporary-login deletion, and guarded fixture cleanup.');
}finally{
 server.close();
 if(success)await rm(directory,{recursive:true,force:true});
 else console.error(`Test did not complete. Fixture database: ${database}; protected evidence retained at ${directory}. Inspect the dedicated test instance before retrying.`);
}
