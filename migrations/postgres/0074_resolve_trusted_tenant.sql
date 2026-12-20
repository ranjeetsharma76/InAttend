-- Staged resolver; access is granted explicitly to approved company principals.
CREATE FUNCTION public.inattend_resolved_tenant()
RETURNS varchar LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.tenant_id FROM public.inattend_company_principal_grants g
  JOIN public.inattend_company_tenants m ON m.company_id=g.company_id
  JOIN public.inattend_tenants t ON t.id=m.tenant_id
  WHERE g.principal_name=session_user AND g.company_id=NULLIF(current_setting('inattend.company_id',true),'')
    AND t.status='Active'
$$;
-- @batch
REVOKE ALL ON FUNCTION public.inattend_resolved_tenant() FROM PUBLIC;
