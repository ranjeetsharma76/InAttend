-- Scoped session revocation for SQL Server RLS. No runtime grants are issued.
-- Existing 0088/0093 procedure EXECUTE grants survive ALTER. Fail closed on
-- replay if the certificate is missing its private key and signatures drift.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
DECLARE @cert sysname=N'inattend_session_zdel_cert', @signer sysname=N'inattend_session_zdel_signer';
DECLARE @required TABLE(name sysname NOT NULL PRIMARY KEY);
INSERT @required(name) VALUES(N'inattend_revoke_session'),(N'inattend_revoke_user_sessions'),
 (N'inattend_prune_expired_sessions'),(N'inattend_revoke_session_by_id'),(N'inattend_revoke_other_sessions');
IF CERT_ID(@cert) IS NOT NULL
BEGIN
 IF NOT EXISTS(SELECT 1 FROM sys.certificates WHERE name=@cert AND pvt_key_encryption_type=N'NA')
    OR DATABASE_PRINCIPAL_ID(@signer) IS NULL
    OR (SELECT COUNT(*) FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(@signer)
        AND p.state IN (N'G',N'W') AND p.class=1 AND p.major_id=OBJECT_ID(N'dbo.sessions') AND p.minor_id=0 AND p.permission_name IN (N'SELECT',N'DELETE'))<>2
    OR EXISTS(SELECT 1 FROM sys.database_permissions p WHERE p.grantee_principal_id=DATABASE_PRINCIPAL_ID(@signer)
        AND p.state IN (N'G',N'W') AND NOT (p.class=1 AND p.major_id=OBJECT_ID(N'dbo.sessions') AND p.minor_id=0 AND p.permission_name IN (N'SELECT',N'DELETE')))
    OR EXISTS(SELECT 1 FROM sys.database_role_members WHERE member_principal_id=DATABASE_PRINCIPAL_ID(@signer))
    OR (SELECT COUNT(*) FROM @required r JOIN sys.objects o ON o.object_id=OBJECT_ID(N'dbo.'+r.name,N'P')
        JOIN sys.crypt_properties cp ON cp.major_id=o.object_id AND cp.class=1 AND cp.crypt_type=N'SPVC'
        JOIN sys.certificates c ON c.thumbprint=cp.thumbprint AND c.name=@cert)<>5
  THROW 51000,'Scoped session revocation certificate or signatures require manual repair.',1;
 RETURN;
END;
IF DATABASE_PRINCIPAL_ID(@signer) IS NOT NULL THROW 51000,'Scoped session signer already exists without its certificate.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=N'CREATE CERTIFICATE inattend_session_zdel_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend scoped session revocation'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_session_zdel_signer FROM CERTIFICATE inattend_session_zdel_cert;
REVOKE CONNECT FROM inattend_session_zdel_signer;
GRANT SELECT,DELETE ON OBJECT::dbo.sessions TO inattend_session_zdel_signer;

EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_revoke_session @token_hash NVARCHAR(128), @user_id NVARCHAR(64)
AS BEGIN SET NOCOUNT ON;
 DECLARE @company NVARCHAR(64)=CONVERT(NVARCHAR(64),SESSION_CONTEXT(N''inattend.company_id''));
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) THROW 51000,''Verified company scope required.'',1;
 DELETE FROM dbo.sessions WHERE token_hash=@token_hash AND user_id=@user_id AND company_id=@company;
 SELECT @@ROWCOUNT AS deleted_count;
END;');
EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_revoke_user_sessions @user_id NVARCHAR(64), @company_id NVARCHAR(64)
AS BEGIN SET NOCOUNT ON;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1;
 DELETE FROM dbo.sessions WHERE user_id=@user_id AND company_id=@company_id;
 SELECT @@ROWCOUNT AS deleted_count;
END;');
EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_prune_expired_sessions @cutoff NVARCHAR(40), @company_id NVARCHAR(64)
AS BEGIN SET NOCOUNT ON;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1;
 DELETE FROM dbo.sessions WHERE expires_at<=@cutoff AND company_id=@company_id;
 SELECT @@ROWCOUNT AS deleted_count;
END;');
EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_revoke_session_by_id @session_id NVARCHAR(64), @company_id NVARCHAR(64), @user_id NVARCHAR(64)=NULL
AS BEGIN SET NOCOUNT ON;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1;
 DELETE FROM dbo.sessions WHERE session_id=@session_id AND company_id=@company_id AND (@user_id IS NULL OR user_id=@user_id);
 SELECT @@ROWCOUNT AS deleted_count;
END;');
EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_revoke_other_sessions @user_id NVARCHAR(64), @company_id NVARCHAR(64), @keep_token_hash NVARCHAR(128)
AS BEGIN SET NOCOUNT ON;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company_id)) THROW 51000,''Verified company scope required.'',1;
 DELETE FROM dbo.sessions WHERE user_id=@user_id AND company_id=@company_id AND token_hash<>@keep_token_hash;
 SELECT @@ROWCOUNT AS deleted_count;
END;');
REVOKE EXECUTE ON OBJECT::dbo.inattend_revoke_session FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_revoke_user_sessions FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_prune_expired_sessions FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_revoke_session_by_id FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_revoke_other_sessions FROM public;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_revoke_session BY CERTIFICATE inattend_session_zdel_cert WITH PASSWORD=N'''+@pw+N''';'
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_revoke_user_sessions BY CERTIFICATE inattend_session_zdel_cert WITH PASSWORD=N'''+@pw+N''';'
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_prune_expired_sessions BY CERTIFICATE inattend_session_zdel_cert WITH PASSWORD=N'''+@pw+N''';'
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_revoke_session_by_id BY CERTIFICATE inattend_session_zdel_cert WITH PASSWORD=N'''+@pw+N''';'
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_revoke_other_sessions BY CERTIFICATE inattend_session_zdel_cert WITH PASSWORD=N'''+@pw+N''';'
 +N'ALTER CERTIFICATE inattend_session_zdel_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
