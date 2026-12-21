-- Company-scoped DLQ retry/dismiss and sealed export record procedures; no runtime grants.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_company_dlq_candidates') IS NOT NULL
 OR OBJECT_ID(N'dbo.inattend_company_dlq_sync_run_get') IS NOT NULL
 OR OBJECT_ID(N'dbo.inattend_person_dlq_dismiss') IS NOT NULL
 OR OBJECT_ID(N'dbo.inattend_person_dlq_retry_update') IS NOT NULL
 OR OBJECT_ID(N'dbo.inattend_person_sealed_export_record') IS NOT NULL
 OR CERT_ID(N'inattend_dlq_ops_cert') IS NOT NULL
 OR CERT_ID(N'inattend_person_dlq_export_cert') IS NOT NULL
 OR DATABASE_PRINCIPAL_ID(N'inattend_dlq_ops_signer') IS NOT NULL
 OR DATABASE_PRINCIPAL_ID(N'inattend_person_dlq_export_signer') IS NOT NULL
 THROW 51000,'Company DLQ/export objects already exist; inspect before migration.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=
 N'CREATE CERTIFICATE inattend_dlq_ops_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend company DLQ read ops'', EXPIRY_DATE=''2099-12-31''; '
 +N'CREATE CERTIFICATE inattend_person_dlq_export_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend person DLQ and export writes'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_dlq_ops_signer FROM CERTIFICATE inattend_dlq_ops_cert;
CREATE USER inattend_person_dlq_export_signer FROM CERTIFICATE inattend_person_dlq_export_cert;
REVOKE CONNECT FROM inattend_dlq_ops_signer;
REVOKE CONNECT FROM inattend_person_dlq_export_signer;
GRANT SELECT ON OBJECT::dbo.integration_dlq TO inattend_dlq_ops_signer;
GRANT SELECT ON OBJECT::dbo.integration_sync_runs TO inattend_dlq_ops_signer;
GRANT SELECT, UPDATE ON OBJECT::dbo.integration_dlq TO inattend_person_dlq_export_signer;
GRANT SELECT, UPDATE ON OBJECT::dbo.integration_sync_runs TO inattend_person_dlq_export_signer;
GRANT INSERT ON OBJECT::dbo.sealed_export_runs TO inattend_person_dlq_export_signer;
GRANT INSERT ON OBJECT::dbo.audit_events TO inattend_person_dlq_export_signer;

EXEC(N'CREATE PROCEDURE dbo.inattend_company_dlq_candidates @tenant NVARCHAR(64),@company NVARCHAR(64),@sync_run_id NVARCHAR(64),@error_code NVARCHAR(64) AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''DLQ candidate lookup requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant)) THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SELECT TOP (500) id,company_id,sync_run_id,row_number,error_code,error_message,identifier,raw_row_json,resolved,resolution_status,retry_count,created_at
 FROM dbo.integration_dlq
 WHERE company_id=@company AND resolved=0
   AND (ISNULL(@sync_run_id,N'''')=N'''' OR sync_run_id=@sync_run_id)
   AND (ISNULL(@error_code,N'''')=N'''' OR error_code=@error_code)
 ORDER BY row_number ASC,id ASC;
 END;');

EXEC(N'CREATE PROCEDURE dbo.inattend_company_dlq_sync_run_get @tenant NVARCHAR(64),@company NVARCHAR(64),@run_id NVARCHAR(64) AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Sync run lookup requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR @run_id IS NULL OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant)) THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SELECT id,company_id,tenant_id,connection_id,dataset_type,import_mode,source_system,date_format,cutover_date,attendance_mode,status,dlq_count
 FROM dbo.integration_sync_runs
 WHERE id=@run_id AND company_id=@company;
 END;');

EXEC(N'CREATE PROCEDURE dbo.inattend_person_dlq_dismiss
 @session_hash NVARCHAR(64),@tenant NVARCHAR(64),@company NVARCHAR(64),@actor NVARCHAR(64),
 @id NVARCHAR(64),@reason NVARCHAR(500),@now NVARCHAR(40),@audit_id NVARCHAR(64)
 AS BEGIN SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @@TRANCOUNT=0 THROW 51000,''DLQ dismiss requires an explicit transaction.'',1;
 IF @session_hash IS NULL OR @tenant IS NULL OR @company IS NULL OR @actor IS NULL OR @id IS NULL OR @reason IS NULL OR @now IS NULL OR @audit_id IS NULL
  THROW 51000,''Required DLQ dismiss parameter missing.'',1;
 IF NOT EXISTS(SELECT 1 FROM sys.sql_logins WHERE name=ORIGINAL_LOGIN() AND sid=SUSER_SID() AND is_disabled=0)
  THROW 51000,''Verified enabled SQL login required.'',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant))
  THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @ok INT;
 SELECT @ok=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @ok IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @ok=NULL; SELECT @ok=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @ok IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @ok=NULL; SELECT @ok=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @ok IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @ok=NULL;
 SELECT @ok=1 FROM dbo.sessions WITH (UPDLOCK,HOLDLOCK) WHERE token_hash=@session_hash AND user_id=@actor AND company_id=@company AND expires_at>CONVERT(NVARCHAR(27),SYSUTCDATETIME(),126)+N''Z'';
 IF @ok IS NULL THROW 51000,''Verified active session required.'',1;
 SET @ok=NULL;
 SELECT @ok=1 FROM dbo.inattend_org_admin_principals WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND principal_sid=SUSER_SID() AND tenant_id=@tenant AND company_id=@company AND user_id=@actor AND is_active=1;
 IF @ok IS NULL THROW 51000,''Verified person identity required.'',1;
 SET @ok=NULL;
 SELECT @ok=1 FROM dbo.users WITH (UPDLOCK,HOLDLOCK) WHERE id=@actor AND company_id=@company AND COALESCE(status,N''Active'')=N''Active'';
 IF @ok IS NULL OR NOT EXISTS(SELECT 1 FROM dbo.inattend_org_admin_authorized(@tenant,@actor))
  THROW 51000,''Verified person identity required.'',1;
 DECLARE @run_id NVARCHAR(64), @resolved INT;
 SELECT @run_id=sync_run_id, @resolved=resolved FROM dbo.integration_dlq WITH (UPDLOCK,HOLDLOCK) WHERE id=@id AND company_id=@company;
 IF @run_id IS NULL THROW 51000,''DLQ item not found.'',1;
 IF @resolved<>0 THROW 51000,''DLQ item is already resolved.'',1;
 UPDATE dbo.integration_dlq
 SET resolved=1,resolution_status=N''DISMISSED'',resolution_reason=@reason,resolved_by=@actor,resolved_at=@now
 WHERE id=@id AND company_id=@company AND resolved=0;
 IF @@ROWCOUNT<>1 THROW 51000,''DLQ item state changed concurrently.'',1;
 DECLARE @open_cnt INT;
 SELECT @open_cnt=COUNT(*) FROM dbo.integration_dlq WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND sync_run_id=@run_id AND resolved=0;
 UPDATE dbo.integration_sync_runs SET dlq_count=@open_cnt WHERE id=@run_id AND company_id=@company;
 INSERT INTO dbo.audit_events(id,company_id,actor_id,action,target_id,occurred_at)
 VALUES(@audit_id,@company,@actor,N''integration.dlq_dismissed'',LEFT(@id+N'':''+@reason,64),@now);
 SELECT @id AS id, @run_id AS sync_run_id, @open_cnt AS open_count;
 END;');

EXEC(N'CREATE PROCEDURE dbo.inattend_person_dlq_retry_update
 @session_hash NVARCHAR(64),@tenant NVARCHAR(64),@company NVARCHAR(64),@actor NVARCHAR(64),
 @id NVARCHAR(64),@resolved BIT,@error_code NVARCHAR(64),@error_message NVARCHAR(500),@now NVARCHAR(40)
 AS BEGIN SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @@TRANCOUNT=0 THROW 51000,''DLQ retry update requires an explicit transaction.'',1;
 IF @session_hash IS NULL OR @tenant IS NULL OR @company IS NULL OR @actor IS NULL OR @id IS NULL OR @now IS NULL
  THROW 51000,''Required DLQ retry parameter missing.'',1;
 IF NOT EXISTS(SELECT 1 FROM sys.sql_logins WHERE name=ORIGINAL_LOGIN() AND sid=SUSER_SID() AND is_disabled=0)
  THROW 51000,''Verified enabled SQL login required.'',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant))
  THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @ok INT;
 SELECT @ok=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @ok IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @ok=NULL; SELECT @ok=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @ok IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @ok=NULL; SELECT @ok=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @ok IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @ok=NULL;
 SELECT @ok=1 FROM dbo.sessions WITH (UPDLOCK,HOLDLOCK) WHERE token_hash=@session_hash AND user_id=@actor AND company_id=@company AND expires_at>CONVERT(NVARCHAR(27),SYSUTCDATETIME(),126)+N''Z'';
 IF @ok IS NULL THROW 51000,''Verified active session required.'',1;
 SET @ok=NULL;
 SELECT @ok=1 FROM dbo.inattend_org_admin_principals WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND principal_sid=SUSER_SID() AND tenant_id=@tenant AND company_id=@company AND user_id=@actor AND is_active=1;
 IF @ok IS NULL THROW 51000,''Verified person identity required.'',1;
 SET @ok=NULL;
 SELECT @ok=1 FROM dbo.users WITH (UPDLOCK,HOLDLOCK) WHERE id=@actor AND company_id=@company AND COALESCE(status,N''Active'')=N''Active'';
 IF @ok IS NULL OR NOT EXISTS(SELECT 1 FROM dbo.inattend_org_admin_authorized(@tenant,@actor))
  THROW 51000,''Verified person identity required.'',1;
 DECLARE @run_id NVARCHAR(64);
 SELECT @run_id=sync_run_id FROM dbo.integration_dlq WITH (UPDLOCK,HOLDLOCK) WHERE id=@id AND company_id=@company AND resolved=0;
 IF @run_id IS NULL THROW 51000,''Open DLQ item not found.'',1;
 IF @resolved=1
  UPDATE dbo.integration_dlq SET resolved=1,resolution_status=N''RETRIED'',resolution_reason=N''Resolved on retry'',resolved_by=@actor,resolved_at=@now,retry_count=COALESCE(retry_count,0)+1 WHERE id=@id AND company_id=@company AND resolved=0;
 ELSE
  UPDATE dbo.integration_dlq SET error_code=@error_code,error_message=LEFT(@error_message,500),retry_count=COALESCE(retry_count,0)+1 WHERE id=@id AND company_id=@company AND resolved=0;
 IF @@ROWCOUNT<>1 THROW 51000,''DLQ item state changed concurrently.'',1;
 DECLARE @open_cnt INT;
 SELECT @open_cnt=COUNT(*) FROM dbo.integration_dlq WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND sync_run_id=@run_id AND resolved=0;
 UPDATE dbo.integration_sync_runs SET dlq_count=@open_cnt WHERE id=@run_id AND company_id=@company;
 SELECT @id AS id, @run_id AS sync_run_id, @open_cnt AS open_count;
 END;');

EXEC(N'CREATE PROCEDURE dbo.inattend_person_sealed_export_record
 @session_hash NVARCHAR(64),@tenant NVARCHAR(64),@company NVARCHAR(64),@actor NVARCHAR(64),
 @id NVARCHAR(64),@connection_id NVARCHAR(64),@period_key NVARCHAR(16),@template_type NVARCHAR(40),
 @snapshot_version INT,@previous_snapshot_version INT,@is_retro_delta BIT,@row_count INT,
 @unmapped_warning_count INT,@checksum_sha256 NVARCHAR(64),@delivered_transport NVARCHAR(24),
 @delivery_status NVARCHAR(24),@now NVARCHAR(40),@audit_id NVARCHAR(64)
 AS BEGIN SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Sealed export record requires an explicit transaction.'',1;
 IF @session_hash IS NULL OR @tenant IS NULL OR @company IS NULL OR @actor IS NULL OR @id IS NULL OR @period_key IS NULL OR @template_type IS NULL OR @checksum_sha256 IS NULL OR @now IS NULL OR @audit_id IS NULL
  THROW 51000,''Required sealed export parameter missing.'',1;
 IF NOT EXISTS(SELECT 1 FROM sys.sql_logins WHERE name=ORIGINAL_LOGIN() AND sid=SUSER_SID() AND is_disabled=0)
  THROW 51000,''Verified enabled SQL login required.'',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant))
  THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @ok INT;
 SELECT @ok=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @ok IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @ok=NULL; SELECT @ok=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @ok IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @ok=NULL; SELECT @ok=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @ok IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @ok=NULL;
 SELECT @ok=1 FROM dbo.sessions WITH (UPDLOCK,HOLDLOCK) WHERE token_hash=@session_hash AND user_id=@actor AND company_id=@company AND expires_at>CONVERT(NVARCHAR(27),SYSUTCDATETIME(),126)+N''Z'';
 IF @ok IS NULL THROW 51000,''Verified active session required.'',1;
 SET @ok=NULL;
 SELECT @ok=1 FROM dbo.inattend_org_admin_principals WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND principal_sid=SUSER_SID() AND tenant_id=@tenant AND company_id=@company AND user_id=@actor AND is_active=1;
 IF @ok IS NULL THROW 51000,''Verified person identity required.'',1;
 SET @ok=NULL;
 SELECT @ok=1 FROM dbo.users WITH (UPDLOCK,HOLDLOCK) WHERE id=@actor AND company_id=@company AND COALESCE(status,N''Active'')=N''Active'';
 IF @ok IS NULL OR NOT EXISTS(SELECT 1 FROM dbo.inattend_org_admin_authorized(@tenant,@actor))
  THROW 51000,''Verified person identity required.'',1;
 INSERT INTO dbo.sealed_export_runs(
  id,tenant_id,company_id,connection_id,period_key,template_type,snapshot_version,
  previous_snapshot_version,is_retro_delta,row_count,unmapped_warning_count,
  checksum_sha256,delivered_transport,delivery_status,exported_by,exported_at
 ) VALUES(
  @id,@tenant,@company,@connection_id,@period_key,@template_type,@snapshot_version,
  @previous_snapshot_version,CASE WHEN @is_retro_delta=1 THEN 1 ELSE 0 END,@row_count,@unmapped_warning_count,
  @checksum_sha256,@delivered_transport,@delivery_status,@actor,@now
 );
 INSERT INTO dbo.audit_events(id,company_id,actor_id,action,target_id,occurred_at)
 VALUES(@audit_id,@company,@actor,LEFT(N''integration.sealed_export_''+LOWER(@delivered_transport),100),LEFT(@id+N'':''+@period_key+N'':''+@template_type,64),@now);
 SELECT @id AS id;
 END;');

REVOKE EXECUTE ON OBJECT::dbo.inattend_company_dlq_candidates FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_dlq_sync_run_get FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_person_dlq_dismiss FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_person_dlq_retry_update FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_person_sealed_export_record FROM public;
SET @sql=
 N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_dlq_candidates BY CERTIFICATE inattend_dlq_ops_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_dlq_sync_run_get BY CERTIFICATE inattend_dlq_ops_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_person_dlq_dismiss BY CERTIFICATE inattend_person_dlq_export_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_person_dlq_retry_update BY CERTIFICATE inattend_person_dlq_export_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_person_sealed_export_record BY CERTIFICATE inattend_person_dlq_export_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ALTER CERTIFICATE inattend_dlq_ops_cert REMOVE PRIVATE KEY; '
 +N'ALTER CERTIFICATE inattend_person_dlq_export_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
