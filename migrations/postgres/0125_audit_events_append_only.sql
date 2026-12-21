-- Append-only audit events. This does not create or change security policies.
CREATE FUNCTION public.inattend_reject_audit_events_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Audit events are append-only.'; END; $$;
CREATE TRIGGER inattend_audit_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
ON public.audit_events FOR EACH STATEMENT EXECUTE FUNCTION public.inattend_reject_audit_events_mutation();
