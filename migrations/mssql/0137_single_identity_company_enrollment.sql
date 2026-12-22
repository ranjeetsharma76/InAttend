-- Application-authorized enrollment for the shared SQL identity. The caller
-- supplies an authenticated actor; this procedure does not authenticate users.
CREATE PROCEDURE dbo.inattend_single_identity_enroll_company
 @tenant nvarchar(64), @source_company nvarchar(64), @new_company nvarchar(64), @actor nvarchar(64)
AS
BEGIN
 SET NOCOUNT ON;
 IF @@TRANCOUNT=0 OR @tenant IS NULL OR @source_company IS NULL OR @new_company IS NULL OR @actor IS NULL
   OR LOWER(@source_company)<>LOWER(CONVERT(nvarchar(64),SESSION_CONTEXT(N'inattend.company_id')))
   THROW 51000,'A matching company transaction is required.',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_tenants m JOIN dbo.inattend_tenants t ON t.id=m.tenant_id WHERE m.company_id=@source_company AND m.tenant_id=@tenant AND t.status=N'Active')
   THROW 51000,'Active organization membership is required.',1;
 IF NOT EXISTS(SELECT 1 FROM dbo.companies WHERE id=@new_company)
   OR EXISTS(SELECT 1 FROM dbo.inattend_company_tenants WHERE company_id=@new_company)
   THROW 51000,'The new company cannot be enrolled.',1;
 INSERT INTO dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at)
 VALUES(@new_company,@tenant,@actor,CONVERT(nvarchar(27),SYSUTCDATETIME(),126)+N'Z');
END;
GO
