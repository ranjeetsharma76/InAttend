-- Migration 0090: Complete Tier 1 zero-DELETE auth cleanup (password_reset_tokens, user_mfa)
-- and remaining pre-auth discovery procedures (reset, device, recoveryUsername, recoveryEmail).
-- Does NOT weaken DENY ... TO public in 0071, 0073, or 0080. Zero automatic GRANTs issued.
-- NOTE: In SQL Server, WITH EXECUTE AS OWNER does NOT bypass enabled FILTER PREDICATE RLS;
-- tables read pre-auth (users, role_assignments, password_reset_tokens, device_credentials,
-- employees, employee_accounts) must remain outside FILTER RLS or use an Option-A projection.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_invalidate_password_resets
  @user_id NVARCHAR(64),
  @company_id NVARCHAR(64),
  @unused_only BIT = 1
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  DELETE FROM dbo.password_reset_tokens
  WHERE user_id = @user_id
    AND company_id = @company_id
    AND (@unused_only = 0 OR used_at IS NULL);
  SELECT @@ROWCOUNT AS deleted_count;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_invalidate_password_resets FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_delete_user_mfa
  @user_id NVARCHAR(64),
  @company_id NVARCHAR(64)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  DELETE FROM dbo.user_mfa
  WHERE user_id = @user_id AND company_id = @company_id;
  SELECT @@ROWCOUNT AS deleted_count;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_user_mfa FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_discover_reset
  @token_hash NVARCHAR(128)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  SELECT TOP (1) id, company_id, user_id
  FROM dbo.password_reset_tokens
  WHERE token_hash = @token_hash;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_discover_reset FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_discover_device
  @token_hash NVARCHAR(128)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  SELECT device_id, company_id
  FROM dbo.device_credentials
  WHERE token_hash = @token_hash;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_discover_device FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_discover_recovery_username
  @username NVARCHAR(160)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  SELECT id, company_id
  FROM dbo.users
  WHERE LOWER(username) = LOWER(@username)
    AND COALESCE(status, N'Active') = N'Active';
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_discover_recovery_username FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_discover_recovery_email
  @email NVARCHAR(190)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  SELECT TOP (1) u.id, u.company_id
  FROM dbo.users u
  JOIN dbo.employee_accounts ea ON ea.user_id = u.id AND ea.company_id = u.company_id
  JOIN dbo.employees e ON e.id = ea.employee_id AND e.company_id = ea.company_id
  WHERE LOWER(e.email) = LOWER(@email)
    AND COALESCE(u.status, N'Active') = N'Active';
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_discover_recovery_email FROM public;
GO
