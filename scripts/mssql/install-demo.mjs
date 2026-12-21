// Local Windows demo only. No upgrades, overwrites or changes to server configuration.
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {openDatabase,migrations} from '../../server/database.js';
import {configureOrganizationFlags} from '../../server/mssql-organization-flags.js';
import {assertMssqlRuntimeIdentity} from '../../server/db-runtime-security.js';
import {hashPassword} from '../../server/security.js';
import {inspectMssqlSchemaHealth} from '../verify-mssql-schema-health.mjs';

const mode=process.argv[2];
if(!['--check','--install','--rehearse'].includes(mode)) throw Error('Use --check, --rehearse or --install.');
const rehearsal=mode==='--rehearse';
const require2022=process.argv.includes('--require-2022');
const suffix=randomBytes(8).toString('hex');
const database=rehearsal?'InAttend_Test_'+suffix:'InAttend';
const names=['runtime','bootstrap','company01'].map(role=>database+'_'+role);
const secret=()=> 'T'+randomBytes(30).toString('hex')+'!a9';
const endpoint='127.0.0.1,1433';
const sqlcmd=[180,170].map(version=>process.env.ProgramFiles+
  '/Microsoft SQL Server/Client SDK/ODBC/'+version+'/Tools/Binn/SQLCMD.EXE').find(file=>fs.existsSync(file));
if(!sqlcmd)throw Error('Install Microsoft SQL Server command line utilities (ODBC 18 or 17).');
function sql(input,db=database) {
  const batch="SET NOCOUNT ON; SET XACT_ABORT ON; IF DB_NAME()<>N'"+db+"' THROW 51000,'Wrong database',1;\n"+input;
  // Master batches contain only preflight and database lifecycle statements.
  // Keep generated login secrets out of command arguments.
  const args=['-S',endpoint,'-E','-C','-x','-b','-W','-h','-1','-d',db];
  if(db==='master')args.push('-Q',batch);
  const result=spawnSync(sqlcmd,args,{
    input:db==='master'?undefined:batch+'\nGO\nQUIT\n',encoding:'utf8',timeout:120000});
  if(result.error)throw result.error;
  if(result.status!==0)throw Error((result.stdout+result.stderr).replace(/T[a-f0-9]{60}!a9/g,'[redacted]').slice(0,500));
  return result.stdout.trim();
}
const preflight=`
${require2022?`
IF ISNULL(CONVERT(int,SERVERPROPERTY('ProductMajorVersion')),0)<>16 THROW 51000,'Native SQL Server 2022 required. No database created.',1;
IF SERVERPROPERTY('InstanceName') IS NOT NULL THROW 51000,'Home installation requires the default instance on TCP 1433.',1;`:''}
IF CONVERT(int,SERVERPROPERTY('ProductMajorVersion')) NOT IN (16,17) THROW 51000,'Expected SQL Server 2022 or 2025.',1;
IF SERVERPROPERTY('IsIntegratedSecurityOnly')=1 THROW 51000,'SQL logins are required.',1;
IF IS_SRVROLEMEMBER('sysadmin')<>1 THROW 51000,'Run as the local SQL installation administrator.',1;
SELECT CONVERT(int,SERVERPROPERTY('ProductMajorVersion')),ISNULL(DB_ID('InAttend'),0);`;
console.log('Engine major version and existing InAttend ID (0 if absent):',sql(preflight,'master'));
if(mode==='--check')process.exit(0);
if(migrations.some(m=>m.version===68)||Math.max(...migrations.map(m=>m.version))!==115)throw Error('Review the grants for this migration set.');
const grants=fs.readFileSync(new URL('./demo-grants.sql',import.meta.url),'utf8').replaceAll('[InAttend_', '['+database+'_');
const envFile='.env.mssql',adminFile='.data/localadmin.txt';
if(!rehearsal){
  if([envFile,adminFile].some(f=>fs.existsSync(f)))throw Error('Existing local credentials will not be overwritten.');
  fs.mkdirSync('.data',{recursive:true});
}
const dbId=Number(sql(`
IF DB_ID(N'${database}') IS NOT NULL OR EXISTS(SELECT 1 FROM sys.server_principals WHERE name IN ('${names.join("','")}')) THROW 51000,'Existing database or login. Install stopped.',1;
EXEC(N'CREATE DATABASE [${database}]');
ALTER DATABASE [${database}] SET COMPATIBILITY_LEVEL=160;
SELECT DB_ID(N'${database}');`,'master'));
if(!Number.isInteger(dbId)||dbId<5)throw Error('Unexpected new database identity');
const user='InAttend_setup_'+suffix,password=secret();
const marker=randomUUID();
sql("EXEC sys.sp_addextendedproperty @name=N'InAttendInstall',@value=N'"+marker+"'");
const pws=names.map(secret);
const urls=names.map((name,j)=>'Server='+endpoint+';Database='+database+';User Id='+name+';Password='+pws[j]+';Encrypt=true;TrustServerCertificate=true;');
const c=randomUUID(),t=randomUUID(),u=randomUUID(),s=randomUUID(),now=new Date().toISOString(),p=secret();
const env={DB_PROVIDER:'mssql',HOST:'127.0.0.1',PORT:'3000',NODE_ENV:'production',INATTEND_SECRET_KEY:secret(),
  INATTEND_MSSQL_FLAG_STORAGE:'organization_v1',INATTEND_TRUSTED_TENANT_ROUTING:'1',DATABASE_URL:urls[0],
  INATTEND_BOOTSTRAP_DATABASE_URL:urls[1],INATTEND_COMPANY_DB_URLS:JSON.stringify({[c]:urls[2]})};
function savePrivate(file,contents){
  fs.writeFileSync(file,'',{flag:'wx'});
  const who=spawnSync('whoami',[],{encoding:'utf8'});
  if(who.status!==0||spawnSync('icacls',[file,'/inheritance:r','/grant:r',who.stdout.trim()+':(F)']).status!==0)throw Error('Could not restrict local file permissions');
  fs.writeFileSync(file,contents);
}
let provisioned=false;
try{
  const level=sql('SELECT compatibility_level FROM sys.databases WHERE database_id=DB_ID();');
  if(level!=='160')throw Error('Expected compatibility level 160.');
  console.log('Verified compatibility level',level);
  sql("CREATE LOGIN ["+user+"] WITH PASSWORD='"+password+"', DEFAULT_DATABASE=["+database+"]");
  try{
    sql("CREATE USER ["+user+"] FOR LOGIN ["+user+"]; ALTER ROLE db_owner ADD MEMBER ["+user+"]");
    const url={server:'127.0.0.1',port:1433,database,user,password,options:{encrypt:true,trustServerCertificate:true}};
    for(const schemaMode of ['migrate','verify']){
      const db=await openDatabase({provider:'mssql',url,schemaMode});
      try{
        if(schemaMode==='verify'){
          const health=await inspectMssqlSchemaHealth(db.query);
          if(!health.ok)throw Error(health.problems.join(', '));
          console.log('Schema',db.schemaVersion,'health checks',health.checks.length);
        }
      }finally{await db.close()}
    }
  }finally{
    sql(`ALTER LOGIN [${user}] DISABLE;
      DECLARE @cmd nvarchar(max)=N'';
      SELECT @cmd+=N'ALTER AUTHORIZATION ON CERTIFICATE::'+QUOTENAME(name)+N' TO dbo;' FROM sys.certificates WHERE principal_id=USER_ID('${user}');
      EXEC sys.sp_executesql @cmd;
      IF USER_ID('${user}') IS NOT NULL DROP USER [${user}];
      DROP LOGIN [${user}];`);
  }
  if(!rehearsal){
    savePrivate(envFile,Object.entries(env).map(([k,v])=>k+"='"+v+"'").join('\n')+'\n');
    savePrivate(adminFile,p);
  }
  sql(`BEGIN TRAN;
${names.map((n,j)=>"CREATE LOGIN ["+n+"] WITH PASSWORD='"+pws[j]+"',DEFAULT_DATABASE=["+database+"]; CREATE USER ["+n+"] FOR LOGIN ["+n+"];").join('\n')}
${grants}
INSERT INTO inattend_tenants(id,name,status,created_at) VALUES ('${t}','InAttend Demo','Active','${now}');
INSERT INTO companies(id,name,country,currency,fy_start_month,created_at) VALUES('${c}','InAttend Demo','India','INR',4,'${now}');
INSERT INTO inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES('${c}','${t}','local provisioning','${now}');
INSERT INTO inattend_company_principal_grants(principal_name,company_id) VALUES('${names[2]}','${c}');
INSERT INTO sites(id,company_id,code,name,site_type,time_zone,status,created_at) VALUES('${s}','${c}','MAIN','Main site','Head Office','Asia/Kolkata','Active','${now}');
INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES('${u}','${c}','localadmin','Local Administrator','${hashPassword(p)}','admin');
INSERT INTO site_time_zones(id,company_id,site_id,effective_from,time_zone,recorded_at,recorded_by) VALUES(NEWID(),'${c}','${s}','0001-01-01','Asia/Kolkata','${now}','${u}');
${['system_admin','hr_admin','attendance_admin'].map(r=>"INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(NEWID(),'"+u+"','"+c+"','"+r+"','"+now+"','"+u+"');").join('\n')}
INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(NEWID(),'${c}','${u}','organization.created','${c}','${now}');
COMMIT;`);
  provisioned=true;
  const db=await openDatabase({provider:'mssql',url:urls[0],bootstrapUrl:urls[1],companyConnections:env.INATTEND_COMPANY_DB_URLS,trustedTenantRouting:true,schemaMode:'verify'});
  try{
    await assertMssqlRuntimeIdentity(db.query);
    await configureOrganizationFlags(db,'organization_v1');
    await db.bootstrapSetupState();
    console.log('Verified database and scoped application accounts:',database);
  }finally{await db.close()}
}finally{
  if(rehearsal){
    sql(`IF ISNULL(DB_ID(N'${database}'),0)<>${dbId} OR NOT EXISTS(SELECT 1 FROM [${database}].sys.extended_properties WHERE class=0 AND name='InAttendInstall' AND CONVERT(nvarchar(64),value)='${marker}') THROW 51000,'Scratch ownership mismatch',1;
    DROP DATABASE [${database}];
    ${provisioned?names.map(n=>'DROP LOGIN ['+n+'];').join('\n'):''}
    IF DB_ID(N'${database}') IS NOT NULL OR EXISTS(SELECT 1 FROM sys.server_principals WHERE name IN ('${names.join("','")}'))
      THROW 51000,'Incomplete rehearsal cleanup',1;
    SELECT 1;`,'master');
    console.log('Rehearsal cleaned up.');
  }
}
