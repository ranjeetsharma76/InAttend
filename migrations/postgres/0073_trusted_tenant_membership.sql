-- Staged only: existing tenants and memberships require operator reconciliation.
CREATE TABLE public.inattend_tenants (
  id varchar(64) PRIMARY KEY,
  name varchar(160) NOT NULL,
  status varchar(16) NOT NULL CHECK (status IN ('Active','Suspended')),
  created_at varchar(40) NOT NULL
);
-- @batch
CREATE TABLE public.inattend_company_tenants (
  company_id varchar(64) PRIMARY KEY REFERENCES public.companies(id),
  tenant_id varchar(64) NOT NULL REFERENCES public.inattend_tenants(id),
  approved_by varchar(128) NOT NULL,
  approved_at varchar(40) NOT NULL
);
-- @batch
REVOKE ALL ON TABLE public.inattend_tenants, public.inattend_company_tenants FROM PUBLIC;
-- @batch
CREATE FUNCTION public.inattend_tenant_scope_authorized(p_tenant varchar)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.inattend_company_principal_grants g
    JOIN public.inattend_company_tenants m ON m.company_id=g.company_id
    JOIN public.inattend_tenants t ON t.id=m.tenant_id
    WHERE g.principal_name=session_user AND g.company_id=NULLIF(current_setting('inattend.company_id',true),'')
      AND m.tenant_id=p_tenant AND t.status='Active'
  )
$$;
-- @batch
REVOKE ALL ON FUNCTION public.inattend_tenant_scope_authorized(varchar) FROM PUBLIC;
