-- Read-only scheduler discovery. Grant EXECUTE only to the dedicated bootstrap role.
CREATE FUNCTION public.inattend_sftp_tenant_members(p_tenant varchar, p_connection varchar)
RETURNS TABLE(company_id varchar) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog AS $$
 SELECT m.company_id FROM public.inattend_company_tenants m
 JOIN public.inattend_tenants t ON t.id=m.tenant_id
 WHERE m.tenant_id=p_tenant AND t.status='Active' AND EXISTS (
  SELECT 1 FROM public.integration_connections c WHERE c.id=p_connection AND c.tenant_id=p_tenant
   AND c.company_id IS NULL AND CAST(c.is_enabled AS text) IN ('1','true','t') AND c.transport='SFTP' AND c.direction IN ('INBOUND','BIDIRECTIONAL')
 )
$$;
-- @batch
REVOKE ALL ON FUNCTION public.inattend_sftp_tenant_members(varchar,varchar) FROM PUBLIC;
