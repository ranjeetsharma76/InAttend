-- This lookup supplies metadata only. User and company authorization is enforced
-- by the application because the SQL login is shared by all companies.
CREATE PROCEDURE dbo.inattend_single_identity_tenant_lookup @company nvarchar(64)
AS
BEGIN
  SET NOCOUNT ON;
  IF @@TRANCOUNT=0 OR @company IS NULL OR LOWER(@company)<>LOWER(CONVERT(nvarchar(64),SESSION_CONTEXT(N'inattend.company_id')))
    THROW 51000,'A matching company transaction is required.',1;
  SELECT m.tenant_id FROM dbo.inattend_company_tenants m
    JOIN dbo.inattend_tenants t ON t.id=m.tenant_id
    WHERE m.company_id=@company AND t.status='Active';
END;
GO
