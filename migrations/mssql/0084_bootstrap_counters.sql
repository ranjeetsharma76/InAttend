-- Option A: RLS-safe bootstrap aggregate counters (SQL Server / T-SQL).
-- Dedicated counter/state tables sit outside RLS; revoked from PUBLIC with zero grants to runtime logins.
-- Triggers run as caller (so RLS predicates match the caller's principal & SESSION_CONTEXT) and are
-- signed by a login-less database certificate user holding narrow DML ONLY on these 2 counter tables.
-- Replay-safe: refuses to alter existing triggers if the signing certificate's private key was removed,
-- preventing manual replay from stripping trigger signatures.
IF OBJECT_ID(N'dbo.inattend_bootstrap_counters', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.inattend_bootstrap_counters (
    id INT NOT NULL PRIMARY KEY,
    user_count BIGINT NOT NULL CONSTRAINT df_bc_users DEFAULT 0,
    active_system_admin_count BIGINT NOT NULL CONSTRAINT df_bc_admins DEFAULT 0,
    company_count BIGINT NOT NULL CONSTRAINT df_bc_companies DEFAULT 0,
    tenant_count BIGINT NOT NULL CONSTRAINT df_bc_tenants DEFAULT 0,
    setup_lock_count BIGINT NOT NULL CONSTRAINT df_bc_lock DEFAULT 0,
    updated_at NVARCHAR(40) NOT NULL,
    CONSTRAINT ck_bc_singleton CHECK (id = 1),
    CONSTRAINT ck_bc_nonneg CHECK (
      user_count >= 0 AND active_system_admin_count >= 0 AND
      company_count >= 0 AND tenant_count >= 0 AND setup_lock_count >= 0
    )
  );
END;
GO
IF OBJECT_ID(N'dbo.inattend_bootstrap_admin_state', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.inattend_bootstrap_admin_state (
    user_id VARCHAR(64) NOT NULL PRIMARY KEY,
    is_active INT NOT NULL CONSTRAINT df_bas_active DEFAULT 0,
    sysadmin_grant_count BIGINT NOT NULL CONSTRAINT df_bas_cnt DEFAULT 0,
    CONSTRAINT ck_bas_active CHECK (is_active IN (0, 1)),
    CONSTRAINT ck_bas_nonneg CHECK (sysadmin_grant_count >= 0)
  );
END;
GO
REVOKE SELECT, INSERT, UPDATE, DELETE ON dbo.inattend_bootstrap_counters FROM public;
REVOKE SELECT, INSERT, UPDATE, DELETE ON dbo.inattend_bootstrap_admin_state FROM public;
GO
-- Pre-flight replay guard: if the signing cert exists without a private key, ALL 5 triggers must
-- already exist, be enabled, and carry a valid signature from inattend_bc_cert; otherwise fail closed.
IF EXISTS (SELECT 1 FROM sys.certificates WHERE name = N'inattend_bc_cert' AND pvt_key_encryption_type = N'NA')
BEGIN
  DECLARE @certThumb VARBINARY(32) = (SELECT thumbprint FROM sys.certificates WHERE name = N'inattend_bc_cert');
  DECLARE @healthy INT = (
    SELECT COUNT(*)
    FROM (VALUES
      (N'tr_inattend_companies_bc', N'companies'),
      (N'tr_inattend_tenants_bc', N'inattend_tenants'),
      (N'tr_inattend_setup_lock_bc', N'setup_lock'),
      (N'tr_inattend_users_bc', N'users'),
      (N'tr_inattend_role_assignments_bc', N'role_assignments')
    ) AS req(tr_name, tbl_name)
    INNER JOIN sys.triggers t
      ON t.object_id = OBJECT_ID(N'dbo.' + req.tr_name, N'TR')
      AND t.parent_id = OBJECT_ID(N'dbo.' + req.tbl_name, N'U')
      AND t.is_disabled = 0
    INNER JOIN sys.crypt_properties cp
      ON cp.major_id = t.object_id AND cp.class = 1 AND cp.crypt_type = N'SPVC' AND cp.thumbprint = @certThumb
  );
  IF @healthy <> 5
    THROW 51000, 'Migration 0084 cannot replay or repair triggers because inattend_bc_cert private key was removed; manual certificate rotation required.', 1;
END;
GO
-- Owner-executed backfill/reconcile procedure (refuses to run while RLS policies target source tables).
CREATE OR ALTER PROCEDURE dbo.inattend_bootstrap_counters_reconcile
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS (
    SELECT 1
    FROM sys.security_predicates AS sp
    INNER JOIN sys.security_policies AS p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1
      AND sp.target_object_id IN (
        OBJECT_ID(N'dbo.users'),
        OBJECT_ID(N'dbo.role_assignments'),
        OBJECT_ID(N'dbo.companies'),
        OBJECT_ID(N'dbo.inattend_tenants'),
        OBJECT_ID(N'dbo.setup_lock')
      )
  )
    THROW 51000, 'Cannot reconcile bootstrap counters while RLS policies target source tables.', 1;

  DELETE FROM dbo.inattend_bootstrap_admin_state;
  INSERT INTO dbo.inattend_bootstrap_admin_state (user_id, is_active, sysadmin_grant_count)
  SELECT
    src.user_id,
    MAX(src.is_active),
    SUM(src.grant_cnt)
  FROM (
    SELECT u.id AS user_id, CASE WHEN COALESCE(u.status, N'Active') = N'Active' THEN 1 ELSE 0 END AS is_active, CAST(0 AS BIGINT) AS grant_cnt
    FROM dbo.users u
    UNION ALL
    SELECT r.user_id, 0 AS is_active, CAST(1 AS BIGINT) AS grant_cnt
    FROM dbo.role_assignments r
    WHERE r.role = N'system_admin' AND r.site_id IS NULL
  ) src
  GROUP BY src.user_id
  HAVING MAX(src.is_active) = 1 OR SUM(src.grant_cnt) > 0;

  DELETE FROM dbo.inattend_bootstrap_counters;
  INSERT INTO dbo.inattend_bootstrap_counters (
    id, user_count, active_system_admin_count, company_count, tenant_count, setup_lock_count, updated_at
  )
  VALUES (
    1,
    CAST((SELECT COUNT(*) FROM dbo.users) AS BIGINT),
    COALESCE((SELECT SUM(CASE WHEN is_active = 1 THEN sysadmin_grant_count ELSE 0 END) FROM dbo.inattend_bootstrap_admin_state), 0),
    CAST((SELECT COUNT(*) FROM dbo.companies) AS BIGINT),
    CAST((SELECT COUNT(*) FROM dbo.inattend_tenants) AS BIGINT),
    CAST((SELECT COUNT(*) FROM dbo.setup_lock) AS BIGINT),
    CONVERT(NVARCHAR(40), SYSUTCDATETIME(), 127) + N'Z'
  );
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_bootstrap_counters_reconcile FROM public;
GO
IF NOT EXISTS (SELECT 1 FROM dbo.inattend_bootstrap_counters WHERE id = 1)
  EXEC dbo.inattend_bootstrap_counters_reconcile;
GO
-- Create triggers ONLY when absent so replaying 0084 never strips existing signatures.
IF OBJECT_ID(N'dbo.tr_inattend_companies_bc', N'TR') IS NULL
EXEC(N'CREATE TRIGGER dbo.tr_inattend_companies_bc
ON dbo.companies
AFTER INSERT, UPDATE, DELETE
AS
BEGIN
  DECLARE @rc BIGINT = @@ROWCOUNT;
  SET NOCOUNT ON;
  DECLARE @ins BIGINT = (SELECT COUNT(*) FROM inserted);
  DECLARE @del BIGINT = (SELECT COUNT(*) FROM deleted);
  IF @rc > 0 AND ((@ins = 0 AND @del = 0) OR (@ins > 0 AND @ins <> @rc) OR (@del > 0 AND @del <> @rc))
    THROW 51000, ''Bootstrap counter trigger detected RLS-filtered row visibility; aborting to prevent drift.'', 1;
  DECLARE @d BIGINT = @ins - @del;
  IF @d <> 0
    UPDATE dbo.inattend_bootstrap_counters
    SET company_count = company_count + @d,
        updated_at = CONVERT(NVARCHAR(40), SYSUTCDATETIME(), 127) + N''Z''
    WHERE id = 1;
END;');
GO
IF OBJECT_ID(N'dbo.tr_inattend_tenants_bc', N'TR') IS NULL
EXEC(N'CREATE TRIGGER dbo.tr_inattend_tenants_bc
ON dbo.inattend_tenants
AFTER INSERT, UPDATE, DELETE
AS
BEGIN
  DECLARE @rc BIGINT = @@ROWCOUNT;
  SET NOCOUNT ON;
  DECLARE @ins BIGINT = (SELECT COUNT(*) FROM inserted);
  DECLARE @del BIGINT = (SELECT COUNT(*) FROM deleted);
  IF @rc > 0 AND ((@ins = 0 AND @del = 0) OR (@ins > 0 AND @ins <> @rc) OR (@del > 0 AND @del <> @rc))
    THROW 51000, ''Bootstrap counter trigger detected RLS-filtered row visibility; aborting to prevent drift.'', 1;
  DECLARE @d BIGINT = @ins - @del;
  IF @d <> 0
    UPDATE dbo.inattend_bootstrap_counters
    SET tenant_count = tenant_count + @d,
        updated_at = CONVERT(NVARCHAR(40), SYSUTCDATETIME(), 127) + N''Z''
    WHERE id = 1;
END;');
GO
IF OBJECT_ID(N'dbo.tr_inattend_setup_lock_bc', N'TR') IS NULL
EXEC(N'CREATE TRIGGER dbo.tr_inattend_setup_lock_bc
ON dbo.setup_lock
AFTER INSERT, UPDATE, DELETE
AS
BEGIN
  DECLARE @rc BIGINT = @@ROWCOUNT;
  SET NOCOUNT ON;
  DECLARE @ins BIGINT = (SELECT COUNT(*) FROM inserted);
  DECLARE @del BIGINT = (SELECT COUNT(*) FROM deleted);
  IF @rc > 0 AND ((@ins = 0 AND @del = 0) OR (@ins > 0 AND @ins <> @rc) OR (@del > 0 AND @del <> @rc))
    THROW 51000, ''Bootstrap counter trigger detected RLS-filtered row visibility; aborting to prevent drift.'', 1;
  DECLARE @d BIGINT = @ins - @del;
  IF @d <> 0
    UPDATE dbo.inattend_bootstrap_counters
    SET setup_lock_count = setup_lock_count + @d,
        updated_at = CONVERT(NVARCHAR(40), SYSUTCDATETIME(), 127) + N''Z''
    WHERE id = 1;
END;');
GO
IF OBJECT_ID(N'dbo.tr_inattend_users_bc', N'TR') IS NULL
EXEC(N'CREATE TRIGGER dbo.tr_inattend_users_bc
ON dbo.users
AFTER INSERT, UPDATE, DELETE
AS
BEGIN
  DECLARE @rc BIGINT = @@ROWCOUNT;
  SET NOCOUNT ON;
  DECLARE @ins BIGINT = (SELECT COUNT(*) FROM inserted);
  DECLARE @del BIGINT = (SELECT COUNT(*) FROM deleted);
  IF @rc > 0 AND ((@ins = 0 AND @del = 0) OR (@ins > 0 AND @ins <> @rc) OR (@del > 0 AND @del <> @rc))
    THROW 51000, ''Bootstrap counter trigger detected RLS-filtered row visibility; aborting to prevent drift.'', 1;
  DECLARE @d BIGINT = @ins - @del;

  UPDATE t
  SET is_active = 0
  FROM dbo.inattend_bootstrap_admin_state t
  INNER JOIN deleted dl ON dl.id = t.user_id
  WHERE NOT EXISTS (SELECT 1 FROM inserted i WHERE i.id = dl.id);

  UPDATE t
  SET is_active = CASE WHEN COALESCE(i.status, N''Active'') = N''Active'' THEN 1 ELSE 0 END
  FROM dbo.inattend_bootstrap_admin_state t
  INNER JOIN inserted i ON i.id = t.user_id;

  INSERT INTO dbo.inattend_bootstrap_admin_state (user_id, is_active, sysadmin_grant_count)
  SELECT i.id, CASE WHEN COALESCE(i.status, N''Active'') = N''Active'' THEN 1 ELSE 0 END, 0
  FROM inserted i
  WHERE NOT EXISTS (SELECT 1 FROM dbo.inattend_bootstrap_admin_state t WHERE t.user_id = i.id);

  DELETE FROM dbo.inattend_bootstrap_admin_state
  WHERE is_active = 0 AND sysadmin_grant_count = 0;

  UPDATE dbo.inattend_bootstrap_counters
  SET user_count = user_count + @d,
      active_system_admin_count = COALESCE((
        SELECT SUM(CASE WHEN is_active = 1 THEN sysadmin_grant_count ELSE 0 END)
        FROM dbo.inattend_bootstrap_admin_state
      ), 0),
      updated_at = CONVERT(NVARCHAR(40), SYSUTCDATETIME(), 127) + N''Z''
  WHERE id = 1;
END;');
GO
IF OBJECT_ID(N'dbo.tr_inattend_role_assignments_bc', N'TR') IS NULL
EXEC(N'CREATE TRIGGER dbo.tr_inattend_role_assignments_bc
ON dbo.role_assignments
AFTER INSERT, UPDATE, DELETE
AS
BEGIN
  DECLARE @rc BIGINT = @@ROWCOUNT;
  SET NOCOUNT ON;
  DECLARE @ins BIGINT = (SELECT COUNT(*) FROM inserted);
  DECLARE @del BIGINT = (SELECT COUNT(*) FROM deleted);
  IF @rc > 0 AND ((@ins = 0 AND @del = 0) OR (@ins > 0 AND @ins <> @rc) OR (@del > 0 AND @del <> @rc))
    THROW 51000, ''Bootstrap counter trigger detected RLS-filtered row visibility; aborting to prevent drift.'', 1;
  DECLARE @deltas TABLE (user_id VARCHAR(64) NOT NULL PRIMARY KEY, delta BIGINT NOT NULL);

  INSERT INTO @deltas (user_id, delta)
  SELECT src.user_id, SUM(src.d)
  FROM (
    SELECT user_id, CAST(1 AS BIGINT) AS d FROM inserted WHERE role = N''system_admin'' AND site_id IS NULL
    UNION ALL
    SELECT user_id, CAST(-1 AS BIGINT) AS d FROM deleted WHERE role = N''system_admin'' AND site_id IS NULL
  ) src
  GROUP BY src.user_id
  HAVING SUM(src.d) <> 0;

  IF NOT EXISTS (SELECT 1 FROM @deltas) RETURN;

  UPDATE t
  SET sysadmin_grant_count = CASE WHEN t.sysadmin_grant_count + d.delta > 0 THEN t.sysadmin_grant_count + d.delta ELSE 0 END
  FROM dbo.inattend_bootstrap_admin_state t
  INNER JOIN @deltas d ON d.user_id = t.user_id;

  INSERT INTO dbo.inattend_bootstrap_admin_state (user_id, is_active, sysadmin_grant_count)
  SELECT d.user_id, 0, d.delta
  FROM @deltas d
  WHERE d.delta > 0 AND NOT EXISTS (SELECT 1 FROM dbo.inattend_bootstrap_admin_state t WHERE t.user_id = d.user_id);

  DELETE FROM dbo.inattend_bootstrap_admin_state
  WHERE is_active = 0 AND sysadmin_grant_count = 0;

  UPDATE dbo.inattend_bootstrap_counters
  SET active_system_admin_count = COALESCE((
        SELECT SUM(CASE WHEN is_active = 1 THEN sysadmin_grant_count ELSE 0 END)
        FROM dbo.inattend_bootstrap_admin_state
      ), 0),
      updated_at = CONVERT(NVARCHAR(40), SYSUTCDATETIME(), 127) + N''Z''
  WHERE id = 1;
END;');
GO
-- Do NOT downgrade dbo.inattend_bootstrap_setup_state if migration 0085 already added healthy_triggers.
IF OBJECT_DEFINITION(OBJECT_ID(N'dbo.inattend_bootstrap_setup_state')) NOT LIKE N'%healthy_triggers%'
EXEC(N'ALTER PROCEDURE dbo.inattend_bootstrap_setup_state
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  IF OBJECT_ID(N''dbo.inattend_bootstrap_counters'', N''U'') IS NULL
     OR OBJECT_ID(N''dbo.inattend_bootstrap_admin_state'', N''U'') IS NULL
  BEGIN
    THROW 51000, ''Required bootstrap counter tables are missing.'', 1;
  END;

  DECLARE @has_view_def INT = CASE WHEN HAS_PERMS_BY_NAME(DB_NAME(), N''DATABASE'', N''VIEW DEFINITION'') = 1 THEN 1 ELSE 0 END;
  DECLARE @counter_rls_count INT = 0;
  DECLARE @source_rls_count INT = 0;

  IF @has_view_def = 1
  BEGIN
    SELECT @counter_rls_count = COUNT(*)
    FROM sys.security_predicates AS sp
    INNER JOIN sys.security_policies AS p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1
      AND sp.target_object_id IN (
        OBJECT_ID(N''dbo.inattend_bootstrap_counters''),
        OBJECT_ID(N''dbo.inattend_bootstrap_admin_state'')
      );

    SELECT @source_rls_count = COUNT(*)
    FROM sys.security_predicates AS sp
    INNER JOIN sys.security_policies AS p ON p.object_id = sp.object_id
    WHERE p.is_enabled = 1
      AND sp.target_object_id IN (
        OBJECT_ID(N''dbo.users''),
        OBJECT_ID(N''dbo.role_assignments''),
        OBJECT_ID(N''dbo.companies''),
        OBJECT_ID(N''dbo.inattend_tenants''),
        OBJECT_ID(N''dbo.setup_lock'')
      );
  END;

  IF @counter_rls_count > 0
    THROW 51000, ''Authoritative bootstrap setup state is blocked while RLS policies target bootstrap tables.'', 1;

  SELECT
    c.user_count,
    c.active_system_admin_count,
    CASE WHEN c.company_count > 0 THEN 1 ELSE 0 END AS has_companies,
    CASE WHEN c.tenant_count > 0 THEN 1 ELSE 0 END AS has_tenants,
    CASE WHEN c.setup_lock_count > 0 THEN 1 ELSE 0 END AS has_setup_lock,
    @counter_rls_count AS enabled_rls_policies,
    @source_rls_count AS source_rls_policies,
    @has_view_def AS has_view_definition
  FROM dbo.inattend_bootstrap_counters c
  WHERE c.id = 1;
END;');
GO
-- Sign all 5 triggers with a database-local certificate user using a one-time random passphrase,
-- then drop the private key immediately so nothing else can be signed with it.
DECLARE @certPw NVARCHAR(128) = CONVERT(NVARCHAR(128), CRYPT_GEN_RANDOM(32), 2) + N'!aZ9';
DECLARE @certSql NVARCHAR(MAX);
IF CERT_ID(N'inattend_bc_cert') IS NULL
BEGIN
  SET @certSql = N'CREATE CERTIFICATE inattend_bc_cert ENCRYPTION BY PASSWORD = N''' + @certPw + N''' WITH SUBJECT = N''inAttend bootstrap counter trigger signer'', EXPIRY_DATE = ''2099-12-31'';';
  EXEC(@certSql);
END;
IF DATABASE_PRINCIPAL_ID(N'inattend_bc_signer') IS NULL
  CREATE USER inattend_bc_signer FROM CERTIFICATE inattend_bc_cert;
GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::dbo.inattend_bootstrap_counters TO inattend_bc_signer;
GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::dbo.inattend_bootstrap_admin_state TO inattend_bc_signer;
IF EXISTS (SELECT 1 FROM sys.certificates WHERE name = N'inattend_bc_cert' AND pvt_key_encryption_type <> N'NA')
BEGIN
  SET @certSql = N'ADD SIGNATURE TO OBJECT::dbo.tr_inattend_companies_bc BY CERTIFICATE inattend_bc_cert WITH PASSWORD = N''' + @certPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.tr_inattend_tenants_bc BY CERTIFICATE inattend_bc_cert WITH PASSWORD = N''' + @certPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.tr_inattend_setup_lock_bc BY CERTIFICATE inattend_bc_cert WITH PASSWORD = N''' + @certPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.tr_inattend_users_bc BY CERTIFICATE inattend_bc_cert WITH PASSWORD = N''' + @certPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.tr_inattend_role_assignments_bc BY CERTIFICATE inattend_bc_cert WITH PASSWORD = N''' + @certPw + N'''; '
    + N'ALTER CERTIFICATE inattend_bc_cert REMOVE PRIVATE KEY;';
  EXEC(@certSql);
END;
GO
