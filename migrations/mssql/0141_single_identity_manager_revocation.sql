-- Allow small application/database clock skew while never pruning a session
-- that is still active according to SQL Server's clock.
CREATE OR ALTER PROCEDURE dbo.inattend_single_identity_prune_sessions @company nvarchar(64), @cutoff nvarchar(40)
AS
BEGIN
 SET NOCOUNT ON;
 DECLARE @at datetimeoffset=TRY_CONVERT(datetimeoffset,@cutoff,127),@db_now datetime2(7)=SYSUTCDATETIME();
 IF @@TRANCOUNT=0 OR @company IS NULL OR SESSION_CONTEXT(N'inattend.company_id') IS NULL OR LOWER(@company)<>LOWER(CONVERT(nvarchar(64),SESSION_CONTEXT(N'inattend.company_id'))) OR @at IS NULL OR @at>DATEADD(second,5,@db_now)
  THROW 51000,'Invalid scoped session cleanup.',1;
 IF @at>@db_now SET @cutoff=CONVERT(nvarchar(27),@db_now,126)+N'Z';
 DELETE TOP (500) FROM dbo.sessions WHERE company_id=@company AND expires_at<=@cutoff;
 SELECT @@ROWCOUNT AS pruned;
END;
GO
-- Remove a manager's company role through a session-bound procedure without a
-- direct runtime DELETE grant. The application authorizes the HTTP operation.
CREATE PROCEDURE dbo.inattend_single_identity_revoke_manager
 @session_hash nvarchar(128), @actor nvarchar(64), @company nvarchar(64), @target nvarchar(64)
AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 OR @session_hash IS NULL OR @actor IS NULL OR @company IS NULL OR @target IS NULL OR SESSION_CONTEXT(N'inattend.company_id') IS NULL OR LOWER(@company)<>LOWER(CONVERT(nvarchar(64),SESSION_CONTEXT(N'inattend.company_id')))
  THROW 51000,'Invalid scoped manager revocation.',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.sessions s WITH (UPDLOCK,HOLDLOCK) JOIN dbo.users u ON u.id=s.user_id AND u.company_id=s.company_id WHERE s.token_hash=@session_hash AND s.user_id=@actor AND s.expires_at>CONVERT(nvarchar(27),SYSUTCDATETIME(),126)+N'Z' AND COALESCE(u.status,N'Active')=N'Active')
  THROW 51000,'Active session required.',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.role_assignments WITH (UPDLOCK,HOLDLOCK) WHERE user_id=@actor AND company_id=@company AND role=N'hr_admin' AND site_id IS NULL)
  THROW 51000,'Company HR administrator permission required.',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.users WHERE id=@target AND company_id=@company)
  THROW 51000,'Account not found.',1;
 DELETE FROM dbo.user_role_grants WHERE user_id=@target AND company_id=@company AND role=N'manager';
 DELETE FROM dbo.role_assignments WHERE user_id=@target AND company_id=@company AND role=N'manager';
END;
GO
