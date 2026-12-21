-- Fail-closed SID binding for staged organization identities. No access is granted.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF COL_LENGTH(N'dbo.inattend_org_admin_principals',N'principal_sid') IS NOT NULL OR OBJECT_ID(N'dbo.inattend_bind_org_admin_sid') IS NOT NULL OR CERT_ID(N'inattend_org_sid_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_org_sid_signer') IS NOT NULL
 THROW 51000,'Organization SID objects already exist; inspect before migration.',1;
ALTER TABLE dbo.inattend_org_admin_principals ADD principal_sid VARBINARY(85) NULL;
GO
ALTER FUNCTION dbo.inattend_org_admin_authorized(@tenant_id NVARCHAR(64), @user_id NVARCHAR(64))
RETURNS TABLE WITH SCHEMABINDING AS RETURN
 SELECT 1 AS permitted
 FROM dbo.inattend_org_admin_principals AS a
 JOIN dbo.inattend_company_principal_grants AS g ON g.principal_name=a.principal_name AND g.company_id=a.company_id
 JOIN dbo.inattend_company_tenants AS m ON m.company_id=a.company_id AND m.tenant_id=a.tenant_id
 JOIN dbo.inattend_tenants AS t ON t.id=m.tenant_id
 JOIN dbo.users AS u ON u.id=a.user_id AND u.company_id=a.company_id
 WHERE a.principal_name=USER_NAME() AND a.principal_sid IS NOT NULL AND a.principal_sid=SUSER_SID()
   AND a.tenant_id=@tenant_id AND a.user_id=@user_id
   AND a.company_id=CONVERT(NVARCHAR(64),SESSION_CONTEXT(N'inattend.company_id'))
   AND a.is_active=1 AND t.status=N'Active' AND COALESCE(u.status,N'Active')=N'Active';
GO
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=N'CREATE CERTIFICATE inattend_org_sid_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend organization identity SID binding'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_org_sid_signer FROM CERTIFICATE inattend_org_sid_cert;
REVOKE CONNECT FROM inattend_org_sid_signer;
GRANT VIEW DEFINITION TO inattend_org_sid_signer;
GRANT SELECT,INSERT,UPDATE ON dbo.inattend_org_admin_principals TO inattend_org_sid_signer;
GRANT INSERT ON dbo.integration_archive_events TO inattend_org_sid_signer;
GRANT INSERT ON dbo.audit_events TO inattend_org_sid_signer;
EXEC(N'CREATE PROCEDURE dbo.inattend_bind_org_admin_sid
 @principal NVARCHAR(128),@expected_sid VARBINARY(85),@previous_sid VARBINARY(85),@version INT,@reason NVARCHAR(400)
 AS BEGIN SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @@TRANCOUNT=0 OR ISNULL(IS_MEMBER(N''inattend_org_provisioners''),0)<>1 THROW 51000,''Verified provisioning transaction required.'',1;
 DECLARE @operator NVARCHAR(128)=USER_NAME(),@actual VARBINARY(85),@old VARBINARY(85),@current INT,@tenant NVARCHAR(64),@company NVARCHAR(64),@user NVARCHAR(64),@now NVARCHAR(40)=CONVERT(NVARCHAR(27),SYSUTCDATETIME(),126)+N''Z'';
 IF @operator IS NULL OR LEN(@operator)>64 OR @principal IS NULL OR @expected_sid IS NULL OR DATALENGTH(@expected_sid)=0 OR @version IS NULL OR @version<1 OR @reason IS NULL OR LEN(LTRIM(RTRIM(@reason)))=0 THROW 51000,''Invalid SID binding request.'',1;
 SELECT @actual=sid FROM sys.database_principals WHERE name=@principal AND type=N''S'' AND authentication_type IN (1,2);
 IF @actual IS NULL OR @actual<>@expected_sid OR SUSER_SID(@principal) IS NULL OR SUSER_SID(@principal)<>@actual THROW 51000,''SQL principal SID mismatch.'',1;
 SELECT @old=principal_sid,@current=row_version,@tenant=tenant_id,@company=company_id,@user=user_id FROM dbo.inattend_org_admin_principals WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=@principal;
 IF @current IS NULL OR @current<>@version OR (@old IS NULL AND @previous_sid IS NOT NULL) OR (@old IS NOT NULL AND (@previous_sid IS NULL OR @old<>@previous_sid)) THROW 51000,''SID binding version conflict.'',1;
 IF @old=@actual THROW 51000,''SID is already bound.'',1;
 UPDATE dbo.inattend_org_admin_principals SET principal_sid=@actual,row_version=row_version+1 WHERE principal_name=@principal AND row_version=@version;
 IF @@ROWCOUNT<>1 THROW 51000,''SID binding version conflict.'',1;
 INSERT INTO dbo.integration_archive_events(id,tenant_id,company_id,record_id,record_kind,action,reason,actor_id,occurred_at) VALUES(CONVERT(NVARCHAR(36),NEWID()),@tenant,@company,@user,N''org_admin_sid'',N''bound'',@reason,@operator,@now);
 INSERT INTO dbo.audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(CONVERT(NVARCHAR(36),NEWID()),@company,@operator,N''organization.admin_sid_bound'',@user,@now);
 SELECT @version+1 AS rowVersion;
 END;');
REVOKE EXECUTE ON OBJECT::dbo.inattend_bind_org_admin_sid FROM public;
-- A provisioned but unbound or replaced login is not a usable last administrator.
DECLARE @definition NVARCHAR(MAX)=OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_provision_org_admin'));
DECLARE @old NVARCHAR(MAX)=N'AND DATABASE_PRINCIPAL_ID(p.principal_name) IS NOT NULL;';
IF @definition IS NULL OR CHARINDEX(@old,@definition)=0 OR NOT EXISTS(SELECT 1 FROM sys.crypt_properties p JOIN sys.certificates c ON c.thumbprint=p.thumbprint WHERE p.major_id=OBJECT_ID(N'dbo.inattend_provision_org_admin') AND c.name=N'inattend_org_provision_cert') THROW 51000,'Provisioning procedure is not the expected signed version.',1;
SET @definition=REPLACE(@definition,N'CREATE PROCEDURE dbo.inattend_provision_org_admin',N'ALTER PROCEDURE dbo.inattend_provision_org_admin');
SET @definition=REPLACE(@definition,@old,N'AND DATABASE_PRINCIPAL_ID(p.principal_name) IS NOT NULL AND p.principal_sid IS NOT NULL AND p.principal_sid=SUSER_SID(p.principal_name);');
IF @definition NOT LIKE N'%ALTER PROCEDURE dbo.inattend_provision_org_admin%' THROW 51000,'Provisioning procedure definition changed.',1;
EXEC(@definition);
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_bind_org_admin_sid BY CERTIFICATE inattend_org_sid_cert WITH PASSWORD=N'''+@pw+N'''; ADD SIGNATURE TO OBJECT::dbo.inattend_provision_org_admin BY CERTIFICATE inattend_org_sid_cert WITH PASSWORD=N'''+@pw+N'''; ALTER CERTIFICATE inattend_org_sid_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
