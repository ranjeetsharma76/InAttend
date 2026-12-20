// Rehearses on one explicitly named, restored local clone; never targets the source DB.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import mssql from 'mssql';
import {runLocalP0Sqlcmd} from './lib/mssql-p0-sqlcmd.mjs';
import {classifyTables,buildMssqlRlsPolicySql} from './generate-mssql-rls-policy.mjs';
import {collectMssqlRlsCoverage} from './lib/mssql-rls-coverage.mjs';
import {buildRuntimeTableGrants} from './lib/mssql-runtime-table-grants.mjs';
import {openDatabase} from '../server/database.js';
import {runScheduledMaintenanceTick} from '../server/scheduler.js';
import {createApp} from '../server/app.js';

const name='inattend_rehearsal_9c396b83d15e4777',run='9c396b83d15e4777',dbId=10;
const env=JSON.parse(readFileSync('.data/local-mssql/env.json','utf8'));
const text=readFileSync('.data/local-mssql/admin-login.txt','utf8');
const username=text.match(/^Username:\s*(.+)$/im)?.[1].trim();
const password=text.match(/^Password:\s*(.+)$/im)?.[1].trim();
if(username!=='admin'||!password)throw new Error('Unexpected local administrator.');
const conn=(key,user)=>{
 const value=env[key],parsed=mssql.ConnectionPool.parseConnectionString(value);
 if(parsed.server!=='127.0.0.1'||parsed.database!=='inattend_local'||parsed.user!==user)throw new Error('Unexpected connection identity.');
 const output=value.replace(/\b(database|initial catalog)\s*=\s*inattend_local(?=;|$)/i,`$1=${name}`);
 if(output===value||mssql.ConnectionPool.parseConnectionString(output).database!==name)throw new Error('Clone target replacement failed.');
 return output;
};
const mig=conn('INATTEND_MIGRATION_DATABASE_URL','inattend_local_mig');
const runUrl=conn('DATABASE_URL','inattend_local_run');
const boot=conn('INATTEND_BOOTSTRAP_DATABASE_URL','inattend_local_boot');
const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'DESKTOP-RANBAN' OR DB_NAME()<>N'${name}' OR DB_ID()<>${dbId} OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_rehearsal_owner' AND CONVERT(nvarchar(128),value)=N'local-cutover-rehearsal') OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_rehearsal_run' AND CONVERT(nvarchar(128),value)=N'${run}') THROW 51000,'Clone identity mismatch',1;`;
const admin=async sql=>runLocalP0Sqlcmd(`USE [${name}]; ${guard}\n${sql}`);
const pool=new mssql.ConnectionPool(mig);
let db,server;
try{
 await pool.connect();
 const q=async(sql,args=[])=>{const req=pool.request();args.forEach((v,i)=>req.input(`p${i}`,v));return (await req.query(`${guard}\n${sql}`)).recordset||[]};
 const companies=await q('SELECT id,name FROM dbo.companies');
 assert.equal(companies.length,1);assert.equal(companies[0].name,'InAttend Local Test');
 const company=companies[0].id;
 if(!/^[0-9a-f-]{36}$/i.test(company))throw new Error('Invalid cloned company ID.');
 const [before]=await q(`SELECT (SELECT COUNT(*) FROM sys.security_policies) AS policies,(SELECT COUNT(*) FROM dbo.alert_channels) AS channels`);
 assert.equal(before.policies,0);assert.equal(before.channels,0);
 await admin(`IF EXISTS(SELECT 1 FROM dbo.inattend_tenants) OR EXISTS(SELECT 1 FROM dbo.inattend_company_tenants) OR EXISTS(SELECT 1 FROM dbo.inattend_company_principal_grants) THROW 51000,'Unexpected prior bindings',1;
 INSERT dbo.inattend_tenants(id,name,status,created_at) VALUES(N'${company}',N'Local rehearsal tenant',N'Active',CONVERT(nvarchar(40),SYSUTCDATETIME(),127));
 INSERT dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(N'${company}',N'${company}',N'local-rehearsal',CONVERT(nvarchar(40),SYSUTCDATETIME(),127));
 INSERT dbo.inattend_company_principal_grants(principal_name,company_id) VALUES(N'inattend_local_run',N'${company}');`);
 const tables=await q("SELECT t.name AS table_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id WHERE s.name='dbo' AND t.is_ms_shipped=0 ORDER BY t.name");
 const columns=await q("SELECT t.name AS table_name,c.name AS col_name,c.is_nullable,ty.name AS type_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id JOIN sys.columns c ON c.object_id=t.object_id JOIN sys.types ty ON ty.user_type_id=c.user_type_id WHERE s.name='dbo' AND t.is_ms_shipped=0 AND c.name IN ('company_id','tenant_id') ORDER BY t.name,c.name");
 const ddl=buildMssqlRlsPolicySql(classifyTables(tables,columns,{includePreauthFilter:true}));
 for(const batch of ddl.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean)){
  await q(/(?:^|\n)CREATE FUNCTION\b/i.test(batch)?`EXEC(N'${batch.replaceAll("'","''")}')`:batch);
 }
 for(const policy of ['inattend_company_rls_policy','inattend_nullable_company_rls_policy','inattend_preauth_block_rls_policy','inattend_companies_rls_policy','inattend_sessions_rls_policy'])
  await q(`ALTER SECURITY POLICY dbo.[${policy}] WITH (STATE=ON)`);
 const coverage=await collectMssqlRlsCoverage(q);
 assert.deepEqual(coverage.problems,[]);
 for(const statement of buildRuntimeTableGrants('inattend_local_run',coverage))if(/^(REVOKE|GRANT)\b/.test(statement))await q(statement);
 db=await openDatabase({provider:'mssql',url:mig,bootstrapUrl:boot,companyConnections:JSON.stringify({[company]:runUrl}),trustedTenantRouting:true,schemaMode:'verify'});
 server=createApp(db).listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const base=`http://127.0.0.1:${server.address().port}`;
 const login=await fetch(`${base}/api/login`,{method:'POST',headers:{'content-type':'application/json',origin:'http://localhost:3000'},body:JSON.stringify({username,password})});
 assert.equal(login.status,200,'Scoped clone login');
 const cookie=login.headers.get('set-cookie')?.split(';')[0];assert.ok(cookie);
 const me=await fetch(`${base}/api/me`,{headers:{cookie}});assert.equal(me.status,200,'Scoped clone session');
 const tick=await runScheduledMaintenanceTick(db,{now:new Date('2030-01-15T12:00:00Z')});
 assert.equal(tick.companiesChecked,1);assert.deepEqual(tick.errors,[]);
 console.log(JSON.stringify({clone:true,coverage:coverage.tableCount,login:true,session:true,scheduler:true}));
}finally{
 if(server)await new Promise(resolve=>server.close(resolve));
 if(db)await db.close();
 await pool.close();
}
