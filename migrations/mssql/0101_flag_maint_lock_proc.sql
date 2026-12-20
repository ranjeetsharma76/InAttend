-- Additive migration 0101: narrowly scoped SPVC-signed module-flags maintenance lock procedure.
-- Preserves all DENY ... TO public guards from 0073/0080 and never weakens runtime restrictions.
-- Grant EXECUTE ONLY to an explicitly approved maintenance operator identity (never runtime/public).
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF OBJECT_ID(N'dbo.inattend_lock_flag_tables', N'P') IS NULL
BEGIN
  DECLARE @sql NVARCHAR(MAX) = N'
CREATE PROCEDURE dbo.inattend_lock_flag_tables
  @include_checkpoints BIT = 0
AS
BEGIN
  SET NOCOUNT ON;
  IF @@TRANCOUNT = 0
    THROW 51012, ''Active transaction required before acquiring module-flags maintenance locks.'', 1;

  IF ISNULL(HAS_PERMS_BY_NAME(N''dbo'', N''SCHEMA'', N''VIEW DEFINITION''), 0) <> 1
    THROW 51010, ''Missing SCHEMA::dbo VIEW DEFINITION visibility for RLS check; locking aborted.'', 1;

  IF EXISTS (
    SELECT 1
    FROM sys.security_predicates sp
    INNER JOIN sys.security_policies p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1
      AND sp.target_object_id IN (
        OBJECT_ID(N''dbo.companies''),
        OBJECT_ID(N''dbo.inattend_company_tenants''),
        OBJECT_ID(N''dbo.inattend_tenants''),
        OBJECT_ID(N''dbo.module_flag_audit''),
        OBJECT_ID(N''dbo.module_flag_cutover_checkpoints''),
        OBJECT_ID(N''dbo.module_flag_cutover_events''),
        OBJECT_ID(N''dbo.tenant_module_flags''),
        OBJECT_ID(N''dbo.tenant_module_flags_v2'')
      )
  )
    THROW 51011, ''Active RLS policy detected on module-flags maintenance table(s); locking aborted.'', 1;

  DECLARE @locked INT = 0;
  DECLARE @n BIGINT;
  SELECT @n = COUNT_BIG(*) FROM dbo.companies WITH (TABLOCKX, HOLDLOCK); SET @locked += 1;
  SELECT @n = COUNT_BIG(*) FROM dbo.inattend_company_tenants WITH (TABLOCKX, HOLDLOCK); SET @locked += 1;
  SELECT @n = COUNT_BIG(*) FROM dbo.inattend_tenants WITH (TABLOCKX, HOLDLOCK); SET @locked += 1;
  SELECT @n = COUNT_BIG(*) FROM dbo.module_flag_audit WITH (TABLOCKX, HOLDLOCK); SET @locked += 1;
  IF @include_checkpoints = 1
  BEGIN
    SELECT @n = COUNT_BIG(*) FROM dbo.module_flag_cutover_checkpoints WITH (TABLOCKX, HOLDLOCK); SET @locked += 1;
    SELECT @n = COUNT_BIG(*) FROM dbo.module_flag_cutover_events WITH (TABLOCKX, HOLDLOCK); SET @locked += 1;
  END;
  SELECT @n = COUNT_BIG(*) FROM dbo.tenant_module_flags WITH (TABLOCKX, HOLDLOCK); SET @locked += 1;
  SELECT @n = COUNT_BIG(*) FROM dbo.tenant_module_flags_v2 WITH (TABLOCKX, HOLDLOCK); SET @locked += 1;
  SELECT @locked AS locked_tables;
END;';
  EXEC sp_executesql @sql;
END;
GO
IF CERT_ID(N'inattend_flag_maint_cert') IS NULL
BEGIN
  DECLARE @pw NVARCHAR(128) = CONVERT(NVARCHAR(64), CRYPT_GEN_RANDOM(32), 2);
  DECLARE @createCert NVARCHAR(MAX) =
    N'CREATE CERTIFICATE inattend_flag_maint_cert ENCRYPTION BY PASSWORD = ' + QUOTENAME(@pw, N'''') +
    N' WITH SUBJECT = N''InAttend flag maintenance lock signer'';';
  EXEC sp_executesql @createCert;
  IF DATABASE_PRINCIPAL_ID(N'inattend_flag_maint_signer') IS NULL
    CREATE USER inattend_flag_maint_signer FROM CERTIFICATE inattend_flag_maint_cert;
  REVOKE CONNECT FROM inattend_flag_maint_signer;
  GRANT VIEW DEFINITION ON SCHEMA::dbo TO inattend_flag_maint_signer;
  GRANT SELECT ON OBJECT::dbo.companies TO inattend_flag_maint_signer;
  GRANT SELECT ON OBJECT::dbo.inattend_company_tenants TO inattend_flag_maint_signer;
  GRANT SELECT ON OBJECT::dbo.inattend_tenants TO inattend_flag_maint_signer;
  GRANT SELECT ON OBJECT::dbo.module_flag_audit TO inattend_flag_maint_signer;
  GRANT SELECT ON OBJECT::dbo.module_flag_cutover_checkpoints TO inattend_flag_maint_signer;
  GRANT SELECT ON OBJECT::dbo.module_flag_cutover_events TO inattend_flag_maint_signer;
  GRANT SELECT ON OBJECT::dbo.tenant_module_flags TO inattend_flag_maint_signer;
  GRANT SELECT ON OBJECT::dbo.tenant_module_flags_v2 TO inattend_flag_maint_signer;
  DECLARE @signSql NVARCHAR(MAX) =
    N'ADD SIGNATURE TO OBJECT::dbo.inattend_lock_flag_tables BY CERTIFICATE inattend_flag_maint_cert WITH PASSWORD = ' +
    QUOTENAME(@pw, N'''') + N';';
  EXEC sp_executesql @signSql;
  ALTER CERTIFICATE inattend_flag_maint_cert REMOVE PRIVATE KEY;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_lock_flag_tables FROM public;
GO
