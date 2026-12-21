-- Company-scoped mapping operations. No runtime or public EXECUTE grants.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_company_mapping_write') IS NOT NULL OR OBJECT_ID(N'dbo.inattend_company_mapping_active') IS NOT NULL OR CERT_ID(N'inattend_mapping_ops_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_mapping_ops_signer') IS NOT NULL OR CERT_ID(N'inattend_mapping_active_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_mapping_active_signer') IS NOT NULL
 THROW 51000,'Mapping operation objects already exist; inspect before migration.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=N'CREATE CERTIFICATE inattend_mapping_ops_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend company mapping operations'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
SET @sql=N'CREATE CERTIFICATE inattend_mapping_active_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend active mapping lookup'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_mapping_ops_signer FROM CERTIFICATE inattend_mapping_ops_cert;
CREATE USER inattend_mapping_active_signer FROM CERTIFICATE inattend_mapping_active_cert;
REVOKE CONNECT FROM inattend_mapping_ops_signer;
REVOKE CONNECT FROM inattend_mapping_active_signer;
GRANT SELECT,INSERT,UPDATE ON OBJECT::dbo.external_code_mappings TO inattend_mapping_ops_signer;
GRANT INSERT ON OBJECT::dbo.audit_events TO inattend_mapping_ops_signer;
GRANT SELECT ON OBJECT::dbo.external_code_mappings TO inattend_mapping_active_signer;
EXEC(N'CREATE PROCEDURE dbo.inattend_company_mapping_write
 @tenant NVARCHAR(64),@company NVARCHAR(64),@actor NVARCHAR(64),@id NVARCHAR(64),@version INT,
 @source NVARCHAR(32),@category NVARCHAR(32),@external NVARCHAR(128),@internal NVARCHAR(128),@active BIT
 AS BEGIN SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Mapping write requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR @actor IS NULL OR @id IS NULL OR @version IS NULL OR @version<0 OR @active IS NULL OR @source IS NULL OR @source NOT IN (N''SUCCESSFACTORS'',N''WORKDAY'',N''TALLY'',N''ZOHO'',N''GREYTHR'',N''GENERIC'') OR @category IS NULL OR @category NOT IN (N''SITE'',N''COST_CENTER'',N''DEPARTMENT'',N''WORKER_TYPE'',N''EMPLOYMENT_STATUS'',N''LEAVE_TYPE'',N''OD_TYPE'',N''OT_PAY_COMPONENT'') OR NULLIF(LTRIM(RTRIM(@external)),N'''') IS NULL OR NULLIF(LTRIM(RTRIM(@internal)),N'''') IS NULL THROW 51000,''Invalid mapping request.'',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant)) THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @current INT,@archived NVARCHAR(40),@now NVARCHAR(40)=CONVERT(NVARCHAR(27),SYSUTCDATETIME(),126)+N''Z'';
 IF @version>0 BEGIN
  SELECT @current=row_version,@archived=archived_at FROM dbo.external_code_mappings WITH (UPDLOCK,HOLDLOCK) WHERE id=@id AND tenant_id=@tenant AND company_id=@company;
  IF @current IS NULL BEGIN SELECT N''NOT_FOUND'' AS status; RETURN; END;
  IF @archived IS NOT NULL BEGIN SELECT N''ARCHIVED'' AS status; RETURN; END;
  IF @current<>@version BEGIN SELECT N''VERSION_CONFLICT'' AS status; RETURN; END;
 END;
 IF EXISTS(SELECT 1 FROM dbo.external_code_mappings WITH (UPDLOCK,HOLDLOCK) WHERE tenant_id=@tenant AND company_id=@company AND external_source=@source AND category=@category AND external_code=@external AND id<>@id) BEGIN SELECT N''DUPLICATE'' AS status; RETURN; END;
 IF @version=0 INSERT INTO dbo.external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,is_active,row_version,updated_by,updated_at) VALUES(@id,@tenant,@company,@source,@category,@external,@internal,@active,1,@actor,@now);
 ELSE BEGIN
  UPDATE dbo.external_code_mappings SET external_source=@source,category=@category,external_code=@external,internal_code=@internal,is_active=@active,row_version=row_version+1,updated_by=@actor,updated_at=@now WHERE id=@id AND tenant_id=@tenant AND company_id=@company AND row_version=@version AND archived_at IS NULL;
  IF @@ROWCOUNT<>1 THROW 51000,''Mapping version conflict.'',1;
 END;
 INSERT INTO dbo.audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(CONVERT(NVARCHAR(36),NEWID()),@company,@actor,CASE WHEN @version=0 THEN N''integration.code_mapping_created'' ELSE N''integration.code_mapping_updated'' END,@id,@now);
 SELECT N''OK'' AS status,@id AS id,@tenant AS tenant_id,@company AS company_id,@version+1 AS row_version,@now AS updated_at;
 END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_company_mapping_active @tenant NVARCHAR(64),@company NVARCHAR(64) AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Mapping lookup requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant)) THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SELECT id,tenant_id,company_id,external_source,category,external_code,internal_code,is_active,row_version,updated_at FROM dbo.external_code_mappings WHERE tenant_id=@tenant AND (company_id IS NULL OR company_id=@company) AND is_active=1;
 END;');
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_mapping_write FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_mapping_active FROM public;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_mapping_write BY CERTIFICATE inattend_mapping_ops_cert WITH PASSWORD=N'''+@pw+N'''; ADD SIGNATURE TO OBJECT::dbo.inattend_company_mapping_active BY CERTIFICATE inattend_mapping_active_cert WITH PASSWORD=N'''+@pw+N'''; ALTER CERTIFICATE inattend_mapping_ops_cert REMOVE PRIVATE KEY; ALTER CERTIFICATE inattend_mapping_active_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
