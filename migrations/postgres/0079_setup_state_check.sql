-- Staged only: PostgreSQL bootstrap visibility remains gated until live verification.
-- Grant EXECUTE explicitly only to the dedicated bootstrap role after review.
CREATE FUNCTION public.inattend_bootstrap_setup_state()
RETURNS TABLE(
  user_count bigint,
  active_system_admin_count bigint,
  has_companies boolean,
  has_tenants boolean,
  has_setup_lock boolean,
  enabled_rls_tables integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT
    (SELECT COUNT(*)::bigint FROM public.users),
    (SELECT COUNT(r.user_id)::bigint
       FROM public.role_assignments r
       JOIN public.users u ON u.id = r.user_id
      WHERE r.role = 'system_admin'
        AND r.site_id IS NULL
        AND COALESCE(u.status, 'Active') = 'Active'),
    EXISTS (SELECT 1 FROM public.companies),
    EXISTS (SELECT 1 FROM public.inattend_tenants),
    EXISTS (SELECT 1 FROM public.setup_lock),
    (SELECT COUNT(*)::integer
       FROM pg_catalog.pg_class c
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname IN ('users', 'role_assignments', 'companies', 'inattend_tenants', 'setup_lock')
        AND c.relrowsecurity);
$$;
-- @batch
REVOKE ALL ON FUNCTION public.inattend_bootstrap_setup_state() FROM PUBLIC;
