-- Fail closed if a caller omits the session company context. Existing grants
-- on these procedures are preserved by CREATE OR ALTER.
CREATE OR ALTER PROCEDURE dbo.inattend_single_identity_tenant_lookup @company nvarchar(64)
AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 OR @company IS NULL OR SESSION_CONTEXT(N'inattend.company_id') IS NULL OR LOWER(@company)<>LOWER(CONVERT(nvarchar(64),SESSION_CONTEXT(N'inattend.company_id')))
  THROW 51000,'A matching company transaction is required.',1;
 SELECT m.tenant_id FROM dbo.inattend_company_tenants m JOIN dbo.inattend_tenants t ON t.id=m.tenant_id WHERE m.company_id=@company AND t.status='Active';
END;
GO
CREATE OR ALTER PROCEDURE dbo.inattend_single_identity_enroll_company
 @tenant nvarchar(64), @source_company nvarchar(64), @new_company nvarchar(64), @actor nvarchar(64)
AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 OR @tenant IS NULL OR @source_company IS NULL OR @new_company IS NULL OR @actor IS NULL OR SESSION_CONTEXT(N'inattend.company_id') IS NULL OR LOWER(@source_company)<>LOWER(CONVERT(nvarchar(64),SESSION_CONTEXT(N'inattend.company_id')))
  THROW 51000,'A matching company transaction is required.',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_tenants m JOIN dbo.inattend_tenants t ON t.id=m.tenant_id WHERE m.company_id=@source_company AND m.tenant_id=@tenant AND t.status=N'Active')
  THROW 51000,'Active organization membership is required.',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.companies WHERE id=@new_company) OR EXISTS(SELECT 1 FROM dbo.inattend_company_tenants WHERE company_id=@new_company)
  THROW 51000,'The new company cannot be enrolled.',1;
 INSERT INTO dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(@new_company,@tenant,@actor,CONVERT(nvarchar(27),SYSUTCDATETIME(),126)+N'Z');
END;
GO
-- Shared-login role removal. The runtime receives EXECUTE, never direct DELETE.
CREATE PROCEDURE dbo.inattend_single_identity_revoke_role
 @session_hash nvarchar(128), @actor nvarchar(64), @company nvarchar(64), @target nvarchar(64), @role nvarchar(32)
AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 OR @session_hash IS NULL OR @actor IS NULL OR @company IS NULL OR @target IS NULL OR @role IS NULL OR @role NOT IN (N'hr_admin',N'attendance_admin',N'system_admin') OR SESSION_CONTEXT(N'inattend.company_id') IS NULL OR LOWER(@company)<>LOWER(CONVERT(nvarchar(64),SESSION_CONTEXT(N'inattend.company_id')))
  THROW 51000,'Invalid scoped role revocation.',1;
 DECLARE @locked nvarchar(64);
 SELECT @locked=id FROM dbo.companies WITH (UPDLOCK,HOLDLOCK) WHERE id=@company;
 IF @locked IS NULL THROW 51000,'Company not found.',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.sessions s WITH (UPDLOCK,HOLDLOCK) JOIN dbo.users u ON u.id=s.user_id AND u.company_id=s.company_id WHERE s.token_hash=@session_hash AND s.user_id=@actor AND s.expires_at>CONVERT(nvarchar(27),SYSUTCDATETIME(),126)+N'Z' AND COALESCE(u.status,N'Active')=N'Active')
  THROW 51000,'Active session required.',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.role_assignments WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND user_id=@actor AND role=N'system_admin' AND site_id IS NULL)
  OR NOT EXISTS(SELECT 1 FROM dbo.role_assignments WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND user_id=@actor AND role=@role AND site_id IS NULL)
  THROW 51000,'Company administrator permission required.',1;
 IF @role=N'system_admin' AND NOT EXISTS(SELECT 1 FROM dbo.role_assignments WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND role=N'system_admin' AND user_id<>@target AND site_id IS NULL)
  THROW 51000,'At least one System Administrator must remain.',1;
 DELETE FROM dbo.role_assignments WHERE company_id=@company AND user_id=@target AND role=@role;
END;
GO
