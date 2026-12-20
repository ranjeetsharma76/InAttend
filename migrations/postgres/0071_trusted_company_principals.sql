-- Staged foundation only. An administrator assigns one company per login.
-- No policy is enabled and no runtime role receives access in this migration.
CREATE TABLE public.inattend_company_principal_grants (
  principal_name varchar(128) PRIMARY KEY,
  company_id varchar(64) NOT NULL REFERENCES public.companies(id)
);
-- @batch
REVOKE ALL ON TABLE public.inattend_company_principal_grants FROM PUBLIC;
-- @batch
CREATE FUNCTION public.inattend_company_scope_authorized(p_company varchar)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT p_company = NULLIF(current_setting('inattend.company_id', true), '')
    AND EXISTS (SELECT 1 FROM public.inattend_company_principal_grants g
                WHERE g.principal_name = session_user AND g.company_id = p_company)
$$;
-- @batch
REVOKE ALL ON FUNCTION public.inattend_company_scope_authorized(varchar) FROM PUBLIC;
