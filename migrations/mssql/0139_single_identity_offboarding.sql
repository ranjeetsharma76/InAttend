-- Narrow cleanup for an authenticated offboarding transaction. Application
-- permissions and company isolation remain the responsibility of the server.
CREATE PROCEDURE dbo.inattend_single_identity_offboard_cleanup
 @session_hash nvarchar(128), @actor nvarchar(64), @company nvarchar(64),
 @case_id nvarchar(64), @employee nvarchar(64), @target nvarchar(64), @clear_mappings bit
AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 OR @session_hash IS NULL OR @actor IS NULL OR @company IS NULL OR @case_id IS NULL OR @employee IS NULL OR @clear_mappings IS NULL OR SESSION_CONTEXT(N'inattend.company_id') IS NULL OR LOWER(@company)<>LOWER(CONVERT(nvarchar(64),SESSION_CONTEXT(N'inattend.company_id')))
  THROW 51000,'Invalid scoped offboarding operation.',1;
 DECLARE @locked nvarchar(64);
 SELECT @locked=id FROM dbo.companies WITH (UPDLOCK,HOLDLOCK) WHERE id=@company;
 IF @locked IS NULL THROW 51000,'Company not found.',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.sessions s WITH (UPDLOCK,HOLDLOCK) JOIN dbo.users u ON u.id=s.user_id AND u.company_id=s.company_id WHERE s.token_hash=@session_hash AND s.user_id=@actor AND s.expires_at>CONVERT(nvarchar(27),SYSUTCDATETIME(),126)+N'Z' AND COALESCE(u.status,N'Active')=N'Active')
  THROW 51000,'Active session required.',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.role_assignments WITH (UPDLOCK,HOLDLOCK) WHERE company_id=@company AND user_id=@actor AND role IN (N'hr_admin',N'system_admin') AND site_id IS NULL)
  THROW 51000,'Offboarding permission required.',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.offboarding_cases WITH (UPDLOCK,HOLDLOCK) WHERE id=@case_id AND company_id=@company AND employee_id=@employee AND status NOT IN (N'Completed',N'Cancelled'))
  THROW 51000,'Active offboarding case required.',1;
 IF @target IS NOT NULL BEGIN
  IF @target=@actor OR NOT EXISTS(SELECT 1 FROM dbo.employee_accounts WHERE company_id=@company AND employee_id=@employee AND user_id=@target)
   THROW 51000,'Invalid offboarding account.',1;
  IF NOT EXISTS(SELECT 1 FROM dbo.users WHERE id=@target AND company_id=@company AND status=N'Disabled')
   THROW 51000,'The account must be disabled before revocation.',1;
  IF EXISTS(SELECT 1 FROM dbo.role_assignments WHERE company_id=@company AND user_id=@target AND role=N'system_admin' AND site_id IS NULL) BEGIN
   IF NOT EXISTS(SELECT 1 FROM dbo.role_assignments WHERE company_id=@company AND user_id=@actor AND role=N'system_admin' AND site_id IS NULL)
    THROW 51000,'System administrator permission required.',1;
   IF NOT EXISTS(SELECT 1 FROM dbo.role_assignments r JOIN dbo.users u ON u.id=r.user_id WHERE r.company_id=@company AND r.role=N'system_admin' AND r.site_id IS NULL AND r.user_id<>@target AND COALESCE(u.status,N'Active')=N'Active')
    THROW 51000,'At least one active System Administrator must remain.',1;
  END;
  DELETE FROM dbo.role_assignments WHERE user_id=@target AND company_id=@company;
  DELETE FROM dbo.user_role_grants WHERE user_id=@target AND company_id=@company;
 END;
 IF @clear_mappings=1 DELETE FROM dbo.device_employee_mappings WHERE employee_id=@employee AND company_id=@company;
END;
GO
