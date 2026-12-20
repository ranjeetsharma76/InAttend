-- Migration 0095: Covering index on public.punches for heatmap attendance reads (PostgreSQL pair).
CREATE INDEX IF NOT EXISTS idx_punches_heatmap_cover
  ON public.punches (company_id, employee_id, occurred_at)
  INCLUDE (direction, source, work_mode, geofence_status);
