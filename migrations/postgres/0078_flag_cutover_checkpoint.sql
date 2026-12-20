-- Immutable snapshots; no module-flag cutover is performed by this migration.
CREATE TABLE public.module_flag_cutover_checkpoints (
 id varchar(64) PRIMARY KEY, actor_id varchar(64) NOT NULL, reason varchar(500) NOT NULL,
 legacy_json text NOT NULL, staged_json text NOT NULL, membership_json text NOT NULL, created_at varchar(40) NOT NULL
);
-- @batch
CREATE TABLE public.module_flag_cutover_events (
 id varchar(64) PRIMARY KEY, checkpoint_id varchar(64) NOT NULL REFERENCES public.module_flag_cutover_checkpoints(id),
 event_type varchar(24) NOT NULL, actor_id varchar(64) NOT NULL, reason varchar(500) NOT NULL,
 details_json text NOT NULL, created_at varchar(40) NOT NULL, UNIQUE(checkpoint_id,event_type)
);
-- @batch
CREATE TRIGGER flag_checkpoint_immutable BEFORE UPDATE OR DELETE ON public.module_flag_cutover_checkpoints FOR EACH ROW EXECUTE FUNCTION inattend_immutable_guard();
-- @batch
CREATE TRIGGER flag_cutover_event_immutable BEFORE UPDATE OR DELETE ON public.module_flag_cutover_events FOR EACH ROW EXECUTE FUNCTION inattend_immutable_guard();
