-- Company-scoped integration connection readers and person/session-bound writer; no runtime grants.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_company_connection_list') IS NOT NULL
 OR OBJECT_ID(N'dbo.inattend_company_connection_get') IS NOT NULL
 OR OBJECT_ID(N'dbo.inattend_person_connection_write') IS NOT NULL
 OR CERT_ID(N'inattend_conn_read_cert') IS NOT NULL
 OR CERT_ID(N'inattend_person_conn_write_cert') IS NOT NULL
 OR DATABASE_PRINCIPAL_ID(N'inattend_conn_read_signer') IS NOT NULL
 OR DATABASE_PRINCIPAL_ID(N'inattend_person_conn_write_signer') IS NOT NULL
 THROW 51000,'Company connection objects already exist; inspect before migration.',1;
DECLARE @pw NVARCHAR(128)=CONVERT(NVARCHAR(128),CRYPT_GEN_RANDOM(32),2)+N'!aZ9';
DECLARE @sql NVARCHAR(MAX)=
 N'CREATE CERTIFICATE inattend_conn_read_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend company connection read'', EXPIRY_DATE=''2099-12-31''; '
 +N'CREATE CERTIFICATE inattend_person_conn_write_cert ENCRYPTION BY PASSWORD=N'''+@pw+N''' WITH SUBJECT=N''inAttend person connection write'', EXPIRY_DATE=''2099-12-31'';';
EXEC(@sql);
CREATE USER inattend_conn_read_signer FROM CERTIFICATE inattend_conn_read_cert;
CREATE USER inattend_person_conn_write_signer FROM CERTIFICATE inattend_person_conn_write_cert;
REVOKE CONNECT FROM inattend_conn_read_signer;
REVOKE CONNECT FROM inattend_person_conn_write_signer;
GRANT SELECT ON OBJECT::dbo.integration_connections TO inattend_conn_read_signer;
GRANT SELECT, INSERT, UPDATE ON OBJECT::dbo.integration_connections TO inattend_person_conn_write_signer;
GRANT INSERT ON OBJECT::dbo.audit_events TO inattend_person_conn_write_signer;

EXEC(N'CREATE PROCEDURE dbo.inattend_company_connection_list @tenant NVARCHAR(64),@company NVARCHAR(64) AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Connection list requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant)) THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SELECT id,tenant_id,company_id,name,external_source,direction,transport,host,port,username,auth_method,
  CASE WHEN secret_ciphertext IS NOT NULL AND DATALENGTH(secret_ciphertext)>0 THEN 1 ELSE 0 END AS has_secret,
  known_host_fingerprint,inbound_path,outbound_path,archive_path,require_ready_marker,
  pgp_enabled,
  CASE WHEN pgp_public_key_armored IS NOT NULL AND DATALENGTH(pgp_public_key_armored)>0 THEN 1 ELSE 0 END AS has_pgp_public_key,
  pgp_private_key_ref,mapping_profile_id,schedule_cron,expected_interval_minutes,is_enabled,archived_at,
  last_checked_at,last_success_at,last_missing_alert_at,row_version,updated_at
 FROM dbo.integration_connections
 WHERE tenant_id=@tenant AND (company_id IS NULL OR company_id=@company)
 ORDER BY name ASC,id ASC;
 END;');

EXEC(N'CREATE PROCEDURE dbo.inattend_company_connection_get @tenant NVARCHAR(64),@company NVARCHAR(64),@id NVARCHAR(64) AS BEGIN SET NOCOUNT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Connection lookup requires an explicit transaction.'',1;
 IF @tenant IS NULL OR @company IS NULL OR @id IS NULL OR NOT EXISTS(SELECT 1 FROM dbo.inattend_company_scope_authorized(@company)) OR NOT EXISTS(SELECT 1 FROM dbo.inattend_tenant_scope_authorized(@tenant)) THROW 51000,''Verified company and tenant scope required.'',1;
 DECLARE @scope INT;
 SELECT @scope=1 FROM dbo.inattend_company_principal_grants WITH (UPDLOCK,HOLDLOCK) WHERE principal_name=USER_NAME() AND company_id=@company;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_company_tenants WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND tenant_id=@tenant;
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SET @scope=NULL; SELECT @scope=1 FROM dbo.inattend_tenants WITH (UPDLOCK,HOLDLOCK) WHERE id=@tenant AND status=N''Active'';
 IF @scope IS NULL THROW 51000,''Verified company and tenant scope required.'',1;
 SELECT id,tenant_id,company_id,name,external_source,direction,transport,host,port,username,auth_method,
  secret_ciphertext,known_host_fingerprint,inbound_path,outbound_path,archive_path,require_ready_marker,
  pgp_enabled,pgp_public_key_armored,pgp_private_key_ref,mapping_profile_id,schedule_cron,
  expected_interval_minutes,is_enabled,archived_at,last_checked_at,last_success_at,last_missing_alert_at,
  row_version,created_at,updated_by,updated_at
 FROM dbo.integration_connections
 WHERE id=@id AND tenant_id=@tenant AND (company_id IS NULL OR company_id=@company);
 END;');

EXEC(N'CREATE PROCEDURE dbo.inattend_person_connection_write
 @session_hash NVARCHAR(64),@tenant NVARCHAR(64),@company NVARCHAR(64),@actor NVARCHAR(64),
 @id NVARCHAR(64),@expected_version INT,@name NVARCHAR(120),@external_source NVARCHAR(32),
 @direction NVARCHAR(24),@transport NVARCHAR(24),@host NVARCHAR(255),@port INT,
 @username NVARCHAR(128),@auth_method NVARCHAR(24),@secret_ciphertext NVARCHAR(MAX),
 @known_host_fingerprint NVARCHAR(160),@inbound_path NVARCHAR(255),@outbound_path NVARCHAR(255),
 @archive_path NVARCHAR(255),@require_ready_marker BIT,@pgp_enabled BIT,
 @pgp_public_key_armored NVARCHAR(MAX),@pgp_private_key_ref NVARCHAR(160),
 @mapping_profile_id NVARCHAR(64),@schedule_cron NVARCHAR(64),@expected_interval_minutes INT,
 @is_enabled BIT,@now NVARCHAR(40),@audit_id NVARCHAR(64)
 AS BEGIN SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @@TRANCOUNT=0 THROW 51000,''Connection write requires an explicit transaction.'',1;
 IF @session_hash IS NULL OR @tenant IS NULL OR @company IS NULL OR @actor IS NULL OR @id IS NULL OR @audit_id IS NULL OR @now IS NULL
  THROW 51000,''Required connection write parameter missing.'',1;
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

 IF @expected_version IS NULL OR @expected_version=0
 BEGIN
  IF EXISTS(SELECT 1 FROM dbo.integration_connections WITH (UPDLOCK,HOLDLOCK) WHERE id=@id)
   THROW 51000,''Connection ID already exists.'',1;
  INSERT INTO dbo.integration_connections(
   id,tenant_id,company_id,name,external_source,direction,transport,host,port,username,auth_method,
   secret_ciphertext,known_host_fingerprint,inbound_path,outbound_path,archive_path,require_ready_marker,
   pgp_enabled,pgp_public_key_armored,pgp_private_key_ref,mapping_profile_id,schedule_cron,
   expected_interval_minutes,is_enabled,row_version,created_at,updated_by,updated_at
  ) VALUES(
   @id,@tenant,@company,@name,@external_source,@direction,@transport,@host,@port,@username,@auth_method,
   @secret_ciphertext,@known_host_fingerprint,@inbound_path,@outbound_path,@archive_path,CASE WHEN @require_ready_marker=1 THEN 1 ELSE 0 END,
   CASE WHEN @pgp_enabled=1 THEN 1 ELSE 0 END,@pgp_public_key_armored,@pgp_private_key_ref,@mapping_profile_id,@schedule_cron,
   @expected_interval_minutes,CASE WHEN @is_enabled=1 THEN 1 ELSE 0 END,1,@now,@actor,@now
  );
  INSERT INTO dbo.audit_events(id,company_id,actor_id,action,target_id,occurred_at)
  VALUES(@audit_id,@company,@actor,N''integration.connection_created'',LEFT(@id+N'':''+@name,64),@now);
  SELECT @id AS id, 1 AS row_version;
  RETURN;
 END;

 DECLARE @cur_company NVARCHAR(64), @cur_archived NVARCHAR(40), @cur_ver INT;
 SELECT @cur_company=company_id, @cur_archived=archived_at, @cur_ver=row_version
 FROM dbo.integration_connections WITH (UPDLOCK,HOLDLOCK)
 WHERE id=@id AND tenant_id=@tenant AND (company_id IS NULL OR company_id=@company);
 IF @cur_ver IS NULL THROW 51000,''Connection not found.'',1;
 IF @cur_company IS NULL THROW 51000,''Shared organization connections cannot be modified from a company scope.'',1;
 IF @cur_archived IS NOT NULL THROW 51000,''Restore the connection before editing.'',1;
 IF @cur_ver<>@expected_version THROW 51000,''Connection version conflict.'',1;

 UPDATE dbo.integration_connections
 SET name=@name,external_source=@external_source,direction=@direction,transport=@transport,host=@host,port=@port,
     username=@username,auth_method=@auth_method,
     secret_ciphertext=COALESCE(@secret_ciphertext,secret_ciphertext),
     known_host_fingerprint=@known_host_fingerprint,inbound_path=@inbound_path,outbound_path=@outbound_path,archive_path=@archive_path,
     require_ready_marker=CASE WHEN @require_ready_marker=1 THEN 1 ELSE 0 END,
     pgp_enabled=CASE WHEN @pgp_enabled=1 THEN 1 ELSE 0 END,
     pgp_public_key_armored=COALESCE(@pgp_public_key_armored,pgp_public_key_armored),
     pgp_private_key_ref=@pgp_private_key_ref,mapping_profile_id=@mapping_profile_id,schedule_cron=@schedule_cron,
     expected_interval_minutes=@expected_interval_minutes,
     is_enabled=CASE WHEN @is_enabled=1 THEN 1 ELSE 0 END,
     row_version=row_version+1,updated_by=@actor,updated_at=@now
 WHERE id=@id AND tenant_id=@tenant AND company_id=@company AND row_version=@expected_version;
 IF @@ROWCOUNT<>1 THROW 51000,''Connection version conflict.'',1;
 INSERT INTO dbo.audit_events(id,company_id,actor_id,action,target_id,occurred_at)
 VALUES(@audit_id,@company,@actor,N''integration.connection_updated'',LEFT(@id+N'':''+@name,64),@now);
 SELECT @id AS id, (@expected_version+1) AS row_version;
 END;');

REVOKE EXECUTE ON OBJECT::dbo.inattend_company_connection_list FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_company_connection_get FROM public;
REVOKE EXECUTE ON OBJECT::dbo.inattend_person_connection_write FROM public;
SET @sql=
 N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_connection_list BY CERTIFICATE inattend_conn_read_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_company_connection_get BY CERTIFICATE inattend_conn_read_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ADD SIGNATURE TO OBJECT::dbo.inattend_person_connection_write BY CERTIFICATE inattend_person_conn_write_cert WITH PASSWORD=N'''+@pw+N'''; '
 +N'ALTER CERTIFICATE inattend_conn_read_cert REMOVE PRIVATE KEY; '
 +N'ALTER CERTIFICATE inattend_person_conn_write_cert REMOVE PRIVATE KEY;';
EXEC(@sql);
GO
