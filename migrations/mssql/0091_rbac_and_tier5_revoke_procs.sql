-- Migration 0091: Zero-DELETE RBAC revocation procs (role_assignments, user_role_grants)
-- and Tier 5 cleanup procs (alert_deliveries, asset_events) (SQL Server).
-- Does NOT weaken DENY ... TO public in 0071, 0073, or 0080. Zero automatic GRANTs issued.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_revoke_role_assignment
  @user_id NVARCHAR(64),
  @company_id NVARCHAR(64),
  @role NVARCHAR(64) = NULL
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  DELETE FROM dbo.role_assignments
  WHERE user_id = @user_id
    AND company_id = @company_id
    AND (@role IS NULL OR role = @role);
  SELECT @@ROWCOUNT AS deleted_count;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_revoke_role_assignment FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_revoke_user_role_grant
  @user_id NVARCHAR(64),
  @company_id NVARCHAR(64),
  @role NVARCHAR(64) = NULL
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  DELETE FROM dbo.user_role_grants
  WHERE user_id = @user_id
    AND company_id = @company_id
    AND (@role IS NULL OR role = @role);
  SELECT @@ROWCOUNT AS deleted_count;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_revoke_user_role_grant FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_delete_alert_deliveries
  @channel_id NVARCHAR(64),
  @company_id NVARCHAR(64)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  DELETE FROM dbo.alert_deliveries
  WHERE channel_id = @channel_id AND company_id = @company_id;
  SELECT @@ROWCOUNT AS deleted_count;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_alert_deliveries FROM public;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_delete_asset_events
  @asset_id NVARCHAR(64),
  @company_id NVARCHAR(64)
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  DELETE FROM dbo.asset_events
  WHERE asset_id = @asset_id AND company_id = @company_id;
  SELECT @@ROWCOUNT AS deleted_count;
END;
GO
REVOKE EXECUTE ON OBJECT::dbo.inattend_delete_asset_events FROM public;
GO
