-- Company-scoped quarantine list and export inputs; no runtime grants.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_company_dlq_list') IS NOT NULL OR OBJECT_ID(N'dbo.inattend_company_dlq_export') IS NOT NULL OR CERT_ID(N'inattend_dlq_list_cert') IS NOT NULL OR CERT_ID(N'inattend_dlq_export_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_dlq_list_signer') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_dlq_export_signer') IS NOT NULL
 THROW 51000,'Company quarantine objects already exist; inspect before migration.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=N'CREATE CERTIFICATE inattend_dlq_list_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend company quarantine list'', EXPIRY_DATE=''2099-12-31''; CREATE CERTIFICATE inattend_dlq_export_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend company quarantine export'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_dlq_list_signer FROM CERTIFICATE inattend_dlq_list_cert;
CREATE USER inattend_dlq_export_signer FROM CERTIFICATE inattend_dlq_export_cert;
REVOKE CONNECT FROM inattend_dlq_list_signer;
REVOKE CONNECT FROM inattend_dlq_export_signer;
GRANT SELECT ON OBJECT::dbo.integration_dlq TO inattend_dlq_list_signer;
GRANT SELECT ON OBJECT::dbo.integration_sync_runs TO inattend_dlq_list_signer;
GRANT SELECT ON OBJECT::dbo.integration_dlq TO inattend_dlq_export_signer;
EXEC(N'CREATE PROCEDURE dbo.inattend_company_dlq_list @tenant NVARCHAR(64),@company NVARCHAR(64),@status NVARCHAR(16),@error NVARCHAR(64),@run NVARCHAR(64) AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Quarantine read requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR @status IS NULL OR @status NOT IN (N''OPEN'',N''RETRIED'',N''DISMISSED'',N''ALL'') OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant)) THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SELECT TOP (250) d.company_id,d.id,d.sync_run_id,d.row_number,d.error_code,d.error_message,d.identifier,d.raw_row_json,d.resolved,d.resolution_status,d.resolution_reason,d.resolved_at,d.retry_count,d.created_at,r.source_system,r.dataset_type,r.source_filename FROM dbo.integration_dlq d JOIN dbo.integration_sync_runs r ON r.id=d.sync_run_id AND r.company_id=d.company_id WHERE d.company_id=@company AND (@status=N''ALL'' OR (@status=N''OPEN'' AND d.resolved=0) OR (@status=N''RETRIED'' AND d.resolution_status=N''RETRIED'') OR (@status=N''DISMISSED'' AND d.resolution_status=N''DISMISSED'')) AND (ISNULL(@error,N'''')=N'''' OR d.error_code=@error) AND (ISNULL(@run,N'''')=N'''' OR d.sync_run_id=@run) ORDER BY d.created_at DESC,d.row_number ASC,d.id ASC;
 END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_company_dlq_export @tenant NVARCHAR(64),@company NVARCHAR(64) AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Quarantine export requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant)) THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SELECT TOP (500) company_id,sync_run_id,row_number,error_code,identifier,error_message,resolution_status,raw_row_json FROM dbo.integration_dlq WHERE company_id=@company ORDER BY created_at DESC,row_number ASC,id ASC;
 END;');
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_dlq_list FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_dlq_export FROM public;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_dlq_list BY CERTIFICATE inattend_dlq_list_cert WITH PASSWORD=N'''+@pw+N'''; ADD SIGNATURE TO OBJECT::dbo.inattend_company_dlq_export BY CERTIFICATE inattend_dlq_export_cert WITH PASSWORD=N'''+@pw+N'''; ALTER CERTIFICATE inattend_dlq_list_cert REMOVE PRIVATE KEY; ALTER CERTIFICATE inattend_dlq_export_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
