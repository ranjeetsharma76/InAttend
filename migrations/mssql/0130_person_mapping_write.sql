-- Staged person- and session-bound mapping writes. No runtime grants.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_person_mapping_write') IS NOT NULL OR CERT_ID(N'inattend_person_mapping_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_person_mapping_signer') IS NOT NULL
 THROW 51000,'Person mapping objects already exist; inspect before migration.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=N'CREATE CERTIFICATE inattend_person_mapping_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend person mapping write'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_person_mapping_signer FROM CERTIFICATE inattend_person_mapping_cert;
REVOKE CONNECT FROM inattend_person_mapping_signer;
GRANT EXECUTE ON OBJECT::dbo.inattend_company_mapping_write TO inattend_person_mapping_signer;
EXEC(N'CREATE PROCEDURE dbo.inattend_person_mapping_write
 @session_hash NVARCHAR(64),@tenant NVARCHAR(64),@company NVARCHAR(64),@actor NVARCHAR(64),@id NVARCHAR(64),@version INT,
 @source NVARCHAR(32),@category NVARCHAR(32),@external NVARCHAR(128),@internal NVARCHAR(128),@active BIT
 AS BEGIN SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Mapping write requires an explicit transaction.'',1;
 IF NOT EXISTS(SELECT 1 FROM sys.sql_logins WHERE name=ORIGINAL_LOGIN() AND sid=SUSER_SID() AND is_disabled=0) THROW 51000,''Verified enabled SQL login required.'',1;
 DECLARE @ok INT;
 SELECT @ok=1 FROM dbo.sessions WITH (UPDLOCK,HOLDLOCK) WHERE token_hash=@session_hash AND user_id=@actor AND company_id=@company AND expires_at>CONVERT(NVARCHAR(27),SYSUTCDATETIME(),126)+N''Z'';
 IF @ok IS NULL THROW 51000,''Verified active session required.'',1;
 SET @ok=NULL;
 SELECT @ok=1 FROM dbo.inattend_org_admin_principals WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND principal_sid=SUSER_SID() AND tenant_id=@tenant AND company_id=@company AND user_id=@actor AND is_active=1;
 IF @ok IS NULL THROW 51000,''Verified person identity required.'',1;
 SET @ok=NULL;
 SELECT @ok=1 FROM dbo.users WITH (UPDLOCK,HOLDLOCK) WHERE id=@actor AND company_id=@company AND COALESCE(status,N''Active'')=N''Active'';
 IF @ok IS NULL OR NOT EXISTS(SELECT 1 FROM dbo.inattend_org_admin_authorized(@tenant,@actor)) THROW 51000,''Verified person identity required.'',1;
 EXEC dbo.inattend_company_mapping_write @tenant,@company,@actor,@id,@version,@source,@category,@external,@internal,@active;
 END;');
REVOKE EXECUTE ON OBJECT::dbo.inattend_person_mapping_write FROM public;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_person_mapping_write BY CERTIFICATE inattend_person_mapping_cert WITH PASSWORD=N'''+@pw+N'''; ALTER CERTIFICATE inattend_person_mapping_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
