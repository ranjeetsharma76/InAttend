-- Scoped, bounded integration histories; no runtime grants.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_company_sync_history') IS NOT NULL OR OBJECT_ID(N'dbo.inattend_company_export_history') IS NOT NULL OR CERT_ID(N'inattend_sync_history_cert') IS NOT NULL OR CERT_ID(N'inattend_export_history_cert') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_sync_history_signer') IS NOT NULL OR DATABASE_PRINCIPAL_ID(N'inattend_export_history_signer') IS NOT NULL
 THROW 51000,'Integration history objects already exist; inspect before migration.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=N'CREATE CERTIFICATE inattend_sync_history_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend company sync history'', EXPIRY_DATE=''2099-12-31''; CREATE CERTIFICATE inattend_export_history_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend company export history'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_sync_history_signer FROM CERTIFICATE inattend_sync_history_cert;
CREATE USER inattend_export_history_signer FROM CERTIFICATE inattend_export_history_cert;
REVOKE CONNECT FROM inattend_sync_history_signer;
REVOKE CONNECT FROM inattend_export_history_signer;
GRANT SELECT ON OBJECT::dbo.integration_sync_runs TO inattend_sync_history_signer;
GRANT SELECT ON OBJECT::dbo.sealed_export_runs TO inattend_export_history_signer;
EXEC(N'CREATE PROCEDURE dbo.inattend_company_sync_history @tenant NVARCHAR(64),@company NVARCHAR(64) AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''History requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant)) THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SELECT TOP (100) company_id,id,connection_id,transport,remote_filename,pgp_encrypted,file_size_bytes,dataset_type,import_mode,source_system,source_filename,source_checksum_sha256,status,total_rows,created_count,updated_count,skipped_count,dlq_count,error_summary,audit_note,missing_file_alert_sent_at,started_at,finished_at,created_at FROM dbo.integration_sync_runs WHERE company_id=@company ORDER BY created_at DESC,id ASC;
 END;');
EXEC(N'CREATE PROCEDURE dbo.inattend_company_export_history @tenant NVARCHAR(64),@company NVARCHAR(64) AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''History requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant)) THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SELECT TOP (100) company_id,id,connection_id,period_key,template_type,snapshot_version,previous_snapshot_version,is_retro_delta,row_count,unmapped_warning_count,checksum_sha256,delivered_transport,delivery_status,exported_by,exported_at FROM dbo.sealed_export_runs WHERE company_id=@company ORDER BY exported_at DESC,id ASC;
 END;');
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_sync_history FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_export_history FROM public;
SET @sql=N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_sync_history BY CERTIFICATE inattend_sync_history_cert WITH PASSWORD=N'''+@pw+N'''; ADD SIGNATURE TO OBJECT::dbo.inattend_company_export_history BY CERTIFICATE inattend_export_history_cert WITH PASSWORD=N'''+@pw+N'''; ALTER CERTIFICATE inattend_sync_history_cert REMOVE PRIVATE KEY; ALTER CERTIFICATE inattend_export_history_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
