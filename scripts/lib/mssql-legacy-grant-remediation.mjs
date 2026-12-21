import {RUN_SCOPED_LEGACY_CLEANUP_PROCS} from '../generate-mssql-grants.mjs';

const name=/^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const host=/^[A-Za-z0-9_.\\-]{1,128}$/;
const sid=/^(?:[a-f0-9]{2}){1,85}$/i;
const bad=()=>new Error('Invalid legacy grant remediation target.');
export const UNSAFE_V116_LEGACY_PROCS=Object.freeze(RUN_SCOPED_LEGACY_CLEANUP_PROCS.map(x=>x.replace('inattend_scoped_','inattend_')));

// No replacement permissions are granted. This is a targeted security change,
// not a complete deployment or proof of company isolation.
export function buildLegacyGrantRemediation(t){
 if(!t||!host.test(t.serverName||'')||!name.test(t.database||'')||!Number.isSafeInteger(t.databaseId)||t.databaseId<=4||!Number.isSafeInteger(t.schemaVersion)||t.schemaVersion<116||!name.test(t.auditPrincipal||'')||!Array.isArray(t.principals)||t.principals.length!==2||t.principals.some(x=>!name.test(x?.name||'')||!sid.test(x?.sid||''))||new Set(t.principals.map(x=>x.name.toLowerCase())).size!==2||!t.principals.some(x=>x.name.toLowerCase()===t.auditPrincipal.toLowerCase()))throw bad();
 const procValues=UNSAFE_V116_LEGACY_PROCS.map(x=>`(N'${x}')`).join(',');
 const pin=t.principals.map(p=>`IF SUSER_SID(N'${p.name}') IS NULL OR SUSER_SID(N'${p.name}')<>0x${p.sid} OR NOT EXISTS(SELECT 1 FROM sys.database_principals WHERE name=N'${p.name}' AND sid=0x${p.sid}) THROW 51000,'Runtime principal identity mismatch.',1;`).join('\n');
 const checkDirect=t.principals.map(p=>`IF (SELECT COUNT(*) FROM sys.database_permissions d JOIN sys.objects o ON o.object_id=d.major_id JOIN @procs p ON p.name=o.name WHERE d.class=1 AND d.minor_id=0 AND d.permission_name=N'EXECUTE' AND d.state=N'G' AND d.grantee_principal_id=DATABASE_PRINCIPAL_ID(N'${p.name}'))<>${UNSAFE_V116_LEGACY_PROCS.length} THROW 51000,'Legacy direct grants changed; inspect before proceeding.',1;`).join('\n');
 const revoke=t.principals.flatMap(p=>UNSAFE_V116_LEGACY_PROCS.map(proc=>`REVOKE EXECUTE ON OBJECT::dbo.[${proc}] FROM [${p.name}];`)).join('\n');
 const checks=t.principals.map(p=>`BEGIN TRY EXECUTE AS LOGIN=N'${p.name}';
 IF EXISTS(SELECT 1 FROM @procs WHERE ISNULL(HAS_PERMS_BY_NAME(N'dbo.'+name,N'OBJECT',N'EXECUTE'),1)<>0) THROW 51000,'Legacy execution remains granted or unknown.',1;
 IF ISNULL(HAS_PERMS_BY_NAME(N'dbo.audit_events',N'OBJECT',N'UPDATE'),1)<>0 OR ISNULL(HAS_PERMS_BY_NAME(N'dbo.audit_events',N'OBJECT',N'DELETE'),1)<>0 THROW 51000,'Audit write privilege remains granted or unknown.',1;
 IF EXISTS(SELECT 1 FROM @auditColumns WHERE ISNULL(HAS_PERMS_BY_NAME(N'dbo.audit_events',N'OBJECT',N'UPDATE',name,N'COLUMN'),1)<>0) THROW 51000,'Audit column update remains granted or unknown.',1;
 REVERT; END TRY BEGIN CATCH REVERT; THROW; END CATCH;`).join('\n');
 const audits=t.principals.map(p=>`INSERT INTO dbo.audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(CONVERT(nvarchar(36),NEWID()),@company,@actor,N'security.legacy_cleanup_grants_revoked',N'${p.name}',@now);`).join('\n');
 return `USE [${t.database}]; SET NOCOUNT ON; SET XACT_ABORT ON; SET LOCK_TIMEOUT 10000;
 IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${t.serverName}' OR DB_ID()<>${t.databaseId} OR ISNULL(IS_SRVROLEMEMBER(N'sysadmin'),0)<>1 OR (SELECT MAX(version) FROM dbo.schema_migrations)<>${t.schemaVersion} THROW 51000,'Remediation target mismatch.',1;
 IF EXISTS(SELECT 1 FROM sys.security_policies) THROW 51000,'Unexpected security policies; inspect before proceeding.',1;
 BEGIN TRAN;
 DECLARE @lock int; EXEC @lock=sys.sp_getapplock @Resource=N'inattend.legacy.grants.remediation',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000; IF @lock<0 THROW 51000,'Remediation lock unavailable.',1;
 ${pin}
 DECLARE @procs TABLE(name sysname PRIMARY KEY); INSERT @procs(name) VALUES ${procValues};
 DECLARE @auditColumns TABLE(name sysname PRIMARY KEY); INSERT @auditColumns(name) SELECT name FROM sys.columns WHERE object_id=OBJECT_ID(N'dbo.audit_events');
 IF (SELECT COUNT(*) FROM @auditColumns)<>6 THROW 51000,'Audit column inventory changed.',1;
 IF (SELECT COUNT(*) FROM @procs)<>24 OR EXISTS(SELECT 1 FROM @procs WHERE OBJECT_ID(N'dbo.'+name,N'P') IS NULL) THROW 51000,'Legacy procedure inventory mismatch.',1;
 ${checkDirect}
 IF NOT EXISTS(SELECT 1 FROM sys.database_permissions WHERE class=1 AND major_id=OBJECT_ID(N'dbo.audit_events') AND minor_id=0 AND permission_name=N'UPDATE' AND state=N'G' AND grantee_principal_id=DATABASE_PRINCIPAL_ID(N'${t.auditPrincipal}')) THROW 51000,'Audit grant changed; inspect before proceeding.',1;
 DECLARE @company nvarchar(64),@actor nvarchar(128)=ORIGINAL_LOGIN(),@now nvarchar(40)=CONVERT(nvarchar(27),SYSUTCDATETIME(),126)+N'Z';
 IF @actor IS NULL OR LEN(@actor)>64 OR (SELECT COUNT(*) FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=N'${t.auditPrincipal}')<>1 THROW 51000,'Audit identity or company binding mismatch.',1;
 SELECT @company=company_id FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=N'${t.auditPrincipal}';
 ${revoke}
 REVOKE UPDATE ON OBJECT::dbo.audit_events FROM [${t.auditPrincipal}];
 ${checks}
 ${audits}
 COMMIT; SELECT 1 AS remediated,${UNSAFE_V116_LEGACY_PROCS.length * t.principals.length} AS legacy_grants_revoked;`;
}
