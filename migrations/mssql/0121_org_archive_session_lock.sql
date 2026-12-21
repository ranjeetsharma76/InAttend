-- Staged session-bound wrapper. The caller is a dedicated organization SQL principal.
-- No runtime or public grants are issued. Sessions and authorization rows are locked
-- until the caller commits or rolls back the surrounding transaction.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_org_archive_session_bound') IS NOT NULL OR CERT_ID(N'inattend_org_session_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_org_session_signer') IS NOT NULL
 THROW 51000,'Organization archive session objects already exist; inspect before migration.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=N'CREATE CERTIFICATE inattend_org_session_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend organization archive session binding'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_org_session_signer FROM CERTIFICATE inattend_org_session_cert;
REVOKE CONNECT FROM inattend_org_session_signer;
GRANT EXECUTE ON OBJECT::dbo.inattend_org_integration_archive_locked TO inattend_org_session_signer;
EXEC(N'CREATE PROCEDURE dbo.inattend_org_archive_session_bound
 @session_hash NVARCHAR(64), @tenant NVARCHAR(64), @company NVARCHAR(64), @actor NVARCHAR(64), @id NVARCHAR(64),
 @kind NVARCHAR(20), @restore BIT, @version INT, @reason NVARCHAR(400)
 AS BEGIN SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Archive requires an explicit transaction.'',1;
 DECLARE @session_ok INT;
 SELECT @session_ok=1 FROM dbo.sessions WITH (UPDLOCK,HOLDLOCK)
 WHERE token_hash=@session_hash AND user_id=@actor AND company_id=@company
   AND expires_at>CONVERT(NVARCHAR(27),SYSUTCDATETIME(),126)+N''Z'';
 IF @session_ok IS NULL THROW 51000,''Verified active session required.'',1;
 EXEC dbo.inattend_org_integration_archive_locked @tenant,@company,@actor,@id,@kind,@restore,@version,@reason;
 END;');
REVOKE EXECUTE ON OBJECT::dbo.inattend_org_archive_session_bound FROM public;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_org_archive_session_bound BY CERTIFICATE inattend_org_session_cert WITH PASSWORD=N'''+@pw+N'''; ALTER CERTIFICATE inattend_org_session_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
