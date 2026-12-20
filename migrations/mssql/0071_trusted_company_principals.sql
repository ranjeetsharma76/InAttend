-- Staged foundation only. No policy or runtime grants are activated here.
CREATE TABLE dbo.inattend_company_principal_grants (
  principal_name NVARCHAR(128) NOT NULL PRIMARY KEY,
  company_id NVARCHAR(64) NOT NULL REFERENCES dbo.companies(id)
);
GO
CREATE FUNCTION dbo.inattend_company_scope_authorized(@company_id NVARCHAR(64))
RETURNS TABLE WITH SCHEMABINDING AS RETURN
  SELECT 1 AS permitted FROM dbo.inattend_company_principal_grants AS g
  WHERE g.principal_name = USER_NAME() AND g.company_id = @company_id
    AND @company_id = CONVERT(NVARCHAR(64), SESSION_CONTEXT(N'inattend.company_id'));
GO
DENY SELECT, INSERT, UPDATE, DELETE ON dbo.inattend_company_principal_grants TO public;
