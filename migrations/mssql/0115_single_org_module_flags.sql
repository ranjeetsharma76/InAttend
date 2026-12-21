-- Additive staging table. Existing flags are deliberately not copied or replaced.
IF OBJECT_ID(N'dbo.inattend_single_org_module_flags') IS NOT NULL OR EXISTS(SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'dbo.inattend_company_tenants') AND name=N'ux_inattend_company_tenant_pair')
 THROW 51000,'Single-organization flag objects already exist; inspect before migration.',1;
CREATE UNIQUE INDEX ux_inattend_company_tenant_pair ON dbo.inattend_company_tenants(company_id,tenant_id);
CREATE TABLE dbo.inattend_single_org_module_flags (
 id NVARCHAR(160) NOT NULL PRIMARY KEY,
 tenant_id NVARCHAR(64) NOT NULL REFERENCES dbo.inattend_tenants(id),
 company_id NVARCHAR(64) NULL,
 module_key NVARCHAR(64) NOT NULL,
 is_entitled INT NOT NULL DEFAULT 1,
 is_enabled INT NOT NULL DEFAULT 1,
 mode_code NVARCHAR(32) NULL,
 effective_from NVARCHAR(10) NULL,
 disabled_reason NVARCHAR(MAX) NULL,
 row_version INT NOT NULL DEFAULT 1,
 updated_by NVARCHAR(64) NULL,
 updated_at NVARCHAR(40) NOT NULL,
 CONSTRAINT fk_single_org_flag_company_tenant FOREIGN KEY(company_id,tenant_id) REFERENCES dbo.inattend_company_tenants(company_id,tenant_id)
);
CREATE UNIQUE INDEX ux_single_org_flag_default ON dbo.inattend_single_org_module_flags(tenant_id,module_key) WHERE company_id IS NULL;
CREATE UNIQUE INDEX ux_single_org_flag_company ON dbo.inattend_single_org_module_flags(tenant_id,company_id,module_key) WHERE company_id IS NOT NULL;
GO
