-- Staged wrapper; no runtime grants. Keep identity and revocation locks until commit.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_org_integration_archive_locked') IS NOT NULL OR CERT_ID(N'inattend_org_archive_lock_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_org_archive_lock_signer') IS NOT NULL
 THROW 51000,'Organization archive lock objects already exist; inspect before migration.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=N'CREATE CERTIFICATE inattend_org_archive_lock_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend organization archive revocation lock'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_org_archive_lock_signer FROM CERTIFICATE inattend_org_archive_lock_cert;
REVOKE CONNECT FROM inattend_org_archive_lock_signer;
GRANT EXECUTE ON OBJECT::dbo.inattend_org_integration_archive TO inattend_org_archive_lock_signer;
EXEC(N'CREATE PROCEDURE dbo.inattend_org_integration_archive_locked
 @tenant NVARCHAR(64), @company NVARCHAR(64), @actor NVARCHAR(64), @id NVARCHAR(64),
 @kind NVARCHAR(20), @restore BIT, @version INT, @reason NVARCHAR(400)
 AS BEGIN SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Archive requires an explicit transaction.'',1;
 DECLARE @lock INT;
 SELECT @lock=1 FROM dbo.inattend_org_admin_principals WITH (UPDLOCK,HOLDLOCK)
 WHERE principal_name=USER_NAME() AND tenant_id=@tenant AND company_id=@company AND user_id=@actor AND is_active=1;
 IF @lock IS NULL THROW 51000,''Verified organization administrator required.'',1;
 SET @lock=NULL;
 SELECT @lock=1 FROM dbo.users WITH (UPDLOCK,HOLDLOCK) WHERE id=@actor AND company_id=@company AND COALESCE(status,N''Active'')=N''Active'';
 IF @lock IS NULL THROW 51000,''Verified organization administrator required.'',1;
 SET @lock=NULL;
 SELECT @lock=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @lock IS NULL THROW 51000,''Verified organization administrator required.'',1;
 SET @lock=NULL;
 SELECT @lock=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @lock IS NULL THROW 51000,''Verified organization administrator required.'',1;
 SET @lock=NULL;
 SELECT @lock=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @lock IS NULL THROW 51000,''Verified organization administrator required.'',1;
 EXEC dbo.inattend_org_integration_archive @tenant,@company,@actor,@id,@kind,@restore,@version,@reason;
 END;');
REVOKE EXECUTE ON OBJECT::dbo.inattend_org_integration_archive_locked FROM public;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_org_integration_archive_locked BY CERTIFICATE inattend_org_archive_lock_cert WITH PASSWORD=N'''+@pw+N'''; ALTER CERTIFICATE inattend_org_archive_lock_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
