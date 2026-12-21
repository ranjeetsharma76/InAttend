// Isolated F-05 checks; provisioning and teardown use the guarded P0 harness.
import assert from 'node:assert/strict';
import {unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import mssql from 'mssql';
import {newFixtureNames} from './lib/mssql-p0-harness.mjs';
import {createLocalP0Adapter} from './lib/mssql-p0-local-adapter.mjs';
import {runP0Attempt} from './lib/mssql-p0-attempt.mjs';
import {migrateP0Fixture} from './lib/mssql-p0-migrate.mjs';
import {runLocalP0Sqlcmd} from './lib/mssql-p0-sqlcmd.mjs';
import {buildMssqlFkCutoverSql} from './generate-mssql-flags-cutover.mjs';

const [server,scratch]=process.argv.slice(2);
if(!server||!scratch)throw new Error('Verified local server and owned scratch directory required.');
const directory=resolve(scratch),names=newFixtureNames(),intentPath=join(directory,`${names.database}.intent.json`);
const adapter=createLocalP0Adapter({scratch:{directory,sentinel:join(directory,'sentinel.txt')}});
const result=await runP0Attempt({names,server,intentPath,minFreeBytes:192*1024*1024,adapter,exercise:async({intent,observed,passwords})=>{
 await migrateP0Fixture({intent,observed,passwords,driver:mssql});
 const guard=`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_NAME()<>N'${names.database}' OR DB_ID()<>${observed.databaseId} OR NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture identity mismatch',1;`;
 const admin=async sql=>runLocalP0Sqlcmd(`USE [${names.database}]; ${guard}\nSET QUOTED_IDENTIFIER ON; ${sql}`);
 const literal=s=>`N'${s.replaceAll("'","''")}'`;
 const generator=mode=>buildMssqlFkCutoverSql({mode}).replace(/^\s*GO\s*$/gim,'');
 const outcome=async(mode,user='')=>{
  const impersonate=user?`EXECUTE AS USER=N'${user}';`:'';
  const revert=user?'REVERT;':'';
  const out=await admin(`SET NOCOUNT ON; DECLARE @code INT=0; ${impersonate} BEGIN TRY EXEC sys.sp_executesql ${literal(generator(mode))}; END TRY BEGIN CATCH SET @code=ERROR_NUMBER(); IF @@TRANCOUNT>0 ROLLBACK; END CATCH; ${revert} SELECT 'F05_CODE='+CONVERT(VARCHAR(10),@code);`);
  const m=out.match(/F05_CODE=(\d+)/);if(!m)throw new Error('Missing fixture outcome.');return Number(m[1]);
 };
 await admin(`INSERT dbo.companies(id,name,created_at) VALUES(N'c',N'Fixture',N'2026-01-01T00:00:00Z');
 INSERT dbo.inattend_tenants(id,name,status,created_at) VALUES(N'c',N'Fixture',N'Active',N'2026-01-01T00:00:00Z');
 INSERT dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(N'c',N'c',N'fixture',N'2026-01-01T00:00:00Z');
 INSERT dbo.tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,row_version,updated_at) VALUES(N'f',N'c',NULL,N'FIXTURE',1,1,1,N'2026-01-01T00:00:00Z');
 GRANT VIEW DEFINITION ON OBJECT::dbo.tenant_module_flags TO [${names.runtime}];
 GRANT VIEW DEFINITION ON OBJECT::dbo.companies TO [${names.runtime}];
 GRANT VIEW DEFINITION ON OBJECT::dbo.inattend_tenants TO [${names.runtime}];
 GRANT VIEW DEFINITION ON OBJECT::dbo.inattend_company_tenants TO [${names.runtime}];
 EXEC(N'CREATE SCHEMA p0_hidden');
 EXEC(N'CREATE FUNCTION dbo.p0_f05_scope(@id nvarchar(64)) RETURNS TABLE WITH SCHEMABINDING AS RETURN SELECT 1 AS allowed WHERE @id IS NOT NULL');
 EXEC(N'CREATE SECURITY POLICY p0_hidden.[policy] ADD FILTER PREDICATE dbo.p0_f05_scope(id) ON dbo.companies WITH (STATE=ON)');`);
 assert.equal(await outcome('forward',names.runtime),51003,'Table-only metadata visibility must fail before table access.');
 assert.equal(await outcome('forward'),51004,'Active policy outside dbo must be detected.');
 await admin('ALTER SECURITY POLICY p0_hidden.[policy] WITH (STATE=OFF)');
 await admin("INSERT dbo.inattend_tenants(id,name,status,created_at) VALUES(N't',N'Other',N'Active',N'2026-01-01T00:00:00Z'); UPDATE dbo.inattend_company_tenants SET tenant_id=N't' WHERE company_id=N'c';");
 assert.equal(await outcome('forward'),51006,'An FK-only swap must reject a mismatched ownership mapping.');
 await admin("UPDATE dbo.inattend_company_tenants SET tenant_id=N'c' WHERE company_id=N'c';");
 await admin("INSERT dbo.companies(id,name,created_at) VALUES(N'c2',N'Other company',N'2026-01-01T00:00:00Z'); INSERT dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(N'c2',N'c',N'fixture',N'2026-01-01T00:00:00Z');");
 assert.equal(await outcome('forward'),51006,'An FK-only swap must reject shared tenants.');
 await admin("DELETE dbo.inattend_company_tenants WHERE company_id=N'c2'; DELETE dbo.companies WHERE id=N'c2';");
 const replaceFk=async suffix=>{const result=await admin(`SET NOCOUNT ON; BEGIN TRY DECLARE @fk sysname=(SELECT fk.name FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=fk.object_id JOIN sys.columns c ON c.object_id=fc.parent_object_id AND c.column_id=fc.parent_column_id WHERE fk.parent_object_id=OBJECT_ID(N'dbo.tenant_module_flags') AND c.name=N'tenant_id'); IF @fk IS NULL THROW 51000,'Fixture FK missing',1; DECLARE @ddl nvarchar(max)=N'ALTER TABLE dbo.tenant_module_flags DROP CONSTRAINT '+QUOTENAME(@fk); EXEC(@ddl); EXEC(N'ALTER TABLE dbo.tenant_module_flags WITH CHECK ADD CONSTRAINT p0_fk_actions FOREIGN KEY(tenant_id) REFERENCES dbo.companies(id) ${suffix}'); SELECT 'FK_CREATE_CODE=0'; END TRY BEGIN CATCH SELECT 'FK_CREATE_CODE='+CONVERT(varchar(12),ERROR_NUMBER()); END CATCH;`);if(!result.includes('FK_CREATE_CODE=0'))throw Error(result.match(/FK_CREATE_CODE=\d+/)?.[0]||'Missing FK outcome')};
 for(const suffix of ['ON DELETE CASCADE','ON UPDATE CASCADE','NOT FOR REPLICATION']){
  try{await replaceFk(suffix)}catch(error){throw new Error(`Unable to create fixture FK variant ${suffix}`,{cause:error})}
  assert.equal(await outcome('forward'),51005,`Unsafe FK ${suffix} must fail closed.`);
 }
 await replaceFk('');
 assert.equal(await outcome('forward'),0);assert.equal(await outcome('forward'),0);
 await admin("UPDATE dbo.inattend_company_tenants SET tenant_id=N't' WHERE company_id=N'c';");
 assert.equal(await outcome('rollback'),51006,'Rollback must reject changed flag ownership even if IDs still exist.');
 await admin("UPDATE dbo.inattend_company_tenants SET tenant_id=N'c' WHERE company_id=N'c';");
 await admin("UPDATE dbo.inattend_tenants SET status=N'active' WHERE id=N'c';");
 assert.equal(await outcome('rollback'),51006,'Rollback must reject an ambiguous tenant status.');
 await admin("UPDATE dbo.inattend_tenants SET status=N'Active' WHERE id=N'c'; INSERT dbo.companies(id,name,created_at) VALUES(N'c2',N'Other company',N'2026-01-01T00:00:00Z'); INSERT dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(N'c2',N'c',N'fixture',N'2026-01-01T00:00:00Z');");
 assert.equal(await outcome('rollback'),51006,'Rollback must reject a shared tenant.');
 await admin("DELETE dbo.inattend_company_tenants WHERE company_id=N'c2'; UPDATE dbo.tenant_module_flags SET company_id=N'c2' WHERE id=N'f';");
 assert.equal(await outcome('rollback'),51006,'Rollback must reject a cross-company override.');
 await admin("UPDATE dbo.tenant_module_flags SET company_id=NULL WHERE id=N'f'; DELETE dbo.companies WHERE id=N'c2';");
 assert.equal(await outcome('rollback'),0);assert.equal(await outcome('rollback'),0);
 const out=await admin("SET NOCOUNT ON; SELECT 'ROWS='+CONVERT(VARCHAR(10),COUNT(*)) FROM dbo.tenant_module_flags; SELECT 'TARGET='+OBJECT_NAME(fk.referenced_object_id) FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id=fk.object_id JOIN sys.columns c ON c.object_id=fkc.parent_object_id AND c.column_id=fkc.parent_column_id WHERE fk.parent_object_id=OBJECT_ID(N'dbo.tenant_module_flags') AND c.name=N'tenant_id';");
 assert.ok(out.includes('ROWS=1')&&out.includes('TARGET=companies'));
 return {tableOnlyVisibilityRejected:true,crossSchemaRlsRejected:true,mismatchedFlagOwnerRejected:true,sharedTenantRejected:true,unsafeFkActionsRejected:3,forwardAndRetry:true,rollbackOwnerDriftRejected:true,rollbackInactiveTenantRejected:true,rollbackSharedTenantRejected:true,rollbackCrossCompanyRejected:true,rollbackAndRetry:true,rowsPreserved:true};
}});
await unlink(intentPath);
console.log(JSON.stringify(result));
