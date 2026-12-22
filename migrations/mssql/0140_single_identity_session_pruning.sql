-- Housekeeping only: remove a bounded batch of already expired sessions in the
-- application-verified company context. No runtime DELETE grant is needed.
CREATE PROCEDURE dbo.inattend_single_identity_prune_sessions @company nvarchar(64), @cutoff nvarchar(40)
AS
BEGIN
 SET NOCOUNT ON;
 DECLARE @at datetimeoffset=TRY_CONVERT(datetimeoffset,@cutoff,127);
 IF @@TRANCOUNT=0 OR @company IS NULL OR SESSION_CONTEXT(N'inattend.company_id') IS NULL OR LOWER(@company)<>LOWER(CONVERT(nvarchar(64),SESSION_CONTEXT(N'inattend.company_id'))) OR @at IS NULL OR @at>SYSUTCDATETIME()
  THROW 51000,'Invalid scoped session cleanup.',1;
 DELETE TOP (500) FROM dbo.sessions WHERE company_id=@company AND expires_at<=@cutoff;
 SELECT @@ROWCOUNT AS pruned;
END;
GO
