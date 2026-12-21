-- Staged, additive identity boundary. No application or runtime grants are issued.
-- One dedicated database principal maps to one person, company and tenant.
IF OBJECT_ID(N'dbo.inattend_org_admin_principals') IS NOT NULL OR OBJECT_ID(N'dbo.inattend_org_admin_authorized') IS NOT NULL
 THROW 51000,'Organization principal objects already exist; inspect before migration.',1;
CREATE TABLE dbo.inattend_org_admin_principals (
 principal_name NVARCHAR(128) NOT NULL PRIMARY KEY,
 tenant_id NVARCHAR(64) NOT NULL,
 company_id NVARCHAR(64) NOT NULL,
 user_id NVARCHAR(64) NOT NULL,
 is_active INT NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
 row_version INT NOT NULL DEFAULT 1 CHECK (row_version > 0),
 granted_by NVARCHAR(64) NOT NULL,
 granted_at NVARCHAR(40) NOT NULL,
 CONSTRAINT fk_org_admin_company_tenant FOREIGN KEY (company_id,tenant_id) REFERENCES dbo.inattend_company_tenants(company_id,tenant_id),
 CONSTRAINT fk_org_admin_user FOREIGN KEY (user_id) REFERENCES dbo.users(id)
);
DENY SELECT,INSERT,UPDATE,DELETE ON dbo.inattend_org_admin_principals TO public;
GO
CREATE FUNCTION dbo.inattend_org_admin_authorized(@tenant_id NVARCHAR(64), @user_id NVARCHAR(64))
RETURNS TABLE WITH SCHEMABINDING AS RETURN
 SELECT 1 AS permitted
 FROM dbo.inattend_org_admin_principals AS a
 JOIN dbo.inattend_company_principal_grants AS g ON g.principal_name=a.principal_name AND g.company_id=a.company_id
 JOIN dbo.inattend_company_tenants AS m ON m.company_id=a.company_id AND m.tenant_id=a.tenant_id
 JOIN dbo.inattend_tenants AS t ON t.id=m.tenant_id
 JOIN dbo.users AS u ON u.id=a.user_id AND u.company_id=a.company_id
 WHERE a.principal_name=USER_NAME() AND a.tenant_id=@tenant_id AND a.user_id=@user_id
   AND a.company_id=CONVERT(NVARCHAR(64),SESSION_CONTEXT(N'inattend.company_id'))
   AND a.is_active=1 AND t.status=N'Active' AND COALESCE(u.status,N'Active')=N'Active';
GO
REVOKE SELECT ON OBJECT::dbo.inattend_org_admin_authorized FROM public;
GO
