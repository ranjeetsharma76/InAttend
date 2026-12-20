-- Migration 0088: Narrow EXECUTE AS OWNER session revocation & pruning procedures (SQL Server).
-- Enables logout, disabled-account revocation, and expired-session pruning under zero-DELETE runtime grants.
-- No automatic GRANT is issued; operators grant EXECUTE only to the intended runtime/maintenance principal.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_revoke_session
  @token_hash NVARCHAR(128),
  @user_id NVARCHAR(64)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  DELETE FROM dbo.sessions WHERE token_hash = @token_hash AND user_id = @user_id;
  SELECT @@ROWCOUNT AS deleted_count;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_revoke_session FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_revoke_user_sessions
  @user_id NVARCHAR(64),
  @company_id NVARCHAR(64)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  DELETE s FROM dbo.sessions s
  JOIN dbo.users u ON u.id = s.user_id
  WHERE s.user_id = @user_id AND u.company_id = @company_id;
  SELECT @@ROWCOUNT AS deleted_count;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_revoke_user_sessions FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_prune_expired_sessions
  @cutoff NVARCHAR(40),
  @company_id NVARCHAR(64)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  DELETE s FROM dbo.sessions s
  JOIN dbo.users u ON u.id = s.user_id
  WHERE s.expires_at <= @cutoff AND u.company_id = @company_id;
  SELECT @@ROWCOUNT AS deleted_count;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_prune_expired_sessions FROM public;
GO
