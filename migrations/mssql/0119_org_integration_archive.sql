-- Staged organization integration archive: no runtime grants or activation.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_org_integration_archive') IS NOT NULL OR CERT_ID(N'inattend_org_archive_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_org_archive_signer') IS NOT NULL OR OBJECT_ID(N'dbo.inattend_archive_events_immutable') IS NOT NULL
 THROW 51000,'Organization archive objects already exist; inspect before migration.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=N'CREATE CERTIFICATE inattend_org_archive_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend organization integration archive'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_org_archive_signer FROM CERTIFICATE inattend_org_archive_cert;
REVOKE CONNECT FROM inattend_org_archive_signer;
GRANT SELECT,UPDATE ON OBJECT::dbo.external_code_mappings TO inattend_org_archive_signer;
GRANT SELECT,UPDATE ON OBJECT::dbo.integration_connections TO inattend_org_archive_signer;
GRANT INSERT ON OBJECT::dbo.integration_archive_events TO inattend_org_archive_signer;
GRANT INSERT ON OBJECT::dbo.audit_events TO inattend_org_archive_signer;
EXEC(N'CREATE TRIGGER dbo.inattend_archive_events_immutable ON dbo.integration_archive_events INSTEAD OF UPDATE, DELETE AS BEGIN THROW 51000,''Archive events are append-only.'',1; END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_org_integration_archive
 @tenant NVARCHAR(64), @company NVARCHAR(64), @actor NVARCHAR(64), @id NVARCHAR(64),
 @kind NVARCHAR(20), @restore BIT, @version INT, @reason NVARCHAR(400)
 AS BEGIN
 SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Archive requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR @actor IS NULL OR @id IS NULL OR @kind NOT IN (N''mapping'',N''connection'') OR @restore IS NULL OR @version IS NULL OR @version<1 OR @reason IS NULL OR LEN(LTRIM(RTRIM(@reason)))=0
   THROW 51000,''Invalid archive request.'',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_org_admin_authorized(@tenant,@actor))
   THROW 51000,''Verified organization administrator required.'',1;
 DECLARE @current INT,@old INT,@archived NVARCHAR(40),@previous INT,@now NVARCHAR(40)=CONVERT(NVARCHAR(27),SYSUTCDATETIME(),126)+N''Z'';
 IF @kind=N''mapping'' SELECT @current=row_version,@old=is_active,@archived=archived_at,@previous=archive_previous_active FROM dbo.external_code_mappings WITH (UPDLOCK,HOLDLOCK) WHERE id=@id AND tenant_id=@tenant AND (company_id IS NULL OR company_id=@company);
 ELSE SELECT @current=row_version,@old=is_enabled,@archived=archived_at,@previous=archive_previous_active FROM dbo.integration_connections WITH (UPDLOCK,HOLDLOCK) WHERE id=@id AND tenant_id=@tenant AND (company_id IS NULL OR company_id=@company);
 IF @current IS NULL THROW 51000,''Integration record not found.'',1;
 IF @current<>@version THROW 51000,''Archive version conflict.'',1;
 IF (@restore=0 AND @archived IS NOT NULL) OR (@restore=1 AND @archived IS NULL) THROW 51000,''Archive state conflict.'',1;
 IF @restore=1 AND (@previous IS NULL OR @previous NOT IN (0,1)) THROW 51000,''Previous state unavailable.'',1;
 IF @kind=N''mapping'' UPDATE dbo.external_code_mappings SET is_active=CASE WHEN @restore=1 THEN @previous ELSE 0 END,archived_at=CASE WHEN @restore=1 THEN NULL ELSE @now END,archive_previous_active=CASE WHEN @restore=1 THEN NULL ELSE @old END,row_version=row_version+1,updated_by=@actor,updated_at=@now WHERE id=@id AND tenant_id=@tenant AND (company_id IS NULL OR company_id=@company) AND row_version=@version;
 ELSE UPDATE dbo.integration_connections SET is_enabled=CASE WHEN @restore=1 THEN @previous ELSE 0 END,archived_at=CASE WHEN @restore=1 THEN NULL ELSE @now END,archive_previous_active=CASE WHEN @restore=1 THEN NULL ELSE @old END,row_version=row_version+1,updated_by=@actor,updated_at=@now WHERE id=@id AND tenant_id=@tenant AND (company_id IS NULL OR company_id=@company) AND row_version=@version;
 IF @@ROWCOUNT<>1 THROW 51000,''Archive version conflict.'',1;
 INSERT INTO dbo.integration_archive_events(id,tenant_id,company_id,record_id,record_kind,action,reason,actor_id,occurred_at) VALUES(CONVERT(NVARCHAR(36),NEWID()),@tenant,@company,@id,@kind,CASE WHEN @restore=1 THEN N''restored'' ELSE N''archived'' END,@reason,@actor,@now);
 INSERT INTO dbo.audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(CONVERT(NVARCHAR(36),NEWID()),@company,@actor,CONCAT(N''integration.'',@kind,CASE WHEN @restore=1 THEN N''_restored'' ELSE N''_archived'' END),@id,@now);
 SELECT @id AS id,@version+1 AS rowVersion,CASE WHEN @restore=1 THEN NULL ELSE @now END AS archivedAt;
 END;');
REVOKE EXECUTE ON OBJECT::dbo.inattend_org_integration_archive FROM public;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_org_integration_archive BY CERTIFICATE inattend_org_archive_cert WITH PASSWORD=N'''+@pw+N'''; ALTER CERTIFICATE inattend_org_archive_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
