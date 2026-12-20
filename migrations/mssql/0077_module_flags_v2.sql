-- Additive staging table; no existing flags are copied or redirected.
CREATE UNIQUE INDEX uq_company_tenant_membership ON dbo.inattend_company_tenants(company_id,tenant_id);
GO
CREATE TABLE dbo.tenant_module_flags_v2 (
 id NVARCHAR(128) NOT NULL PRIMARY KEY,
 tenant_id NVARCHAR(64) NOT NULL REFERENCES dbo.inattend_tenants(id),
 company_id NVARCHAR(64) NULL, module_key NVARCHAR(64) NOT NULL,
 is_entitled INT NOT NULL DEFAULT 1, is_enabled INT NOT NULL DEFAULT 1,
 mode_code NVARCHAR(32) NULL, effective_from NVARCHAR(10) NULL, disabled_reason NVARCHAR(MAX) NULL,
 row_version INT NOT NULL DEFAULT 1, updated_by NVARCHAR(64) NULL, updated_at NVARCHAR(40) NOT NULL,
 CONSTRAINT fk_tmf_v2_membership FOREIGN KEY(company_id,tenant_id)
  REFERENCES dbo.inattend_company_tenants(company_id,tenant_id)
);
GO
CREATE UNIQUE INDEX uq_tmf_v2_default ON dbo.tenant_module_flags_v2(tenant_id,module_key) WHERE company_id IS NULL;
GO
CREATE UNIQUE INDEX uq_tmf_v2_company ON dbo.tenant_module_flags_v2(tenant_id,company_id,module_key) WHERE company_id IS NOT NULL;
GO
CREATE INDEX idx_tmf_v2_lookup ON dbo.tenant_module_flags_v2(tenant_id,company_id,is_enabled);
GO
