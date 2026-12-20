-- Migration 0092: Convert the 7 runtime zero-DELETE procs on RLS-protected tables from
-- WITH EXECUTE AS OWNER (which changes USER_NAME() to dbo and fails 0071 RLS predicates!)
-- to EXECUTE AS CALLER digitally signed by a login-less certificate user (inattend_zdel_signer).
-- Uses a one-time random passphrase (no database master key required) and drops the private key
-- immediately after signing; idempotent replay guard preserves signatures.
-- Does NOT weaken DENY ... TO public in 0071, 0073, or 0080. Zero automatic runtime GRANTs issued.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
IF NOT EXISTS (SELECT 1 FROM sys.certificates WHERE name = N'inattend_zdel_cert' AND pvt_key_encryption_type = N'NA')
BEGIN
  DECLARE @zPw NVARCHAR(128) = CONVERT(NVARCHAR(128), CRYPT_GEN_RANDOM(32), 2) + N'!aZ9';
  DECLARE @zSql NVARCHAR(MAX);

  IF CERT_ID(N'inattend_zdel_cert') IS NULL
  BEGIN
    SET @zSql = N'CREATE CERTIFICATE inattend_zdel_cert ENCRYPTION BY PASSWORD = N''' + @zPw + N''' WITH SUBJECT = N''inAttend RLS-safe zero-DELETE procedure signer'', EXPIRY_DATE = ''2099-12-31'';';
    EXEC(@zSql);
  END;

  IF DATABASE_PRINCIPAL_ID(N'inattend_zdel_signer') IS NULL
    CREATE USER inattend_zdel_signer FROM CERTIFICATE inattend_zdel_cert;

  GRANT SELECT, DELETE ON OBJECT::dbo.device_credentials TO [inattend_zdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.password_reset_tokens TO [inattend_zdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.user_mfa TO [inattend_zdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.role_assignments TO [inattend_zdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.user_role_grants TO [inattend_zdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.alert_deliveries TO [inattend_zdel_signer];
  GRANT SELECT, DELETE ON OBJECT::dbo.asset_events TO [inattend_zdel_signer];

  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_revoke_device_credential
    @device_id NVARCHAR(64), @company_id NVARCHAR(64)
    AS BEGIN SET NOCOUNT ON;
      DELETE FROM dbo.device_credentials WHERE device_id = @device_id AND company_id = @company_id;
      SELECT @@ROWCOUNT AS deleted_count;
    END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_invalidate_password_resets
    @user_id NVARCHAR(64), @company_id NVARCHAR(64), @unused_only BIT = 1
    AS BEGIN SET NOCOUNT ON;
      DELETE FROM dbo.password_reset_tokens WHERE user_id = @user_id AND company_id = @company_id AND (@unused_only = 0 OR used_at IS NULL);
      SELECT @@ROWCOUNT AS deleted_count;
    END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_user_mfa
    @user_id NVARCHAR(64), @company_id NVARCHAR(64)
    AS BEGIN SET NOCOUNT ON;
      DELETE FROM dbo.user_mfa WHERE user_id = @user_id AND company_id = @company_id;
      SELECT @@ROWCOUNT AS deleted_count;
    END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_revoke_role_assignment
    @user_id NVARCHAR(64), @company_id NVARCHAR(64), @role NVARCHAR(64) = NULL
    AS BEGIN SET NOCOUNT ON;
      DELETE FROM dbo.role_assignments WHERE user_id = @user_id AND company_id = @company_id AND (@role IS NULL OR role = @role);
      SELECT @@ROWCOUNT AS deleted_count;
    END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_revoke_user_role_grant
    @user_id NVARCHAR(64), @company_id NVARCHAR(64), @role NVARCHAR(64) = NULL
    AS BEGIN SET NOCOUNT ON;
      DELETE FROM dbo.user_role_grants WHERE user_id = @user_id AND company_id = @company_id AND (@role IS NULL OR role = @role);
      SELECT @@ROWCOUNT AS deleted_count;
    END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_alert_deliveries
    @channel_id NVARCHAR(64), @company_id NVARCHAR(64)
    AS BEGIN SET NOCOUNT ON;
      DELETE FROM dbo.alert_deliveries WHERE channel_id = @channel_id AND company_id = @company_id;
      SELECT @@ROWCOUNT AS deleted_count;
    END;');
  EXEC(N'CREATE OR ALTER PROCEDURE dbo.inattend_delete_asset_events
    @asset_id NVARCHAR(64), @company_id NVARCHAR(64)
    AS BEGIN SET NOCOUNT ON;
      DELETE FROM dbo.asset_events WHERE asset_id = @asset_id AND company_id = @company_id;
      SELECT @@ROWCOUNT AS deleted_count;
    END;');

  REVOKE EXECUTE ON OBJECT::dbo.inattend_revoke_device_credential FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_invalidate_password_resets FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_user_mfa FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_revoke_role_assignment FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_revoke_user_role_grant FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_alert_deliveries FROM public;
  REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_asset_events FROM public;

  SET @zSql =
      N'ADD SIGNATURE TO OBJECT::dbo.inattend_revoke_device_credential BY CERTIFICATE inattend_zdel_cert WITH PASSWORD = N''' + @zPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_invalidate_password_resets BY CERTIFICATE inattend_zdel_cert WITH PASSWORD = N''' + @zPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_user_mfa BY CERTIFICATE inattend_zdel_cert WITH PASSWORD = N''' + @zPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_revoke_role_assignment BY CERTIFICATE inattend_zdel_cert WITH PASSWORD = N''' + @zPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_revoke_user_role_grant BY CERTIFICATE inattend_zdel_cert WITH PASSWORD = N''' + @zPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_alert_deliveries BY CERTIFICATE inattend_zdel_cert WITH PASSWORD = N''' + @zPw + N'''; '
    + N'ADD SIGNATURE TO OBJECT::dbo.inattend_delete_asset_events BY CERTIFICATE inattend_zdel_cert WITH PASSWORD = N''' + @zPw + N'''; '
    + N'ALTER CERTIFICATE inattend_zdel_cert REMOVE PRIVATE KEY;';
  EXEC(@zSql);
END;
GO
