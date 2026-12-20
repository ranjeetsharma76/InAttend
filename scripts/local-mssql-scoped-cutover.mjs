// One-time guarded cutover of the named local test installation. No production target.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import mssql from 'mssql';
import {runLocalP0Sqlcmd} from './lib/mssql-p0-sqlcmd.mjs';
import {classifyTables,buildMssqlRlsPolicySql} from './generate-mssql-rls-policy.mjs';
import {collectMssqlRlsCoverage} from './lib/mssql-rls-coverage.mjs';
import {buildRuntimeTableGrants} from './lib/mssql-runtime-table-grants.mjs';

const dbName='inattend_local',dbId=9,base='inattend_local_base';
const baseSid=`0x${randomBytes(16).toString('hex')}`,password=`T${randomBytes(20).toString('hex')}!a9`;
const path='.data/local-mssql/private-test-accounts/scoped-runtime.json';
const backup='.data/local-mssql/recovery/backup-9c396b83d15e477780d39604356c445e/inattend_local_pre_cutover.bak';
if(!process.argv.includes('--apply')||!existsSync(backup))throw new Error('Explicit apply and the verified local recovery backup are required.');
const env=JSON.parse(readFileSync('.data/local-mssql/env.json','utf8'));
for(const [key,user] of [['DATABASE_URL','inattend_local_run'],['INATTEND_MIGRATION_DATABASE_URL','inattend_local_mig'],['INATTEND_BOOTSTRAP_DATABASE_URL','inattend_local_boot']]){
 const x=mssql.ConnectionPool.parseConnectionString(env[key]);
 if(x.server!=='127.0.0.1'||x.database!==dbName||x.user!==user)throw new Error('Unexpected local connection identity.');
}
const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'DESKTOP-RANBAN' OR DB_NAME()<>N'${dbName}' OR DB_ID()<>${dbId} OR USER_NAME()<>N'inattend_local_mig' OR NOT EXISTS(SELECT 1 FROM sys.databases WHERE database_id=${dbId} AND create_date=CONVERT(datetime,N'2026-12-20T09:44:06.640',126)) THROW 51000,'Local database identity mismatch',1;`;
const adminGuard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'DESKTOP-RANBAN' OR DB_ID(N'${dbName}')<>${dbId} OR NOT EXISTS(SELECT 1 FROM sys.databases WHERE database_id=${dbId} AND create_date=CONVERT(datetime,N'2026-12-20T09:44:06.640',126)) THROW 51000,'Local database identity mismatch',1;`;
const pool=new mssql.ConnectionPool(env.INATTEND_MIGRATION_DATABASE_URL);
let loginCreated=false,committed=false,tx;
try{
 await pool.connect();
 const init=pool.request();
 const identity=(await init.query(`${guard} SELECT id,name FROM dbo.companies`)).recordset;
 assert.equal(identity.length,1);assert.equal(identity[0].name,'InAttend Local Test');
 const company=identity[0].id;if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(company))throw new Error('Invalid company identity.');
 const baseUrl=`Server=127.0.0.1;Database=${dbName};User Id=${base};Password=${password};Encrypt=true;TrustServerCertificate=true`;
 writeFileSync(path,JSON.stringify({baseUrl,companyId:company,baseSid},null,2),{flag:'wx'});
 await runLocalP0Sqlcmd(`${adminGuard} IF SUSER_SID(N'${base}') IS NOT NULL OR EXISTS(SELECT 1 FROM [${dbName}].sys.database_principals WHERE name=N'${base}') THROW 51000,'Base principal collision',1; IF EXISTS(SELECT 1 FROM sys.dm_exec_sessions WHERE is_user_process=1 AND database_id=${dbId} AND session_id<>@@SPID AND login_name<>N'inattend_local_mig') THROW 51000,'Unexpected application workload',1; CREATE LOGIN [${base}] WITH PASSWORD=N'${password}',SID=${baseSid},CHECK_POLICY=ON;`);
 loginCreated=true;
 tx=new mssql.Transaction(pool);await tx.begin();
 const q=async(sql,args=[])=>{const req=new mssql.Request(tx);args.forEach((v,i)=>req.input(`p${i}`,v));return (await req.query(`${guard}\n${sql}`)).recordset||[]};
 const [state]=await q(`SET QUOTED_IDENTIFIER ON; SELECT (SELECT COUNT(*) FROM sys.security_policies) policies,(SELECT COUNT(*) FROM schema_migrations WHERE version=68) v68,(SELECT MAX(version) FROM schema_migrations) version,(SELECT COUNT(*) FROM companies) companies`);
 assert.deepEqual(state,{policies:0,v68:0,version:107,companies:1});
 await q(`EXECUTE AS USER=N'dbo';
 IF EXISTS(SELECT 1 FROM dbo.inattend_tenants) OR EXISTS(SELECT 1 FROM dbo.inattend_company_tenants) OR EXISTS(SELECT 1 FROM dbo.inattend_company_principal_grants) THROW 51000,'Unexpected prior bindings',1;
 INSERT dbo.inattend_tenants(id,name,status,created_at) VALUES(N'${company}',N'InAttend Local Test',N'Active',CONVERT(nvarchar(40),SYSUTCDATETIME(),127));
 INSERT dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(N'${company}',N'${company}',N'local-test-cutover',CONVERT(nvarchar(40),SYSUTCDATETIME(),127));
 INSERT dbo.inattend_company_principal_grants(principal_name,company_id) VALUES(N'inattend_local_run',N'${company}'); REVERT;`);
 await q(`CREATE USER [${base}] FOR LOGIN [${base}]; GRANT SELECT ON dbo.schema_migrations TO [${base}];`);
 const tables=await q("SELECT t.name AS table_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id WHERE s.name='dbo' AND t.is_ms_shipped=0 ORDER BY t.name");
 const columns=await q("SELECT t.name AS table_name,c.name AS col_name,c.is_nullable,ty.name AS type_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id JOIN sys.columns c ON c.object_id=t.object_id JOIN sys.types ty ON ty.user_type_id=c.user_type_id WHERE s.name='dbo' AND t.is_ms_shipped=0 AND c.name IN ('company_id','tenant_id') ORDER BY t.name,c.name");
 const ddl=buildMssqlRlsPolicySql(classifyTables(tables,columns,{includePreauthFilter:true}));
 for(const batch of ddl.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))
  await q(/(?:^|\n)CREATE FUNCTION\b/i.test(batch)?`EXEC(N'${batch.replaceAll("'","''")}')`:batch);
 for(const policy of ['inattend_company_rls_policy','inattend_nullable_company_rls_policy','inattend_preauth_block_rls_policy','inattend_companies_rls_policy','inattend_sessions_rls_policy'])await q(`ALTER SECURITY POLICY dbo.[${policy}] WITH (STATE=ON)`);
 const coverage=await collectMssqlRlsCoverage(q);assert.deepEqual(coverage.problems,[]);assert.equal(coverage.tableCount,137);
 for(const statement of buildRuntimeTableGrants('inattend_local_run',coverage))if(/^(REVOKE|GRANT)\b/.test(statement))await q(statement);
 await q(`IF CONVERT(varchar(64),HASHBYTES('SHA2_256',OBJECT_DEFINITION(OBJECT_ID(N'dbo.active_shift_rosters'))),2)<>N'BA078A15267A8546F7A473A9F65826456FD1658ACAE7051F5F18425941F343EE' OR NOT EXISTS(SELECT 1 FROM sys.security_predicates sp JOIN sys.security_policies p ON p.object_id=sp.object_id WHERE sp.target_object_id=OBJECT_ID(N'dbo.shift_rosters') AND sp.predicate_type_desc=N'FILTER' AND p.is_enabled=1 AND sp.predicate_definition LIKE N'%inattend_company_scope_authorized%') THROW 51000,'Roster view or filter mismatch',1;
 GRANT SELECT ON OBJECT::dbo.active_shift_rosters TO [inattend_local_run];
 REVOKE EXECUTE ON OBJECT::dbo.inattend_bootstrap_setup_state FROM [inattend_local_run];`);
 const [probe]=await q(`EXECUTE AS USER=N'inattend_local_run'; EXEC sys.sp_set_session_context @key=N'inattend.company_id',@value=N'${company}',@read_only=1;
 SELECT (SELECT COUNT(*) FROM dbo.companies WHERE id=N'${company}') company_visible,(SELECT COUNT(*) FROM dbo.users WHERE company_id=N'${company}' AND username=N'admin') admin_visible,
 IS_ROLEMEMBER(N'db_owner') owner,HAS_PERMS_BY_NAME(N'dbo.sites',N'OBJECT',N'DELETE') can_delete,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CREATE TABLE') ddl,
 HAS_PERMS_BY_NAME(N'dbo.inattend_company_principal_grants',N'OBJECT',N'SELECT') registry_read; REVERT;`);
 assert.deepEqual(probe,{company_visible:1,admin_visible:1,owner:0,can_delete:0,ddl:0,registry_read:0});
 await tx.commit();committed=true;console.log(JSON.stringify({committed:true,scopedTables:coverage.tableCount,companyBinding:true,restrictedProbe:true}));
}catch(error){
 if(tx&&!committed)try{await tx.rollback()}catch{}
 if(loginCreated&&!committed)await runLocalP0Sqlcmd(`${adminGuard} IF SUSER_SID(N'${base}')<>${baseSid} OR SUSER_SID(N'${base}') IS NULL THROW 51000,'Base principal changed',1; DROP LOGIN [${base}];`);
 throw error;
}finally{await pool.close()}
