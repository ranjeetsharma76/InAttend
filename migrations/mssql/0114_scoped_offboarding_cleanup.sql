-- Additive caller-context replacements; no runtime grants and no RLS changes.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_scoped_revoke_role_assignment') IS NOT NULL OR OBJECT_ID(N'dbo.inattend_scoped_revoke_user_role_grant') IS NOT NULL OR OBJECT_ID(N'dbo.inattend_scoped_delete_device_employee_mappings') IS NOT NULL OR CERT_ID(N'inattend_scoped_offboarding_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_scoped_offboarding_signer') IS NOT NULL
 THROW 51000,'Scoped offboarding objects already exist; inspect before migration.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=N'CREATE CERTIFICATE inattend_scoped_offboarding_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend scoped offboarding cleanup'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_scoped_offboarding_signer FROM CERTIFICATE inattend_scoped_offboarding_cert;
REVOKE CONNECT FROM inattend_scoped_offboarding_signer;
GRANT SELECT,DELETE ON OBJECT::dbo.role_assignments TO inattend_scoped_offboarding_signer;
GRANT SELECT,DELETE ON OBJECT::dbo.user_role_grants TO inattend_scoped_offboarding_signer;
GRANT SELECT,DELETE ON OBJECT::dbo.device_employee_mappings TO inattend_scoped_offboarding_signer;
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_revoke_role_assignment @user_id NVARCHAR(64), @company_id NVARCHAR(64), @role NVARCHAR(64)=NULL AS BEGIN SET NOCOUNT ON;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1;
 DELETE FROM dbo.role_assignments WHERE user_id=@user_id AND company_id=@company_id AND (@role IS NULL OR role=@role); SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_revoke_user_role_grant @user_id NVARCHAR(64), @company_id NVARCHAR(64), @role NVARCHAR(64)=NULL AS BEGIN SET NOCOUNT ON;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1;
 DELETE FROM dbo.user_role_grants WHERE user_id=@user_id AND company_id=@company_id AND (@role IS NULL OR role=@role); SELECT @@ROWCOUNT AS deleted_count; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_scoped_delete_device_employee_mappings @employee_id NVARCHAR(64), @company_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1;
 DELETE FROM dbo.device_employee_mappings WHERE employee_id=@employee_id AND company_id=@company_id; SELECT @@ROWCOUNT AS deleted_count; END;');
REVOKE EXECUTE ON OBJECT::dbo.inattend_scoped_revoke_role_assignment FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_scoped_revoke_user_role_grant FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_scoped_delete_device_employee_mappings FROM public;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_scoped_revoke_role_assignment BY CERTIFICATE inattend_scoped_offboarding_cert WITH PASSWORD=N'''+@pw+N''';'
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_scoped_revoke_user_role_grant BY CERTIFICATE inattend_scoped_offboarding_cert WITH PASSWORD=N'''+@pw+N''';'
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_scoped_delete_device_employee_mappings BY CERTIFICATE inattend_scoped_offboarding_cert WITH PASSWORD=N'''+@pw+N''';'
 +N'ALTER CERTIFICATE inattend_scoped_offboarding_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
