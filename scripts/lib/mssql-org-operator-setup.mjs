// Strict, target-pinned setup batch. No credentials are embedded in SQL.
const ident=/^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const host=/^[A-Za-z0-9_.\\-]{1,128}$/;
const authority=/^[A-Za-z0-9_.@\\-]{1,128}$/;
const hex=/^(?:[a-f0-9]{2}){1,85}$/i;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad=()=>new Error('Invalid organization operator setup target.');

export function buildOrgOperatorSetupSql(t){
 if(!t||!host.test(t.serverName||'')||!authority.test(t.authorityLogin||'')||!ident.test(t.database||'')||!Number.isSafeInteger(t.databaseId)||t.databaseId<=4||!ident.test(t.operatorLogin||'')||!ident.test(t.statusSigner||'')||t.operatorLogin.toLowerCase()===t.statusSigner.toLowerCase()||!hex.test(t.operatorSid||'')||!hex.test(t.authoritySid||'')||t.operatorSid.toLowerCase()===t.authoritySid.toLowerCase()||!/^[a-f0-9]{40}$/i.test(t.signerThumbprint||'')||!uuid.test(t.tenant||'')||!uuid.test(t.company||'')||typeof t.reason!=='string'||!t.reason.trim()||t.reason.length>400||/[\x00-\x1f]/.test(t.reason))throw bad();
 const reason=t.reason.trim().replaceAll("'","''");
 return `USE [${t.database}]; SET XACT_ABORT ON; SET NOCOUNT ON;
 IF LOWER(CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')))<>LOWER(N'${t.serverName}') OR DB_ID()<>${t.databaseId} OR SUSER_SID() IS NULL OR SUSER_SID()<>0x${t.authoritySid} OR ORIGINAL_LOGIN() IS NULL OR LOWER(ORIGINAL_LOGIN())<>LOWER(N'${t.authorityLogin}') OR ISNULL(HAS_PERMS_BY_NAME(NULL,NULL,N'CONTROL SERVER'),0)<>1 THROW 51000,'Operator setup target or authority mismatch.',1;
 IF SUSER_SID(N'${t.operatorLogin}') IS NULL OR SUSER_SID(N'${t.operatorLogin}')<>0x${t.operatorSid} OR NOT EXISTS(SELECT 1 FROM sys.database_principals WHERE name=N'${t.operatorLogin}' AND type='S' AND sid=0x${t.operatorSid}) THROW 51000,'Operator identity mismatch.',1;
 IF DATABASE_PRINCIPAL_ID(N'inattend_org_provisioners') IS NULL OR EXISTS(SELECT 1 FROM sys.database_role_members WHERE role_principal_id=DATABASE_PRINCIPAL_ID(N'inattend_org_provisioners')) OR OBJECT_ID(N'dbo.inattend_provision_org_admin') IS NULL OR OBJECT_ID(N'dbo.inattend_bind_org_admin_sid') IS NULL THROW 51000,'Provisioning role or procedures require review.',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_tenants m JOIN dbo.inattend_tenants t ON t.id=m.tenant_id WHERE m.company_id=N'${t.company}' AND m.tenant_id=N'${t.tenant}' AND t.status=N'Active') THROW 51000,'Organization membership mismatch.',1;
 IF NOT EXISTS(SELECT 1 FROM sys.certificates WHERE name=N'inattend_org_status_cert' AND CONVERT(varchar(128),thumbprint,2)=UPPER(N'${t.signerThumbprint}') AND pvt_key_encryption_type='NA') OR (SELECT COUNT(DISTINCT p.major_id) FROM sys.crypt_properties p JOIN sys.certificates c ON c.thumbprint=p.thumbprint WHERE c.name=N'inattend_org_status_cert' AND p.class=1 AND p.major_id IN (OBJECT_ID(N'dbo.inattend_provision_org_admin'),OBJECT_ID(N'dbo.inattend_bind_org_admin_sid'),OBJECT_ID(N'dbo.inattend_org_integration_archive_locked')))<>3 THROW 51000,'Signer certificate or signatures mismatch.',1;
 IF SUSER_ID(N'${t.statusSigner}') IS NOT NULL OR EXISTS(SELECT 1 FROM master.sys.certificates WHERE name=N'${t.statusSigner}') THROW 51000,'Status signer already exists.',1;
 BEGIN TRAN;
 DECLARE @lock int; EXEC @lock=sys.sp_getapplock @Resource=N'inattend.org.operator.setup',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000; IF @lock<0 THROW 51000,'Operator setup lock unavailable.',1;
 DECLARE @cert varbinary(max)=CERTENCODED(CERT_ID(N'inattend_org_status_cert'));
 IF @cert IS NULL THROW 51000,'Status certificate unavailable.',1;
 DECLARE @sql nvarchar(max)=N'CREATE CERTIFICATE [${t.statusSigner}] FROM BINARY=0x'+CONVERT(varchar(max),@cert,2)+N'; CREATE LOGIN [${t.statusSigner}] FROM CERTIFICATE [${t.statusSigner}]; REVOKE CONNECT SQL FROM [${t.statusSigner}]; GRANT ALTER ANY LOGIN TO [${t.operatorLogin}];';
 EXEC master.sys.sp_executesql @sql;
 ALTER ROLE inattend_org_provisioners ADD MEMBER [${t.operatorLogin}]; ALTER ROLE db_owner ADD MEMBER [${t.operatorLogin}];
 GRANT EXECUTE ON OBJECT::dbo.inattend_provision_org_admin TO inattend_org_provisioners;
 GRANT EXECUTE ON OBJECT::dbo.inattend_bind_org_admin_sid TO inattend_org_provisioners;
 DECLARE @actor nvarchar(128)=ORIGINAL_LOGIN(),@now nvarchar(40)=CONVERT(nvarchar(27),SYSUTCDATETIME(),126)+N'Z';
 IF @actor IS NULL OR LEN(@actor)>64 THROW 51000,'Operator setup audit identity invalid.',1;
 INSERT INTO dbo.integration_archive_events(id,tenant_id,company_id,record_id,record_kind,action,reason,actor_id,occurred_at) VALUES(CONVERT(nvarchar(36),NEWID()),N'${t.tenant}',N'${t.company}',N'${t.operatorLogin}',N'org_operator',N'configured',N'${reason}',@actor,@now);
 INSERT INTO dbo.audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(CONVERT(nvarchar(36),NEWID()),N'${t.company}',@actor,N'organization.operator_configured',N'${t.operatorLogin}',@now);
 COMMIT; SELECT 1 AS configured;`;
}
