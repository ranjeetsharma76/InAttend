-- Company-scoped SFTP sync ops and sealed export snapshot readers; no runtime grants.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_company_connection_touch') IS NOT NULL
 OR OBJECT_ID(N'dbo.inattend_company_sync_dup_check') IS NOT NULL
 OR OBJECT_ID(N'dbo.inattend_company_sync_run_start') IS NOT NULL
 OR OBJECT_ID(N'dbo.inattend_company_sync_run_finish') IS NOT NULL
 OR OBJECT_ID(N'dbo.inattend_company_dlq_insert') IS NOT NULL
 OR OBJECT_ID(N'dbo.inattend_company_sealed_draft_get') IS NOT NULL
 OR OBJECT_ID(N'dbo.inattend_company_sealed_snapshots_list') IS NOT NULL
 OR OBJECT_ID(N'dbo.inattend_company_evidence_snapshot_get') IS NOT NULL
 OR CERT_ID(N'inattend_sync_ops_cert') IS NOT NULL
 OR CERT_ID(N'inattend_export_snap_cert') IS NOT NULL
 OR DATABASE_PRINCIPAL_ID(N'inattend_sync_ops_signer') IS NOT NULL
 OR DATABASE_PRINCIPAL_ID(N'inattend_export_snap_signer') IS NOT NULL
 THROW 51000,'Company sync/export objects already exist; inspect before migration.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=
 N'CREATE CERTIFICATE inattend_sync_ops_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend company sync ops'', EXPIRY_DATE=''2099-12-31''; '
 +N'CREATE CERTIFICATE inattend_export_snap_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend company sealed export snapshot reads'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_sync_ops_signer FROM CERTIFICATE inattend_sync_ops_cert;
CREATE USER inattend_export_snap_signer FROM CERTIFICATE inattend_export_snap_cert;
REVOKE CONNECT FROM inattend_sync_ops_signer;
REVOKE CONNECT FROM inattend_export_snap_signer;
GRANT UPDATE (last_checked_at, last_success_at, last_missing_alert_at) ON OBJECT::dbo.integration_connections TO inattend_sync_ops_signer;
GRANT SELECT, INSERT, UPDATE ON OBJECT::dbo.integration_sync_runs TO inattend_sync_ops_signer;
GRANT INSERT ON OBJECT::dbo.integration_dlq TO inattend_sync_ops_signer;
GRANT SELECT ON OBJECT::dbo.payroll_period_drafts TO inattend_export_snap_signer;
GRANT SELECT ON OBJECT::dbo.payroll_reconciliation TO inattend_export_snap_signer;
GRANT SELECT ON OBJECT::dbo.payroll_sealed_snapshots TO inattend_export_snap_signer;
GRANT SELECT ON OBJECT::dbo.payroll_evidence_snapshots TO inattend_export_snap_signer;

EXEC(N'CREATE PROCEDURE dbo.inattend_company_connection_touch
 @tenant NVARCHAR(64),@company NVARCHAR(64),@id NVARCHAR(64),@kind NVARCHAR(16),@now NVARCHAR(40)
 AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Connection timestamp update requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR @id IS NULL OR @now IS NULL OR @kind NOT IN (N''CHECK'',N''SUCCESS'',N''MISSING_ALERT'')
  OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant))
  THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 IF @kind=N''CHECK''
  UPDATE dbo.integration_connections SET last_checked_at=@now WHERE id=@id AND tenant_id=@tenant AND (company_id IS NULL OR company_id=@company);
 ELSE IF @kind=N''SUCCESS''
  UPDATE dbo.integration_connections SET last_success_at=@now,last_checked_at=@now WHERE id=@id AND tenant_id=@tenant AND (company_id IS NULL OR company_id=@company);
 ELSE
  UPDATE dbo.integration_connections SET last_missing_alert_at=@now WHERE id=@id AND tenant_id=@tenant AND (company_id IS NULL OR company_id=@company);
 SELECT @@ROWCOUNT AS affected;
 END;');

EXEC(N'CREATE PROCEDURE dbo.inattend_company_sync_dup_check
 @tenant NVARCHAR(64),@company NVARCHAR(64),@checksum NVARCHAR(64)
 AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Sync duplicate check requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR @checksum IS NULL
  OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant))
  THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SELECT TOP (1) id,company_id FROM dbo.integration_sync_runs WHERE company_id=@company AND source_checksum_sha256=@checksum AND status=N''COMMITTED'';
 END;');

EXEC(N'CREATE PROCEDURE dbo.inattend_company_sync_run_start
 @tenant NVARCHAR(64),@company NVARCHAR(64),@id NVARCHAR(64),@connection_id NVARCHAR(64),
 @transport NVARCHAR(24),@remote_filename NVARCHAR(255),@pgp_encrypted BIT,@file_size_bytes INT,
 @dataset_type NVARCHAR(40),@import_mode NVARCHAR(32),@source_system NVARCHAR(32),
 @source_filename NVARCHAR(200),@checksum NVARCHAR(64),@date_format NVARCHAR(16),
 @audit_note NVARCHAR(500),@actor NVARCHAR(64),@now NVARCHAR(40)
 AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Sync run start requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR @id IS NULL OR @checksum IS NULL OR @actor IS NULL OR @now IS NULL
  OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant))
  THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 INSERT INTO dbo.integration_sync_runs(
  id,company_id,tenant_id,connection_id,transport,remote_filename,pgp_encrypted,file_size_bytes,
  dataset_type,import_mode,source_system,source_filename,source_checksum_sha256,date_format,
  status,audit_note,started_at,created_by,created_at
 ) VALUES(
  @id,@company,@tenant,@connection_id,@transport,@remote_filename,CASE WHEN @pgp_encrypted=1 THEN 1 ELSE 0 END,@file_size_bytes,
  @dataset_type,@import_mode,@source_system,@source_filename,@checksum,@date_format,
  N''RUNNING'',LEFT(COALESCE(@audit_note,N''''),500),@now,@actor,@now
 );
 SELECT @id AS id;
 END;');

EXEC(N'CREATE PROCEDURE dbo.inattend_company_sync_run_finish
 @tenant NVARCHAR(64),@company NVARCHAR(64),@id NVARCHAR(64),@total_rows INT,
 @created_count INT,@updated_count INT,@skipped_count INT,@dlq_count INT,@now NVARCHAR(40)
 AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Sync run finish requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR @id IS NULL OR @now IS NULL
  OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant))
  THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 UPDATE dbo.integration_sync_runs
 SET status=N''COMMITTED'',total_rows=@total_rows,created_count=@created_count,updated_count=@updated_count,
     skipped_count=@skipped_count,dlq_count=@dlq_count,finished_at=@now
 WHERE id=@id AND company_id=@company;
 IF @@ROWCOUNT<>1 THROW 51000,''Sync run not found.'',1;
 SELECT @id AS id;
 END;');

EXEC(N'CREATE PROCEDURE dbo.inattend_company_dlq_insert
 @tenant NVARCHAR(64),@company NVARCHAR(64),@id NVARCHAR(64),@sync_run_id NVARCHAR(64),
 @row_number INT,@error_code NVARCHAR(64),@error_message NVARCHAR(500),
 @identifier NVARCHAR(190),@raw_row_json NVARCHAR(MAX),@now NVARCHAR(40)
 AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''DLQ insert requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR @id IS NULL OR @sync_run_id IS NULL OR @now IS NULL
  OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant))
  THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 INSERT INTO dbo.integration_dlq(
  id,company_id,sync_run_id,row_number,error_code,error_message,identifier,raw_row_json,resolved,resolution_status,created_at
 ) VALUES(
  @id,@company,@sync_run_id,@row_number,@error_code,LEFT(COALESCE(@error_message,N''''),500),LEFT(@identifier,190),COALESCE(@raw_row_json,N''{}''),0,N''OPEN'',@now
 );
 SELECT @id AS id;
 END;');

EXEC(N'CREATE PROCEDURE dbo.inattend_company_sealed_draft_get
 @tenant NVARCHAR(64),@company NVARCHAR(64),@period NVARCHAR(16)
 AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Sealed draft lookup requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR @period IS NULL
  OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant))
  THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SELECT TOP (1) d.id,d.company_id,d.period,COALESCE(r.state,N''Open'') AS state
 FROM dbo.payroll_period_drafts d
 LEFT JOIN dbo.payroll_reconciliation r ON r.draft_id=d.id AND r.company_id=d.company_id
 WHERE d.company_id=@company AND d.period=@period;
 END;');

EXEC(N'CREATE PROCEDURE dbo.inattend_company_sealed_snapshots_list
 @tenant NVARCHAR(64),@company NVARCHAR(64),@draft_id NVARCHAR(64)
 AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Sealed snapshot lookup requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR @draft_id IS NULL
  OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant))
  THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SELECT id,company_id,version,evidence_snapshot_id,payload,sha256,sealed_at
 FROM dbo.payroll_sealed_snapshots
 WHERE company_id=@company AND draft_id=@draft_id
 ORDER BY version DESC;
 END;');

EXEC(N'CREATE PROCEDURE dbo.inattend_company_evidence_snapshot_get
 @tenant NVARCHAR(64),@company NVARCHAR(64),@id NVARCHAR(64)
 AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Evidence snapshot lookup requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR @id IS NULL
  OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant))
  THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SELECT id,company_id,payload FROM dbo.payroll_evidence_snapshots WHERE id=@id AND company_id=@company;
 END;');

REVOKE EXECUTE ON OBJECT::dbo.inattend_company_connection_touch FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_sync_dup_check FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_sync_run_start FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_sync_run_finish FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_dlq_insert FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_sealed_draft_get FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_sealed_snapshots_list FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_evidence_snapshot_get FROM public;
SET @sql=
 N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_connection_touch BY CERTIFICATE inattend_sync_ops_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_sync_dup_check BY CERTIFICATE inattend_sync_ops_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_sync_run_start BY CERTIFICATE inattend_sync_ops_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_sync_run_finish BY CERTIFICATE inattend_sync_ops_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_dlq_insert BY CERTIFICATE inattend_sync_ops_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_sealed_draft_get BY CERTIFICATE inattend_export_snap_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_sealed_snapshots_list BY CERTIFICATE inattend_export_snap_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_evidence_snapshot_get BY CERTIFICATE inattend_export_snap_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ALTER CERTIFICATE inattend_sync_ops_cert REMOVE PRIVATE KEY; '
 +N'ALTER CERTIFICATE inattend_export_snap_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
