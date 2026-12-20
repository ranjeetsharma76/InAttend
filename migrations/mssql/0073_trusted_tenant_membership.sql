-- Staged only: existing tenants and memberships require operator reconciliation.
CREATE TABLE dbo.inattend_tenants (
  id NVARCHAR(64) NOT NULL PRIMARY KEY,
  name NVARCHAR(160) NOT NULL,
  status NVARCHAR(16) NOT NULL CHECK (status IN ('Active','Suspended')),
  created_at NVARCHAR(40) NOT NULL
);
GO
CREATE TABLE dbo.inattend_company_tenants (
  company_id NVARCHAR(64) NOT NULL PRIMARY KEY REFERENCES dbo.companies(id),
  tenant_id NVARCHAR(64) NOT NULL REFERENCES dbo.inattend_tenants(id),
  approved_by NVARCHAR(128) NOT NULL,
  approved_at NVARCHAR(40) NOT NULL
);
GO
DENY SELECT,INSERT,UPDATE,DELETE ON dbo.inattend_tenants TO public;
DENY SELECT,INSERT,UPDATE,DELETE ON dbo.inattend_company_tenants TO public;
GO
CREATE FUNCTION dbo.inattend_tenant_scope_authorized(@tenant NVARCHAR(64))
RETURNS TABLE WITH SCHEMABINDING AS RETURN
  SELECT 1 AS permitted FROM dbo.inattend_company_principal_grants AS g
  JOIN dbo.inattend_company_tenants AS m ON m.company_id=g.company_id
  JOIN dbo.inattend_tenants AS t ON t.id=m.tenant_id
  WHERE g.principal_name=USER_NAME()
    AND g.company_id=CONVERT(NVARCHAR(64),SESSION_CONTEXT(N'inattend.company_id'))
    AND m.tenant_id=@tenant AND t.status='Active';
GO
