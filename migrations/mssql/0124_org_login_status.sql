-- Staged status checks. A separately installed certificate login must receive
-- VIEW DEFINITION on each governed SQL login; missing visibility fails closed.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF CERT_ID(N'inattend_org_status_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_org_status_signer') IS NOT NULL
 THROW 51000,'Organization login status objects already exist; inspect before migration.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=N'CREATE CERTIFICATE inattend_org_status_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend organization login status'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_org_status_signer FROM CERTIFICATE inattend_org_status_cert;
REVOKE CONNECT FROM inattend_org_status_signer;
GRANT VIEW DEFINITION TO inattend_org_status_signer;
GRANT SELECT,INSERT,UPDATE ON dbo.inattend_org_admin_principals TO inattend_org_status_signer;
GRANT INSERT ON dbo.integration_archive_events TO inattend_org_status_signer;
GRANT INSERT ON dbo.audit_events TO inattend_org_status_signer;
GRANT EXECUTE ON dbo.inattend_org_integration_archive TO inattend_org_status_signer;
DECLARE @definition NVARCHAR(MAX),@old NVARCHAR(MAX),@replacement NVARCHAR(MAX);
-- Do not count disabled, dropped, hidden, or SID-replaced logins.
SET @definition=OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_provision_org_admin'));
SET @old=N'AND p.principal_sid=SUSER_SID(p.principal_name);';
SET @replacement=N'AND p.principal_sid=SUSER_SID(p.principal_name) AND EXISTS(SELECT 1 FROM sys.sql_logins sl WHERE sl.name=p.principal_name AND sl.sid=p.principal_sid AND sl.is_disabled=0);';
IF @definition IS NULL OR CHARINDEX(@old,@definition)=0 OR NOT EXISTS(SELECT 1 FROM sys.crypt_properties p JOIN sys.certificates c ON c.thumbprint=p.thumbprint WHERE p.major_id=OBJECT_ID(N'dbo.inattend_provision_org_admin') AND c.name=N'inattend_org_sid_cert') THROW 51000,'Provisioning procedure does not match expected signed version.',1;
SET @definition=REPLACE(REPLACE(@definition,N'CREATE PROCEDURE dbo.inattend_provision_org_admin',N'ALTER PROCEDURE dbo.inattend_provision_org_admin'),@old,@replacement);
EXEC(@definition);
-- Bind only an enabled, visible login.
SET @definition=OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_bind_org_admin_sid'));
SET @old=N'IF @actual IS NULL OR @actual<>@expected_sid OR SUSER_SID(@principal) IS NULL OR SUSER_SID(@principal)<>@actual';
SET @replacement=@old+N' OR NOT EXISTS(SELECT 1 FROM sys.sql_logins sl WHERE sl.name=@principal AND sl.sid=@actual AND sl.is_disabled=0)';
IF @definition IS NULL OR CHARINDEX(@old,@definition)=0 OR NOT EXISTS(SELECT 1 FROM sys.crypt_properties p JOIN sys.certificates c ON c.thumbprint=p.thumbprint WHERE p.major_id=OBJECT_ID(N'dbo.inattend_bind_org_admin_sid') AND c.name=N'inattend_org_sid_cert') THROW 51000,'SID binding procedure does not match expected signed version.',1;
SET @definition=REPLACE(REPLACE(@definition,N'CREATE PROCEDURE dbo.inattend_bind_org_admin_sid',N'ALTER PROCEDURE dbo.inattend_bind_org_admin_sid'),@old,@replacement);
EXEC(@definition);
-- Existing connections must also fail after their SQL login is disabled.
SET @definition=OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_org_integration_archive_locked'));
SET @old=N'IF @@TRANCOUNT=0 THROW 51000,''Archive requires an explicit transaction.'',1;';
SET @replacement=@old+N' IF NOT EXISTS(SELECT 1 FROM sys.sql_logins sl WHERE sl.name=ORIGINAL_LOGIN() AND sl.sid=SUSER_SID() AND sl.is_disabled=0) THROW 51000,''Verified enabled SQL login required.'',1;';
IF @definition IS NULL OR CHARINDEX(@old,@definition)=0 OR NOT EXISTS(SELECT 1 FROM sys.crypt_properties p JOIN sys.certificates c ON c.thumbprint=p.thumbprint WHERE p.major_id=OBJECT_ID(N'dbo.inattend_org_integration_archive_locked') AND c.name=N'inattend_org_archive_lock_cert') THROW 51000,'Archive procedure does not match expected signed version.',1;
SET @definition=REPLACE(REPLACE(@definition,N'CREATE PROCEDURE dbo.inattend_org_integration_archive_locked',N'ALTER PROCEDURE dbo.inattend_org_integration_archive_locked'),@old,@replacement);
EXEC(@definition);
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_provision_org_admin BY CERTIFICATE inattend_org_status_cert WITH PASSWORD=N'''+@pw+N'''; ADD SIGNATURE TO OBJECT::dbo.inattend_bind_org_admin_sid BY CERTIFICATE inattend_org_status_cert WITH PASSWORD=N'''+@pw+N'''; ADD SIGNATURE TO OBJECT::dbo.inattend_org_integration_archive_locked BY CERTIFICATE inattend_org_status_cert WITH PASSWORD=N'''+@pw+N'''; ALTER CERTIFICATE inattend_org_status_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
