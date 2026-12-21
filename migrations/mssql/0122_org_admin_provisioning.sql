-- Staged operator-only provisioning. The role is created empty; no application grants are issued.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF DATABASE_PRINCIPAL_ID(N'inattend_org_provisioners') IS NOT NULL OR OBJECT_ID(N'dbo.inattend_provision_org_admin') IS NOT NULL OR CERT_ID(N'inattend_org_provision_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_org_provision_signer') IS NOT NULL
 THROW 51000,'Organization provisioning objects already exist; inspect before migration.',1;
CREATE ROLE inattend_org_provisioners AUTHORIZATION dbo;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=N'CREATE CERTIFICATE inattend_org_provision_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend organization administrator provisioning'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_org_provision_signer FROM CERTIFICATE inattend_org_provision_cert;
REVOKE CONNECT FROM inattend_org_provision_signer;
GRANT SELECT,INSERT,UPDATE ON OBJECT::dbo.inattend_org_admin_principals TO inattend_org_provision_signer;
GRANT INSERT ON OBJECT::dbo.integration_archive_events TO inattend_org_provision_signer;
GRANT INSERT ON OBJECT::dbo.audit_events TO inattend_org_provision_signer;
EXEC(N'CREATE PROCEDURE dbo.inattend_provision_org_admin
 @principal NVARCHAR(128), @tenant NVARCHAR(64), @company NVARCHAR(64), @user NVARCHAR(64),
 @activate BIT, @version INT, @reason NVARCHAR(400)
 AS BEGIN SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Provisioning requires an explicit transaction.'',1;
 IF ISNULL(IS_MEMBER(N''inattend_org_provisioners''),0)<>1 THROW 51000,''Verified provisioning identity required.'',1;
 DECLARE @operator NVARCHAR(128)=USER_NAME(),@now NVARCHAR(40)=CONVERT(NVARCHAR(27),SYSUTCDATETIME(),126)+N''Z'',@current INT,@active INT,@locked INT;
 IF @operator IS NULL OR LEN(@operator)>64 OR @principal IS NULL OR LEN(LTRIM(RTRIM(@principal)))=0 OR @tenant IS NULL OR @company IS NULL OR @user IS NULL OR @activate IS NULL OR @version IS NULL OR @version<0 OR @reason IS NULL OR LEN(LTRIM(RTRIM(@reason)))=0
   THROW 51000,''Invalid organization provisioning request.'',1;
 IF DATABASE_PRINCIPAL_ID(@principal) IS NULL THROW 51000,''Organization principal does not exist.'',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_principal_grants WHERE principal_name=@principal AND company_id=@company)
   OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_tenants m JOIN dbo.inattend_tenants t ON t.id=m.tenant_id AND t.status=N''Active'' WHERE m.company_id=@company AND m.tenant_id=@tenant)
   OR NOT EXISTS(SELECT 1 FROM dbo.users u WHERE u.id=@user AND u.company_id=@company AND COALESCE(u.status,N''Active'')=N''Active'')
   THROW 51000,''Organization principal, membership or user is invalid.'',1;
 SELECT @current=row_version,@active=is_active FROM dbo.inattend_org_admin_principals WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=@principal;
 IF @current IS NULL BEGIN
   IF @version<>0 OR @activate<>1 THROW 51000,''Provisioning version conflict.'',1;
   INSERT INTO dbo.inattend_org_admin_principals(principal_name,tenant_id,company_id,user_id,is_active,row_version,granted_by,granted_at) VALUES(@principal,@tenant,@company,@user,1,1,@operator,@now);
   SET @current=1;
 END ELSE BEGIN
   IF @current<>@version OR NOT EXISTS(SELECT 1 FROM dbo.inattend_org_admin_principals WHERE principal_name=@principal AND tenant_id=@tenant AND company_id=@company AND user_id=@user) THROW 51000,''Provisioning version conflict.'',1;
   IF @active=CONVERT(INT,@activate) THROW 51000,''Provisioning state conflict.'',1;
   IF @activate=0 BEGIN
     SELECT @locked=COUNT(*) FROM dbo.inattend_org_admin_principals p WITH (UPDLOCK,HOLDLOCK)
       JOIN dbo.inattend_company_principal_grants g WITH (HOLDLOCK) ON g.principal_name=p.principal_name AND g.company_id=p.company_id
       JOIN dbo.inattend_company_tenants m WITH (HOLDLOCK) ON m.company_id=p.company_id AND m.tenant_id=p.tenant_id
       JOIN dbo.inattend_tenants t WITH (HOLDLOCK) ON t.id=p.tenant_id AND t.status=N''Active''
       JOIN dbo.users u WITH (HOLDLOCK) ON u.id=p.user_id AND u.company_id=p.company_id AND COALESCE(u.status,N''Active'')=N''Active''
       WHERE p.tenant_id=@tenant AND p.is_active=1 AND p.principal_name<>@principal AND DATABASE_PRINCIPAL_ID(p.principal_name) IS NOT NULL;
     IF @locked=0 THROW 51000,''Cannot revoke the last organization administrator.'',1;
   END;
   UPDATE dbo.inattend_org_admin_principals SET is_active=CONVERT(INT,@activate),row_version=row_version+1,granted_by=@operator,granted_at=@now WHERE principal_name=@principal AND row_version=@version;
   IF @@ROWCOUNT<>1 THROW 51000,''Provisioning version conflict.'',1;
   SET @current=@version+1;
 END;
 INSERT INTO dbo.integration_archive_events(id,tenant_id,company_id,record_id,record_kind,action,reason,actor_id,occurred_at) VALUES(CONVERT(NVARCHAR(36),NEWID()),@tenant,@company,@user,N''org_admin'',CASE WHEN @activate=1 THEN N''granted'' ELSE N''revoked'' END,@reason,@operator,@now);
 INSERT INTO dbo.audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(CONVERT(NVARCHAR(36),NEWID()),@company,@operator,CASE WHEN @activate=1 THEN N''organization.admin_granted'' ELSE N''organization.admin_revoked'' END,@user,@now);
 SELECT @current AS rowVersion;
 END;');
REVOKE EXECUTE ON OBJECT::dbo.inattend_provision_org_admin FROM public;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_provision_org_admin BY CERTIFICATE inattend_org_provision_cert WITH PASSWORD=N'''+@pw+N'''; ALTER CERTIFICATE inattend_org_provision_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
