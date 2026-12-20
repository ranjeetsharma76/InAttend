-- Revoke default PUBLIC exposure on module-flag staging and cutover tables.
-- Grant explicit access only to reviewed migration/operator roles.
REVOKE ALL ON TABLE public.tenant_module_flags_v2, public.module_flag_cutover_checkpoints, public.module_flag_cutover_events FROM PUBLIC;
