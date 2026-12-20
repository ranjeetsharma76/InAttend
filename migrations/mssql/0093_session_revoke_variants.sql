-- Migration 0093: Complete zero-DELETE session lifecycle variants (SQL Server).
-- Eliminates every remaining raw DELETE FROM sessions in server/ (admin revoke by session_id,
-- revoke-other-devices, admin/self password reset & change, maintenance prune).
-- sessions is outside RLS and users is Policy 3 BLOCK-only, so WITH EXECUTE AS OWNER works
-- cleanly under all 3 generated RLS policies. Zero automatic GRANTs issued.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_revoke_session_by_id
  @session_id NVARCHAR(64),
  @company_id NVARCHAR(64),
  @user_id NVARCHAR(64) = NULL
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  DELETE s FROM dbo.sessions s
  JOIN dbo.users u ON u.id = s.user_id
  WHERE s.session_id = @session_id
    AND u.company_id = @company_id
    AND (@user_id IS NULL OR s.user_id = @user_id);
  SELECT @@ROWCOUNT AS deleted_count;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_revoke_session_by_id FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_revoke_other_sessions
  @user_id NVARCHAR(64),
  @company_id NVARCHAR(64),
  @keep_token_hash NVARCHAR(128)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  DELETE s FROM dbo.sessions s
  JOIN dbo.users u ON u.id = s.user_id
  WHERE s.user_id = @user_id
    AND u.company_id = @company_id
    AND s.token_hash <> @keep_token_hash;
  SELECT @@ROWCOUNT AS deleted_count;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_revoke_other_sessions FROM public;
GO
