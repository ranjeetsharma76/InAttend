-- Additive, signed caller-context replacement. No runtime grants are issued.
-- Existing invalidation procedure is left intact for explicit grant review.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_scoped_invalidate_password_resets') IS NOT NULL OR CERT_ID(N'inattend_scoped_reset_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_scoped_reset_signer') IS NOT NULL
 THROW 51000,'Scoped reset objects already exist; inspect before migration.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=N'CREATE CERTIFICATE inattend_scoped_reset_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend scoped password reset invalidation'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_scoped_reset_signer FROM CERTIFICATE inattend_scoped_reset_cert;
REVOKE CONNECT FROM inattend_scoped_reset_signer;
GRANT SELECT,DELETE ON OBJECT::dbo.password_reset_tokens TO inattend_scoped_reset_signer;
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_invalidate_password_resets @user_id NVARCHAR(64), @company_id NVARCHAR(64), @unused_only BIT = 1
AS BEGIN SET NOCOUNT ON;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1;
 DELETE FROM dbo.password_reset_tokens WHERE user_id=@user_id AND company_id=@company_id AND (@unused_only=0 OR used_at IS NULL);
 SELECT @@ROWCOUNT AS deleted_count;
END;');
REVOKE EXECUTE ON OBJECT::dbo.inattend_scoped_invalidate_password_resets FROM public;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_scoped_invalidate_password_resets BY CERTIFICATE inattend_scoped_reset_cert WITH PASSWORD=N'''+@pw+N'''; ALTER CERTIFICATE inattend_scoped_reset_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
