-- Additive staging table; no existing flags are copied or redirected.
CREATE UNIQUE INDEX uq_company_tenant_membership ON public.inattend_company_tenants(company_id,tenant_id);
-- @batch
CREATE TABLE public.tenant_module_flags_v2 (
 id varchar(128) PRIMARY KEY,
 tenant_id varchar(64) NOT NULL REFERENCES public.inattend_tenants(id),
 company_id varchar(64), module_key varchar(64) NOT NULL,
 is_entitled integer NOT NULL DEFAULT 1, is_enabled integer NOT NULL DEFAULT 1,
 mode_code varchar(32), effective_from varchar(10), disabled_reason text,
 row_version integer NOT NULL DEFAULT 1, updated_by varchar(64), updated_at varchar(40) NOT NULL,
 CONSTRAINT fk_tmf_v2_membership FOREIGN KEY(company_id,tenant_id)
  REFERENCES public.inattend_company_tenants(company_id,tenant_id)
);
-- @batch
CREATE UNIQUE INDEX uq_tmf_v2_default ON public.tenant_module_flags_v2(tenant_id,module_key) WHERE company_id IS NULL;
-- @batch
CREATE UNIQUE INDEX uq_tmf_v2_company ON public.tenant_module_flags_v2(tenant_id,company_id,module_key) WHERE company_id IS NOT NULL;
-- @batch
CREATE INDEX idx_tmf_v2_lookup ON public.tenant_module_flags_v2(tenant_id,company_id,is_enabled);
